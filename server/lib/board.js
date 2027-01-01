// The free-form board: which cards are on it, where, how big, and whether one is locked in place (and a sticky
// note's colour). One file, ~/.cockpit/board.json, saved whole.
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, UserError, writeFileAtomic } from './config.js'
import { newNote, setTitle } from './notes.js'

// a section is an area on the board with a title; the cards whose middle is inside it are in it (nothing else ties
// them together)
const TYPES = new Set(['item', 'note', 'outputs', 'tasks', 'tracker', 'command', 'later', 'snippets', 'folder', 'table', 'study', 'draft', 'section', 'questions', 'chart', 'shape', 'tour', 'listen', 'chat'])

// A tour: an agent takes the user through the board card by card, each stop's words shown (and spoken) while the view
// moves to the stop's cards and points at what it is about: some words, cells of a table, a bar of a chart, or a part
// of a picture (x, y, w, h as fractions of it). Kept in its card on the board, as a shape's words are.
const MAX_STOPS = 40
const MAX_SAY = 1200
const CELLS = /^[A-Z]{1,3}\d{1,6}(:[A-Z]{1,3}\d{1,6})?$/
const fraction = n => Math.min(1, Math.max(0, Math.round(Number(n) * 1000) / 1000))
/** Where a stop points inside its card, as kept (null: nowhere, the card as a whole). */
export function tourPointOf(p) {
  if (!p || typeof p !== 'object') return null
  if (typeof p.text === 'string' && p.text.trim()) return { text: p.text.replace(/\s+/g, ' ').trim().slice(0, 1500) }
  if (typeof p.cells === 'string' && CELLS.test(p.cells.trim().toUpperCase())) return { cells: p.cells.trim().toUpperCase() }
  if (typeof p.at === 'string' && p.at.trim())
    return { at: p.at.trim().slice(0, 200), ...(typeof p.series === 'string' && p.series.trim() ? { series: p.series.trim().slice(0, 120) } : {}) }
  if (Array.isArray(p.area) && p.area.length === 4 && p.area.every(n => Number.isFinite(Number(n)))) {
    const [x, y, w, h] = p.area.map(fraction)
    if (w > 0 && h > 0) return { area: [x, y, Math.min(w, 1 - x), Math.min(h, 1 - y)] }
  }
  return null
}
/** A tour as kept: its stops (each one card or a few, by id, and what is said there), and who made it. */
export function tourOf(t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.stops)) return null
  const stops = []
  // (in a tour the user made to present, the words beside a stop are optional: they talk to it themselves)
  const mine = t.by === 'you'
  for (const s of t.stops) {
    if (stops.length >= MAX_STOPS) break
    if (!s || typeof s !== 'object') continue
    const cards = [...new Set((Array.isArray(s.cards) ? s.cards : []).filter(c => typeof c === 'string' && c).map(c => c.slice(0, 80)))].slice(0, 12)
    const say = typeof s.say === 'string' ? s.say.replace(/\r\n?/g, '\n').trim().slice(0, MAX_SAY) : ''
    if (!cards.length || (!say && !mine)) continue
    const point = tourPointOf(s.point)
    // (what the stop shows, named as it was when the tour was made: its cards' titles)
    const label = typeof s.label === 'string' ? s.label.replace(/\s+/g, ' ').trim().slice(0, 160) : ''
    // (walk: a marked document's walk-through opens at the stop; dropped here, a tour lost it at the next reload)
    stops.push({ cards, say, ...(label ? { label } : {}), ...(point ? { point } : {}), ...(s.walk === true ? { walk: true } : {}) })
  }
  if (!stops.length) return null
  return {
    stops,
    ...(typeof t.by === 'string' && t.by.trim() ? { by: t.by.trim().slice(0, 40) } : {}),
    // (the tour that plays after it: dropped here, Then play was forgotten at the next reload)
    ...(typeof t.next === 'string' && t.next ? { next: t.next.slice(0, 80) } : {}),
  }
}
/** An explanation to listen to, as kept: its parts in order (each a title and what is said), and who made it. Said
 *  aloud by the voice tours speak in, with nothing on screen to follow: a story told, not a tour of cards. */
const MAX_PARTS = 24
const MAX_PART = 4000
export function listenOf(l) {
  if (!l || typeof l !== 'object' || !Array.isArray(l.parts)) return null
  const parts = []
  for (const p of l.parts) {
    if (parts.length >= MAX_PARTS) break
    if (!p || typeof p !== 'object') continue
    const say = typeof p.say === 'string' ? p.say.replace(/\r\n?/g, '\n').trim().slice(0, MAX_PART) : ''
    if (!say) continue
    const title = typeof p.title === 'string' ? p.title.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    parts.push({ say, ...(title ? { title } : {}) })
  }
  if (!parts.length) return null
  return { parts, ...(typeof l.by === 'string' && l.by.trim() ? { by: l.by.trim().slice(0, 40) } : {}) }
}
const SHAPE_KINDS = new Set(['rect', 'rounded', 'pill', 'ellipse', 'diamond', 'hexagon', 'parallelogram', 'database', 'document', 'cloud', 'person', 'text'])
const SHAPE_COLORS = new Set(['white', 'yellow', 'peach', 'pink', 'green', 'blue', 'purple'])
const INKS = new Set(['ink', 'orange', 'blue', 'green', 'purple', 'red'])
const TEXT_SIZES = new Set(['small', 'body', 'large', 'title', 'huge'])
/** A diagram shape as kept: known kinds and colours only, its words up to 4,000 characters. */
export function shapeOf(s) {
  if (!s || typeof s !== 'object' || !SHAPE_KINDS.has(s.kind)) return null
  return {
    kind: s.kind,
    text: typeof s.text === 'string' ? s.text.replace(/\r\n?/g, '\n').slice(0, 4000) : '',
    ...(SHAPE_COLORS.has(s.color) ? { color: s.color } : {}),
    ...(INKS.has(s.outline) ? { outline: s.outline } : {}),
    ...(s.hollow === true ? { hollow: true } : {}),
    ...(['left', 'center', 'right'].includes(s.align) ? { align: s.align } : {}),
    ...(TEXT_SIZES.has(s.size) ? { size: s.size } : {}),
    ...(INKS.has(s.ink) ? { ink: s.ink } : {}),
  }
}
// how much one board file holds, all its spaces together. More is refused with words, never cut off quietly
const MAX_CARDS = 2000
/** A sticky note's paper. */
export const COLORS = new Set(['yellow', 'green', 'pink', 'orange', 'ink'])
const file = () => path.join(DATA_DIR, 'board.json')
/** How far from the middle a card can be, each way: room for a lot (about 28 screens across), never millions. */
export const BOARD_EDGE = 20_000
const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d)

// Spaces: the board can have several (Main, and any the user makes); each card belongs to one, and each space keeps
// where its view was. Cards of other spaces stay saved, out of view.
const MAIN = { id: 'main', name: 'Main' }
const MAX_SPACES = 20

const viewportOf = v => (v && typeof v === 'object' ? { x: num(v.x, -1e7, 1e7, 0), y: num(v.y, -1e7, 1e7, 0), zoom: num(v.zoom, 0.1, 4, 1) } : null)
/** A card or space marked for agents: shared with them, or private (never shown to them). */
const AGENT_MARKS = new Set(['shared', 'private'])
/** How long a caption can be (as web/src/api.ts). */
const CAPTION_MAX = 2000
/** Cards that have no caption: a section (its title is its words) and a diagram's shape (it is words). */
const NO_CAPTION = new Set(['section', 'shape'])

/** A card's caption as kept: its words, pinned open or not, and the agent that wrote it (none: the user did). */
export function captionOf(c) {
  if (!c || typeof c !== 'object' || typeof c.text !== 'string') return null
  const text = c.text.replace(/\r\n?/g, '\n').trim().slice(0, CAPTION_MAX).trim()
  if (!text) return null
  return { text, ...(c.pin === true ? { pin: true } : {}), ...(typeof c.by === 'string' && c.by.trim() ? { by: c.by.trim().slice(0, 40) } : {}) }
}
const spaceId = s => (typeof s === 'string' && /^[a-z0-9-]{1,40}$/.test(s) ? s : 'main')

/** The spaces as saved, Main always first. */
function spacesOf(list) {
  const out = [{ ...MAIN }]
  for (const s of Array.isArray(list) ? list : []) {
    // an id that isn't one is left out (it would read as Main)
    if (spaceId(s?.id) !== s?.id) continue
    const id = s.id
    const name = String(s?.name || '').trim().slice(0, 40)
    const found = out.find(x => x.id === id)
    if (found) {
      if (id === 'main' && name) found.name = name
      if (s?.viewport) found.viewport = viewportOf(s.viewport)
      if (AGENT_MARKS.has(s?.agents)) found.agents = s.agents
      if (s?.cloud === true && id !== 'main') found.cloud = true
      Object.assign(found, marksOf(s))
      continue
    }
    if (out.length >= MAX_SPACES || !name) continue
    // the cloud space (one at most): its cards are kept on the VPS too (cloud.js)
    const cloud = s?.cloud === true && !out.some(x => x.cloud)
    out.push({ id, name, ...(s?.viewport ? { viewport: viewportOf(s.viewport) } : {}), ...(AGENT_MARKS.has(s?.agents) ? { agents: s.agents } : {}), ...(cloud ? { cloud: true } : {}), ...marksOf(s) })
  }
  return out
}
// starred, and when it was last gone to: which boards a card's menu offers first; phone: copied for the phone (phone.js)
const marksOf = s => ({ ...(s?.starred === true ? { starred: true } : {}), ...(Number.isFinite(s?.seen) && s.seen > 0 ? { seen: Math.round(s.seen) } : {}), ...(s?.phone === true ? { phone: true } : {}) })

// Arrows from one card to another. One whose card is gone goes too.
const MAX_LINKS = 4000
const SIDES = new Set(['top', 'right', 'bottom', 'left'])
const HEADS = new Set(['both', 'none'])

/** The arrows as saved: both ends on the board, not to itself, no two the same id. */
export function linksOf(list, cardIds) {
  const out = []
  const seen = new Set()
  for (const l of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_LINKS) break
    if (!l || typeof l.id !== 'string' || !l.id || seen.has(l.id)) continue
    if (typeof l.from !== 'string' || typeof l.to !== 'string' || l.from === l.to || !cardIds.has(l.from) || !cardIds.has(l.to)) continue
    seen.add(l.id)
    const label = typeof l.label === 'string' ? l.label.trim().slice(0, 200) : ''
    out.push({
      id: l.id.slice(0, 80),
      from: l.from,
      to: l.to,
      ...(SIDES.has(l.fromSide) ? { fromSide: l.fromSide } : {}),
      ...(SIDES.has(l.toSide) ? { toSide: l.toSide } : {}),
      ...(label ? { label } : {}),
      ...(l.dash === true ? { dash: true } : {}),
      ...(HEADS.has(l.heads) ? { heads: l.heads } : {}),
      ...(INKS.has(l.color) && l.color !== 'ink' ? { color: l.color } : {}),
    })
  }
  return out
}

// Pen strokes, boxes and text drawn on the board itself, each in the space it was drawn in.
const MAX_DRAWINGS = 4000
const MAX_POINTS = 2000
const MAX_TEXT = 2000
export const DRAW_COLORS = ['ink', 'red', 'orange', 'green', 'blue']
const DRAW_KINDS = new Set(['pen', 'box', 'text'])
const round1 = n => Math.round(n * 10) / 10

/** The drawings as saved: known kinds only, numbers rounded, a stroke cut to its first points, a space that's gone drops its drawings. */
export function drawingsOf(list, spaceIds) {
  const out = []
  const seen = new Set()
  for (const d of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_DRAWINGS) break
    if (!d || typeof d.id !== 'string' || !d.id || seen.has(d.id) || !DRAW_KINDS.has(d.kind)) continue
    const space = typeof d.space === 'string' && d.space ? d.space.slice(0, 80) : 'main'
    if (spaceIds && !spaceIds.has(space)) continue
    // an unknown colour is ink rather than a lost drawing
    const color = DRAW_COLORS.includes(d.color) ? d.color : DRAW_COLORS[0]
    const id = d.id.slice(0, 80)
    const made = d.madeBy === 'Claude' ? { madeBy: 'Claude' } : {}
    if (d.kind === 'text') {
      const text = typeof d.text === 'string' ? d.text.replace(/\r\n?/g, '\n').slice(0, MAX_TEXT) : ''
      const at = d.at
      if (!text.trim() || !at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) continue
      seen.add(id)
      out.push({ id, kind: 'text', space, color, at: { x: round1(at.x), y: round1(at.y) }, text, ...made })
    } else if (d.kind === 'pen') {
      const points = (Array.isArray(d.points) ? d.points : [])
        .filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
        .slice(0, MAX_POINTS)
        .map(p => [round1(p[0]), round1(p[1])])
      if (!points.length) continue
      seen.add(id)
      out.push({ id, kind: 'pen', space, color, points, ...made })
    } else {
      const r = d.rect
      if (!r || ![r.x, r.y, r.w, r.h].every(Number.isFinite)) continue
      seen.add(id)
      out.push({ id, kind: 'box', space, color, rect: { x: round1(r.x), y: round1(r.y), w: round1(Math.abs(r.w)), h: round1(Math.abs(r.h)) }, ...made })
    }
  }
  return out
}

/** A time (ms) that can be one: after 2020, not in the future by more than a day. */
const time = v => (Number.isFinite(v) && v > 1577836800000 && v < Date.now() + 864e5 ? Math.round(v) : undefined)
/** What a card holds, as the board keeps it (its file's words are in the file): a change here is a change to the card. */
const contentKey = c => JSON.stringify([c.ref, c.color ?? '', c.title ?? '', c.shape ?? null, c.tour ?? null, c.listen ?? null, c.caption?.text ?? ''])

/** When a card came on the board, who put it there and when it last changed (its file's own time too, when it has one). */
export function cardTimes(cfg, id, fileOf) {
  const b = readBoard()
  const c = b.cards.find(x => x?.id === id)
  if (!c) return { found: false }
  let file
  try {
    const f = fileOf(c)
    if (f) file = Math.round(fs.statSync(f).mtimeMs)
  } catch {
    // no file, or gone
  }
  return { found: true, ...(time(c.added) ? { added: time(c.added) } : {}), ...(time(c.changed) ? { changed: time(c.changed) } : {}), ...(file ? { file } : {}), ...(c.madeBy ? { by: c.madeBy } : {}), ...(b.since ? { since: b.since } : {}) }
}

const emptyBoard = () => ({ rev: 0, cards: [], viewport: null, spaces: spacesOf([]), space: 'main', links: [], drawings: [] })

/** The board as it's saved: an empty one while there is none. One that's there and can't be read (locked for a moment by
 *  another program, or broken) throws: for whoever would take its cards for gone. */
export function savedBoard() {
  let text
  try {
    text = fs.readFileSync(file(), 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return emptyBoard()
    throw new UserError(`The board can't be read just now (${e.code ?? e.message})`)
  }
  const b = JSON.parse(text)
  const spaces = spacesOf(b.spaces)
  const space = spaces.some(s => s.id === b.space) ? b.space : 'main'
  const cards = Array.isArray(b.cards) ? b.cards : []
  const drawings = drawingsOf(b.drawings, new Set(spaces.map(x => x.id)))
  const rev = Number.isInteger(b.rev) && b.rev > 0 ? b.rev : 0
  return { rev, ...(time(b.since) ? { since: time(b.since) } : {}), cards, viewport: b.viewport || null, spaces, space, links: linksOf(b.links, new Set(cards.map(c => c?.id))), drawings }
}
export function readBoard() {
  try {
    return savedBoard()
  } catch {
    return emptyBoard()
  }
}

// the notes say Mac, Finder and ⌘K on a Mac
const MAC = process.platform === 'darwin'

/** The first time Cockpit opens (no board saved yet): a few sticky notes that say how it works, and Later. */
const WELCOME = [
  ['yellow', 'Welcome to Cockpit', `A board for the links, files and notes you want in front of you. Everything stays on this ${MAC ? 'Mac' : 'PC'}.`, 'Delete these notes whenever you like.'],
  ['green', 'Paste anything', `Paste a link, an image, or files copied in ${MAC ? 'Finder' : 'Explorer'} anywhere on the board and each becomes a card where your mouse is, tied to the real file.`, 'A key or password you paste goes into Snippets instead, hidden.'],
  ['pink', 'Sticky notes', 'Press N for a new one, or select one and just type. Click the top of a note to give it a title.', 'Hover any card for a + to leave a comment on it.'],
  ['orange', 'Read and present', 'Select a card and press Space to open it full screen. Select two (Shift+click) and press Space to see them side by side.', 'To present, select a few cards and press Tour: Next or a clicker goes on, L is a laser dot, D a pen whose ink fades.'],
  ['ink', 'Agents on your board', 'Use Claude Code, Codex or another agent? Settings → Agents → Connect. Then ask it for a plan to tick, a chart, a draft email or flashcards.', 'It sees only the cards you share: select one and say "this card". Ask it for a tour of what it made.'],
  ['green', 'Finding your way', `Scroll to move around, and drag on empty board to select several cards. ${MAC ? '⌘K' : 'Ctrl+K'} adds or finds anything; ? lists every shortcut.`, 'The name at the top left keeps more than one board: click it for another. Sharing your screen? H hides what is in the selected cards.'],
].map(([color, title, ...paragraphs]) => ({ color, title, text: paragraphs.join('\n\n') }))

export function hasBoard() {
  return fs.existsSync(file())
}

/** Saves and returns the welcome board (called only when there's no board yet). */
export function welcomeBoard(cfg, now = new Date()) {
  const cards = WELCOME.map(({ color, title, text }, i) => {
    const ref = newNote(cfg, 'sticky', '', now, text)
    setTitle(cfg, ref, title)
    return { id: `welcome-${i + 1}`, type: 'note', ref, x: (i % 2) * 330, y: Math.floor(i / 2) * 310, w: 300, h: 280, color }
  })
  cards.push({ id: 'welcome-later', type: 'later', ref: 'later', x: 680, y: 0, w: 440, h: 590 })
  saveBoard({ cards, viewport: null })
  return readBoard()
}

/** The board's version now: each save adds one. */
const revNow = () => {
  try {
    const r = JSON.parse(fs.readFileSync(file(), 'utf8')).rev
    return Number.isInteger(r) && r > 0 ? r : 0
  } catch {
    return 0
  }
}

/** The last save, and the window it came from */
let lastSave = { rev: 0, win: '' }
/**
 * Saves the board whole. A save names the version it started from (baseRev): when another window (or a page left
 * open from before) saved since, it's refused with the board as it is now, { conflict, board }, for the window to
 * merge its change into and save again, never written over. A save that names no version (an older window, a
 * script) is taken as before. One sent as the page closed, with a save before it still out, can also be on the version
 * that save makes (orRev): only when that version is that window's own (win).
 */
export function saveBoard(body) {
  if (!Array.isArray(body?.cards)) throw new UserError('No cards')
  const full = (list, max, what) => {
    if (Array.isArray(list) && list.length > max) throw new UserError(`Not saved: your boards hold ${list.length} ${what} together, and ${max} is the most. Remove some and it saves`)
  }
  full(body.cards, MAX_CARDS, 'cards')
  full(body.links, MAX_LINKS, 'arrows')
  full(body.drawings, MAX_DRAWINGS, 'drawings')
  const before = revNow()
  if (Number.isInteger(body.baseRev) && body.baseRev !== before && !(body.orRev === before && body.win && lastSave.win === body.win && lastSave.rev === before)) return { conflict: true, board: readBoard() }
  // when each card came on the board and last changed: kept from the board as saved (a card new to it is added now; one
  // that was there before these were kept has none, and is "added before" the day they started: since)
  const was = readBoard()
  const prev = new Map(was.cards.filter(c => c && typeof c.id === 'string').map(c => [c.id, c]))
  const now = Date.now()
  const since = time(was.since) ?? (prev.size ? now : 0)
  /** the times the window didn't send (a new card, a change): handed back, so it knows them without reading the board */
  const stamped = []
  const givenById = new Map(body.cards.filter(c => c && typeof c.id === 'string').map(c => [c.id, c]))
  const cards = body.cards
    .filter(c => c && typeof c.id === 'string' && TYPES.has(c.type) && typeof c.ref === 'string' && (c.type !== 'shape' || shapeOf(c.shape)) && (c.type !== 'tour' || tourOf(c.tour)) && (c.type !== 'listen' || listenOf(c.listen)))
    .map(c => ({
      id: c.id.slice(0, 80),
      type: c.type,
      ref: c.ref.slice(0, 600),
      x: num(c.x, -BOARD_EDGE, BOARD_EDGE, 0),
      y: num(c.y, -BOARD_EDGE, BOARD_EDGE, 0),
      // (a shape can be small: a diamond or a label)
      w: num(c.w, c.type === 'shape' ? 24 : 200, 4000, 480),
      h: num(c.h, c.type === 'shape' ? 20 : 120, 4000, 480),
      ...(c.folded === true ? { folded: true } : {}),
      ...(c.locked === true ? { locked: true } : {}),
      ...(typeof c.color === 'string' && COLORS.has(c.color) ? { color: c.color } : {}),
      ...(c.sized === true ? { sized: true } : {}),
      ...(spaceId(c.space) !== 'main' ? { space: spaceId(c.space) } : {}),
      // tucked away at the top edge (off the board until brought back); its contents hidden (blurred) on the board
      ...(c.tucked === true ? { tucked: true } : {}),
      ...(c.type === 'shape' && shapeOf(c.shape) ? { shape: shapeOf(c.shape) } : {}),
      ...(c.type === 'tour' ? { tour: tourOf(c.tour) } : {}),
      ...(c.type === 'listen' ? { listen: listenOf(c.listen) } : {}),
      // words about it for people: the first line on a tab above it, the rest a click away
      ...(!NO_CAPTION.has(c.type) && captionOf(c.caption) ? { caption: captionOf(c.caption) } : {}),
      // put away on the shelf (tucked, and listed there rather than at the top): when, and the day it comes back
      ...(c.tucked === true && c.shelf && Number.isFinite(c.shelf.at)
        ? { shelf: { at: Math.round(c.shelf.at), ...(Number.isFinite(c.shelf.until) ? { until: Math.round(c.shelf.until) } : {}) } }
        : {}),
      ...(c.veiled === true ? { veiled: true } : {}),
      // a group put away: when, and the card in it last worked on (said when it comes back: "where you left off")
      ...(c.type === 'section' && c.tucked === true && c.left && Number.isFinite(c.left.at)
        ? { left: { at: Math.round(c.left.at), ...(typeof c.left.card === 'string' && c.left.card ? { card: c.left.card.slice(0, 80) } : {}) } }
        : {}),
      // back from the shelf on its day: tagged on the board until the user touches it
      ...(Number.isFinite(c.back) && c.back > 0 ? { back: Math.round(c.back) } : {}),
      // shared with agents, or private (agents never see it)
      ...(AGENT_MARKS.has(c.agents) ? { agents: c.agents } : {}),
      // made by an agent (its name): so a later chat knows which cards are its own
      ...(typeof c.madeBy === 'string' && c.madeBy.trim() ? { madeBy: c.madeBy.trim().slice(0, 40) } : {}),
      // one of the cards of a diagram drawn at once: tidied as one piece
      ...(typeof c.diagram === 'string' && c.diagram.trim() ? { diagram: c.diagram.trim().slice(0, 40) } : {}),
      // a section's or a tour's title
      ...((c.type === 'section' || c.type === 'tour' || c.type === 'listen' || c.type === 'chat') && typeof c.title === 'string' && c.title.trim() ? { title: c.title.trim().slice(0, 80) } : {}),
      // held by a section that's folded or tucked away (hidden where it was, until the section opens or comes back)
      ...(typeof c.inside === 'string' && c.inside && c.inside !== c.id ? { inside: c.inside.slice(0, 80) } : {}),
    }))
    .map(c => {
      const p = prev.get(c.id)
      const given = givenById.get(c.id)
      const added = time(p?.added) ?? (p ? undefined : (time(given?.added) ?? now))
      const changed = p && contentKey(p) !== contentKey(c) ? now : (time(p?.changed) ?? (p ? undefined : time(given?.changed)))
      const keep = changed && (!added || changed > added) ? changed : undefined
      if ((added ?? 0) !== (time(given?.added) ?? 0) || (keep ?? 0) !== (time(given?.changed) ?? 0)) stamped.push([c.id, added ?? 0, keep ?? 0])
      return { ...c, ...(added ? { added } : {}), ...(keep ? { changed: keep } : {}) }
    })
  // a card held by a section that's gone, or open and on the board, is let go (never stuck out of sight)
  const byId = new Map(cards.map(c => [c.id, c]))
  for (let i = 0; i < 6; i++)
    for (const c of cards) {
      if (!c.inside) continue
      const s = byId.get(c.inside)
      if (!s || s.type !== 'section' || !(s.folded || s.tucked || s.inside)) delete c.inside
    }
  const viewport = viewportOf(body.viewport)
  const spaces = spacesOf(body.spaces)
  // a card whose space is gone goes back to Main
  for (const c of cards) if (c.space && !spaces.some(s => s.id === c.space)) delete c.space
  const space = spaces.some(s => s.id === body.space) ? body.space : 'main'
  const links = linksOf(body.links, new Set(cards.map(c => c.id)))
  const drawings = drawingsOf(body.drawings, new Set(spaces.map(x => x.id)))
  // the day's copy is of the board as it was before its first save that day (a bad save can be undone by hand)
  backup()
  const rev = before + 1
  writeFileAtomic(file(), JSON.stringify({ rev, ...(since ? { since } : {}), cards, viewport, spaces, space, links, drawings }, null, 1) + '\n')
  lastSave = { rev, win: String(body.win ?? '') }
  return { ok: true, rev, count: cards.length, links: links.length, drawings: drawings.length, ...(stamped.length ? { stamped } : {}), ...(since ? { since } : {}) }
}

const KEEP_BACKUPS = 14

/** A copy of the board once a day (as it was before the day's first save), the last 14 kept: a bad save can be undone by hand. */
export function backup(now = new Date()) {
  try {
    const dir = path.join(DATA_DIR, 'backups')
    const name = `board-${now.toISOString().slice(0, 10)}.json`
    if (fs.existsSync(path.join(dir, name))) return
    fs.mkdirSync(dir, { recursive: true })
    fs.copyFileSync(file(), path.join(dir, name))
    const old = fs.readdirSync(dir).filter(n => /^board-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().slice(0, -KEEP_BACKUPS)
    for (const n of old) fs.rmSync(path.join(dir, n), { force: true })
  } catch {
    // a backup must never stop a save
  }
}

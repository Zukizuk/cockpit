// The board as a list: every card a row, a diagram's shapes one row, in the order an agent's work is read (newest first)
// or as the board is laid out (group by group). Nothing of the page in it, so it's tested on its own.
import type { BoardLink } from '../src/api'
import { readingOrder } from '../src/layout.ts'
import type { PhoneCard, PhoneIndex } from './store'

/** One line of the list. A diagram's has all its pieces, and the arrows between them. */
export type Row = { id: string; card: PhoneCard; all?: PhoneCard[]; links?: BoardLink[]; title: string; by?: string; at: number; /** tucked away at the top edge of the board */ away?: boolean; /** taken off the board while it's open */ left?: boolean }
export type Group = { id: string; title: string; color?: string; rows: Row[]; /** put away at the top edge of the board */ away?: boolean }
type Box = { x: number; y: number; w: number; h: number }

export const boxOf = (c: PhoneCard): Box => ({ x: c.x ?? 0, y: c.y ?? 0, w: c.w ?? 0, h: c.h ?? 0 })
/** The box round several. */
export function roundAll(boxes: Box[]): Box {
  const x = Math.min(...boxes.map(b => b.x))
  const y = Math.min(...boxes.map(b => b.y))
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y }
}
const isPlaced = (c: PhoneCard) => c.x !== undefined
const near = (a: Box, b: Box, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap

/** Shapes drawn by hand belong to no diagram: those joined by arrows, or lying close together, are taken as one. */
function drawnTogether(shapes: PhoneCard[], links: BoardLink[]) {
  const home = new Map(shapes.map(c => [c.id, c.id]))
  const root = (id: string): string => (home.get(id) === id ? id : root(home.get(id)!))
  const join = (a: string, b: string) => home.has(a) && home.has(b) && home.set(root(a), root(b))
  for (const l of links) join(l.from, l.to)
  shapes.forEach((a, i) => {
    for (const b of shapes.slice(i + 1)) if (near(boxOf(a), boxOf(b), 80)) join(a.id, b.id)
  })
  return new Map(shapes.map(c => [c.id, root(c.id)]))
}

const plain = (s: string) => s.replace(/[*_`#]|^\s*[-•]\s+/gm, '').trim()
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
/** What a diagram is called: its frame's title, else its heading, else its first blocks. */
function diagramName(all: PhoneCard[]) {
  const frames = all.filter(c => c.t === 'section' && c.title).sort((a, b) => (b.w ?? 0) * (b.h ?? 0) - (a.w ?? 0) * (a.h ?? 0))
  if (frames.length) return frames[0].title
  const shapes = readingOrder(all.filter(c => c.shape?.text).map(c => ({ ...boxOf(c), id: c.id, shape: c.shape! })))
  const heading = shapes.find(c => c.shape.size === 'huge' || c.shape.size === 'title') ?? shapes.find(c => c.shape.size === 'large')
  const first = (c: (typeof shapes)[number]) => plain(c.shape.text).split('\n')[0]
  if (heading) return clip(first(heading), 90)
  return shapes.slice(0, 3).map(c => clip(first(c), 26)).join(', ') || 'A diagram'
}

/** Every card as a row, in no order. */
export function rowsOf(index: Pick<PhoneIndex, 'cards' | 'links'>): Row[] {
  const rows: Row[] = []
  const diagrams = new Map<string, PhoneCard[]>()
  const byHand = index.cards.filter(c => c.t === 'shape' && !c.dia)
  // (where a tucked card lay is where it goes back to: it's not beside what's there now)
  const together = new Map([true, false].flatMap(away => [...drawnTogether(byHand.filter(c => !!c.away === away), index.links)]))
  for (const c of index.cards) {
    const of = c.dia ?? together.get(c.id)
    const d = of && c.away ? `${of}:away` : of
    if (d) diagrams.set(d, [...(diagrams.get(d) ?? []), c])
    else if (c.t !== 'section') rows.push({ id: c.id, card: c, title: c.title, by: c.by, at: c.at ?? 0, ...(c.away ? { away: true } : {}) })
  }
  for (const [d, all] of diagrams) {
    // (a heading or a label on its own is part of the board's look: it's in the board view, not the list)
    if (!all.some(c => c.shape && c.shape.kind !== 'text')) continue
    const mine = new Set(all.map(c => c.id))
    const links = index.links.filter(l => mine.has(l.from) && mine.has(l.to))
    rows.push({ id: `d:${d}`, card: all[0], all, links, title: diagramName(all), by: all.find(c => c.by)?.by, at: Math.max(...all.map(c => c.at ?? 0)), ...(all[0].away ? { away: true } : {}) })
  }
  return rows
}

/** A card hidden on the board, as it is under that. */
const bareOf = (c: PhoneCard): PhoneCard => (c.real ? { ...c, ...c.real, veiled: undefined, real: undefined } : c)
/** Whether something of it is hidden on the board: the card, or pieces of the diagram. */
export const hides = (r: Row) => (r.all ?? [r.card]).some(c => c.veiled)
/** The same row with nothing of it hidden. */
export function bareRow(r: Row): Row {
  if (!hides(r)) return r
  const all = r.all?.map(bareOf)
  const card = all ? all[0] : bareOf(r.card)
  return { ...r, card, all, title: all ? diagramName(all) : card.title }
}

/** What agents made, newest first. (What was tucked away since is out of the way here too.) */
export const fromAgents = (rows: Row[]) => rows.filter(r => r.by && !r.away).sort((a, b) => b.at - a.at)

const middleIn = (s: Box, b: Box) => {
  const x = b.x + b.w / 2
  const y = b.y + b.h / 2
  return x > s.x && x < s.x + s.w && y > s.y && y < s.y + s.h
}
/** Everything, group by group as the board is read; then what's in no group, and what's tucked away. */
export function inGroups(index: Pick<PhoneIndex, 'cards'>, rows: Row[]): Group[] {
  const all = index.cards.filter(c => c.t === 'section' && !c.dia)
  const sections = all.filter(c => !c.away)
  const smallestFirst = [...sections].sort((a, b) => (a.w ?? 0) * (a.h ?? 0) - (b.w ?? 0) * (b.h ?? 0))
  const groups = readingOrder(sections.map(c => ({ ...boxOf(c), id: c.id, title: c.title, color: c.color as string | undefined, rows: [] as Row[] })))
  const byId = new Map(groups.map(g => [g.id, g]))
  const fresh: Row[] = []
  const loose: Row[] = []
  const tucked: Row[] = []
  const away = new Map(all.filter(c => c.away).map(c => [c.id, { id: c.id, title: `${c.title || 'A group'}, tucked away`, color: c.color as string | undefined, rows: [] as Row[] }]))
  for (const r of rows) {
    if (!isPlaced(r.card)) fresh.push(r)
    else if (r.away) (away.get(r.card.inside ?? '')?.rows ?? tucked).push(r)
    else {
      const box = r.all ? roundAll(r.all.map(boxOf)) : boxOf(r.card)
      const home = byId.get(r.card.inside ?? '') ?? byId.get(smallestFirst.find(s => middleIn(boxOf(s), box))?.id ?? '')
      if (home) home.rows.push(r)
      else loose.push(r)
    }
  }
  const sorted = (list: Row[]) => readingOrder(list.map(r => ({ ...(r.all ? roundAll(r.all.map(boxOf)) : boxOf(r.card)), id: r.id, row: r }))).map(x => x.row)
  return [
    { id: 'new', title: 'Just shown', rows: fresh.sort((a, b) => b.at - a.at) },
    ...groups.map(g => ({ id: g.id, title: g.title || 'A group', color: g.color, rows: sorted(g.rows) })),
    { id: 'loose', title: groups.some(g => g.rows.length) ? 'Not in a group' : '', rows: sorted(loose) },
    { id: 'tucked', title: 'Tucked away', rows: sorted(tucked), away: true },
    ...[...away.values()].map(g => ({ ...g, rows: sorted(g.rows), away: true })),
  ].filter(g => g.rows.length)
}

/** The day something came, as a heading: Today, Yesterday, Monday, 12 December. */
export function dayOf(at: number, now = Date.now()) {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const ago = Math.round((day(now) - day(at)) / 864e5)
  if (ago <= 0) return 'Today'
  if (ago === 1) return 'Yesterday'
  const d = new Date(at)
  if (ago < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })
}

const STAY: [string, string, string][] = [
  ['snippets', 'snippets', 'snippets'],
  ['command', 'a command', 'commands'],
  ['tasks', "Today's tasks", "Today's tasks"],
  ['later', 'Later', 'Later'],
  ['chat', 'a chat', 'chats'],
  ['questions', 'questions', 'questions'],
  ['folder', 'a folder', 'folders'],
  ['outputs', 'outputs', 'outputs'],
  ['tracker', 'a tracker', 'trackers'],
]
/** What the board has that stays on the computer, in a line; '' when that's nothing. */
export function staysLine(stay: PhoneIndex['stay'] | undefined) {
  const parts = [
    ...(stay?.private ? [stay.private === 1 ? '1 private card' : `${stay.private} private cards`] : []),
    ...STAY.filter(([k]) => stay?.kinds[k]).map(([k, one, many]) => (stay!.kinds[k] === 1 ? one : many)),
  ]
  if (!parts.length) return ''
  return `Only on your computer: ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`}.`
}

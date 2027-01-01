// A board as the phone shows it (phone.js sends it). packBoard() gives one index of the board: each card's name, kind,
// place, first words and small picture, which is all the list and the board view draw. What a card holds (its text, its
// page, its file) is a piece of its own, named by what's in it, so only what changed is sent again and the phone fetches
// a card's contents when it's opened.
//
// What never goes: a card marked private (or in a group marked so, or in one of its groups), what was put away, and the
// kinds that are this computer's own or can hold a key (snippets, commands, tasks, Later…). They are counted, so the
// phone can say so. Of a table a chart is of, only what the chart draws goes. Of the folder a page or a note is in, only
// the pictures, styles and the like it names, and nothing hidden there or linked to from elsewhere (.env, .git).
import fs from 'node:fs'
import path from 'node:path'
import { within } from './config.js'
import { captionOf, listenOf, shapeOf, tourOf } from './board.js'
import { chartFrom, chartTitle, parseChartRef } from './chart-data.js'
import { formatByExt, mimeOf } from './files.js'
import { firstLine, notesRoot, readNote, readNoteMarks, readTitles, resolveNote } from './notes.js'
import { cleanMarks, entryState, getShown, localLinksRelative, readShown, resolveShownFile } from './shown.js'
import { htmlToText } from './shown-text.js'
import { valuesOf } from './table-values.js'
import { readTable } from './tables.js'
import { readDraft } from './drafts.js'
import { readDeck } from './study.js'
import { readOffice } from './office.js'
import { keptPdf } from './slides-pdf.js'
import { withKeeper } from './pages.js'
import { faceOf, faceOfPage, shrunk } from './phone-pictures.js'

/** A file bigger than this stays on the computer; its card says so. */
export const MAX_FILE = 20 * 1024 * 1024
/** The kinds of card that stay on the computer. */
const STAYS = new Set(['snippets', 'command', 'tasks', 'later', 'outputs', 'tracker', 'questions', 'chat', 'folder'])
/** How many first words the index carries: as much as the card shows on the board. */
const SAY = 1300
const MAX_ASSETS = 30
/** All the files put inside one page together (its pictures, styles and scripts). */
const MAX_INSIDE = 15 * 1024 * 1024
const MAX_SHEETS = 20
const PHONE_WIDE = 2200
const CARD_WIDE = 720

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const isLocal = u => !!u && !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(u)

// ---- what a page or a text takes from the files beside it ------------------------------------------------------------

/** What's taken along: pictures, sounds, films, fonts, styles and scripts. */
const TAKEN = /^(image|audio|video|font)\/|^text\/(css|javascript)/
/** A file a page or a text names, as it really is on the disk; null when it isn't in `folder` (a link there can lead
 *  anywhere), is hidden or in something hidden (.env, .git), or is none of the kinds taken along. */
function ownFile(folder, abs) {
  const home = fs.realpathSync(folder)
  const real = fs.realpathSync(abs)
  const hidden = path.relative(home, real).split(path.sep).some(part => part.startsWith('.'))
  return within(home, real) && !hidden && TAKEN.test(mimeOf(real)) ? real : null
}

// (each search here has an end to how far it looks from where it starts: a text cut off in the middle of a picture, or
// one that only looks like a page, would take minutes otherwise, and Cockpit would stand still)

// (only names of files beside it: what has an address of its own, or is inside the text, is passed over at once)
const PICTURE = /!\[(?:[^[\]]|\[[^[\]]{0,200}\]){0,500}\]\(\s{0,20}(?!<?(?:[a-z][a-z0-9+.-]*:|[/#]))(?:<([^>\n]{1,500})>|((?:[^\s()<>]|\([^\s()]{0,200}\)){1,500}))[^)]{0,500}\)|<img\b[^<>]{0,2000}?\ssrc\s{0,20}=\s{0,20}(?:"([^"\n]{1,2000})"|'([^'\n]{1,2000})'|([^"'\s>]{1,2000}))/gi
/** The pictures a text shows from files beside it, each as the page that draws the text asks for it. */
export function picturesIn(text) {
  const out = new Set()
  for (const [, pointed, plain, ...html] of String(text).matchAll(PICTURE)) {
    const href = (pointed ?? plain)?.replace(/\\([!-/:-@[-`{-~])/g, '$1') ?? html.find(Boolean).replace(/&amp;/g, '&')
    if (isLocal(href) && out.size < MAX_ASSETS) out.add(href)
  }
  return [...out]
}

/** Those pictures as pieces. `folder`: the one the text is in; `find`: a picture's file there, by its name in the text. */
async function assetsOf(text, folder, find, pieces) {
  const out = {}
  for (const href of picturesIn(text)) {
    try {
      const abs = ownFile(folder, find(href))
      if (!abs || formatByExt(abs) !== 'image') continue
      const size = fs.statSync(abs).size
      const small = size > 500_000 ? await shrunk(abs, PHONE_WIDE) : null
      if (small || size <= MAX_FILE) out[href] = pieces.file(small ?? abs)
    } catch {
      // not there, or not one it may show: the text shows its words for it
    }
  }
  return Object.keys(out).length ? out : undefined
}

/** A page with fn over each tag of these names (`<img …>`), and what it answers in the tag's place. */
function eachTag(html, names, fn) {
  const start = new RegExp(`<(?:${names})\\b`, 'gi')
  let out = ''
  let at = 0
  for (let m = start.exec(html); m; m = start.exec(html)) {
    const end = html.indexOf('>', start.lastIndex)
    if (end < 0) break
    out += html.slice(at, m.index) + fn(html.slice(m.index, end + 1))
    at = start.lastIndex = end + 1
  }
  return out + html.slice(at)
}
/** A page with fn over what's in each of its <style> blocks. */
function eachStyle(html, fn) {
  const start = /<style\b/gi
  const close = /<\/style/gi
  let out = ''
  let at = 0
  for (let m = start.exec(html); m; m = start.exec(html)) {
    const from = html.indexOf('>', start.lastIndex) + 1
    close.lastIndex = from
    const end = from ? close.exec(html) : null
    if (!end) break
    out += html.slice(at, from) + fn(html.slice(from, end.index))
    at = start.lastIndex = end.index
  }
  return out + html.slice(at)
}

const CSS_URL = /url\(\s{0,20}(?:"([^"\n]{1,2000})"|'([^'\n]{1,2000})'|([^\s'"()]{1,2000}))\s{0,20}\)/gi
/**
 * A page made to stand on its own: the pictures, styles and scripts it takes from its own folder, put inside it. (On the
 * computer they load through Cockpit; the phone has only what's sent.) Nothing outside the page's folder is read, and
 * nothing hidden in it.
 */
export function standAlone(html, file) {
  const home = path.dirname(path.resolve(file))
  let room = MAX_INSIDE
  // (one that isn't there is looked for once, however often the page names it: on Windows each look takes a third of a
  // millisecond, and a broken page can name it tens of thousands of times)
  const missing = new Set()
  const read = (from, href) => {
    if (!isLocal(href)) return null
    const key = `${from}|${href}`
    if (missing.has(key)) return null
    try {
      const abs = ownFile(home, path.resolve(from, decodeURIComponent(href.split('#')[0].split('?')[0])))
      const st = abs && fs.statSync(abs)
      if (st?.isFile() && st.size <= room) {
        room -= st.size
        return { abs, bytes: fs.readFileSync(abs) }
      }
    } catch {
      // not there, or not a name a file can have
    }
    missing.add(key)
    return null
  }
  const inside = (from, href) => {
    const f = read(from, href.trim())
    return f && `data:${mimeOf(f.abs).replace(/;\s*/, ';')};base64,${f.bytes.toString('base64')}`
  }
  const css = (text, from) =>
    text.replace(CSS_URL, (m, ...hrefs) => {
      const data = inside(from, hrefs.slice(0, 3).find(Boolean))
      return data ? `url(${data})` : m
    })
  const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find(v => v !== undefined) ?? ''
  let page = eachTag(String(html), 'link', tag => {
    if (!/stylesheet/i.test(attr(tag, 'rel'))) return tag
    const f = read(home, attr(tag, 'href'))
    return f ? `<style>${css(f.bytes.toString('utf8'), path.dirname(f.abs)).replace(/<\/style/gi, '<\\/style')}</style>` : tag
  })
  page = eachTag(page, 'img|script|source|video|audio|image|track', tag =>
    tag
      // (its other sizes, by name: with them gone the one picture that's inside is used)
      .replace(/\ssrcset\s*=\s*(["'])([^"']*)\1/i, (m, _q, sizes) => (isLocal(sizes.trim()) ? '' : m))
      .replace(/(\s(?:src|poster|href|xlink:href)\s*=\s*)(["'])([^"']+)\2/gi, (m, before, q, href) => {
        const data = inside(home, href)
        return data ? `${before}${q}${data}${q}` : m
      }),
  )
  return eachStyle(page, text => css(text, home)).replace(/(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/gi, (m, a, q, text) => (/url\(/i.test(text) ? a + q + css(text, home) + q : m))
}

/** The start of what a page says, for its first words: its scripts, styles and comments left out, and what's inside a
 *  long tag (a picture written out in it). However long the page is, only so much of it is looked at. */
export function startOf(html, most = 50_000) {
  let out = ''
  let at = 0
  while (out.length < most) {
    const tag = html.indexOf('<', at)
    if (tag < 0) return out + html.slice(at, at + most)
    out += html.slice(at, Math.min(tag, at + most))
    const quiet = /^<(?:(script|style|noscript|template|title)\b|!--)/i.exec(html.slice(tag, tag + 12))
    const close = quiet && new RegExp(quiet[1] ? `</${quiet[1]}\\b[^<>]{0,100}>` : '-->', 'gi')
    if (close) close.lastIndex = tag
    const end = close ? close.exec(html) && close.lastIndex : html.indexOf('>', tag) + 1
    if (!end) return out
    if (!quiet && end - tag < 500) out += html.slice(tag, end)
    at = end
  }
  return out
}

// ---- one card ---------------------------------------------------------------------------------------------------------

/** The marked passages of a note or document, as a piece; undefined when there are none. */
const marksOf = (marks, pieces) => {
  const list = Array.isArray(marks) ? cleanMarks(marks) : []
  return list.length ? pieces.json(list) : undefined
}
const headingOf = text => /^\s{0,3}#{1,3}\s+(\S.*)$/m.exec(text.slice(0, 2048))?.[1].trim().replace(/\s#+$/, '').trim() || ''
const bare = text => text.replace(/^---\r?\n[\s\S]{0,4000}?\r?\n---\r?\n?/, '').trim()
const beside = (rel, href) => path.posix.normalize(path.posix.join(path.posix.dirname(rel), decodeURIComponent(href.split('#')[0].split('?')[0])))

async function note(cfg, c, pieces, kept) {
  const n = readNote(cfg, c.ref)
  // (on the board every note is a sticky note, but a day of the journal and an old draft)
  const kind = c.ref.startsWith('journal/') ? 'journal' : c.ref.startsWith('drafts/') ? 'note' : 'sticky'
  return {
    title: kept.titles[c.ref] || headingOf(n.text) || firstLine(n.text) || 'An empty note',
    kind,
    // (one with no colour of its own is drawn in the one set for new notes)
    ...(kind === 'sticky' ? { color: c.color || cfg.stickyColor } : {}),
    say: clip(bare(n.text), SAY),
    body: pieces.text(n.text),
    assets: await assetsOf(n.text, notesRoot(cfg), href => resolveNote(cfg, beside(c.ref, href), { anyExt: true }), pieces),
    marks: marksOf(kept.marks[c.ref], pieces),
    file: n.mtime,
  }
}

function table(cfg, c, pieces) {
  const t = readTable(cfg, c.ref)
  return { title: t.title, body: pieces.json({ title: t.title, rows: t.rows, meta: t.meta }), file: t.mtime }
}
/** How a column's numbers look (money, dates), without what else is set for it: its choices and its rules say things too. */
const looks = set => (set?.type ? { type: set.type, ...(set.symbol ? { symbol: set.symbol } : {}) } : null)
/** A chart goes as what it draws, worked out here: what else is in its table, which may not be on the phone, stays. */
function chart(cfg, c, pieces, kept) {
  const { path: rel, range, kind, group, values } = parseChartRef(c.ref)
  if (!range) return null
  // (and one of a table kept private says what's in the table)
  if (kept.privateTables.has(rel)) return 'private'
  const t = readTable(cfg, rel)
  const drawn = chartFrom(t.rows, valuesOf(t.rows), t.meta, range, group)
  const body = drawn ? { ...drawn, series: drawn.series.map(s => ({ ...s, set: looks(s.set) })), labelSet: looks(drawn.labelSet) } : { labels: [], series: [], labelSet: null }
  return { title: chartTitle(t.title, drawn, range, t.rows.length), kind, ...(values ? { values } : {}), body: pieces.json(body), file: t.mtime }
}

/** The agent an entry came from ("Claude · its-folder"), or undefined: the user sent it. */
const agentOf = from => (from && from !== 'you' && from !== 'Send to' ? from.split(' · ')[0].trim() : undefined)

const LINES = { code: 14, text: 14, json: 14, diff: 14, csv: 8 }
/** What an entry holds, by its format: its words for the card, and the pieces that open it. */
async function item(cfg, c, pieces) {
  const e = getShown(c.ref)
  const out = {
    title: e.title || 'Untitled',
    by: agentOf(e.from),
    fmt: e.format,
    src: e.kind,
    ...(e.language ? { lang: e.language } : {}),
    ...(e.note ? { note: e.note } : {}),
    ...(e.url ? { url: e.url } : {}),
    ...(e.siteName ? { site: e.siteName } : {}),
    ...(e.byline ? { byline: e.byline } : {}),
    shownAt: Date.parse(e.shownAt || e.createdAt) || 0,
  }
  if (e.format === 'link') return { ...out, say: clip(e.excerpt || '', 300) }
  const st = entryState(e)
  if (!st.exists) return { ...out, gone: true }
  out.file = st.mtime
  out.marks = marksOf(e.marks, pieces)
  const send = async (abs, size) => {
    if (size > MAX_FILE) return void (out.big = size)
    out.blob = pieces.file(abs)
    out.mime = mimeOf(abs)
    out.size = size
  }
  switch (e.format) {
    case 'image': {
      const small = await shrunk(e.path, CARD_WIDE)
      // (the whole picture, at the size a phone can show; a huge one that can't be made smaller stays here)
      const view = st.size > 900_000 ? await shrunk(e.path, PHONE_WIDE) : null
      const whole = view && fs.statSync(view).size < st.size ? view : e.path
      await send(whole, fs.statSync(whole).size)
      if (small) out.pic = pieces.file(small)
      else if (out.blob && st.size < 400_000) out.pic = out.blob
      return out
    }
    case 'pdf':
    case 'video':
    case 'audio': {
      await send(e.path, st.size)
      const face = e.format === 'audio' ? null : await faceOf(e.path)
      if (face) out.pic = pieces.file(face)
      return out
    }
    case 'html': {
      if (st.size > MAX_FILE) return { ...out, big: st.size }
      const html = fs.readFileSync(e.path, 'utf8')
      // (a long run of spaces is slow to go through: one will do)
      out.say = clip(htmlToText(startOf(html).replace(/[ \t]{2,}/g, ' ')), 700)
      const own = standAlone(localLinksRelative(html, e.path), e.path)
      const whole = withKeeper(own)
      out.body = pieces.text(whole)
      // (with what's inside it: a heavy page is fetched when it's opened, not ahead)
      out.size = Buffer.byteLength(whole)
      if (e.pageState && Object.keys(e.pageState).length) out.state = pieces.json(e.pageState)
      const face = await faceOfPage(own)
      if (face) out.pic = pieces.file(face)
      return out
    }
    case 'docx': {
      const o = await readOffice(e)
      if (o.previewError) return { ...out, cant: o.previewError }
      const html = o.html || ''
      // (its pictures are in it, as text: a report full of photos gets bigger than its file)
      const size = Buffer.byteLength(html)
      if (size > MAX_FILE) out.big = size
      else Object.assign(out, { body: pieces.text(html), size })
      out.say = clip(htmlToText(html), 700)
      const face = await faceOf(e.path)
      if (face) out.pic = pieces.file(face)
      return out
    }
    case 'sheet': {
      const first = await readOffice(e)
      if (first.previewError) return { ...out, cant: first.previewError }
      const sheets = []
      for (let i = 0; i < Math.min(first.sheets.length, MAX_SHEETS); i++) {
        const s = (i === 0 ? first : await readOffice(e, { sheet: i })).sheets[i]
        sheets.push({ name: s.name, total: s.total, cols: s.cols, rows: s.rows || [] })
      }
      out.body = pieces.json({ sheets, more: Math.max(0, first.sheets.length - MAX_SHEETS) })
      out.grid = (sheets[0]?.rows || []).slice(0, 8).map(r => r.slice(0, 6).map(v => clip(String(v ?? ''), 40)))
      return out
    }
    case 'slides': {
      const o = await readOffice(e)
      const pdf = keptPdf(e.path)
      if (o.previewError && !pdf) return { ...out, cant: o.previewError }
      out.body = pieces.json({ slides: o.slides || [] })
      out.say = clip((o.slides || []).slice(0, 4).map(s => s.lines.join('\n')).join('\n\n'), 500)
      if (pdf && fs.statSync(pdf).size <= MAX_FILE) out.pdf = pieces.file(pdf)
      const face = await faceOf(pdf ?? e.path)
      if (face) out.pic = pieces.file(face)
      return out
    }
    case 'compare': {
      const r = readShown(e.id)
      out.body = pieces.json({ left: r.text ?? '', right: r.text2 ?? '', names: [path.basename(e.path), path.basename(e.path2 || '')] })
      return out
    }
    case 'article': {
      const { text = '' } = readShown(e.id)
      out.body = pieces.text(text)
      out.say = clip(e.excerpt || htmlToText(text), 500)
      return out
    }
    case 'markdown':
    case 'mermaid':
    case 'code':
    case 'text':
    case 'json':
    case 'csv':
    case 'diff': {
      const r = readShown(e.id)
      const text = r.text ?? ''
      out.body = pieces.text(text)
      if (r.truncated) out.cut = true
      if (e.format === 'markdown') {
        out.say = clip(bare(text), SAY)
        if (e.kind === 'file') out.assets = await assetsOf(text, path.dirname(e.path), href => resolveShownFile(e, href), pieces)
      } else if (e.format !== 'mermaid') out.say = clip(text.split('\n').slice(0, LINES[e.format]).map(l => clip(l, 120)).join('\n'), 900)
      return out
    }
    default:
      return { ...out, cant: 'This kind of file opens on your computer.' }
  }
}

const draft = (cfg, c, pieces) => {
  const d = readDraft(cfg, c.ref)
  return { title: d.title, kind: d.kind, say: clip(d.body, 600), body: pieces.json({ kind: d.kind, to: d.to, subject: d.subject, body: d.body }), file: d.mtime }
}
const study = (cfg, c, pieces) => {
  const d = readDeck(cfg, c.ref)
  return { title: d.title, count: d.cards.length, say: clip(d.cards.slice(0, 5).map(x => x.q).join('\n'), 400), body: pieces.json({ title: d.title, cards: d.cards.map(({ q, a, choices, hint, why }) => ({ q, a, choices, hint, why })) }), file: d.mtime }
}
const listen = (_cfg, c, pieces) => {
  const l = listenOf(c.listen)
  return l && { title: c.title || l.parts[0].title || 'To listen to', count: l.parts.length, say: clip(l.parts.map(p => p.say).join('\n\n'), 500), body: pieces.json(l) }
}
const tour = (_cfg, c, _pieces, kept) => {
  const t = tourOf(c.tour)
  if (!t) return null
  // (what's said at a card kept private is about that card)
  const stops = t.stops.filter(s => !s.cards.some(id => kept.privateCards.has(id)))
  return stops.length || !t.stops.length ? { title: c.title || 'A tour', stops: stops.map(s => ({ cards: s.cards, say: s.say, ...(s.label ? { label: s.label } : {}) })) } : 'private'
}
const shape = (_cfg, c) => {
  const s = shapeOf(c.shape)
  return s && { title: clip(s.text.replace(/[*_`#]/g, '').trim().split('\n')[0] || '', 80), shape: s }
}
const section = (_cfg, c) => ({ title: c.title || '', ...(c.folded ? { folded: true } : {}) })

const READ = { item, note, table, chart, draft, study, listen, tour, shape, section }

// ---- the board --------------------------------------------------------------------------------------------------------

const boardOf = c => c.space || 'main'
const middleOf = b => ({ x: b.x + (b.w || 0) / 2, y: b.y + (b.h || 0) / 2 })
const isIn = (b, p) => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h
const tidy = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== null))

/** Tells the groups a card is in, as the board reckons it: the one that holds it (folded or put away, it says so itself),
 *  or those its middle is in; and the groups those are in, in turn. */
function groupsFor(all) {
  const byId = new Map(all.map(c => [c.id, c]))
  const holderOf = c => (byId.get(c.inside)?.type === 'section' ? byId.get(c.inside) : null)
  // (one that's folded, put away or held itself has nothing lying in it: what it has says so)
  const open = all.filter(c => c.type === 'section' && !c.folded && !c.tucked && !holderOf(c))
  const lyingIn = c => open.filter(s => s.id !== c.id && boardOf(s) === boardOf(c) && isIn(s, middleOf(c)) && !(c.type === 'section' && c.w * c.h >= s.w * s.h))
  const known = new Map()
  const of = c => {
    if (!known.has(c.id)) {
      known.set(c.id, []) // (two that hold each other, in a file that's broken, end here)
      const holder = holderOf(c)
      known.set(c.id, [...new Set((holder ? [holder] : lyingIn(c)).flatMap(s => [s, ...of(s)]))])
    }
    return known.get(c.id)
  }
  return of
}

/** The box round a drawing; a text's by its letters, give or take (as web/src/drawGeo.ts reckons it). */
function roundOf(d) {
  if (d.kind === 'box') return d.rect
  if (d.kind === 'text') {
    const lines = d.text.split('\n')
    return { ...d.at, w: Math.max(...lines.map(l => l.length)) * 10, h: lines.length * 24 }
  }
  const [xs, ys] = [0, 1].map(i => d.points.map(p => p[i]))
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}
const touch = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** What a card whose contents are hidden on the board says for itself: where it lies, what kind it is and whose. */
const PLAIN = new Set(['id', 't', 'kind', 'fmt', 'src', 'size', 'by', 'at', 'x', 'y', 'w', 'h', 'color', 'dia', 'inside', 'small', 'away'])
/** Such a card: all the rest of it, its title too, is under `real`, which the phone shows only when it's asked to. */
function hidden(card) {
  const out = { title: 'Hidden', veiled: true, real: {}, ...(card.shape ? { shape: { ...card.shape, text: '' } } : {}) }
  for (const [k, v] of Object.entries(card)) (PLAIN.has(k) ? out : out.real)[k] = v
  return out
}

/** fn over a list, a few at a time (making a page's picture takes a moment), its answers in the list's order. Going
 *  through a big board, whatever else Cockpit is asked meanwhile is let in between. */
async function few(list, fn) {
  const out = []
  let next = 0
  let since = performance.now()
  const worker = async () => {
    while (next < list.length) {
      const i = next++
      out[i] = await fn(list[i])
      if (performance.now() - since < 12) continue
      await new Promise(r => setImmediate(r))
      since = performance.now()
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  return out
}

/**
 * One board's index, its contents put in `pieces` ({ text, json, file }: each keeps one and answers its name).
 * `waiting`: what an agent showed that no window has put on a board yet ({ id }), listed first and without a place.
 */
export async function packBoard(cfg, b, space, pieces, { waiting = [] } = {}) {
  const all = b.cards.filter(c => c && typeof c.id === 'string')
  const mine = all.filter(c => boardOf(c) === space.id && typeof c.ref === 'string')
  const groupsOf = groupsFor(all)
  // (a whole board kept private from agents: this one was put on the phone by hand, another was not)
  const closed = new Set(b.spaces.filter(s => s.agents === 'private' && s.id !== space.id).map(s => s.id))
  const isPrivate = c => c.agents === 'private' || closed.has(boardOf(c)) || groupsOf(c).some(s => s.agents === 'private')
  // (tucked away, at the top edge of the board: on the phone it has a place of its own. What's on the shelf stays there)
  const isAway = c => !!c.tucked || groupsOf(c).some(s => s.tucked)
  const isShelved = c => [c, ...groupsOf(c)].some(s => s.tucked && s.shelf)
  const secret = all.filter(isPrivate)
  const kept = { titles: readTitles(), marks: readNoteMarks(), privateCards: new Set(secret.map(c => c.id)), privateTables: new Set(secret.filter(c => c.type === 'table').map(c => c.ref)) }
  const stay = { private: 0, kinds: {} }

  const fresh = waiting.filter(w => !mine.some(c => c.type === 'item' && c.ref === w.id))
  const unplaced = await few(fresh, async w => {
    const made = await item(cfg, { ref: w.id }, pieces).catch(() => null)
    return made && tidy({ id: `new-${w.id}`, t: 'item', ...made, at: made.shownAt, shownAt: undefined, file: undefined })
  })
  const placed = await few(
    mine.filter(c => !isShelved(c)),
    async c => {
      if (kept.privateCards.has(c.id)) return void stay.private++
      if (STAYS.has(c.type) || !READ[c.type]) return void (stay.kinds[c.type] = (stay.kinds[c.type] || 0) + 1)
      let made
      try {
        made = await READ[c.type](cfg, c, pieces, kept)
      } catch (e) {
        // its file is gone (the board says so on its card, and so does the phone), or it can't be read
        const gone = e.code === 'ENOENT' || e.status === 404
        made = { title: c.title || kept.titles[c.ref] || (gone ? 'A card whose file is gone' : 'A card'), ...(gone ? { gone: true } : { cant: 'Cockpit could not read this card.' }) }
      }
      if (made === 'private') return void stay.private++
      if (!made) return
      const { file, shownAt, ...rest } = made
      const card = tidy({
        id: c.id,
        t: c.type,
        ...rest,
        by: c.madeBy || made.by,
        at: Math.round(Math.max(c.added || 0, c.changed || 0, file || 0, shownAt || 0)) || undefined,
        x: Math.round(c.x),
        y: Math.round(c.y),
        w: Math.round(c.w),
        h: Math.round(c.h),
        color: c.color ?? made.color,
        cap: c.type === 'section' || c.type === 'shape' ? undefined : captionOf(c.caption)?.text,
        dia: c.diagram,
        inside: c.inside,
        small: c.folded && c.type !== 'section' ? true : undefined,
        away: isAway(c) || undefined,
      })
      // (a group has no contents of its own to hide)
      return c.veiled && c.type !== 'section' ? hidden(card) : card
    },
  )
  const cards = [...unplaced, ...placed].filter(Boolean)
  const here = new Set(cards.map(c => c.id))
  // (what's drawn on a private card, or in a private group, goes with it: words as soon as they touch it)
  const shut = secret.filter(c => boardOf(c) === space.id)
  const isShut = d => {
    const round = roundOf(d)
    return shut.some(c => (d.kind === 'text' ? touch(c, round) : isIn(c, middleOf(round))))
  }
  return {
    v: 1,
    id: space.id,
    name: space.name,
    cards,
    links: b.links.filter(l => here.has(l.from) && here.has(l.to)),
    drawings: b.drawings.filter(d => d.space === space.id && !isShut(d)).map(({ space: _s, ...d }) => d),
    stay,
  }
}

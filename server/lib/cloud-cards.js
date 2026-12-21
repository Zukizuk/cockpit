// The cloud space's cards other than notes and tables (docs/cloud-space.md, "Card shapes"): for each type, what the card
// holds on the VPS (`card` and `files`) and how it is read from, and written to, what Cockpit keeps here. cloud.js does
// the syncing; this only says what each kind is made of.
//
// read(cfg, n, ctx) takes a board card (n: { type, ref, + its fields }) and answers { card, files } as it goes up, with
// this board's card ids still in it (cloud.js turns them into cloud ids), or null when it can't go up.
// write(cfg, type, rec, ctx) takes what came down (rec.card with this board's card ids, rec.files with their bytes) and
// makes or updates what Cockpit keeps; answers { ref } (and { conflict: true } when the file changed here meanwhile).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DATA_DIR, within, writeFileAtomic } from './config.js'
import { captionOf, listenOf, shapeOf, tourOf } from './board.js'
import { CONTENT_EXT, TEXT_FORMATS, looksLikeText, mimeOf } from './files.js'
import { contentDir, excerptOf, cleanTags, getShown, newId, putShown } from './shown.js'
import { notesChanged } from './notes.js'
import { readDraft, resolveDraft } from './drafts.js'
import { readDeck, resolveDeck, tidyCard } from './study.js'
import { listFolder } from './folders.js'

/** The card types that go up besides notes, tables and sections. */
export const CARD_KINDS = new Set(['item', 'draft', 'study', 'chart', 'shape', 'tour', 'listen', 'folder'])
export const MAX_FILE = 20 * 1024 * 1024
const AGENTS = new Set(['shared', 'private'])

// ---- what every card carries ------------------------------------------------------------------------------------------

/** The card's own data as the cloud keeps it (and as the board keeps it): from a board card or from `card` alike. */
export function fieldsOf(type, src) {
  const out = {}
  const caption = type === 'shape' || type === 'section' ? null : captionOf(src?.caption)
  if (caption) out.caption = caption
  if (src?.locked === true) out.locked = true
  if (src?.veiled === true) out.veiled = true
  if (typeof src?.madeBy === 'string' && src.madeBy.trim()) out.madeBy = src.madeBy.trim().slice(0, 40)
  if (AGENTS.has(src?.agents)) out.agents = src.agents
  if (type === 'shape') {
    const shape = shapeOf(src?.shape)
    if (shape) out.shape = shape
  } else if (type === 'tour') {
    const tour = tourWith(src?.tour)
    if (tour) out.tour = tour
    if (typeof src?.title === 'string' && src.title.trim()) out.title = src.title.trim().slice(0, 80)
  } else if (type === 'listen') {
    const listen = listenOf(src?.listen)
    if (listen) out.listen = listen
    if (typeof src?.title === 'string' && src.title.trim()) out.title = src.title.trim().slice(0, 80)
  }
  return out
}
/** A tour as kept, with the tour that plays after it (the board's own sanitiser leaves that out). */
function tourWith(t) {
  const o = tourOf(t)
  if (!o) return null
  return typeof t.next === 'string' && t.next ? { ...o, next: t.next.slice(0, 80) } : o
}
/** The card ids inside a card (a tour's stops, the tour that follows), turned by `fn` (a falsy answer drops the id). */
export function mapIds(card, fn) {
  if (!card?.tour) return card
  const stops = []
  for (const s of card.tour.stops || []) {
    const cards = s.cards.map(fn).filter(Boolean)
    if (cards.length) stops.push({ ...s, cards })
  }
  const next = card.tour.next ? fn(card.tour.next) : ''
  const { next: _n, ...rest } = card.tour
  return { ...card, tour: { ...rest, stops, ...(next ? { next } : {}) } }
}

export const bytesOf = f => (typeof f?.text === 'string' ? Buffer.from(f.text, 'utf8') : Buffer.from(String(f?.b64 ?? ''), 'base64'))
export const shaOf = f => crypto.createHash('sha1').update(bytesOf(f)).digest('hex')
/** The files' fingerprints, name by name (what is compared, never the bytes). */
export const shasOf = files => Object.fromEntries(Object.entries(files || {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, f]) => [k, f?.sha1 ?? shaOf(f)]))

/** Only a file that is still the one that was read when the round began may be written over. */
const changedSince = (abs, base) => {
  try {
    return base != null && Math.abs(fs.statSync(abs).mtimeMs - base) > 2
  } catch {
    return false
  }
}
const cloudFilesDir = cloud => path.join(DATA_DIR, 'cloud', 'files', String(cloud).replace(/[^\w-]/g, '_'))
const safeName = n => String(n || 'file').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 120) || 'file'

// ---- item: a shown entry ------------------------------------------------------------------------------------------------

const ENTRY_KEYS = ['kind', 'format', 'language', 'title', 'note', 'from', 'tags', 'url', 'siteName', 'byline', 'excerpt', 'image', 'words', 'readError', 'pageState', 'marks']
const REQUIRED = new Set(['kind', 'format', 'title'])

const itemRead = (cfg, n) => {
  let e
  try {
    e = getShown(n.ref)
  } catch {
    return null
  }
  if (!['content', 'link', 'file'].includes(e.kind)) return null
  const entry = {}
  for (const k of ENTRY_KEYS) if (e[k] !== undefined && e[k] !== '' && !(Array.isArray(e[k]) && !e[k].length)) entry[k] = e[k]
  const files = {}
  let ref = ''
  try {
    if (e.kind === 'content') {
      ref = `content.${CONTENT_EXT[e.format] || 'txt'}`
      files[ref] = { text: fs.readFileSync(e.path, 'utf8') }
    } else if (e.kind === 'link') {
      if (e.path && fs.existsSync(e.path)) {
        ref = 'article.html'
        files[ref] = { text: fs.readFileSync(e.path, 'utf8') }
      }
    } else {
      if (!e.path || fs.statSync(e.path).size > MAX_FILE) return null
      ref = safeName(path.basename(e.path))
      const bytes = fs.readFileSync(e.path)
      files[ref] = TEXT_FORMATS.has(e.format) && looksLikeText(e.path) && Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes) ? { text: bytes.toString('utf8') } : { b64: bytes.toString('base64'), mime: mimeOf(e.path) }
    }
  } catch {
    return null
  }
  return { card: { ref, entry, ...fieldsOf('item', n) }, files }
}

const itemWrite = (cfg, rec, ctx) => {
  const e = rec.card?.entry
  if (!e || typeof e !== 'object' || !['content', 'link', 'file'].includes(e.kind)) return null
  const ref = String(rec.card.ref || '')
  const f = ref ? rec.files?.[ref] : null
  let had = null
  if (ctx.node?.ref) {
    try {
      had = getShown(ctx.node.ref)
    } catch {
      // gone here: made again
    }
  }
  if (!had && e.kind !== 'link' && !f) return null
  const entry = had ? { ...had } : { id: newId(), createdAt: new Date().toISOString(), shownAt: new Date().toISOString(), seen: true, tags: [] }
  for (const k of ENTRY_KEYS) {
    if (e[k] !== undefined) entry[k] = e[k]
    else if (had && !REQUIRED.has(k)) delete entry[k]
  }
  entry.kind = e.kind
  entry.format = String(e.format || (e.kind === 'link' ? 'link' : 'text'))
  entry.title = String(e.title || '').trim().slice(0, 200) || 'Untitled'
  entry.tags = cleanTags(entry.tags)
  if (f) {
    const bytes = bytesOf(f)
    if (e.kind === 'file') {
      const dir = cloudFilesDir(ctx.cloud)
      fs.mkdirSync(dir, { recursive: true })
      const file = path.join(dir, safeName(ref))
      writeFileAtomic(file, bytes)
      entry.path = file
    } else {
      // (a kept page of Cockpit's own is written in place; anything else gets a file of its own)
      const ext = e.kind === 'link' ? 'html' : CONTENT_EXT[entry.format] || 'txt'
      const file = had?.path && within(contentDir(), had.path) ? had.path : path.join(contentDir(), `${entry.id}.${ext}`)
      if (changedSince(file, ctx.baseMtime)) return { conflict: true }
      fs.mkdirSync(path.dirname(file), { recursive: true })
      writeFileAtomic(file, bytes)
      entry.path = file
      if (e.kind === 'content' && !e.excerpt) entry.excerpt = excerptOf(bytes.toString('utf8'))
    }
  } else if (!had) entry.path = ''
  putShown(entry)
  return { ref: entry.id }
}

// ---- draft and study: a .json in the notes folder ---------------------------------------------------------------------

const line = (v, n) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n)
const draftRead = (cfg, n) => {
  let d
  try {
    d = readDraft(cfg, n.ref)
  } catch {
    return null
  }
  const form = { kind: d.kind, to: d.to, subject: d.subject, body: d.body, by: d.by }
  return { card: { ref: 'draft.json', ...fieldsOf('draft', n) }, files: { 'draft.json': { text: JSON.stringify(form) } } }
}
function jsonFile(rec, name) {
  try {
    const j = JSON.parse(String(rec.files?.[name]?.text ?? ''))
    return j && typeof j === 'object' ? j : null
  } catch {
    return null
  }
}
/** The path a made-here file goes to (the one the card has, while its file is there). */
function fileFor(cfg, rel, resolve, dflt) {
  if (rel) {
    try {
      const abs = resolve(cfg, rel)
      if (fs.existsSync(abs)) return { rel, abs }
    } catch {
      // not one of its kind: a new one
    }
  }
  return { rel: dflt, abs: resolve(cfg, dflt) }
}
const draftWrite = (cfg, rec, ctx) => {
  const d = jsonFile(rec, 'draft.json')
  if (!d) return null
  const { rel, abs } = fileFor(cfg, ctx.node?.ref, resolveDraft, `messages/cloud-${ctx.cloud}.json`)
  if (changedSince(abs, ctx.baseMtime)) return { conflict: true }
  let raw = {}
  try {
    raw = JSON.parse(fs.readFileSync(abs, 'utf8'))
  } catch {
    // new
  }
  const kind = d.kind === 'message' ? 'message' : 'email'
  const out = {
    kind,
    to: line(d.to, 1000),
    subject: kind === 'message' ? '' : line(d.subject, 300),
    body: String(d.body ?? '').replace(/\r\n?/g, '\n').slice(0, 50_000),
    rev: Math.max(0, Number(raw.rev) || 0) + 1,
    by: d.by === 'claude' ? 'claude' : 'you',
    at: new Date().toISOString(),
    ...(raw.madeFor ? { madeFor: raw.madeFor } : {}),
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  writeFileAtomic(abs, JSON.stringify(out, null, 2))
  notesChanged()
  return { ref: rel }
}

const studyRead = (cfg, n) => {
  let d
  try {
    d = readDeck(cfg, n.ref)
  } catch {
    return null
  }
  return { card: { ref: 'deck.json', ...fieldsOf('study', n) }, files: { 'deck.json': { text: JSON.stringify({ title: d.title, cards: d.cards, results: d.results }) } } }
}
const studyWrite = (cfg, rec, ctx) => {
  const d = jsonFile(rec, 'deck.json')
  if (!d || !Array.isArray(d.cards)) return null
  const { rel, abs } = fileFor(cfg, ctx.node?.ref, resolveDeck, `study/cloud-${ctx.cloud}.json`)
  if (changedSince(abs, ctx.baseMtime)) return { conflict: true }
  let was = null
  try {
    was = readDeck(cfg, rel)
  } catch {
    // new
  }
  const used = new Set()
  const cards = d.cards.slice(0, 500).map((c, i) => {
    let t
    try {
      t = tidyCard(c, i + 1)
    } catch {
      t = { q: line(c?.q, 2000), a: line(c?.a, 2000) }
    }
    let id = typeof c?.id === 'string' && c.id && !used.has(c.id) ? c.id.slice(0, 40) : `c${i + 1}`
    while (used.has(id)) id += 'x'
    used.add(id)
    return { id, ...t }
  })
  // what the person got right and wrong stays unless the VPS sends some of its own
  const results = d.results && typeof d.results === 'object' && Object.keys(d.results).length ? d.results : was?.results || {}
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  writeFileAtomic(abs, JSON.stringify({ title: String(d.title || '').trim().slice(0, 120) || 'Flashcards', cards, results }, null, 2))
  notesChanged()
  return { ref: rel }
}

// ---- chart, folder ------------------------------------------------------------------------------------------------------

const chartRead = (cfg, n, ctx) => {
  const i = String(n.ref).indexOf('#')
  if (i < 1) return null
  const table = ctx.cloudOfPath(n.ref.slice(0, i))
  return table ? { card: { ref: `${table}${n.ref.slice(i)}`, ...fieldsOf('chart', n) }, files: {} } : null
}
const chartWrite = (cfg, rec, ctx) => {
  const m = /^([^#]+)(#.*)$/.exec(String(rec.card?.ref || ''))
  const local = m && ctx.pathOfCloud(m[1])
  return local ? { ref: `${local}${m[2]}` } : null
}

const folderRead = (cfg, n) => {
  let l
  try {
    l = listFolder(n.ref)
  } catch {
    return null
  }
  const listing = { path: l.path, name: l.name, entries: l.entries.slice(0, 500), more: l.more + Math.max(0, l.entries.length - 500) }
  return { card: { ref: 'listing.json', title: l.name, folder: { name: l.name, path: l.path }, ...fieldsOf('folder', n) }, files: { 'listing.json': { text: JSON.stringify(listing) } } }
}

// ---- shape, tour, listen: all in the card ------------------------------------------------------------------------------

const inCard = type => (cfg, n) => {
  const f = fieldsOf(type, n)
  if (type === 'shape' ? !f.shape : type === 'tour' ? !f.tour : !f.listen) return null
  return { card: { ref: '', ...f }, files: {} }
}
const inCardWrite = type => (cfg, rec, ctx) => {
  const f = fieldsOf(type, rec.card)
  if (type === 'shape' ? !f.shape : type === 'tour' ? !f.tour : !f.listen) return null
  return { ref: ctx.node?.ref || `cloud-${ctx.cloud}` }
}

const ADAPTERS = {
  item: { read: itemRead, write: itemWrite },
  draft: { read: draftRead, write: draftWrite },
  study: { read: studyRead, write: studyWrite },
  chart: { read: chartRead, write: chartWrite },
  // (read-only on the VPS: what the folder held on the PC is shown there, nothing comes back)
  folder: { read: folderRead, write: () => null, upOnly: true },
  shape: { read: inCard('shape'), write: inCardWrite('shape') },
  tour: { read: inCard('tour'), write: inCardWrite('tour') },
  listen: { read: inCard('listen'), write: inCardWrite('listen') },
}
export const adapterOf = type => ADAPTERS[type]

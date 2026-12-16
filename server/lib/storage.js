// Storage: files Cockpit keeps that no card uses any more. Removing a card deletes nothing, so they pile up. This
// finds them and, on a press, moves them to DATA_DIR/archive/<date>/<kind>/ for the person to open and empty
// themselves. Nothing is deleted here, and a file the person owns (anywhere outside Cockpit's own folders) is never
// moved: for those only the shown entry is hidden.
//
// Everything goes to one archive folder, working pages included. notes.js archives to <notes>/.archive, but that is a
// hidden folder inside the notes, and one place to open and empty is what this is for.
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, within, writeFileAtomic } from './config.js'
import { notesRoot } from './notes.js'
import { listShown, shownDir, shownChanged, pastedDir } from './shown.js'
import { drawingsDir } from './drawings.js'
import { outputsDir, clearedDir, outputsChanged } from './outputs.js'

const DAY = 86_400_000
const GRACE = DAY // anything made or changed within this is left alone: a card may be on its way
const CLEARED_DAYS = 30
const KINDS = ['pages', 'pictures', 'shown', 'drawings', 'outputs']
const LABELS = { pages: 'Pages Claude made', pictures: 'Pasted pictures', shown: 'Shown items', drawings: 'Chat drawings', outputs: 'Old Outputs' }
// the id of a shown entry or an output group (shown.js ID_RE, without the anchors)
const ID_TOKEN = /[a-z0-9]{6,12}-[0-9a-f]{16}/g

export const archiveDir = () => path.join(DATA_DIR, 'archive')
const keyOf = p => path.resolve(p).toLowerCase()
const mtimeOf = p => {
  try {
    return fs.statSync(p).mtimeMs
  } catch {
    return 0
  }
}
const sizeOf = p => {
  let n = 0
  try {
    const st = fs.statSync(p)
    if (!st.isDirectory()) return st.size
    for (const e of fs.readdirSync(p)) n += sizeOf(path.join(p, e))
  } catch {}
  return n
}

/** Every id-shaped word in a file: how the board, pins, comments and the cloud space say "this entry" without us
 * having to know each card type. Over-matching only keeps a file; it never loses one. */
function idsIn(file, into) {
  try {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(ID_TOKEN)) into.add(m[0])
  } catch {}
}

function idsInUse() {
  const used = new Set()
  idsIn(path.join(DATA_DIR, 'board.json'), used)
  idsIn(path.join(DATA_DIR, 'pinned.json'), used)
  idsIn(path.join(DATA_DIR, 'comments.json'), used)
  // (a card in Recently removed comes back to what it showed)
  idsIn(path.join(DATA_DIR, 'removed.json'), used)
  const cloud = path.join(DATA_DIR, 'cloud')
  idsIn(path.join(cloud, 'state.json'), used)
  try {
    for (const n of fs.readdirSync(path.join(cloud, 'standin'))) if (n.endsWith('.json')) idsIn(path.join(cloud, 'standin', n), used)
  } catch {}
  return used
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** Files the live (not cleared) output groups list, which keep a page or a drawing in use. */
function filesInOutputs() {
  const out = new Set()
  let names = []
  try {
    names = fs.readdirSync(outputsDir()).filter(n => n.endsWith('.json'))
  } catch {}
  for (const n of names) {
    const g = readJson(path.join(outputsDir(), n))
    if (!g || g.hidden) continue
    for (const i of g.items || []) for (const f of [i.target, i.text]) if (typeof f === 'string' && f && f.length < 1000) out.add(keyOf(f))
  }
  return out
}

function ownedKind(cfg, file) {
  if (!file) return ''
  if (within(pastedDir(), file)) return 'pictures'
  if (within(path.join(notesRoot(cfg), 'pages'), file)) return 'pages'
  if (within(path.join(shownDir(), 'content'), file)) return 'shown'
  return ''
}

function shownCandidates(cfg, now, used, outFiles) {
  const out = []
  const all = listShown({ includeHidden: true })
  const byFile = new Map() // file -> how many entries show it
  for (const e of all) for (const f of [e.path, e.original?.path]) if (f) byFile.set(keyOf(f), (byFile.get(keyOf(f)) || 0) + 1)
  for (const e of all) {
    try {
      if (used.has(e.id) || e.later || e.pinned || e.starred) continue
      const entryFile = path.join(shownDir(), `${e.id}.json`)
      const files = []
      for (const f of [e.path, e.original?.path]) {
        if (!f || !ownedKind(cfg, f) || !fs.existsSync(f)) continue
        if (byFile.get(keyOf(f)) > 1 || outFiles.has(keyOf(f))) continue // another entry or an output still shows it
        files.push(f)
      }
      const owned = e.path ? ownedKind(cfg, e.path) : ''
      // an entry already hidden with nothing left to move is done with
      if (e.hidden && !files.length) continue
      const at = Math.max(mtimeOf(entryFile), ...files.map(mtimeOf))
      if (now - at < GRACE) continue
      if (e.path && owned && outFiles.has(keyOf(e.path))) continue
      const kind = owned === 'pictures' || owned === 'pages' ? owned : 'shown'
      out.push({ kind, id: e.id, file: e.path || undefined, files, title: e.title || path.basename(e.path || '') || 'Untitled', bytes: files.reduce((n, f) => n + sizeOf(f), 0), at: new Date(at).toISOString(), entry: e })
    } catch {}
  }
  return out
}

function drawingCandidates(now, outFiles, taken) {
  const out = []
  let names = []
  try {
    names = fs.readdirSync(drawingsDir())
  } catch {}
  for (const n of names) {
    try {
      const f = path.join(drawingsDir(), n)
      const st = fs.statSync(f)
      if (!st.isFile() || now - st.mtimeMs < GRACE || outFiles.has(keyOf(f)) || taken.has(keyOf(f))) continue
      out.push({ kind: 'drawings', file: f, files: [f], title: n.replace(/-[0-9a-f]{10}\.html$/, '').replace(/-/g, ' ') || n, bytes: st.size, at: new Date(st.mtimeMs).toISOString() })
    } catch {}
  }
  return out
}

function outputCandidates(now, used) {
  const out = []
  let names = []
  try {
    names = fs.readdirSync(clearedDir()).filter(n => n.endsWith('.json'))
  } catch {}
  for (const n of names) {
    try {
      const f = path.join(clearedDir(), n)
      const st = fs.statSync(f)
      const g = readJson(f)
      if (now - st.mtimeMs < CLEARED_DAYS * DAY || (g?.id && used.has(g.id))) continue
      const title = [g?.project, g?.from].filter(Boolean).join(' · ') || n.replace(/\.json$/, '')
      out.push({ kind: 'outputs', id: g?.id, file: f, files: [f], title, bytes: st.size, at: new Date(st.mtimeMs).toISOString() })
    } catch {}
  }
  return out
}

function scan(cfg, now = Date.now()) {
  const used = idsInUse()
  const outFiles = filesInOutputs()
  const shownItems = shownCandidates(cfg, now, used, outFiles)
  // a drawing a shown entry still points at is in use too
  const taken = new Set(listShown({ includeHidden: true }).filter(e => e.path).map(e => keyOf(e.path)))
  return [...shownItems, ...drawingCandidates(now, outFiles, taken), ...outputCandidates(now, used)]
}

/** What no card uses, by kind, with sizes. Nothing is changed. */
export function unused(cfg, now = Date.now()) {
  const found = scan(cfg, now)
  const groups = KINDS.map(kind => {
    const items = found.filter(i => i.kind === kind).map(i => ({ ...(i.id ? { id: i.id } : {}), ...(i.file ? { file: i.file } : {}), title: i.title, bytes: i.bytes, at: i.at }))
    return { kind, label: LABELS[kind], count: items.length, bytes: items.reduce((n, i) => n + i.bytes, 0), items }
  }).filter(g => g.count)
  return { groups, totalBytes: groups.reduce((n, g) => n + g.bytes, 0), archive: { dir: archiveDir(), bytes: sizeOf(archiveDir()) } }
}

function moveTo(file, dir) {
  fs.mkdirSync(dir, { recursive: true })
  let target = path.join(dir, path.basename(file))
  if (fs.existsSync(target)) target = target.replace(/(\.\w+)?$/, m => `-${Date.now()}${m}`)
  try {
    fs.renameSync(file, target)
  } catch (e) {
    if (e?.code !== 'EXDEV') throw e
    fs.copyFileSync(file, target) // another drive: copy, then the original goes
    fs.unlinkSync(file)
  }
  return target
}

/** Moves the files of what is unused (of these kinds, or all) into the archive, and hides their entries. With
 * olderThan (ms), only what hasn't changed for that long. Each run's moves are listed in its folder (moved.json), so
 * restoreArchived can put them back. */
export function archiveUnused(cfg, kinds, now = Date.now(), { olderThan = 0 } = {}) {
  // (shown items, links and articles mostly, go only when asked by name: someone may still look for one in Shown)
  const want = Array.isArray(kinds) && kinds.length ? new Set(kinds.filter(k => KINDS.includes(k))) : new Set(KINDS.filter(k => k !== 'shown'))
  const day = new Date(now).toISOString().slice(0, 10)
  const moved = []
  let bytes = 0
  const log = []
  for (const item of scan(cfg, now)) {
    if (!want.has(item.kind)) continue
    if (olderThan && now - Date.parse(item.at) < olderThan) continue
    try {
      const dir = path.join(archiveDir(), day, item.kind)
      const to = item.files.map(f => moveTo(f, dir))
      log.push({ files: item.files.map((f, i) => [f, to[i]]), ...(item.entry ? { id: item.entry.id } : {}) })
      if (item.entry) {
        const e = { ...item.entry, hidden: true, archivedAt: new Date(now).toISOString(), ...(to.length ? { archivedTo: to[0] } : {}) }
        writeFileAtomic(path.join(shownDir(), `${e.id}.json`), JSON.stringify(e, null, 2) + '\n')
      }
      bytes += item.bytes
      moved.push({ kind: item.kind, ...(item.id ? { id: item.id } : {}), title: item.title, bytes: item.bytes, files: to.length })
    } catch {
      // one bad file does not stop the rest
    }
  }
  if (moved.length) {
    shownChanged()
    outputsChanged()
    const list = path.join(archiveDir(), day, 'moved.json')
    const before = readJson(list)
    writeFileAtomic(list, JSON.stringify([...(Array.isArray(before) ? before : []), ...log], null, 2))
  }
  return { moved, count: moved.length, files: moved.reduce((n, m) => n + m.files, 0), bytes, archive: { dir: archiveDir(), bytes: sizeOf(archiveDir()) } }
}

/** Puts back what was archived on `day` (2026-12-16): each file to where it was, its entry shown again. A file whose
 * place has been taken since stays in the archive. Returns how many were put back. */
export function restoreArchived(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) return { count: 0 }
  const list = path.join(archiveDir(), day, 'moved.json')
  const log = readJson(list)
  if (!Array.isArray(log)) return { count: 0 }
  let count = 0
  const left = []
  for (const m of log) {
    let ok = true
    for (const [from, to] of m.files || []) {
      try {
        if (!fs.existsSync(to) || fs.existsSync(from)) throw new Error('taken')
        fs.mkdirSync(path.dirname(from), { recursive: true })
        fs.renameSync(to, from)
      } catch {
        ok = false
      }
    }
    if (m.id) {
      const f = path.join(shownDir(), `${m.id}.json`)
      const e = readJson(f)
      if (e) {
        const { hidden: _h, archivedAt: _a, archivedTo: _t, ...rest } = e
        writeFileAtomic(f, JSON.stringify(rest, null, 2) + '\n')
      }
    }
    if (ok) count++
    else left.push(m)
  }
  writeFileAtomic(list, JSON.stringify(left, null, 2))
  shownChanged()
  outputsChanged()
  return { count }
}

const AUTO = () => path.join(archiveDir(), 'last-auto.json')
const MONTH = 30 * DAY
/** The daily put-away: files no card has used for 30 days (pages, pictures, drawings, old Outputs; not shown links and
 * articles, which someone may still look for in Ctrl+K) go to the archive, noted for the window to say once, with
 * Restore. */
export function autoArchive(cfg, now = Date.now()) {
  if (cfg.tidyStorage === false) return null
  const r = archiveUnused(cfg, undefined, now, { olderThan: MONTH })
  if (!r.count) return null
  const day = new Date(now).toISOString().slice(0, 10)
  const before = readJson(AUTO())
  const same = before && before.day === day && !before.seen
  const note = { day, count: r.count + (same ? before.count : 0), bytes: r.bytes + (same ? before.bytes : 0), seen: false }
  writeFileAtomic(AUTO(), JSON.stringify(note))
  return note
}
/** The last daily put-away not yet said in a window (and, with seen, marks it said). */
export function lastAuto({ seen = false } = {}) {
  const note = readJson(AUTO())
  if (!note || note.seen) return null
  if (seen) writeFileAtomic(AUTO(), JSON.stringify({ ...note, seen: true }))
  return note
}

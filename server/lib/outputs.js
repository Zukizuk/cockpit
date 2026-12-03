// What Claude made, one group per chat (16 Nov): each turn's files, links, drafts and commands are added to that
// chat's group with the time they came in, so the newest sit on top and older turns stay below a divider. The
// deliverables tray (a Claude Code mod, if you use it) sends them as each turn ends. One JSON per chat in ~/.cockpit/outputs; cleared ones are kept,
// hidden.
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, UserError, writeFileAtomic } from './config.js'
import { newId, validId } from './shown.js'
import { drawingTitle, saveDrawing } from './drawings.js'

const KINDS = new Set(['file', 'link', 'draft', 'command', 'prompt'])
const MAX_ITEMS = 60
const KEEP_ITEMS = 200

export const outputsDir = () => path.join(DATA_DIR, 'outputs')

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')
const fileOf = id => path.join(outputsDir(), `${id}.json`)
// cleared groups are kept (archived) in a folder of their own: the list, read every few minutes, never reads them again
export const clearedDir = () => path.join(outputsDir(), 'cleared')
const clearedOf = id => path.join(clearedDir(), `${id}.json`)
/** A chat with nothing new for this long leaves the list by itself, archived as if cleared. */
export const IDLE_DAYS = 30
const keyOf = g => g.key || `${g.cwd || ''}|${g.from || ''}`
const sig = i => `${i.kind}|${(i.target || i.text || '').toLowerCase()}`

function save(g) {
  const [to, from] = g.hidden ? [clearedOf(g.id), fileOf(g.id)] : [fileOf(g.id), clearedOf(g.id)]
  if (g.hidden) fs.mkdirSync(clearedDir(), { recursive: true })
  writeFileAtomic(to, JSON.stringify(g, null, 2) + '\n')
  try {
    fs.rmSync(from, { force: true })
  } catch {}
  outputsChanged()
  return g
}

// Every group, kept: read again after a write here, when the folder's watcher says something changed, and at most
// every five minutes (the page asks every minute).
// (another process writing a group is seen by the folder's time: a save renames a file into it)
let groups = null // { dir, at, stamp, list }
const dirStamp = dir => {
  try {
    return fs.statSync(dir).mtimeMs
  } catch {
    return 0
  }
}
/** Something in the outputs folder changed: read again the next time. */
export function outputsChanged() {
  groups = null
}
function readAll() {
  const dir = outputsDir()
  const stamp = dirStamp(dir)
  if (!groups || groups.dir !== dir || groups.stamp !== stamp || Date.now() - groups.at > 5 * 60_000) {
    let names = []
    try {
      names = fs.readdirSync(dir).filter(n => n.endsWith('.json'))
    } catch {
      return []
    }
    const out = []
    for (const n of names) {
      try {
        const g = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))
        if (!validId(g.id)) continue
        // cleared before the archive folder existed: moved there, once
        if (g.hidden) save(g)
        else out.push(g)
      } catch {
        // half-written
      }
    }
    groups = { dir, at: Date.now(), stamp, list: out }
  }
  return structuredClone(groups.list)
}

export function addOutputs(req, now = new Date()) {
  const at = now.toISOString()
  const items = (Array.isArray(req?.items) ? req.items : [])
    // a drawing from the chat comes as its code: kept as a page (drawings.js), it's listed as that file
    .map(i => {
      if (i?.kind !== 'drawing' || typeof i.text !== 'string' || !i.text.trim()) return i
      try {
        const file = saveDrawing(i.label, i.text.slice(0, 2_000_000))
        return { kind: 'file', label: drawingTitle(i.label), text: file, target: file, detail: 'Drawing from the chat' }
      } catch {
        return null
      }
    })
    .filter(i => i && KINDS.has(i.kind))
    .slice(0, MAX_ITEMS)
    .map(i => ({
      kind: i.kind,
      label: str(i.label, 300) || str(i.target, 300) || str(i.text, 80),
      target: str(i.target, 2000),
      text: str(i.text, 200_000),
      detail: str(i.detail, 200),
      at,
      // a row keeps its id while newer turns push it down the list
      id: Math.random().toString(36).slice(2, 10),
    }))
  if (!items.length) throw new UserError('Nothing in that output')
  const from = str(req.from, 160) || 'Claude'
  const cwd = str(req.cwd, 400)
  const key = str(req.session, 80) || `${cwd}|${from}`

  // the chat already has a group: this turn goes on top of it, and anything made again moves up with it
  const existing = readAll()
    .filter(g => !g.hidden && keyOf(g) === key)
    .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))[0]
  if (existing) {
    const fresh = new Set(items.map(sig))
    const older = existing.items.map(i => ({ ...i, at: i.at || existing.createdAt })).filter(i => !fresh.has(sig(i)))
    return save({ ...existing, key, from, cwd: cwd || existing.cwd, updatedAt: at, seen: false, items: [...items, ...older].slice(0, KEEP_ITEMS) })
  }
  return save({ id: newId(now.getTime()), key, createdAt: at, updatedAt: at, from, project: str(req.project, 120), cwd, seen: false, seenAt: null, items })
}

export function listOutputs(limit = 80, now = Date.now()) {
  const idle = now - IDLE_DAYS * 86_400_000
  const old = g => Date.parse(g.updatedAt || g.createdAt) < idle
  const all = readAll()
  for (const g of all) if (old(g)) save({ ...g, hidden: true, archivedAt: new Date(now).toISOString() })
  return all
    .filter(g => !g.hidden && !old(g))
    .map(g => ({ ...g, updatedAt: g.updatedAt || g.createdAt, items: g.items.map((i, n) => ({ ...i, at: i.at || g.createdAt, id: i.id || String(n) })) }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, limit)
}

export function getOutputs(id) {
  if (!validId(id)) throw new UserError('Not an output', 404)
  for (const file of [fileOf(id), clearedOf(id)]) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {}
  }
  throw new UserError('That output is gone', 404)
}

export function updateOutputs(id, patch) {
  const g = getOutputs(id)
  if (patch.seen === true && !g.seen) g.seenAt = new Date().toISOString()
  for (const k of ['seen', 'hidden']) if (typeof patch[k] === 'boolean') g[k] = patch[k]
  return save(g)
}

/** Clear every group from the panel (kept on disk, hidden). */
export function clearOutputs() {
  let n = 0
  for (const g of readAll()) {
    if (g.hidden) continue
    save({ ...g, hidden: true })
    n++
  }
  return { cleared: n }
}

/** The file or link an output row points at, for "open in its own program". Only paths an output listed. */
export function outputItem(id, ref) {
  const items = getOutputs(id).items
  // rows from before 16 Nov have no id: their place in the list is their id (those groups never grow)
  return items.find(i => i.id && i.id === String(ref)) || (/^\d+$/.test(String(ref)) && !items[Number(ref)]?.id ? items[Number(ref)] : undefined)
}

export function outputTarget(id, index) {
  const item = outputItem(id, index)
  if (!item || !item.target) throw new UserError('Nothing to open there', 404)
  return item
}

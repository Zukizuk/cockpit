// The cloud space (an extra, Settings > Add-ons): one space whose cards live on the VPS, in Kokoro's desk, so a Claude
// session there can work on them too (docs/cloud-space.md). Cockpit reaches out over SSH with its own key, restricted on
// the VPS to one gate script; nothing on the VPS can reach this PC.
//
// The cards are kept here as ordinary files too, the way the journal is: a note is a sticky note
// (stickies/cloud-<id>.md), a table a .csv under tables/cloud/. So every card works as it does in any space; sync()
// carries changes both ways. A card changed in both places keeps both: the other side's in the file, this side's as a
// copy beside it.
//
// For building and testing without the VPS, the host "standin" runs the gate's contract here, on a folder.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { DATA_DIR, UserError, writeFileAtomic } from './config.js'
import { notesRoot } from './notes.js'
import { parseCsv, readTable, toCsv, writeTable, tidyRows } from './tables.js'

export const CLOUD_DIR = () => path.join(DATA_DIR, 'cloud')
const STATE = () => path.join(CLOUD_DIR(), 'state.json')
const KEY = () => path.join(CLOUD_DIR(), 'key')
const KNOWN = () => path.join(CLOUD_DIR(), 'known_hosts')
const STANDIN = () => path.join(CLOUD_DIR(), 'standin')

const norm = s => String(s ?? '').replace(/\r\n/g, '\n')
const hash = s => crypto.createHash('sha1').update(norm(s)).digest('hex').slice(0, 16)

export function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE(), 'utf8'))
    return { host: '', items: {}, gone: {}, layoutRev: 0, layoutHash: '', lastSync: 0, error: '', ...s }
  } catch {
    return { host: '', items: {}, gone: {}, layoutRev: 0, layoutHash: '', lastSync: 0, error: '' }
  }
}
function writeState(s) {
  fs.mkdirSync(CLOUD_DIR(), { recursive: true })
  writeFileAtomic(STATE(), JSON.stringify(s, null, 1))
}

/** The key Cockpit uses for the cloud (made on first use): its public half, to add on the VPS. */
export function publicKey() {
  const pub = KEY() + '.pub'
  return fs.existsSync(pub) ? fs.readFileSync(pub, 'utf8').trim() : ''
}
function ensureKey() {
  if (fs.existsSync(KEY())) return
  fs.mkdirSync(CLOUD_DIR(), { recursive: true })
  const keygen = process.platform === 'win32' && fs.existsSync('C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe') ? 'C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe' : 'ssh-keygen'
  const r = spawnSync(keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', 'cockpit-cloud', '-f', KEY()], { windowsHide: true, encoding: 'utf8' })
  if (r.status !== 0) throw new UserError(`Couldn't make the key (${(r.stderr || r.error?.message || '').trim() || 'ssh-keygen failed'})`)
}

/** Where the cloud space connects: user@host of the VPS (its gate on the key), or "standin" (a folder on this PC). */
export function setup(host) {
  const h = String(host ?? '').trim()
  if (!h) throw new UserError('Give the VPS as user@host')
  if (h !== 'standin' && !/^[\w.-]+@[\w.-]+$/.test(h)) throw new UserError('The VPS is written user@host, e.g. zuki@203.0.113.7')
  if (h !== 'standin') ensureKey()
  const s = readState()
  writeState({ ...s, host: h, error: '' })
  return status()
}

export function status() {
  const s = readState()
  const key = s.host && s.host !== 'standin' ? publicKey() : ''
  // the line for ~/.ssh/authorized_keys on the VPS: this key, let in only to run the gate
  const user = s.host.split('@')[0]
  const keyLine = key ? `restrict,command="/usr/bin/python3 /home/${user}/services/cockpit-cloud/gate.py" ${key}` : ''
  return { host: s.host, publicKey: key, keyLine, lastSync: s.lastSync, error: s.error, cards: Object.keys(s.items).length }
}

// ---- the gate ------------------------------------------------------------------------------------------------

/** One request to the gate on the VPS, through SSH (as the journal's gate). A host never seen is pinned on first use. */
function sshGate(host, request) {
  const ssh = process.platform === 'win32' && fs.existsSync('C:\\Windows\\System32\\OpenSSH\\ssh.exe') ? 'C:\\Windows\\System32\\OpenSSH\\ssh.exe' : 'ssh'
  const args = ['-T', '-i', KEY(), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile=${KNOWN()}`, '-o', 'ConnectTimeout=20', host]
  return new Promise((resolve, reject) => {
    const p = spawn(ssh, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const out = []
    let err = ''
    const timer = setTimeout(() => p.kill(), 90_000)
    p.stdout.on('data', d => out.push(d))
    p.stderr.on('data', d => (err += d))
    p.on('error', e => (clearTimeout(timer), reject(new Error(`Could not start ssh: ${e.message}`))))
    p.on('close', code => {
      clearTimeout(timer)
      try {
        const got = JSON.parse(Buffer.concat(out).toString('utf8'))
        if (got.error) return reject(new Error(`The cloud: ${got.error}`))
        resolve(got)
      } catch {
        const why = err.split('\n').map(s => s.trim()).filter(s => s && !/^Pseudo-terminal/.test(s)).pop()
        reject(new Error(why ? `Could not reach the cloud: ${why}` : `Could not reach the cloud (ssh exited ${code})`))
      }
    })
    p.stdin.end(Buffer.from(JSON.stringify(request), 'utf8'))
  })
}

/**
 * The gate's contract, run here on a folder (the host "standin"): the same requests and answers as the VPS gate, so
 * Cockpit's side is built and tested without the VPS. `dir` holds one JSON file.
 */
export function standinGate(request, dir = STANDIN()) {
  const file = path.join(dir, 'space.json')
  // only a missing file is a new space: one caught half-written (written by something else as it was read) is read
  // again, never taken for an empty space, whose next save would wipe what's there
  let db
  for (let i = 0; !db; i++) {
    try {
      db = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (e) {
      if (e.code === 'ENOENT') db = { layout: { rev: 0, cards: [] }, notes: {}, tables: {}, threads: {}, questions: [], archive: [] }
      else if (i >= 10) return { error: `the space can't be read (${e.message})` }
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
  const save = () => (fs.mkdirSync(dir, { recursive: true }), writeFileAtomic(file, JSON.stringify(db, null, 1)))
  const now = () => new Date().toISOString()
  const newId = () => crypto.randomBytes(5).toString('hex')
  if (request?.op === 'list') {
    return {
      layout: db.layout,
      notes: Object.values(db.notes),
      tables: Object.values(db.tables),
      threads: db.threads,
      questions: db.questions,
      // what was taken off (its tombstones): a Cockpit that missed the removal takes the card off rather than send it up again
      removed: db.archive.map(x => ({ id: x.id, at: x.removed })),
    }
  }
  if (request?.op !== 'save') return { error: 'unknown request' }
  const items = request.items
  if (!Array.isArray(items) || items.length > 60) return { error: 'send 1 to 60 items' }
  const by = request.by === 'Claude' ? 'Claude' : 'you'
  const placing = !items.some(it => it?.kind === 'layout')
  const results = items.map(it => {
    if (it.kind === 'note' || it.kind === 'table') {
      const store = it.kind === 'note' ? db.notes : db.tables
      const had = it.id && store[it.id]
      // a rev for one that is gone (removed elsewhere): the VPS answers 400
      if (it.rev !== undefined && !had) return { status: 400, error: `that ${it.kind} is gone` }
      if (had && Number(it.rev) !== had.rev) return { status: 409, current: had }
      const own = !had && typeof it.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(it.id) && !db.notes[it.id] && !db.tables[it.id] ? it.id : ''
      const base = { id: had?.id || own || newId(), rev: (had?.rev || 0) + 1, updated: now(), by }
      store[base.id] =
        it.kind === 'note'
          ? { ...base, text: String(it.text ?? '').slice(0, 50_000), ...(it.color ? { color: String(it.color) } : {}) }
          : { ...base, title: String(it.title ?? 'Table').slice(0, 80), rows: tidyRows(Array.isArray(it.rows) ? it.rows : [['']]), meta: it.meta && typeof it.meta === 'object' ? it.meta : { columns: [] } }
      // a new one gets its card at a free spot, unless this batch places the cards itself
      if (!had && placing) {
        const n = db.layout.cards.length
        db.layout = { ...db.layout, rev: db.layout.rev + 1, cards: [...db.layout.cards, { id: base.id, type: it.kind, x: 40 + (n % 4) * 340, y: 40 + Math.floor(n / 4) * 320, w: it.kind === 'table' ? 520 : 300, h: it.kind === 'table' ? 320 : 280 }] }
      }
      return { status: 200, item: store[base.id] }
    }
    if (it.kind === 'layout') {
      if (Number(it.rev) !== db.layout.rev) return { status: 409, current: db.layout }
      db.layout = { rev: db.layout.rev + 1, cards: Array.isArray(it.cards) ? it.cards.slice(0, 500) : [], updated: now(), by }
      return { status: 200, item: db.layout }
    }
    if (it.kind === 'remove') {
      const store = db.notes[it.id] ? db.notes : db.tables[it.id] ? db.tables : null
      if (!store) return { status: 404, error: 'no such card' }
      db.archive.push({ ...store[it.id], removed: now() })
      delete store[it.id]
      db.layout = { ...db.layout, rev: db.layout.rev + 1, cards: db.layout.cards.filter(c => c.id !== it.id) }
      return { status: 200 }
    }
    return { status: 400, error: 'unknown kind' }
  })
  save()
  return { results }
}

// (an answer with an error fails the call, as the VPS gate's does: never read as an empty space)
const gateFor = host =>
  host === 'standin'
    ? async req => {
        const got = standinGate(req)
        if (got?.error) throw new Error(`The cloud: ${got.error}`)
        return got
      }
    : req => sshGate(host, req)

/**
 * Connect's test: one list through the gate. Says whether the VPS let Cockpit in, how many cards the cloud space has
 * there, and (refused) whether it is the key the VPS doesn't know yet, so the panel shows the key only then.
 */
export async function check({ gate } = {}) {
  const s = readState()
  if (!s.host) return { ok: false, error: 'Not connected', refused: false }
  try {
    const got = await (gate || gateFor(s.host))({ op: 'list' })
    writeState({ ...readState(), error: '' })
    return { ok: true, cards: got.layout?.cards?.length ?? 0 }
  } catch (e) {
    writeState({ ...readState(), error: e.message })
    return { ok: false, error: e.message, refused: /permission denied|publickey/i.test(e.message) }
  }
}

// ---- the files here --------------------------------------------------------------------------------------------

const notePath = id => `stickies/cloud-${id}.md`
const safe = t => String(t || 'Table').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Table'
function readNote(cfg, rel) {
  try {
    return norm(fs.readFileSync(path.join(notesRoot(cfg), rel), 'utf8'))
  } catch {
    return null
  }
}
/** Writes the note; with baseMtime, not over a file that changed since (answers { conflict: true }). */
function writeNote(cfg, rel, text, baseMtime) {
  const abs = path.join(notesRoot(cfg), rel)
  if (baseMtime != null && fs.existsSync(abs) && Math.abs(fs.statSync(abs).mtimeMs - baseMtime) > 2) return { conflict: true }
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  writeFileAtomic(abs, norm(text))
  return { mtime: fs.statSync(abs).mtimeMs }
}
/** A table's content as one string, to tell whether it changed (its cells and its column settings). */
const tableKey = (rows, meta) => hash(JSON.stringify([rows, meta?.columns ?? []]))
function freeTablePath(cfg, title, taken) {
  for (let i = 1; ; i++) {
    const rel = `tables/cloud/${i === 1 ? safe(title) : `${safe(title)} ${i}`}.csv`
    if (!taken.has(rel) && !fs.existsSync(path.join(notesRoot(cfg), rel))) return rel
  }
}

// ---- sync ----------------------------------------------------------------------------------------------------------

/**
 * One round both ways. `nodes`: the cards of the cloud space as the board has them now: { id, type: note | table |
 * section, ref (a note's or table's file), title (a section), x, y, w, h, folded?, color? }. Answers the cards the board
 * should have: { cards: [{ id (the board's), cloud (the cloud's id), type, ref?, title?, x, y, w, h, folded?, color? }],
 * conflicts }, the files here brought up to date.
 */
export function sync(cfg, nodes = [], opts = {}) {
  // One round at a time: two overlapping ones would both find the same new note "not up there yet" and upload it twice.
  // The second waits for the first and then runs on its own (fresher) cards, with the state the first left.
  const run = queue.catch(() => {}).then(() => syncOnce(cfg, nodes, opts))
  queue = run
  return run
}
let queue = Promise.resolve()

async function syncOnce(cfg, nodes = [], { gate } = {}) {
  const s = readState()
  if (!s.host) throw new UserError('Connect the cloud space first (Settings > Add-ons > Cloud space)')
  const call = gate || gateFor(s.host)
  const progress = {}
  try {
    const out = await syncWith(cfg, s, Array.isArray(nodes) ? nodes : [], call, progress)
    writeState({ ...s, ...out.state, lastSync: Date.now(), error: '' })
    return { cards: out.cards, conflicts: out.conflicts, refused: out.refused, written: out.written, drop: out.drop }
  } catch (e) {
    // What went up before the failure is remembered: forgotten, the next round would send those cards up again as new
    // ones, and the cloud would have each twice.
    writeState({ ...s, ...(progress.items ? { items: progress.items } : {}), error: e.message })
    throw e
  }
}

async function syncWith(cfg, s, nodes, call, progress = {}) {
  const items = { ...s.items } // cloud id -> { kind, path | node, rev, hash }
  progress.items = items
  // The files of cards taken off there (path -> when): a card here still showing one is taken off here, never sent up
  // again as a new card. (Forgotten, a Cockpit that missed the removal, its space closed or another computer's, put the
  // card back up each time, so a note deleted kept coming back.)
  const goneFiles = { ...(s.gone || {}) }
  // The files' times as the round starts: what is written here from there is written only if nobody here changed the file
  // meanwhile (the round waits on the network between reading and writing).
  const base = new Map()
  for (const n of nodes) {
    if ((n.type === 'note' || n.type === 'table') && n.ref) {
      try {
        base.set(n.ref, fs.statSync(path.join(notesRoot(cfg), n.ref)).mtimeMs)
      } catch {}
    }
  }
  const byPath = new Map(Object.entries(items).filter(([, v]) => v.path).map(([id, v]) => [v.path, id]))
  const byNode = new Map(Object.entries(items).filter(([, v]) => v.node).map(([id, v]) => [v.node, id]))
  const remote = await call({ op: 'list' })
  const rNotes = new Map((remote.notes || []).map(n => [n.id, n]))
  const rTables = new Map((remote.tables || []).map(t => [t.id, t]))
  // the VPS's own word on what it took off (its tombstones, if it sends them): a note of one of those ids is gone too
  const removedThere = new Set((Array.isArray(remote.removed) ? remote.removed : []).map(r => String(r?.id ?? '')).filter(Boolean))
  const goneThere = ref => {
    if (goneFiles[ref]) return true
    const m = /^stickies\/cloud-([A-Za-z0-9_-]+)\.md$/.exec(ref || '')
    return !!m && removedThere.has(m[1]) && !rNotes.has(m[1])
  }
  // cards here whose file was taken off there: the board takes them off (the file stays)
  const drop = []
  const goneHere = (id, rel) => {
    goneFiles[rel] = Date.now()
    drop.push(rel)
    delete items[id]
    byPath.delete(rel)
  }
  const conflicts = []
  const refused = [] // cards taken off here that the VPS wouldn't take off: { id, error }
  // the files written here this round (their cards read them again)
  const written = new Set()
  const _writeNote = writeNote
  // Both answer whether the file was written. One changed here during the round is left as it is: its card keeps the old
  // state, so the next round sees the edit as a change on both sides and keeps both.
  const writeNoteHere = (cfg2, rel, text) => {
    const r = _writeNote(cfg2, rel, text, base.get(rel))
    if (r.conflict) return false
    written.add(rel)
    base.set(rel, r.mtime)
    return true
  }
  const writeTableHere = (cfg2, rel, rows, meta) => {
    try {
      const r = writeTable(cfg2, rel, rows, base.get(rel), meta)
      written.add(rel)
      base.set(rel, r.mtime)
      return true
    } catch (e) {
      if (e?.status === 409) return false
      throw e
    }
  }
  const save = async list => (list.length ? (await call({ op: 'save', items: list })).results || [] : [])
  const cards = []
  const seen = new Set()

  // 1. what changed here goes up (a new card, an edited note or table)
  for (const n of nodes) {
    if ((n.type === 'note' || n.type === 'table') && n.ref && !byPath.has(n.ref) && goneThere(n.ref)) {
      drop.push(n.ref)
      continue
    }
    if (n.type === 'note' && n.ref) {
      const text = readNote(cfg, n.ref)
      if (text === null) continue
      const id = byPath.get(n.ref)
      const was = id && items[id]
      if (was && rNotes.has(id) && hash(text) === was.hash) continue
      // taken off there, unchanged here: it goes here too (sent up again, it came back each time it was deleted)
      if (was && !rNotes.has(id) && hash(text) === was.hash) {
        goneHere(id, was.path)
        continue
      }
      // emptied here while it has words there: never sent up blank (a stray key, a card not loaded yet); theirs is put back
      if (was && !text.trim() && rNotes.get(id)?.text?.trim()) {
        const theirs = rNotes.get(id)
        if (writeNoteHere(cfg, n.ref, theirs.text)) items[id] = { ...was, rev: theirs.rev, hash: hash(theirs.text) }
        continue
      }
      const [r] = await save([{ kind: 'note', ...(was ? { id, rev: was.rev } : {}), text, ...(n.color ? { color: n.color } : {}) }])
      if (r?.status === 200) {
        items[r.item.id] = { kind: 'note', path: n.ref, rev: r.item.rev, hash: hash(text) }
        byPath.set(n.ref, r.item.id)
        rNotes.set(r.item.id, r.item)
      } else if ((r?.status === 400 || r?.status === 404) && was) {
        // removed there while edited here: the edit is kept, as a new card
        const [again] = await save([{ kind: 'note', text, ...(n.color ? { color: n.color } : {}) }])
        if (again?.status === 200) {
          delete items[id]
          items[again.item.id] = { kind: 'note', path: n.ref, rev: again.item.rev, hash: hash(text) }
          byPath.set(n.ref, again.item.id)
          rNotes.set(again.item.id, again.item)
        }
      } else if (r?.status === 409) {
        // changed on both sides: theirs in the file, ours as a new card beside it
        const [copy] = await save([{ kind: 'note', text, ...(n.color ? { color: n.color } : {}) }])
        if (writeNoteHere(cfg, n.ref, r.current.text)) {
          items[id] = { kind: 'note', path: n.ref, rev: r.current.rev, hash: hash(r.current.text) }
          rNotes.set(id, r.current)
        }
        if (copy?.status === 200) {
          rNotes.set(copy.item.id, copy.item)
          conflicts.push({ kind: 'note', id, copy: copy.item.id })
        }
      }
    } else if (n.type === 'table' && n.ref) {
      let t
      try {
        t = readTable(cfg, n.ref)
      } catch {
        continue
      }
      const key = tableKey(t.rows, t.meta)
      const id = byPath.get(n.ref)
      const was = id && items[id]
      if (was && rTables.has(id) && key === was.hash) continue
      if (was && !rTables.has(id) && key === was.hash) {
        goneHere(id, was.path)
        continue
      }
      const [r] = await save([{ kind: 'table', ...(was ? { id, rev: was.rev } : {}), title: t.title, rows: t.rows, meta: t.meta }])
      if (r?.status === 200) {
        items[r.item.id] = { kind: 'table', path: n.ref, rev: r.item.rev, hash: key }
        byPath.set(n.ref, r.item.id)
        rTables.set(r.item.id, r.item)
      } else if ((r?.status === 400 || r?.status === 404) && was) {
        // removed there while edited here: the edit is kept, as a new card
        const [again] = await save([{ kind: 'table', title: t.title, rows: t.rows, meta: t.meta }])
        if (again?.status === 200) {
          delete items[id]
          items[again.item.id] = { kind: 'table', path: n.ref, rev: again.item.rev, hash: key }
          byPath.set(n.ref, again.item.id)
          rTables.set(again.item.id, again.item)
        }
      } else if (r?.status === 409) {
        const [copy] = await save([{ kind: 'table', title: `${t.title} (yours)`, rows: t.rows, meta: t.meta }])
        if (writeTableHere(cfg, n.ref, r.current.rows, r.current.meta)) {
          items[id] = { kind: 'table', path: n.ref, rev: r.current.rev, hash: tableKey(r.current.rows, r.current.meta) }
          rTables.set(id, r.current)
        }
        if (copy?.status === 200) {
          rTables.set(copy.item.id, copy.item)
          conflicts.push({ kind: 'table', id, copy: copy.item.id })
        }
      }
    } else if (n.type === 'section' && !byNode.has(n.id)) {
      const id = `s${crypto.randomBytes(4).toString('hex')}`
      items[id] = { kind: 'section', node: n.id }
      byNode.set(n.id, id)
    }
  }

  // 2. a card taken off here is taken off there (archived on the VPS, never deleted)
  const here = new Set(nodes.map(n => (n.type === 'section' ? byNode.get(n.id) : byPath.get(n.ref))).filter(Boolean))
  // (never on an empty list: that is a board not loaded yet, not every card taken off)
  const gone = nodes.length ? Object.entries(items).filter(([id, v]) => v.kind !== 'section' && !here.has(id) && s.items[id] && (rNotes.has(id) || rTables.has(id)) && s.lastSync && v.seen) : []
  // Only what the VPS says it took off is forgotten here: one it refused stays known (and off this board), so the next
  // sync tries again, rather than finding it "new" there and putting it back on the board, over and over.
  let removed = 0
  if (gone.length) {
    const results = await save(gone.map(([id]) => ({ kind: 'remove', id })))
    gone.forEach(([id], i) => {
      const r = results[i]
      // (404: it was gone there already)
      if (r && r.status !== 200 && r.status !== 404) {
        refused.push({ id, error: String(r.error || r.status) })
        rNotes.delete(id)
        rTables.delete(id)
        return
      }
      removed++
      rNotes.delete(id)
      rTables.delete(id)
      delete items[id]
    })
  }

  // 3. what changed there comes down (a new card from Claude on the VPS, an edit made there)
  const taken = new Set(Object.values(items).map(v => v.path).filter(Boolean))
  for (const [id, n] of rNotes) {
    const was = items[id]
    if (!was) {
      const rel = notePath(id)
      writeNoteHere(cfg, rel, n.text)
      items[id] = { kind: 'note', path: rel, rev: n.rev, hash: hash(n.text), seen: true }
    } else if (n.rev > was.rev && writeNoteHere(cfg, was.path, n.text)) {
      items[id] = { ...was, rev: n.rev, hash: hash(n.text), seen: true }
    } else items[id] = { ...was, seen: true }
  }
  for (const [id, t] of rTables) {
    const was = items[id]
    if (!was) {
      const rel = freeTablePath(cfg, t.title, taken)
      taken.add(rel)
      fs.mkdirSync(path.join(notesRoot(cfg), 'tables', 'cloud'), { recursive: true })
      writeTableHere(cfg, rel, t.rows, t.meta)
      items[id] = { kind: 'table', path: rel, rev: t.rev, hash: tableKey(t.rows, t.meta), seen: true }
    } else if (t.rev > was.rev && writeTableHere(cfg, was.path, t.rows, t.meta)) {
      items[id] = { ...was, rev: t.rev, hash: tableKey(t.rows, t.meta), seen: true }
    } else items[id] = { ...was, seen: true }
  }
  // gone there: gone here too (the file stays, only its card goes), and remembered as gone
  for (const [id, v] of Object.entries(items))
    if (v.kind !== 'section' && !rNotes.has(id) && !rTables.has(id) && !refused.some(x => x.id === id)) {
      if (v.path) {
        goneFiles[v.path] = Date.now()
        if (nodes.some(n => n.ref === v.path)) drop.push(v.path)
      }
      delete items[id]
    }
  // (the newest 1000 kept)
  const goneKept = Object.fromEntries(Object.entries(goneFiles).sort((a, b) => b[1] - a[1]).slice(0, 1000))

  // 4. where the cards lie: this side's arrangement goes up when it changed here, else theirs comes down
  const nodeOf = new Map(nodes.map(n => [n.type === 'section' ? byNode.get(n.id) : byPath.get(n.ref), n]))
  const layoutHere = nodes
    .map(n => {
      const id = n.type === 'section' ? byNode.get(n.id) : byPath.get(n.ref)
      if (!id) return null
      return { id, type: n.type, x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h), ...(n.folded ? { folded: true } : {}), ...(n.color ? { color: n.color } : {}), ...(n.type === 'section' ? { title: String(n.title || '') } : {}) }
    })
    .filter(Boolean)
  const hereHash = layoutHash(layoutHere)
  // (a card made this round was placed there by itself, so its arrangement is read again first)
  let layout = remote.layout || { rev: 0, cards: [] }
  // (and so is it after taking cards off there, which changes the arrangement there too: sent on the old one, this
  // side's arrangement would be refused as out of date, and theirs, with what was just taken off, would come back)
  if (removed || Object.keys(items).some(id => !s.items[id])) layout = (await call({ op: 'list' })).layout || layout
  let layoutRev = s.layoutRev
  if (hereHash !== s.layoutHash && nodes.length) {
    const [r] = await save([{ kind: 'layout', rev: layout.rev, cards: layoutHere }])
    if (r?.status === 200) layout = r.item
    else if (r?.status === 409) layout = r.current
  }
  layoutRev = layout.rev

  // the cards the board should have: every note and table there, placed as the layout says (a new one, by its maker)
  const placed = new Map((layout.cards || []).map(c => [c.id, c]))
  let fresh = 0
  const at = (id, type) => {
    const p = placed.get(id)
    if (p) return p
    const n = nodeOf.get(id)
    if (n) return { x: n.x, y: n.y, w: n.w, h: n.h }
    const spot = { x: 40 + (fresh % 4) * 340, y: 40 + Math.floor(fresh / 4) * 320, w: type === 'table' ? 520 : 300, h: type === 'table' ? 320 : 280 }
    fresh++
    return spot
  }
  for (const [id, v] of Object.entries(items)) {
    // (taken off here, refused there: it stays off this board while it's tried again)
    if (refused.some(x => x.id === id)) continue
    if (v.kind === 'section') {
      const p = placed.get(id) || nodeOf.get(id)
      if (!p && !nodes.some(n => n.id === v.node)) continue
      cards.push({ id: v.node, cloud: id, type: 'section', title: p?.title ?? nodeOf.get(id)?.title ?? 'Section', ...pos(p || nodeOf.get(id)) })
    } else {
      const n = nodeOf.get(id)
      cards.push({ id: n?.id ?? null, cloud: id, type: v.kind, ref: v.path, ...pos(at(id, v.kind)), ...(rNotes.get(id)?.color ? { color: rNotes.get(id).color } : {}) })
    }
    seen.add(id)
  }
  // remote sections the board doesn't have yet
  for (const c of layout.cards || []) if (c.type === 'section' && !seen.has(c.id)) {
    const node = `cloud-${c.id}`
    items[c.id] = { kind: 'section', node }
    cards.push({ id: node, cloud: c.id, type: 'section', title: c.title || 'Section', ...pos(c) })
  }
  // what the board will show once it takes these cards: the arrangement next round compares with
  const finalHash = layoutHash(cards.filter(c => c.cloud).map(c => ({ id: c.cloud, type: c.type, x: c.x, y: c.y, w: c.w, h: c.h, ...(c.folded ? { folded: true } : {}), ...(c.color ? { color: c.color } : {}), ...(c.type === 'section' ? { title: c.title } : {}) })))
  return { cards, conflicts, refused, written: [...written], drop: [...new Set(drop)], state: { items, gone: goneKept, layoutRev, layoutHash: finalHash } }
}
/** An arrangement's fingerprint, whatever order its cards come in. */
const layoutHash = list => hash(JSON.stringify([...list].sort((a, b) => (a.id < b.id ? -1 : 1)).map(c => ({ id: c.id, type: c.type, x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h), folded: !!c.folded, color: c.color || '', title: c.type === 'section' ? String(c.title || '') : '' }))))
const pos = p => ({ x: Math.round(p?.x ?? 0), y: Math.round(p?.y ?? 0), w: Math.round(p?.w ?? 300), h: Math.round(p?.h ?? 280), ...(p?.folded ? { folded: true } : {}) })

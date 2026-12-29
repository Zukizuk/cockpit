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
import { drawingsOf, linksOf } from './board.js'
import { listComments, setThread } from './comments.js'
import { answerQuestion, listQuestions, putQuestion } from './questions.js'
import { CARD_KINDS, MAX_FILE, adapterOf, bytesOf, fieldsOf, mapIds, shaOf, shasOf } from './cloud-cards.js'

export const CLOUD_DIR = () => path.join(DATA_DIR, 'cloud')
const STATE = () => path.join(CLOUD_DIR(), 'state.json')
const KEY = () => path.join(CLOUD_DIR(), 'key')
const KNOWN = () => path.join(CLOUD_DIR(), 'known_hosts')
const STANDIN = () => path.join(CLOUD_DIR(), 'standin')

const norm = s => String(s ?? '').replace(/\r\n/g, '\n')
const hash = s => crypto.createHash('sha1').update(norm(s)).digest('hex').slice(0, 16)

/** What is known of a space nothing was synced with yet. */
const nothingYet = () => ({ items: {}, gone: {}, layoutRev: 0, layoutHash: '', placed: {}, lastSync: 0, arrows: null, drawings: null, comments: {}, questions: { map: {}, gone: [] }, kept: {}, untaken: null })
export function readState() {
  try {
    return { host: '', error: '', ...nothingYet(), ...JSON.parse(fs.readFileSync(STATE(), 'utf8')) }
  } catch {
    return { host: '', error: '', ...nothingYet() }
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
  // (another address: maybe the same space, moved, maybe another one: the next round looks, see syncOnce)
  writeState({ ...s, host: h, error: '', moved: !!s.moved || (!!s.host && s.host !== h) })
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
    p.stdin.on('error', () => {}) // (ssh gone before it was all sent: 'close' says why)
    p.stdin.end(Buffer.from(JSON.stringify(request), 'utf8'))
  })
}

/**
 * The gate's contract (v2), run here on a folder (the host "standin"): the same requests and answers as the VPS gate, so
 * Cockpit's side is built and tested without the VPS. `dir` holds one JSON file. It knows no card types: a card's
 * `card` and `files` are stored and versioned as they come.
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
      if (e.code === 'ENOENT') db = {}
      else if (i >= 10) return { error: `the space can't be read (${e.message})` }
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
  db = { layout: { rev: 0, cards: [] }, notes: {}, tables: {}, threads: {}, questions: [], archive: [], cards: {}, arrows: { rev: 0, items: [] }, drawings: { rev: 0, items: [] }, ...db }
  const save = () => (fs.mkdirSync(dir, { recursive: true }), writeFileAtomic(file, JSON.stringify(db, null, 1)))
  const now = () => new Date().toISOString()
  const newId = () => crypto.randomBytes(5).toString('hex')
  // a record's files as `list` gives them: what each is, never its bytes
  const meta = files => Object.fromEntries(Object.entries(files || {}).map(([k, f]) => [k, { size: bytesOf(f).length, sha1: shaOf(f), ...(f.mime ? { mime: f.mime } : {}) }]))
  const listed = r => ({ ...r, files: meta(r.files) })
  const kindOfArchived = x => x.kind || (x.rows ? 'table' : 'note')
  if (request?.op === 'list') {
    return {
      layout: db.layout,
      notes: Object.values(db.notes),
      tables: Object.values(db.tables),
      cards: Object.values(db.cards).map(listed),
      arrows: db.arrows,
      drawings: db.drawings,
      threads: db.threads,
      questions: db.questions,
      // what was taken off (its tombstones): a Cockpit that missed the removal takes the card off rather than send it up again
      removed: db.archive.map(x => ({ kind: kindOfArchived(x), id: x.id, at: x.removed })).reverse(),
    }
  }
  if (request?.op === 'get') {
    const ids = request.ids
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 60) return { error: 'send 1 to 60 ids' }
    const cards = []
    const more = []
    const missing = []
    let bytes = 0
    for (const id of ids) {
      const r = db.cards[id]
      if (!r) missing.push(id)
      else if (bytes > 24 * 1024 * 1024) more.push(id)
      else {
        bytes += Object.values(r.files || {}).reduce((n, f) => n + bytesOf(f).length, 0)
        cards.push(r)
      }
    }
    return { cards, ...(more.length ? { more } : {}), ...(missing.length ? { missing } : {}) }
  }
  if (request?.op !== 'save') return { error: 'unknown request' }
  const items = request.items
  if (!Array.isArray(items) || items.length > 60) return { error: 'send 1 to 60 items' }
  // (Claude (VPS) is the VPS's own MCP: a request from Cockpit can only be "you" or "Claude")
  const by = request.by === 'Claude' ? 'Claude' : request.vps === true && ['Claude (VPS)', 'Mira'].includes(request.by) ? request.by : 'you'
  const placing = !items.some(it => it?.kind === 'layout')
  const SIZES = { item: [400, 360], draft: [420, 380], study: [420, 360], chart: [420, 300], shape: [200, 100], tour: [300, 160], listen: [300, 160], folder: [360, 320] }
  const place = (id, type) => {
    const n = db.layout.cards.length
    const [w, h] = SIZES[type] || (type === 'table' ? [520, 320] : [300, 280])
    db.layout = { ...db.layout, rev: db.layout.rev + 1, cards: [...db.layout.cards, { id, type, x: 40 + (n % 4) * 340, y: 40 + Math.floor(n / 4) * 320, w, h }] }
  }
  const gone = id => db.archive.some(x => x.id === id)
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
      if (!had && placing) place(base.id, it.kind)
      return { status: 200, item: store[base.id] }
    }
    if (it.kind === 'card') {
      const type = String(it.type ?? '')
      if (!/^[a-z]{2,20}$/.test(type)) return { status: 400, error: 'a card needs its type' }
      if (!it.card || typeof it.card !== 'object' || Array.isArray(it.card) || JSON.stringify(it.card).length > 2 * 1024 * 1024) return { status: 400, error: 'card is not an object, or is over 2 MB' }
      let files
      if (it.files !== undefined) {
        const names = it.files && typeof it.files === 'object' && !Array.isArray(it.files) ? Object.keys(it.files) : null
        if (!names || names.length > 200) return { status: 400, error: 'files: at most 200' }
        files = {}
        for (const k of names) {
          const f = it.files[k]
          const ok = f && typeof f === 'object' && (typeof f.text === 'string' || typeof f.b64 === 'string')
          if (!ok || !/^[^/\\\0]{1,200}$/.test(k)) return { status: 400, error: `file ${k}: give {text} or {b64}` }
          if (bytesOf(f).length > 20 * 1024 * 1024) return { status: 400, error: `file ${k} is over 20 MB` }
          files[k] = typeof f.text === 'string' ? { text: f.text } : { b64: f.b64, ...(f.mime ? { mime: String(f.mime) } : {}) }
        }
      }
      let had = it.id && db.cards[it.id]
      if (it.id && !had) {
        // the card data of a note or table (the id of one that is there): made beside it, never placed again
        const parent = db.notes[it.id] ? 'note' : db.tables[it.id] ? 'table' : ''
        if (!parent || it.rev !== undefined) return gone(it.id) || it.rev !== undefined ? { status: 400, error: 'that card is gone' } : { status: 404, error: 'no such card' }
        if (type !== parent) return { status: 400, error: `that is a ${parent}` }
        db.cards[it.id] = { id: it.id, rev: 1, updated: now(), by, type, card: it.card, files: files || {} }
        return { status: 200, item: listed(db.cards[it.id]) }
      }
      if (had && Number(it.rev) !== had.rev) return { status: 409, current: listed(had) }
      const id = had?.id || newId()
      db.cards[id] = { id, rev: (had?.rev || 0) + 1, updated: now(), by, type: had?.type || type, card: it.card, files: files || had?.files || {} }
      if (!had && placing) place(id, type)
      return { status: 200, item: listed(db.cards[id]) }
    }
    if (it.kind === 'layout') {
      if (Number(it.rev) !== db.layout.rev) return { status: 409, current: db.layout }
      db.layout = { rev: db.layout.rev + 1, cards: Array.isArray(it.cards) ? it.cards.slice(0, 500) : [], updated: now(), by }
      return { status: 200, item: db.layout }
    }
    if (it.kind === 'arrows' || it.kind === 'drawings') {
      const cur = db[it.kind]
      if (Number(it.rev) !== cur.rev) return { status: 409, current: cur }
      db[it.kind] = { rev: cur.rev + 1, updated: now(), by, items: Array.isArray(it.items) ? it.items.slice(0, it.kind === 'arrows' ? 800 : 1000) : [] }
      return { status: 200, item: db[it.kind] }
    }
    if (it.kind === 'remove') {
      const store = db.notes[it.id] ? db.notes : db.tables[it.id] ? db.tables : null
      if (!store && !db.cards[it.id]) return { status: 404, error: 'no such card' }
      const kind = store ? (store === db.notes ? 'note' : 'table') : 'card'
      // (a note's card data goes with it)
      db.archive.push({ ...(store ? store[it.id] : db.cards[it.id]), kind, ...(store && db.cards[it.id] ? { overlay: db.cards[it.id] } : {}), removed: now() })
      if (store) delete store[it.id]
      delete db.cards[it.id]
      db.layout = { ...db.layout, rev: db.layout.rev + 1, cards: db.layout.cards.filter(c => c.id !== it.id) }
      return { status: 200 }
    }
    if (it.kind === 'comment' || it.kind === 'uncomment') {
      const card = String(it.card ?? '')
      if (!db.notes[card] && !db.tables[card] && !db.cards[card] && !db.layout.cards.some(c => c.id === card)) return { status: 404, error: 'no such card' }
      const thread = (db.threads[card] ||= { rev: 0, comments: [] })
      const c = it.id ? thread.comments.find(x => x.id === it.id) : null
      if (it.kind === 'uncomment') {
        if (!c) return { status: 404, error: 'no such comment' }
        thread.comments = thread.comments.filter(x => x !== c)
        thread.rev++
        return { status: 200, item: { card, id: it.id, removed: true } }
      }
      const text = String(it.text ?? '').trim().slice(0, 4000)
      if (!text) return { status: 400, error: 'write something' }
      if (it.id && !c) return { status: 404, error: 'no such comment' }
      if (c) Object.assign(c, { text, edited: now() })
      else thread.comments.push({ id: newId(), by, text, at: now(), ...(it.quote ? { quote: String(it.quote).slice(0, 600) } : {}) })
      thread.rev++
      return { status: 200, item: c || thread.comments[thread.comments.length - 1] }
    }
    if (it.kind === 'question') {
      const question = String(it.question ?? '').trim().slice(0, 600)
      if (!question) return { status: 400, error: 'write the question' }
      const q = { id: newId(), question, ...(it.guess ? { guess: String(it.guess).slice(0, 600) } : {}), ...(Array.isArray(it.choices) && it.choices.length ? { choices: it.choices.map(String).slice(0, 8) } : {}), ...(it.about ? { about: String(it.about).slice(0, 200) } : {}), by, at: now() }
      db.questions.push(q)
      return { status: 200, item: q }
    }
    if (it.kind === 'answer') {
      const q = db.questions.find(x => x.id === it.id)
      if (!q) return { status: 404, error: 'no such question' }
      Object.assign(q, { answer: String(it.answer ?? '').slice(0, 4000), answeredAt: now() })
      return { status: 200, item: q }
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
 * section, ref (a note's or table's file), title (a section), x, y, w, h, folded?, color? }. A card marked private from
 * agents never goes up, and one that is up there is taken off there. `opts.got`: the cloud ids the board put on itself
 * after its last round. `opts.took`: the last answer the board put on itself (its `round`): one it never took is told
 * again. Answers the cards the board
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

async function syncOnce(cfg, nodes = [], { gate, links, drawings, space, emptied, got, took } = {}) {
  let s = readState()
  if (!s.host) throw new UserError('Connect the cloud space first (Settings > Add-ons > Cloud space)')
  const call = gate || gateFor(s.host)
  const progress = {}
  try {
    const remote = await call({ op: 'list' })
    if (anotherSpace(s, remote)) s = { ...s, ...nothingYet() }
    const out = await syncWith(cfg, s, Array.isArray(nodes) ? nodes : [], call, progress, { links, drawings, space, emptied: !!emptied, got, took }, remote)
    writeState({ ...s, ...out.state, moved: false, lastSync: Date.now(), error: '' })
    return { round: out.round, cards: out.cards, conflicts: out.conflicts, refused: out.refused, written: out.written, drop: out.drop, dropNodes: out.dropNodes, links: out.links, drawings: out.drawings, changed: out.changed }
  } catch (e) {
    // What went up before the failure is remembered: forgotten, the next round would send those cards up again as new
    // ones, and the cloud would have each twice. So is what was taken off there (else it would go up again as new), and
    // what came down that the board, which got no answer, hasn't been told.
    writeState({ ...s, ...(progress.items ? { items: progress.items, gone: progress.gone, kept: progress.kept, untaken: progress.untaken() } : {}), error: e.message })
    throw e
  }
}
/** Whether what the VPS has is not the space synced so far: none of the cards known are there, nor its word that it took
 * them off, and the address changed or the space there starts afresh. (Read as the same one, every card here would be
 * taken for one taken off there.) */
function anotherSpace(s, remote) {
  const ids = Object.entries(s.items).filter(([, v]) => v.kind !== 'section').map(([id]) => id)
  if (!ids.length || !(s.moved || (remote.layout?.rev || 0) < s.layoutRev)) return false
  const has = new Set([remote.notes, remote.tables, remote.cards, remote.removed].flatMap(l => (Array.isArray(l) ? l : []).map(x => String(x?.id ?? ''))))
  return !ids.some(id => has.has(id))
}

// ---- an answer the board never took -----------------------------------------------------------------------------
// The board can lose an answer: another space opened, or its window closed, before it came. The state here already
// counts it as shown there, so the board's old arrows, captions and places would pass for changes made here and go up over
// the VPS's. So each answer keeps what it changes (`untaken`: before and after, for each card, the arrows and the
// drawings) until the board says it took it (`took`). A board that didn't is read as if it had, but for what was changed
// on it since, and is told again.
const stable = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
const mergeById = (base, ours, theirs) => {
  const b = new Map(base.map(x => [x.id, stable(x)]))
  const out = new Map(theirs.map(x => [x.id, x]))
  for (const x of ours) if (!b.has(x.id) || b.get(x.id) !== stable(x)) out.set(x.id, x)
  for (const id of b.keys()) if (!ours.some(x => x.id === id)) out.delete(id)
  return [...out.values()]
}
// (the same fields the board puts on a card from the answer: web/src/cloud.tsx, FIELD_KEYS)
const FIELD_KEYS = ['caption', 'locked', 'veiled', 'madeBy', 'agents', 'shape', 'tour', 'listen']
const ownOf = n => Object.fromEntries([...FIELD_KEYS, ...(n.type === 'tour' || n.type === 'listen' ? ['title'] : [])].filter(k => n[k] !== undefined).map(k => [k, n[k]]))
const placeOf = n => ({ x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h), folded: !!n.folded, color: n.color || '', ...(n.type === 'section' ? { title: String(n.title || '') } : {}) })
/** The board as it would be had it taken that answer: { all, links, drawings }, the fields to tell it again (cloud id ->
 * fields), and the cards changed on it since that were changed there too (cloud id -> the revision it had). */
function asTaken(u, all, links, drawings) {
  const again = new Map()
  const both = new Map()
  const on = new Set(all.map(n => n.id))
  const taken = all.map(n => {
    const c = u.cards[n.id]
    if (!c) return n
    let out = n
    // (only what that answer recorded is compared: an earlier Cockpit kept less)
    const still = was => Object.keys(was).every(k => stable(placeOf(n)[k]) === stable(was[k]))
    if (c.place && still(c.place[0])) out = { ...out, ...c.place[1] }
    if (c.fields && c.fields[0]) {
      const mine = stable(ownOf(n))
      if (mine === stable(c.fields[0])) {
        out = { ...out, ...Object.fromEntries(FIELD_KEYS.map(k => [k, undefined])), ...c.fields[1], ...(c.ref ? { ref: c.ref } : {}) }
        again.set(c.cloud, c.fields[1])
      } else if (mine !== stable({ ...ownOf({ type: n.type, title: n.title }), ...c.fields[1] })) both.set(c.cloud, c.rev)
    }
    return out
  })
  for (const [id, c] of Object.entries(u.cards)) if (!on.has(id) && c.fields && !c.fields[0]) again.set(c.cloud, c.fields[1])
  const fresh = new Set((u.fresh || []).filter(id => !on.has(id)))
  const ends = l => [l.from, l.to].every(id => on.has(id) || fresh.has(id))
  return {
    all: taken,
    links: links && u.links ? mergeById(u.links[0], links, u.links[1]).filter(ends) : links,
    drawings: drawings && u.drawings ? mergeById(u.drawings[0], drawings, u.drawings[1]) : drawings,
    again,
    both,
    fresh,
  }
}

async function syncWith(cfg, s, asked, call, progress, extra, remote) {
  const round = crypto.randomBytes(6).toString('hex')
  const missed = s.untaken && extra.took !== undefined && extra.took !== s.untaken.round ? s.untaken : null
  const seenAs = missed ? asTaken(missed, asked, extra.links, extra.drawings) : { all: asked, links: extra.links, drawings: extra.drawings, again: new Map(), both: new Map(), fresh: new Set() }
  const { all } = seenAs
  // (private from agents: Claude on the VPS is one, so such a card stays on this computer)
  const nodes = all.filter(n => n.agents !== 'private')
  const items = { ...s.items } // cloud id -> { kind, path | node, rev, hash }
  // (changed there in the answer the board missed, and here since: the revision it was changed from, so the VPS sees two
  // changes and both are kept)
  for (const [id, rev] of seenAs.both) {
    const v = items[id]
    if (v?.kind === 'card') items[id] = { ...v, rev }
    else if (v) items[id] = { ...v, ov: rev ? { rev, hash: v.ov?.hash ?? '' } : undefined }
  }
  const revWas = id => {
    const c = missed && Object.values(missed.cards).find(x => x.cloud === id && x.fields)
    if (c && seenAs.again.has(id)) return c.rev
    const v = s.items[id]
    return v?.kind === 'card' ? v.rev : v?.ov?.rev
  }
  progress.items = items
  // The files of cards taken off there (path -> when): a card here still showing one is taken off here, never sent up
  // again as a new card. (Forgotten, a Cockpit that missed the removal, its space closed or another computer's, put the
  // card back up each time, so a note deleted kept coming back.)
  const goneFiles = { ...(s.gone || {}) }
  // The cards whose removal there was this board's own doing (taken off here, or made private): one that shows here again
  // was brought back (an Undo, or put on the board again), so it goes up as new; it isn't taken off here as gone there.
  const kept = { ...(s.kept || {}) }
  const keyOf = n => (n.type === 'note' || n.type === 'table' ? n.ref : `node:${n.id}`)
  const takenOffHere = key => {
    kept[key] = Date.now()
    delete goneFiles[key]
  }
  progress.gone = goneFiles
  progress.kept = kept
  for (const n of all) if (n.agents === 'private' && n.type !== 'section') takenOffHere(keyOf(n))
  const goneNow = key => {
    goneFiles[key] = Date.now()
    delete kept[key]
  }
  // The files' times as the round starts: what is written here from there is written only if nobody here changed the file
  // meanwhile (the round waits on the network between reading and writing).
  const base = new Map()
  for (const n of nodes) {
    if ((n.type === 'note' || n.type === 'table' || n.type === 'draft' || n.type === 'study') && n.ref) {
      try {
        base.set(n.ref, fs.statSync(path.join(notesRoot(cfg), n.ref)).mtimeMs)
      } catch {}
    }
  }
  const byPath = new Map(Object.entries(items).filter(([, v]) => v.path).map(([id, v]) => [v.path, id]))
  const byNode = new Map(Object.entries(items).filter(([, v]) => v.node).map(([id, v]) => [v.node, id]))
  const rNotes = new Map((remote.notes || []).map(n => [n.id, n]))
  const rTables = new Map((remote.tables || []).map(t => [t.id, t]))
  const rCards = new Map((remote.cards || []).map(c => [c.id, c]))
  // cards (the board's ids) and where they are in the cloud
  const nodeById = new Map(nodes.map(n => [n.id, n]))
  const isCard = n => CARD_KINDS.has(n.type)
  const cloudOfN = n => (n.type === 'note' || n.type === 'table' ? byPath.get(n.ref) : n.type === 'section' || isCard(n) ? byNode.get(n.id) : undefined)
  const cloudOfNodeId = nid => {
    const n = nodeById.get(nid)
    if (n) return cloudOfN(n) || ''
    // (an arrow to a card of the answer the board missed: the card isn't on it yet)
    if (!seenAs.fresh.has(nid)) return ''
    return byNode.get(nid) ?? (/^cloud-/.test(nid) && items[nid.slice(6)] ? nid.slice(6) : '')
  }
  const nodeByRef = new Map(nodes.filter(n => n.type === 'note' || n.type === 'table').map(n => [n.ref, n]))
  /** The board's id for a cloud card: the one it has here, or the one it will be given (cloud-<id>). */
  const boardIdOf = cid => {
    const v = items[cid]
    if (!v) return ''
    return v.kind === 'note' || v.kind === 'table' ? nodeByRef.get(v.path)?.id ?? `cloud-${cid}` : v.node || ''
  }
  const dropNodes = []
  const fieldsOut = new Map(seenAs.again) // cloud id -> the card's own data as the cloud has it now (the board takes it)
  const askedById = new Map(asked.map(n => [n.id, n]))
  const fieldsChange = (id, boardId) => {
    const n = askedById.get(boardId)
    return { cloud: id, fields: [n ? ownOf(n) : null, fieldsOut.get(id)], ...(items[id]?.kind === 'card' ? { ref: items[id].ref } : {}), rev: revWas(id) }
  }
  // (a round that failed: the answer before it, still not taken, and the fields that came down in this one)
  progress.untaken = () => {
    const cards = { ...missed?.cards }
    for (const id of fieldsOut.keys()) {
      const bid = boardIdOf(id)
      if (bid) cards[bid] = { ...cards[bid], ...fieldsChange(id, bid) }
    }
    return missed || Object.keys(cards).length ? { ...missed, round, cards } : null
  }
  const conflictIds = new Set()
  // the VPS's own word on what it took off (its tombstones, if it sends them): a note of one of those ids is gone too
  const removedThere = new Set((Array.isArray(remote.removed) ? remote.removed : []).map(r => String(r?.id ?? '')).filter(Boolean))
  const goneThere = ref => {
    if (kept[ref]) return false
    if (goneFiles[ref]) return true
    const m = /^stickies\/cloud-([A-Za-z0-9_-]+)\.md$/.exec(ref || '')
    return !!m && removedThere.has(m[1]) && !rNotes.has(m[1])
  }
  // cards here whose file was taken off there: the board takes them off (the file stays)
  const drop = []
  const goneHere = (id, rel) => {
    goneNow(rel)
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
  const save = async (list, by) => (list.length ? (await call({ op: 'save', ...(by ? { by } : {}), items: list })).results || [] : [])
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
        items[r.item.id] = { kind: 'note', path: n.ref, rev: r.item.rev, hash: hash(text), ...(was?.ov ? { ov: was.ov } : {}) }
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
          items[id] = { kind: 'note', path: n.ref, rev: r.current.rev, hash: hash(r.current.text), ...(was.ov ? { ov: was.ov } : {}) }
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
        items[r.item.id] = { kind: 'table', path: n.ref, rev: r.item.rev, hash: key, ...(was?.ov ? { ov: was.ov } : {}) }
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
          items[id] = { kind: 'table', path: n.ref, rev: r.current.rev, hash: tableKey(r.current.rows, r.current.meta), ...(was.ov ? { ov: was.ov } : {}) }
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

  // 1b. every card's own data goes up: for a note or table, in a record of its own beside theirs (captions, locked, veiled,
  // who made it); for the other kinds the whole card, with its files (only the ones whose content changed)
  const readCtx = { cfg, cloudOfPath: p => byPath.get(p), pathOfCloud: id => items[id]?.path }
  const toCloudId = nid => cloudOfNodeId(nid)
  const sendCard = async (n, id, was, type, card, files, h) => {
    const exists = !!(id && rCards.has(id))
    const sha = shasOf(files)
    const sameFiles = exists && was?.files && JSON.stringify(was.files) === JSON.stringify(sha)
    const body = { kind: 'card', type, card: mapIds(card, toCloudId), ...(sameFiles ? {} : { files }) }
    const by = n.madeBy === 'Claude' ? 'Claude' : undefined
    const [r] = await save([{ ...body, ...(exists ? { id, rev: was.rev } : {}) }], by)
    if (r?.status === 200) {
      if (id && !exists) delete items[id]
      items[r.item.id] = { kind: 'card', type, node: n.id, ref: n.ref, rev: r.item.rev, hash: h, files: sha, seen: was?.seen }
      byNode.set(n.id, r.item.id)
      rCards.set(r.item.id, r.item)
    } else if (r?.status === 409) {
      // changed on both sides: theirs comes down, ours is kept as a new card beside it
      // (whole: a file that didn't change is left out above only for the card that has it there)
      const [copy] = await save([{ ...body, files }], by)
      rCards.set(id, r.current)
      conflictIds.add(id)
      if (copy?.status === 200) {
        rCards.set(copy.item.id, copy.item)
        conflicts.push({ kind: type, id, copy: copy.item.id })
      }
    }
  }
  const tours = nodes.filter(n => n.type === 'tour')
  for (const n of [...nodes.filter(n => n.type !== 'tour'), ...tours]) {
    if (n.type === 'note' || n.type === 'table') {
      const id = byPath.get(n.ref)
      const was = id && items[id]
      if (!was || !(rNotes.has(id) || rTables.has(id))) continue
      const f = fieldsOf(n.type, n)
      const h = hash(JSON.stringify(f))
      const ov = rCards.get(id)
      const had = Object.keys(f).length > 0
      if (was.ov ? was.ov.hash === h : !had) continue
      // theirs was there before ours ever was: theirs stands (it comes down below)
      if (!was.ov && ov) continue
      const [r] = await save([{ kind: 'card', id, type: n.type, card: f, ...(was.ov ? { rev: was.ov.rev } : {}) }])
      if (r?.status === 200) {
        was.ov = { rev: r.item.rev, hash: h }
        rCards.set(id, r.item)
      } else if (r?.status === 409) {
        rCards.set(id, r.current)
        conflictIds.add(id)
      }
      continue
    }
    if (!isCard(n)) continue
    const ad = adapterOf(n.type)
    const id = byNode.get(n.id)
    const was = id && items[id]
    const tombstoned = !was && !kept[`node:${n.id}`] && (goneFiles[`node:${n.id}`] || (/^cloud-(.+)$/.test(n.id) && removedThere.has(n.id.slice(6)) && !rCards.has(n.id.slice(6))))
    if (tombstoned) {
      dropNodes.push(n.id)
      continue
    }
    const got = ad.read(cfg, n, readCtx)
    if (!got) continue
    const h = hash(JSON.stringify([got.card, shasOf(got.files)]))
    if (was) {
      if (rCards.has(id) && h === was.hash) continue
      // taken off there, unchanged here: it goes here too
      if (!rCards.has(id) && h === was.hash) {
        goneNow(`node:${n.id}`)
        dropNodes.push(n.id)
        delete items[id]
        byNode.delete(n.id)
        continue
      }
    }
    // (nothing up there to give up on: a card only on this side goes up, and a card of the VPS's own kind that only
    // comes down is never sent)
    if (ad.upOnly && was && h === was.hash) continue
    await sendCard(n, id, was, n.type, got.card, got.files, h)
  }

  // 2. a card taken off here is taken off there (archived on the VPS, never deleted)
  const here = new Set(nodes.map(cloudOfN).filter(Boolean))
  // Only a card the board has had can be taken off by it: one made there comes down in the answer, and a board closed (or
  // on another space) before it took that answer never had it. It says which it took (`got`), and shows the rest.
  for (const id of [...all.map(cloudOfN), ...(extra.got || [])]) if (items[id]) items[id].seen = true
  // (never on an empty list: that is a board not loaded yet, not every card taken off)
  // (an empty list counts only when the board says it was emptied: it had cards at the last round and has none now)
  const gone = all.length || extra.emptied ? Object.entries(items).filter(([id, v]) => v.kind !== 'section' && !here.has(id) && s.items[id] && (rNotes.has(id) || rTables.has(id) || rCards.has(id)) && s.lastSync && v.seen && v.kind !== 'overlay') : []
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
        rCards.delete(id)
        return
      }
      removed++
      rNotes.delete(id)
      rTables.delete(id)
      rCards.delete(id)
      takenOffHere(items[id].path || `node:${items[id].node}`)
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
      items[id] = { kind: 'note', path: rel, rev: n.rev, hash: hash(n.text), seen: false }
    } else if (n.rev > was.rev && writeNoteHere(cfg, was.path, n.text)) {
      items[id] = { ...was, rev: n.rev, hash: hash(n.text) }
    }
  }
  for (const [id, t] of rTables) {
    const was = items[id]
    if (!was) {
      const rel = freeTablePath(cfg, t.title, taken)
      taken.add(rel)
      fs.mkdirSync(path.join(notesRoot(cfg), 'tables', 'cloud'), { recursive: true })
      writeTableHere(cfg, rel, t.rows, t.meta)
      items[id] = { kind: 'table', path: rel, rev: t.rev, hash: tableKey(t.rows, t.meta), seen: false }
    } else if (t.rev > was.rev && writeTableHere(cfg, was.path, t.rows, t.meta)) {
      items[id] = { ...was, rev: t.rev, hash: tableKey(t.rows, t.meta) }
    }
  }
  // the card data of notes and tables (captions, locked, veiled, who made it) that was changed there comes down
  for (const [id, rec] of rCards) {
    if (rec.type !== 'note' && rec.type !== 'table') continue
    const was = items[id]
    if (!was || (was.ov && rec.rev <= was.ov.rev)) continue
    const f = fieldsOf(rec.type, rec.card)
    items[id] = { ...was, ov: { rev: rec.rev, hash: hash(JSON.stringify(f)) } }
    fieldsOut.set(id, f)
  }
  // the other kinds: new ones from there are made here, changed ones updated; the files are fetched only when their
  // content changed (the list says each file's sha1)
  const ctxFor = (id, was) => ({ cfg, cloud: id, node: was ? { id: was.node, ref: was.ref } : null, baseMtime: was?.ref ? base.get(was.ref) : undefined, pathOfCloud: cid => items[cid]?.path })
  const wanted = []
  for (const [id, rec] of rCards) {
    const ad = adapterOf(rec.type)
    if (!ad || ad.upOnly) continue
    const was = items[id]
    if (was && !(rec.rev > was.rev)) continue
    if (!was && (goneFiles[`node:cloud-${id}`] || removedThere.has(id))) continue
    wanted.push(id)
  }
  const lacking = id => {
    const rec = rCards.get(id)
    const was = items[id]
    return Object.entries(rec.files || {}).some(([k, f]) => f.text === undefined && f.b64 === undefined && was?.files?.[k] !== f.sha1)
  }
  for (let ask = wanted.filter(lacking), round = 0; ask.length && round < 20; round++) {
    const got = await call({ op: 'get', ids: ask.slice(0, 60) })
    for (const c of got.cards || []) rCards.set(c.id, c)
    const rest = [...(got.more || []), ...ask.slice(60)]
    for (const m of got.missing || []) wanted.splice(wanted.indexOf(m), 1)
    ask = rest
  }
  const downOrder = id => ({ tour: 3, chart: 2 })[rCards.get(id).type] ?? 1
  for (const id of wanted.sort((a, b) => downOrder(a) - downOrder(b))) {
    const rec = rCards.get(id)
    const was = items[id]
    const ad = adapterOf(rec.type)
    const card = mapIds(rec.card, boardIdOf)
    // (a file with no bytes here: it didn't change, so there's nothing to write over)
    const files = Object.fromEntries(Object.entries(rec.files || {}).filter(([, f]) => f.text !== undefined || f.b64 !== undefined))
    const fileless = !Object.keys(files).length && Object.keys(rec.files || {}).length && was
    let ref = was?.ref
    if (!fileless || rec.type === 'item') {
      const out = ad.write(cfg, { card, files }, ctxFor(id, was))
      if (!out) continue
      if (out.conflict) continue
      ref = out.ref
      if (rec.type === 'item' || rec.type === 'draft' || rec.type === 'study') written.add(ref)
    }
    const fields = fieldsOf(rec.type, card)
    const back = ad.read(cfg, { type: rec.type, ref, ...fields }, { cfg, cloudOfPath: p => byPath.get(p), pathOfCloud: cid => items[cid]?.path })
    items[id] = { kind: 'card', type: rec.type, node: was?.node ?? `cloud-${id}`, ref, rev: rec.rev, hash: back ? hash(JSON.stringify([back.card, shasOf(back.files)])) : '', files: shasOf(rec.files), seen: !!was?.seen }
    byNode.set(items[id].node, id)
    fieldsOut.set(id, fields)
  }

  // gone there: gone here too (the file stays, only its card goes), and remembered as gone
  for (const [id, v] of Object.entries(items))
    if (v.kind !== 'section' && !(v.kind === 'note' ? rNotes.has(id) : v.kind === 'table' ? rTables.has(id) : rCards.has(id)) && !refused.some(x => x.id === id)) {
      if (v.kind === 'card') {
        goneNow(`node:${v.node}`)
        if (nodeById.has(v.node)) dropNodes.push(v.node)
      } else if (v.path) {
        goneNow(v.path)
        if (nodes.some(n => n.ref === v.path)) drop.push(v.path)
      }
      delete items[id]
    }
  // (the newest 1000 kept)
  const goneKept = Object.fromEntries(Object.entries(goneFiles).sort((a, b) => b[1] - a[1]).slice(0, 1000))
  const keptKept = Object.fromEntries(Object.entries(kept).sort((a, b) => b[1] - a[1]).slice(0, 1000))

  // 4. where the cards lie, card by card: what changed here since the last round goes up, the rest comes down (`placed`:
  // each card as this board was last told it). Position, size, folded, colour and title are each told apart.
  const nodeOf = new Map(nodes.map(n => [cloudOfN(n), n]))
  const layoutHere = nodes
    .map(n => {
      const id = cloudOfN(n)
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
  /** The arrangement to send, put together with theirs as it now is. */
  const arranged = from => {
    const byId = new Map((from.cards || []).map(c => [c.id, c]))
    // the cards there that this board doesn't show keep their places: a kind it doesn't know, one it hasn't taken yet.
    // (a section has no card of its own there: one this board had and lacks now was taken off here)
    const on = new Set(layoutHere.map(c => c.id))
    const theirs = (from.cards || []).filter(c => !on.has(c.id) && (c.type === 'section' ? !items[c.id] || items[c.id].seen === false : rNotes.has(c.id) || rTables.has(c.id) || rCards.has(c.id)))
    // (no record of a card known before: a state from an earlier Cockpit, whose whole arrangement was one thing)
    const ours = layoutHere.map(c => placeMerge(byId.get(c.id), c, s.placed?.[c.id], !s.items[c.id] || hereHash !== s.layoutHash))
    return [...ours, ...theirs]
  }
  // whether what was changed here is up there (else it stays here, and goes up next round)
  let up = true
  if (hereHash !== s.layoutHash && nodes.length) {
    up = false
    // (changed there while this was on its way: put together again with theirs as it now is)
    for (let i = 0; i < 3 && !up; i++) {
      const [r] = await save([{ kind: 'layout', rev: layout.rev, cards: arranged(layout) }])
      if (r?.status === 200) (layout = r.item), (up = true)
      else if (r?.status === 409) layout = r.current
      else break
    }
  }
  const layoutRev = layout.rev

  // the cards the board should have: every note and table there, placed as the layout says (a new one, by its maker)
  const theirPlaced = new Map((layout.cards || []).map(c => [c.id, c]))
  const placed = up ? theirPlaced : new Map(arranged(layout).map(c => [c.id, c]))
  let fresh = 0
  const at = (id, type) => {
    const p = placed.get(id)
    if (p) return p
    const n = nodeOf.get(id)
    if (n) return { x: n.x, y: n.y, w: n.w, h: n.h }
    const spot = { x: 40 + (fresh % 4) * 340, y: 40 + Math.floor(fresh / 4) * 320, w: type === 'table' ? 520 : type === 'shape' ? 200 : 300, h: type === 'table' ? 320 : type === 'shape' ? 100 : 280 }
    fresh++
    return spot
  }
  // A note's colour is in two places there: the arrangement's entry and the note's own record. Picked here since the
  // last round: ours. Else whichever of the two changed there.
  const colorOf = (id, n) => {
    const lay = placed.get(id)?.color || ''
    const rec = rNotes.get(id)?.color || ''
    if (!n) return lay || rec
    const mine = n.color || ''
    const was = s.placed?.[id]
    if (!was || was.rec === undefined) return !s.items[id] || hereHash !== s.layoutHash ? mine : lay || rec
    if (mine !== (was.color || '')) return mine
    if (lay !== was.lay) return lay
    return rec !== was.rec ? rec : mine
  }
  for (const [id, v] of Object.entries(items)) {
    // (taken off here, refused there: it stays off this board while it's tried again)
    if (refused.some(x => x.id === id)) continue
    if (v.kind === 'section') {
      const p = placed.get(id) || nodeOf.get(id)
      if (!p && !nodes.some(n => n.id === v.node)) continue
      cards.push({ id: v.node, cloud: id, type: 'section', title: p?.title ?? nodeOf.get(id)?.title ?? 'Section', ...pos(p || nodeOf.get(id)) })
    } else if (v.kind === 'card') {
      const n = nodeOf.get(id)
      const shown = fieldsOut.has(id) ? { fields: fieldsOut.get(id) } : {}
      cards.push({ id: n?.id ?? v.node, cloud: id, type: v.type, ref: v.ref, ...pos(at(id, v.type)), ...shown })
    } else {
      const n = nodeOf.get(id)
      const color = v.kind === 'note' ? colorOf(id, n) : ''
      cards.push({ id: n?.id ?? null, cloud: id, type: v.kind, ref: v.path, ...pos(at(id, v.kind)), ...(color ? { color } : {}), ...(fieldsOut.has(id) ? { fields: fieldsOut.get(id) } : {}) })
    }
    seen.add(id)
  }
  // remote sections the board doesn't have yet
  for (const c of layout.cards || []) if (c.type === 'section' && !seen.has(c.id)) {
    const node = `cloud-${c.id}`
    items[c.id] = { kind: 'section', node, seen: false }
    cards.push({ id: node, cloud: c.id, type: 'section', title: c.title || 'Section', ...pos(c) })
  }

  // 5. arrows and drawings: each the whole list with its revision, as the layout; a change on both sides is merged by id
  // (what was added or changed here and there both stay, what was taken off on either side stays off)
  const idOnBoard = new Map(cards.filter(c => c.cloud).map(c => [c.cloud, c.id ?? `cloud-${c.cloud}`]))
  const known = new Set(idOnBoard.keys())
  const canon = list => stable([...list].sort((a, b) => (a.id < b.id ? -1 : 1)))
  const syncList = async (kind, here, was, cur, norm, keep) => {
    if (here === undefined) return { cur, state: was, list: undefined }
    const visibleOf = c => norm(c.items)
    let state = was
    const localChanged = was ? canon(here) !== was.hash : here.length > 0
    if (localChanged) {
      // (what was added or changed there since the last round stays, even with the revision still current)
      const merge = from => mergeById(was?.base || [], [...here, ...from.items.filter(keep)], from.items)
      const [r] = await save([{ kind, rev: cur.rev, items: merge(cur) }])
      if (r?.status === 200) cur = r.item
      else if (r?.status === 409) {
        const [again] = await save([{ kind, rev: r.current.rev, items: merge(r.current) }])
        cur = again?.status === 200 ? again.item : r.current
      }
    }
    const visible = visibleOf(cur)
    state = { rev: cur.rev, hash: canon(visible), base: cur.items }
    return { cur, state, list: canon(visible) !== canon(here) ? visible : undefined }
  }
  let linksOut
  let drawingsOut
  let arrowsState = s.arrows
  let drawingsState = s.drawings
  const linksNorm = list => linksOf(list, known)
  const linksHere = seenAs.links === undefined ? undefined : linksNorm((seenAs.links || []).map(l => ({ ...l, from: cloudOfNodeId(l.from), to: cloudOfNodeId(l.to) })))
  const a = await syncList('arrows', linksHere, s.arrows, remote.arrows || { rev: 0, items: [] }, linksNorm, l => !(known.has(l?.from) && known.has(l?.to)))
  arrowsState = a.state
  if (a.list) linksOut = a.list.map(l => ({ ...l, from: idOnBoard.get(l.from), to: idOnBoard.get(l.to) }))
  else if (missed?.links) linksOut = seenAs.links
  const drawNorm = list => drawingsOf((list || []).map(d => ({ ...d, space: 'x' })), new Set(['x'])).map(({ space: _s, ...d }) => d)
  const drawHere = seenAs.drawings === undefined ? undefined : drawNorm(seenAs.drawings.filter(d => !d.space || d.space === extra.space))
  const d = await syncList('drawings', drawHere, s.drawings, remote.drawings || { rev: 0, items: [] }, drawNorm, () => false)
  drawingsState = d.state
  if (d.list) drawingsOut = d.list.map(x => ({ ...x, space: extra.space || 'main' }))
  else if (missed?.drawings) drawingsOut = seenAs.drawings

  // 6. comments and questions, both ways (a comment keeps its id here; one made there takes the id it has there)
  const changed = { comments: false, questions: false }
  // who wrote a comment, as kept here; what may be said of one going up (Cockpit is only "you" or "Claude" to the gate)
  const nbCom = by => (by === 'you' || by === 'Mira' ? by : 'Claude')
  const upBy = by => (by === 'you' ? 'you' : 'Claude')
  const stComments = structuredClone(s.comments || {})
  const localThreads = listComments().cards
  const ops = []
  const writes = []
  for (const c of cards) {
    if (!c.cloud) continue
    const bid = c.id ?? `cloud-${c.cloud}`
    const thread = remote.threads?.[c.cloud]?.comments || []
    const st = (stComments[c.cloud] ||= { map: {} })
    const local = (localThreads[bid] || []).map(x => ({ ...x }))
    const byCloud = new Map(thread.map(x => [x.id, x]))
    const taken = new Set(Object.values(st.map).map(m => m.id))
    const list = []
    let dirty = false
    for (const lc of local) {
      const m = st.map[lc.id]
      if (!m) {
        const match = thread.find(x => !taken.has(x.id) && x.text === lc.text)
        if (match) (st.map[lc.id] = { id: match.id, text: lc.text }), taken.add(match.id)
        else ops.push({ by: upBy(lc.by), item: { kind: 'comment', card: c.cloud, text: lc.text, ...(lc.quote ? { quote: lc.quote } : {}) }, done: r => r?.status === 200 && r.item?.id && (st.map[lc.id] = { id: r.item.id, text: lc.text }) })
        list.push(lc)
        continue
      }
      const cm = byCloud.get(m.id)
      if (!cm) {
        // taken off there: off here too
        delete st.map[lc.id]
        dirty = true
        continue
      }
      if (lc.text !== m.text) {
        if (cm.text === m.text) ops.push({ by: 'you', item: { kind: 'comment', card: c.cloud, id: m.id, text: lc.text }, done: r => r?.status === 200 && (m.text = lc.text) })
        else {
          // changed on both sides: theirs
          lc.text = cm.text
          m.text = cm.text
          dirty = true
        }
      } else if (cm.text !== m.text) {
        lc.text = cm.text
        lc.edited = cm.edited || new Date().toISOString()
        m.text = cm.text
        dirty = true
      }
      // (one of Mira's that came down as Claude's before her name was kept)
      if (cm.by === 'Mira' && lc.by === 'Claude') (lc.by = 'Mira'), (dirty = true)
      list.push(lc)
    }
    // taken off here (still in what was read from there: not new, or it would come straight back for a round)
    const off = new Set()
    for (const [lid, m] of Object.entries(st.map)) {
      if (local.some(x => x.id === lid)) continue
      off.add(m.id)
      if (byCloud.has(m.id)) ops.push({ by: 'you', item: { kind: 'uncomment', card: c.cloud, id: m.id }, done: () => {} })
      delete st.map[lid]
    }
    // new there
    const mapped = new Set(Object.values(st.map).map(m => m.id))
    for (const cm of thread) {
      if (mapped.has(cm.id) || off.has(cm.id)) continue
      list.push({ id: cm.id, by: nbCom(cm.by), text: cm.text, at: cm.at, ...(cm.quote ? { quote: cm.quote } : {}), ...(cm.edited ? { edited: cm.edited } : {}) })
      st.map[cm.id] = { id: cm.id, text: cm.text }
      dirty = true
    }
    if (dirty) writes.push([bid, list])
  }
  const stQ = structuredClone(s.questions || { map: {}, gone: [] })
  const qops = []
  if (extra.space) {
    const every = listQuestions()
    const cloudQs = remote.questions || []
    const byC = new Map(cloudQs.map(q => [q.id, q]))
    const mappedQ = new Set(Object.values(stQ.map))
    const byOf = by => (by === 'you' ? 'you' : 'Claude')
    for (const lq of every.filter(q => q.space === extra.space)) {
      const cid = stQ.map[lq.id]
      if (!cid) {
        const match = cloudQs.find(q => !mappedQ.has(q.id) && q.question === lq.question)
        if (match) (stQ.map[lq.id] = match.id), mappedQ.add(match.id)
        else qops.push({ by: byOf(lq.by), item: { kind: 'question', question: lq.question, ...(lq.guess ? { guess: lq.guess } : {}), ...(lq.choices ? { choices: lq.choices } : {}), ...(lq.about ? { about: lq.about } : {}) }, done: (r, later) => {
          if (r?.status !== 200 || !r.item?.id) return
          stQ.map[lq.id] = r.item.id
          if (lq.answer) later.push({ by: 'you', item: { kind: 'answer', id: r.item.id, answer: lq.answer }, done: () => {} })
        } })
        continue
      }
      const cq = byC.get(cid)
      if (!cq) continue
      if (lq.answer && !cq.answer) qops.push({ by: 'you', item: { kind: 'answer', id: cid, answer: lq.answer }, done: () => {} })
      else if (cq.answer && !lq.answer) {
        answerQuestion(lq.id, cq.answer)
        changed.questions = true
      }
    }
    // taken off here: not sent down again
    for (const [lid, cid] of Object.entries(stQ.map)) {
      if (every.some(q => q.id === lid)) continue
      stQ.gone.push(cid)
      delete stQ.map[lid]
    }
    const nowMapped = new Set(Object.values(stQ.map))
    for (const cq of cloudQs) {
      if (nowMapped.has(cq.id) || stQ.gone.includes(cq.id)) continue
      if (!putQuestion({ ...cq, space: extra.space, by: ['Mira', 'you'].includes(cq.by) ? cq.by : 'Claude' })) continue
      stQ.map[cq.id] = cq.id
      changed.questions = true
    }
    stQ.gone = stQ.gone.slice(-1000)
  }
  // (one request for each maker: Cockpit may only say "you" or "Claude")
  const later = []
  for (const list of [[...ops, ...qops], later]) {
    for (const by of ['you', 'Claude']) {
      const mine = list.filter(o => o.by === by)
      const got = await save(mine.map(o => o.item), by)
      mine.forEach((o, i) => o.done(got[i], later))
    }
  }
  // (saving there took a moment: what was written, changed or taken off here meanwhile stays, and goes up next round)
  const threadsNow = writes.length ? listComments().cards : {}
  for (const [bid, list] of writes) {
    const first = new Map((localThreads[bid] || []).map(x => [x.id, x]))
    const now = new Map((threadsNow[bid] || []).map(x => [x.id, x]))
    const kept = list.filter(x => !first.has(x.id) || now.has(x.id)).map(x => (first.has(x.id) && now.get(x.id).text !== first.get(x.id).text ? now.get(x.id) : x))
    const have = new Set(kept.map(x => x.id))
    setThread(bid, [...kept, ...[...now.values()].filter(x => !first.has(x.id) && !have.has(x.id))])
    changed.comments = true
  }

  // what the board will show once it takes these cards: the arrangement next round compares with
  const finalHash = layoutHash(cards.filter(c => c.cloud).map(c => ({ id: c.cloud, type: c.type, x: c.x, y: c.y, w: c.w, h: c.h, ...(c.folded ? { folded: true } : {}), ...(c.color ? { color: c.color } : {}), ...(c.type === 'section' ? { title: c.title } : {}) })))
  // what this answer changes on the board, kept till the board says it took it
  const untaken = { round, space: extra.space, cards: {}, fresh: [] }
  for (const c of cards) {
    const bid = c.id ?? `cloud-${c.cloud}`
    const n = askedById.get(bid)
    if (!n) untaken.fresh.push(bid)
    const change = fieldsOut.has(c.cloud) ? fieldsChange(c.cloud, bid) : {}
    // (a colour is only ever put on a note: another kind's stays as it is)
    const [was, now] = n ? [placeOf(n), placeOf({ ...c, type: n.type, ...(n.type === 'note' ? {} : { color: n.color }) })] : []
    if (n && stable(was) !== stable(now)) change.place = [was, now]
    if (Object.keys(change).length) untaken.cards[bid] = { cloud: c.cloud, ...change }
  }
  if (linksOut && extra.links) untaken.links = [extra.links, linksOut]
  if (drawingsOut && extra.drawings) untaken.drawings = [extra.drawings, drawingsOut]
  const placedNow = {}
  for (const c of cards) {
    if (!c.cloud) continue
    const waiting = !up && layoutHash([placed.get(c.cloud) ?? {}]) !== layoutHash([theirPlaced.get(c.cloud) ?? {}])
    const was = waiting ? s.placed?.[c.cloud] : { x: c.x, y: c.y, w: c.w, h: c.h, ...(c.folded ? { folded: true } : {}), ...(c.color ? { color: c.color } : {}), ...(c.type === 'section' ? { title: c.title } : {}), ...(c.type === 'note' ? { lay: theirPlaced.get(c.cloud)?.color || '', rec: rNotes.get(c.cloud)?.color || '' } : {}) }
    if (was) placedNow[c.cloud] = was
  }
  return { round, cards, conflicts, refused, written: [...written], drop: [...new Set(drop)], dropNodes: [...new Set(dropNodes)], links: linksOut, drawings: drawingsOut, changed, state: { items, untaken, gone: goneKept, kept: keptKept, layoutRev, layoutHash: up ? finalHash : s.layoutHash, placed: placedNow, arrows: arrowsState, drawings: drawingsState, comments: stComments, questions: stQ } }
}
const PLACE_PARTS = [['x', 'y'], ['w', 'h'], ['folded'], ['color'], ['title']]
/**
 * One card's entry in the arrangement, from theirs, ours and what the board was last told (`was`): a part changed here
 * since then is ours, any other is theirs, so a move just made here is never lost to one made there. With no record of
 * it (`was` left out), ours when `fresh`, else theirs.
 */
function placeMerge(theirs, ours, was, fresh) {
  if (!theirs) return ours
  const out = { ...theirs, type: ours.type }
  for (const part of PLACE_PARTS) {
    if (!(was ? part.some(k => (ours[k] || 0) !== (was[k] || 0)) : fresh)) continue
    for (const k of part) {
      if (ours[k] === undefined) delete out[k]
      else out[k] = ours[k]
    }
  }
  return out
}
/** An arrangement's fingerprint, whatever order its cards come in. */
const layoutHash = list => hash(JSON.stringify([...list].sort((a, b) => (a.id < b.id ? -1 : 1)).map(c => ({ id: c.id, type: c.type, x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h), folded: !!c.folded, color: c.color || '', title: c.type === 'section' ? String(c.title || '') : '' }))))
const pos = p => ({ x: Math.round(p?.x ?? 0), y: Math.round(p?.y ?? 0), w: Math.round(p?.w ?? 300), h: Math.round(p?.h ?? 280), ...(p?.folded ? { folded: true } : {}) })

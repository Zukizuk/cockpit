// Boards on the phone (docs/phone.md). A board marked "Show on my phone" is copied to a server of the user's own, and
// the phone reads it there, so the computer needn't be on. Only boards with the mark go. With the mark off nothing more of
// a board is sent: its copy stays as it was, and the phone shows it as an old one, until it's deleted (takeOff).
//
//   - phone-pack.js turns a board into an index and pieces (texts, pictures, files), each named by what's in it.
//   - Everything is scrambled here with a code only this computer and the phone have: the server holds what it can't
//     read. (AES-256-GCM; its two keys are made from the code.)
//   - It goes over SSH, with a key let in to run one script (server/data/phone/receive.py), which keeps the pieces in a
//     folder `tailscale serve` shows to the user's own devices. Only what the server doesn't have yet is sent, and what
//     no board needs any more is removed there. Nothing on the server can reach this computer.
//
// Another computer of the user's can send its boards there too, with the same code: the phone shows them together.
// For building and testing without a server, the host "standin" runs the same script here, on a folder.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { once } from 'node:events'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
import { DATA_DIR, UserError, VERSION, loadConfig, writeFileAtomic } from './config.js'
import { appPath } from './app-root.js'
import { readBoard, savedBoard } from './board.js'
import { mimeOf } from './files.js'
import { getShown } from './shown.js'
import { packBoard } from './phone-pack.js'
import { prunePictures } from './phone-pictures.js'
import { isRefused, isServer, makeKey, publicHalf, sshArgs, sshProgram, sshWhy } from './ssh.js'

const gzip = promisify(zlib.gzip)
const DIR = () => path.join(DATA_DIR, 'phone')
const STATE = () => path.join(DIR(), 'state.json')
const KEY = () => path.join(DIR(), 'key')
const KNOWN = () => path.join(DIR(), 'known_hosts')
const SPOOL = () => path.join(DIR(), 'packed')
export const STANDIN = () => path.join(DIR(), 'standin')
const SCRIPT = appPath('server', 'data', 'phone', 'receive.py')
const PAGE = () => process.env.COCKPIT_PHONE_PAGE || appPath('web', 'dist', 'phone')

/** What this script of ours must be able to do on the server (receive.py's VERSION). */
const SCRIPT_VERSION = 1
/** A change is sent after this long, and the next one no sooner than this after the last. */
const SOON = 4_000
const APART = Number(process.env.COCKPIT_PHONE_APART) || 20_000
/** Tried again after a failure, further apart each time. */
const AGAIN = [30_000, 60_000, 2 * 60_000, 5 * 60_000]
/** A connection with nothing going either way for this long is given up. */
const IDLE = 120_000
/** Our own key only: no agent's keys, no connection that's open already, nothing else the user's settings for this server
 *  ask for. (Where to find it, its port and the like still come from those settings.) */
const OUR_KEY_ONLY = ['IdentityAgent=none', 'ControlPath=none', 'ClearAllForwardings=yes', 'RemoteCommand=none'].flatMap(o => ['-o', o])
/** Our key runs the script whatever is asked for. Heard back, it was a key of the user's own that got in, and a shell
 *  that's listening. */
const NOT_OURS = 'cockpit-not-our-key'

// ---- the code, and the scrambling -----------------------------------------------------------------------------------

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // (no I, L, O or U: read off one screen and typed on another)
const newCode = () => [...crypto.randomBytes(16)].map(b => LETTERS[b % 32]).join('')
/** A code as typed, tidied (spaces, dashes, small letters, an O for a 0); '' when it isn't one. */
export function codeOf(typed) {
  const c = String(typed ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return c.length === 16 && [...c].every(x => LETTERS.includes(x)) ? c : ''
}

let keysFor = null // { code, seal, name, kid }
/** The two keys a code makes: one to scramble with, one to name pieces with (a name says nothing of what's inside). */
export function keysOf(code) {
  if (keysFor?.code !== code) {
    const both = crypto.pbkdf2Sync(code, 'cockpit-phone-v1', 200_000, 64, 'sha256')
    const name = both.subarray(32)
    keysFor = { code, seal: both.subarray(0, 32), name, kid: crypto.createHmac('sha256', name).update('kid').digest('hex').slice(0, 12) }
  }
  return keysFor
}
const nameOf = (keys, bytes) => crypto.createHmac('sha256', keys.name).update(bytes).digest('hex').slice(0, 40)

/** A piece as the server keeps it: 12 bytes to start from, the scrambled bytes, and the seal that they weren't changed.
 *  Inside, one byte says whether the rest is packed small (gzip). The name is under the seal too: one piece can't be
 *  passed off as another. */
export async function seal(keys, name, bytes, squeeze = true) {
  const small = squeeze ? await gzip(bytes) : null
  const packed = !!small && small.length < bytes.length
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', keys.seal, iv)
  c.setAAD(Buffer.from(name))
  return Buffer.concat([iv, c.update(Buffer.from([packed ? 1 : 0])), c.update(packed ? small : bytes), c.final(), c.getAuthTag()])
}
/** What was sealed (the phone does the same, web/phone/store.ts). */
export function unseal(keys, name, sealed) {
  const d = crypto.createDecipheriv('aes-256-gcm', keys.seal, sealed.subarray(0, 12))
  d.setAAD(Buffer.from(name))
  d.setAuthTag(sealed.subarray(-16))
  const all = Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()])
  return all[0] === 1 ? zlib.gunzipSync(all.subarray(1)) : all.subarray(1)
}

const named = new Map() // kid|path|size|time -> name: a file is read to be named once, and again only when it changes
/** Where packing puts its pieces: each kept once, under its name; a long text waits in a file, not in memory. */
function collect(keys) {
  const all = new Map() // name -> { size, squeeze, bytes | file }
  const bytes = b => {
    const name = nameOf(keys, b)
    if (all.has(name)) return name
    if (b.length < 256 * 1024) all.set(name, { size: b.length, squeeze: true, bytes: b })
    else {
      const file = path.join(SPOOL(), name)
      if (!fs.existsSync(file)) {
        fs.mkdirSync(SPOOL(), { recursive: true })
        writeFileAtomic(file, b)
      }
      all.set(name, { size: b.length, squeeze: true, file })
    }
    return name
  }
  return {
    all,
    text: s => bytes(Buffer.from(String(s), 'utf8')),
    json: v => bytes(Buffer.from(JSON.stringify(v), 'utf8')),
    file: abs => {
      const st = fs.statSync(abs)
      const key = `${keys.kid}|${abs}|${st.size}|${st.mtimeMs}`
      if (!named.has(key)) {
        if (named.size > 5000) named.clear()
        named.set(key, nameOf(keys, fs.readFileSync(abs)))
      }
      const name = named.get(key)
      if (!all.has(name)) all.set(name, { size: st.size, squeeze: !/^(image\/(?!svg|bmp)|video\/|audio\/|application\/pdf)/.test(mimeOf(abs)), file: abs })
      return name
    },
  }
}
/** The long texts of boards as they no longer are. */
function tidySpool(all) {
  try {
    for (const n of fs.readdirSync(SPOOL())) if (!all.has(n)) fs.rmSync(path.join(SPOOL(), n), { force: true })
  } catch {
    // none kept
  }
}

// ---- what's known of the server -------------------------------------------------------------------------------------

// (begun: pieces were sent there that no list names yet. sent.list: null when what's there must be looked at again.
// sent.boards: { id, name, index, cards, names } each, names being all its pieces. stopped: since when it's no longer kept
// up to date; gone: its copy is to be deleted)
const NOTHING = { host: '', device: '', code: '', address: '', folder: '', sent: null, begun: false, error: '', refused: false }
export function readState() {
  try {
    return { ...NOTHING, ...JSON.parse(fs.readFileSync(STATE(), 'utf8')) }
  } catch {
    return { ...NOTHING }
  }
}
function keep(patch) {
  const s = { ...readState(), ...patch }
  // (let go of while something was still on its way: that isn't kept)
  if (!s.host) return s
  fs.mkdirSync(DIR(), { recursive: true })
  writeFileAtomic(STATE(), JSON.stringify(s, null, 1))
  // (the code opens what's on the server: this file is the user's only, where the system can say so)
  if (process.platform !== 'win32') fs.chmodSync(STATE(), 0o600)
  return s
}

/** Whether the server has, or may have, something of this computer's. */
const isThere = s => !!s.sent?.boards?.length || s.begun

let connected = false
let tell = () => {}
let waitingFor = () => []
/** onChange: something to show changed. waiting: what agents showed that no window has put on a board yet ({ id, from, space? }). */
export function start({ onChange, waiting } = {}) {
  if (onChange) tell = onChange
  if (waiting) waitingFor = waiting
  const s = readState()
  connected = !!s.host
  // (what went wrong before it was closed is looked at anew)
  if (connected && s.error && !s.refused) keep({ error: '' })
  if (connected) plan(10_000)
  // notes and tables say when they change; a file shown on a board (an agent still writing its report) doesn't
  let before = ''
  setInterval(() => {
    if (!connected) return
    const now = filesNow()
    if (before && now !== before) changed()
    before = now
  }, 30_000).unref()
}
/** The times of the files shown on the boards that are on the phone. */
function filesNow() {
  const b = readBoard()
  const on = new Set(b.spaces.filter(s => s.phone).map(s => s.id))
  return b.cards
    .filter(c => c?.type === 'item' && on.has(c.space || 'main'))
    .map(c => {
      try {
        return fs.statSync(getShown(c.ref).path).mtimeMs
      } catch {
        return 0 // (a link, or its file is gone)
      }
    })
    .join()
}

let sending = null // { done, total } in bytes, while it's sending
const boardsOn = () => readBoard().spaces.filter(s => s.phone)
/** Whether a board's copy, no longer kept up to date, stays there: until it's deleted, here or with the board itself. (One
 *  scrambled with the code before this one can't be opened any more, and there's nothing here to make it from again.) */
const staysThere = (s, x, spaces) => !x.gone && !!x.names && s.sent.kid === keysOf(s.code).kid && spaces.some(b => b.id === x.id)

/** For the page: where it goes, what's there, and how the last time went. The code is in it: for the user's own window. */
export function status() {
  const s = readState()
  if (!s.host) return { host: '' }
  const { spaces } = readBoard()
  const on = new Map(spaces.filter(x => x.phone).map(x => [x.id, x.name]))
  const there = new Map((s.sent?.boards || []).map(x => [x.id, x]))
  return {
    host: s.host,
    code: s.code.replace(/.{4}(?=.)/g, '$&-'),
    address: s.address,
    link: s.address ? `${s.address}#k=${s.code}` : '',
    setup: s.host === 'standin' ? '' : setupText(s),
    serve: s.folder ? serveCommand(s.folder) : '',
    sentAt: s.sent?.at || 0,
    // each board put on the phone, and whether it's there yet; then those no longer kept up to date, and those on their way off
    boards: [...[...on].map(([id, name]) => ({ id, name, there: there.has(id), cards: there.get(id)?.cards ?? 0 })), ...[...there.values()].filter(x => !on.has(x.id)).map(x => ({ id: x.id, name: x.name, there: true, cards: x.cards, ...(staysThere(s, x, spaces) ? { stopped: x.stopped || s.sent.at } : { leaving: true }) }))],
    sending,
    error: s.error,
    refused: s.refused,
  }
}

const serveCommand = folder => `sudo tailscale serve --bg --https=4790 "${folder}"`
/** What to run on the server once: the script in its folder, this computer's key let in to run it and nothing else, and
 *  the folder shown to the user's own devices. Run again it changes nothing. (Its comments have no quotes or brackets:
 *  pasted in a shell that doesn't take comments, zsh, those would swallow what comes after.) */
function setupText(s) {
  const key = publicHalf(KEY())
  return [
    `# Cockpit on my phone: run this on the server, as ${s.host.split('@')[0]}`,
    'at="$HOME/services/cockpit-phone"',
    'keys="$HOME/.ssh/authorized_keys"',
    'mkdir -p "$at/www" "$HOME/.ssh" && chmod 700 "$HOME/.ssh"',
    `cat > "$at/receive.py" <<'COCKPIT'`,
    fs.readFileSync(SCRIPT, 'utf8').trimEnd(),
    'COCKPIT',
    '# lets this computer run that script and nothing else',
    `if ! grep -qsF '${key.split(' ')[1]}' "$keys"; then`,
    // (the file as it was stays beside it)
    '  [ -f "$keys" ] && cp -p "$keys" "$keys.before-cockpit-phone"',
    // (a last line with no end to it would run into ours, and neither key would work)
    '  [ -s "$keys" ] && [ -n "$(tail -c 1 "$keys")" ] && echo >> "$keys"',
    `  echo "restrict,command=\\"/usr/bin/python3 '$at/receive.py'\\" ${key}" >> "$keys" && chmod 600 "$keys"`,
    'fi',
    '# shown to your own devices, over Tailscale',
    serveCommand('$at/www'),
  ].join('\n')
}

/** The server to keep the phone's copies on: user@host, or "standin" (a folder here). Its key and code are made now. */
export function setup(host) {
  const h = String(host ?? '').trim()
  if (!h) throw new UserError('Give your server as user@host')
  if (h !== 'standin' && !isServer(h)) throw new UserError('A server is written user@host, e.g. me@203.0.113.7')
  const s = readState()
  // (letting go of a server takes the copies off it: forget())
  if (isThere(s) && s.host !== h) throw new UserError(`Disconnect ${s.host} first: your boards' copies are on it`)
  if (h !== 'standin') makeKey(KEY(), 'cockpit-phone')
  connected = true
  keep({ host: h, device: s.device || crypto.randomBytes(6).toString('hex'), code: s.code || newCode(), error: '', refused: false, ...(s.host === h ? {} : { address: '', folder: '', sent: null, begun: false }) })
  return status()
}

/** The code of another computer of the user's, so the phone shows both computers' boards. What's sent is scrambled anew. */
export function useCode(typed) {
  const code = codeOf(typed)
  if (!code) throw new UserError("That isn't a code: it has 16 letters and numbers, as the other computer shows it")
  if (!readState().host) throw new UserError('Connect your server first')
  keep({ code })
  plan(0, true)
  return status()
}

// ---- one conversation with the script on the server -----------------------------------------------------------------

function connect(s) {
  const p =
    s.host === 'standin'
      ? (fs.mkdirSync(STANDIN(), { recursive: true }), spawn(process.env.COCKPIT_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), [SCRIPT, STANDIN()], { windowsHide: true }))
      : // (-C: the page's own files aren't scrambled, and travel at a third of their size)
        spawn(sshProgram(), ['-C', ...OUR_KEY_ONLY, ...sshArgs({ key: KEY(), known: KNOWN(), host: s.host }), `echo ${NOT_OURS}`], { windowsHide: true })
  const cantStart = why => new Error(`Could not start ${s.host === 'standin' ? 'Python' : 'ssh'}: ${why}`)
  const answers = []
  let wake = null
  let over = null // why it ended
  let said = ''
  let part = ''
  let timer
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => end(new Error('Your server stopped answering')), IDLE)
  }
  const end = why => {
    over ??= why
    clearTimeout(timer)
    p.kill()
    wake?.()
  }
  // (first: a program that can't be started says so here, and with no one listening Cockpit itself would stop)
  p.on('error', e => end(cantStart(e.message)))
  alive()
  // (it has no pipes then, when this computer has too many files open)
  if (!p.stdin) end(cantStart('this computer has too much open just now'))
  p.stdout?.setEncoding('utf8')
  p.stdout?.on('data', d => {
    alive()
    const lines = (part + d).split('\n')
    part = lines.pop()
    for (const line of lines) {
      if (line.trim() === NOT_OURS) end(Object.assign(new Error("Your server let this computer in with a key of your own, not with Cockpit's"), { refused: true }))
      let got = null
      try {
        got = JSON.parse(line)
      } catch {
        // (a greeting of the server's, printed before the script runs)
      }
      if (got?.error) end(new Error(`Your server: ${got.error}`))
      else if (got?.ok) answers.push(got)
    }
    wake?.()
  })
  p.stderr?.on('data', d => (said = (said + d).slice(-4000)))
  p.stdin?.on('error', () => {}) // (gone before it was all sent: 'close' says why)
  const closed = new Promise(r =>
    p.on('close', code => {
      const why = sshWhy(said)
      end(Object.assign(new Error(why ? `Could not reach your server: ${why}` : `Your server ended the connection (${code ?? 'stopped'})`), { refused: s.host !== 'standin' && isRefused(why) }))
      r()
    }),
  )
  const write = async chunk => {
    if (over) throw over
    alive()
    if (!p.stdin.write(chunk)) await Promise.race([once(p.stdin, 'drain').catch(() => closed), closed])
    if (over) throw over
  }
  return {
    /** Says one line, and the bytes that go with it; `went` hears how many are on their way. */
    async say(what, bytes, went) {
      await write(`${JSON.stringify(bytes ? { ...what, size: bytes.length } : what)}\n`)
      for (let at = 0; bytes && at < bytes.length; at += 65_536) {
        const chunk = bytes.subarray(at, at + 65_536)
        await write(chunk)
        went?.(chunk.length)
      }
    },
    /** The next answer. */
    async hear() {
      while (!answers.length) {
        if (over) throw over
        await new Promise(r => (wake = r))
        wake = null
      }
      return answers.shift()
    },
    end: () => end(new Error('Done')),
  }
}

const ANOTHER_SCRIPT = "The script on your server isn't this Cockpit's: run the setup there again"
async function ask(s, what) {
  const talk = connect(s)
  try {
    await talk.say(what)
    return await talk.hear()
  } finally {
    talk.end()
  }
}

/** Whether the server lets this computer in, and shows the folder to the phone. What's wrong is kept for the panel. */
export async function check() {
  const s = readState()
  if (!s.host) return status()
  let found
  try {
    const got = await ask(s, { op: 'hello' })
    if (got.v !== SCRIPT_VERSION) throw new Error(ANOTHER_SCRIPT)
    found = { address: got.address || '', folder: got.folder || '', error: '', refused: false }
  } catch (e) {
    found = { error: e.message, refused: !!e.refused }
  }
  const now = readState()
  // (another server meanwhile, or none: this one's answer is nobody's)
  if (now.host !== s.host || now.device !== s.device) return status()
  // what's there is looked at again, whatever it had before: a server set up anew has none of it
  if (!found.error && now.sent) found.sent = { ...now.sent, list: null }
  keep(found)
  if (!found.error) plan(0, true)
  tell()
  return status()
}

// ---- sending --------------------------------------------------------------------------------------------------------

/** The phone's page, as built (web/dist/phone): its files with what each holds, or null where it isn't built. */
function pageFiles() {
  const root = PAGE()
  const files = {}
  const walk = dir => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name
      if (e.isDirectory()) walk(rel)
      else if (!e.name.startsWith('.')) files[rel] = crypto.createHash('sha1').update(fs.readFileSync(path.join(root, rel))).digest('hex')
    }
  }
  try {
    walk('')
  } catch {
    return null
  }
  if (!files['index.html']) return null
  return { version: VERSION, files, mark: crypto.createHash('sha1').update(JSON.stringify(files)).digest('hex').slice(0, 16) }
}
const older = (a, b) => {
  const [x, y] = [a, b].map(v => String(v || '').split('.').map(Number))
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0)
  return false
}

const computer = () => os.hostname().replace(/\.(local|lan|home)$/i, '')

/** The same place for pieces, keeping the names of those put there through it: one board's. */
function trailOf(pieces) {
  const names = new Set()
  const noting = put => x => {
    const name = put(x)
    names.add(name)
    return name
  }
  return { names, text: noting(pieces.text), json: noting(pieces.json), file: noting(pieces.file) }
}

/** The boards no longer kept up to date, whose copies stay as they were: each says since when, kept the first time it's
 *  noticed. (With the server out of reach by then, the copy is as old as the last time it was reached.) */
function stoppedOnes(s, spaces) {
  const on = new Set(spaces.filter(x => x.phone).map(x => x.id))
  const since = failures ? s.sent?.at : Date.now()
  let anew = false
  const boards = (s.sent?.boards || []).map(x => {
    if (on.has(x.id) || x.stopped || !staysThere(s, x, spaces)) return x
    anew = true
    return { ...x, stopped: since }
  })
  if (anew) keep({ sent: { ...s.sent, boards } })
  return boards.filter(x => !on.has(x.id) && staysThere(s, x, spaces))
}

/**
 * Sends the boards that are on the phone as they are now. Of the others, those that were there stay as they were, and
 * what's to be deleted goes. Nothing is said to the server when it has all of it already. Answers whether something was sent.
 */
async function sendNow() {
  const s = readState()
  // (a board that can't be read just now isn't an empty one: taken for that, every copy would be deleted)
  const b = savedBoard()
  const on = b.spaces.filter(x => x.phone)
  triedFor = namesOf(on)
  // (nothing there, and nothing to put there)
  if (!on.length && !isThere(s)) return false
  const cfg = loadConfig()
  const keys = keysOf(s.code)
  let old = stoppedOnes(s, b.spaces)
  const pieces = collect(keys)
  const boards = []
  for (const space of on) {
    const waiting = waitingFor().filter(w => (w.space ? w.space.trim().toLowerCase() === space.name.trim().toLowerCase() : b.space === space.id))
    const mine = trailOf(pieces)
    const index = await packBoard(cfg, b, space, mine, { waiting })
    boards.push({ id: space.id, name: space.name, index: mine.json(index), cards: index.cards.length, names: [...mine.names] })
  }
  const listed = () => {
    const all = [...boards, ...old].map(({ id, name, index, cards, stopped }) => ({ id, name, index, cards, ...(stopped ? { stopped } : {}) }))
    return all.length ? pieces.json({ v: 1, from: computer(), boards: all }) : ''
  }
  let list = listed()
  const page = pageFiles()
  if (s.sent && !s.begun && s.sent.list === list && s.sent.kid === keys.kid && (!page || s.sent.page === page.mark)) return false

  const namesNow = () => [...new Set([...pieces.all.keys(), ...old.flatMap(x => x.names)])]
  const talk = connect(s)
  try {
    await talk.say({ op: 'have', device: s.device, names: namesNow() })
    const got = await talk.hear()
    if (got.v !== SCRIPT_VERSION) throw new Error(ANOTHER_SCRIPT)
    // (a copy that isn't whole there any more, on a server set up anew, can't be made again: it's let go of)
    const lacks = new Set(got.missing.filter(n => !pieces.all.has(n)))
    if (lacks.size) {
      old = old.filter(x => !x.names.some(n => lacks.has(n)))
      pieces.all.delete(list)
      list = listed()
      if (list) got.missing = [...new Set([...got.missing, list])]
    }
    // the page goes when it's another than the one there (an older Cockpit on another computer doesn't put its own back)
    const sendPage = page && list && !older(page.version, got.app?.version)
    // (index.html last: until then the page there is the one before, whole)
    const files = sendPage ? Object.keys(page.files).filter(f => got.app?.files?.[f] !== page.files[f]).sort((x, y) => (x === 'index.html') - (y === 'index.html')) : []
    const missing = got.missing.filter(n => pieces.all.has(n)).map(n => [n, pieces.all.get(n)])
    // (cut off from here on, something is there that only the next commit, or letting go of the server, takes off)
    if (missing.length) keep({ begun: true })
    sending = { done: 0, total: missing.reduce((n, [, x]) => n + x.size, 0) + files.reduce((n, f) => n + fs.statSync(path.join(PAGE(), f)).size, 0) }
    tell()
    for (const [name, piece] of missing) {
      const bytes = piece.bytes ?? fs.readFileSync(piece.file)
      const sealed = await seal(keys, name, bytes, piece.squeeze)
      // (counted as the card's own size, whatever it's packed to)
      await talk.say({ op: 'put', name }, sealed, n => went((n * piece.size) / sealed.length))
    }
    for (const f of files) await talk.say({ op: 'app', path: f }, fs.readFileSync(path.join(PAGE(), f)), went)
    await talk.say({ op: 'commit', device: s.device, kid: keys.kid, list, names: namesNow(), ...(files.length ? { app: { version: page.version, files: page.files } } : {}) })
    await talk.hear()
    // (one to be deleted, asked for while this was on its way: the next time takes it off)
    const gone = new Set((readState().sent?.boards || []).filter(x => x.gone).map(x => x.id))
    keep({ address: got.address || '', error: '', refused: false, begun: false, sent: { list, kid: keys.kid, page: page?.mark || '', at: Date.now(), boards: [...boards, ...old.map(x => (gone.has(x.id) ? { ...x, gone: true } : x))] } })
    tidySpool(pieces.all)
    prunePictures()
    return true
  } finally {
    talk.end()
    sending = null
  }
}
let toldAt = 0
function went(n) {
  if (!sending) return
  sending = { ...sending, done: Math.min(sending.total, Math.round(sending.done + n)) }
  if (Date.now() - toldAt < 500) return
  toldAt = Date.now()
  tell()
}

let timer = null
let due = 0
let running = null
let again = false
let lastAt = 0
let failures = 0
let triedFor = null // the boards that were on the phone when it last sent, or tried to
const namesOf = boards => boards.map(x => x.id).join()

/** Sends in `ms`, or when it's due after the last time; `now`: the user is waiting for it, so that doesn't count. */
function plan(ms, now = false) {
  if (!connected) return
  const at = now ? Date.now() + ms : Math.max(Date.now() + ms, lastAt + APART)
  if (timer && due <= at) return
  clearTimeout(timer)
  due = at
  timer = setTimeout(() => {
    timer = null
    void send().catch(() => {})
  }, Math.max(0, at - Date.now()))
  timer.unref()
}

let looking = null
/** Something a board shows changed: it's sent in a moment, when it's on the phone. One just put there, or taken off,
 *  goes at once. (While the server can't be reached a change waits for the next try.) */
export function changed() {
  if (!connected || looking) return
  looking = setTimeout(() => {
    looking = null
    if (!connected) return
    if (namesOf(boardsOn()) !== triedFor) plan(0, true)
    else if (!failures) plan(SOON)
  }, 800)
  looking.unref()
}

/** Sends now, one at a time: a change while it's sending goes right after. What's wrong is kept for the panel, and tried again. */
export function send() {
  if (running) {
    again = true
    return running
  }
  clearTimeout(timer)
  timer = null
  if (!connected) return Promise.resolve()
  running = (async () => {
    let sent = true
    try {
      sent = await sendNow()
      // (it has all of it after all: what went wrong with sending is over. What a test found is not, nor a server that
      // doesn't let this computer in: what to run there stays in sight)
      if (!sent && failures && !readState().refused) keep({ error: '' })
      failures = 0
    } catch (e) {
      keep({ error: e.message, refused: !!e.refused })
      failures++
      throw e
    } finally {
      // (it had nothing to say: the next one needn't wait)
      if (sent) lastAt = Date.now()
      running = null
      if (failures) plan(AGAIN[Math.min(failures, AGAIN.length) - 1])
      else if (again) plan(SOON)
      again = false
      tell()
    }
  })()
  return running
}

/** Deletes the copy of a board that's no longer kept up to date: now, or as soon as the server can be reached. */
export function takeOff(id) {
  const s = readState()
  const it = s.sent?.boards?.find(x => x.id === id)
  if (boardsOn().some(x => x.id === id)) throw new UserError('That board is still kept up to date on your phone: stop that first')
  if (!it) return status()
  keep({ sent: { ...s.sent, boards: s.sent.boards.map(x => (x === it ? { ...x, gone: true } : x)) } })
  if (running) again = true
  plan(0, true)
  tell()
  return status()
}

/** Nothing more is sent from here on. */
function stop() {
  clearTimeout(timer)
  clearTimeout(looking)
  timer = looking = null
  connected = false
}

/**
 * Lets go of the server: this computer's copies are taken off it first (the page has taken the mark off its boards).
 * When it can't be reached they'd stay there, so it says so, unless it's to be forgotten all the same (`anyway`).
 */
export async function forget({ anyway = false } = {}) {
  if (!readState().host) return status()
  // (what's on its way ends first; what was due after it never starts)
  stop()
  await running?.catch(() => {})
  const s = readState()
  if (isThere(s) && !anyway) {
    try {
      const talk = connect(s)
      try {
        await talk.say({ op: 'commit', device: s.device, kid: keysOf(s.code).kid, list: '', names: [] })
        await talk.hear()
      } finally {
        talk.end()
      }
    } catch (e) {
      connected = !!readState().host
      plan(AGAIN[0])
      throw new UserError(`Its copies couldn't be taken off your server: ${e.message}`)
    }
  }
  // (connected again meanwhile, in another window: let go of as well)
  stop()
  failures = 0
  triedFor = null
  // the code goes with it: what may still be there can't be opened with the next one
  fs.rmSync(STATE(), { force: true })
  fs.rmSync(SPOOL(), { recursive: true, force: true })
  tell()
  return status()
}

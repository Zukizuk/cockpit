// Who may use Cockpit's API: programs running as you, and no one else on this computer.
//
// The server listens on 127.0.0.1 only, and security.js keeps web pages out, but every account on a computer shares
// 127.0.0.1: without this, another person signed in to the same PC (or a service running as another account) could
// read your board, your files and your secrets through the API. So every request must carry Cockpit's key:
// - Programs of yours that call the API (the MCP server, Claude's hooks, the listener) read it from
//   ~/.cockpit/api.key, which only your account can read, and send it in the X-Cockpit-Key header.
// - A browser window can't read files, so the first time a window asks without the key, the server finds out which
//   account the program on the other end of the connection runs as (netstat and tasklist on Windows, /proc on Linux,
//   lsof on a Mac). When it's yours, the answer carries the key as a cookie (HttpOnly, so the page's scripts never see
//   it), and the window sends it from then on. Another account's program, or one whose owner can't be told, is refused.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { DATA_DIR } from './config.js'

export const KEY_HEADER = 'x-cockpit-key'
/** Set by the Vite dev server's proxy on every request it passes on (web/vite.config.ts). */
export const PROXY_HEADER = 'x-cockpit-proxy'
const KEY_FILE = () => path.join(DATA_DIR, 'api.key')
const isKey = k => /^[0-9a-f]{64}$/.test(k)

let keyCache = null // { key, mtimeMs }

const readKeyFile = () => {
  const file = KEY_FILE()
  const k = fs.readFileSync(file, 'utf8').trim()
  return isKey(k) ? { key: k, mtimeMs: fs.statSync(file).mtimeMs } : null
}

/** A file holding a new key, put in place only if there is none (link fails when the name is taken: no half-written file is ever seen). */
function placeNewKey(replace) {
  const file = KEY_FILE()
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  const text = crypto.randomBytes(32).toString('hex') + '\n'
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  try {
    if (replace) fs.renameSync(tmp, file)
    else fs.linkSync(tmp, file)
  } catch (e) {
    if (e.code === 'EEXIST') return
    // a drive without hard links: made in place, if still nobody has
    try {
      fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 })
    } catch (e2) {
      if (e2.code !== 'EEXIST') throw e2
    }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

/**
 * Cockpit's key, made the first time it's needed (by the server, or the MCP server if that starts first). Read again
 * whenever the file changes, so the server and Claude's tools always agree on it.
 */
export function apiKey() {
  let st = null
  try {
    st = fs.statSync(KEY_FILE())
  } catch {
    // not made yet
  }
  if (keyCache && st && st.mtimeMs === keyCache.mtimeMs) return keyCache.key
  fs.mkdirSync(DATA_DIR, { recursive: true })
  if (!st) placeNewKey(false)
  for (let i = 0; ; i++) {
    let got = null
    try {
      got = readKeyFile()
    } catch {
      // gone between the two looks: made again below
    }
    if (got) return (keyCache = got).key
    if (i === 2) {
      // damaged (or emptied): a new one, for everyone; windows sign in again by themselves
      placeNewKey(true)
      return (keyCache = readKeyFile()).key
    }
    if (i === 0 && !fs.existsSync(KEY_FILE())) placeNewKey(false)
  }
}

/** The key as it is in the file, or '' (for callers that must never fail: Claude's hooks). */
export function readApiKey() {
  try {
    const k = fs.readFileSync(KEY_FILE(), 'utf8').trim()
    return isKey(k) ? k : ''
  } catch {
    return ''
  }
}

/** The cookie's name: one per port, since a browser sends 127.0.0.1's cookies to every port (a test copy, the dev server). */
export const cookieName = port => `cockpit-key-${port}`

/** The Set-Cookie value that lets a window in (about a year; renewed whenever a window signs in again). */
export const keyCookie = port => `${cookieName(port)}=${apiKey()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`

const sameText = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))

function cookieOf(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return undefined
}

/** Whether the request carries the key (the header, or a window's cookie). */
export function carriesKey(req, port) {
  const k = apiKey()
  return sameText(req.headers[KEY_HEADER], k) || sameText(cookieOf(req, cookieName(port)), k)
}

// ---- whose program is on the other end ---------------------------------------------------------------------

const run = (cmd, args) =>
  new Promise(resolve =>
    execFile(cmd, args, { windowsHide: true, timeout: 8000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => resolve(err ? null : String(out))),
  )

/** Windows: the process id at the far end of 127.0.0.1:from → 127.0.0.1:to, from `netstat -ano` (any language). */
export function pidFromNetstat(text, from, to) {
  const re = new RegExp(`^\\s*TCP\\s+127\\.0\\.0\\.1:${from}\\s+127\\.0\\.0\\.1:${to}\\s+.*?(\\d+)\\s*$`)
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = re.exec(line)
    if (m) return Number(m[1])
  }
  return null
}

/** Windows: the account in `tasklist /v /fo csv /nh` (its seventh column); null for N/A (another account's process). */
export function userFromTasklist(text) {
  const line = String(text || '').split(/\r?\n/).find(l => l.startsWith('"'))
  if (!line) return null
  const cols = line.slice(1, -1).split('","')
  const user = cols[6]
  return user && user !== 'N/A' ? user : null
}

/** Linux: the uid owning 127.0.0.1:from → 127.0.0.1:to in /proc/net/tcp. */
export function uidFromProcNet(text, from, to) {
  const hex = n => n.toString(16).toUpperCase().padStart(4, '0')
  const local = `0100007F:${hex(from)}`
  const remote = `0100007F:${hex(to)}`
  for (const line of String(text || '').split('\n')) {
    const f = line.trim().split(/\s+/)
    if (f[1] === local && f[2] === remote) return Number(f[7])
  }
  return null
}

/** macOS: (pid, uid) pairs from `lsof -F pu`. lsof only sees your own processes, so another account's is simply missing. */
export function processesFromLsof(text) {
  const out = []
  for (const line of String(text || '').split('\n')) {
    if (line.startsWith('p')) out.push({ pid: Number(line.slice(1)), uid: null })
    else if (line.startsWith('u') && out.length) out[out.length - 1].uid = Number(line.slice(1))
  }
  return out
}

let myWindowsUser = null

async function peerIsMine(from, to) {
  if (process.platform === 'win32') {
    const pid = pidFromNetstat(await run('netstat.exe', ['-ano', '-p', 'TCP']), from, to)
    if (!pid) return false
    if (pid === process.pid) return true
    myWindowsUser ||= run('tasklist.exe', ['/v', '/fi', `PID eq ${process.pid}`, '/fo', 'csv', '/nh']).then(userFromTasklist)
    const [mine, theirs] = await Promise.all([myWindowsUser, run('tasklist.exe', ['/v', '/fi', `PID eq ${pid}`, '/fo', 'csv', '/nh']).then(userFromTasklist)])
    if (!mine) myWindowsUser = null
    return Boolean(mine && theirs && mine.toLowerCase() === theirs.toLowerCase())
  }
  if (process.platform === 'linux') {
    let text = ''
    try {
      text = fs.readFileSync('/proc/net/tcp', 'utf8')
    } catch {
      return false
    }
    const uid = uidFromProcNet(text, from, to)
    return uid !== null && uid === process.getuid()
  }
  if (process.platform === 'darwin') {
    const procs = processesFromLsof(await run('/usr/sbin/lsof', ['-nP', '-a', `-iTCP@127.0.0.1:${from}`, '-sTCP:ESTABLISHED', '-F', 'pu']))
    // the server's own end is in the list too; the other end must be there, and be ours
    return procs.some(p => p.pid !== process.pid && p.uid === process.getuid())
  }
  return false
}

const checked = new WeakMap()

/** Whether the program on the other end of this connection runs as you (asked once per connection). */
export function sameAccount(socket, port, { lookup = peerIsMine } = {}) {
  if (!socket || !socket.remotePort) return Promise.resolve(false)
  let p = checked.get(socket)
  if (!p) {
    p = lookup(socket.remotePort, port).catch(() => false)
    checked.set(socket, p)
  }
  return p
}

/**
 * Lets the request in when it carries the key, or comes from a program of yours (then the answer gives the window
 * its cookie). False: refuse it.
 */
export async function admit(req, res, port, opts) {
  if (carriesKey(req, port)) return true
  // through the page's dev server (npm run dev): the far end is that server, a program of yours, whoever sent it, so
  // only the key counts (open the API's own port once and the browser has its cookie)
  if (req.headers[PROXY_HEADER]) return false
  if (!(await sameAccount(req.socket, port, opts))) return false
  res.setHeader('Set-Cookie', keyCookie(port))
  return true
}

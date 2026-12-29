// Chats with coding agents from Cockpit's floating chat: Claude and Codex, run as the person's own CLIs (the ones
// they installed and signed in to, on their own plan), as T3 Code and the like do. Nothing here handles a key or a
// sign-in: the official SDKs start the installed CLI and read what it streams.
//   - Claude: @anthropic-ai/claude-agent-sdk, pointed at the installed `claude` (pathToClaudeCodeExecutable)
//   - Codex: @openai/codex-sdk, pointed at the installed codex's own binary (behind npm's .cmd shim on Windows)
// A chat works in one folder; it reads there by default and changes files only when Can edit is ticked. Cockpit's
// board tools are allowed, so the agent can see and move what the person shares on the board. Each turn's progress
// (what it says, the tools it uses) is kept in ~/.cockpit/chats and sent to the page as it comes.
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DATA_DIR, HOME, PORT, UserError, loadConfig, writeFileAtomic } from './config.js'
import { appPath } from './app-root.js'
import * as telemetry from './telemetry.js'

/**
 * Cockpit's board tools for a chat's agent: this Cockpit's own (its server, its port, its home), whatever the agent's
 * own settings name, so a dev copy's chat moves the dev copy's cards, and a chat works without Connect.
 */
// (with the chat's id, so the board knows which chat a call comes from: one the person lets go ahead, say)
export const boardTools = (chat = '') => ({ command: process.execPath, args: [appPath('server', 'mcp.js')], env: { COCKPIT_PORT: String(PORT), COCKPIT_HOME: HOME, COCKPIT_DATA: DATA_DIR, ...(chat ? { COCKPIT_CHAT: chat } : {}) } })

export const AGENTS = [
  { id: 'claude', name: 'Claude' },
  { id: 'codex', name: 'Codex' },
]
const MAX_ITEMS = 400
const KEEP_CHATS = 60

const dir = () => path.join(DATA_DIR, 'chats')
const fileOf = id => path.join(dir(), `${id}.json`)
const validId = id => /^[a-z0-9]{8,32}$/.test(String(id || ''))

// ---- finding the CLIs ------------------------------------------------------------------------------------------

/** Where a command is on PATH (where.exe on Windows lists .exe before .cmd). Asked without waiting: a lookup takes a
 * second or more on Windows, and the server answers everything else meanwhile. */
function onPath(cmd) {
  const [file, args] = process.platform === 'win32' ? ['where.exe', [cmd]] : ['sh', ['-c', `command -v ${cmd}`]]
  return new Promise(resolve =>
    execFile(file, args, { encoding: 'utf8', windowsHide: true, timeout: 5000 }, (err, out) =>
      resolve(
        // (a look that didn't answer in time, or couldn't start, says nothing: null, and the last answer stands; on a
        // busy PC where.exe took longer than the wait and the orb went grey as if Claude weren't installed)
        err && (err.killed || !!err.signal || typeof err.code === 'string')
          ? null
          : err
          ? // (exit 1 is "not found"; any other failure says nothing, and a path found before stands)
            err.code === 1
            ? []
            : null
          : String(out || '')
              .split(/\r?\n/)
              .map(s => s.trim())
              .filter(Boolean),
      ),
    ),
  )
}

const CODEX_TRIPLES = {
  'win32-x64': ['x86_64-pc-windows-msvc', '@openai/codex-win32-x64'],
  'win32-arm64': ['aarch64-pc-windows-msvc', '@openai/codex-win32-arm64'],
  'darwin-x64': ['x86_64-apple-darwin', '@openai/codex-darwin-x64'],
  'darwin-arm64': ['aarch64-apple-darwin', '@openai/codex-darwin-arm64'],
  'linux-x64': ['x86_64-unknown-linux-musl', '@openai/codex-linux-x64'],
  'linux-arm64': ['aarch64-unknown-linux-musl', '@openai/codex-linux-arm64'],
}

/**
 * Codex's own binary from where `codex` is found. A native install (Homebrew, the standalone binary) is that binary;
 * npm's is a launcher (codex.cmd on Windows, a link to bin/codex.js elsewhere) that runs Node, which then starts the
 * binary from the platform package: found here the way that launcher finds it, since the SDK starts a binary itself.
 */
export function codexBinary(found, { platform = process.platform, arch = process.arch } = {}) {
  const [triple, pkg] = CODEX_TRIPLES[`${platform}-${arch}`] || []
  const exe = platform === 'win32' ? 'codex.exe' : 'codex'
  for (const p of found) {
    let real = p
    try {
      real = fs.realpathSync(p)
    } catch {
      continue
    }
    if (/\.exe$/i.test(real) || (platform !== 'win32' && !/\.js$/.test(real) && !isScript(real))) return real
    // npm: the package is next to the launcher (Windows: <prefix>\node_modules; elsewhere the link points into it)
    const roots = /bin[\\/]codex\.js$/.test(real) ? [path.resolve(real, '..', '..')] : [path.join(path.dirname(real), 'node_modules', '@openai', 'codex'), path.join(path.dirname(real), '..', 'lib', 'node_modules', '@openai', 'codex')]
    for (const root of roots) {
      if (!triple || !fs.existsSync(path.join(root, 'package.json'))) continue
      let vendor = path.join(root, 'vendor')
      try {
        vendor = path.join(path.dirname(createRequire(path.join(root, 'package.json')).resolve(`${pkg}/package.json`)), 'vendor')
      } catch {
        // an older layout: the binaries in the package itself
      }
      for (const c of [path.join(vendor, triple, 'bin', exe), path.join(vendor, triple, 'codex', exe)]) if (fs.existsSync(c)) return c
    }
  }
  return ''
}

/** A text file starting with #! (a shell launcher, not a binary). */
function isScript(file) {
  try {
    const fd = fs.openSync(file, 'r')
    const b = Buffer.alloc(2)
    fs.readSync(fd, b, 0, 2, 0)
    fs.closeSync(fd)
    return b.toString() === '#!'
  } catch {
    return false
  }
}

/**
 * The installed `claude`: its native binary (the standalone install), or for an npm install its cli.js, which the SDK
 * runs with Node. A .cmd launcher can't be started without a shell, so it's looked through.
 */
export function claudeExecutable(found) {
  for (const p of found) {
    let real = p
    try {
      real = fs.realpathSync(p)
    } catch {
      continue
    }
    if (/\.(cmd|bat|ps1)$/i.test(real) || isScript(real)) {
      for (const js of [path.join(path.dirname(real), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'), path.join(path.dirname(real), '..', 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js')]) if (fs.existsSync(js)) return js
      continue
    }
    return real
  }
  return ''
}

/** The environment a CLI runs in: Cockpit's, without what a Claude session that started Cockpit may have left in it. */
export function cleanEnv(env = process.env) {
  const nested = !!env.CLAUDECODE
  const out = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue
    if (/^CLAUDE/i.test(k)) continue
    if (nested && /^ANTHROPIC_BASE_URL$/i.test(k)) continue
    out[k] = v
  }
  return out
}

let agentsCache = { at: 0, list: null }
// signed in at some point since Cockpit started: a check that can't tell then keeps that, rather than saying signed out
const lastIn = {}
let looking = null // the look running now: everyone asking meanwhile shares it
/**
 * The agents on this computer: found, signed in (checked with each CLI's own status command), with the board tools.
 * Kept a minute; asked after that, the last answer comes at once and a fresh look runs behind it (unless fresh). An
 * answer that says an installed agent isn't signed in is looked at again when asked (10 s apart at most): the user
 * may have just signed in, and the orb stays grey until it knows.
 */
export async function agentStatus({ fresh = false } = {}) {
  if (process.env.COCKPIT_FAKE_AGENTS) return AGENTS.map(a => ({ ...a, found: true, signedIn: true, boardTools: true, problem: '' }))
  const out = agentsCache.list?.some(a => a.found && !a.signedIn) && Date.now() - agentsCache.at >= 10_000
  if (!fresh && !out && agentsCache.list) {
    if (Date.now() - agentsCache.at >= 60_000 && !looking) void lookForAgents().catch(() => {})
    return agentsCache.list
  }
  return lookForAgents()
}
function lookForAgents() {
  looking ??= findAgents().finally(() => (looking = null))
  return looking
}
// what a status command prints when the person really isn't signed in
const SIGNED_OUT = /not (logged|signed) in|log ?in required|please (log|sign) ?in|no (credentials|api key)/i
/**
 * Whether `claude auth status` says it's signed in. Only a clear no greys the orb: the JSON's loggedIn: false, or words
 * that say so. A check that failed any other way (the CLI updating itself, a network blip refreshing the token, a busy
 * PC) keeps what was known (`known`): the orb went grey every so often with the user signed in all along.
 */
export function claudeSignedIn(r, known) {
  try {
    const j = JSON.parse(r.out)
    if (typeof j?.loggedIn === 'boolean') return j.loggedIn
  } catch {}
  if (r.unsure) return known
  const text = `${r.out}\n${r.err || ''}`
  if (SIGNED_OUT.test(text)) return false
  if (r.ok && /logged in|signed in|login method/i.test(text)) return true
  return known
}
async function findAgents() {
  const env = cleanEnv()
  // (a check that didn't answer in time, or couldn't start, says nothing about the sign-in: on a PC short of memory
  // starting the CLI took longer than the wait, and the orb went grey though the user was signed in)
  const status = (file, args) =>
    new Promise(resolve =>
      execFile(file, args, { env, windowsHide: true, timeout: 20_000, shell: /\.(cmd|bat)$/i.test(file) }, (err, out, errOut) =>
        resolve({ ok: !err, out: String(out || ''), err: String(errOut || ''), unsure: !!err && (err.killed || !!err.signal || typeof err.code === 'string') }),
      ),
    )
  const before = id => agentsCache.list?.find(a => a.id === id)?.signedIn
  // (both at once: each takes a second or two)
  const lookClaude = async () => {
    const found = (await onPath('claude')) ?? agentsCache.found?.claude ?? []
    let signedIn = false
    if (found[0]) {
      const r = await status(found[0], ['auth', 'status'])
      signedIn = claudeSignedIn(r, before('claude') ?? !!lastIn.claude)
      if (signedIn) lastIn.claude = true
    }
    return { found, signedIn }
  }
  const lookCodex = async () => {
    const found = (await onPath('codex')) ?? agentsCache.found?.codex ?? []
    const exe = codexBinary(found)
    if (!exe) return { found, signedIn: false }
    const r = await status(exe, ['login', 'status'])
    const signedIn = r.ok || (!r.unsure && SIGNED_OUT.test(r.out + r.err) ? false : (before('codex') ?? !!lastIn.codex))
    if (signedIn) lastIn.codex = true
    return { found, signedIn }
  }
  const [c1, c2] = await Promise.all([lookClaude(), lookCodex()])
  const claudeFound = c1.found
  const claude = claudeExecutable(claudeFound)
  const claudeIn = c1.signedIn
  const codexFound = c2.found
  const codex = codexBinary(codexFound)
  const codexIn = c2.signedIn
  const one = async (id, exe, found, signedIn, login) => ({
    id,
    name: AGENTS.find(a => a.id === id).name,
    found: !!exe,
    signedIn,
    boardTools: true, // (a chat brings this Cockpit's board tools itself: boardTools())
    problem: !found.length ? `${id} isn't installed on this computer` : !exe ? `Cockpit can't start ${id} from ${found[0]}` : !signedIn ? `Not signed in: run ${login} in a terminal` : '',
  })
  const list = [await one('claude', claude, claudeFound, claudeIn, 'claude auth login'), await one('codex', codex, codexFound, codexIn, 'codex login')]
  agentsCache = { at: Date.now(), list, paths: { claude, codex }, found: { claude: claudeFound, codex: codexFound } }
  return list
}
/** What a turn showed about an agent's sign-in: one that answered is signed in; one refused for it is not. */
function sawSignIn(id, signedIn) {
  const a = agentsCache.list?.find(x => x.id === id)
  if (!a || a.signedIn === signedIn || !a.found) return
  a.signedIn = signedIn
  a.problem = signedIn ? '' : `Not signed in: run ${id === 'codex' ? 'codex login' : 'claude auth login'} in a terminal`
  agentsCache.at = Date.now()
}
const pathOf = async id => {
  if (!agentsCache.paths) await agentStatus()
  return agentsCache.paths?.[id] || ''
}

// ---- chats -----------------------------------------------------------------------------------------------------

const live = new Map() // chat id -> AbortController of its turn running now
const winding = new Map() // chat id -> { ac, run } of its last turn, until its process has closed (it can outlast the turn)
let notify = () => {}
/** Called with a chat whenever it changes (the server sends it to the page). */
export const onChatChange = fn => (notify = fn)

function save(chat) {
  writeFileAtomic(fileOf(chat.id), JSON.stringify(chat) + '\n')
}
/** While a turn runs or ends: a file that can't be written now (the disk full, held by another program) stops neither
 * the turn nor Cockpit, and the window is still told. */
function saveIfPossible(chat) {
  try {
    save(chat)
  } catch {}
}
/** A chat as it is on disk. One left working by a Cockpit that stopped isn't: it says so, however it is asked for. */
function load(file) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (c.state === 'working' && !live.has(c.id)) {
    c.state = 'stopped'
    c.items.push({ kind: 'note', text: 'Cockpit stopped while this was running', at: Date.now() })
    saveIfPossible(c)
  }
  return c
}

export function readChat(id) {
  if (!validId(id)) throw new UserError('No such chat', 404)
  try {
    return load(fileOf(id))
  } catch {
    throw new UserError('That chat is gone', 404)
  }
}

/** The chats, newest first, without their messages. */
export function listChats(limit = 30) {
  let names = []
  try {
    names = fs.readdirSync(dir()).filter(n => n.endsWith('.json'))
  } catch {
    return []
  }
  const all = []
  for (const n of names) {
    try {
      all.push(load(path.join(dir(), n)))
    } catch {
      // half-written
    }
  }
  all.sort((a, b) => b.updatedAt - a.updatedAt)
  // only so many are kept
  for (const old of all.slice(KEEP_CHATS)) fs.rmSync(fileOf(old.id), { force: true })
  return all.slice(0, limit).map(({ items, ...c }) => ({ ...c, last: lastWords(items) }))
}

const lastWords = items => [...items].reverse().find(i => i.kind === 'text' || i.kind === 'you')?.text.slice(0, 140) || ''

/** Where a chat works when no folder was picked: one Cockpit folder in the home folder, so all its chats are together. */
export const chatFolder = () => path.join(HOME, 'Cockpit')

/**
 * Starts a chat in a folder, with its first message to an agent. A chat isn't tied to one agent: each message goes to
 * the agent picked for it, Claude or Codex, and each keeps a session of its own in the chat.
 */
export async function startChat({ agent, model = '', cwd, text, edit = false, space = '', spaceId = '', about = [] }) {
  // (what Settings > Agents says, where the message doesn't: the agent, its model, the folder)
  const set = loadConfig().chat
  agent ||= set.agent
  model ||= set.models[agent] || ''
  cwd ||= set.cwd
  if (!AGENTS.some(a => a.id === agent)) throw new UserError('Pick Claude or Codex')
  const folder = path.resolve(String(cwd || chatFolder()))
  if (!cwd) fs.mkdirSync(folder, { recursive: true })
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new UserError(`${folder} isn't a folder`)
  if (!String(text || '').trim()) throw new UserError('Type what you want first')
  const now = Date.now()
  const chat = {
    id: crypto.randomBytes(6).toString('hex'),
    agent,
    models: {},
    cwd: folder,
    edit: !!edit,
    // the board space it was started in: the orb shows a space's own chats there (the chat still works anywhere)
    space: /^[a-z0-9-]{1,40}$/.test(String(spaceId)) ? String(spaceId) : '',
    title: String(text).trim().split('\n')[0].slice(0, 80),
    sessions: {},
    state: 'ready',
    createdAt: now,
    updatedAt: now,
    items: [],
    turns: [],
  }
  fs.mkdirSync(dir(), { recursive: true })
  return send(chat, text, { agent, model, edit, space, about })
}

/** A follow-up in a chat, to the same agent or another one (who then gets the conversation so far). */
export async function sendToChat(id, { text, edit, space = '', agent, model, about = [] }) {
  const chat = readChat(id)
  if (live.has(id)) throw new UserError('It is still working. Wait, or Stop it first')
  if (!String(text || '').trim()) throw new UserError('Type something first')
  const who = agent ?? chat.agent
  if (!AGENTS.some(a => a.id === who)) throw new UserError('Pick Claude or Codex')
  return send(chat, text, { agent: who, model: model || chat.models?.[who] || loadConfig().chat.models[who] || '', edit: edit ?? chat.edit, space, about })
}

/** Whether a turn is running in that chat now. */
export const isWorking = id => live.has(id)

/** Stops the turn running now (what was said so far stays). */
export function stopChat(id) {
  const ac = live.get(id)
  if (ac) ac.abort()
  // a turn already over whose process is still closing (Codex): stopped too
  else winding.get(id)?.ac.abort()
  return { stopped: !!ac }
}

const NAMES = Object.fromEntries(AGENTS.map(a => [a.id, a.name]))

/**
 * What an agent coming into a chat is told of it: the conversation since it last spoke (all of it, the first time),
 * as "You: … / Codex: …" lines, the latest kept when it's long.
 */
export function handoff(items, agent, limit = 12_000) {
  let from = 0
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].agent === agent && (items[i].kind === 'text' || items[i].kind === 'you')) {
      from = i + 1
      break
    }
  }
  const lines = items
    .slice(from)
    .filter(i => (i.kind === 'you' || i.kind === 'text') && i.text?.trim())
    .map(i => `${i.kind === 'you' ? 'User' : NAMES[i.agent] || 'Agent'}: ${i.text.trim()}`)
  if (!lines.length) return ''
  let text = lines.join('\n\n')
  if (text.length > limit) text = '…' + text.slice(-limit)
  return `Earlier in this chat (you're joining it; carry on from here):\n\n${text}`
}

// timings of each turn, for seeing where the time goes: one line a turn in ~/.cockpit/chats/timings.jsonl
function logTiming(entry) {
  try {
    fs.appendFileSync(path.join(dir(), 'timings.jsonl'), JSON.stringify(entry) + '\n')
  } catch {
    // not worth failing a chat over
  }
}

/** The cards a message is about (selected on the board when it was written), as the agent is told it. */
export const aboutCards = about => {
  const titles = (Array.isArray(about) ? about : []).map(t => String(t).slice(0, 120)).filter(Boolean).slice(0, 20)
  return titles.length ? `(This is about the card${titles.length > 1 ? 's' : ''} the user selected on the board: ${titles.map(t => `"${t}"`).join(', ')}.)\n\n` : ''
}

function send(chat, text, { agent, model, edit, space, about = [] }) {
  chat.sessions ||= chat.session ? { [chat.agent]: chat.session } : {}
  chat.models ||= {}
  chat.turns ||= []
  // (messages from before chats named their agent were the chat's agent's)
  for (const i of chat.items) if (!i.agent && (i.kind === 'text' || i.kind === 'you')) i.agent = chat.agent
  const before = chat.items.filter(i => i.kind !== 'note' && i.kind !== 'error')
  const brief = chat.agent !== agent || !chat.sessions[agent] ? handoff(before, agent) : ''
  chat.agent = agent
  chat.models[agent] = String(model || '')
  chat.edit = !!edit
  chat.state = 'working'
  // when the agent's first sign of life came (its session started or picked up): before it, it's still starting
  chat.awake = 0
  chat.error = ''
  chat.updatedAt = Date.now()
  const on = aboutCards(about)
  chat.items.push({ kind: 'you', text: String(text).trim(), agent, at: Date.now(), ...(on ? { about: about.slice(0, 20).map(String) } : {}) })
  save(chat)
  // (working from here on: whoever is told of it and reads it sees a turn that is running)
  const ac = new AbortController()
  live.set(chat.id, ac)
  notify(chat)
  const t0 = Date.now()
  const at = { first: 0, text: 0, done: 0 }
  const mark = k => (at[k] ||= Date.now() - t0)
  // what the agent says comes in as it's said; saved and sent a moment apart, not on every word
  let timer = null
  let savedAt = 0
  let finished = false
  const changed = () => {
    if (finished) return
    mark('first')
    chat.updatedAt = Date.now()
    if (chat.items.length > MAX_ITEMS) chat.items = chat.items.slice(-MAX_ITEMS)
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      if (finished) return
      // (the window hears it as it comes; the file is written at most each second, and when the turn ends: writing a
      // long chat ten times a second kept the server busy)
      if (Date.now() - savedAt >= 1000) {
        savedAt = Date.now()
        saveIfPossible(chat)
      }
      notify(chat)
    }, 100)
  }
  const emit = item => {
    if (finished) return null
    if (item.kind === 'text') mark('text')
    const it = { ...item, agent, at: Date.now() }
    chat.items.push(it)
    changed()
    return it
  }
  const setSession = s => {
    if (!chat.awake) {
      chat.awake = Date.now()
      changed()
    }
    if (s && s !== chat.sessions[agent]) {
      chat.sessions[agent] = s
      changed()
    }
  }
  // the turn ends when the agent says it has (its last message), not when its process has closed (Codex takes many
  // seconds over that): from then on the chat is ready, and the process finishes on its own, unwatched
  const finish = (state, err) => {
    if (finished) return
    clearTimeout(timer)
    mark('done')
    if (state === 'failed') {
      chat.error = String(err?.message || err).slice(0, 600)
      chat.items.push({ kind: 'error', text: chat.error, agent, at: Date.now() })
      // how often a chat fails, and how often because the agent isn't signed in (never the text)
      try {
        telemetry.count(/\b401\b|oauth|authenticat|not logged in|log ?in|sign ?in/i.test(chat.error) ? 'err.chat.signin' : 'err.chat')
      } catch {}
    }
    // (an answer proves the agent is signed in, and the orb's colour follows. An error that sounds like a sign-in isn't
    // proof it signed out: a connector asking for its own sign-in says "OAuth" or "401" too, and the orb went grey with
    // the user signed in. The agent's own status check is asked again instead, and it says.)
    if (state === 'ready') sawSignIn(agent, true)
    else if (state === 'failed' && /\b401\b|oauth|authenticat|not (logged|signed) in|\/login|invalid api key|token (is )?(invalid|expired|revoked)/i.test(chat.error)) void lookForAgents().catch(() => {})
    if (state === 'stopped') chat.items.push({ kind: 'note', text: 'Stopped', agent, at: Date.now() })
    // streamed text that came to nothing isn't kept
    chat.items = chat.items.filter(i => i.kind !== 'text' || i.text.trim())
    chat.state = state
    chat.turns.push({ agent, model: chat.models[agent], at: t0, first: at.first, text: at.text, done: at.done })
    if (chat.turns.length > 100) chat.turns = chat.turns.slice(-100)
    chat.updatedAt = Date.now()
    finished = true
    live.delete(chat.id)
    saveIfPossible(chat)
    notify(chat)
  }
  const first = !chat.sessions[agent]
  // the last turn's process may still be closing after its turn ended (Codex takes seconds): this one waits for it (up
  // to 15 s), so two never run on one conversation at once
  const lastRun = winding.get(chat.id)?.run
  const run = Promise.resolve()
    .then(() => lastRun && Promise.race([lastRun, new Promise(r => setTimeout(r, 15_000))]))
    .then(() => (ac.signal.aborted ? undefined : drivers[agent]({
        chat,
        text: (brief ? `${brief}\n\n---\n\n` : '') + on + String(text).trim(),
        first,
        session: chat.sessions[agent] || '',
        model: chat.models[agent],
        edit: chat.edit,
        space,
        signal: ac.signal,
        emit,
        changed,
        setSession,
        done: () => finish('ready'),
      })),
    )
  const closing = { ac, run: run.catch(() => {}) }
  winding.set(chat.id, closing)
  run
    .finally(() => winding.get(chat.id) === closing && winding.delete(chat.id))
    .then(
      () => finish(ac.signal.aborted ? 'stopped' : 'ready'),
      e => finish(ac.signal.aborted ? 'stopped' : 'failed', e),
    )
    .finally(() => logTiming({ chat: chat.id, agent, model: chat.models[agent] || 'default', at: new Date(t0).toISOString(), ...at, exit: Date.now() - t0, state: chat.state }))
  return chat
}

/** What the agent is told about where it's talking from (Claude: added to its own instructions; Codex: in the first message). */
export function chatNote({ space, edit }) {
  return [
    "You're talking with the user through the chat in Cockpit, their board app, beside the board.",
    space ? `They're looking at the board's "${space}" space.` : '',
    "To see or change the board, use Cockpit's board tools (board_snapshot, board_query, board_act): you see the cards they share. Moving, making and arranging cards there is the point of most requests from this chat.",
    "Ask the user anything, and get their go for a change, here in the chat, not with the board's questions (ask, propose): the chat is right beside them. When they've asked for a change, just make it.",
    'A page you make for them to fill in (addPage) gets a Send button from Cockpit: when they press it, what they put in comes to this chat as their next message, so you need nothing else to hear back.',
    "A comment they leave on a card that names you (@Claude) comes to this chat too, even after your turn has ended: do what it asks, and answer with that card's comment() as well as here.",
    "Asked to take them through a document, file or note on the board (walk me through it, the main points, highlight it), mark it on that card with markText(passages, true), which opens it full screen and goes through it with them; don't make a new page or diagram for it.",
    "Asked to take them through the board, a space or several cards (show me around, explain this board, teach me this), make a tour with the board's tour(title, stops): it plays at once, stop by stop, with your words shown and spoken.",
    "Asked to explain something to listen to (talk me through what we did, explain it so I can listen), make it with the board's explainAloud(title, parts): a story told in parts, written for the ear, that they play from its card or save as an audio file.",
    "Words about a card for whoever looks at it (what it is, where its numbers come from, how to read it) go in its caption, the card's setCaption(text), whose first line shows on a tab above the card: not a sticky note beside it.",
    'Several changes go as steps of one board_act call, never one call each: removing cards waits for the user to press Allow in Cockpit, and one call gets one Allow all for everything in it.',
    edit ? '' : "You may read files in the folder but not change them: the user hasn't ticked Can edit.",
    "Your reply shows for a few seconds beside a small orb, so it is one or two short sentences, never more, and no lists or headings. Anything longer (a plan, a summary, a list, a comparison) goes on the board as a note, table or page with Cockpit's board tools, where the user reads it; then say in one sentence that it's there.",
    'This chat has its own style, over any style rules in your instructions files: plain sentences, no bold, no closing line in bold, no "nothing is pending".',
    'A diagram, plan, roadmap, flow, architecture, org chart or timeline is drawn on the board with Board\'s drawLayout (you give the structure: a flow, cycle, tree, columns or lanes; Cockpit lays it out), or drawDiagram for a shape none of those fit, never as text in the chat and not as a page: a page is only for something that has to work (a calculator, a form). A table or note goes beside it only for details.',
    "When you've made or moved cards, finish with the card action focus() on the main one, which brings it into view, so the user sees your work; not the board's focusOn, which puts every other card out of sight. After drawLayout or drawDiagram, don't: it already brings the whole diagram into view.",
    'A table cell holds a few words, never a sentence: a cell shows one line, so a long one is cut off. Longer text goes in a note or page beside the table.',
    "Answer only what was asked: don't bring up leftovers or offer more work.",
    'A question about the board is answered from the board tools, not by searching files or code.',
    "If an Allow is waiting, say in one sentence that it is waiting for the user's click; don't guess why.",
  ]
    .filter(Boolean)
    .join(' ')
}

// ---- the drivers: one turn of each agent ------------------------------------------------------------------------

const short = (v, n = 140) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? '')
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}
/** A tool call as one line: the tool's name without its server prefix, and the gist of what it was given. */
export function toolLine(name, input = {}) {
  const n = String(name || '').replace(/^mcp__.+?__/, '')
  const gist = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.query ?? input.q ?? input.url ?? (Array.isArray(input.steps) ? input.steps.map(s => `${s.action}${s.ref ? ` ${s.ref}` : ''}`).join(', ') : '')
  return gist ? `${n}: ${short(gist, 110)}` : n
}

const READ_TOOLS = ['Read', 'Glob', 'Grep', 'LS', 'WebSearch', 'WebFetch', 'TodoWrite', 'Task']
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash']

/** The models the chat offers: Claude's by their names (the CLI takes them); Codex's from the list it keeps. */
export function chatModels() {
  const claude = [
    { id: '', name: 'Default' },
    { id: 'opus', name: 'Opus' },
    { id: 'sonnet', name: 'Sonnet' },
    { id: 'haiku', name: 'Haiku' },
  ]
  let codex = [{ id: '', name: 'Default' }]
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'models_cache.json'), 'utf8'))
    codex = codex.concat((cache.models || []).filter(m => m.visibility === 'list' && m.slug).map(m => ({ id: m.slug, name: m.display_name || m.slug })))
  } catch {
    // no list yet: Codex's default
  }
  return { claude, codex }
}

/**
 * Claude, kept running per chat: the first message starts it (its tools, its MCP server, its session), and the ones
 * after go to it as they're typed instead of starting it all again, which took 6 to 9 seconds a message. It closes
 * after a while unused, when what it was started with changes (Can edit, all tools, the folder), and when Cockpit stops.
 */
const claudes = new Map() // chat id -> its running Claude
const CLAUDE_IDLE = 10 * 60_000
const CLAUDES_AT_MOST = 3
const STOP_WAIT = Number(process.env.COCKPIT_STOP_WAIT) || 5000 // (the tests make it short)
process.once('exit', () => {
  for (const c of claudes.values()) c.close()
})

/** Messages for a running Claude, given as they come (its input stays open between them). */
function inbox() {
  const queue = []
  let wake = null
  let ended = false
  async function* messages() {
    while (!ended) {
      if (queue.length) yield queue.shift()
      else await new Promise(resolve => (wake = resolve))
    }
  }
  const nudge = () => {
    const w = wake
    wake = null
    w?.()
  }
  return {
    messages: messages(),
    push: text => {
      queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' })
      nudge()
    },
    end: () => {
      ended = true
      nudge()
    },
  }
}

async function startClaude(chat, { session, model, edit, space, key }) {
  // The slot is taken before anything is awaited: chats starting at the same moment each see the others' (busy while
  // starting, so never the one sent away), instead of all finding room and ending with more than the most.
  if (claudes.size >= CLAUDES_AT_MOST) [...claudes.values()].filter(x => !x.busy).sort((a, b) => a.usedAt - b.usedAt)[0]?.close()
  const c = { key, model, space, usedAt: Date.now(), closed: false, errText: '', idle: null, busy: true }
  c.close = () => {
    c.closed = true
    if (claudes.get(chat.id) === c) claudes.delete(chat.id)
  }
  claudes.set(chat.id, c)
  try {
    return await launchClaude(c, chat, { session, model, edit, space })
  } catch (e) {
    c.close()
    throw e
  }
}

let standIn = null
/** For tests: the SDK's query, stood in for (no Claude is started). */
export const setClaudeQuery = query => (standIn = query)

async function launchClaude(c, chat, { session, model, edit, space }) {
  const exe = standIn ? 'claude' : await pathOf('claude')
  if (!exe) throw new Error((await agentStatus()).find(a => a.id === 'claude').problem || "Claude isn't installed")
  const query = standIn ?? (await import('@anthropic-ai/claude-agent-sdk')).query
  const abortController = new AbortController()
  const input = inbox()
  const q = query({
    prompt: input.messages,
    options: {
      cwd: chat.cwd,
      abortController,
      pathToClaudeCodeExecutable: exe,
      ...(exe.endsWith('.js') ? { executable: 'node' } : {}),
      ...(session ? { resume: session } : {}),
      ...(model ? { model } : {}),
      permissionMode: edit ? 'acceptEdits' : 'default',
      // the board tools always (Cockpit asks the person itself before anything is removed); files only with Can edit
      allowedTools: ['mcp__cockpit', ...READ_TOOLS, ...(edit ? EDIT_TOOLS : [])],
      disallowedTools: edit ? [] : EDIT_TOOLS,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: chatNote({ space, edit }) },
      mcpServers: { cockpit: { type: 'stdio', ...boardTools(chat.id) } },
      // only Cockpit's board tools unless Settings says all of the person's own: Claude starts every turn by starting
      // each MCP server it has, which with many takes half a minute
      ...(loadConfig().chat.allTools ? {} : { strictMcpConfig: true }),
      // its words as they're written, not a whole message at a time
      includePartialMessages: true,
      // its tools loaded at the start, not looked up first (with only the board's few, the lookup is a wasted round trip)
      env: { ...cleanEnv(), ENABLE_TOOL_SEARCH: 'false' },
      stderr: d => (c.errText = (c.errText + d).slice(-2000)),
    },
  })
  c.q = q
  c.next = q[Symbol.asyncIterator]()
  c.push = input.push
  c.close = () => {
    if (c.closed) return
    c.closed = true
    clearTimeout(c.idle)
    input.end()
    abortController.abort()
    if (claudes.get(chat.id) === c) claudes.delete(chat.id)
  }
  c.rest = () => {
    clearTimeout(c.idle)
    c.idle = setTimeout(c.close, CLAUDE_IDLE)
    c.idle.unref?.()
  }
  // (closed while it was starting, by Cockpit stopping: shut it properly now it exists)
  if (c.closed) {
    c.closed = false
    c.close()
  }
  c.busy = false
  return c
}

/** A kept Claude whose process ended while it rested: it never had the message, so a new one can be given it. */
class KeptClaudeGone extends Error {}

async function claudeTurn(turn) {
  const { chat, model, edit, signal } = turn
  const key = JSON.stringify({ edit: !!edit, allTools: loadConfig().chat.allTools, cwd: chat.cwd })
  const kept = claudes.get(chat.id)
  if (kept && (kept.closed || kept.busy || kept.key !== key)) kept.close()
  else if (kept) {
    try {
      return await turnOn(kept, turn)
    } catch (e) {
      if (!(e instanceof KeptClaudeGone) || signal.aborted) throw e
    }
  }
  return turnOn(await startClaude(chat, { ...turn, model, key }), turn, { isNew: true })
}

/** One turn on a running Claude, just started (isNew) or kept from the turn before. */
async function turnOn(c, { text, model, space, signal, emit, changed, setSession, done }, { isNew = false } = {}) {
  if (!isNew) {
    clearTimeout(c.idle)
    if (c.model !== model) {
      try {
        await c.q.setModel(model || undefined)
      } catch (e) {
        c.close()
        throw new KeptClaudeGone(e?.message || String(e))
      }
      c.model = model
    }
    // it was started on another space: told where the user is now
    if (space && c.space !== space) text = `(The user is now looking at the board's "${space}" space.)\n\n${text}`
    c.space = space || c.space
  }
  // Stop pressed while Claude was starting (its first seconds): the message is never sent, and the Claude just started
  // is kept for the next one
  if (signal.aborted) {
    if (!c.closed && !c.busy) c.rest()
    return
  }
  clearTimeout(c.idle)
  c.busy = true
  c.usedAt = Date.now()
  // Stop: Claude is interrupted and stays running; if its turn hasn't ended within a few seconds, it's closed (it can
  // take the interrupt and still not end: the chat then said it was working for good, with Stop pressed already)
  let force = null
  const stop = () => {
    force = setTimeout(c.close, STOP_WAIT)
    c.q.interrupt().catch(() => c.close())
  }
  signal.addEventListener('abort', stop, { once: true })
  c.push(text)
  let failed = ''
  let live = null // the text being written now
  let streamed = false // this message's text came word by word already
  let heard = false // it has said something since it was given the message
  try {
    while (true) {
      const { value: m, done: ended } = await c.next.next()
      if (ended) {
        // its process ended under it
        if (signal.aborted) return void c.close()
        throw new Error('Claude stopped' + (c.errText ? ` (${c.errText.trim().split('\n').pop()})` : ''))
      }
      heard = true
      if (handleClaude(m)) break
    }
  } catch (e) {
    c.close()
    throw isNew || heard ? e : new KeptClaudeGone(e?.message || String(e))
  } finally {
    clearTimeout(force)
    signal.removeEventListener('abort', stop)
    c.busy = false
    if (!c.closed) c.rest()
  }
  if (failed && !signal.aborted) throw new Error(failed + (c.errText ? ` (${c.errText.trim().split('\n').pop()})` : ''))

  /** One message from Claude; true at the end of the turn (its result). */
  function handleClaude(m) {
    if (m.session_id) setSession(m.session_id)
    if (m.type === 'stream_event') {
      const ev = m.event || {}
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') live = emit({ kind: 'text', text: '' })
      else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && live) {
        live.text += ev.delta.text || ''
        streamed = true
        changed()
      } else if (ev.type === 'content_block_stop') live = null
    } else if (m.type === 'assistant') {
      for (const b of m.message?.content || []) {
        if (b.type === 'text' && b.text?.trim() && !streamed) emit({ kind: 'text', text: b.text })
        else if (b.type === 'tool_use') emit({ kind: 'tool', text: toolLine(b.name, b.input) })
      }
      streamed = false
    } else if (m.type === 'result') {
      if (m.is_error && !signal.aborted) failed = String(m.result || m.subtype || 'It stopped with an error')
      else if (!signal.aborted) done()
      return true
    }
    return false
  }
}

async function codexTurn({ chat, text, first, session, model, edit, space, signal, emit, setSession, done }) {
  const exe = await pathOf('codex')
  if (!exe) throw new Error((await agentStatus()).find(a => a.id === 'codex').problem || "Codex isn't installed")
  const { Codex } = await import('@openai/codex-sdk')
  // (code mode off: through it, Codex once failed to reach the board tools and, remembering that, stopped trying for
  // the rest of the chat; called directly they work every time)
  const codex = new Codex({ codexPathOverride: exe, env: cleanEnv(), config: { features: { code_mode: false }, mcp_servers: { cockpit: boardTools(chat.id) } } })
  const options = { workingDirectory: chat.cwd, sandboxMode: edit ? 'workspace-write' : 'read-only', approvalPolicy: 'never', skipGitRepoCheck: true, ...(model ? { model } : {}) }
  const thread = session ? codex.resumeThread(session, options) : codex.startThread(options)
  const { events } = await thread.runStreamed(first ? `${chatNote({ space, edit })}\n\n${text}` : text, { signal })
  for await (const e of events) {
    if (e.type === 'thread.started') setSession(e.thread_id)
    else if (e.type === 'turn.completed') done()
    else if (e.type === 'turn.failed') throw new Error(e.error?.message || 'Codex stopped with an error')
    else if (e.type === 'error') throw new Error(e.message || 'Codex stopped with an error')
    else if (e.type === 'item.completed') {
      const it = e.item
      if (it.type === 'agent_message' && it.text?.trim()) emit({ kind: 'text', text: it.text })
      else if (it.type === 'command_execution') emit({ kind: 'tool', text: toolLine('run', { command: it.command }) })
      else if (it.type === 'mcp_tool_call') emit({ kind: 'tool', text: toolLine(it.tool, it.arguments || {}) })
      else if (it.type === 'file_change') emit({ kind: 'tool', text: `changed ${(it.changes || []).map(c => path.basename(c.path)).join(', ')}` })
      else if (it.type === 'web_search') emit({ kind: 'tool', text: toolLine('web search', { query: it.query }) })
      // (its warnings about the person's own config aren't for the chat)
      else if (it.type === 'error' && !/ignoring \d+ unrecognized configuration/i.test(it.message || '')) emit({ kind: 'note', text: short(it.message, 300) })
    }
  }
}

/**
 * A stand-in agent (COCKPIT_FAKE_AGENTS, for the browser tests): says what it was asked (and which model, and what it
 * was told of the chat when it joined), "uses" a board tool, answers "a table" with a Markdown table, for "slowly" keeps
 * working until it's stopped, for "take a moment" answers after 5 s, and for "trip up" fails the first time.
 */
let tripped = false
async function fakeTurn({ text, model, signal, emit, setSession, done }) {
  setSession('fake-session')
  emit({ kind: 'tool', text: toolLine('mcp__cockpit__board_snapshot', {}) })
  const asked = text.split('\n\n---\n\n').pop()
  // (the message itself, not the chat's history it may be told along with it)
  if (/slowly/i.test(asked)) return void (await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })))
  if (/trip up/i.test(asked) && !tripped) {
    tripped = true
    throw new Error('The agent stopped with an error')
  }
  if (/take a moment/i.test(asked)) await new Promise(resolve => setTimeout(resolve, 5000))
  // asked for a table: answers with one in Markdown (the orb shows it formatted)
  if (/\ba table\b/i.test(asked)) {
    emit({ kind: 'text', text: 'Two cards:\n\n| Name | Size |\n|---|---|\n| Plan | 3 |\n| Notes | 12 |\n' })
    return void done()
  }
  emit({ kind: 'text', text: `You said: **${asked}**${model ? ` (on ${model})` : ''}${text.includes('Earlier in this chat') ? ' · I was told what came before' : ''}` })
  done()
}

const drivers = process.env.COCKPIT_FAKE_AGENTS ? { claude: fakeTurn, codex: fakeTurn } : { claude: claudeTurn, codex: codexTurn }
/** For tests: a stand-in for an agent's turn. */
export const setDriver = (agent, fn) => (drivers[agent] = fn)

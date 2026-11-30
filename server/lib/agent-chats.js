// Chats with coding agents from Cockpit's floating chat: Claude and Codex, run as the person's own CLIs (the ones
// they installed and signed in to, on their own plan), as T3 Code and the like do. Nothing here handles a key or a
// sign-in: the official SDKs start the installed CLI and read what it streams.
//   - Claude: @anthropic-ai/claude-agent-sdk, pointed at the installed `claude` (pathToClaudeCodeExecutable)
//   - Codex: @openai/codex-sdk, pointed at the installed codex's own binary (behind npm's .cmd shim on Windows)
// A chat works in one folder; it reads there by default and changes files only when Can edit is ticked. Cockpit's
// board tools are allowed, so the agent can see and move what the person shares on the board. Each turn's progress
// (what it says, the tools it uses) is kept in ~/.cockpit/chats and sent to the page as it comes.
import { execFile, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DATA_DIR, HOME, UserError, writeFileAtomic } from './config.js'
import { harnessStatus } from './harnesses.js'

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

/** Where a command is on PATH (where.exe on Windows lists .exe before .cmd). */
function onPath(cmd) {
  const r =
    process.platform === 'win32'
      ? spawnSync('where.exe', [cmd], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
      : spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8', timeout: 5000 })
  if (r.status !== 0) return []
  return String(r.stdout || '')
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean)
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

/** Whether an agent has Cockpit's board tools (Claude Code: added by Settings > Claude Code; the others: Settings > Agents). */
async function hasBoardTools(id) {
  try {
    if (id === 'codex') return harnessStatus().find(h => h.id === 'codex')?.connected === 'yes'
    const { claudeLink } = await import('./claude-link.js')
    return (await claudeLink()).tools === 'yes'
  } catch {
    return false
  }
}

let agentsCache = { at: 0, list: null }
/** The agents on this computer: found, signed in (checked with each CLI's own status command), with the board tools. */
export async function agentStatus({ fresh = false } = {}) {
  if (process.env.COCKPIT_FAKE_AGENTS) return AGENTS.map(a => ({ ...a, found: true, signedIn: true, boardTools: true, problem: '' }))
  if (!fresh && agentsCache.list && Date.now() - agentsCache.at < 60_000) return agentsCache.list
  const env = cleanEnv()
  const status = (file, args) =>
    new Promise(resolve => execFile(file, args, { env, windowsHide: true, timeout: 15_000, shell: /\.(cmd|bat)$/i.test(file) }, (err, out) => resolve({ ok: !err, out: String(out || '') })))
  const claudeFound = onPath('claude')
  const claude = claudeExecutable(claudeFound)
  let claudeIn = false
  if (claudeFound[0]) {
    const r = await status(claudeFound[0], ['auth', 'status'])
    try {
      claudeIn = !!JSON.parse(r.out).loggedIn
    } catch {
      claudeIn = r.ok && /logged in/i.test(r.out)
    }
  }
  const codexFound = onPath('codex')
  const codex = codexBinary(codexFound)
  const codexIn = codex ? (await status(codex, ['login', 'status'])).ok : false
  const one = async (id, exe, found, signedIn, login) => ({
    id,
    name: AGENTS.find(a => a.id === id).name,
    found: !!exe,
    signedIn,
    boardTools: await hasBoardTools(id),
    problem: !found.length ? `${id} isn't installed on this computer` : !exe ? `Cockpit can't start ${id} from ${found[0]}` : !signedIn ? `Not signed in: run ${login} in a terminal` : '',
  })
  const list = [await one('claude', claude, claudeFound, claudeIn, 'claude auth login'), await one('codex', codex, codexFound, codexIn, 'codex login')]
  agentsCache = { at: Date.now(), list, paths: { claude, codex } }
  return list
}
const pathOf = async id => {
  if (!agentsCache.paths) await agentStatus()
  return agentsCache.paths?.[id] || ''
}

// ---- chats -----------------------------------------------------------------------------------------------------

const live = new Map() // chat id -> AbortController of its turn running now
let notify = () => {}
/** Called with a chat whenever it changes (the server sends it to the page). */
export const onChatChange = fn => (notify = fn)

function save(chat) {
  writeFileAtomic(fileOf(chat.id), JSON.stringify(chat) + '\n')
}

export function readChat(id) {
  if (!validId(id)) throw new UserError('No such chat', 404)
  try {
    return JSON.parse(fs.readFileSync(fileOf(id), 'utf8'))
  } catch {
    throw new UserError('That chat is gone', 404)
  }
}

/** The chats, newest first, without their messages (and one that was mid-turn when Cockpit stopped says so). */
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
      const c = JSON.parse(fs.readFileSync(path.join(dir(), n), 'utf8'))
      if (c.state === 'working' && !live.has(c.id)) {
        c.state = 'stopped'
        c.items.push({ kind: 'note', text: 'Cockpit stopped while this was running', at: Date.now() })
        save(c)
      }
      all.push(c)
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

/**
 * Starts a chat in a folder, with its first message to an agent. A chat isn't tied to one agent: each message goes to
 * the agent picked for it, Claude or Codex, and each keeps a session of its own in the chat.
 */
export async function startChat({ agent, model = '', cwd, text, edit = false, space = '' }) {
  if (!AGENTS.some(a => a.id === agent)) throw new UserError('Pick Claude or Codex')
  const folder = path.resolve(String(cwd || HOME))
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new UserError(`${folder} isn't a folder`)
  if (!String(text || '').trim()) throw new UserError('Type what you want first')
  const now = Date.now()
  const chat = {
    id: crypto.randomBytes(6).toString('hex'),
    agent,
    models: {},
    cwd: folder,
    edit: !!edit,
    title: String(text).trim().split('\n')[0].slice(0, 80),
    sessions: {},
    state: 'ready',
    createdAt: now,
    updatedAt: now,
    items: [],
    turns: [],
  }
  fs.mkdirSync(dir(), { recursive: true })
  return send(chat, text, { agent, model, edit, space })
}

/** A follow-up in a chat, to the same agent or another one (who then gets the conversation so far). */
export async function sendToChat(id, { text, edit, space = '', agent, model }) {
  const chat = readChat(id)
  if (live.has(id)) throw new UserError('It is still working: wait, or Stop it first')
  if (!String(text || '').trim()) throw new UserError('Type something first')
  const who = agent ?? chat.agent
  if (!AGENTS.some(a => a.id === who)) throw new UserError('Pick Claude or Codex')
  return send(chat, text, { agent: who, model: model ?? chat.models?.[who] ?? '', edit: edit ?? chat.edit, space })
}

/** Stops the turn running now (what was said so far stays). */
export function stopChat(id) {
  const ac = live.get(id)
  if (ac) ac.abort()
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

function send(chat, text, { agent, model, edit, space }) {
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
  chat.error = ''
  chat.updatedAt = Date.now()
  chat.items.push({ kind: 'you', text: String(text).trim(), agent, at: Date.now() })
  save(chat)
  notify(chat)
  const ac = new AbortController()
  live.set(chat.id, ac)
  const t0 = Date.now()
  const at = { first: 0, text: 0, done: 0 }
  const mark = k => (at[k] ||= Date.now() - t0)
  // what the agent says comes in as it's said; saved and sent a moment apart, not on every word
  let timer = null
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
      save(chat)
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
    }
    if (state === 'stopped') chat.items.push({ kind: 'note', text: 'Stopped', agent, at: Date.now() })
    // streamed text that came to nothing isn't kept
    chat.items = chat.items.filter(i => i.kind !== 'text' || i.text.trim())
    chat.state = state
    chat.turns.push({ agent, model: chat.models[agent], at: t0, first: at.first, text: at.text, done: at.done })
    if (chat.turns.length > 100) chat.turns = chat.turns.slice(-100)
    chat.updatedAt = Date.now()
    finished = true
    live.delete(chat.id)
    save(chat)
    notify(chat)
  }
  const first = !chat.sessions[agent]
  Promise.resolve()
    .then(() =>
      drivers[agent]({
        chat,
        text: brief ? `${brief}\n\n---\n\n${String(text).trim()}` : String(text).trim(),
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
      }),
    )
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
    "Ask the user anything, and get their go for a change, here in the chat: don't use the board's questions (ask, propose), whose answers don't reach this chat. When they've asked for a change, just make it.",
    'Several changes go as steps of one board_act call, never one call each: removing cards waits for the user to press Allow in Cockpit, and one call gets one Allow all for everything in it.',
    edit ? '' : "You may read files in the folder but not change them: the user hasn't ticked Can edit.",
    'The chat is narrow: answer in a few short lines.',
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

async function claudeTurn({ chat, text, session, model, edit, space, signal, emit, changed, setSession, done }) {
  const exe = await pathOf('claude')
  if (!exe) throw new Error((await agentStatus()).find(a => a.id === 'claude').problem || "Claude isn't installed")
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const abortController = new AbortController()
  signal.addEventListener('abort', () => abortController.abort(), { once: true })
  let errText = ''
  const q = query({
    prompt: text,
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
      // its words as they're written, not a whole message at a time
      includePartialMessages: true,
      env: cleanEnv(),
      stderr: d => (errText = (errText + d).slice(-2000)),
    },
  })
  let failed = ''
  let live = null // the text being written now
  let streamed = false // this message's text came word by word already
  for await (const m of q) {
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
      if (m.is_error) failed = String(m.result || m.subtype || 'It stopped with an error')
      else done()
    }
  }
  if (failed && !signal.aborted) throw new Error(failed + (errText ? ` (${errText.trim().split('\n').pop()})` : ''))
}

async function codexTurn({ chat, text, first, session, model, edit, space, signal, emit, setSession, done }) {
  const exe = await pathOf('codex')
  if (!exe) throw new Error((await agentStatus()).find(a => a.id === 'codex').problem || "Codex isn't installed")
  const { Codex } = await import('@openai/codex-sdk')
  const codex = new Codex({ codexPathOverride: exe, env: cleanEnv() })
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
 * was told of the chat when it joined), "uses" a board tool, and for "slowly" keeps working until it's stopped.
 */
async function fakeTurn({ text, model, signal, emit, setSession, done }) {
  setSession('fake-session')
  emit({ kind: 'tool', text: toolLine('mcp__cockpit__board_snapshot', {}) })
  if (/slowly/i.test(text)) return void (await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })))
  const asked = text.split('\n\n---\n\n').pop()
  emit({ kind: 'text', text: `You said: **${asked}**${model ? ` (on ${model})` : ''}${text.includes('Earlier in this chat') ? ' · I was told what came before' : ''}` })
  done()
}

const drivers = process.env.COCKPIT_FAKE_AGENTS ? { claude: fakeTurn, codex: fakeTurn } : { claude: claudeTurn, codex: codexTurn }
/** For tests: a stand-in for an agent's turn. */
export const setDriver = (agent, fn) => (drivers[agent] = fn)

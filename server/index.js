// Cockpit's local server: the app's API and its built pages, on 127.0.0.1 only. No dependencies.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { appPath } from './lib/app-root.js'
import { holderOf, isSameServer } from './lib/takeover.js'
import { watchStalls } from './lib/stall.js'
import { AGENTS, DATA_DIR, HOST, PORT, VERSION, UserError, loadConfig, publicConfig, saveConfig, settleJournalExtra, within } from './lib/config.js'
import { checkApiRequest, checkHost } from './lib/security.js'
import { admit, apiKey } from './lib/access.js'
import { isTranscript, turnOver } from './lib/turn-check.js'
import { mimeOf, openOutside, openUrl } from './lib/files.js'
import * as shown from './lib/shown.js'
import * as notes from './lib/notes.js'
import { searchInside } from './lib/search.js'
import * as journalSync from './lib/journal-sync.js'
import * as pinned from './lib/pinned.js'
import * as removed from './lib/removed.js'
import * as usage from './lib/usage.js'
import * as snippets from './lib/snippets.js'
import { readTrackers } from './lib/tracker.js'
import * as todoist from './lib/todoist.js'
import * as tasks from './lib/tasks.js'
import * as comments from './lib/comments.js'
import * as questions from './lib/questions.js'
import * as waitingActs from './lib/waiting-acts.js'
import * as tables from './lib/tables.js'
import * as study from './lib/study.js'
import * as drafts from './lib/drafts.js'
import * as cloud from './lib/cloud.js'
import * as phone from './lib/phone.js'
import { keptPdf, slidesPdf } from './lib/slides-pdf.js'
import { clipboardFiles } from './lib/clipboard-files.js'
import { connectHarness, disconnectHarness, harnessStatus } from './lib/harnesses.js'
import * as chats from './lib/agent-chats.js'
import * as mail from './lib/board-mail.js'
import * as pages from './lib/pages.js'
import * as dictionary from './lib/dictionary.js'
import { applyFence, claudeLink, connectClaude, fenceRules, fenceState, settleHooks, settleFence } from './lib/claude-link.js'
import * as folders from './lib/folders.js'
import { readOffice } from './lib/office.js'
import { shownText } from './lib/shown-text.js'
import * as outputs from './lib/outputs.js'
import { cardTimes, hasBoard, readBoard, saveBoard, welcomeBoard } from './lib/board.js'
import * as telemetry from './lib/telemetry.js'
import { tidyUpdates, trimLog } from './lib/tidy.js'
import * as storage from './lib/storage.js'
import * as updates from './lib/updates.js'
import * as voicepack from './lib/voicepack.js'
import * as tourAudio from './lib/tour-audio.js'
import * as tourVoice from './lib/tour-voice.js'
import * as runs from './lib/runs.js'
import { changesFor } from './lib/changes.js'
import { pickFiles, pickFolder } from './lib/pick.js'
import { clearAgentLog, logAgentCall, readAgentLog } from './lib/agent-log.js'
import { flashWindow } from './lib/attention.js'
import { whatsNew } from './lib/whats-new.js'

const here = appPath('server')
const DIST = appPath('web', 'dist')
const LOG = path.join(DATA_DIR, 'server.log')
const startedAt = Date.now()

function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.join(' ')}\n`
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.appendFileSync(LOG, line)
  } catch {
    // logging must never take the server down
  }
  if (process.stdout.isTTY) process.stdout.write(line)
}
tourVoice.setLog(log)

function rotateLog() {
  try {
    if (fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, `${LOG}.1`)
  } catch {
    // no log yet
  }
}

const APP_CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:",
  "media-src 'self' blob:", "font-src 'self' data:", "connect-src 'self'", "frame-src 'self'", "worker-src 'self' blob:",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'",
].join('; ')

const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...BASE_HEADERS, ...headers })
  res.end(body)
}

function json(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
}

async function readBody(req, limit = 12 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new UserError('Too large', 413)
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new UserError('Not JSON')
  }
}

/** Streams a file, with Range support so audio and video can seek. */
function sendFile(req, res, file, headers = {}) {
  let st
  try {
    st = fs.statSync(file)
  } catch {
    return json(res, 404, { error: 'That file is no longer there' })
  }
  if (!st.isFile()) return json(res, 404, { error: 'Not a file' })
  const base = { 'Content-Type': mimeOf(file), 'Cache-Control': 'no-cache', 'Last-Modified': st.mtime.toUTCString(), 'Accept-Ranges': 'bytes', ...headers }
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''))
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]))
    let end = range[1] && range[2] ? Number(range[2]) : st.size - 1
    end = Math.min(end, st.size - 1)
    if (start > end || start >= st.size) return send(res, 416, '', { ...base, 'Content-Range': `bytes */${st.size}` })
    res.writeHead(206, { ...BASE_HEADERS, ...base, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 })
    if (req.method === 'HEAD') return res.end()
    return fs.createReadStream(file, { start, end }).pipe(res)
  }
  res.writeHead(200, { ...BASE_HEADERS, ...base, 'Content-Length': st.size })
  if (req.method === 'HEAD') return res.end()
  fs.createReadStream(file).pipe(res)
}

// ---- live updates (server-sent events) -------------------------------------------------------------------

/** How to open a file outside: 'editor' means the program chosen in Settings (Notepad unless changed). */
function howToOpen(cfg, how) {
  if (how === 'editor') return cfg.editor || 'notepad'
  return ['default', 'reveal', 'vscode', 'notepad'].includes(how) ? how : 'default'
}

const clients = new Set()
/** The changes a board shows: a board that's on the phone is sent again after one (phone.js). */
const ON_A_BOARD = new Set(['board', 'shown', 'notes', 'tables', 'drafts', 'study'])

function broadcast(event, data = {}) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const c of clients) c.write(msg)
  if (ON_A_BOARD.has(event)) phone.changed()
}

const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/svg+xml': 'svg' }
/** Writes a pasted image ({ data: base64, type }) to ~/.cockpit/pasted and returns its path. */
function savePasted({ data, type }) {
  const ext = IMAGE_TYPES[type]
  if (!ext) throw new UserError('Only images can be pasted as a file (PNG, JPEG, GIF, WebP, BMP or SVG)')
  const bytes = Buffer.from(String(data || ''), 'base64')
  if (!bytes.length) throw new UserError('That image was empty')
  if (bytes.length > 25 * 1024 * 1024) throw new UserError('That image is over 25 MB')
  const dir = path.join(DATA_DIR, 'pasted')
  fs.mkdirSync(dir, { recursive: true })
  const d = new Date()
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}.${String(d.getSeconds()).padStart(2, '0')}`
  let file = path.join(dir, `Pasted ${stamp}.${ext}`)
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `Pasted ${stamp} (${i}).${ext}`)
  fs.writeFileSync(file, bytes)
  return file
}

// a file dropped on the board from Explorer or another app: the browser hands over its contents, not where it is, so a
// copy is kept in ~/.cockpit/dropped under its own name. Programs and scripts aren't kept (one would run on Open).
const NOT_KEPT = /\.(exe|msi|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|lnk|url|reg|hta|cpl|dll|jar|app|sh|command)$/i
function saveDropped({ data, name }) {
  const clean = path.basename(String(name || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/^\.+/, '').trim().slice(0, 120) || 'Dropped file'
  if (NOT_KEPT.test(clean)) throw new UserError(`${clean} is a program or script: Cockpit doesn't keep those`)
  const bytes = Buffer.from(String(data || ''), 'base64')
  if (!bytes.length) throw new UserError('That file was empty')
  if (bytes.length > 25 * 1024 * 1024) throw new UserError('That file is over 25 MB: add it with Send to or its path instead')
  const dir = path.join(DATA_DIR, 'dropped')
  fs.mkdirSync(dir, { recursive: true })
  const dot = clean.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, '']
  let file = path.join(dir, clean)
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${stem} (${i})${ext}`)
  fs.writeFileSync(file, bytes)
  return { file, title: clean }
}

let looksMade = 0
/** Writes a picture of the board ({ data: base64 PNG }) to ~/.cockpit/looks, keeps the newest 20, returns its path. */
function saveLook({ data }) {
  const bytes = Buffer.from(String(data || ''), 'base64')
  if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x89504e47) throw new UserError('That picture was not a PNG')
  if (bytes.length > 15 * 1024 * 1024) throw new UserError('That picture is over 15 MB')
  const dir = path.join(DATA_DIR, 'looks')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `Look ${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}-${process.pid}-${++looksMade}.png`)
  fs.writeFileSync(file, bytes)
  const old = fs.readdirSync(dir).filter(f => f.endsWith('.png')).map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((x, y) => y.t - x.t).slice(20)
  for (const { f } of old) fs.rmSync(path.join(dir, f), { force: true })
  return file
}

// Cockpit's board tools (experimental, spike/ui-sdk-today): an agent's snapshot, act or query, from the MCP server,
// goes to one open window (the one used last), which runs it with UI SDK's bridge and posts the result back.
let nextClient = 0
let agentWindow = null // the window that answers board tools
// One record per call, so every way it can end cleans up the same: { resolve, reject, timer, target (the window asked), name, tool, what }
const agentCalls = new Map()
const AGENT_TOOLS = new Set(['snapshot', 'act', 'query'])
function windowForAgent() {
  if (agentWindow && clients.has(agentWindow)) return agentWindow
  return [...clients].at(-1) || null
}
// A call the agent stopped waiting for (it timed out here, or the agent's side gave up first) can still be done by the
// window a while later. Then the agent hears it on its next call, so it doesn't do the same thing twice.
const lateCalls = new Map() // id -> { label, what }
const finishedLate = new Map() // agent label -> [{ what, at }]
const LATE_FOR = 15 * 60_000
function callWords(tool, input) {
  if (tool !== 'act') return tool
  const steps = Array.isArray(input?.steps) ? input.steps : []
  return steps.slice(0, 4).map(s => `${String(s?.action ?? '')} on ${String(s?.ref ?? '')}`).join(', ') || 'act'
}
/**
 * Ends a pending call, whichever way it ends. late: the window may still do it, so the agent is told later if it did.
 * reason: an error for the agent (it waits no more). A call that ends without the window's answer tells the window
 * (agent-call-cancel), so it drops the call if it hasn't run it yet, or takes back an Allow still waiting.
 */
function endCall(id, { late = false, reason = null, cancel = false } = {}) {
  const c = agentCalls.get(id)
  if (!c) return
  agentCalls.delete(id)
  clearTimeout(c.timer)
  if (late) markLate(id, c.name, c.what)
  if (cancel && clients.has(c.target)) {
    try {
      c.target.write(`event: agent-call-cancel\ndata: ${JSON.stringify({ id, client: c.target.cockpitClient })}\n\n`)
    } catch {}
  }
  if (reason) c.reject(reason)
}
function markLate(id, label, what) {
  lateCalls.set(id, { label, what })
  setTimeout(() => lateCalls.delete(id), LATE_FOR).unref()
}
/** What an agent should know before it goes on: its earlier calls that went through after it had stopped waiting. */
function withLateNews(label, output, chat = '') {
  if (!output || typeof output !== 'object') return output
  const done = finishedLate.get(label) || []
  finishedLate.delete(label)
  const waited = waitingActs.newsFor({ label, chat })
  if (!done.length && !waited) return output
  const text = [...done
    .map(d => `Your earlier board call (${d.what}) did go through at ${d.at}, after you had stopped waiting for its answer. Don't do it again: read the card first if you need to see the result.`), waited]
    .filter(Boolean)
    .join(' ')
  return Array.isArray(output) ? [{ component: 'note', text }, ...output] : { earlierCalls: text, ...output }
}
/**
 * The user's answers to this agent's board questions that no listener took yet, put in its next board call's answer,
 * once each. A chat that isn't listening never heard them otherwise: in the 3 Dec eval Claude never read the Questions
 * card again and twice called an answered question still open. (A plan's Do it / Don't is left out: it waits for the
 * chat's next listener, and told twice it could be done twice.)
 */
function withAnswers(target, output) {
  // (an answer with nowhere to put them: they stay for the next one)
  if (!output || typeof output !== 'object') return output
  const { label, chat } = targetOf(target)
  // (a question that says which chat asked it is that chat's only; an older one goes by the label)
  const mine = x => (x.chat && chat ? x.chat === chat : !x.label || x.label === label)
  let fresh = []
  let pagesSent = []
  try {
    fresh = questions.listQuestions().filter(q => q.answeredAt && !q.told && q.kind !== 'proposal' && q.by !== 'you' && mine(q))
  } catch {}
  try {
    pagesSent = shown.listShown().filter(e => e.sent && !e.sent.told && e.madeFor && mine(e.madeFor))
  } catch {}
  let toCheck = []
  try {
    toCheck = drafts.listDrafts(loadConfig()).filter(d => d.check && !d.check.told && d.madeFor && mine(d.madeFor))
  } catch {}
  if (!fresh.length && !pagesSent.length && !toCheck.length) return output
  for (const q of fresh) questions.markTold(q.id, label)
  if (fresh.length) broadcast('questions', {})
  for (const e of pagesSent) pageTold(e.id, label || 'its next board call')
  if (pagesSent.length) broadcast('shown', {})
  for (const d of toCheck) draftTold(d.path, label || 'its next board call')
  const answered = fresh.map(q => ({ question: q.question, answer: q.answer, ...(q.guess ? { yourGuess: q.guess } : {}) }))
  const sent = pagesSent.map(e => ({ page: e.title, at: e.sent.at, answers: e.pageState?.answers || [] }))
  const checks = toCheck.map(d => ({ draft: d.title, ...(d.check.note ? { note: d.check.note } : {}), at: d.check.at }))
  const extra = { ...(answered.length ? { answeredOnTheBoard: answered } : {}), ...(sent.length ? { pagesSentToYou: sent } : {}), ...(checks.length ? { draftsToCheck: checks } : {}) }
  if (Array.isArray(output)) {
    const notes = []
    if (answered.length) notes.push({ component: 'note', text: 'The user answered on the board since you last looked.', answered })
    if (sent.length) notes.push({ component: 'note', text: "The user pressed Send on a page you made: here are their answers (read the page's card for all of it).", pagesSent: sent })
    if (checks.length) notes.push({ component: 'note', text: "The user pressed Check it on a draft you made: read its card first (their edits are in it), then change it in place with setDraft.", draftsToCheck: checks })
    return [...notes, ...output]
  }
  return { ...extra, ...output }
}
/** Who asked a question: the very chat when it's known, else its label. */
const askerOfQ = q => (q.chat ? `chat:${q.chat}` : `label:${q.label || ''}`)
const isQuestion = q => q.kind !== 'proposal' && q.by !== 'you'
/** That chat's questions still waiting for the user (a plan to approve doesn't count: it goes on its own). */
const openOfAsker = q => questions.listQuestions().filter(x => isQuestion(x) && !x.answeredAt && askerOfQ(x) === askerOfQ(q))
/**
 * The answers a chat hasn't had yet, to it as one message: the agent wakes once for them all, not once an answer. Told
 * only when a listener (or a Cockpit chat) took them; else they come with its next board call (withAnswers), or go to
 * its next listener as it starts (to: answeredFor).
 */
function sendAnswers(q, to = null) {
  const ready = questions.listQuestions().filter(x => isQuestion(x) && x.answeredAt && !x.told && askerOfQ(x) === askerOfQ(q))
  if (!ready.length) return []
  const open = openOfAsker(q).length
  const text =
    (ready.length === 1
      ? `On the board, the user answered your question "${ready[0].question}": ${ready[0].answer}`
      : `On the board, the user answered ${ready.length} of your questions:\n${ready.map(x => `- "${x.question}": ${x.answer}`).join('\n')}`) +
    (open ? `\n(${open} more of your questions ${open === 1 ? 'is' : 'are'} still open on the board: your guess stands for ${open === 1 ? 'it' : 'them'}.)` : '')
  const abouts = [...new Set(ready.map(x => x.about).filter(Boolean))]
  const ping = {
    text,
    at: new Date().toISOString(),
    ...(abouts.length === 1 ? { about: abouts[0] } : {}),
    answers: ready.map(x => ({ id: x.id, question: x.question, answer: x.answer })),
  }
  // (not queued: the answers stay on the Questions list, where the agent reads them; a chat Cockpit runs is started on
  // them)
  const sent = to ? (answerWaiter(to, { ping }), [to.label]) : handBack({ label: q.label || '', chat: q.chat || '' }, ping, { queue: false }).to
  if (!sent.length) return []
  const who = [...new Set(sent)].join(', ')
  for (const x of ready) questions.markTold(x.id, who)
  broadcast('questions', {})
  logAgentCall({ agent: 'You', tool: 'ping', kind: 'answered', subject: ready.map(x => x.question).join('\n'), to: [...new Set(sent)], what: `${ready.length === 1 ? `answered "${ready[0].question.slice(0, 60)}"` : `${ready.length} answers`} for ${who}` })
  return sent
}
/**
 * A question of this listener's chat answered while it wasn't listening (it ends after each message and has to start
 * again): the chat hears it now instead of sleeping on. Its other questions still open: they go together, as always.
 */
const answeredFor = w =>
  questions.listQuestions().find(q => {
    if (!isQuestion(q) || !q.answeredAt || q.told || Date.now() - Date.parse(q.answeredAt) > mail.KEEP.chat) return false
    const mine = q.chat && w.chat ? q.chat === w.chat : !!q.label && (w.label === q.label || w.from === q.label)
    return mine && !openOfAsker(q).length
  })
// agents listening for the user's Tell Claude (GET /api/agent/wait): each an open response, answered when the user pings
const pingWaiters = new Set()
const listeningLabels = () => [...new Set([...pingWaiters].map(w => w.label))]
// (with each chat's id, so a window shows and tells only the chats working on the board it shows)
const listenersNow = () => {
  const seen = new Map()
  for (const w of pingWaiters) seen.set(`${w.chat}|${w.label}`, { label: w.label, chat: w.chat || '' })
  return [...seen.values()]
}
const sayListening = () => broadcast('agent-listening', { listening: listeningLabels(), listeners: listenersNow() })
/** The listeners a window named (its board's chats), or all of them when it named none. */
const waitersFor = to => {
  const all = [...pingWaiters]
  if (!Array.isArray(to)) return all
  const want = to.map(t => ({ label: String(t?.label || ''), chat: String(t?.chat || '') }))
  return all.filter(w => want.some(t => (t.chat ? t.chat === w.chat : t.label === w.label)))
}
function answerWaiter(w, payload) {
  if (!pingWaiters.delete(w)) return
  clearTimeout(w.timer)
  try {
    json(w.res, 200, payload)
  } catch {}
  sayListening()
}
// The chats the user let go with Stop listening (chat id or label): Cockpit's turn-end hook doesn't ask them to listen again
const stoppedChats = new Set()
// A Claude Code chat's turn, from Cockpit's hooks there: the user's prompt starts it (working), the turn's end that lets
// the chat stop ends it (done). The board's pill says which, so a chat still at work between its board calls doesn't
// look finished. A turn nothing is heard from for a while (stopped with Esc: no hook runs then) is let go quietly, and
// done shows a minute at most. Keyed by the chat's id, else its label.
const chatTurns = new Map() // key -> { label, working, at, chat, transcript }
const TURN_QUIET = 15 * 60_000
const TURN_DONE_SHOWS = 60_000
function turnsNow(now = Date.now()) {
  for (const [k, t] of chatTurns) if (now - t.at > (t.working ? TURN_QUIET : TURN_DONE_SHOWS)) chatTurns.delete(k)
  // only chats that used the board this turn: every Claude Code chat runs the hook, most never touch the board
  return [...chatTurns.values()].filter(t => t.board).map(t => ({ label: t.label, chat: t.chat || '', working: t.working, at: t.at }))
}
const sayTurns = () => broadcast('agent-turns', { turns: turnsNow() })
function setTurn(w, working, transcript) {
  const key = w.chat || w.label
  if (!key) return
  // (done only for a turn the board saw start: a chat with no hook at its prompt says nothing)
  if (!working && !chatTurns.get(key)?.working) return
  const was = chatTurns.get(key)
  // (a new turn starts off the board until it makes a board call; its end keeps what the turn did)
  const board = working ? false : !!was?.board
  chatTurns.set(key, { label: w.label || 'Claude', working, at: Date.now(), chat: w.chat || '', transcript: isTranscript(transcript) ? transcript : was?.transcript || '', board })
  sayTurns()
  if (working) watchTurns()
}
// A turn whose end hook never comes (Esc, a closed chat): the chat itself says it's over (turn-check.js)
let turnWatch = null
function watchTurns() {
  if (turnWatch) return
  turnWatch = setInterval(() => {
    let changed = false
    for (const [k, t] of chatTurns) {
      if (!t.working) continue
      const over = turnOver(t)
      if (!over) continue
      changed = true
      // finished: "is done" for a moment, as from the end hook; stopped with Esc or closed: just gone
      if (over === 'done') Object.assign(t, { working: false, at: Date.now() })
      else chatTurns.delete(k)
    }
    if (changed) sayTurns()
    if (![...chatTurns.values()].some(t => t.working)) {
      clearInterval(turnWatch)
      turnWatch = null
    }
  }, 5000)
  turnWatch.unref?.()
}
// Whom a ping is for: a chat's label ("Claude · cockpit") and, when known, the chat itself (its id: a Cockpit chat's
// own, or run-<pid> of the agent that started the board tools). Two chats in one folder share a label: the id tells
// them apart, so a page or question goes back to the very chat that made it.
const targetOf = t => (typeof t === 'string' ? { label: t, chat: '' } : { label: String(t?.label || ''), chat: String(t?.chat || '') })
// (a listener that doesn't say which chat it is, an older one or another app's, hears everything, as it always did; one
// that does is told only what is its own: the same chat when both say, else the same label)
function isFor(w, t) {
  const { label, chat } = targetOf(t)
  if (chat && w.chat) return chat === w.chat
  return !label || !w.from || w.label === label || w.from === label
}
/** Sends a ping to the listeners it is for (all of them when it isn't addressed); with none listening it waits for the next. Answers who was told now. */
function sendPing(payload, target = '', { queue = true } = {}) {
  const t = targetOf(target)
  const mine = [...pingWaiters].filter(w => isFor(w, t))
  // (an addressed one whose agent isn't listening is not handed to another agent: it waits for its own)
  if (!mine.length) {
    if (queue) mail.keepForListener(payload, t)
    return []
  }
  for (const w of mine) answerWaiter(w, payload)
  return mine.map(w => w.label)
}
/**
 * What waited for this listener, if anything: the oldest that is for it. A page's Send or a draft's Check it is marked
 * told as it is handed over, so the chat's next board call doesn't bring it a second time.
 */
function takeQueued(w) {
  const payload = mail.takeForListener(w)
  const { page, draft, approval } = payload?.ping ?? {}
  if (page?.id) pageTold(page.id, w.label)
  if (draft?.path) draftTold(draft.path, w.label || 'its listener')
  if (approval?.id) approvalTold(approval.id, w.label || 'its listener')
  return payload
}
// A chat Cockpit runs itself (the orb's): it needs no listener, Cockpit starts its next turn with what the user sent.
// One that is working now gets it as soon as that turn ends (chatTurnEnded), in the order sent; a turn Cockpit's own
// restart ended, once it is back (start).
const isCockpitChat = id => {
  if (!id || id.startsWith('run-')) return false
  try {
    return !!chats.readChat(id)
  } catch {
    return false
  }
}
function wakeChat(id, text) {
  mail.keepForWake(id, text)
  if (chats.isWorking(id)) return 'after this turn'
  startWaiting(id)
  return 'now'
}
/** Starts a chat on everything that waits for it, as one message; one at work gets it when its turn ends. */
function startWaiting(id) {
  if (chats.isWorking(id)) return
  const texts = mail.takeWakes(id)
  if (texts.length) chats.sendToChat(id, { text: texts.join('\n\n') }).catch(e => log(`Couldn't start the chat ${id} from the board: ${e?.message || e}`))
}
function chatTurnEnded(c) {
  if (!c?.id || c.state === 'working' || !mail.chatsToWake().includes(c.id)) return
  // (a moment later: the turn that just ended is still closing)
  setTimeout(() => startWaiting(c.id), 300)
}
/**
 * Something the user did on the board for one chat (sent a page, answered its question, said Do it to its plan) goes
 * back to that chat only: a chat Cockpit runs is started on it; another is told through its listener, or, with none
 * running, it waits for its next listener (queue) and comes with its next board call. Answers how it went.
 */
function handBack(target, ping, { queue = true } = {}) {
  const t = targetOf(target)
  if (isCockpitChat(t.chat)) {
    const when = wakeChat(t.chat, `(From the Cockpit board) ${ping.text}`)
    return { how: 'chat', when, to: [t.label || 'the chat'] }
  }
  const to = sendPing({ ping }, t, { queue })
  return { how: to.length ? 'listening' : 'waiting', to }
}
// the chat that last worked on the board (its id and name, from its board calls): a comment naming Claude on a card no
// chat is known to have made goes to it when no one is listening, if it's one Cockpit runs and it worked here lately
let lastBoardChat = { chat: '', label: '', at: 0 }
const LATELY_MS = 12 * 60 * 60 * 1000
/**
 * A comment that names Claude (@Claude): to the chat that made the card (a chat Cockpit runs is started on it, even
 * with its turn over); with no maker known, to whoever is listening, else to the Cockpit chat that worked on the board
 * lately; else it waits for the next listener. Answers who was told.
 */
function tellComment(card, ping) {
  let maker
  try {
    maker = card && shown.validId(card) ? shown.getShown(card).madeFor : drafts.listDrafts(loadConfig()).find(d => d.path === card)?.madeFor
  } catch {}
  if (maker?.label || maker?.chat) return handBack(maker, ping).to
  const told = sendPing({ ping }, '', { queue: false })
  if (told.length) return told
  const last = lastBoardChat
  if (last.chat && Date.now() - last.at < LATELY_MS && isCockpitChat(last.chat)) {
    wakeChat(last.chat, `(From the Cockpit board) ${ping.text}`)
    return [last.label || 'the chat']
  }
  return sendPing({ ping })
}
/** What a page's Send tells its chat: the page, and the answers in it as the user left them (the start, when long). */
export function pageSentText(entry, limit = 3000) {
  const answers = Array.isArray(entry.pageState?.answers) ? entry.pageState.answers : []
  const lines = answers.map(x => `- ${String(x.question || '').slice(0, 200)}: ${String(x.answer ?? '')}`)
  let list = lines.join('\n')
  if (list.length > limit) list = list.slice(0, limit) + '\n…'
  return (
    `On the Cockpit board, the user pressed Send on your page "${entry.title}"` +
    (lines.length ? `. What they put in it:\n${list}\n` : ' (nothing filled in). ') +
    `Read the page's card ("${entry.title}") for all of it.`
  )
}
/** A page's Send: back to the chat that made it. Answers how it went, for the page to say. */
function sendPage(entry) {
  const maker = entry.madeFor
  const line = `I pressed Send on "${entry.title}" on the Cockpit board: read what I put there.`
  // a page from before pages knew their chat: no telling whose it is, so no one is woken by guess
  if (!maker?.label && !maker?.chat) return { how: 'unknown', to: [], line }
  const ping = { text: pageSentText(entry), at: new Date().toISOString(), about: entry.title, page: { id: entry.id, title: entry.title } }
  const back = handBack(maker, ping)
  if (back.how !== 'waiting') pageTold(entry.id, back.to.join(', '))
  logAgentCall({ agent: 'You', tool: 'ping', kind: 'sentPage', subject: String(entry.title || ''), to: back.to, what: `sent the page "${String(entry.title).slice(0, 60)}" to ${back.to.join(', ') || `${maker.label || 'its chat'} (not listening: waits for it)`}` })
  return { ...back, label: maker.label || '', line }
}
/** A draft's Check it: to the chat that made it. Answers how it went, for the card to say. */
function checkDraft(d) {
  const maker = d.madeFor
  const ping = { text: drafts.checkText(d), at: new Date().toISOString(), about: d.title, draft: { path: d.path, title: d.title } }
  // a draft the user made (or one from before drafts knew their chat): any chat listening hears it
  const back = handBack(maker?.label || maker?.chat ? maker : '', ping)
  if (back.how !== 'waiting') draftTold(d.path, back.to.join(', ') || 'listening')
  logAgentCall({ agent: 'You', tool: 'ping', kind: 'checkDraft', subject: d.title, to: back.to, what: `asked ${back.to.join(', ') || `${maker?.label || 'a chat'} (not listening: waits for it)`} to check the draft "${String(d.title).slice(0, 60)}"` })
  return { ...back, label: maker?.label || '', at: ping.at }
}
/** A draft's Check it has reached its chat: marked so, and no copy of it left waiting for a listener. */
function draftTold(rel, who) {
  try {
    drafts.checkTold(loadConfig(), rel, who)
    broadcast('drafts', { path: rel })
  } catch {}
  mail.dropForListener(p => p.ping?.draft?.path === rel)
}
/** A page's Send has reached its chat: marked so, and no copy of it left waiting for a listener (it would come twice). */
function pageTold(id, who) {
  try {
    shown.updateShown(id, { sentTold: who })
  } catch {}
  mail.dropForListener(p => p.ping?.page?.id === id)
}
/** A Do it or Don't has reached its chat: its row in Questions says so. */
function approvalTold(id, who) {
  questions.markTold(id, who)
  broadcast('questions', { id })
}
/** Whether a chat (by id, else by label) has a listener running now. */
const isListening = t => [...pingWaiters].some(w => {
  const { label, chat } = targetOf(t)
  return chat && w.chat ? chat === w.chat : !!label && (w.label === label || w.from === label)
})
/** What the user has in front of them on the board, as the window last said: { space, selected, full, at }. */
let boardView = null
// A window's connection can drop for a moment (the computer woke from sleep, the network changed, the page reconnects
// after a heartbeat went missing): a call that comes then waits a few seconds for it, rather than telling the agent
// Cockpit isn't open while its window is right there.
async function windowSoon(ms = 6000) {
  for (let waited = 0; waited < ms; waited += 200) {
    const w = windowForAgent()
    if (w) return w
    await new Promise(r => setTimeout(r, 200))
  }
  return windowForAgent()
}
async function callBoard(tool, input, { agent = 'other', label = '', chat = '', res = null } = {}) {
  if (!AGENT_TOOLS.has(tool)) throw new UserError(`No board tool ${tool}`)
  const who = AGENTS.includes(agent) ? agent : 'other'
  const name = label || (who === 'claude-code' ? 'Claude Code' : 'An agent')
  // what this agent may see (Settings > Agents); the window shows it only that
  const access = loadConfig().agentAccess[who]
  if (access === 'off') {
    logAgentCall({ agent: name, tool, refused: 'access is off' })
    throw new UserError("The user has turned off agents' access to the board (Cockpit: Settings > Agents). Don't try to read the board another way.")
  }
  const at = Date.now()
  const target = await windowSoon()
  if (!target) return waitForWindow(tool, input, { agent: who, label: name, chat, at })
  // (changes kept while Cockpit was closed go in first, so this call sees them; never held long by one that's stuck)
  if (waitingActs.anyWaiting() || flushing) await Promise.race([flushWaitingActs(), new Promise(r => setTimeout(r, 15_000))])
  return sendToWindow(windowForAgent() || target, tool, input, { access, name, chat, res })
}
/** With no window open: a change that can wait is kept and goes in when one opens; anything else says so. */
function waitForWindow(tool, input, { agent, label, chat, at }) {
  const closed = `No Cockpit window is open. Ask the user to open Cockpit${process.platform === 'win32' ? ' (Ctrl+Alt+K)' : ''}, then try again.`
  if (tool !== 'act') {
    const n = waitingActs.waitingFor({ label, chat })
    throw new UserError(`${closed}${n ? ` ${n === 1 ? 'A change' : `${n} changes`} of yours ${n === 1 ? 'waits' : 'wait'} for it and ${n === 1 ? 'goes' : 'go'} in when it opens.` : ''}`)
  }
  const why = waitingActs.whyNotWait(input)
  if (why) throw new UserError(`${closed} ${why}`)
  const what = callWords(tool, input)
  try {
    waitingActs.keepAct({ input, agent, label, chat, what, at })
  } catch (e) {
    throw new UserError(`${closed} ${e.message}`)
  }
  logAgentCall({ agent: label, tool, what: `${what} (waits for Cockpit to open)` })
  return { waiting: `No Cockpit window is open, so this is NOT on the board yet. It is kept and goes in by itself when the user next opens Cockpit (within ${waitingActs.WAITS_DAYS} days). Don't send it again. Tell the user it will be there when they open Cockpit. Your next board call after that says how it went.` }
}
// The changes kept while Cockpit was closed, done one after another once a window is ready. A window says it is when its
// board tools have started (agent/here); one that opened out of sight doesn't, so after a few seconds it's taken as ready.
let flushing = null
const READY_AFTER = 5000
function flushWaitingActs() {
  flushing ||= (async () => {
    for (;;) {
      const target = windowForAgent()
      if (!target) return
      if (!target.cockpitReady) {
        await new Promise(r => setTimeout(r, 100))
        if (Date.now() - target.cockpitSince > READY_AFTER) target.cockpitReady = true
        continue
      }
      const act = waitingActs.takeAct()
      if (!act) return
      const access = loadConfig().agentAccess[act.agent]
      if (access === 'off') {
        waitingActs.actDone(act, "the user has turned off agents' access to the board since.")
        continue
      }
      if (!clients.has(target)) {
        waitingActs.putBack(act)
        continue
      }
      try {
        const out = await sendToWindow(target, 'act', act.input, { access, name: act.label, chat: act.chat, quiet: true })
        const err = out?.error
        waitingActs.actDone(act, err || out?.ok === false ? (typeof err === 'string' ? err : err?.message) || 'the board refused it.' : '')
      } catch (e) {
        waitingActs.actDone(act, e?.message || String(e))
      }
    }
  })()
    .catch(e => log(`waiting changes: ${e?.message || e}`))
    .finally(() => (flushing = null))
  return flushing
}
/** One call to one window; answers with what the window says. quiet: nobody is waiting on it, so no news is put in its answer. */
function sendToWindow(target, tool, input, { access, name, chat = '', res = null, quiet = false }) {
  const id = Math.random().toString(36).slice(2, 12)
  // an act can wait for the person to allow a step (up to a minute while the window is out of sight)
  const wait = tool === 'act' ? 90_000 : 10_000
  const what = callWords(tool, input)
  return new Promise((resolve, reject) => {
    // the agent's side gave up before the window answered (its connection closed, a chat's Stop): the answer may still
    // come, unless the window is told to drop it
    res?.on('close', () => {
      if (res.writableEnded) return
      endCall(id, { late: true, cancel: true, reason: new UserError('The agent stopped waiting.') })
    })
    const timer = setTimeout(
      () =>
        endCall(id, {
          late: true,
          cancel: true,
          reason: new UserError(
            tool === 'act'
              ? "Cockpit didn't answer in time. The change may still have gone through: look (snapshot or read) before trying again, so nothing is done twice."
              : "Cockpit didn't answer in time. Is its window open?",
          ),
        }),
      wait,
    )
    agentCalls.set(id, { resolve: out => resolve(quiet ? out : withAnswers({ label: name, chat }, withLateNews(name, out, chat))), reject, timer, target, name, tool, what })
    // a chat Cockpit runs itself (the orb's, mid-turn as it calls): the window shows it the space shown only, so it works
    // where the user is looking and never takes things from a space they aren't in
    const orb = !!chat && chats.isWorking(chat)
    target.write(`event: agent-call\ndata: ${JSON.stringify({ id, client: target.cockpitClient, tool, input: input ?? {}, access, agent: name, chat: chat || name, ...(orb ? { orb: true } : {}) })}\n\n`)
  })
}

// Something to bring onto the board ({id} of an entry, or {folder}). With no window open it waits (a while) for the
// next one to connect: Send to, or a chat's show tool, with Cockpit closed.
const pendingOpens = []
const PENDING_FOR = 10 * 60_000
function announceOpen(d) {
  if (clients.size) return broadcast('opened', d)
  pendingOpens.push({ ...d, at: Date.now() })
  if (pendingOpens.length > 20) pendingOpens.shift()
}
function flushPending(res) {
  const now = Date.now()
  const due = pendingOpens.splice(0).filter(d => now - d.at < PENDING_FOR)
  if (!due.length) return
  // after a moment: the page sets up its listeners once it has loaded
  setTimeout(() => {
    for (const { at, ...d } of due) res.write(`event: opened\ndata: ${JSON.stringify(d)}\n\n`)
  }, 1500)
}

setInterval(() => broadcast('ping', { t: Date.now() }), 25_000).unref()

function debounce(fn, ms) {
  let timer = null
  let lastArgs = []
  return (...args) => {
    lastArgs = args
    clearTimeout(timer)
    timer = setTimeout(() => fn(...lastArgs), ms)
  }
}

const watchers = {}

/** onChange runs once things settle (250 ms); onEach, if given, sees every event (each file's name) before that. */
function watch(name, dir, recursive, onChange, onEach) {
  try {
    watchers[name]?.close()
  } catch {
    // already closed
  }
  try {
    fs.mkdirSync(dir, { recursive: true })
    const settled = debounce(onChange, 250)
    const w = fs.watch(dir, { recursive }, (evt, file) => {
      onEach?.(evt, file)
      settled(evt, file)
    })
    w.on('error', () => {})
    watchers[name] = w
  } catch (e) {
    log(`could not watch ${dir}: ${e.message}`)
  }
}

// New entries (from a chat's show tool or the Claude app's "Cockpit" button) open by themselves in the app.
const known = new Map() // id -> when it was last shown
function noteNewEntries(announce) {
  for (const e of shown.listShown({ includeHidden: true })) {
    const at = e.shownAt || e.createdAt
    if (known.get(e.id) === at) continue
    known.set(e.id, at)
    const fresh = Date.now() - Date.parse(at) < 60_000
    if (announce && fresh && e.from !== 'you' && !e.hidden && !e.later) announceOpen({ id: e.id, ...(e.from ? { from: e.from } : {}), ...(e.intoSpace ? { space: e.intoSpace } : {}) })
  }
}

/** A tracker a Claude Code chat works in (from the Outputs hook): listed from now on, unless it was taken off. */
function addTracker(file) {
  const cfg = loadConfig()
  const key = p => path.resolve(String(p)).toLowerCase()
  if (typeof file !== 'string' || !path.isAbsolute(file) || !fs.existsSync(file)) return
  if ([...cfg.trackers, ...cfg.hiddenTrackers].some(t => key(t) === key(file) || key(t) === key(path.dirname(file)))) return
  saveConfig({ trackers: [...cfg.trackers, file] })
  log(`tracker added: ${file}`)
  broadcast('trackers')
}

/** ~/.cockpit/inbox/*.json: requests written by other programs ({path} | {url} | {left, right} | {outputs} | {tracker}). */
const inboxDir = () => path.join(DATA_DIR, 'inbox')
let inboxBusy = false
let inboxAgain = false
async function drainInbox() {
  if (inboxBusy) return void (inboxAgain = true)
  inboxBusy = true
  inboxAgain = false
  try {
    let names = []
    try {
      names = fs.readdirSync(inboxDir()).filter(n => n.endsWith('.json'))
    } catch {
      return
    }
    for (const n of names) {
      const file = path.join(inboxDir(), n)
      let req
      try {
        req = JSON.parse(fs.readFileSync(file, 'utf8'))
      } catch {
        continue // still being written
      }
      try {
        fs.rmSync(file, { force: true })
        const from = typeof req.from === 'string' ? req.from : 'Claude'
        if (from === 'Send to') counted('add.sendto')
        if (req.tracker) addTracker(req.tracker)
        else if (req.outputs) outputs.addOutputs(req.outputs)
        else if (req.url) await shown.addLink({ url: req.url, from })
        else if (req.left && req.right) shown.addCompare({ left: req.left, right: req.right, from })
        // a folder (sent from Explorer) becomes a folder card
        else if (req.path && folders.isFolder(req.path)) announceOpen({ folder: folders.folderPath(req.path) })
        else if (req.path) {
          const e = shown.addShown({ path: req.path, from })
          // a board to put it on, by name (as the show tool's space)
          if (typeof req.space === 'string' && req.space.trim()) shown.updateShown(e.id, { intoSpace: req.space })
        }
      } catch (e) {
        log(`inbox ${n}: ${e.message}`)
        broadcast('notice', { text: e.message })
      }
    }
  } finally {
    inboxBusy = false
    // (one that came while a link was being read)
    if (inboxAgain) void drainInbox()
  }
}

function startWatchers(cfg) {
  noteNewEntries(false)
  watch('shown', shown.shownDir(), false, () => {
    shown.shownChanged()
    noteNewEntries(true)
    broadcast('shown')
  })
  watch('inbox', inboxDir(), false, () => drainInbox())
  watch('outputs', outputs.outputsDir(), false, () => {
    outputs.outputsChanged()
    broadcast('outputs')
  })
  drainInbox()
  // Each note that changed is announced, so its open card reads it again. A save writes a temporary file and renames it
  // over the note, and Windows reports the folder last: only the last name, once the 250 ms settle, was announced, and
  // a note changed by an agent (or a sync) stayed as it was on screen until a reload.
  //
  // Only a real change is announced: Windows tells the watcher when a file is merely READ (its last-access time), so
  // listing the notes used to announce every note as changed, and the page read them all again (and again). Each
  // file's size and time are kept; an event whose file is the same as before is let go. All that changed in one
  // settle go in one event ({ paths }; path too when it's one, as older pages read it).
  const changedNotes = new Set()
  const root = notes.notesRoot(cfg)
  const seen = new Map() // note path (a/b.md) -> "mtime:size"
  const stamp = rel => {
    try {
      const st = fs.statSync(path.join(root, rel))
      return st.isFile() ? `${st.mtimeMs}:${st.size}` : ''
    } catch {
      return null // gone
    }
  }
  const scan = (dir, rel = '') => {
    let list = []
    try {
      list = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const d of list) {
      const r = rel ? `${rel}/${d.name}` : d.name
      if (d.isDirectory()) scan(path.join(dir, d.name), r)
      else if (d.isFile() && /\.[a-z0-9]+$/i.test(d.name)) seen.set(r, stamp(r))
    }
  }
  scan(root)
  watch(
    'notes',
    root,
    true,
    () => {
      const names = [...new Set([...changedNotes].map(n => String(n).split(path.sep).join('/').replace(/\.\d+\.\d+\.tmp$/, '')))]
      changedNotes.clear()
      const paths = []
      // a folder named (Windows names the folder too): what was added to it or taken out is found by looking in it
      for (const d of names.filter(p => !/\.[a-z0-9]+$/i.test(p))) {
        let here = []
        try {
          here = fs.readdirSync(path.join(root, d), { withFileTypes: true }).filter(x => x.isFile() && /\.[a-z0-9]+$/i.test(x.name)).map(x => `${d}/${x.name}`)
        } catch {
          continue
        }
        const inIt = new Set(here)
        for (const k of seen.keys()) if (k.startsWith(`${d}/`) && !k.slice(d.length + 1).includes('/') && !inIt.has(k)) names.push(k)
        for (const k of here) if (!seen.has(k)) names.push(k)
      }
      for (const p of new Set(names)) {
        if (!/\.[a-z0-9]+$/i.test(p)) continue
        const now = stamp(p)
        if (now === '' || seen.get(p) === now) continue // a folder, or the same file as before (only read)
        if (now === null) {
          if (!seen.has(p)) continue
          seen.delete(p)
        } else seen.set(p, now)
        paths.push(p)
      }
      if (!paths.length) return
      notes.notesChanged()
      broadcast('notes', { path: paths.length === 1 ? paths[0] : '', paths })
    },
    (_evt, name) => name && changedNotes.add(name),
  )
  // snippets: one left by Claude (the MCP tool) is announced, so its card comes up
  fs.mkdirSync(snippets.snippetsDir(), { recursive: true })
  let known = new Set(snippets.listSnippets().map(s => s.id))
  watch('snippets', snippets.snippetsDir(), false, () => {
    const now = snippets.listSnippets()
    const added = now.filter(s => !known.has(s.id) && s.from && s.from !== 'you').map(s => ({ id: s.id, title: s.title, from: s.from }))
    known = new Set(now.map(s => s.id))
    broadcast('snippets', { added })
  })
}

// ---- journal sync with Kokoro: a 10-minute look at the journal folder; the network only when one is due ----

async function syncJournal(cfg, why) {
  broadcast('journal', { ...journalSync.status(cfg), syncing: true })
  try {
    const r = await journalSync.sync(cfg)
    log(`journal sync (${why}): ${JSON.stringify(r)}`)
    return r
  } catch (e) {
    log(`journal sync (${why}) failed: ${e.message}`)
    throw e
  } finally {
    broadcast('journal', journalSync.status(cfg))
  }
}

function startJournalSync() {
  const tick = () => {
    const cfg = loadConfig()
    const why = journalSync.due(cfg)
    if (why) syncJournal(cfg, why).catch(() => {})
  }
  setTimeout(tick, 60_000).unref()
  setInterval(tick, 10 * 60_000).unref()
}

/** Counts one use of a feature, or one failure (unless usage counts are off; never fails the request). */
const counted = name => {
  try {
    telemetry.count(name)
  } catch {}
}

/** Anonymous usage counts (see telemetry.js): finished days go out about once an hour, once the notice is answered. */
/** An installed copy looks for a newer release about once a day (updates.js keeps it to that). */
function startUpdateChecks() {
  // (a newer release found is downloaded ahead, quietly: Restart to update then installs at once)
  const tick = () =>
    updates
      .check(loadConfig())
      .then(() => updates.prefetch(loadConfig()))
      .catch(() => {})
  setTimeout(tick, 90_000).unref()
  setInterval(tick, 60 * 60_000).unref()
}

/** Daily housekeeping of what Cockpit leaves in its own folder (never the user's notes or files): originals of edited
 * images 30 days after the edit (shown.tidyOriginals), spent update downloads, and the logs kept to a size. */
function startImageTidy() {
  const tick = () => {
    try {
      const n = shown.tidyOriginals()
      if (n) log(`images: removed ${n} original(s) 30 days after their edit`)
      const put = storage.autoArchive(loadConfig())
      if (put) log(`storage: put away ${put.count} unused file(s) after 30 days`)
      const freed = tidyUpdates({ busy: !!updates.status(loadConfig()).busy })
      if (freed) log(`updates: removed spent downloads (${Math.round(freed / 1048576)} MB)`)
      trimLog(path.join(DATA_DIR, 'chats', 'timings.jsonl'))
      rotateLog()
    } catch (e) {
      log(String(e?.message || e))
    }
  }
  setTimeout(tick, 3 * 60_000).unref()
  setInterval(tick, 24 * 3600_000).unref()
}

function startTelemetry() {
  // a crash is counted as it happens (the monitor only watches: Node still stops as it would have)
  process.on('uncaughtExceptionMonitor', () => counted('err.crash'))
  const tick = () => telemetry.sendDue().then(r => r.sent && log(`telemetry: sent ${r.sent} day(s)`), e => log(String(e.message || e)))
  setTimeout(tick, 2 * 60_000).unref()
  setInterval(tick, 60 * 60_000).unref()
}

// ---- API ---------------------------------------------------------------------------------------------------

/** Counts a card or note read full screen in Cockpit, for Quick access's "Often opened". Never fails the request. */
function countCockpitOpen(cfg, body) {
  try {
    if (body.note) {
      notes.resolveNote(cfg, body.note)
      return usage.recordOpen({ kind: 'note', target: String(body.note).replace(/\\/g, '/'), title: body.title, where: 'cockpit' })
    }
    if (body.id && shown.validId(body.id)) {
      const e = shown.getShown(body.id)
      if (e.kind === 'link' && e.url) usage.recordOpen({ kind: 'link', target: e.url, title: e.title, where: 'cockpit', shownId: e.id })
      else if (e.kind === 'file' && e.path) usage.recordOpen({ kind: 'file', target: e.path, title: e.title, where: 'cockpit', shownId: e.id })
    }
  } catch {
    // gone meanwhile: nothing to count
  }
}

/** Counts an open outside Cockpit (its own program, Explorer, the browser). */
function countOutsideOpen(cfg, body, target) {
  try {
    if (body.kind === 'shown') {
      const e = shown.getShown(body.id)
      usage.recordOpen({ kind: 'file', target, title: e.title, where: 'outside', shownId: e.id })
    } else if (body.kind === 'note') usage.recordOpen({ kind: 'note', target: String(body.path).replace(/\\/g, '/'), where: 'outside' })
    else if (body.kind === 'output') usage.recordOpen({ kind: 'file', target, where: 'outside' })
    else if (body.kind === 'path' && !folders.isFolder(target)) usage.recordOpen({ kind: 'file', target, where: 'outside' })
  } catch {
    // nothing to count
  }
}

function resolveOpenTarget(cfg, body) {
  if (body.kind === 'shown') {
    const e = shown.getShown(body.id)
    if (!e.path) throw new UserError('This item has no file')
    return body.side === 'right' && e.path2 ? e.path2 : e.path
  }
  if (body.kind === 'note') return notes.resolveNote(cfg, body.path)
  if (body.kind === 'table') return tables.resolveTable(cfg, body.path)
  if (body.kind === 'notes-folder') return notes.ensureNotes(cfg)
  // a file or folder on a folder card: any full path that is there
  if (body.kind === 'path') {
    const p = String(body.path || '')
    if (!path.isAbsolute(p) || !fs.existsSync(p)) throw new UserError('That is no longer there', 404)
    return path.resolve(p)
  }
  throw new UserError('Nothing to open')
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1) // after "api"
  const [area, a, b, ...rest] = parts
  const method = req.method || 'GET'
  const looseRead = area === 'shown' && (b === 'files' || b === 'slides.pdf') && (method === 'GET' || method === 'HEAD')
  const refused = checkApiRequest(req, PORT, { looseRead })
  if (refused) return json(res, 403, { error: `Refused (${refused})` })
  const cfg = loadConfig()

  // windows: how many Cockpit pages are open (Send to brings one forward rather than opening another)
  if (area === 'health') return json(res, 200, { ok: true, app: 'cockpit', version: VERSION, pid: process.pid, startedAt, windows: clients.size })

  // everything else only for programs running as you (access.js); a shown page's own files are reached from its
  // sandboxed frame, which sends no cookie, and stay behind their unguessable ids as before
  if (!looseRead && !(await admit(req, res, PORT))) return json(res, 401, { error: "This Cockpit belongs to another account on this computer" })

  // the + box's "Choose files…": the system Open dialog, for files with their real paths
  // files copied in Explorer or Finder: where they are (the page pasting them only gets their names)
  if (area === 'clipboard' && a === 'files' && method === 'GET') return json(res, 200, { paths: await clipboardFiles() })

  if (area === 'pick' && method === 'POST') {
    const r = await pickFiles()
    if (r.paths.length) counted('add.pick')
    return json(res, 200, r)
  }

  if (area === 'events' && method === 'GET') {
    res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
    res.write('retry: 3000\n\n')
    res.cockpitClient = ++nextClient
    res.cockpitSince = Date.now()
    clients.add(res)
    // a heartbeat: a connection that died without closing (sleep, a network change) shows up as an error here and is
    // dropped, and the page, missing it, connects again (lib.ts), so agents' calls never go to a window that can't hear
    const beat = setInterval(() => {
      try {
        res.write('event: beat\ndata: {}\n\n')
      } catch {}
    }, 20_000)
    beat.unref?.()
    req.on('close', () => clearInterval(beat))
    res.write(`event: hello\ndata: ${JSON.stringify({ client: res.cockpitClient })}\n\n`)
    flushPending(res)
    if (waitingActs.anyWaiting()) void flushWaitingActs()
    req.on('close', () => {
      clients.delete(res)
      if (agentWindow === res) agentWindow = null
      // calls waiting on this window won't be answered: said at once, not after their whole wait
      for (const [id, c] of [...agentCalls]) {
        if (c.target === res) endCall(id, { reason: new UserError("Cockpit's window closed before it answered. Nothing may have changed. Look again (snapshot or read) before trying again.") })
      }
    })
    return
  }

  // what agents did on the board (Settings > Agents)
  if (area === 'agent' && a === 'log' && method === 'GET') return json(res, 200, readAgentLog().reverse())

  // An agent listening for the user (scripts/wait-ping.mjs, which a Claude Code chat runs in the background): this
  // stays open until the user clicks Tell Claude on the board, then answers with what they said, and the agent is woken
  // as its background command ends. Every 4 minutes it answers "again" and the script asks once more (a fetch gives
  // up on an answer after 5).
  if (area === 'agent' && a === 'wait' && method === 'GET') {
    const w = { res, label: String(url.searchParams.get('label') || 'Claude').slice(0, 120), from: String(url.searchParams.get('from') || '').slice(0, 120), chat: String(url.searchParams.get('chat') || '').slice(0, 80), since: Date.now() }
    // One listener a chat: a second one started while the first still runs hears nothing of its own (18 Dec: two ran in
    // one chat, and each woke it). A listener that knows (v=2) is told so and ends; an older one is kept waiting quietly
    // and asks again in 4 minutes, as it always does, never in a tight loop.
    if (w.chat && [...pingWaiters].some(o => o.chat === w.chat)) {
      if (url.searchParams.get('v') === '2') return json(res, 200, { already: true })
      const park = setTimeout(() => {
        try {
          json(res, 200, { again: true })
        } catch {}
      }, 4 * 60_000)
      req.on('close', () => clearTimeout(park))
      return
    }
    // something sent in the gap since this agent's last listener ended: it gets that now
    // (listening again after Stop listening: the user asked it to, so the turn-end hook may remind it again)
    stoppedChats.delete(w.chat || w.label)
    const waiting = takeQueued(w)
    if (waiting) return json(res, 200, waiting)
    w.timer = setTimeout(() => answerWaiter(w, { again: true }), 4 * 60_000)
    pingWaiters.add(w)
    const answered = answeredFor(w)
    if (answered) return void sendAnswers(answered, w)
    sayListening()
    req.on('close', () => {
      if (!pingWaiters.delete(w)) return
      clearTimeout(w.timer)
      sayListening()
    })
    return
  }
  // What waits for a chat, for Cockpit's hooks in Claude Code (server/claude/board-hook.js): at each prompt and each
  // turn's end the hook takes what the user sent on the board since (a Tell Claude, an @Claude comment, a Do it, a
  // page's Send, answers, a draft's Check it), so a chat hears it with no listener running. Also whether the chat has
  // questions or a plan still open on the board, and whether it listens (the hook asks it to, once, if not).
  if (area === 'agent' && a === 'pending' && method === 'GET') {
    const w = { label: String(url.searchParams.get('label') || '').slice(0, 120), from: String(url.searchParams.get('from') || '').slice(0, 120), chat: String(url.searchParams.get('chat') || '').slice(0, 80) }
    if (!w.label && !w.chat) return json(res, 400, { error: 'Say which chat (label or chat)' })
    // (the hook at a prompt: the chat's turn starts)
    if (url.searchParams.get('turn') === 'start') setTurn(w, true, String(url.searchParams.get('transcript') || ''))
    const messages = []
    for (let p, n = 0; n < 10 && (p = takeQueued(w)); n++) {
      if (!p.ping?.text) continue
      const about = p.ping.about ? ` (about the card "${p.ping.about}")` : ''
      messages.push(/^On the board, the user /.test(p.ping.text) ? p.ping.text : `The user, on the Cockpit board${about}: ${p.ping.text}`)
    }
    for (const n of withAnswers({ label: w.label, chat: w.chat }, [])) {
      for (const x of n.answered || []) messages.push(`On the board, the user answered your question "${x.question}": ${x.answer}`)
      for (const x of n.pagesSent || []) messages.push(`On the board, the user pressed Send on your page "${x.page}": read its card for their answers.`)
      for (const x of n.draftsToCheck || []) messages.push(`On the board, the user pressed Check it on your draft "${x.draft}"${x.note ? ` (${x.note})` : ''}: read its card first (their edits are in it), then change it in place with setDraft.`)
    }
    const mine = q => (q.chat && w.chat ? q.chat === w.chat : !!w.label && q.label === w.label)
    let open = 0
    try {
      open = questions.listQuestions().filter(q => !q.answeredAt && q.by !== 'you' && mine(q)).length
    } catch {}
    if (messages.length) logAgentCall({ agent: w.label || 'Claude', tool: 'ping', kind: 'heard', subject: messages.map(m => m.slice(0, 200)).join('\n'), what: `heard ${messages.length === 1 ? 'a board message' : `${messages.length} board messages`} through Cockpit's hook` })
    // (what they have in front of them, while a window is open)
    const view = boardView && windowForAgent() ? { space: boardView.space, selected: boardView.selected, full: boardView.full } : null
    return json(res, 200, { messages, open, listening: isListening(w) || isCockpitChat(w.chat), stopped: stoppedChats.has(w.chat) || stoppedChats.has(w.label), ...(view ? { view } : {}) })
  }
  // What the user has in front of them on the board (the window says when it changes: only what agents may see), for
  // the chat hook to send with each message they type to a chat
  if (area === 'agent' && a === 'view' && method === 'POST') {
    const body = await readBody(req)
    const titles = v => (Array.isArray(v) ? v.filter(t => typeof t === 'string' && t.trim()).slice(0, 12).map(t => t.slice(0, 120)) : [])
    boardView = { space: String(body.space || '').slice(0, 60), selected: titles(body.selected), full: String(body.full || '').slice(0, 120), at: Date.now() }
    return json(res, 200, { ok: true })
  }
  if (area === 'agent' && a === 'turns' && method === 'GET') return json(res, 200, { turns: turnsNow() })
  if (area === 'agent' && a === 'listening' && method === 'GET') {
    const chat = String(url.searchParams.get('chat') || '')
    const label = String(url.searchParams.get('label') || '')
    return json(res, 200, { listening: listeningLabels(), listeners: listenersNow(), ...(chat || label ? { you: isListening({ chat, label }) || isCockpitChat(chat) } : {}) })
  }

  // board tools (experimental): the MCP server's call, a window's answer, and which window was used last
  if (area === 'agent' && method === 'POST') {
    const body = await readBody(req)
    if (a === 'call' && body.chat) lastBoardChat = { chat: String(body.chat).slice(0, 60), label: String(body.label || ''), at: Date.now() }
    // (a board call from a chat at work: its turn is still going)
    // (and from then on the pill shows it: a chat at work on something else isn't working on the board)
    const turn = a === 'call' && chatTurns.get(String(body.chat || '') || String(body.label || ''))
    if (turn?.working) {
      const first = !turn.board
      Object.assign(turn, { at: Date.now(), board: true })
      if (first) sayTurns()
    }
    // the hook at a turn's end that lets the chat stop: done
    if (a === 'turn') {
      setTurn({ label: String(body.label || '').slice(0, 120), chat: String(body.chat || '').slice(0, 80) }, body.working === true)
      return json(res, 200, { ok: true })
    }
    if (a === 'call') return json(res, 200, { output: await callBoard(String(body.tool || ''), body.input, { agent: String(body.agent || ''), label: String(body.label || ''), chat: String(body.chat || '').slice(0, 60), res }) })
    if (a === 'result') {
      const c = agentCalls.get(String(body.id || ''))
      // a call the agent had stopped waiting for: it hears that it went through on its next call
      const late = !c && lateCalls.get(String(body.id || ''))
      // an id that is neither pending nor a late one isn't ours: ignored
      if (!c && !late) return json(res, 200, { ok: true })
      if (late) {
        lateCalls.delete(String(body.id))
        const failed = body.output && typeof body.output === 'object' && (body.output.ok === false || body.output.error)
        if (!failed) {
          const list = finishedLate.get(late.label) || []
          list.push({ what: late.what, at: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) })
          finishedLate.set(late.label, list.slice(-5))
        }
      }
      // the log: what it asked, and the cards it could see or used (titles only)
      if (c) {
        try {
          logAgentCall({ agent: c.name, tool: c.tool, what: body.what, saw: body.saw, steps: body.steps, failed: body.failed })
        } catch {}
        endCall(String(body.id))
        c.resolve(body.output ?? null)
      }
      return json(res, 200, { ok: true })
    }
    if (a === 'log' && b === 'clear') {
      clearAgentLog()
      return json(res, 200, { ok: true })
    }
    // an Allow waiting while the window is out of sight: its taskbar button flashes
    if (a === 'attention') return json(res, 200, { flashed: flashWindow() })
    if (a === 'here') {
      const w = [...clients].find(c => c.cockpitClient === Number(body.client))
      if (w) {
        agentWindow = w
        w.cockpitReady = true
      }
      return json(res, 200, { ok: true })
    }
    // the user's Stop listening: every listening chat is let go, and told not to start again unasked
    if (a === 'stop-listening') {
      // (the chats of the board the window shows, when it says which)
      const which = waitersFor(body.to)
      const stopped = which.map(w => w.label)
      for (const w of which) stoppedChats.add(w.chat || w.label)
      for (const w of which) answerWaiter(w, { stopped: true })
      logAgentCall({ agent: 'You', tool: 'ping', kind: 'stopped', to: stopped, what: `stopped ${stopped.join(', ') || 'no one'} listening` })
      return json(res, 200, { stopped })
    }
    // the user's Tell Claude: to every agent listening (the board shows who that is)
    if (a === 'ping') {
      // what waited for a listener was asked in Cockpit's own chat instead: no copy of it left to be answered twice
      if (body.drop) {
        if (body.draft) draftTold(String(body.draft).slice(0, 500), "Cockpit's chat")
        mail.dropForListener(p => p.ping?.at === body.drop)
        return json(res, 200, { ok: true })
      }
      const text = String(body.text ?? '').trim().slice(0, 2000)
      // a Tell Claude about no card in particular says what they had selected (only cards agents may see), so "this" is clear
      // (the board sends what was selected as the box opened: Claude at work may have selected its own card since)
      const picked = Array.isArray(body.selected) ? body.selected.map(t => String(t).slice(0, 200)).slice(0, 20) : boardView?.selected || []
      const sel = !body.about && !body.card && picked.length ? ` (selected on the board: ${picked.map(t => `"${t}"`).join(', ')})` : ''
      const ping = { text: (text || 'The user pinged you from the Cockpit board.') + sel, at: new Date().toISOString(), ...(body.about ? { about: String(body.about).slice(0, 200) } : {}) }
      // (a comment on a card: to the chat that made it first)
      const sent = body.card
        ? tellComment(String(body.card).slice(0, 500), ping)
        : Array.isArray(body.to)
          ? waitersFor(body.to).map(w => (answerWaiter(w, { ping }), w.label))
          : sendPing({ ping })
      logAgentCall({ agent: 'You', tool: 'ping', kind: 'told', subject: ping.text, to: sent, what: `told ${sent.join(', ') || 'no one (waits for the next listener)'}: ${ping.text.slice(0, 80)}` })
      return json(res, 200, { told: sent, at: ping.at })
    }
  }

  // What's new: every version's New / Improved / Fixed, an update's too before it's installed
  if (area === 'whats-new' && !a && method === 'GET') return json(res, 200, await whatsNew(cfg))

  if (area === 'update') {
    if (!a && method === 'GET') return json(res, 200, updates.status(cfg))
    if (a === 'check' && method === 'POST') return json(res, 200, await updates.check(cfg, { force: true }))
    // the installer stops everything running from Cockpit's folder, a listening chat's Node too: the listeners are told
    // as it starts, so their chat knows to listen again once Cockpit is back (instead of the listener just dying)
    if (a === 'apply' && method === 'POST') return json(res, 200, await updates.apply(cfg, { log, onInstall: version => { for (const w of [...pingWaiters]) answerWaiter(w, { updating: version }) } }))
  }

  // the voice pack (Kokoro, on this computer): its state (and what its maker is doing), Download, Cancel, Remove
  if (area === 'voice-pack') {
    if (!a && method === 'GET') return json(res, 200, { ...voicepack.status(), maker: tourVoice.status() })
    if (a === 'download' && method === 'POST') return json(res, 200, voicepack.download({ log, onReady: tourVoice.autoMake }))
    if (a === 'cancel' && method === 'POST') return json(res, 200, voicepack.cancel())
    if (a === 'remove' && method === 'POST') {
      tourVoice.reset()
      tourAudio.clear()
      return json(res, 200, await voicepack.remove())
    }
  }
  // tour audio, made by the voice pack (tour-voice.js) and kept: make a tour's sentences (first: before the others),
  // how far they are, one sentence now, a clip, how much they take, Clear
  if (area === 'tour-audio') {
    if (!a && method === 'GET') return json(res, 200, tourAudio.usage())
    if (a === 'make' && method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, tourVoice.want(String(body.voice || ''), body.texts, { first: !!body.first }))
    }
    // every tour on every board: how far its audio is; Make all now
    if (a === 'all' && method === 'GET') return json(res, 200, tourVoice.allProgress())
    if (a === 'all' && method === 'POST') return json(res, 200, tourVoice.wantAll({ first: true }))
    if (a === 'progress' && method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, tourVoice.progress(String(body.voice || ''), body.texts))
    }
    // one audio file of an explanation's (or a tour's) made sentences, to save and listen to anywhere
    if (a === 'join' && method === 'POST') {
      const body = await readBody(req)
      let wav
      try {
        wav = tourVoice.joined(String(body.voice || ''), body.parts)
      } catch (e) {
        throw new UserError(e.message)
      }
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' })
      return res.end(wav)
    }
    if (a === 'say' && method === 'POST') {
      const body = await readBody(req)
      try {
        return json(res, 200, { key: await tourVoice.say(String(body.voice || ''), body.text) })
      } catch (e) {
        throw new UserError(e.message)
      }
    }
    // Stop making audio (what is made stays); Try again after the natural voice failed
    if (a === 'stop' && method === 'POST') return json(res, 200, tourVoice.stop())
    if (a === 'retry' && method === 'POST') return json(res, 200, tourVoice.retry())
    if (a === 'clear' && method === 'POST') {
      tourVoice.reset()
      return json(res, 200, tourAudio.clear())
    }
    if (a && tourAudio.validKey(a) && method === 'GET') {
      const file = tourAudio.get(a)
      return file ? sendFile(req, res, file, { 'Cache-Control': 'private, max-age=31536000, immutable' }) : json(res, 404, { error: 'No such clip' })
    }
  }

  if (area === 'telemetry') {
    if (!a && method === 'GET') return json(res, 200, telemetry.status())
    if (!a && method === 'POST') return json(res, 200, telemetry.choose((await readBody(req)).choice))
    if (a === 'count' && method === 'POST') {
      telemetry.count((await readBody(req)).event)
      return json(res, 200, { ok: true })
    }
    // an error in the page: its words go in server.log on this PC (to find it again), only the count goes anywhere
    if (a === 'page-error' && method === 'POST') {
      const { message, where } = await readBody(req)
      const one = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
      log(`page error: ${one(message) || '(no message)'}${one(where) ? ` (${one(where)})` : ''}`)
      telemetry.count('err.client')
      return json(res, 200, { ok: true })
    }
  }

  if (area === 'config') {
    if (method === 'GET') return json(res, 200, { ...publicConfig(cfg), mcpScript: path.join(here, 'mcp.js') })
    if (method === 'POST') {
      const body = await readBody(req)
      const before = fenceRules(cfg)
      const next = saveConfig(body)
      if (body.notesDir) startWatchers(next)
      // the fence follows its switch, and a new notes folder (the old folder's rule goes)
      if (body.agentFence !== undefined || body.notesDir) {
        try {
          if (body.agentFence !== undefined || fenceState(cfg) === 'yes') applyFence(next, next.agentFence, { previous: before })
        } catch (e) {
          log(`fence: ${e.message}`)
        }
      }
      if (typeof body.todoistToken === 'string') todoist.forgetCache()
      // a tour voice picked, or Make tour audio ahead turned on: the tours' audio is asked for, when it's made ahead
      if (body.tourVoice) tourVoice.autoMakeSoon(500)
      return json(res, 200, { ...publicConfig(next), mcpScript: path.join(here, 'mcp.js') })
    }
  }

  if (area === 'storage') {
    if (!a && method === 'GET') return json(res, 200, storage.unused(cfg))
    if (a === 'archive' && method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, storage.archiveUnused(cfg, body?.kinds))
    }
    // the daily put-away: said once in a window, with Restore
    if (a === 'auto' && method === 'GET') return json(res, 200, { note: storage.lastAuto() })
    if (a === 'auto' && method === 'POST') return json(res, 200, { note: storage.lastAuto({ seen: true }) })
    if (a === 'restore' && method === 'POST') {
      const r = storage.restoreArchived((await readBody(req)).day)
      broadcast('shown')
      return json(res, 200, r)
    }
    if (a === 'open-archive' && method === 'POST') {
      fs.mkdirSync(storage.archiveDir(), { recursive: true })
      openOutside(storage.archiveDir(), 'default')
      return json(res, 200, { ok: true })
    }
  }

  // a picture of the board an agent asked for (Board's look()): kept in ~/.cockpit/looks, the newest 20, and its path
  // handed back so the board tools can attach it to the answer
  if (area === 'looks' && !a && method === 'POST') {
    const body = await readBody(req, 20 * 1024 * 1024)
    return json(res, 200, { path: saveLook(body) })
  }

  if (area === 'shown') {
    // a pasted or dropped image (the browser has its bytes, not a path): kept as a file, shown as a card
    if (a === 'file' && !b && method === 'POST') {
      const { file, title } = saveDropped(await readBody(req, 40 * 1024 * 1024))
      return json(res, 200, shown.addShown({ path: file, title, from: 'you' }))
    }
    if (a === 'image' && !b && method === 'POST') {
      const body = await readBody(req, 40 * 1024 * 1024)
      return json(res, 200, shown.addShown({ path: savePasted(body), title: typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : 'Pasted image', from: 'you' }))
    }
    if (!a && method === 'GET') return json(res, 200, shown.listShown({ includeHidden: url.searchParams.get('all') === '1' }))
    if (!a && method === 'POST') {
      const body = await readBody(req)
      if (body.url) return json(res, 200, await shown.addLink({ url: body.url, title: body.title, tags: body.tags, from: 'you' }))
      if (body.left || body.right) return json(res, 200, shown.addCompare({ left: body.left, right: body.right, from: 'you' }))
      // a folder becomes a folder card (its files, as a tree), not an entry
      if (body.path && folders.isFolder(body.path)) return json(res, 200, { folder: folders.folderPath(body.path) })
      return json(res, 200, shown.addShown({ path: body.path, content: body.content, format: body.format, title: body.title, tags: body.tags, from: 'you' }))
    }
    if (a === 'meta' && method === 'GET') {
      // one call for every card on the board: { id: mtime }
      const ids = String(url.searchParams.get('ids') || '').split(',').filter(shown.validId).slice(0, 300)
      const out = {}
      for (const id of ids) {
        try {
          out[id] = shown.entryState(shown.getShown(id)).mtime
        } catch {
          out[id] = -1
        }
      }
      return json(res, 200, out)
    }
    if (a && !b && method === 'GET') {
      const r = shown.readShown(a)
      if (r.exists && ['docx', 'sheet', 'slides'].includes(r.entry.format)) Object.assign(r, await readOffice(r.entry, { sheet: url.searchParams.get('sheet') }))
      return json(res, 200, r)
    }
    if (a && !b && method === 'POST') return json(res, 200, shown.updateShown(a, await readBody(req)))
    if (a && b === 'refresh' && method === 'POST') return json(res, 200, await shown.refreshLink(a))
    // the user pressed Send on a working page: what's in it is kept, and it goes back to the chat that made the page
    if (a && b === 'send' && method === 'POST') {
      const body = await readBody(req)
      const entry = shown.updateShown(a, { ...(body.state && typeof body.state === 'object' ? { pageState: body.state } : {}), sent: true })
      broadcast('shown', { id: a })
      return json(res, 200, sendPage(entry))
    }
    // an image drawn on: the marked-up PNG, and going back to the image as it was
    if (a && b === 'edit' && method === 'POST') {
      const e = shown.saveImageEdit(a, await readBody(req, 60 * 1024 * 1024))
      broadcast('shown', { id: e.id })
      return json(res, 200, e)
    }
    // a picture card's picture saved as a file (the card's Save as file, or Claude's savePicture)
    if (a && b === 'save' && method === 'POST') return json(res, 200, shown.savePicture(a, await readBody(req)))
    if (a && b === 'original' && method === 'POST') {
      const e = shown.restoreOriginal(a)
      broadcast('shown', { id: e.id })
      return json(res, 200, e)
    }
    // what the card says, as plain text, for an agent reading it on the board (Word, Excel, decks and articles too)
    if (a && b === 'text' && method === 'GET') return json(res, 200, await shownText(a))
    if (a && b === 'meta' && method === 'GET') return json(res, 200, shown.entryState(shown.getShown(a)))
    // a deck as it looks: POST makes its PDF (seconds, the first time), GET serves the kept one (in the viewer's frame)
    if (a && b === 'slides' && method === 'POST') {
      const entry = shown.getShown(a)
      if (entry?.format !== 'slides' || !entry.path) throw new UserError('Not a PowerPoint deck')
      await slidesPdf(entry.path)
      return json(res, 200, { ok: true })
    }
    if (a && b === 'slides.pdf') {
      const entry = shown.getShown(a)
      const kept = entry?.format === 'slides' && entry.path ? keptPdf(entry.path) : null
      if (!kept) return json(res, 404, { error: 'Not made yet' })
      return sendFile(req, res, kept, { 'Content-Type': 'application/pdf' })
    }
    if (a && b === 'files') {
      const entry = shown.getShown(a)
      const file = shown.resolveShownFile(entry, rest.join('/'))
      // Files open in a sandbox (an opaque origin): HTML may run its scripts but cannot reach Cockpit; other
      // files run nothing even when opened on their own. PDF is left alone, as Chrome won't render it sandboxed.
      const ext = path.extname(file).toLowerCase()
      const sandbox = ext === '.pdf' ? {} : { 'Content-Security-Policy': ext === '.html' || ext === '.htm' ? 'sandbox allow-scripts allow-popups allow-forms allow-modals' : 'sandbox' }
      // the page itself (not one it links to) keeps what's typed in it: served with the keeper in it (pages.js)
      if ((ext === '.html' || ext === '.htm') && entry.path && path.resolve(file) === path.resolve(entry.path) && method === 'GET') {
        let html
        try {
          html = fs.readFileSync(file, 'utf8')
        } catch {
          return json(res, 404, { error: 'That file is no longer there' })
        }
        return send(res, 200, pages.withKeeper(shown.localLinksRelative(html, file), { note: pages.isWorkingPage(loadConfig(), file), to: entry.madeFor?.label || '' }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...sandbox, 'Cross-Origin-Resource-Policy': 'cross-origin' })
      }
      return sendFile(req, res, file, { ...sandbox, 'Cross-Origin-Resource-Policy': 'cross-origin' })
    }
  }

  // Later: a link (read in the background) or a short note, kept to check when there's time
  if (area === 'later' && !a && method === 'POST') {
    const body = await readBody(req)
    counted(body.url ? 'later.link' : body.path ? 'item.file' : 'later.note')
    return json(res, 200, shown.saveForLater({ url: body.url, path: body.path, text: body.text, title: body.title }))
  }

  // Quick access: what the user pinned (one click opens it; the most used first), and what they keep opening
  // ("Often opened", counted by usage.js), so a card they visit all the time shows up there by itself.
  if (area === 'pinned') {
    if (!a && method === 'GET') {
      const list = pinned.listPinned()
      const keys = new Set(list.items.map(p => usage.keyOf(p.kind === 'folder' ? 'file' : p.kind, p.target)))
      return json(res, 200, { ...list, often: usage.oftenOpened(keys) })
    }
    const done = r => (broadcast('pinned'), json(res, 200, r))
    if (!a && method === 'POST') {
      const body = await readBody(req)
      if (body.note) notes.resolveNote(cfg, body.note)
      counted('quick.pin')
      return done(pinned.addPin(body))
    }
    if (a && b === 'open' && method === 'POST') {
      const r = pinned.openPin(a, (await readBody(req)).how)
      counted('quick.open')
      usage.recordOpen({ kind: r.kind, target: r.target, title: r.title, where: r.kind === 'note' ? 'cockpit' : 'outside' })
      return done(r)
    }
    if (a && !b && method === 'POST') return done(pinned.updatePin(a, await readBody(req)))
    if (a && b === 'remove' && method === 'POST') return done(pinned.removePin(a))
  }

  // Recently removed: what was taken off the board, 30 days, to put back as it was (Ctrl+K)
  if (area === 'removed') {
    const done = r => (broadcast('removed'), json(res, 200, r))
    if (!a && method === 'GET') return json(res, 200, removed.listRemoved(cfg))
    if (!a && method === 'POST') return done(removed.addRemoved(await readBody(req)))
    if (a && !b && method === 'GET') return json(res, 200, removed.getRemoved(cfg, a))
    if (a && b === 'drop' && method === 'POST') return done(removed.dropRemoved(a))
  }

  // Snippets: short things to copy; a secret's text only ever leaves through /text, on request
  if (area === 'snippets') {
    if (!a && method === 'GET') return json(res, 200, snippets.listSnippets())
    if (!a && method === 'POST') {
      const body = await readBody(req)
      counted('snippet.add')
      return json(res, 200, await snippets.addSnippet({ text: body.text, title: body.title, secret: body.secret, language: body.language, keep: body.keep, from: 'you' }))
    }
    if (a && b === 'text' && method === 'GET') return json(res, 200, { text: await snippets.snippetText(a) })
    if (a && !b && method === 'POST') return json(res, 200, await snippets.updateSnippet(a, await readBody(req)))
    if (a && b === 'remove' && method === 'POST') return json(res, 200, snippets.removeSnippet(a))
    if (a && b === 'copy' && method === 'POST') {
      counted('snippet.copy')
      return json(res, 200, await snippets.copySnippet(a))
    }
  }

  if (area === 'usage' && method === 'POST') {
    const body = await readBody(req)
    // read in Cockpit (a card or note full screen): counted only
    if (!a) {
      countCockpitOpen(cfg, body)
      broadcast('pinned')
      return json(res, 200, { ok: true })
    }
    const t = usage.thing(String(body.key || ''))
    if (a === 'hide') {
      usage.hide(body.key)
      broadcast('pinned')
      return json(res, 200, { ok: true })
    }
    if (a === 'pin') {
      const p = pinned.addPin(t.kind === 'link' ? { url: t.target, title: t.title } : t.kind === 'note' ? { note: t.target, title: t.title } : { path: t.target, title: t.title })
      broadcast('pinned')
      return json(res, 200, p)
    }
    if (a === 'open') {
      counted('quick.open')
      // the way the user usually opens it: read in Cockpit, or in its own program / Explorer / the browser
      // how=outside: its own program / Explorer / the browser, whatever the user usually does
      const outside = body.how === 'outside' && t.kind !== 'note'
      if (t.kind === 'note') return json(res, 200, { expand: { type: 'note', ref: t.target } })
      if (!outside && (t.inCockpit || 0) > (t.outside || 0) && t.shownId && shown.validId(t.shownId)) {
        try {
          shown.getShown(t.shownId)
          return json(res, 200, { expand: { type: 'item', ref: t.shownId } })
        } catch {
          // the kept item is gone: open it outside instead
        }
      }
      if (t.kind === 'link') openUrl(t.target)
      else openOutside(t.target, 'default')
      usage.recordOpen({ kind: t.kind, target: t.target, title: t.title, where: 'outside' })
      broadcast('pinned')
      return json(res, 200, { opened: true })
    }
  }

  if (area === 'outputs') {
    if (!a && method === 'GET') return json(res, 200, outputs.listOutputs())
    if (a === 'clear' && method === 'POST') return json(res, 200, outputs.clearOutputs())
    if (a && !b && method === 'POST') return json(res, 200, outputs.updateOutputs(a, await readBody(req)))
  }

  if (area === 'changes' && method === 'GET') return json(res, 200, await changesFor(url.searchParams.get('group'), url.searchParams.get('item')))

  // A web link opened the way every other link on this PC opens: through Windows, so the default browser (or a
  // browser picker set as the default) decides where it goes.
  if (area === 'open-url' && method === 'POST') {
    const body = await readBody(req)
    let u
    try {
      u = new URL(String(body.url || ''))
    } catch {
      throw new UserError('Not a link')
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UserError('Only web links open this way')
    openUrl(u.href)
    try {
      const kept = shown.listShown().find(e => e.url === u.href || e.savedUrl === u.href)
      usage.recordOpen({ kind: 'link', target: u.href, title: kept?.title, where: 'outside', shownId: kept?.id })
    } catch {
      // counting is best effort
    }
    return json(res, 200, { ok: true })
  }

  if (area === 'run') {
    if (!a && method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, runs.startRun({ groupId: body.group, index: body.index, shell: body.shell, cwd: body.cwd }))
    }
    if (a === 'info' && method === 'GET') {
      const { command, cwd } = runs.commandFor(url.searchParams.get('group'), url.searchParams.get('index'))
      return json(res, 200, { command, cwd, shell: runs.guessShell(command), shells: runs.shells() })
    }
    if (a === 'terminal' && method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, runs.openInTerminal({ groupId: body.group, index: body.index, shell: body.shell, cwd: body.cwd }))
    }
    if (a && !b && method === 'GET') return json(res, 200, runs.getRun(a, url.searchParams.get('from')))
    if (a && b === 'stop' && method === 'POST') return json(res, 200, runs.stopRun(a))
  }

  if (area === 'board') {
    // a card's times: when it came on the board, by whom, when it last changed (its file's time too)
    if (a === 'times' && method === 'GET')
      return json(res, 200, cardTimes(cfg, String(url.searchParams.get('id') || ''), c => {
        if (c.type === 'note') return notes.resolveNote(cfg, c.ref)
        if (c.type === 'table') return tables.resolveTable(cfg, c.ref)
        if (c.type === 'draft') return drafts.resolveDraft(cfg, c.ref)
        if (c.type === 'item') return shown.getShown(c.ref)?.path
      }))
    if (method === 'GET') {
      // (a window catching up with another's change isn't Cockpit being opened)
      if (url.searchParams.get('sync') !== '1') telemetry.count('app.open')
      return json(res, 200, hasBoard() ? readBoard() : welcomeBoard(cfg))
    }
    if (method === 'PUT') {
      const r = saveBoard(await readBody(req))
      if (r.conflict) return json(res, 409, { error: 'The board was changed in another window', board: r.board })
      // other windows take it up at once (the one that saved knows its own rev)
      broadcast('board', { rev: r.rev })
      // (a tour that came or changed: its audio made ahead, when that's on)
      tourVoice.autoMakeSoon()
      return json(res, 200, r)
    }
  }

  if (area === 'open' && method === 'POST') {
    const body = await readBody(req)
    if (body.kind === 'output') {
      const item = outputs.outputTarget(body.id, body.index)
      if (item.kind === 'link') throw new UserError('Links open in the browser')
      openOutside(item.target, howToOpen(cfg, body.how))
      if (!body.how || body.how === 'default') countOutsideOpen(cfg, body, item.target)
      return json(res, 200, { ok: true })
    }
    const how = howToOpen(cfg, body.how)
    const target = resolveOpenTarget(cfg, body)
    openOutside(target, body.kind === 'notes-folder' ? 'default' : how)
    if (how === 'default') countOutsideOpen(cfg, body, target)
    return json(res, 200, { ok: true })
  }

  if (area === 'notes') {
    if (!a && method === 'GET') {
      notes.ensureNotes(cfg)
      return json(res, 200, { root: notes.notesRoot(cfg), notes: notes.listNotes(cfg), today: notes.journalPath() })
    }
    if (a === 'file' && method === 'GET') return json(res, 200, notes.readNote(cfg, url.searchParams.get('p')))
    if (a === 'file' && method === 'PUT') {
      const body = await readBody(req)
      return json(res, 200, notes.writeNote(cfg, body.path, body.text, body.baseMtime))
    }
    if (a === 'new' && method === 'POST') {
      const body = await readBody(req)
      const kind = ['journal', 'draft', 'note', 'sticky'].includes(body.kind) ? body.kind : 'note'
      if (kind === 'sticky') counted('sticky.new')
      if (kind === 'journal') counted('journal.open')
      return json(res, 200, { path: notes.newNote(cfg, kind, body.title, new Date(), typeof body.text === 'string' ? body.text : '') })
    }
    // a thought goes into today's journal, which a nightly job can sort (thoughts and the journal are one)
    if (a === 'thought' && method === 'POST') return json(res, 200, notes.appendJournal(cfg, (await readBody(req)).text))
    if (a === 'append' && method === 'POST') return json(res, 200, notes.appendJournal(cfg, (await readBody(req)).text))
    if (a === 'archive' && method === 'POST') return json(res, 200, notes.archiveNote(cfg, (await readBody(req)).path))
    if (a === 'title' && method === 'POST') {
      const body = await readBody(req)
      const r = notes.setTitle(cfg, body.path, body.title)
      if (r.title) counted('note.title')
      broadcast('notes', { path: body.path })
      return json(res, 200, r)
    }
    // passages Claude marked in a note (its walk-through), or none to take them away
    if (a === 'marks' && method === 'POST') {
      const body = await readBody(req)
      const r = notes.setNoteMarks(cfg, body.path, body.marks, body.add === true)
      broadcast('notes', { path: body.path })
      return json(res, 200, r)
    }
    if (a === 'discard' && method === 'POST') return json(res, 200, notes.discardEmpty(cfg, (await readBody(req)).path))
    if (a === 'asset' && method === 'GET') {
      return sendFile(req, res, notes.resolveNote(cfg, url.searchParams.get('p'), { anyExt: true }), { 'Content-Security-Policy': 'sandbox' })
    }
  }

  if (area === 'journal') {
    if (a === 'status' && method === 'GET') return json(res, 200, journalSync.status(cfg))
    if (a === 'sync' && method === 'POST') {
      const body = await readBody(req)
      if (!journalSync.enabled(cfg)) throw new UserError('The journal sync with Kokoro is not set up')
      // "when I open the journal": only if the last sync is a while ago
      const st = journalSync.status(cfg)
      if (body.ifOlder && Date.now() - st.lastSync < journalSync.PULL_ON_OPEN) return json(res, 200, { ...st, skipped: true })
      const r = await syncJournal(cfg, body.ifOlder ? 'opened' : 'asked')
      return json(res, 200, { ...journalSync.status(cfg), result: r })
    }
  }

  if (area === 'trackers' && method === 'GET') return json(res, 200, readTrackers(cfg))
  // taken off the list: no longer read, and not added back by a chat or the scan
  if (area === 'trackers' && a === 'remove' && method === 'POST') {
    const file = String((await readBody(req)).file || '')
    if (!file) throw new UserError('Which tracker?')
    const key = p => path.resolve(String(p)).toLowerCase()
    saveConfig({ trackers: cfg.trackers.filter(t => key(t) !== key(file) && key(t) !== key(path.dirname(file))), hiddenTrackers: [...cfg.hiddenTrackers.filter(t => key(t) !== key(file)), file] })
    broadcast('trackers')
    return json(res, 200, readTrackers(loadConfig()))
  }

  if (area === 'todoist') {
    if (!a && method === 'GET') {
      try {
        return json(res, 200, await todoist.todayTasks(cfg.todoistToken, { force: url.searchParams.get('force') === '1' }))
      } catch (e) {
        return json(res, 200, { configured: Boolean(cfg.todoistToken), tasks: [], error: e instanceof UserError ? e.message : 'Could not reach Todoist' })
      }
    }
    if (a === 'close' && method === 'POST') {
      await todoist.closeTask(cfg.todoistToken, (await readBody(req)).id)
      return json(res, 200, { ok: true })
    }
    if (a === 'add' && method === 'POST') {
      const task = await todoist.quickAdd(cfg.todoistToken, (await readBody(req)).text)
      broadcast('tasks')
      return json(res, 200, { ok: true, task })
    }
    if (a === 'rename' && method === 'POST') {
      const body = await readBody(req)
      await todoist.renameTask(cfg.todoistToken, body.id, body.content)
      return json(res, 200, { ok: true })
    }
    if (a === 'delete' && method === 'POST') {
      await todoist.deleteTask(cfg.todoistToken, (await readBody(req)).id)
      return json(res, 200, { ok: true })
    }
  }

  // the Today card's own list, when Todoist isn't connected
  // questions an agent leaves on the board, each with its guess; the person answers when they like
  if (area === 'questions') {
    if (!a && method === 'GET') return json(res, 200, questions.listQuestions())
    if (!a && method === 'POST') {
      const body = await readBody(req)
      // (label and chat: whose call asked it, as the window says, so the answer goes back to that chat)
      const q = questions.askQuestion({ question: body.question, guess: body.guess, about: body.about, choices: body.choices, by: body.by, kind: body.kind, space: body.space, label: body.label, chat: body.chat })
      broadcast('questions', { id: q.id })
      return json(res, 200, q)
    }
    if (a && !b && method === 'POST') {
      const body = await readBody(req)
      const q = questions.answerQuestion(a, body.answer)
      broadcast('questions', { id: a })
      // (answered before and changed since: the earlier Do it or Don't, if its chat hasn't had it, is not sent too)
      mail.dropForListener(p => p.ping?.approval?.id === a)
      // Approve on the board: the person's Do it or Don't goes straight to the chats listening (no Tell Claude needed)
      if (q.kind === 'proposal' && q.answeredAt) {
        const yes = q.answer === questions.PROPOSAL_CHOICES[0]
        const ping = {
          text: yes
            ? `On the board, the user said Do it to your plan: "${q.question}". Go ahead with that change on the board, and only that.`
            : `On the board, the user said Don't to your plan: "${q.question}". Leave it as it is.`,
          at: new Date().toISOString(),
          ...(q.about ? { about: q.about } : {}),
          approval: { id: q.id, plan: q.question, answer: yes ? 'do it' : "don't" },
        }
        // to the agent that proposed it (all listeners only when that isn't known)
        const back = handBack({ label: q.label || '', chat: q.chat || '' }, ping)
        if (back.how !== 'waiting') approvalTold(q.id, back.to.join(', ') || 'its chat')
        logAgentCall({ agent: 'You', tool: 'ping', kind: yes ? 'approved' : 'turnedDown', subject: q.question, to: back.to, what: `${yes ? 'approved' : 'turned down'} "${q.question.slice(0, 60)}" for ${back.to.join(', ') || 'no one listening (waits for them)'}` })
      } else if (q.answeredAt && !openOfAsker(q).length) {
        // the last of that chat's questions answered: they all go to it as one message (each one alone woke it once
        // per answer, a turn each); while some are still open they wait, or go with Send answers now
        const told = sendAnswers(q)
        if (told.length) return json(res, 200, questions.listQuestions().find(x => x.id === a) ?? q)
      }
      return json(res, 200, q)
    }
    // Send answers now: the answers this question's chat has waiting go to it, though it still has questions open
    if (a && b === 'send' && method === 'POST') {
      const q = questions.listQuestions().find(x => x.id === a)
      if (!q) return json(res, 404, { error: 'That question is gone' })
      const told = sendAnswers(q)
      return json(res, 200, { sent: told.length, to: told })
    }
    if (a && b === 'remove' && method === 'POST') {
      const r = questions.removeQuestion(a)
      mail.dropForListener(p => p.ping?.approval?.id === a)
      broadcast('questions', { id: a })
      return json(res, 200, r)
    }
  }
  // comments on cards: a thread per card, the user's and Claude's
  if (area === 'comments') {
    if (!a && method === 'GET') return json(res, 200, comments.listComments())
    if (!a && method === 'POST') {
      const body = await readBody(req)
      const c = comments.addComment({ card: body.card, text: body.text, by: body.by, toClaude: body.toClaude === true, quote: body.quote })
      broadcast('comments', { card: body.card, by: c.by, text: c.text, ...(c.to ? { to: c.to } : {}), ...(c.quote ? { quote: c.quote } : {}) })
      return json(res, 200, c)
    }
    if (a && b === 'edit' && method === 'POST') {
      const c = comments.editComment(a, (await readBody(req)).text)
      broadcast('comments', {})
      return json(res, 200, c)
    }
    if (a && b === 'remove' && method === 'POST') {
      const r = comments.removeComment(a)
      broadcast('comments', {})
      return json(res, 200, r)
    }
    if (a && b === 'restore' && method === 'POST') {
      const c = comments.restoreComment(a)
      broadcast('comments', {})
      return json(res, 200, c)
    }
  }

  // the cloud space (an extra): its connection, and a round of sync both ways while it's shown
  if (area === 'cloud') {
    if (!a && method === 'GET') return json(res, 200, cloud.status())
    if (a === 'setup' && method === 'POST') {
      cloud.setup((await readBody(req)).host)
      // tried at once, so the panel says whether it works rather than a toast that hopes so
      const check = await cloud.check()
      return json(res, 200, { ...cloud.status(), check })
    }
    if (a === 'check' && method === 'POST') return json(res, 200, { ...cloud.status(), check: await cloud.check() })
    if (a === 'sync' && method === 'POST') {
      if (!cfg.extras?.cloud) throw new UserError('The cloud space is off (Settings > Add-ons)')
      const body = await readBody(req)
      const r = await cloud.sync(cfg, body.nodes, { links: Array.isArray(body.links) ? body.links : undefined, drawings: Array.isArray(body.drawings) ? body.drawings : undefined, space: typeof body.space === 'string' ? body.space : undefined, emptied: body.emptied === true, got: Array.isArray(body.got) ? body.got.filter(x => typeof x === 'string').slice(0, 4000) : [], took: typeof body.took === 'string' ? body.took : undefined })
      // the files written here are read again by their cards
      for (const p of r.written) {
        if (/^[a-z0-9]{6,12}-[0-9a-f]{16}$/.test(p)) broadcast('shown', { id: p })
        else if (p.startsWith('messages/')) broadcast('drafts', { path: p })
        else if (p.startsWith('study/')) broadcast('study', { path: p })
        else broadcast(p.startsWith('tables/') ? 'tables' : 'notes', { path: p })
      }
      if (r.changed?.comments) broadcast('comments', {})
      if (r.changed?.questions) broadcast('questions', {})
      return json(res, 200, r)
    }
  }
  // boards on the phone: the user's server they're copied to (phone.js). Which boards go is on the board itself (phone)
  if (area === 'phone') {
    // (where the boards go is the user's to say: never a tool an agent runs, so a change must come from the page itself)
    // (looking whether the server is ready changes nothing of that: scripts/phone-setup.mjs asks for it when it's done)
    if (method !== 'GET' && a !== 'check' && req.headers['sec-fetch-site'] !== 'same-origin') throw new UserError("Only Cockpit's own window can change where your boards go", 403)
    if (!a && method === 'GET') return json(res, 200, phone.status())
    if (a === 'setup' && method === 'POST') {
      phone.setup((await readBody(req)).host)
      return json(res, 200, await phone.check())
    }
    if (a === 'check' && method === 'POST') return json(res, 200, await phone.check())
    // a terminal window that sends the setup to the server and runs it there: the user types their password, and that's all
    if (a === 'run' && method === 'POST') {
      if (!phone.status().setup) throw new UserError('Connect your server first')
      return json(res, 200, runs.openOwnScript(appPath('scripts', 'phone-setup.mjs'), { env: { COCKPIT_PORT: String(PORT), COCKPIT_DATA: DATA_DIR } }))
    }
    if (a === 'code' && method === 'POST') return json(res, 200, phone.useCode((await readBody(req)).code))
    if (a === 'remove' && method === 'POST') return json(res, 200, phone.takeOff((await readBody(req)).id))
    if (a === 'forget' && method === 'POST') return json(res, 200, await phone.forget({ anyway: (await readBody(req)).anyway === true }))
  }
  // the connection to Claude Code (Settings > Claude Code): whether it's there, and making it
  // the other agents (Codex, Gemini CLI, Antigravity, Cursor…): Cockpit's board tools in each, connected from Settings
  // chats with coding agents (the floating chat): only Cockpit's own page may start or steer one, never a tool an
  // agent runs (an agent starting agents), so a change must come from the page itself (Sec-Fetch-Site: same-origin)
  if (area === 'chats') {
    if (method !== 'GET' && req.headers['sec-fetch-site'] !== 'same-origin') throw new UserError("Only Cockpit's own window can start or steer a chat", 403)
    if (!a && method === 'GET') return json(res, 200, chats.listChats())
    if (a === 'agents' && method === 'GET') return json(res, 200, await chats.agentStatus({ fresh: url.searchParams.has('fresh') }))
    if (a === 'models' && method === 'GET') return json(res, 200, chats.chatModels())
    if (a === 'folder' && method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, await pickFolder({ at: String(body.at || ''), ...(body.title ? { title: String(body.title) } : {}) }))
    }
    if (a === 'folder' && method === 'GET') return json(res, 200, { default: chats.chatFolder() })
    if (!a && method === 'POST') return json(res, 200, await chats.startChat(await readBody(req)))
    if (a && !b && method === 'GET') return json(res, 200, chats.readChat(a))
    if (a && b === 'send' && method === 'POST') return json(res, 200, await chats.sendToChat(a, await readBody(req)))
    if (a && b === 'stop' && method === 'POST') return json(res, 200, chats.stopChat(a))
  }
  if (area === 'harnesses') {
    if (!a && method === 'GET') return json(res, 200, harnessStatus())
    if (a && b === 'connect' && method === 'POST') return json(res, 200, connectHarness(a))
    if (a && b === 'disconnect' && method === 'POST') return json(res, 200, disconnectHarness(a))
  }

  if (area === 'claude-link') {
    if (!a && method === 'GET') return json(res, 200, await claudeLink())
    if (a === 'connect' && method === 'POST') return json(res, 200, await connectClaude())
  }

  // extras: the offline dictionary, and tables (.csv files in the notes folder)
  if (area === 'dictionary' && method === 'GET') {
    if (a === 'suggest') return json(res, 200, dictionary.suggest(url.searchParams.get('q')))
    if (a === 'info') return json(res, 200, dictionary.dictionaryInfo())
    if (!a) {
      const r = dictionary.lookup(url.searchParams.get('word'))
      counted('dictionary.lookup')
      return json(res, 200, r)
    }
  }
  // a page Claude writes for the board (a checklist, a calculator…): kept in the notes folder, then shown like a file
  if (area === 'pages' && !a && method === 'POST') {
    const body = await readBody(req)
    const file = pages.savePage(cfg, body.title, body.html)
    // kept under its title (showing it then finds this entry by its path)
    const made = shown.addShown({ path: file, title: String(body.title || '').trim().slice(0, 200) || undefined, from: 'Claude' })
    // the chat that made it: the page's Send goes back to that chat only
    if (body.by && typeof body.by === 'object') shown.updateShown(made.id, { madeFor: { label: body.by.label, chat: body.by.chat } })
    return json(res, 200, { path: file })
  }
  // a page Claude made, written anew in place (or added to): its card draws it again from the file
  if (area === 'pages' && !a && method === 'PUT') {
    const body = await readBody(req)
    let was = ''
    const file = pages.rewritePage(cfg, String(body.path || ''), body.html, { append: body.append === true, whole: body.whole === true, was: t => (was = t) })
    // what the old page showed goes (its typed boxes stay): read() gives the new one, and its card draws it again now
    const entry = shown.listShown().find(e => e.path && path.resolve(e.path) === path.resolve(file))
    if (entry) {
      if (entry.pageState?.shown !== undefined) {
        const { shown: _old, ...kept } = entry.pageState
        shown.updateShown(entry.id, { pageState: Object.keys(kept).length ? kept : null })
      }
      broadcast('shown', { id: entry.id })
      broadcast('page-rewritten', { id: entry.id })
    }
    // (what it held before, so the toast's Undo can put it back; only when it was written anew)
    return json(res, 200, { path: file, ...(body.append === true ? {} : { was }) })
  }
  if (area === 'tables') {
    if (!a && method === 'GET') return json(res, 200, tables.readTable(cfg, url.searchParams.get('p')))
    if (!a && method === 'PUT') {
      const body = await readBody(req)
      const r = tables.writeTable(cfg, body.path, body.rows, body.baseMtime, body.meta)
      broadcast('tables', { path: r.path, by: body.by === 'Claude' ? 'Claude' : 'you' })
      return json(res, 200, r)
    }
    if (a === 'new' && method === 'POST') {
      const body = await readBody(req)
      counted('table.new')
      const t = tables.newTable(cfg, body.title, body.rows)
      broadcast('tables', { path: t.path })
      return json(res, 200, t)
    }
    if (a === 'list' && method === 'GET') return json(res, 200, tables.listTables(cfg))
    if (a === 'discard' && method === 'POST') {
      const body = await readBody(req)
      const r = tables.discardEmpty(cfg, body.path)
      if (r.discarded) broadcast('tables', { path: body.path, gone: true })
      return json(res, 200, r)
    }
    if (a === 'archive' && method === 'POST') {
      const body = await readBody(req)
      const r = tables.archiveTable(cfg, body.path)
      broadcast('tables', { path: body.path, gone: true })
      return json(res, 200, r)
    }
    if (a === 'rename' && method === 'POST') {
      const body = await readBody(req)
      const r = tables.renameTable(cfg, body.path, body.title)
      broadcast('tables', { path: body.path, to: r.path })
      return json(res, 200, r)
    }
  }

  // a study deck (flashcards and quiz questions, with how the person did): a .json in the notes folder's study/
  if (area === 'study') {
    if (!a && method === 'GET') return json(res, 200, study.readDeck(cfg, url.searchParams.get('p')))
    if (!a && method === 'PUT') {
      const body = await readBody(req)
      const d = study.saveDeck(cfg, body.path, body)
      broadcast('study', { path: d.path })
      return json(res, 200, d)
    }
    if (a === 'new' && method === 'POST') {
      const body = await readBody(req)
      counted('study.new')
      const d = study.newDeck(cfg, body.title, body.cards)
      broadcast('study', { path: d.path })
      return json(res, 200, d)
    }
    if (a === 'list' && method === 'GET') return json(res, 200, study.listDecks(cfg))
    if (a === 'cards' && method === 'POST') {
      const body = await readBody(req)
      const d = study.addCards(cfg, body.path, body.cards)
      broadcast('study', { path: d.path })
      return json(res, 200, d)
    }
    if (a === 'result' && method === 'POST') {
      const body = await readBody(req)
      const d = study.recordResult(cfg, body.path, body.id, body.right === true, body.answer)
      broadcast('study', { path: d.path })
      return json(res, 200, d)
    }
    if (a === 'reset' && method === 'POST') {
      const body = await readBody(req)
      const d = study.resetResults(cfg, body.path)
      broadcast('study', { path: d.path, reset: true })
      return json(res, 200, d)
    }
    if (a === 'archive' && method === 'POST') {
      const body = await readBody(req)
      const r = study.archiveDeck(cfg, body.path)
      broadcast('study', { path: body.path, gone: true })
      return json(res, 200, r)
    }
  }

  // a draft (an email or a message) the user and Claude write together: a .json in the notes folder's messages/
  if (area === 'drafts') {
    if (!a && method === 'GET') return json(res, 200, drafts.readDraft(cfg, url.searchParams.get('p')))
    if (a === 'list' && method === 'GET') return json(res, 200, drafts.listDrafts(cfg))
    // the user's edit (only the fields given)
    if (!a && method === 'PUT') {
      const body = await readBody(req)
      const d = drafts.saveDraft(cfg, body.path, body)
      broadcast('drafts', { path: d.path, rev: d.rev })
      return json(res, 200, d)
    }
    if (a === 'new' && method === 'POST') {
      const body = await readBody(req)
      counted('draft.new')
      const d = drafts.newDraft(cfg, body)
      broadcast('drafts', { path: d.path, rev: d.rev })
      return json(res, 200, d)
    }
    // Claude's change, made only on the text it last read (read)
    if (a === 'claude' && method === 'POST') {
      const body = await readBody(req)
      const d = drafts.claudeChange(cfg, body.path, body.change || {}, body.read)
      broadcast('drafts', { path: d.path, rev: d.rev, by: 'claude' })
      return json(res, 200, d)
    }
    // Keep or Undo Claude's marked change
    if ((a === 'keep' || a === 'undo') && method === 'POST') {
      const body = await readBody(req)
      const d = drafts.settleChange(cfg, body.path, a === 'undo')
      broadcast('drafts', { path: d.path, rev: d.rev })
      return json(res, 200, d)
    }
    // Check it: to the chat that made the draft (a Cockpit chat starts its turn; another hears it through its
    // listener, or with its next board call)
    if (a === 'check' && method === 'POST') {
      const body = await readBody(req)
      counted('draft.check')
      const d = drafts.askCheck(cfg, body.path, body.note)
      broadcast('drafts', { path: d.path, rev: d.rev })
      return json(res, 200, checkDraft(d))
    }
    if (a === 'archive' && method === 'POST') {
      const body = await readBody(req)
      const r = drafts.archiveDraft(cfg, body.path)
      broadcast('drafts', { path: body.path, gone: true })
      return json(res, 200, r)
    }
  }

  if (area === 'tasks') {
    if (!a && method === 'GET') return json(res, 200, tasks.listTasks())
    if (!a && method === 'POST') {
      const body = await readBody(req)
      const t = tasks.addTask(body.content, body.id)
      // (a Today card open in another place, or added to from Ctrl+K, shows it at once)
      broadcast('tasks')
      return json(res, 200, t)
    }
    if (a && !b && method === 'POST') return json(res, 200, tasks.updateTask(a, await readBody(req)))
    if (a && b === 'remove' && method === 'POST') return json(res, 200, tasks.removeTask(a))
  }

  if (area === 'folder' && method === 'GET') return json(res, 200, folders.listFolder(url.searchParams.get('path')))

  // Ctrl+K: words inside notes and kept files, each with the line they're in
  if (area === 'search' && !a && method === 'GET') return json(res, 200, searchInside(cfg, url.searchParams.get('q')))

  return json(res, 404, { error: 'No such API' })
}

// ---- pages -------------------------------------------------------------------------------------------------

const NOT_BUILT = `<!doctype html><meta charset="utf-8"><title>Cockpit</title><body style="font:16px system-ui;padding:40px">
<h1>Cockpit isn't built yet</h1><p>Run <code>npm run build</code> in the cockpit folder, then reload.</p></body>`

const OTHER_ACCOUNT = `<!doctype html><meta charset="utf-8"><title>Cockpit</title><body style="font:16px system-ui;padding:40px">
<h1>This Cockpit belongs to another account</h1><p>Each account on this computer has its own Cockpit, with its own boards. Open Cockpit while signed in to your own account.</p></body>`

async function serveStatic(req, res, url) {
  if (!checkHost(req, PORT)) return send(res, 421, 'Misdirected request', { 'Content-Type': 'text/plain' })
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, '')
  if (!fs.existsSync(path.join(DIST, 'index.html'))) return send(res, 503, NOT_BUILT, { 'Content-Type': 'text/html; charset=utf-8' })
  let p = '/'
  try {
    p = decodeURIComponent(url.pathname)
  } catch {
    return send(res, 400, '')
  }
  // /share is where Windows' Share sends a page (the app's share target). Only a share or a typed address may
  // land there with something to save; a link from another website goes to the plain board instead.
  if (p === '/share' && url.search) {
    const site = req.headers['sec-fetch-site']
    if (site && site !== 'none' && site !== 'same-origin') return send(res, 303, '', { Location: '/' })
  }
  let file = path.resolve(DIST, `.${p === '/' ? '/index.html' : p}`)
  const exists = within(DIST, file) && fs.existsSync(file) && fs.statSync(file).isFile()
  if (!exists) {
    if (path.extname(p)) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' })
    file = path.join(DIST, 'index.html')
  }
  const name = path.basename(file)
  // the board's page is where a window signs in: it gets its cookie here, before it asks the API anything
  if (name.endsWith('.html') && !(await admit(req, res, PORT))) return send(res, 403, OTHER_ACCOUNT, { 'Content-Type': 'text/html; charset=utf-8' })
  const headers = {
    'Cache-Control': p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...(name.endsWith('.html') ? { 'Content-Security-Policy': APP_CSP } : {}),
    ...(name === 'manifest.webmanifest' ? { 'Content-Type': 'application/manifest+json' } : {}),
  }
  sendFile(req, res, file, headers)
}

async function handle(req, res) {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`)
  try {
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return await api(req, res, url)
    return await serveStatic(req, res, url)
  } catch (err) {
    const status = err?.status || 500
    if (status >= 500) {
      log(`error ${req.method} ${url.pathname}: ${err?.stack || err}`)
      counted('err.server')
    }
    if (!res.headersSent) json(res, status, { error: err instanceof UserError || status < 500 ? err.message : 'Something went wrong (see server.log in ~/.cockpit)' })
    else res.end()
  }
}

function isCockpitRunning(timeout = 1000) {
  return new Promise(resolve => {
    const req = http.get({ host: HOST, port: PORT, path: '/api/health', timeout, headers: { host: `${HOST}:${PORT}` } }, r => {
      let body = ''
      r.on('data', c => (body += c))
      r.on('end', () => resolve(body.includes('"app":"cockpit"')))
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
  })
}

let lastRequest = ''

export function start() {
  chats.onChatChange(c => {
    broadcast('chat', c)
    chatTurnEnded(c)
  })
  rotateLog()
  settleJournalExtra()
  try {
    settleFence()
  } catch (e) {
    log(`fence: ${e.message}`)
  }
  settleHooks().then(fixed => fixed && log("Claude Code: added the hooks this version brings"), e => log(`Claude Code hooks: ${e.message}`))
  const cfg = loadConfig()
  notes.ensureNotes(cfg)
  startWatchers(cfg)
  startJournalSync()
  startTelemetry()
  startUpdateChecks()
  startImageTidy()
  phone.start({ onChange: () => broadcast('phone'), waiting: () => pendingOpens.filter(d => d.id && d.from) })
  // what waited for a chat's turn to end when Cockpit stopped: that turn is over, so the chat is started on it now
  setTimeout(() => mail.chatsToWake().forEach(startWaiting), 2000).unref()
  // secrets: unlock their key in the background now, so the first copy is instant; drop expired ones hourly
  snippets.warmKey().catch(e => log(`snippets: ${e.message}`))
  // the API's key, for Claude's tools and hooks to read (access.js)
  apiKey()
  setInterval(() => {
    if (snippets.sweep()) broadcast('snippets', { added: [] })
  }, 3600_000).unref()
  const server = http.createServer((req, res) => {
    lastRequest = `${req.method} ${String(req.url).split('?')[0]}`
    stalls.request(lastRequest)
    handle(req, res)
  })
  const stalls = watchStalls(LOG)
  // the server stuck (its one thread busy, so nothing answers): said in the log with what it was last asked, so the
  // cause can be found (18 Dec 2026: stuck for 20 minutes, with nothing to say why). Said by the watcher while it is
  // stuck (it may never come back), and here how long it was, once it has
  let tick = Date.now()
  setInterval(() => {
    const lag = Date.now() - tick - 1000
    if (lag > 3000) log(`The server was stuck for ${(lag / 1000).toFixed(1)} s (last request: ${lastRequest || 'none'})`)
    tick = Date.now()
  }, 1000).unref()
  let tookOver = false
  server.on('error', async err => {
    if (err.code === 'EADDRINUSE') {
      if (await isCockpitRunning()) {
        log('Cockpit is already running; this copy exits.')
        process.exit(0)
      }
      // an earlier copy of this Cockpit holding the port without answering is stuck: given 15 s more (it may only be
      // busy), it is stopped and this copy takes over. Anything else on the port is left alone.
      const held = tookOver ? null : await holderOf(PORT)
      if (held && isSameServer(held.cmd, fileURLToPath(import.meta.url))) {
        const since = Date.now()
        for (let i = 0; i < 3; i++) {
          await new Promise(r => setTimeout(r, 2000))
          if (await isCockpitRunning(3000)) {
            log('Cockpit is already running (it was slow to answer); this copy exits.')
            process.exit(0)
          }
        }
        log(`An earlier Cockpit (pid ${held.pid}) holds port ${PORT} but hasn't answered in ${Math.round((Date.now() - since) / 1000) + 1} s: stopping it and taking over.`)
        counted('err.stuck')
        try {
          process.kill(held.pid)
        } catch (e) {
          log(`Couldn't stop it: ${e.message}`)
        }
        tookOver = true
        await new Promise(r => setTimeout(r, 1500))
        return server.listen(PORT, HOST)
      }
      log(`Port ${PORT} is taken by another program.`)
      process.exit(1)
    }
    log(`server error: ${err.stack || err}`)
    process.exit(1)
  })
  server.listen(PORT, HOST, () => {
    log(`Cockpit ${VERSION} on http://${HOST}:${PORT} (pid ${process.pid})`)
    // which agents are installed and signed in, looked up now, behind the scenes: the orb asks as the page opens
    setTimeout(() => void chats.agentStatus().catch(() => {}), 500).unref()
    // the voice pack: an earlier one, chosen before, is brought up to date by itself (its voices aren't fetched again);
    // then, with Make tour audio ahead on, the tours' audio missing is asked for
    setTimeout(() => {
      if (voicepack.status().older) voicepack.download({ log, onReady: tourVoice.autoMake })
      else tourVoice.autoMake()
    }, 15_000).unref()
  })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) start()

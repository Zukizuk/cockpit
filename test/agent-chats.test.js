// Chats with coding agents (server/lib/agent-chats.js): finding the installed CLIs behind their launchers, a chat's
// turns (streamed, saved, followed up, stopped), and the line each tool call becomes. The agents are stand-ins here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-chats-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, '.cockpit')
const c = await import('../server/lib/agent-chats.js')
const write = (file, text = '') => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text), file)
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise(r => setTimeout(r, 20))
  }
  return false
}

test('codex: the binary behind npm\'s launcher, found as the launcher finds it; a native one is itself', () => {
  // Windows: <prefix>\codex.cmd, <prefix>\node_modules\@openai\codex, its platform package nested under it
  const prefix = path.join(T, 'npm')
  const cmd = write(path.join(prefix, 'codex.cmd'), '@echo off')
  write(path.join(prefix, 'node_modules', '@openai', 'codex', 'package.json'), '{"name":"@openai/codex"}')
  const nested = path.join(prefix, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64')
  write(path.join(nested, 'package.json'), '{"name":"@openai/codex-win32-x64"}')
  const exe = write(path.join(nested, 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'), 'MZ')
  assert.equal(c.codexBinary([cmd], { platform: 'win32', arch: 'x64' }), fs.realpathSync(exe))

  // an older layout: the binary in the package's own vendor folder
  const old = path.join(T, 'old')
  const oldCmd = write(path.join(old, 'codex.cmd'), '@echo off')
  write(path.join(old, 'node_modules', '@openai', 'codex', 'package.json'), '{}')
  const oldExe = write(path.join(old, 'node_modules', '@openai', 'codex', 'vendor', 'x86_64-pc-windows-msvc', 'codex', 'codex.exe'), 'MZ')
  assert.equal(c.codexBinary([oldCmd], { platform: 'win32', arch: 'x64' }), fs.realpathSync(oldExe))

  const native = write(path.join(T, 'bin', 'codex.exe'), 'MZ')
  assert.equal(c.codexBinary([native], { platform: 'win32', arch: 'x64' }), fs.realpathSync(native))
  assert.equal(c.codexBinary([path.join(T, 'nowhere', 'codex.cmd')], { platform: 'win32', arch: 'x64' }), '', 'nothing there')
})

test("claude: the native binary as it is; npm's launcher looked through to its cli.js", () => {
  const native = write(path.join(T, 'local', 'claude.exe'), 'MZ')
  assert.equal(c.claudeExecutable([native]), fs.realpathSync(native))
  const prefix = path.join(T, 'npm2')
  const cmd = write(path.join(prefix, 'claude.cmd'), '@echo off')
  const js = write(path.join(prefix, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'), '')
  // (a Mac's temp folder is a link, /var to /private/var: the launcher is followed to where it really is)
  assert.equal(c.claudeExecutable([cmd]), path.join(fs.realpathSync(prefix), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'))
  assert.ok(fs.existsSync(js))
})

test("the CLIs run without what a Claude session that started Cockpit left in the environment", () => {
  const env = c.cleanEnv({ PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', ANTHROPIC_BASE_URL: 'http://proxy', HOME: '/h' })
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h' })
  assert.equal(c.cleanEnv({ ANTHROPIC_BASE_URL: 'http://mine' }).ANTHROPIC_BASE_URL, 'http://mine', "a person's own proxy stays when Cockpit wasn't started from a Claude session")
})

test('a tool call becomes one line: its name without the server, and the gist', () => {
  assert.equal(c.toolLine('mcp__cockpit__board_act', { steps: [{ ref: 'c3', action: 'tidy' }, { action: 'addSticky' }] }), 'board_act: tidy c3, addSticky')
  assert.equal(c.toolLine('Read', { file_path: 'C:/x/plan.md' }), 'Read: C:/x/plan.md')
  assert.equal(c.toolLine('Bash', { command: 'ls' }), 'Bash: ls')
  assert.equal(c.toolLine('mcp__cockpit__board_snapshot', {}), 'board_snapshot')
})

test('the note an agent gets: where it is, the board tools, read-only unless Can edit', () => {
  assert.match(c.chatNote({ space: 'Cloud', edit: false }), /"Cloud" space.*board tools.*not change them/s)
  assert.doesNotMatch(c.chatNote({ space: '', edit: true }), /not change them/)
})

test('a chat: started in a folder, streamed and saved; a follow-up carries on; Stop stops; a failure says why', async () => {
  const seen = []
  c.onChatChange(ch => seen.push(ch.state))
  const turns = []
  c.setDriver('codex', async ({ text, first, edit, session, signal, emit, setSession, done }) => {
    turns.push({ text, first, edit, session })
    setSession('thread-1')
    emit({ kind: 'tool', text: 'board_snapshot' })
    if (text === 'wait') await new Promise(r => signal.addEventListener('abort', r, { once: true }))
    else if (text === 'break') throw new Error('it broke')
    else {
      emit({ kind: 'text', text: `done: ${text}` })
      done()
    }
  })
  await assert.rejects(c.startChat({ agent: 'nobody', text: 'x' }), /Claude or Codex/)
  await assert.rejects(c.startChat({ agent: 'codex', cwd: path.join(T, 'missing'), text: 'x' }), /isn't a folder/)
  await assert.rejects(c.startChat({ agent: 'codex', cwd: T, text: '  ' }), /Type what you want/)

  const chat = await c.startChat({ agent: 'codex', cwd: T, text: 'line up the notes', space: 'Cloud' })
  assert.equal(chat.title, 'line up the notes')
  assert.ok(await until(() => c.readChat(chat.id).state === 'ready'))
  let saved = c.readChat(chat.id)
  assert.equal(saved.sessions.codex, 'thread-1')
  assert.equal(saved.turns.length, 1, 'each turn timed')
  assert.ok(saved.turns[0].done >= saved.turns[0].first, 'when it was done, after its first word')
  assert.deepEqual(saved.items.map(i => i.kind), ['you', 'tool', 'text'])
  assert.deepEqual(turns[0], { text: 'line up the notes', first: true, edit: false, session: '' })
  assert.ok(seen.includes('working') && seen.at(-1) === 'ready', 'the page is told as it goes')
  assert.equal(c.listChats()[0].last, 'done: line up the notes')

  // a follow-up: the same thread, Can edit now ticked
  await c.sendToChat(chat.id, { text: 'now tidy them', edit: true })
  assert.ok(await until(() => c.readChat(chat.id).state === 'ready'))
  assert.deepEqual(turns[1], { text: 'now tidy them', first: false, edit: true, session: 'thread-1' })

  // one turn at a time; Stop ends it and says so
  await c.sendToChat(chat.id, { text: 'wait' })
  await assert.rejects(c.sendToChat(chat.id, { text: 'again' }), /still working/)
  assert.deepEqual(c.stopChat(chat.id), { stopped: true })
  assert.ok(await until(() => c.readChat(chat.id).state === 'stopped'))
  assert.equal(c.readChat(chat.id).items.at(-1).text, 'Stopped')

  await c.sendToChat(chat.id, { text: 'break' })
  assert.ok(await until(() => c.readChat(chat.id).state === 'failed'))
  saved = c.readChat(chat.id)
  assert.equal(saved.error, 'it broke')
  assert.equal(saved.items.at(-1).kind, 'error')
  assert.throws(() => c.readChat('../../etc'), /No such chat/)
})

test('a chat that was working when Cockpit stopped says so when listed', () => {
  const id = 'abcdef123456'
  write(path.join(process.env.COCKPIT_DATA, 'chats', `${id}.json`), JSON.stringify({ id, agent: 'claude', cwd: T, title: 't', state: 'working', updatedAt: Date.now(), createdAt: Date.now(), items: [] }))
  const listed = c.listChats().find(x => x.id === id)
  assert.equal(listed.state, 'stopped')
  assert.equal(c.readChat(id).items.at(-1).text, 'Cockpit stopped while this was running')
})

test('one chat, either agent: each keeps its own session, and one joining is told the conversation so far', async () => {
  const got = {}
  for (const id of ['claude', 'codex'])
    c.setDriver(id, async ({ text, session, model, setSession, emit, done }) => {
      ;(got[id] ||= []).push({ text, session, model })
      setSession(`${id}-session`)
      emit({ kind: 'text', text: `${id} answers` })
      done()
    })
  const chat = await c.startChat({ agent: 'claude', model: 'sonnet', cwd: T, text: 'plan the week' })
  assert.ok(await until(() => c.readChat(chat.id).state === 'ready'))
  assert.deepEqual(got.claude[0], { text: 'plan the week', session: '', model: 'sonnet' }, 'a new chat: no handoff, the model picked')

  await c.sendToChat(chat.id, { text: 'Codex, check it', agent: 'codex' })
  assert.ok(await until(() => c.readChat(chat.id).state === 'ready'))
  assert.match(got.codex[0].text, /^Earlier in this chat[^]*User: plan the week[^]*Claude: claude answers[^]*---\n\nCodex, check it$/, 'Codex is told what came before')

  await c.sendToChat(chat.id, { text: 'back to you', agent: 'claude' })
  assert.ok(await until(() => c.readChat(chat.id).state === 'ready'))
  const back = got.claude[1]
  assert.equal(back.session, 'claude-session', "Claude carries on its own session")
  assert.equal(back.model, 'sonnet', 'and keeps its model')
  assert.match(back.text, /Codex, check it[^]*Codex: codex answers/, 'and hears only what it missed')
  assert.doesNotMatch(back.text, /plan the week/)
  const saved = c.readChat(chat.id)
  assert.deepEqual(saved.sessions, { claude: 'claude-session', codex: 'codex-session' })
  assert.deepEqual(saved.items.filter(i => i.kind === 'text').map(i => i.agent), ['claude', 'codex', 'claude'], 'who said what')
})

test('the handoff keeps the latest when the conversation is long', () => {
  const items = Array.from({ length: 50 }, (_, i) => ({ kind: i % 2 ? 'text' : 'you', agent: 'codex', text: `line ${i} ${'x'.repeat(400)}` }))
  const h = c.handoff(items, 'claude', 2000)
  assert.ok(h.length < 2200)
  assert.match(h, /line 49/)
  assert.doesNotMatch(h, /line 0 /)
  assert.equal(c.handoff([], 'claude'), '')
})

test('messages from before chats named their agent are handed over under that agent, not as "Agent"', async () => {
  const id = 'legacy0000aa'
  write(
    path.join(process.env.COCKPIT_DATA, 'chats', `${id}.json`),
    JSON.stringify({ id, agent: 'codex', cwd: T, title: 't', state: 'ready', session: 'old-codex', updatedAt: Date.now(), createdAt: Date.now(), items: [{ kind: 'you', text: 'what do you see?', at: 1 }, { kind: 'text', text: 'two notes', at: 2 }] }),
  )
  let told = ''
  c.setDriver('claude', async ({ text, done }) => {
    told = text
    done()
  })
  await c.sendToChat(id, { text: 'and you?', agent: 'claude' })
  assert.ok(await until(() => c.readChat(id).state === 'ready'))
  assert.match(told, /User: what do you see\?\n\nCodex: two notes/)
  assert.equal(c.readChat(id).sessions.codex, 'old-codex', "the older chat's session is kept as Codex's")
})

test("a turn whose process is still closing after it said it's done: the next waits for it, and Stop reaches it", async () => {
  let running = 0
  let overlapped = false
  let stoppedLate = false
  c.setDriver('codex', async ({ text, signal, emit, done }) => {
    running++
    if (running > 1) overlapped = true
    emit({ kind: 'text', text: `done: ${text}` })
    done()
    // the process takes a while to close after the turn is over (as Codex does)
    await new Promise(r => {
      const t = setTimeout(r, text === 'slow' ? 5000 : 300)
      signal.addEventListener('abort', () => (clearTimeout(t), (stoppedLate = true), r()), { once: true })
    })
    running--
  })
  const chat = await c.startChat({ agent: 'codex', cwd: T, text: 'first' })
  assert.ok(await until(() => c.readChat(chat.id).state === 'ready'), 'ready as soon as it said so')
  await c.sendToChat(chat.id, { text: 'second' })
  assert.ok(await until(() => c.readChat(chat.id).items.some(i => i.text === 'done: second')))
  assert.equal(overlapped, false, 'never two on one conversation')
  // a slow close: Stop ends it although the turn is over
  await c.sendToChat(chat.id, { text: 'slow' })
  assert.ok(await until(() => c.readChat(chat.id).items.some(i => i.text === 'done: slow')))
  c.stopChat(chat.id)
  assert.ok(await until(() => stoppedLate), 'stopped')
})

test('the sign-in check greys the orb only on a clear "not signed in"', () => {
  const r = (o) => ({ ok: true, out: '', err: '', unsure: false, ...o })
  assert.equal(c.claudeSignedIn(r({ out: '{"loggedIn": true}' }), false), true)
  assert.equal(c.claudeSignedIn(r({ ok: false, out: '{"loggedIn": false}' }), true), false)
  assert.equal(c.claudeSignedIn(r({ ok: false, err: 'Not logged in. Run claude auth login' }), true), false)
  assert.equal(c.claudeSignedIn(r({ out: 'Login method: Claude account' }), false), true)
  // a failed check that doesn't say signed out keeps what was known (an update in progress, a network blip)
  assert.equal(c.claudeSignedIn(r({ ok: false, err: 'EBUSY: resource busy' }), true), true)
  assert.equal(c.claudeSignedIn(r({ ok: false, unsure: true }), true), true)
  assert.equal(c.claudeSignedIn(r({ ok: false, out: 'garbage' }), true), true)
})

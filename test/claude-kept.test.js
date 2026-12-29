// The Claude a chat keeps running between its messages (server/lib/agent-chats.js), with the SDK stood in for: what
// happens when its process ends while it rests, when Stop is taken and the turn still doesn't end, and to a chat a
// restart left mid-turn.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-kept-'))
after(() => fs.rmSync(T, { recursive: true, force: true }))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
process.env.COCKPIT_STOP_WAIT = '300'
const c = await import('../server/lib/agent-chats.js')

const until = async (ok, ms = 4000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 20))) if (ok()) return true
  return false
}
/** A stand-in Claude: answers each message, until its process is ended (die). hang: never ends a turn. */
const started = []
function standIn({ prompt, options }) {
  const me = { resume: options.resume, heard: [], models: [], dead: false, hang: false, interrupts: 0 }
  started.push(me)
  let end
  const ended = new Promise(r => (end = r))
  me.die = () => ((me.dead = true), end())
  options.abortController.signal.addEventListener('abort', me.die)
  async function* out() {
    const input = prompt[Symbol.asyncIterator]()
    for (;;) {
      const next = await Promise.race([input.next(), ended])
      if (!next || next.done || me.dead) return
      const text = next.value.message.content
      me.heard.push(text)
      if (/hang/.test(text)) {
        yield { type: 'assistant', session_id: 's1', message: { content: [{ type: 'text', text: 'on it' }] } }
        await ended
        return
      }
      yield { type: 'assistant', session_id: 's1', message: { content: [{ type: 'text', text: `heard ${text}` }] } }
      yield { type: 'result', session_id: 's1' }
    }
  }
  const it = out()
  return {
    [Symbol.asyncIterator]: () => it,
    interrupt: async () => void me.interrupts++, // (taken, and nothing comes of it)
    setModel: async m => {
      if (me.dead) throw new Error('ProcessTransport is not ready for writing')
      me.models.push(m)
    },
  }
}
c.setClaudeQuery(standIn)
const said = id => c.readChat(id).items.filter(i => i.kind === 'text').map(i => i.text)
const over = id => until(() => c.readChat(id).state !== 'working')

test("a kept Claude whose process ended while it rested: the next message starts another, and isn't lost", async () => {
  const chat = await c.startChat({ agent: 'claude', cwd: T, text: 'one' })
  assert.ok(await over(chat.id))
  await c.sendToChat(chat.id, { text: 'two' })
  assert.ok(await over(chat.id))
  assert.equal(started.length, 1, 'the same one for both')
  started[0].die()
  await c.sendToChat(chat.id, { text: 'three' })
  assert.ok(await over(chat.id))
  assert.equal(c.readChat(chat.id).state, 'ready')
  assert.deepEqual(said(chat.id), ['heard one', 'heard two', 'heard three'])
  assert.equal(started.length, 2)
  assert.equal(started[1].resume, 's1', 'it carries the conversation on')

  // and with another model picked: it can't be told, so a new one starts with it
  started[1].die()
  await c.sendToChat(chat.id, { text: 'four', model: 'opus' })
  assert.ok(await over(chat.id))
  assert.equal(c.readChat(chat.id).state, 'ready')
  assert.equal(said(chat.id).at(-1), 'heard four')
  assert.equal(started.length, 3)
})

test("Stop that is taken, and the turn still doesn't end: the chat is stopped all the same", async () => {
  const chat = await c.startChat({ agent: 'claude', cwd: T, text: 'hang' })
  assert.ok(await until(() => c.readChat(chat.id).items.some(i => i.text === 'on it')))
  c.stopChat(chat.id)
  assert.ok(await over(chat.id), 'not working for good')
  assert.equal(c.readChat(chat.id).state, 'stopped')
  assert.equal(started.at(-1).interrupts, 1)
  await c.sendToChat(chat.id, { text: 'again' })
  assert.ok(await over(chat.id))
  assert.equal(said(chat.id).at(-1), 'heard again')
})

test('a chat a restart left mid-turn is stopped however it is asked for, and one that runs is not', async () => {
  const id = 'abcdef654321'
  fs.writeFileSync(path.join(process.env.COCKPIT_DATA, 'chats', `${id}.json`), JSON.stringify({ id, agent: 'claude', cwd: T, title: 't', state: 'working', updatedAt: 1, createdAt: 1, items: [] }))
  assert.equal(c.readChat(id).state, 'stopped', 'opened by its card, before the list was asked for')
  assert.equal(c.readChat(id).items.length, 1, 'said once')
  const seen = []
  c.onChatChange(ch => seen.push([ch.state, c.readChat(ch.id).state]))
  const chat = await c.startChat({ agent: 'claude', cwd: T, text: 'hello' })
  assert.ok(await over(chat.id))
  assert.deepEqual(seen[0], ['working', 'working'], 'told of a turn that is running')
})

test("a chat's file that can't be written: the turn goes on, and the window hears how it ended", async () => {
  const states = []
  c.onChatChange(ch => states.push(ch.state))
  const chat = await c.startChat({ agent: 'claude', cwd: T, text: 'hang on' })
  assert.ok(await until(() => c.readChat(chat.id).items.some(i => i.text === 'on it')))
  // a folder in the file's place: no write of it can succeed
  const file = path.join(process.env.COCKPIT_DATA, 'chats', `${chat.id}.json`)
  fs.rmSync(file)
  fs.mkdirSync(path.join(file, 'x'), { recursive: true })
  c.stopChat(chat.id)
  assert.ok(await until(() => states.at(-1) === 'stopped', 8000), `the window is told: ${states.at(-1)}`)
  assert.equal(c.isWorking(chat.id), false)
})

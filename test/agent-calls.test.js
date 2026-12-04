// The server's board calls and pings, against a real server on a spare port (temporary home, never the real one).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-calls-'))
after(() => fs.rmSync(T, { recursive: true, force: true }))

async function withServer(fn) {
  const port = 4960 + Math.floor(Math.random() * 9)
  const child = spawn(process.execPath, [path.join(here, '..', 'server', 'index.js')], {
    env: { ...process.env, COCKPIT_PORT: String(port), COCKPIT_HOME: T, COCKPIT_DATA: path.join(T, `data-${port}`) },
    stdio: 'ignore',
  })
  const base = `http://127.0.0.1:${port}`
  const H = { 'X-Cockpit': '1', 'Content-Type': 'application/json' }
  const post = (p, body, signal) => fetch(`${base}${p}`, { method: 'POST', headers: H, body: JSON.stringify(body ?? {}), signal })
  const get = p => fetch(`${base}${p}`, { headers: H })
  // a window: an event stream we read from
  const window = async () => {
    const ac = new AbortController()
    const res = await fetch(`${base}/api/events`, { signal: ac.signal })
    const reader = res.body.getReader()
    let text = ''
    let pending = null
    const until = async (re, ms = 4000) => {
      const end = Date.now() + ms
      while (Date.now() < end && !re.test(text)) {
        pending ||= reader.read().catch(() => ({ done: true }))
        const got = await Promise.race([pending, new Promise(r => setTimeout(() => r(null), 100))])
        if (!got) continue
        pending = null
        if (got.done) break
        text += Buffer.from(got.value).toString('utf8')
      }
      return text.match(re)
    }
    return { until, close: () => ac.abort(), clear: () => (text = '') }
  }
  try {
    for (let i = 0; i < 100; i++) {
      await new Promise(r => setTimeout(r, 100))
      if (await fetch(`${base}/api/health`).then(r => r.ok, () => false)) break
    }
    await fn({ post, get, window, base })
  } finally {
    child.kill()
  }
}

const ACT = { tool: 'act', input: { steps: [{ ref: 'Today', action: 'add', args: ['x'] }] } }
const asCall = m => JSON.parse(m[1])

test('board calls: an agent that stops waiting tells the window to drop the call', async () => {
  await withServer(async ({ post, window }) => {
    const w = await window()
    await w.until(/event: hello/)
    const ac = new AbortController()
    const gone = post('/api/agent/call', ACT, ac.signal).catch(e => e.name)
    const asked = asCall(await w.until(/event: agent-call\ndata: ({.*})/))
    w.clear()
    ac.abort() // the chat's Stop
    assert.equal(await gone, 'AbortError')
    const cancel = asCall(await w.until(/event: agent-call-cancel\ndata: ({.*})/))
    assert.equal(cancel.id, asked.id)
    w.close()
  })
})

test('board calls: a window that closes settles its pending calls at once, with a clear message', async () => {
  await withServer(async ({ post, window }) => {
    const w = await window()
    await w.until(/event: hello/)
    const started = Date.now()
    const answer = post('/api/agent/call', ACT).then(async r => ({ status: r.status, body: await r.json() }))
    await w.until(/event: agent-call\ndata: ({.*})/)
    w.close()
    const r = await answer
    assert.notEqual(r.status, 200)
    assert.match(r.body.error, /window closed before it answered/)
    assert.ok(Date.now() - started < 5000, 'not after the whole wait')
  })
})

test('board calls: a result for an id nobody is waiting on is ignored', async () => {
  await withServer(async ({ post, get }) => {
    const r = await post('/api/agent/result', { id: 'nope', output: { ok: true }, what: 'x' })
    assert.equal(r.status, 200)
    const log = await get('/api/agent/log').then(x => x.json())
    assert.equal(log.length, 0, 'nothing logged for it')
  })
})

test('pings: one sent while nobody listens waits for the next listener', async () => {
  await withServer(async ({ post, get }) => {
    const told = await post('/api/agent/ping', { text: 'hello from the board' }).then(r => r.json())
    assert.deepEqual(told.told, [])
    const got = await get('/api/agent/wait?label=' + encodeURIComponent('Claude · x')).then(r => r.json())
    assert.equal(got.ping.text, 'hello from the board')
  })
})

test('approvals: Do it goes to the agent that proposed the plan, not to every listener; one not listening waits for it', async () => {
  await withServer(async ({ post, get }) => {
    const q = await post('/api/questions', { question: 'Move X', kind: 'proposal', by: 'Claude', label: 'Claude · alpha' }).then(r => r.json())
    const a = get('/api/agent/wait?label=' + encodeURIComponent('Claude · alpha') + '&from=' + encodeURIComponent('Claude · alpha')).then(r => r.json())
    const b = get('/api/agent/wait?label=' + encodeURIComponent('Claude · beta') + '&from=' + encodeURIComponent('Claude · beta')).then(r => r.json())
    await new Promise(r => setTimeout(r, 300))
    await post('/api/questions/' + q.id, { answer: 'Do it' })
    assert.equal((await a).ping.approval.answer, 'do it')
    // beta was not told: it is still waiting (it answers "again" only after minutes); a new proposal for beta reaches it
    const q2 = await post('/api/questions', { question: 'Move Y', kind: 'proposal', by: 'Claude', label: 'Claude · beta' }).then(r => r.json())
    await post('/api/questions/' + q2.id, { answer: "Don't" })
    assert.equal((await b).ping.approval.plan, 'Move Y', 'beta got its own plan, not the other one')
    // nobody listening: not marked told; the next listener with that label gets it
    const q3 = await post('/api/questions', { question: 'Move Z', kind: 'proposal', by: 'Claude', label: 'Claude · gamma' }).then(r => r.json())
    const done = await post('/api/questions/' + q3.id, { answer: 'Do it' }).then(r => r.json())
    assert.equal(done.told, undefined)
    const g = await get('/api/agent/wait?label=' + encodeURIComponent('Claude · gamma') + '&from=' + encodeURIComponent('Claude · gamma')).then(r => r.json())
    assert.equal(g.ping.approval.plan, 'Move Z', 'a plan approved while its chat was not listening waits for it')
    // a listener that doesn't say which chat it is (an older one) hears what's addressed to anyone, as before
    const q4 = await post('/api/questions', { question: 'Move W', by: 'Claude', label: 'Claude · delta' }).then(r => r.json())
    const old = get('/api/agent/wait?label=' + encodeURIComponent('Claude · listening')).then(r => r.json())
    await new Promise(r => setTimeout(r, 300))
    await post('/api/questions/' + q4.id, { answer: 'sure' })
    assert.equal((await old).ping.answer.answer, 'sure')
  })
})

test('answers: a question answered while its chat was not listening comes once in that chat\'s next board call', async () => {
  await withServer(async ({ post, get, window }) => {
    const w = await window()
    await w.until(/event: hello/)
    // the window answers every call with a plain result
    const callAs = async label => {
      w.clear()
      const answer = post('/api/agent/call', { ...ACT, label }).then(r => r.json())
      const asked = asCall(await w.until(/event: agent-call\ndata: ({.*})/))
      await post('/api/agent/result', { id: asked.id, output: { ok: true, steps: [] }, what: 'x' })
      return (await answer).output
    }
    const q = await post('/api/questions', { question: 'Which record makes an alias?', guess: 'A', by: 'Claude', label: 'Claude · alpha' }).then(r => r.json())
    const other = await post('/api/questions', { question: 'Which port?', by: 'Claude', label: 'Claude · beta' }).then(r => r.json())
    const plan = await post('/api/questions', { question: 'Move X', kind: 'proposal', by: 'Claude', label: 'Claude · alpha' }).then(r => r.json())
    await post('/api/questions/' + q.id, { answer: 'CNAME' })
    await post('/api/questions/' + other.id, { answer: '53' })
    await post('/api/questions/' + plan.id, { answer: 'Do it' })

    const first = await callAs('Claude · alpha')
    assert.deepEqual(first.answeredOnTheBoard, [{ question: 'Which record makes an alias?', answer: 'CNAME', yourGuess: 'A' }], "alpha's answer, not beta's, and not the plan (that waits for its listener)")
    assert.equal(first.ok, true)
    const again = await callAs('Claude · alpha')
    assert.equal(again.answeredOnTheBoard, undefined, 'once only')
    const list = await get('/api/questions').then(r => r.json())
    assert.equal(list.find(x => x.id === q.id).told, 'Claude · alpha', 'the card says Claude has it')
    assert.equal(list.find(x => x.id === other.id).told, undefined)
    const beta = await callAs('Claude · beta')
    assert.equal(beta.answeredOnTheBoard[0].answer, '53')
    w.close()
  })
})

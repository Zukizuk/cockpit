// The server's board calls and pings, against a real server on a spare port (temporary home, never the real one).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { freePort } from './free-port.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-calls-'))
after(() => fs.rmSync(T, { recursive: true, force: true }))

async function withServer(fn, env = {}) {
  const port = await freePort()
  const child = spawn(process.execPath, [path.join(here, '..', 'server', 'index.js')], {
    env: { ...process.env, COCKPIT_PORT: String(port), COCKPIT_HOME: T, COCKPIT_DATA: path.join(T, `data-${port}`), ...env },
    stdio: 'ignore',
  })
  const base = `http://127.0.0.1:${port}`
  const H = { 'X-Cockpit': '1', 'Content-Type': 'application/json' }
  const post = (p, body, signal) => fetch(`${base}${p}`, { method: 'POST', headers: H, body: JSON.stringify(body ?? {}), signal })
  const get = (p, init = {}) => fetch(`${base}${p}`, { headers: H, ...init })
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
    // the key Claude's tools send (server/lib/access.js), so calls don't wait on the account check
    try {
      H['X-Cockpit-Key'] = fs.readFileSync(path.join(env.COCKPIT_DATA || path.join(T, `data-${port}`), 'api.key'), 'utf8').trim()
    } catch {}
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

test('pings: the listener tells the agent to answer on the board and hands it the very command to listen again', async () => {
  await withServer(async ({ post, base }) => {
    const port = new URL(base).port
    const script = path.join(here, '..', 'scripts', 'wait-ping.mjs')
    const child = spawn(process.execPath, [script, 'Claude · picks', '--chat', 'run-42'], { env: { ...process.env, COCKPIT_PORT: port } })
    let out = ''
    child.stdout.on('data', d => (out += d))
    const ended = new Promise(r => child.on('exit', r))
    for (let i = 0; i < 50 && !(await fetch(`${base}/api/agent/listening?chat=run-42`, { headers: { 'X-Cockpit': '1' } }).then(r => r.json()).then(j => j.you, () => false)); i++)
      await new Promise(r => setTimeout(r, 100))
    await post('/api/agent/ping', { text: 'done with the page' })
    assert.equal(await ended, 0)
    assert.match(out, /The user, on the Cockpit board: done with the page/)
    assert.match(out, /answer it there, not only in the chat/)
    assert.match(out, /Questions list's ask/)
    assert.match(out, /beyond the board .* in the chat in one line/)
    assert.ok(out.includes(`"${script}" "Claude · picks" --chat run-42`), 'the command to listen again, for this chat')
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
    assert.equal((await old).ping.answers[0].answer, 'sure')
  })
})

test('listeners: one a chat; a second started while the first runs ends at once (an older script waits quietly), and a board message wakes the chat once (18 Dec)', async () => {
  await withServer(async ({ post, get }) => {
    const wait = q => get('/api/agent/wait?label=' + encodeURIComponent('Claude · twice') + '&chat=run-77' + q)
    const first = wait('&v=2').then(r => r.json())
    await new Promise(r => setTimeout(r, 200))
    assert.deepEqual(await wait('&v=2').then(r => r.json()), { already: true }, 'the second one is told and ends')
    // an older listener (no v=2) for the same chat is held, not answered and not told anything
    let oldAnswered = false
    const old = wait('').then(r => r.json()).then(j => ((oldAnswered = true), j), () => null)
    old.catch(() => {})
    await new Promise(r => setTimeout(r, 200))
    const listening = await get('/api/agent/listening').then(r => r.json())
    assert.equal(listening.listeners.filter(l => l.chat === 'run-77').length, 1, 'one listener shows for the chat')
    const told = await post('/api/agent/ping', { text: 'once please', to: [{ label: 'Claude · twice', chat: 'run-77' }] }).then(r => r.json())
    assert.equal((await first).ping.text, 'once please')
    await new Promise(r => setTimeout(r, 200))
    assert.equal(oldAnswered, false, 'the held one was not woken with it too')
    assert.ok(told)
  })
})

test('answers: a chat with several questions open hears its answers once, together, when the last is answered (or on Send answers now)', async () => {
  await withServer(async ({ post, get }) => {
    const ask = (question, chat = 'run-7') => post('/api/questions', { question, guess: 'x', by: 'Claude', label: 'Claude · picks', chat }).then(r => r.json())
    const [q1, q2, q3] = [await ask('One?'), await ask('Two?'), await ask('Three?')]
    const other = await ask('Elsewhere?', 'run-8') // another chat's open question holds nothing back here
    let woke = 0
    const listen = () => get('/api/agent/wait?label=' + encodeURIComponent('Claude · picks') + '&chat=run-7').then(r => r.json()).then(j => (woke++, j))
    let heard = listen()
    await new Promise(r => setTimeout(r, 300))
    const held = await post('/api/questions/' + q1.id, { answer: 'a' }).then(r => r.json())
    assert.equal(held.told, undefined, 'held while Two and Three are open')
    await post('/api/questions/' + q2.id, { answer: 'b' })
    await new Promise(r => setTimeout(r, 200))
    assert.equal(woke, 0, 'not woken per answer')
    // Send answers now: the two so far, saying one is still open
    const now = await post(`/api/questions/${q1.id}/send`).then(r => r.json())
    assert.equal(now.sent, 1)
    let got = await heard
    assert.deepEqual(got.ping.answers.map(x => x.answer), ['a', 'b'])
    assert.match(got.ping.text, /answered 2 of your questions[\s\S]*"One\?": a[\s\S]*1 more of your questions is still open/)
    // the last one answered goes at once, alone (the first two were told already)
    heard = listen()
    await new Promise(r => setTimeout(r, 300))
    const last = await post('/api/questions/' + q3.id, { answer: 'c' }).then(r => r.json())
    got = await heard
    assert.deepEqual(got.ping.answers.map(x => x.answer), ['c'])
    assert.doesNotMatch(got.ping.text, /still open/)
    assert.ok(last.told, 'the card says the chat has it')
    const list = await get('/api/questions').then(r => r.json())
    assert.ok(list.filter(x => x.chat === 'run-7').every(x => x.told), 'all three told')
    assert.equal(list.find(x => x.id === other.id).answeredAt, undefined)
  })
})

test('answers: a question answered between two listens wakes the chat as it listens again, once, and no other chat', async () => {
  await withServer(async ({ post, get }) => {
    const ask = (question, chat = 'run-7') => post('/api/questions', { question, guess: 'x', by: 'Claude', label: 'Claude · gap', chat }).then(r => r.json())
    // null: nothing heard in that time, and the server knows this listener is gone
    const listen = async (chat, ms = 5000) => {
      const got = await get(`/api/agent/wait?label=${encodeURIComponent('Claude · gap')}&chat=${chat}`, { signal: AbortSignal.timeout(ms) }).then(r => r.json(), () => null)
      for (let i = 0; i < 100 && (await get('/api/agent/listening').then(r => r.json())).listening.length; i++) await new Promise(r => setTimeout(r, 50))
      return got
    }
    const q1 = await ask('Which room?')
    const q2 = await ask('Which day?')
    await post('/api/questions/' + q1.id, { answer: 'The big one' })
    assert.equal(await listen('run-7', 400), null, 'one still open: they wait to go together')
    await post('/api/questions/' + q2.id, { answer: 'Friday' })
    assert.equal(await listen('run-8', 400), null, 'another chat in the same folder hears nothing')
    const got = await listen('run-7')
    assert.deepEqual(got?.ping?.answers.map(x => x.answer), ['The big one', 'Friday'])
    assert.ok((await get('/api/questions').then(r => r.json())).every(x => x.told === 'Claude · gap'), 'the card says the chat has them')
    assert.equal(await listen('run-7', 400), null, 'once only')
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

test("pages: Send goes back to the very chat that made the page (not another in the same folder), once", async () => {
  await withServer(async ({ post, get, window }) => {
    const label = 'Claude · cockpit'
    const made = await post('/api/pages', { title: 'Picks', html: '<p>Pick one</p>', by: { label, chat: 'run-111' } }).then(r => r.json())
    const entry = (await get('/api/shown').then(r => r.json())).find(e => e.path === made.path)
    assert.deepEqual(entry.madeFor, { label, chat: 'run-111' }, 'the page knows its chat')
    const wait = chat => get(`/api/agent/wait?label=${encodeURIComponent(label)}&from=${encodeURIComponent(label)}&chat=${chat}`).then(r => r.json())
    const mine = wait('run-111')
    let otherGot = null
    // (still waiting when the server stops: that ends it)
    wait('run-222').then(j => (otherGot = j), () => {})
    await new Promise(r => setTimeout(r, 300))
    const state = { fields: { '#fix1': true }, answers: [{ question: '1. Shortcuts on by default', answer: 'Fix' }] }
    const sent = await post(`/api/shown/${entry.id}/send`, { state }).then(r => r.json())
    assert.equal(sent.how, 'listening')
    assert.deepEqual(sent.to, [label])
    const got = await mine
    assert.equal(got.ping.page.title, 'Picks')
    assert.match(got.ping.text, /pressed Send on your page "Picks"[\s\S]*1\. Shortcuts on by default: Fix/)
    await new Promise(r => setTimeout(r, 300))
    assert.equal(otherGot, null, 'the other chat in the same folder heard nothing')

    // its chat not listening: it waits, and comes once, with that chat's next board call (not with the other chat's)
    const later = await post(`/api/shown/${entry.id}/send`, { state }).then(r => r.json())
    assert.equal(later.how, 'waiting')
    assert.match(later.line, /pressed Send on "Picks"/)
    const w = await window()
    await w.until(/event: hello/)
    const callAs = async chat => {
      w.clear()
      const answer = post('/api/agent/call', { ...ACT, label, chat }).then(r => r.json())
      const asked = asCall(await w.until(/event: agent-call\ndata: ({.*})/))
      await post('/api/agent/result', { id: asked.id, output: { ok: true, steps: [] }, what: 'x' })
      return (await answer).output
    }
    assert.equal((await callAs('run-333')).pagesSentToYou, undefined, 'another chat with the same label is not given it')
    const first = await callAs('run-111')
    assert.equal(first.pagesSentToYou?.[0]?.page, 'Picks')
    assert.equal(first.pagesSentToYou[0].answers[0].answer, 'Fix')
    assert.equal((await callAs('run-111')).pagesSentToYou, undefined, 'only once')
    // ...and the copy that waited for a listener is gone with it: the next listener of that chat isn't told again
    const again = wait('run-111')
    again.catch(() => {})
    await new Promise(r => setTimeout(r, 300))
    const unknown = await post('/api/pages', { title: 'Old', html: '<p>x</p>' }).then(r => r.json())
    const old = (await get('/api/shown').then(r => r.json())).find(e => e.path === unknown.path)
    // a page from before pages knew their chat: no one is woken by guess
    assert.equal((await post(`/api/shown/${old.id}/send`, { state: {} }).then(r => r.json())).how, 'unknown')
    let heard = null
    again.then(j => (heard = j), () => {})
    await new Promise(r => setTimeout(r, 300))
    assert.equal(heard, null, 'nothing came twice, and the old page woke no one')
    w.close()
  })
})

test("pages: Send on a page a Cockpit chat made starts that chat's next turn (after the one running, if any)", async () => {
  await withServer(
    async ({ post, get, base }) => {
      // (starting and steering a chat is for Cockpit's own window)
      const own = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify(body) }).then(r => r.json())
      const chatNow = id => get(`/api/chats/${id}`).then(r => r.json())
      const until = async (id, ok, ms = 8000) => {
        for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 100))) {
          const c = await chatNow(id)
          if (ok(c)) return c
        }
        return chatNow(id)
      }
      const chat = await own('/api/chats', { agent: 'claude', text: 'hello' })
      await until(chat.id, c => c.state !== 'working')
      const made = await post('/api/pages', { title: 'Plan', html: '<p>Which?</p>', by: { label: 'Claude · Cockpit', chat: chat.id } }).then(r => r.json())
      const entry = (await get('/api/shown').then(r => r.json())).find(e => e.path === made.path)
      const sent = await post(`/api/shown/${entry.id}/send`, { state: { answers: [{ question: 'Which?', answer: 'B' }] } }).then(r => r.json())
      assert.equal(sent.how, 'chat')
      assert.equal(sent.when, 'now')
      const woke = await until(chat.id, c => c.items.some(i => i.kind === 'you' && /From the Cockpit board[\s\S]*Which\?: B/.test(i.text)) && c.state !== 'working')
      assert.ok(woke.items.some(i => i.kind === 'you' && /pressed Send on your page "Plan"/.test(i.text)), 'the chat was given what was sent')

      // working when it's sent: it comes as soon as that turn ends
      await own(`/api/chats/${chat.id}/send`, { text: 'work slowly' })
      await until(chat.id, c => c.state === 'working')
      const busy = await post(`/api/shown/${entry.id}/send`, { state: { answers: [{ question: 'Which?', answer: 'C' }] } }).then(r => r.json())
      assert.equal(busy.when, 'after this turn')
      await own(`/api/chats/${chat.id}/stop`, {})
      const after = await until(chat.id, c => c.items.some(i => i.kind === 'you' && /Which\?: C/.test(i.text)))
      assert.ok(after.items.some(i => i.kind === 'you' && /Which\?: C/.test(i.text)), 'started once the slow turn ended')
    },
    { COCKPIT_FAKE_AGENTS: '1' },
  )
})

test('comments: one naming Claude starts the turn of the chat that made the card; with no maker known, of the chat that last worked on the board', async () => {
  await withServer(
    async ({ post, get, base }) => {
      const own = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify(body) }).then(r => r.json())
      const chatNow = id => get(`/api/chats/${id}`).then(r => r.json())
      const until = async (id, ok, ms = 8000) => {
        for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 100))) {
          const c = await chatNow(id)
          if (ok(c)) return c
        }
        return chatNow(id)
      }
      const chat = await own('/api/chats', { agent: 'claude', text: 'hello' })
      await until(chat.id, c => c.state !== 'working')
      // a card the chat made, its turn over: the comment starts its next turn
      const made = await post('/api/pages', { title: 'Review', html: '<p>Thoughts</p>', by: { label: 'Claude · Cockpit', chat: chat.id } }).then(r => r.json())
      const entry = (await get('/api/shown').then(r => r.json())).find(e => e.path === made.path)
      const told = await post('/api/agent/ping', { text: 'On the board, the user commented on the card "Review": @Claude this makes no sense', about: 'Review', card: entry.id }).then(r => r.json())
      assert.deepEqual(told.told, ['Claude · Cockpit'])
      const woke = await until(chat.id, c => c.items.some(i => i.kind === 'you' && /From the Cockpit board[\s\S]*this makes no sense/.test(i.text)) && c.state !== 'working')
      assert.ok(woke.items.some(i => i.kind === 'you' && /commented on the card "Review"/.test(i.text)), 'the chat was given the comment')

      // a card no chat is known to have made, no one listening: to the chat that last worked on the board
      const plain = await post('/api/pages', { title: 'Loose', html: '<p>x</p>' }).then(r => r.json())
      const loose = (await get('/api/shown').then(r => r.json())).find(e => e.path === plain.path)
      await post('/api/agent/call', { tool: 'snapshot', input: {}, chat: chat.id, label: 'Claude · Cockpit' }, AbortSignal.timeout(500)).catch(() => {})
      const told2 = await post('/api/agent/ping', { text: 'On the board, the user commented on the card "Loose": @Claude tidy this', about: 'Loose', card: loose.id }).then(r => r.json())
      assert.deepEqual(told2.told, ['Claude · Cockpit'])
      const woke2 = await until(chat.id, c => c.items.some(i => i.kind === 'you' && /tidy this/.test(i.text)))
      assert.ok(woke2.items.some(i => i.kind === 'you' && /tidy this/.test(i.text)), 'the chat that last worked on the board was given it')
    },
    { COCKPIT_FAKE_AGENTS: '1' },
  )
})

test("listeners: a window tells or stops only the chats it names (its board's), and sees each chat's id", async () => {
  await withServer(async ({ post, get, base }) => {
    const listen = chat => {
      const ac = new AbortController()
      const got = fetch(`${base}/api/agent/wait?label=${encodeURIComponent(`Claude · ${chat}`)}&chat=${chat}`, { headers: { 'X-Cockpit': '1' }, signal: ac.signal }).then(r => r.json(), () => null)
      return { got, stop: () => ac.abort() }
    }
    const a = listen('run-a')
    const b = listen('run-b')
    let list = []
    for (let i = 0; i < 40 && list.length < 2; i++) list = await new Promise(r => setTimeout(r, 100)).then(() => get('/api/agent/listening')).then(r => r.json()).then(r => r.listeners)
    assert.deepEqual(list.map(l => l.chat).sort(), ['run-a', 'run-b'])
    const told = await post('/api/agent/ping', { text: 'look at the chart', to: [{ label: 'Claude · run-a', chat: 'run-a' }] }).then(r => r.json())
    assert.deepEqual(told.told, ['Claude · run-a'])
    assert.equal((await a.got).ping.text, 'look at the chart', 'the named chat hears it')
    const stopped = await post('/api/agent/stop-listening', { to: [{ label: 'Claude · run-b', chat: 'run-b' }] }).then(r => r.json())
    assert.deepEqual(stopped.stopped, ['Claude · run-b'])
    assert.equal((await b.got).stopped, true, 'and only the named one is stopped')
    const c = listen('run-c')
    for (let i = 0; i < 40 && !list.some(l => l.chat === 'run-c'); i++) list = await new Promise(r => setTimeout(r, 100)).then(() => get('/api/agent/listening')).then(r => r.json()).then(r => r.listeners)
    const none = await post('/api/agent/ping', { text: 'hello?', to: [{ label: 'Claude · run-z', chat: 'run-z' }] }).then(r => r.json())
    assert.deepEqual(none.told, [], 'a chat not listening: no one else is told')
    c.stop()
  })
})

test('board messages: the hook hands a chat what waits for it at its next prompt or turn end, once; asks it to listen when it left a question; the board sees its turn', async () => {
  await withServer(async ({ post, get, base }) => {
    const turns = () => get('/api/agent/turns').then(r => r.json()).then(r => r.turns)
    const port = new URL(base).port
    const hook = (event, extra = {}) =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(here, '..', 'server', 'claude', 'board-hook.js')], { env: { ...process.env, COCKPIT_PORT: port, CLAUDE_PID: String(process.pid), COCKPIT_CHAT: '', COCKPIT_HOOK_PATIENCE: '20000' } })
        let out = ''
        child.stdout.on('data', d => (out += d))
        child.on('error', reject)
        child.on('close', code => (code === 0 ? resolve(out.trim() ? JSON.parse(out) : null) : reject(new Error(`exit ${code}`))))
        child.stdin.end(JSON.stringify({ hook_event_name: event, cwd: path.join(T, 'demo'), ...extra }))
      })
    assert.deepEqual(await turns(), [], 'no turn heard of yet')
    // (no window answers it: given up once the server has it, however long a busy PC takes)
    const boardCall = async () => {
      const ac = new AbortController()
      const call = post('/api/agent/call', { tool: 'snapshot', input: {}, chat: `run-${process.pid}`, label: 'Claude · demo' }, ac.signal).catch(() => {})
      for (let i = 0; i < 100 && !(await turns()).length; i++) await new Promise(r => setTimeout(r, 50))
      ac.abort()
      await call
    }
    assert.equal(await hook('UserPromptSubmit'), null, 'nothing waiting: nothing said')
    assert.deepEqual(await turns(), [], 'a chat at work that has not touched the board: not shown')
    await boardCall()
    assert.deepEqual((await turns()).map(t => [t.label, t.working]), [['Claude · demo', true]], 'once it uses the board, its turn shows as working')
    const q = await post('/api/questions', { question: 'Which colour?', guess: 'green', label: 'Claude · demo', chat: `run-${process.pid}` }).then(r => r.json())
    const ask = await hook('Stop')
    assert.equal(ask.decision, 'block')
    assert.match(ask.reason, /nothing is listening[\s\S]*wait-ping\.mjs" "Claude · demo" --chat run-\d+/)
    assert.equal((await turns())[0].working, true, 'a turn end that keeps it going: still working')
    assert.equal(await hook('Stop', { stop_hook_active: true }), null, 'asked once a turn')
    assert.equal((await turns())[0].working, false, 'its turn end: done')
    await post(`/api/questions/${q.id}`, { answer: 'blue' })
    const p = await hook('UserPromptSubmit')
    assert.match(p.hookSpecificOutput.additionalContext, /answered your question "Which colour\?": blue/)
    assert.equal(await hook('UserPromptSubmit'), null, 'told once')
    await post('/api/agent/ping', { text: 'add a total row' })
    const s = await hook('Stop')
    assert.equal(s.decision, 'block', 'what came in while it worked keeps the turn going')
    assert.match(s.reason, /add a total row/)

    // a turn stopped with Esc runs no end hook: its transcript says so, and the board lets it go within seconds
    const transcript = path.join(T, 'projects', 'demo', 'chat.jsonl')
    fs.mkdirSync(path.dirname(transcript), { recursive: true })
    const entry = (type, content, stop) => JSON.stringify({ type, message: { role: type, content: [{ type: 'text', text: content }], ...(stop ? { stop_reason: stop } : {}) } })
    fs.writeFileSync(transcript, entry('user', 'make a chart') + '\n')
    await hook('Stop', { stop_hook_active: true })
    await hook('UserPromptSubmit', { transcript_path: transcript })
    await boardCall()
    assert.equal((await turns())[0].working, true)
    fs.appendFileSync(transcript, entry('assistant', 'On it.', 'tool_use') + '\n' + entry('user', '[Request interrupted by user for tool use]') + '\n')
    let left = await turns()
    for (let i = 0; i < 40 && left.some(t => t.working); i++) left = await new Promise(r => setTimeout(r, 250)).then(turns)
    assert.deepEqual(left, [], 'stopped with Esc: no longer shown as working')
  })
})

test('board messages: what waits for a chat survives a restart, is handed over once, and a plan answered again sends only the last answer', async () => {
  const env = { COCKPIT_DATA: path.join(T, 'data-restart'), COCKPIT_FAKE_AGENTS: '1' }
  fs.mkdirSync(env.COCKPIT_DATA, { recursive: true })
  const key = () => fs.readFileSync(path.join(env.COCKPIT_DATA, 'api.key'), 'utf8').trim()
  const own = (base, p, body) =>
    fetch(`${base}${p}`, { method: 'POST', headers: { 'X-Cockpit': '1', 'X-Cockpit-Key': key(), 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify(body ?? {}) }).then(r => r.json())
  const get = (base, p) => fetch(`${base}${p}`, { headers: { 'X-Cockpit': '1', 'X-Cockpit-Key': key() } }).then(r => r.json())
  const pending = base => get(base, '/api/agent/pending?label=Claude&chat=run-9')
  let chat = null
  await withServer(async ({ base }) => {
    // nobody is listening: a plan turned down after a Do it, a plan approved, and a draft to check
    const plan = await own(base, '/api/questions', { question: 'Move the notes', kind: 'proposal', label: 'Claude', chat: 'run-9' })
    await own(base, `/api/questions/${plan.id}`, { answer: 'Do it' })
    const changed = await own(base, `/api/questions/${plan.id}`, { answer: "Don't" })
    assert.equal(changed.told, undefined, 'its row does not say Claude has it')
    const d = await own(base, '/api/drafts/new', { to: 'Sarah', subject: 'Review', body: 'Hi', by: 'claude', madeFor: { label: 'Claude', chat: 'run-9' } })
    assert.ok(d.path, JSON.stringify(d))
    await own(base, '/api/drafts/check', { path: d.path })
    // a chat Cockpit runs, mid-turn: a comment on its page waits for the turn to end
    chat = await own(base, '/api/chats', { agent: 'claude', text: 'work slowly' })
    const q = await own(base, '/api/questions', { question: 'Tidy it?', kind: 'proposal', label: 'Claude · Cockpit', chat: chat.id })
    await own(base, `/api/questions/${q.id}`, { answer: 'Do it' })
  }, env)
  await withServer(async ({ base }) => {
    let woke = null
    for (let i = 0; i < 80 && !woke?.items.some(i => i.kind === 'you' && /said Do it to your plan: "Tidy it\?"/.test(i.text)); i++) woke = await new Promise(r => setTimeout(r, 100)).then(() => get(base, `/api/chats/${chat.id}`))
    assert.equal(woke.items.filter(i => i.kind === 'you' && /said Do it to your plan/.test(i.text)).length, 1, 'the chat is started on it once Cockpit is back')
    const heard = (await pending(base)).messages
    assert.equal(heard.filter(m => /Move the notes/.test(m)).length, 1)
    assert.match(heard.find(m => /Move the notes/.test(m)), /said Don't/, 'the answer that stands, not the Do it before it')
    assert.equal(heard.filter(m => /Review/.test(m)).length, 1, `the draft comes once: ${JSON.stringify(heard)}`)
    assert.deepEqual((await pending(base)).messages, [], 'nothing twice')
    assert.equal((await get(base, '/api/questions')).find(q => q.question === 'Move the notes').told, 'Claude', 'and its row says Claude has it')
  }, env)
})

test("boards on the phone: only Cockpit's own window can say which server they go to", async () => {
  await withServer(async ({ base, post, get }) => {
    const now = () => get('/api/phone').then(r => r.json())
    assert.deepEqual(await now(), { host: '' })
    // (a tool an agent runs, a script: everything but the page itself)
    for (const what of ['setup', 'run', 'code', 'remove', 'forget']) assert.equal((await post(`/api/phone/${what}`, { host: 'standin', anyway: true })).status, 403, what)
    // (looking again at the server the user chose says nothing of where: the window that set it up asks for that)
    assert.deepEqual(await (await post('/api/phone/check', { host: 'standin' })).json(), { host: '' })
    const own = (what, body) => fetch(`${base}/api/phone/${what}`, { method: 'POST', headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify(body) })
    const no = await own('setup', { host: 'my server' })
    assert.equal(no.status, 400)
    assert.match((await no.json()).error, /user@host/)
    assert.deepEqual(await now(), { host: '' })
    assert.equal((await (await own('setup', { host: 'standin' })).json()).host, 'standin')
    assert.deepEqual(await (await own('forget', { anyway: true })).json(), { host: '' })
  })
})

test('board tools with Cockpit closed: what can wait goes in when a window opens, in order and once, and the chat hears it', async () => {
  const env = { COCKPIT_DATA: path.join(T, 'data-waiting') }
  const me = { agent: 'claude-code', label: 'Claude · plan', chat: 'run-1' }
  const act = (post, steps, who = me) => post('/api/agent/call', { tool: 'act', input: { steps }, ...who }).then(async r => ({ status: r.status, ...(await r.json()) }))
  const add = text => [{ ref: 'Board', action: 'addSticky', args: [text] }]
  await withServer(async ({ post }) => {
    const [one, two, again, other, reads, byRef, removes] = await Promise.all([
      act(post, add('First')),
      new Promise(r => setTimeout(r, 300)).then(() => act(post, [{ ref: 'Plan', action: 'setCell', args: ['Ship', 'Status', 'Done'] }])),
      new Promise(r => setTimeout(r, 600)).then(() => act(post, add('First'))),
      new Promise(r => setTimeout(r, 900)).then(() => act(post, add('From another chat'), { ...me, chat: 'run-2' })),
      act(post, [{ ref: 'Plan', action: 'read' }]),
      act(post, [{ ref: 'c12', action: 'append', args: ['more'] }]),
      act(post, [{ ref: 'Plan', action: 'remove' }]),
    ])
    for (const r of [one, two, again, other]) {
      assert.equal(r.status, 200, JSON.stringify(r))
      assert.match(r.output.waiting, /NOT on the board yet.*Don't send it again/)
    }
    for (const r of [reads, byRef, removes]) assert.match(r.error, /No Cockpit window is open/)
    assert.match(reads.error, /read can't/)
    assert.match(byRef.error, /"c12" may be another card by then/)
    assert.match(removes.error, /remove can't/)
    const look = await post('/api/agent/call', { tool: 'snapshot', ...me }).then(r => r.json())
    assert.match(look.error, /2 changes of yours wait for it/)
  }, env)
  // Cockpit itself was restarted meanwhile: they are still there
  await withServer(async ({ post, window }) => {
    const w = await window()
    const client = JSON.parse((await w.until(/event: hello\ndata: (\{.*\})/))[1]).client
    await new Promise(r => setTimeout(r, 400))
    assert.equal(await w.until(/event: agent-call\n/, 300), null, 'nothing is sent before the window is ready')
    await post('/api/agent/here', { client })
    const got = []
    for (const output of [{ ok: true }, { ok: false, error: { message: 'No card "Plan".' } }, { ok: true }]) {
      const c = JSON.parse((await w.until(/event: agent-call\ndata: (\{.*\})/))[1])
      w.clear()
      got.push([c.chat, c.input.steps[0].args[0]])
      await post('/api/agent/result', { id: c.id, output })
    }
    assert.deepEqual(got, [['run-1', 'First'], ['run-1', 'Ship'], ['run-2', 'From another chat']])
    assert.equal(await w.until(/event: agent-call\n/, 500), null, 'the one sent twice goes in once')
    const next = async () => {
      const answer = act(post, [{ ref: 'Board', action: 'read' }])
      const c = JSON.parse((await w.until(/event: agent-call\ndata: (\{.*\})/))[1])
      w.clear()
      await post('/api/agent/result', { id: c.id, output: { ok: true } })
      return (await answer).output
    }
    const told = await next()
    assert.match(told.earlierCalls, /your waiting changes went in: addSticky on Board/)
    assert.match(told.earlierCalls, /did not go in whole \(setCell on Plan\): No card "Plan"/)
    assert.deepEqual(await next(), { ok: true }, 'said once')
    w.close()
  }, env)
})

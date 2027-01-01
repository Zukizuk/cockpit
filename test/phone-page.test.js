// The phone's page, without its drawing (web/phone): a board as a list, times in words, and what it knows of the boards
// on the server (web/phone/store.ts), against a made-up one. Node runs the TypeScript files as they are.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// (the sending side, for what's on the made-up server: phone.test.js tests it)
process.env.COCKPIT_HOME = process.env.COCKPIT_DATA = path.join(os.tmpdir(), 'cockpit-phone-page-none')
const sender = await import('../server/lib/phone.js')
const { bareRow, hides, rowsOf, fromAgents, inGroups, dayOf, staysLine } = await import('../web/phone/rows.ts')
const { agoOf, sinceOf, whenOf } = await import('../web/phone/words.ts')

// ---- a board as a list ------------------------------------------------------------------------------------------------

const at = (id, x, y, more = {}) => ({ id, t: 'note', title: id, x, y, w: 200, h: 100, ...more })
const shape = (id, x, y, text, more = {}) => at(id, x, y, { t: 'shape', title: text, shape: { kind: 'rounded', text }, ...more })
const ids = rows => rows.map(r => r.id)

test('phone list: what agents made, newest first; the rest only under Everything', () => {
  const rows = rowsOf({ cards: [at('mine', 0, 0, { at: 9 }), at('old', 0, 200, { by: 'Claude', at: 3 }), at('new', 0, 400, { by: 'Codex', at: 7 })], links: [] })
  assert.deepEqual(ids(fromAgents(rows)), ['new', 'old'])
  assert.equal(rows.length, 3)
})

test('phone list: what is tucked away is under Everything only, last, and by its group', () => {
  const away = { away: true, by: 'Claude', at: 5 }
  const cards = [
    at('group', 0, 0, { t: 'section', title: 'Now', w: 900, h: 900 }),
    at('here', 50, 50, { by: 'Claude', at: 1 }),
    // (it lay in that group before it was tucked away, and beside the shape that's there now)
    at('alone', 100, 100, away),
    shape('was', 300, 300, 'Was', away),
    shape('is', 320, 320, 'Is', { by: 'Claude', at: 2 }),
    at('plans', 0, 0, { t: 'section', title: 'Old plans', w: 900, h: 900, ...away }),
    at('held', 60, 60, { ...away, inside: 'plans' }),
  ]
  const rows = rowsOf({ cards, links: [] })
  assert.deepEqual(fromAgents(rows).map(r => r.title), ['Is', 'here'])
  assert.deepEqual(inGroups({ cards }, rows).map(g => [g.title, g.rows.map(r => r.title)]), [['Now', ['here', 'Is']], ['Tucked away', ['alone', 'Was']], ['Old plans, tucked away', ['held']]])
  assert.deepEqual(inGroups({ cards }, rows).map(g => !!g.away), [false, true, true])
})

test('phone list: a diagram is one line, with its arrows; so are shapes drawn side by side or joined', () => {
  const cards = [
    at('frame', 0, 0, { t: 'section', title: 'How it goes', dia: 'd1', w: 900, h: 400, by: 'Claude', at: 2 }),
    shape('a', 20, 20, 'Start', { dia: 'd1', at: 5 }),
    shape('b', 500, 20, 'End', { dia: 'd1' }),
    at('note', 0, 600),
    // by hand: two close together, and one far off that an arrow joins to them
    shape('h1', 2000, 0, '**Shop**'),
    shape('h2', 2250, 0, 'Bank'),
    shape('h3', 5000, 900, 'Farm'),
    // a label on its own is the board's look, no card to open
    shape('label', 9000, 0, 'Ideas', { shape: { kind: 'text', text: 'Ideas' } }),
  ]
  const links = [{ id: 'l1', from: 'a', to: 'b' }, { id: 'l2', from: 'b', to: 'note' }, { id: 'l3', from: 'h2', to: 'h3' }]
  const rows = rowsOf({ cards, links })
  assert.deepEqual(rows.map(r => [r.title, r.all?.length]), [['note', undefined], ['How it goes', 3], ['Shop, Bank, Farm', 3]])
  const [, drawn, byHand] = rows
  assert.deepEqual([drawn.by, drawn.at, ids(drawn.links)], ['Claude', 5, ['l1']], "the arrow out of it isn't in its picture")
  assert.deepEqual(ids(byHand.links), ['l3'])
})

test('phone list: what is hidden on the board has no name in the list; asked for, it has its own again', () => {
  const pin = at('pin', 0, 0, { title: 'Hidden', veiled: true, real: { title: 'My PIN', say: 'It is 4711', body: 'p1' } })
  const plain = at('plain', 400, 0)
  const box = (id, x, text, real) => shape(id, x, 900, real ? '' : text, { dia: 'd1', ...(real ? { title: 'Hidden', veiled: true, real: { title: text, shape: { kind: 'rounded', text } } } : {}) })
  const rows = rowsOf({ cards: [pin, plain, box('a', 0, 'The safe', true), box('b', 300, 'The till')], links: [{ id: 'l1', from: 'a', to: 'b' }] })
  assert.deepEqual(rows.map(r => [r.title, hides(r)]), [['Hidden', true], ['plain', false], ['The till', true]])
  const [note, same, drawn] = rows.map(bareRow)
  assert.deepEqual([note.id, note.title, note.card.say, note.card.body, note.card.veiled, hides(note)], ['pin', 'My PIN', 'It is 4711', 'p1', undefined, false])
  assert.equal(same, rows[1])
  assert.deepEqual([drawn.title, drawn.all.map(c => c.shape.text), drawn.links, hides(drawn)], ['The safe, The till', ['The safe', 'The till'], rows[2].links, false])
  assert.deepEqual(rows.map(r => r.title), ['Hidden', 'plain', 'The till'], 'the list is as it was')
})

test('phone list: everything, group by group as the board is read; what was just shown first, what is in none last', () => {
  const cards = [
    at('loose', 3000, 0),
    at('two', 0, 1000, { t: 'section', title: 'Second', w: 900, h: 500 }),
    at('one', 0, 0, { t: 'section', title: 'First', w: 900, h: 800, color: 'green' }),
    at('small', 20, 300, { t: 'section', title: 'Inside the first', w: 400, h: 300 }),
    at('c', 500, 40),
    at('b', 40, 40),
    at('deep', 60, 340),
    at('d', 40, 1040),
    // (in a folded group: its place is where it was)
    at('held', 7000, 7000, { inside: 'two' }),
    { id: 'fresh', t: 'item', title: 'fresh', at: 5 },
  ]
  const groups = inGroups({ cards }, rowsOf({ cards, links: [] }))
  assert.deepEqual(groups.map(g => [g.title, ids(g.rows)]), [['Just shown', ['fresh']], ['First', ['b', 'c']], ['Inside the first', ['deep']], ['Second', ['d', 'held']], ['Not in a group', ['loose']]])
  assert.equal(groups[1].color, 'green')
  const plain = [at('x', 0, 0), at('y', 400, 0)]
  assert.deepEqual(inGroups({ cards: plain }, rowsOf({ cards: plain, links: [] })).map(g => g.title), [''], 'a board with no groups has no headings')
})

test('phone list: days and times as people say them', () => {
  const now = new Date(2027, 0, 1, 9, 30).getTime()
  const on = (...d) => new Date(...d).getTime()
  assert.deepEqual([on(2027, 0, 1, 0, 1), on(2026, 11, 31, 23, 59), on(2026, 11, 29, 12), on(2026, 11, 12, 12), on(2027, 0, 1, 23)].map(t => dayOf(t, now)), ['Today', 'Yesterday', 'Tuesday', '12 December 2026', 'Today'])
  assert.deepEqual([now - 20_000, now - 4 * 60_000, now - 65 * 60_000, now - 3 * 3600_000].map(t => agoOf(t, now)), ['just now', '4 min ago', '1 hour ago', '3 hours ago'])
  assert.deepEqual([2, 26, 24 * 20].map(h => sinceOf(new Date(2027, 0, 1, 15).getTime() - h * 3600_000, new Date(2027, 0, 1, 15).getTime())), ['2 hours ago', 'yesterday at 13:00', 'on 12 December 2026'])
  assert.deepEqual([on(2026, 11, 31, 14, 5), on(2026, 11, 12, 8)].map(t => whenOf(t, now)), ['yesterday at 14:05', '12 December 2026'])
})

test('phone list: what stays on the computer, in a line', () => {
  assert.equal(staysLine(undefined), '')
  assert.equal(staysLine({ private: 0, kinds: {} }), '')
  assert.equal(staysLine({ private: 1, kinds: {} }), 'Only on your computer: 1 private card.')
  assert.equal(staysLine({ private: 2, kinds: { snippets: 1, command: 3, tasks: 1 } }), "Only on your computer: 2 private cards, snippets, commands and Today's tasks.")
})

// ---- what it knows of the server ----------------------------------------------------------------------------------------

const CODE = 'AB12CD34EF56GH78'
/** A server with these boards on it for a code, as the computer would have sent them. */
async function serverWith(boards, { code = CODE, v = 1, files = new Map() } = {}) {
  const keys = sender.keysOf(code)
  let n = files.size
  const put = async v => {
    const name = String(++n).padStart(40, '0')
    files.set(`b/${name}`, await sender.seal(keys, name, Buffer.from(JSON.stringify(v))))
    return name
  }
  const list = []
  for (const [name, cards] of Object.entries(boards)) list.push({ id: name.toLowerCase(), name, cards: cards.length, index: await put({ id: name.toLowerCase(), name, cards, links: [], drawings: [], stay: { private: 0, kinds: {} } }) })
  files.set('boards.json', JSON.stringify({ v: 1, devices: [{ id: 'computer1', kid: keys.kid, at: 1, list: await put({ v, from: 'MacBook', boards: list }) }] }))
  return files
}

let server = new Map()
let down = false
const asked = []
globalThis.fetch = async url => {
  asked.push(String(url))
  if (down) throw new TypeError('Failed to fetch')
  const f = server.get(String(url))
  return f === undefined ? new Response('404 page not found', { status: 404 }) : new Response(f)
}
/** The page opened anew: its link, and what this phone kept from before. */
let times = 0
async function open({ link = '', kept = {} } = {}) {
  const storage = new Map(Object.entries(kept).map(([k, v]) => [`cockpit-phone.${k}`, v]))
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) }, configurable: true })
  Object.defineProperty(globalThis, 'document', { value: { visibilityState: 'hidden', addEventListener() {} }, configurable: true })
  globalThis.location = { hash: link }
  globalThis.history = { state: null, replaceState: (_s, _t, hash) => (globalThis.location.hash = hash) }
  globalThis.addEventListener ??= () => {}
  const store = await import(`../web/phone/store.ts?${++times}`)
  return { store, kept: () => Object.fromEntries([...storage].map(([k, v]) => [k.slice('cockpit-phone.'.length), v])), names: () => store.current().boards.map(b => b.name) }
}

test('phone: the code in the link opens the boards, and is kept for the next time', async () => {
  server = await serverWith({ Café: [at('a', 0, 0)], News: [] })
  const { store, kept, names } = await open({ link: '#k=ab12-cd34-ef56-gh78' })
  await store.look()
  assert.deepEqual([names(), store.current().trouble, store.current().ready], [['Café', 'News'], '', true])
  assert.deepEqual(store.current().boards[0].index.cards.map(c => c.id), ['a'])
  assert.equal(store.current().boards[0].from, 'MacBook')
  assert.equal(kept().code, CODE)
  // what it asked for says nothing of the code, or of what's on the board
  assert.ok(asked.every(u => /^(boards\.json|b\/[0-9a-f]{40})$/.test(u)), asked.join())
  const later = await open({ kept: kept() })
  await later.store.look()
  assert.deepEqual(later.names(), ['Café', 'News'], 'opened from the Home Screen or a bookmark')
})

test("phone: while the server can't be reached it shows what it had, says so, and comes back by itself", async () => {
  server = await serverWith({ Café: [at('a', 0, 0)] })
  const { store, names } = await open({ link: `#k=${CODE}` })
  await store.look()
  down = true
  await store.look()
  assert.deepEqual([names(), store.current().trouble], [['Café'], 'away'])
  down = false
  await store.look()
  assert.deepEqual([names(), store.current().trouble], [['Café'], ''])
  server = new Map()
  await store.look()
  assert.deepEqual([names(), store.current().trouble], [[], ''], 'nothing there any more: the board is off the phone')
})

test('phone: a wrong code is told from a server with nothing on it, and never takes a working one away', async () => {
  server = await serverWith({ Café: [at('a', 0, 0)] })
  const wrong = await open({ link: `#k=${'B'.repeat(16)}` })
  await wrong.store.look()
  assert.deepEqual([wrong.names(), wrong.store.current().trouble], [[], 'code'])
  assert.equal(await wrong.store.enterCode('ab12'), 'short')
  assert.equal(await wrong.store.enterCode('ab12 cd34 ef56 gh78'), '')
  assert.deepEqual([wrong.names(), wrong.store.current().trouble, globalThis.location.hash], [['Café'], '', `#k=${CODE}`])
  assert.equal(await wrong.store.enterCode('C'.repeat(16)), 'nothing')
  assert.deepEqual([wrong.names(), wrong.kept().code], [['Café'], CODE])
  const empty = await open({ link: `#k=${CODE}` })
  server = new Map()
  await empty.store.look()
  assert.deepEqual([empty.names(), empty.store.current().trouble, empty.store.current().ready], [[], '', true])
})

test('phone: a new code stays, though the Home Screen opens the address with the old one in it every time', async () => {
  server = await serverWith({ Café: [at('a', 0, 0)] })
  const OLD = 'B'.repeat(16)
  const first = await open({ link: `#k=${OLD}` })
  await first.store.look()
  assert.equal(first.store.current().trouble, 'code')
  // (pasted whole, the link does as well as the code in it)
  assert.equal(await first.store.enterCode(`https://server.example.ts.net:4790/#k=${CODE}`), '')
  const again = await open({ link: `#k=${OLD}`, kept: first.kept() })
  await again.store.look()
  assert.deepEqual([again.names(), again.store.current().trouble], [['Café'], ''])
  // (a link with a code it hasn't had before still counts)
  assert.equal((await open({ link: `#k=${'C'.repeat(16)}`, kept: first.kept() })).store.current().code, 'C'.repeat(16))
})

test('phone: a board sent while it was asking is asked for once more', async () => {
  const before = await serverWith({ Café: [at('a', 0, 0)] })
  const after = await serverWith({ Café: [at('a', 0, 0), at('b', 400, 0)] }, { files: new Map([['x', ''], ['y', ''], ['z', '']]) })
  const { store } = await open({ link: `#k=${CODE}` })
  // (the list it's given is the one before; its pieces are gone by the time it asks for them)
  server = new Map(after)
  server.set('boards.json', before.get('boards.json'))
  const wait = globalThis.fetch
  globalThis.fetch = async url => {
    const r = await wait(url)
    if (url === 'boards.json') server.set('boards.json', after.get('boards.json'))
    return r
  }
  try {
    await store.look()
  } finally {
    globalThis.fetch = wait
  }
  assert.equal(store.current().trouble, '')
  assert.deepEqual(store.current().boards[0].index.cards.map(c => c.id), ['a', 'b'])
})

test('phone: a piece cut short on its way, or as it was kept, is fetched again by itself; what was seen opens with no connection', async () => {
  server = await serverWith({ Café: [at('a', 0, 0)] })
  const keys = sender.keysOf(CODE)
  const name = 'f'.repeat(40)
  const whole = await sender.seal(keys, name, Buffer.from('all of it'))
  server.set(`b/${name}`, whole)
  const box = new Map()
  // (the phone's own store: what's put in it, by its address)
  globalThis.caches = { open: async () => ({ match: async at => box.get(String(at))?.clone(), put: async (at, r) => void box.set(String(at), r), delete: async at => box.delete(String(at)), keys: async () => [...box.keys()].map(url => ({ url })) }) }
  try {
    const { store } = await open({ link: `#k=${CODE}` })
    box.set(`b/${name}`, new Response(whole.subarray(0, 30)))
    assert.equal(await store.readPiece('text', name), 'all of it')
    const later = (await open({ link: `#k=${CODE}` })).store
    down = true
    assert.equal(await later.readPiece('text', name), 'all of it', 'and kept whole this time')
    down = false
    // (broken on the server as well: it says so, and asks once more, not over and over)
    const bad = 'e'.repeat(40)
    server.set(`b/${bad}`, whole)
    const before = asked.length
    await assert.rejects(store.readPiece('text', bad), e => e.why === 'sealed')
    assert.equal(asked.length - before, 2)
  } finally {
    down = false
    delete globalThis.caches
  }
})

test('phone: new is what an agent made since it was last opened; on a board seen for the first time, since yesterday', async () => {
  const { store, kept } = await open({ link: `#k=${CODE}` })
  const now = Date.now()
  const hour = 3600_000
  const row = (id, ago) => ({ id, by: 'Claude', at: now - ago * hour })
  assert.equal(store.isNew('m/café', row('a', 2)), true)
  // (when a board was first looked at is kept at once: what comes before the next visit is news then, though nothing was
  // opened on this one)
  assert.ok(JSON.parse(kept().seen)['m/café'].since > 0)
  assert.equal(store.isNew('m/café', row('b', 30)), false, 'from before yesterday')
  assert.equal(store.isNew('m/café', { id: 'mine', at: now }), false, "your own card isn't news")
  store.markSeen('m/café', [row('a', 2)], [{ id: 'a' }, { id: 'b' }])
  assert.equal(store.isNew('m/café', row('a', 2)), false)
  assert.equal(store.isNew('m/café', row('a', 1)), true, 'changed since')
  assert.equal(store.isNew('m/news', row('a', 2)), true, "another board's card of the same name")
  // (kept: one that's off the board since is forgotten)
  store.markSeen('m/café', [row('b', 0.5)], [{ id: 'b' }])
  assert.deepEqual(Object.keys(JSON.parse(kept().seen)['m/café'].ids), ['b'])
})

test('phone: a file sent with no word of its kind is known by how it starts', async () => {
  const { store } = await open()
  const bytes = s => Uint8Array.from(Buffer.from(s, 'latin1'))
  assert.deepEqual(['\x89PNG\r\n', '\xff\xd8\xff\xe0', 'GIF89a', 'RIFF\0\0\0\0WEBPVP8', '%PDF-1.7', '<svg xmlns=""/>', '\xef\xbb\xbf<?xml version="1.0"?><svg/>', 'hello', ''].map(s => store.mimeOf(bytes(s))), ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'image/svg+xml', 'image/svg+xml', '', ''])
  assert.equal(fs.existsSync(process.env.COCKPIT_DATA), false, 'nothing was written')
})

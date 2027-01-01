// Boards on the phone (server/lib/phone.js, phone-pack.js), against the stand-in: the script a user's server runs
// (server/data/phone/receive.py), run here on a folder. What goes there, what never does, and what's taken off again.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-phone-'))
after(() => fs.rmSync(T, { recursive: true, force: true }))
const PYTHON = ['python3', 'python'].find(p => spawnSync(p, ['-c', 'import sys; sys.exit(sys.version_info < (3, 6))'], { windowsHide: true }).status === 0)
Object.assign(process.env, {
  COCKPIT_HOME: T,
  COCKPIT_DATA: path.join(T, 'data'),
  COCKPIT_PYTHON: PYTHON || '',
  COCKPIT_PHONE_ADDRESS: 'https://server.example.ts.net:4790/',
  COCKPIT_PHONE_PAGE: path.join(T, 'page'),
})
const needsPython = { skip: !PYTHON && 'Python is not on this computer' }

const { loadConfig } = await import('../server/lib/config.js')
const { readBoard, saveBoard } = await import('../server/lib/board.js')
const drafts = await import('../server/lib/drafts.js')
const notes = await import('../server/lib/notes.js')
const shown = await import('../server/lib/shown.js')
const tables = await import('../server/lib/tables.js')
const { MAX_FILE, packBoard, picturesIn, standAlone, startOf } = await import('../server/lib/phone-pack.js')
const { faceOfPage } = await import('../server/lib/phone-pictures.js')
const phone = await import('../server/lib/phone.js')
// the phone's own half (it reads the page's address, and what it kept, as it starts)
globalThis.location = { hash: '' }
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem() {} }, configurable: true })
const store = await import('../web/phone/store.ts')

const cfg = loadConfig()
notes.ensureNotes(cfg)
const write = (rel, text) => {
  const abs = path.join(T, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, text)
  return abs
}
write('page/index.html', '<script src="./assets/app.js"></script>')
write('page/assets/app.js', 'the page')

const sticky = (text, n = 1) => notes.newNote(cfg, 'sticky', '', new Date(2027, 0, 1, 9, 0, n), text)
const show = (file, text, more = {}) => shown.addShown({ path: write(`work/${file}`, text), from: 'Claude · work', ...more }).id
let made = 0
const card = (type, ref, more = {}) => ({ id: `c${++made}`, type, ref, x: made * 400, y: 0, w: 300, h: 200, ...more })

// ---- the code, and what it opens -------------------------------------------------------------------------------------

test('phone: a code is read as people type it, on both sides; anything else is not one', () => {
  for (const codeOf of [phone.codeOf, store.codeOf]) {
    assert.equal(codeOf('ab12-CD34 ef56-gh78'), 'AB12CD34EF56GH78')
    assert.equal(codeOf('OIL0 0000 0000 0000'), '0110000000000000', 'an O is a nought; an I and an L are ones')
    for (const no of ['', 'AB12', 'AB12-CD34-EF56-GH7', 'AB12-CD34-EF56-GH789', 'UB12-CD34-EF56-GH78', '../../../../etc/x']) assert.equal(codeOf(no), '', no)
  }
  assert.equal(phone.codeOf(undefined), '')
})

test('phone: a piece opens with its code and its name only, here and on the phone', async () => {
  const keys = phone.keysOf('AB12CD34EF56GH78')
  const other = phone.keysOf('AB12CD34EF56GH79')
  const there = await store.keysOf('AB12CD34EF56GH78')
  assert.equal(there.kid, keys.kid, 'the phone knows which copies its code is for')
  assert.notEqual(other.kid, keys.kid)
  const name = 'a'.repeat(40)
  const long = Buffer.from('the same words again. '.repeat(500))
  const short = Buffer.from('é')
  for (const [bytes, squeeze] of [[long, true], [long, false], [short, true], [Buffer.alloc(0), true]]) {
    const sealed = await phone.seal(keys, name, bytes, squeeze)
    assert.ok(phone.unseal(keys, name, sealed).equals(bytes))
    assert.ok(Buffer.from(await store.unseal(there, name, new Uint8Array(sealed))).equals(bytes), 'the phone opens it too')
  }
  const sealed = await phone.seal(keys, name, long)
  assert.ok(sealed.length < long.length / 10, 'a text goes packed small')
  assert.ok(!sealed.includes('same words'))
  assert.ok(!(await phone.seal(keys, name, long)).equals(sealed), 'never the same twice')
  const changed = Buffer.from(sealed)
  changed[40] ^= 1
  assert.throws(() => phone.unseal(keys, name, changed), 'changed on the server')
  assert.throws(() => phone.unseal(keys, 'b'.repeat(40), sealed), "passed off as another's")
  assert.throws(() => phone.unseal(other, name, sealed), 'another code')
  await assert.rejects(store.unseal(there, 'b'.repeat(40), new Uint8Array(sealed)))
  await assert.rejects(store.unseal(there, name, new Uint8Array(changed)))
})

// ---- what a board's cards become ------------------------------------------------------------------------------------

/** Packs a board, its pieces kept here as they are: { index, pieces, of(card) }. */
async function pack(cards, more = {}) {
  saveBoard({ cards, viewport: null, spaces: [{ id: 'main', name: 'Café' }, { id: 'other', name: 'Other' }], space: 'main', ...more.board })
  const all = new Map()
  const keep = b => {
    const name = `piece-${all.size}`
    all.set(name, b)
    return name
  }
  const pieces = { text: s => keep(Buffer.from(s)), json: v => keep(Buffer.from(JSON.stringify(v))), file: f => keep(fs.readFileSync(f)) }
  const index = await packBoard(cfg, readBoard(), { id: 'main', name: 'Café' }, pieces, more)
  return { index, all, of: c => index.cards.find(x => x.id === c.id), text: name => all.get(name).toString() }
}

test('phone: a private card, one on the shelf, and the kinds that stay never go, nor anything in them', async () => {
  const wages = tables.newTable(cfg, 'Wages', [['Who', 'Wage'], ['SECRET-NAME', '99999']])
  const group = card('section', 'g', { x: -2000, y: -2000, w: 900, h: 900, title: 'SECRET-GROUP', agents: 'private' })
  const away = card('section', 'a', { x: -2000, y: 2000, w: 900, h: 900, title: 'SECRET-AWAY', tucked: true, shelf: { at: 1 } })
  const open = card('note', sticky('Plain to see', 1), { agents: 'shared' })
  const cards = [
    open,
    card('note', sticky('SECRET-NOTE', 2), { agents: 'private' }),
    card('table', wages.path, { agents: 'private' }),
    card('chart', `${wages.path}#A1:B2|bar`),
    group,
    card('note', sticky('SECRET-IN-GROUP', 3), { x: -1900, y: -1900 }),
    card('item', show('secret.md', '# SECRET-PAGE'), { x: -1500, y: -1900 }),
    card('note', sticky('SECRET-PUT-AWAY', 4), { tucked: true, shelf: { at: 1, until: 2 } }),
    away,
    card('note', sticky('SECRET-IN-AWAY', 5), { x: -1900, y: 2100, inside: away.id }),
    card('snippets', 'snippets'),
    card('command', 'command:SECRET-COMMAND'),
    card('tasks', 'tasks'),
    card('later', 'later'),
    card('note', sticky('SECRET-OTHER-BOARD', 6), { space: 'other' }),
  ]
  const { index, all } = await pack(cards, { board: { links: [{ id: 'l1', from: open.id, to: cards[1].id, label: 'SECRET-ARROW' }] } })
  assert.deepEqual(index.cards.map(c => c.title), ['Plain to see'])
  for (const [name, bytes] of [['the index', Buffer.from(JSON.stringify(index))], ...all]) assert.ok(!bytes.includes('SECRET'), `${name}: ${bytes.toString().slice(0, 200)}`)
  assert.deepEqual(index.links, [], 'an arrow to a card that stays, stays')
  // the phone can say what it doesn't show: how many and which kinds, no names
  assert.deepEqual(index.stay, { private: 6, kinds: { snippets: 1, command: 1, tasks: 1, later: 1 } })
})

test('phone: what is tucked away goes along, and says that it is', async () => {
  const group = card('section', 'g', { x: -9000, y: 9000, w: 900, h: 900, title: 'Old plans', tucked: true })
  const held = card('note', sticky('In the group', 40), { x: -8900, y: 9100, inside: group.id })
  const tucked = card('note', sticky('On its own', 41), { tucked: true, veiled: true })
  const secret = card('note', sticky('SECRET-TUCKED', 42), { tucked: true, agents: 'private' })
  const open = card('note', sticky('On the board', 43))
  const { index, all, of } = await pack([group, held, tucked, secret, open])
  assert.deepEqual([group, held, tucked, open].map(c => of(c).away), [true, true, true, undefined])
  assert.deepEqual([index.cards.length, index.stay.private, of(tucked).title], [4, 1, 'Hidden'], 'private is private, and hidden is hidden, there too')
  for (const bytes of [Buffer.from(JSON.stringify(index)), ...all.values()]) assert.ok(!bytes.includes('SECRET'))
})

test('phone: a private group keeps all that is in it: groups in it, and what is drawn there or said of it', async () => {
  const group = card('section', 'g', { x: -5000, y: -5000, w: 2000, h: 2000, title: 'SECRET-GROUP', agents: 'private' })
  // (in it: an open group with a card, and a folded one that holds a card whose own place is elsewhere)
  const within = card('section', 'w', { x: -4900, y: -4900, w: 800, h: 800, title: 'SECRET-WITHIN' })
  const folded = card('section', 'f', { x: -4900, y: -3900, w: 800, h: 800, title: 'SECRET-FOLDED', folded: true })
  const deep = card('note', sticky('SECRET-DEEP', 30), { x: -4800, y: -4800 })
  const held = card('note', sticky('SECRET-HELD', 31), { x: 100, y: 100, inside: folded.id })
  const alone = card('note', sticky('SECRET-ALONE', 32), { x: 3000, y: 3000, agents: 'private' })
  const open = card('note', sticky('Plain to see', 33), { x: 5000, y: 5000 })
  const stop = (say, ...cards) => ({ cards: cards.map(c => c.id), say })
  const tour = card('tour', 't', { x: 6000, y: 6000, title: 'Round the board', tour: { stops: [stop('Here it is', open), stop('SECRET-STOP', deep), stop('SECRET-BOTH', open, alone)] } })
  const closed = card('tour', 't2', { x: 7000, y: 7000, title: 'SECRET-TOUR', tour: { stops: [stop('SECRET-ONLY', held)] } })
  const pen = { space: 'main', color: 'red' }
  const drawings = [
    { id: 'd1', ...pen, kind: 'text', text: 'SECRET-DRAWN', at: { x: -4000, y: -4000 } },
    { id: 'd2', ...pen, kind: 'text', text: 'SECRET-BESIDE', at: { x: 2900, y: 3100 } },
    { id: 'd3', ...pen, kind: 'box', rect: { x: 3020, y: 3020, w: 100, h: 60 } },
    { id: 'd4', ...pen, kind: 'pen', points: [[-4700, -4700], [-4600, -4650]] },
    { id: 'd5', ...pen, kind: 'text', text: 'Read this', at: { x: 5000, y: 5300 } },
  ]
  const { index, all } = await pack([group, within, folded, deep, held, alone, open, tour, closed], { board: { drawings } })
  assert.deepEqual(index.cards.map(c => c.title), ['Plain to see', 'Round the board'])
  assert.deepEqual(index.cards[1].stops.map(x => x.say), ['Here it is'])
  assert.deepEqual(index.drawings.map(d => d.id), ['d5'])
  for (const bytes of [Buffer.from(JSON.stringify(index)), ...all.values()]) assert.ok(!bytes.includes('SECRET'), bytes.toString().slice(0, 300))
  assert.equal(index.stay.private, 7)
})

test('phone: a chart goes as what it draws: the rest of its table stays, and so does one of a private table', async () => {
  const rows = [['Month', 'Sales', 'SECRET-WAGES'], ['Jan', '10', '777001'], ['Feb', '=B2*2', '777002']]
  const t = tables.newTable(cfg, 'Takings', rows, null)
  tables.writeTable(cfg, t.path, rows, undefined, { cols: [null, { type: 'money', symbol: '£', options: ['SECRET-CHOICE'] }, null] })
  // (the table is on a board that isn't on the phone: only its chart is here)
  const on = { spaces: [{ id: 'main', name: 'Café' }, { id: 'other', name: 'Other' }] }
  const chart = card('chart', `${t.path}#A1:B3|line`)
  const { of, text, all } = await pack([chart, card('table', t.path, { space: 'other' })], { board: on })
  assert.deepEqual([of(chart).title, of(chart).kind], ['Takings, A1:B3', 'line'], 'called as on the board')
  const drawn = JSON.parse(text(of(chart).body))
  assert.deepEqual([drawn.labels, drawn.series.map(x => [x.name, x.values])], [['Jan', 'Feb'], [['Sales', [10, 20]]]])
  for (const b of all.values()) assert.ok(!/SECRET|7770/.test(b.toString()), b.toString())
  // the same table marked private, or on a board that's kept private
  for (const [mark, board] of [[{ agents: 'private' }, on], [{}, { spaces: [on.spaces[0], { ...on.spaces[1], agents: 'private' }] }]]) {
    const { index } = await pack([chart, card('table', t.path, { space: 'other', ...mark })], { board })
    assert.deepEqual([index.cards.length, index.stay.private], [0, 1])
  }
})

test('phone: a card hidden on the board says only that; the rest is there for when it is asked for', async () => {
  const note = card('note', sticky('# My PIN\n\nIt is 4711', 7), { veiled: true, color: 'green', caption: { text: 'for the safe' } })
  const shape = card('shape', 's', { veiled: true, diagram: 'd1', shape: { kind: 'rounded', text: 'The 4711 safe' } })
  const { of, text } = await pack([note, shape])
  const { real, ...says } = of(note)
  assert.deepEqual([says.title, says.veiled, says.kind, says.color, says.x], ['Hidden', true, 'sticky', 'green', note.x])
  assert.ok(!/PIN|4711|safe/.test(JSON.stringify(says)))
  assert.deepEqual([real.title, real.cap], ['My PIN', 'for the safe'])
  assert.match(text(real.body), /4711/)
  assert.ok(store.piecesOf(of(note)).includes(real.body), 'the phone keeps what it needs for it')
  const { real: drawn, ...outline } = of(shape)
  assert.deepEqual([outline.title, outline.dia, outline.shape], ['Hidden', 'd1', { kind: 'rounded', text: '' }])
  assert.equal(drawn.shape.text, 'The 4711 safe')
})

test('phone: each kind of card has its words, its contents and its place', async () => {
  const t = tables.newTable(cfg, 'Costs', [['Item', 'Cost'], ['Oven', '320']])
  const d = drafts.newDraft(cfg, { kind: 'email', to: 'farm@example.com', subject: 'Milk', body: 'Two crates, please.', by: 'claude' })
  const ref = sticky('Shop\n\nBread and **salt**', 8)
  notes.setNoteMarks(cfg, ref, [{ text: 'salt', note: 'the coarse one' }])
  const cards = [
    card('note', ref, { color: 'green', caption: { text: 'For Friday', by: 'Claude' } }),
    card('table', t.path, { madeBy: 'Claude' }),
    card('chart', `${t.path}#A1:B2|bar`),
    card('draft', d.path),
    card('item', show('notes.md', '# What changed\n\n![the door](door.png) ![elsewhere](https://example.com/a.png) ![gone](gone.png)')),
    card('item', show('page.html', '<title>x</title><h1>Hello</h1>')),
    card('item', show('data.csv', 'a,b\n1,2')),
    card('shape', 's', { w: 60, h: 40, shape: { kind: 'rounded', text: 'Start' } }),
  ]
  write('work/door.png', 'not really a picture')
  const { index, of, text } = await pack(cards, { board: { links: [{ id: 'l1', from: cards[0].id, to: cards[1].id, label: 'feeds' }] } })
  const [note, table, chart, draft, md, html, csv, shape] = cards.map(of)
  assert.deepEqual([note.title, note.kind, note.color, note.cap, note.by], ['Shop', 'sticky', 'green', 'For Friday', undefined])
  assert.deepEqual([note.x, note.y, note.w, note.h], [cards[0].x, 0, 300, 200])
  assert.match(text(note.body), /Bread and \*\*salt/)
  assert.equal(JSON.parse(text(note.marks))[0].note, 'the coarse one')
  assert.deepEqual(JSON.parse(text(table.body)).rows, [['Item', 'Cost'], ['Oven', '320']])
  assert.equal(table.by, 'Claude')
  assert.deepEqual([chart.title, chart.kind, JSON.parse(text(chart.body)).series[0].values], ['Costs, A1:B2', 'bar', [320]])
  assert.equal(JSON.parse(text(draft.body)).to, 'farm@example.com')
  assert.deepEqual([md.by, md.fmt, Object.keys(md.assets)], ['Claude', 'markdown', ['door.png']], 'the picture beside it goes with it')
  assert.match(text(html.body), /<h1>Hello<\/h1>/)
  assert.ok(html.size >= text(html.body).length, 'how heavy the page is')
  assert.equal(text(csv.body), 'a,b\n1,2')
  assert.equal(shape.shape.text, 'Start')
  assert.deepEqual(index.links.map(l => l.label), ['feeds'])
  for (const c of index.cards) assert.ok(c.at > 0, `${c.title}: when it last changed`)
})

test("phone: one card's trouble is that card's only: its file gone, too big, or not one it can show", async () => {
  const gone = card('item', show('gone.md', 'soon gone'))
  const noteGone = card('note', 'stickies/never-there.md')
  const big = card('item', show('big.html', '<p>big</p>'))
  const talk = card('item', show('talk.mp3', 'a long talk'))
  const fine = card('note', sticky('Still here', 9))
  fs.rmSync(path.join(T, 'work', 'gone.md'))
  fs.truncateSync(path.join(T, 'work', 'big.html'), MAX_FILE + 1)
  fs.truncateSync(path.join(T, 'work', 'talk.mp3'), MAX_FILE + 2)
  const { index, all, of } = await pack([gone, noteGone, big, talk, fine])
  assert.equal(index.cards.length, 5)
  assert.deepEqual([of(gone).gone, of(gone).body], [true, undefined])
  assert.equal(of(noteGone).gone, true)
  assert.deepEqual([of(big).big, of(big).body], [MAX_FILE + 1, undefined])
  assert.deepEqual([of(talk).big, of(talk).blob], [MAX_FILE + 2, undefined])
  assert.equal(of(fine).title, 'Still here')
  for (const b of all.values()) assert.ok(b.length < MAX_FILE)
})

test('phone: what an agent just showed goes before any window has put it on the board, and once', async () => {
  const fresh = show('fresh.md', '# Hello', { title: 'Just made' })
  const placed = show('placed.md', '# Hello', { title: 'On the board already' })
  const c = card('item', placed)
  const { index } = await pack([c], { waiting: [{ id: fresh }, { id: placed }, { id: 'no-such-thing' }] })
  assert.deepEqual(index.cards.map(x => [x.id, x.title, x.x === undefined]), [[`new-${fresh}`, 'Just made', true], [c.id, 'On the board already', false]])
})

test('phone: a page takes the files it needs along, and only those in its own folder', () => {
  write('secret.txt', 'SECRET')
  write('site/look.css', 'body{background:url("img/dot.svg")} b{background:url(../secret.txt)} @media print{</style>}')
  write('site/img/dot.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
  write('site/run.js', 'start()')
  const page = write(
    'site/index.html',
    '<link rel="stylesheet" href="look.css"><link rel=icon href="img/dot.svg"><script src="run.js?v=2"></script><img alt=dot src="img/dot.svg"><img src="../secret.txt"><img src="https://example.com/a.png"><img src="gone.png"><p style="background:url(img/dot.svg)">hi</p>',
  )
  const out = standAlone(fs.readFileSync(page, 'utf8'), page)
  const b64 = s => Buffer.from(s).toString('base64')
  assert.ok(out.includes(`<script src="data:text/javascript;charset=utf-8;base64,${b64('start()')}">`), out)
  assert.equal(out.split(b64('<svg xmlns="http://www.w3.org/2000/svg"/>')).length - 1, 3, 'its picture: in the styles, as a picture, and in a style of its own')
  assert.ok(!out.includes('look.css') && /<style>body\{background:url\(data:image\/svg/.test(out))
  assert.ok(out.includes('<\\/style>'), "a style sheet can't end its own style")
  assert.ok(!out.includes(b64('SECRET')), 'nothing outside its folder')
  for (const left of ['../secret.txt', 'https://example.com/a.png', 'gone.png']) assert.ok(out.includes(left), `${left} stays as it was written`)
  // a picture in several sizes: the one that's inside is used, not a name the phone can't ask for; a film with its cover
  const dot = `data:image/svg+xml;base64,${b64('<svg xmlns="http://www.w3.org/2000/svg"/>')}`
  assert.equal(standAlone('<img src="img/dot.svg" srcset="img/dot.svg 1x, img/big.svg 2x">', page), `<img src="${dot}">`)
  assert.equal(standAlone('<img src="img/dot.svg" srcset="https://example.com/big.svg 2x">', page), `<img src="${dot}" srcset="https://example.com/big.svg 2x">`)
  assert.equal(standAlone('<video poster="img/dot.svg" src="run.js"></video>', page), `<video poster="${dot}" src="data:text/javascript;charset=utf-8;base64,${b64('start()')}"></video>`)
})

test('phone: a page or a text takes along nothing hidden, and nothing a link leads to elsewhere', async t => {
  const svg = word => `<svg xmlns="http://www.w3.org/2000/svg"><text>${word}</text></svg>`
  for (const [file, word] of [['far/plans.svg', 'SECRET-LINKED'], ['kept/.env', 'SECRET-KEY'], ['kept/.git/a.svg', 'SECRET-GIT'], ['kept/.draft.svg', 'SECRET-DRAFT'], ['kept/notes.txt', 'SECRET-TEXT'], ['kept/fine.svg', 'Fine']]) write(file, svg(word))
  try {
    fs.symlinkSync(path.join(T, 'far'), path.join(T, 'kept', 'link'), 'junction')
    fs.symlinkSync(path.join(T, 'far', 'plans.svg'), path.join(T, 'kept', 'one.svg'))
  } catch {
    t.diagnostic('this computer lets no links be made: looked at without them')
  }
  const names = ['.env', '.git/a.svg', '.draft.svg', 'notes.txt', 'link/plans.svg', 'one.svg', '../far/plans.svg', 'fine.svg']
  const page = write('kept/page.html', names.map(n => `<img src="${n}"><link rel="stylesheet" href="${n}"><script src="${n}"></script><p style="background:url(${n})">`).join('\n'))
  const out = standAlone(fs.readFileSync(page, 'utf8'), page)
  const inside = [...out.matchAll(/base64,([\w+/=]+)/g)].map(m => Buffer.from(m[1], 'base64').toString())
  assert.ok(inside.length >= 3 && inside.every(x => x.includes('Fine')), inside.join('\n'))
  assert.ok(!out.includes('SECRET'), 'nor as a style sheet')
  const text = write('kept/read.md', names.map(n => `![${n}](${n})`).join('\n'))
  const c = card('item', shown.addShown({ path: text, from: 'Claude · work' }).id)
  const { of, all } = await pack([c])
  assert.deepEqual(Object.keys(of(c).assets), ['fine.svg'])
  for (const b of all.values()) assert.ok(!/<text>SECRET/.test(b.toString()))
})

test('phone: an odd or broken page is gone through at once, and says what it says', () => {
  assert.equal(startOf('<title>No</title><style>a{}</style><script>no()</script><!-- no --><p>Yes</p>'), '<p>Yes</p>')
  assert.ok(startOf(`<p>${'word '.repeat(50_000)}</p>`).length < 110_000, 'only its start')
  const file = path.join(T, 'site', 'odd.html')
  const since = performance.now()
  for (const part of ['<', '<img ', '<img src=', '<img src="', '<link rel=stylesheet ', '<style>', '<style', 'url(', "url('", '<!--', '<script', '<head ', ' style="', ' src="a', '![', '![a](', '[', '\t', 'a=']) {
    const odd = part.repeat(Math.ceil(300_000 / part.length))
    for (const page of [odd, `<p>${odd}`, `${odd}>`]) {
      standAlone(page, file)
      startOf(page)
      picturesIn(page)
    }
  }
  // (57 pages of 300,000 letters: some used to take minutes each, with everything else in Cockpit waiting)
  assert.ok(performance.now() - since < 20_000, `${Math.round(performance.now() - since)} ms`)
})

test("phone: a page's small picture shows what it brings along, and no other picture on this computer", { skip: process.platform !== 'darwin' && 'only a Mac makes them' }, async () => {
  const picture = (name, color) => {
    // (a plain picture, as bmp: a head and its dots)
    const b = Buffer.alloc(54 + 120 * 120 * 4, Buffer.from(color))
    b.write('BM')
    ;[b.length, 0, 54, 40, 120, 120].forEach((v, i) => b.writeUInt32LE(v, 2 + i * 4))
    b.writeUInt16LE(1, 26), b.writeUInt16LE(32, 28), b.fill(0, 30, 54)
    return write(name, b)
  }
  const [own, other] = [picture('look/own.bmp', [0, 200, 0, 255]), picture('elsewhere/other.bmp', [0, 0, 255, 255])]
  const page = write('look/page.html', `<h1>Three pictures</h1><img src="own.bmp"><img src="../elsewhere/other.bmp"><img src="file://${other}">`)
  const face = await faceOfPage(standAlone(fs.readFileSync(page, 'utf8'), page))
  const dots = path.join(T, 'face.bmp')
  assert.equal(spawnSync('sips', ['-s', 'format', 'bmp', face, '--out', dots]).status, 0)
  const b = fs.readFileSync(dots)
  const step = b.readUInt16LE(28) / 8
  let [green, red] = [0, 0]
  for (let i = b.readUInt32LE(10); i + 2 < b.length; i += step) {
    if (b[i + 1] > 150 && b[i + 2] < 90) green++
    if (b[i + 2] > 180 && b[i + 1] < 90) red++
  }
  assert.ok(green > 1000, `${own}: ${green}`)
  assert.equal(red, 0)
})

test('phone: the pictures in a text, named as the page that draws it asks for them', () => {
  const all = [
    ['![a](a.png) ![a again](a.png "its title")', ['a.png']],
    ['![b](<my b (1).png>) ![c](my%20c%20(2).png)', ['my b (1).png', 'my%20c%20(2).png']],
    ['![d](sub/d\\_1.png) ![é](é.png)', ['sub/d_1.png', 'é.png']],
    ['<img width=3 src="e & f.jpg"> <img src=\'g&amp;h.jpg\'><img src=i.gif>', ['e & f.jpg', 'g&h.jpg', 'i.gif']],
    ['![no](https://x.y/z.png) ![no](/etc/x.png) ![no](#top) ![no](data:image/png;base64,AA) [no](no.png)', []],
    ['![the [old] one](old.png) ![](new.png)', ['old.png', 'new.png']],
  ]
  for (const [text, want] of all) assert.deepEqual(picturesIn(text), want, text)
  // a write-up with a picture inside it, cut off in the middle (only the first 8 MB of a file are read): passed over at
  // once. It used to take longer and longer with its length: minutes, with everything else in Cockpit waiting
  const long = 'A'.repeat(4_000_000)
  const since = performance.now()
  assert.deepEqual(picturesIn(`![a](a.png) ![in it](data:image/png;base64,${long}`), ['a.png'])
  assert.deepEqual(picturesIn(`![a](a.png) ![no end](${long}`), ['a.png'])
  assert.deepEqual(picturesIn(`![a](a.png) ![${long}`), ['a.png'])
  assert.ok(performance.now() - since < 2000, `${Math.round(performance.now() - since)} ms`)
})

// ---- sending, to the stand-in -----------------------------------------------------------------------------------------

const SERVER = phone.STANDIN()
const WWW = path.join(SERVER, 'www')
const STATE = path.join(process.env.COCKPIT_DATA, 'phone', 'state.json')
const pieces = () => (fs.existsSync(path.join(WWW, 'b')) ? fs.readdirSync(path.join(WWW, 'b')) : [])
/** What the phone finds there with a code: its boards, each with its cards' titles. */
async function onPhone(code = phone.readState().code, of = (_b, index) => index.cards.map(c => c.title)) {
  const keys = await store.keysOf(code)
  const open = async name => JSON.parse(Buffer.from(await store.unseal(keys, name, new Uint8Array(fs.readFileSync(path.join(WWW, 'b', name))))).toString())
  const out = {}
  for (const d of JSON.parse(fs.readFileSync(path.join(WWW, 'boards.json'), 'utf8')).devices.filter(d => d.kid === keys.kid))
    for (const b of (await open(d.list)).boards) out[b.name] = of(b, await open(b.index))
  return out
}
const until = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (await check()) return true
  return false
}

const hours = card('note', sticky('Opening hours', 20))
const milk = card('note', sticky('Milk', 21))
const letter = card('note', sticky('First letter', 22), { space: 'news' })
const own = card('note', sticky('SECRET-THOUGHTS', 23), { space: 'own' })
/** Three boards, these of them on the phone. */
const put = (...on) =>
  saveBoard({
    cards: [hours, milk, letter, own],
    viewport: null,
    space: 'main',
    spaces: [['main', 'Café'], ['news', 'News'], ['own', 'Thoughts']].map(([id, name]) => ({ id, name, ...(on.includes(id) ? { phone: true } : {}) })),
  })

test('phone: connecting a server sends nothing; a board put on the phone goes, and no other', needsPython, async () => {
  put()
  assert.deepEqual(phone.status(), { host: '' })
  for (const no of ['', 'just-a-name', '-oProxyCommand=x@y', 'me@host; ls']) assert.throws(() => phone.setup(no), /user@host/, no)
  phone.setup('standin')
  const s = await phone.check()
  assert.deepEqual([s.host, s.error, s.boards], ['standin', '', []])
  assert.match(s.link, /^https:\/\/server\.example\.ts\.net:4790\/#k=[0-9A-Z]{16}$/)
  await phone.send()
  assert.equal(fs.existsSync(path.join(WWW, 'boards.json')), false)
  assert.deepEqual(pieces(), [])

  put('main')
  await phone.send()
  assert.deepEqual(await onPhone(), { Café: ['Opening hours', 'Milk'] })
  assert.deepEqual(phone.status().boards, [{ id: 'main', name: 'Café', there: true, cards: 2 }])
  assert.equal(fs.readFileSync(path.join(WWW, 'assets', 'app.js'), 'utf8'), 'the page', 'and the page that shows it')
  // what's there says nothing without the code
  for (const file of [path.join(WWW, 'boards.json'), ...pieces().map(n => path.join(WWW, 'b', n))]) {
    const b = fs.readFileSync(file)
    for (const word of ['Café', 'Opening', 'Milk', 'SECRET']) assert.ok(!b.includes(word), file)
  }
  if (process.platform !== 'win32') assert.equal(fs.statSync(STATE).mode & 0o777, 0o600, 'the code is for the user only')
})

test('phone: only what changed goes again', needsPython, async () => {
  const before = pieces()
  assert.equal(before.length, 4, 'two notes, the board, and the list of boards')
  const at = phone.readState().sent.at
  await phone.send()
  assert.equal(phone.readState().sent.at, at, 'nothing changed: nothing is said')
  notes.writeNote(cfg, milk.ref, 'Milk\n\nand eggs')
  await phone.send()
  assert.equal(pieces().filter(n => !before.includes(n)).length, 3, 'the note, its board and the list')
  assert.equal(pieces().length, 4, 'and the three they were are gone')

  put('main', 'news')
  await phone.send()
  assert.deepEqual(await onPhone(), { Café: ['Opening hours', 'Milk'], News: ['First letter'] })
})

const since = code => onPhone(code, b => b.stopped ?? 0)
test('phone: a board no longer kept up to date stays there as it was, says since when, and goes once it is deleted', needsPython, async () => {
  const before = Date.now()
  put('news')
  await phone.send()
  const { Café: stopped, News: live } = await since()
  assert.ok(stopped >= before && stopped <= Date.now(), String(stopped))
  assert.equal(live, 0)
  const ofCafe = () => phone.status().boards.find(b => b.id === 'main')
  assert.deepEqual(ofCafe(), { id: 'main', name: 'Café', there: true, cards: 2, stopped })
  assert.throws(() => phone.takeOff('news'), /still kept up to date/)
  // what changes on it after that doesn't go; the other one's changes do, and the copy is still whole
  notes.writeNote(cfg, milk.ref, 'SECRET-LATER')
  notes.writeNote(cfg, letter.ref, 'Second letter')
  await phone.send()
  assert.deepEqual(await onPhone(), { News: ['Second letter'], Café: ['Opening hours', 'Milk'] })
  assert.equal((await since()).Café, stopped, 'since then, not since now')
  assert.equal(pieces().length, 6)
  const at = phone.readState().sent.at
  await phone.send()
  assert.equal(phone.readState().sent.at, at, 'nothing changed: nothing is said')
  // kept up to date again, it's as it is now
  notes.writeNote(cfg, milk.ref, 'Milk')
  put('main', 'news')
  await phone.send()
  assert.deepEqual([(await since()).Café, ofCafe().stopped], [0, undefined])
  // and with no board kept up to date at all, the copies stay until they're deleted, one by one
  put()
  await phone.send()
  assert.deepEqual(Object.keys(await onPhone()).sort(), ['Café', 'News'])
  phone.takeOff('news')
  assert.equal(phone.status().boards.find(b => b.id === 'news').leaving, true)
  await phone.send()
  assert.deepEqual(await onPhone(), { Café: ['Opening hours', 'Milk'] })
  assert.equal(pieces().length, 4)
  phone.takeOff('main')
  await phone.send()
  assert.deepEqual([await onPhone(), pieces(), phone.status().boards], [{}, [], []])
})

test('phone: an old copy goes when its board is deleted, when the code is another, and when the server has lost some of it', needsPython, async () => {
  const stop = async () => {
    put('main', 'news')
    await phone.send()
    put('news')
    await phone.send()
    assert.deepEqual(Object.keys(await onPhone()).sort(), ['Café', 'News'])
  }
  await stop()
  const b = readBoard()
  saveBoard({ ...b, cards: [letter], space: 'news', spaces: b.spaces.map(s => (s.id === 'main' ? { id: 'main', name: 'Café' } : s)).filter(s => s.id !== 'own') })
  await phone.send()
  assert.ok('Café' in (await onPhone()), 'emptied is not deleted')
  // (the first board is always there; so the other one is deleted)
  put('main', 'news')
  await phone.send()
  put('main')
  await phone.send()
  assert.ok((await since()).News)
  const all = readBoard()
  saveBoard({ ...all, cards: [hours, milk], spaces: all.spaces.filter(s => s.id !== 'news') })
  assert.equal(phone.status().boards.find(x => x.id === 'news').leaving, true)
  await phone.send()
  assert.deepEqual(Object.keys(await onPhone()), ['Café'])

  await stop()
  const { code } = phone.readState()
  phone.useCode('B'.repeat(16))
  await phone.send()
  assert.deepEqual([Object.keys(await onPhone()), await onPhone(code)], [['News'], {}])

  await stop()
  const lost = phone.readState().sent.boards.find(x => x.id === 'main').names[0]
  fs.rmSync(path.join(WWW, 'b', lost))
  notes.writeNote(cfg, letter.ref, 'Third letter')
  await phone.send()
  assert.deepEqual(await onPhone(), { News: ['Third letter'] })
  assert.equal(pieces().length, 3, 'and nothing of it is left behind')
  notes.writeNote(cfg, letter.ref, 'First letter')
  put()
  await phone.send()
  phone.takeOff('news')
  await phone.send()
  assert.deepEqual(pieces(), [])
})

test('phone: a board put on the phone goes at once, and so does the word that it stopped, or its copy', needsPython, async () => {
  // (the last send was just now: a change to a card would wait its turn)
  put('main')
  phone.changed()
  assert.ok(await until(async () => 'Café' in (await onPhone())), phone.status().error)
  put()
  phone.changed()
  assert.ok(await until(async () => (await since()).Café), phone.status().error)
  phone.takeOff('main')
  assert.ok(await until(() => !pieces().length), phone.status().error)
})

test("phone: a board that can't be read for a moment is no empty one: nothing is taken off the server", needsPython, async () => {
  put('main')
  await phone.send()
  const there = pieces().sort()
  const file = path.join(process.env.COCKPIT_DATA, 'board.json')
  const good = fs.readFileSync(file)
  try {
    // (cut short by a full disk; then not a file at all, as one held by another program is)
    fs.writeFileSync(file, good.subarray(0, 200))
    await assert.rejects(phone.send())
    fs.rmSync(file)
    fs.mkdirSync(file)
    await assert.rejects(phone.send(), /can't be read just now/)
    assert.match(phone.status().error, /can't be read just now/)
  } finally {
    fs.rmSync(file, { recursive: true })
    fs.writeFileSync(file, good)
  }
  assert.deepEqual(pieces().sort(), there)
  await phone.send()
  assert.deepEqual([phone.status().error, pieces().sort()], ['', there])
})

test('phone: a first send cut off leaves nothing behind: the board taken off again, or the server let go', needsPython, async () => {
  await phone.forget()
  // (the script ends, as with a dropped connection, just when it's told which boards there are)
  write('cut/sitecustomize.py', "import json, os\nread = json.loads\ndef loads(s, *a, **k):\n    v = read(s, *a, **k)\n    if isinstance(v, dict) and v.get('op') == 'commit':\n        os._exit(1)\n    return v\njson.loads = loads\n")
  const cutOff = async () => {
    phone.setup('standin')
    put('main')
    process.env.PYTHONPATH = path.join(T, 'cut')
    await assert.rejects(phone.send(), /ended the connection/)
    delete process.env.PYTHONPATH
    assert.ok(pieces().length >= 4, 'its pieces are there, on no board')
    assert.equal(phone.readState().sent, null)
    assert.throws(() => phone.setup('me@203.0.113.7'), /Disconnect standin first/)
  }
  await cutOff()
  put()
  await phone.send()
  assert.deepEqual([pieces(), phone.status().error], [[], ''])
  await phone.forget()
  await cutOff()
  await phone.forget()
  assert.deepEqual(pieces(), [])
  phone.setup('standin')
})

test('phone: a server set up anew, with none of it there, is given all of it again after a test', needsPython, async () => {
  put('main')
  await phone.send()
  fs.rmSync(SERVER, { recursive: true })
  await phone.check()
  await phone.send()
  assert.deepEqual(await onPhone(), { Café: ['Opening hours', 'Milk'] })
})

test('phone: letting go of the server ends what was due, and what was on its way', needsPython, async () => {
  put('main')
  await phone.send()
  // (a board just put on the phone goes in a moment; one going already ends first)
  put('main', 'news')
  phone.changed()
  await phone.forget()
  await new Promise(r => setTimeout(r, 1200))
  assert.deepEqual([pieces(), phone.status(), fs.existsSync(STATE)], [[], { host: '' }, false])
  phone.setup('standin')
  const going = phone.send()
  await phone.forget()
  await going
  assert.deepEqual([pieces(), phone.status(), fs.existsSync(STATE)], [[], { host: '' }, false])
  phone.changed()
  await phone.send()
  assert.deepEqual([pieces(), fs.existsSync(STATE)], [[], false], 'nothing goes while there is no server')
  phone.setup('standin')
})

test("phone: a server that lets this computer in with a key of the user's own, or not at all, is not set up yet", { skip: needsPython.skip || (process.platform === 'win32' && "Windows has its own ssh, which can't be stood in for") }, async () => {
  await phone.forget()
  put()
  // (ssh, stood in for: what it does is in the file `as`)
  const as = path.join(T, 'ssh', 'as')
  write('ssh/ssh', `#!/bin/sh\nfor last; do :; done\necho "$@" > "${as}.asked"\ncase "$(cat "${as}")" in\n  refused) echo 'me@203.0.113.7: Permission denied (publickey).' >&2; exit 255;;\n  shell) echo 'Welcome to the server'; exec /bin/sh -c "$last";;\n  *) echo '"Welcome"'; exec "${PYTHON}" "${fileURLToPath(new URL('../server/data/phone/receive.py', import.meta.url))}" "${path.join(T, 'ssh', 'server')}";;\nesac\n`)
  fs.chmodSync(path.join(T, 'ssh', 'ssh'), 0o755)
  fs.mkdirSync(path.join(T, 'ssh', 'server'))
  const PATH = process.env.PATH
  process.env.PATH = `${path.join(T, 'ssh')}:${PATH}`
  try {
    fs.writeFileSync(as, 'refused')
    phone.setup('me@203.0.113.7')
    const s = await phone.check()
    assert.deepEqual([s.refused, /Permission denied/.test(s.error)], [true, true])
    assert.match(s.setup, /authorized_keys/)
    // (something changes on a board, before the user has run that: it's still what's to be done)
    await phone.send()
    assert.deepEqual([phone.status().refused, phone.status().error], [true, s.error])
    fs.writeFileSync(as, 'shell')
    const own = await phone.check()
    assert.deepEqual([own.refused, own.error], [true, "Your server let this computer in with a key of your own, not with Cockpit's"])
    const asked = fs.readFileSync(`${as}.asked`, 'utf8')
    assert.match(asked, / cockpit-phone@203\.0\.113\.7 echo /, 'it signs in to the account made for it')
    for (const no of ['IdentitiesOnly=yes', 'IdentityAgent=none', 'ControlPath=none', 'RemoteCommand=none']) assert.ok(asked.includes(`-o ${no}`), `${no}: ${asked}`)
    fs.writeFileSync(as, 'script')
    const fine = await phone.check()
    assert.deepEqual([fine.refused, fine.error, fine.address], [false, '', 'https://server.example.ts.net:4790/'])
  } finally {
    await phone.forget()
    process.env.PATH = PATH
  }
  phone.setup('standin')
})

test('phone: with too much open on this computer a try fails, and Cockpit goes on', { skip: needsPython.skip || (process.platform === 'win32' && 'Windows counts in another way') }, () => {
  const home = path.join(T, 'full')
  const go = `
    import fs from 'node:fs'
    const phone = await import(${JSON.stringify(new URL('../server/lib/phone.js', import.meta.url).href)})
    const { shrunk } = await import(${JSON.stringify(new URL('../server/lib/phone-pictures.js', import.meta.url).href)})
    phone.setup('standin')
    phone.status()
    const open = []
    try { for (;;) open.push(fs.openSync('/dev/null', 'r')) } catch {}
    open.splice(0, 3).forEach(f => fs.closeSync(f))
    const { error } = await phone.check()
    const small = await shrunk(process.execPath, 100)
    open.forEach(f => fs.closeSync(f))
    const after = await phone.check()
    fs.writeSync(1, JSON.stringify([error, after.error, small]))
    process.exit(0)`
  // (detached, a group of its own: Node 22 ends its whole group when a program that never started is stopped, and that
  // took GitHub's Mac down with the 0.2.114 release on it)
  const r = spawnSync('/bin/sh', ['-c', `ulimit -n 200; exec "$0" --input-type=module -e "$1"`, process.execPath, go], { env: { ...process.env, COCKPIT_HOME: home, COCKPIT_DATA: path.join(home, 'data') }, encoding: 'utf8', detached: true })
  assert.deepEqual([r.status, r.signal], [0, null], r.stderr)
  const [error, after, small] = JSON.parse(r.stdout)
  assert.match(error, /Could not start Python/)
  assert.equal(after, '')
  assert.equal(small, null)
})

test("phone: an older Cockpit doesn't put its own page over a newer one's", needsPython, async () => {
  put('main')
  await phone.send()
  const app = path.join(SERVER, 'app.json')
  const now = JSON.parse(fs.readFileSync(app, 'utf8'))
  assert.deepEqual(Object.keys(now.files).sort(), ['assets/app.js', 'index.html'])
  fs.writeFileSync(app, JSON.stringify({ version: '999.0.0', files: { 'index.html': 'another' } }))
  put('main')
  await phone.send()
  assert.equal(JSON.parse(fs.readFileSync(app, 'utf8')).version, '999.0.0')
  fs.writeFileSync(app, JSON.stringify({ version: '0.0.1', files: { 'index.html': 'another' } }))
  notes.writeNote(cfg, milk.ref, 'Milk\n\nand more eggs')
  await phone.send()
  assert.deepEqual(JSON.parse(fs.readFileSync(app, 'utf8')), now, 'over an older one it does')
})

test('phone: another computer with the same code shows its boards there too, and takes only its own off', needsPython, async () => {
  const first = fs.readFileSync(STATE, 'utf8')
  const { code } = JSON.parse(first)
  const one = pieces().length
  // (the other computer: connected on its own, with a code of its own, until it's given the first one's)
  fs.writeFileSync(STATE, JSON.stringify({ host: 'standin', device: 'othercomputer', code: 'A'.repeat(16) }))
  put('news')
  await phone.send()
  assert.deepEqual([Object.keys(await onPhone(code)), Object.keys(await onPhone())], [['Café'], ['News']])
  assert.throws(() => phone.useCode('nope'), /16 letters and numbers/)
  phone.useCode(code.toLowerCase())
  await phone.send()
  assert.deepEqual(await onPhone(code), { Café: ['Opening hours', 'Milk'], News: ['First letter'] })
  assert.deepEqual(await onPhone('A'.repeat(16)), {}, 'its copies under the code before are gone')
  assert.equal(pieces().length, one + 3)
  await phone.forget()
  assert.deepEqual(await onPhone(code), { Café: ['Opening hours', 'Milk'] })
  assert.equal(pieces().length, one)
  fs.writeFileSync(STATE, first)
  phone.setup('standin')
})

test("phone: while the server can't be reached it says so, and lets go of nothing by itself", needsPython, async () => {
  put('main')
  notes.writeNote(cfg, milk.ref, 'Milk, and bread')
  process.env.COCKPIT_PYTHON = path.join(T, 'not-there')
  try {
    await assert.rejects(phone.send(), /Could not start/)
    assert.match(phone.status().error, /Could not start/)
    put()
    const { at } = phone.readState().sent
    await assert.rejects(phone.send(), /Could not start/)
    assert.deepEqual(phone.status().boards, [{ id: 'main', name: 'Café', there: true, cards: 2, stopped: at }], 'as old as the last time the server was reached')
    phone.takeOff('main')
    assert.deepEqual(phone.status().boards, [{ id: 'main', name: 'Café', there: true, cards: 2, leaving: true }], 'deleted here, still there')
    await assert.rejects(phone.forget(), /couldn't be taken off your server/)
    assert.throws(() => phone.setup('me@203.0.113.7'), /Disconnect standin first/, 'its copies would be left behind')
    assert.equal(phone.status().host, 'standin')
  } finally {
    process.env.COCKPIT_PYTHON = PYTHON
  }
  await phone.send()
  assert.deepEqual([phone.status().error, phone.status().boards, pieces()], ['', [], []])
})

test('phone: letting go of the server takes everything off it, and its code is never used again', needsPython, async () => {
  put('main')
  await phone.send()
  const { code } = phone.readState()
  assert.deepEqual(await phone.forget(), { host: '' })
  assert.deepEqual([pieces(), fs.existsSync(STATE)], [[], false])
  assert.notEqual(phone.setup('standin').link.slice(-16), code)
  // or, when it's gone for good, without it
  await phone.send()
  process.env.COCKPIT_PYTHON = path.join(T, 'not-there')
  try {
    assert.deepEqual(await phone.forget({ anyway: true }), { host: '' })
  } finally {
    process.env.COCKPIT_PYTHON = PYTHON
  }
  fs.rmSync(SERVER, { recursive: true, force: true })
})

// ---- the script on the server -------------------------------------------------------------------------------------------

const SCRIPT = fileURLToPath(new URL('../server/data/phone/receive.py', import.meta.url))
/** One conversation with it, on a folder: its answers. (A Buffer goes as it is: the bytes that follow a line.) */
function talk(folder, ...says) {
  const input = Buffer.concat(says.map(s => (Buffer.isBuffer(s) ? s : Buffer.from(typeof s === 'string' ? s : `${JSON.stringify(s)}\n`))))
  const r = spawnSync(PYTHON, [SCRIPT, folder], { input, encoding: 'utf8', windowsHide: true })
  assert.equal(r.stderr, '')
  return r.stdout.split('\n').filter(Boolean).map(l => JSON.parse(l))
}
/** Every file in a folder, by its path. */
const filesIn = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort() : [])

test('phone: the script on the server writes pieces and the page where they belong, and nothing else', needsPython, () => {
  const around = path.join(T, 'around')
  const folder = path.join(around, 'server')
  fs.mkdirSync(folder, { recursive: true })
  const n = 'a'.repeat(40)
  const two = Buffer.from('ab')
  const no = [
    ['it does five things', { op: 'run', what: 'ls' }, 'not json\n', '[]\n', '{"op":"__init__"}\n'],
    ['a piece has one kind of name', ...['../../x', `${n}/..`, n.slice(1), n.toUpperCase(), `${n}\n`, '', null, [n]].map(name => [{ op: 'put', name, size: 2 }, two])],
    ['a size is a number, and not too big', ...[-1, 1.5, '2', true, null, 41 * 1024 * 1024].map(size => [{ op: 'put', name: n, size }, two])],
    ['a file of the page stays in the page', ...['../x.html', '/etc/x', 'b/x', 'boards.json', '.hidden', 'assets/.hidden', 'a/b/c/d.js', 'a\\..\\x', 'x\0y', '', null].map(p => [{ op: 'app', path: p, size: 2 }, two])],
    ['it asks for known names', ...[{ names: ['../x'] }, { names: n }, {}, { device: '../../x', names: [n] }, { device: undefined, names: [n] }].map(more => ({ op: 'have', device: 'computer1', ...more }))],
    ['a board names what is there', { op: 'commit', device: 'computer1', kid: 'a'.repeat(12), list: n, names: [n] }, { op: 'commit', device: 'computer1', kid: 'a'.repeat(12), list: n, names: [] }, { op: 'commit', device: '../../x', kid: 'a'.repeat(12), list: '', names: [] }, { op: 'commit', device: 'computer1', kid: '../x', list: '', names: [] }],
  ]
  for (const [why, ...asks] of no)
    for (const ask of asks) {
      const got = talk(folder, ...[ask].flat())
      assert.equal(got.length, 1, `${why}: ${JSON.stringify(ask)}`)
      assert.ok(got[0].error, `${why}: ${JSON.stringify(ask)}`)
    }
  // (half a piece, when the connection drops: nothing of it)
  assert.deepEqual(talk(folder, { op: 'put', name: n, size: 20 }, two), [])
  assert.deepEqual(filesIn(around).filter(f => !f.endsWith('.lock')), [])

  const b = 'b'.repeat(40)
  const sha = '5f7f11f4b89befa92c9451ffa5c81e184c5ce3c9'
  const app = { version: '1.0.0', files: { 'index.html': sha } }
  const [hello, have, done] = talk(folder, { op: 'hello' }, { op: 'have', device: 'computer1', names: [n, b] }, { op: 'put', name: n, size: 2 }, two, { op: 'put', name: b, size: 2 }, two, { op: 'app', path: 'index.html', size: 2 }, two, { op: 'commit', device: 'computer1', kid: 'a'.repeat(12), list: n, names: [n, b], app: { ...app, files: { 'index.html': 'not its sum' } } })
  // (native: Windows can give the temp folder under a short name, RUNNER~1, and only this writes it out as the script does)
  assert.equal(hello.folder, fs.realpathSync.native(path.join(folder, 'www')))
  assert.deepEqual(have.missing, [n, b])
  assert.match(done.error, /did not arrive whole/)
})

test('phone: the script on the server clears away what nobody needs any more', needsPython, () => {
  const folder = path.join(T, 'cleared')
  const [n, list, left, newer] = ['a', 'b', 'c', 'd'].map(x => x.repeat(40))
  const two = Buffer.from('ab')
  const app = { version: '1.0.0', files: { 'index.html': 'da23614e02469a0d7c7bd1bdab5c9c474b1904dc' } }
  const commit = { op: 'commit', device: 'computer1', kid: 'a'.repeat(12), list, names: [n, list] }
  const put = name => [{ op: 'put', name, size: 2 }, two]
  const page = file => [{ op: 'app', path: file, size: 2 }, two]
  assert.deepEqual(talk(folder, ...put(n), ...put(list), ...put(left), ...put(newer), ...page('index.html'), ...page('assets/old.js'), { ...commit, app }).at(-1), { ok: true, removed: 0 })
  const old = days => new Date(Date.now() - days * 86_400_000)
  fs.utimesSync(path.join(folder, 'www', 'b', left), old(2), old(2))
  fs.utimesSync(path.join(folder, 'www', 'assets', 'old.js'), old(8), old(8))
  assert.deepEqual(talk(folder, { ...commit, names: [list], app }).at(-1), { ok: true, removed: 2 })
  // the piece it had at once; one that never got as far as a board after a day; a file of an older page after a week
  assert.deepEqual(filesIn(path.join(folder, 'www')), [`b/${list}`, `b/${newer}`, 'boards.json', 'index.html'])
})

test('phone: the script on the server knows what was coming: cut off, it goes with the next word from that computer, and no other', needsPython, () => {
  const folder = path.join(T, 'coming')
  const [list, mine, came, empty, others] = ['a', 'b', 'c', 'd', 'e'].map(x => x.repeat(40))
  const two = Buffer.from('ab')
  const put = name => [{ op: 'put', name, size: 2 }, two]
  const have = (device, ...names) => ({ op: 'have', device, names })
  const commit = (device, ...names) => ({ op: 'commit', device, kid: 'a'.repeat(12), list: names[0] ?? '', names })
  const there = () => filesIn(path.join(folder, 'www', 'b'))
  // the first computer's connection drops after one piece; then the second one sends a board of its own
  talk(folder, have('computer1', list, came), ...put(came))
  assert.equal(talk(folder, have('computer2', others), ...put(others), commit('computer2', others)).at(-1).removed, 0)
  assert.deepEqual(there(), [came, others], "the other's commit leaves it alone")
  // (one with nothing in it, from a full disk, is as good as not there)
  fs.writeFileSync(path.join(folder, 'www', 'b', empty), '')
  assert.deepEqual(talk(folder, have('computer1', list, mine, came, empty))[0].missing, [list, mine, empty])
  // the first one comes back with another board: what came for the one before goes
  talk(folder, have('computer1', list, mine), ...put(list), ...put(mine))
  assert.match(talk(folder, commit('computer1', list, mine, empty))[0].error, /did not arrive/)
  assert.equal(talk(folder, commit('computer1', list, mine)).at(-1).ok, true)
  assert.deepEqual(there().filter(n => n !== empty), [list, mine, others])
  assert.deepEqual(filesIn(path.join(folder, 'state')), ['computer1.json', 'computer2.json'])
  // and one that never comes back is given a day
  talk(folder, have('computer3', came), ...put(came))
  const dayAgo = new Date(Date.now() - 90_000_000)
  for (const f of ['state/computer3.coming', `www/b/${came}`]) fs.utimesSync(path.join(folder, f), dayAgo, dayAgo)
  talk(folder, commit('computer2'))
  assert.deepEqual(there().filter(n => n !== empty), [list, mine])
  assert.deepEqual(filesIn(path.join(folder, 'state')), ['computer1.json'])
})

test('phone: what to run on the server makes an account of its own, lets this computer in to run the script, and nothing more', { skip: (process.platform === 'win32' && 'the server is not Windows') || (!fs.existsSync('/usr/bin/python3') && 'no /usr/bin/python3 here') }, async () => {
  put()
  // (a server stood in for: what only root may do there is written down in `ran`; the account is known once it's made)
  const at = path.join(T, 'srv', 'cockpit-phone')
  const ran = path.join(T, 'bin', 'ran')
  const serves = path.join(T, 'bin', 'serves.json')
  const user = path.join(T, 'bin', 'user')
  const program = (name, does) => fs.chmodSync(write(`bin/${name}`, `#!/bin/sh\n${does}\n`), 0o755)
  program('sudo', 'exec "$@"')
  program('id', `[ -f "${user}" ]`)
  program('getent', `cat "${user}"`)
  program('useradd', `echo "useradd $@" >> "${ran}"; echo "cockpit-phone:x:997:985::${at}:/bin/sh" > "${user}"`)
  program('chown', `echo "chown $@" >> "${ran}"`)
  program('sshd', 'echo "allowusers me"')
  // (it reads what it's given, as one that asks something would: the rest of the setup mustn't be that)
  program('tailscale', `if [ "$2" = status ]; then cat "${serves}"; else cat > /dev/null; echo "tailscale $@" >> "${ran}"; fi`)
  fs.mkdirSync(path.dirname(at))
  const { setup } = phone.setup('me@203.0.113.7')
  assert.ok(!/__[A-Z]/.test(setup.replace(fs.readFileSync(SCRIPT, 'utf8').trimEnd(), '')), 'nothing left to fill in')
  const text = setup.replaceAll('/srv/cockpit-phone', at)
  const sh = (t, input) => spawnSync('/bin/bash', ['-c', t], { env: { PATH: `${path.join(T, 'bin')}:${process.env.PATH}`, HOME: T }, encoding: 'utf8', input })
  const did = () => (fs.existsSync(ran) ? fs.readFileSync(ran, 'utf8').trim().split('\n') : [])

  // the port, the folder or the name is something else's: it says so, and leaves all of it alone
  const site = (port, shows) => JSON.stringify({ Web: { [`server.example.ts.net:${port}`]: { Handlers: { '/': shows } } } })
  fs.writeFileSync(serves, site(4790, { Proxy: 'http://127.0.0.1:3000' }))
  const no = why => {
    const r = sh(text)
    assert.equal(r.status, 1)
    assert.match(r.stderr, why)
    assert.deepEqual(did(), [])
  }
  no(/shows http:\/\/127\.0\.0\.1:3000 on port 4790 already\. Nothing was changed/)
  fs.writeFileSync(serves, site(8443, { Proxy: 'http://127.0.0.1:3000' }))
  fs.mkdirSync(at)
  no(/is there already, from something else/)
  fs.rmdirSync(at)
  fs.writeFileSync(user, 'cockpit-phone:x:1000:1000::/home/someone:/bin/sh\n')
  no(/another account called cockpit-phone/)
  assert.equal(fs.existsSync(at), false)
  fs.rmSync(user)

  // then it's done; run again, or for a second computer, there's one account and each key once
  const keys = path.join(at, '.ssh', 'authorized_keys')
  for (let i = 0; i < 2; i++) {
    const r = sh(text)
    assert.deepEqual([r.status, r.stderr], [0, ''])
    assert.match(r.stdout, /add cockpit-phone there\.\nYour server is ready/, 'and it says what its SSH settings keep out')
    fs.writeFileSync(serves, site(4790, { Path: path.join(at, 'data', 'www') }))
    if (!i) fs.writeFileSync(keys, `restrict,command="x" ssh-ed25519 AAAAother cockpit-phone\n${fs.readFileSync(keys, 'utf8')}`)
  }
  assert.equal(did().filter(x => x.startsWith('useradd')).length, 1)
  assert.equal(did().at(-1), `tailscale serve --bg --https=4790 ${at}/data/www`)
  assert.equal(fs.readFileSync(path.join(at, 'receive.py'), 'utf8'), fs.readFileSync(SCRIPT, 'utf8'))
  const lines = fs.readFileSync(keys, 'utf8').split('\n')
  assert.deepEqual([lines.length, lines[0], lines[2]], [3, 'restrict,command="x" ssh-ed25519 AAAAother cockpit-phone', ''], lines.join('\n'))
  // the account writes in its data folder only; the script and the keys are root's, for it to read
  const mode = f => (fs.statSync(path.join(at, f)).mode & 0o777).toString(8)
  assert.deepEqual(['', '.ssh', '.ssh/authorized_keys', 'receive.py', 'data', 'data/www'].map(mode), ['750', '750', '640', '640', '700', '755'])
  assert.deepEqual(did().filter(x => x.startsWith('chown cockpit-phone')), Array(2).fill(`chown cockpit-phone:cockpit-phone ${at}/data ${at}/data/www`))
  // the line as the server reads it: that one command, whatever else is asked for
  const [, command, key] = /^restrict,command="((?:[^"\\]|\\.)*)" (ssh-ed25519 \S+ cockpit-phone)$/.exec(lines[1])
  assert.equal(key, fs.readFileSync(path.join(process.env.COCKPIT_DATA, 'phone', 'key.pub'), 'utf8').trim())
  const r = sh(command.replace(/\\(.)/g, '$1'), '{"op":"hello"}\n')
  assert.equal(JSON.parse(r.stdout).folder, fs.realpathSync(path.join(at, 'data', 'www')), r.stderr)
  assert.deepEqual(await phone.forget(), { host: '' })
})

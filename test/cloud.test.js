// The cloud space's sync (server/lib/cloud.js), against the stand-in gate: the same contract as the VPS gate, on a folder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-cloud-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
const { loadConfig } = await import('../server/lib/config.js')
const cloud = await import('../server/lib/cloud.js')
const tables = await import('../server/lib/tables.js')
const cfg = loadConfig()
const notes = cfg.notesDir
const write = (rel, text) => (fs.mkdirSync(path.dirname(path.join(notes, rel)), { recursive: true }), fs.writeFileSync(path.join(notes, rel), text))
const read = rel => fs.readFileSync(path.join(notes, rel), 'utf8')
const there = () => cloud.standinGate({ op: 'list' })
const node = (id, type, ref, x = 0, y = 0, extra = {}) => ({ id, type, ref, x, y, w: 300, h: 280, ...extra })

test('cloud: not connected, no sync; a host must be user@host or the stand-in', async () => {
  await assert.rejects(cloud.sync(cfg, []), /Connect the cloud space/)
  assert.throws(() => cloud.setup('not a host'), /user@host/)
  assert.equal(cloud.setup('standin').host, 'standin')
  // Connect's test goes through the gate: the stand-in answers, a refusing VPS says it's the key
  assert.deepEqual(await cloud.check(), { ok: true, cards: 0 })
  const refused = await cloud.check({ gate: () => Promise.reject(new Error('Could not reach the cloud: zuki@host: Permission denied (publickey).')) })
  assert.equal(refused.ok, false)
  assert.equal(refused.refused, true, 'the key the VPS does not know yet')
  assert.match(cloud.status().error, /Permission denied/)
  assert.deepEqual(await cloud.check(), { ok: true, cards: 0 }, 'and fine again: the error cleared')
  assert.equal(cloud.status().error, '')
})

test('cloud: a note goes up, an edit there comes down, an edit on both sides keeps both', async () => {
  write('stickies/plan.md', 'Plan\n\nfirst line\n')
  let r = await cloud.sync(cfg, [node('n1', 'note', 'stickies/plan.md', 10, 20)])
  const up = there().notes
  assert.equal(up.length, 1, 'the note is on the VPS')
  assert.equal(up[0].text, 'Plan\n\nfirst line\n')
  const id = up[0].id
  assert.deepEqual(r.cards.map(c => [c.id, c.cloud, c.ref]), [['n1', id, 'stickies/plan.md']])

  // edited there (Claude on the VPS): it comes down into the file
  cloud.standinGate({ op: 'save', items: [{ kind: 'note', id, rev: up[0].rev, text: 'Plan\n\nedited on the VPS\n', by: 'Claude (VPS)' }] })
  r = await cloud.sync(cfg, [node('n1', 'note', 'stickies/plan.md', 10, 20)])
  assert.equal(read('stickies/plan.md'), 'Plan\n\nedited on the VPS\n')
  assert.equal(r.conflicts.length, 0)

  // edited on both sides before a sync: theirs in the file, ours as a new card beside it
  const now = there().notes[0]
  cloud.standinGate({ op: 'save', items: [{ kind: 'note', id, rev: now.rev, text: 'Plan\n\ntheirs\n' }] })
  write('stickies/plan.md', 'Plan\n\nours\n')
  r = await cloud.sync(cfg, [node('n1', 'note', 'stickies/plan.md', 10, 20)])
  assert.equal(read('stickies/plan.md'), 'Plan\n\ntheirs\n', 'the file takes theirs')
  assert.equal(r.conflicts.length, 1)
  const copy = r.cards.find(c => c.cloud === r.conflicts[0].copy)
  assert.ok(copy && copy.id === null && copy.ref, 'ours comes back as a new card for the board to add')
  assert.equal(read(copy.ref), 'Plan\n\nours\n')
})

test('cloud: a table goes up with its column settings; one made there comes down; removing archives it there', async () => {
  const t = tables.newTable(cfg, 'Budget', [['Item', 'Cost'], ['Venue', '1200']])
  tables.writeTable(cfg, t.path, t.rows, undefined, { columns: [null, { type: 'currency', symbol: '€' }] })
  const base = (await cloud.sync(cfg, [])).cards.filter(c => c.type === 'note').map(c => node(c.id ?? `n-${c.cloud}`, 'note', c.ref, c.x, c.y))
  let r = await cloud.sync(cfg, [...base, node('t1', 'table', t.path, 400, 0)])
  const up = there().tables
  assert.equal(up.length, 1)
  assert.equal(up[0].title, 'Budget')
  assert.deepEqual(up[0].rows, [['Item', 'Cost'], ['Venue', '1200']])
  assert.equal(up[0].meta.columns[1].type, 'currency', 'its column settings too')

  // made there: comes down as a table file under tables/cloud, its card placed
  cloud.standinGate({ op: 'save', items: [{ kind: 'table', title: 'From the VPS', rows: [['A'], ['1']], by: 'Claude (VPS)' }] })
  r = await cloud.sync(cfg, [...base, node('t1', 'table', t.path, 400, 0)])
  const made = r.cards.find(c => c.type === 'table' && c.id === null)
  assert.ok(made, 'a new card for the board')
  assert.equal(made.ref, 'tables/cloud/From the VPS.csv')
  assert.deepEqual(tables.readTable(cfg, made.ref).rows, [['A'], ['1']])

  // the board took it, then the person took the first table off: it is archived there, not deleted
  const withNew = [...base, node('t1', 'table', t.path, 400, 0), node('t2', 'table', made.ref, 800, 0)]
  await cloud.sync(cfg, withNew)
  r = await cloud.sync(cfg, withNew.filter(n => n.id !== 't1'))
  assert.deepEqual(there().tables.map(x => x.title), ['From the VPS'])
  assert.ok(!r.cards.some(c => c.ref === t.path), 'its card is gone')
  const db = JSON.parse(fs.readFileSync(path.join(process.env.COCKPIT_DATA, 'cloud', 'standin', 'space.json'), 'utf8'))
  assert.ok(db.archive.some(a => a.title === 'Budget'), 'kept in the archive')

  // an empty list is a board not loaded yet: nothing is taken off
  await cloud.sync(cfg, [])
  assert.equal(there().tables.length, 1)
})

test('cloud: where cards lie goes up when moved here, and comes down when moved there', async () => {
  const now = await cloud.sync(cfg, [])
  const nodes = now.cards.map(c => node(c.id ?? `x-${c.cloud}`, c.type, c.ref, c.x, c.y))
  await cloud.sync(cfg, nodes)
  // moved here
  const moved = nodes.map((n, i) => (i === 0 ? { ...n, x: 999 } : n))
  await cloud.sync(cfg, moved)
  const lay = there().layout
  assert.equal(lay.cards.find(c => c.x === 999)?.id !== undefined, true, 'the new place is on the VPS')
  // moved there
  const cards = lay.cards.map(c => (c.x === 999 ? { ...c, y: 555 } : c))
  cloud.standinGate({ op: 'save', items: [{ kind: 'layout', rev: lay.rev, cards }] })
  const r = await cloud.sync(cfg, moved)
  assert.ok(r.cards.some(c => c.x === 999 && c.y === 555), 'comes down to the board')
  // nothing changed: no new arrangement is sent
  const rev = there().layout.rev
  await cloud.sync(cfg, r.cards.map(c => node(c.id ?? `x-${c.cloud}`, c.type, c.ref, c.x, c.y)))
  assert.equal(there().layout.rev, rev, 'an unchanged board sends nothing')
})

test('cloud: a note emptied here never blanks it there; its text comes back', async () => {
  const words = 'Keep me\n\nwords from the VPS\n'
  write('stickies/keep.md', words)
  await cloud.sync(cfg, [node('k1', 'note', 'stickies/keep.md')])
  const id = there().notes.find(n => n.text.startsWith('Keep me')).id
  write('stickies/keep.md', '')
  await cloud.sync(cfg, [node('k1', 'note', 'stickies/keep.md')])
  const n = there().notes.find(x => x.id === id)
  assert.equal(n.text, words, 'still whole there')
  assert.equal(n.rev, 1, 'never saved blank')
  assert.equal(read('stickies/keep.md'), words, 'and back here')
})

test('the stand-in never takes a half-written space for an empty one (its next save would wipe the space)', async () => {
  const file = path.join(process.env.COCKPIT_DATA, 'cloud', 'standin', 'space.json')
  const whole = fs.readFileSync(file, 'utf8')
  fs.writeFileSync(file, whole.slice(0, 20))
  const r = cloud.standinGate({ op: 'save', items: [{ kind: 'note', text: 'should not land' }] })
  assert.match(r.error, /can't be read/)
  assert.equal(fs.readFileSync(file, 'utf8'), whole.slice(0, 20), 'nothing written over it')
  fs.writeFileSync(file, whole)
  assert.ok(cloud.standinGate({ op: 'list' }).notes, 'read again once whole')
})

test('cloud: a note and a section taken off here in one go both stay off (the arrangement is read again after the removal)', async () => {
  write('stickies/stay.md', 'Stay\n')
  let board = [node('st1', 'note', 'stickies/stay.md')]
  await cloud.sync(cfg, board)
  // a note made on the VPS, then a section made here
  cloud.standinGate({ op: 'save', by: 'Claude', items: [{ kind: 'note', text: 'From the VPS\n' }] })
  let r = await cloud.sync(cfg, board)
  board = [...board, node('v1', 'note', r.cards.find(c => c.id === null).ref), { id: 'sec1', type: 'section', title: 'Old section', x: 0, y: 400, w: 600, h: 300 }]
  await cloud.sync(cfg, board)
  await cloud.sync(cfg, board)
  assert.ok(there().layout.cards.some(c => c.title === 'Old section'), 'the section is there')

  board = board.filter(n => n.id === 'st1')
  r = await cloud.sync(cfg, board)
  assert.ok(!there().notes.some(n => n.text.startsWith('From the VPS')), 'the note is off there')
  assert.ok(!there().layout.cards.some(c => c.title === 'Old section'), 'and so is the section')
  assert.ok(!r.cards.some(c => c.type === 'section' || c.id === null), 'nothing for the board to put back')
})

test('cloud: a removal the VPS refuses is said, kept off this board, and tried again; never put back as new', async () => {
  write('stickies/base.md', 'Base\n')
  let board = [node('b1', 'note', 'stickies/base.md')]
  await cloud.sync(cfg, board)
  cloud.standinGate({ op: 'save', by: 'Claude', items: [{ kind: 'note', text: 'Stubborn\n' }] })
  let r = await cloud.sync(cfg, board)
  board = [...board, node('sb1', 'note', r.cards.find(c => c.id === null).ref)]
  await cloud.sync(cfg, board)
  await cloud.sync(cfg, board)
  const refusing = async req => (req.op === 'save' && req.items.some(i => i.kind === 'remove') ? { results: req.items.map(() => ({ status: 403, error: 'not yours to remove' })) } : cloud.standinGate(req))
  board = board.filter(n => n.id === 'b1')
  r = await cloud.sync(cfg, board, { gate: refusing })
  assert.deepEqual(r.refused.map(x => x.error), ['not yours to remove'])
  assert.ok(!r.cards.some(c => c.id === null), 'not put back on the board')
  r = await cloud.sync(cfg, board, { gate: refusing })
  assert.equal(r.refused.length, 1, 'tried again')
  assert.ok(!r.cards.some(c => c.id === null), 'still not put back')
  // the VPS takes it next time
  r = await cloud.sync(cfg, board)
  assert.equal(r.refused.length, 0)
  assert.ok(!there().notes.some(n => n.text.startsWith('Stubborn')), 'off there now')
})

test('cloud: two syncs at once send a new note up once, not twice', async () => {
  write('stickies/twice.md', 'Twice\n\nonly once\n')
  const board = [node('tw1', 'note', 'stickies/twice.md')]
  await Promise.all([cloud.sync(cfg, board), cloud.sync(cfg, board)])
  assert.equal(there().notes.filter(n => n.text.startsWith('Twice')).length, 1)
})

test('cloud: a round that fails half way still remembers what went up (no duplicate next round)', async () => {
  write('stickies/half-a.md', 'HalfA\n')
  write('stickies/half-b.md', 'HalfB\n')
  const board = [node('ha', 'note', 'stickies/half-a.md'), node('hb', 'note', 'stickies/half-b.md')]
  let saves = 0
  const dying = async req => {
    if (req.op === 'save') {
      saves++
      if (saves === 2) throw new Error('connection lost')
    }
    return cloud.standinGate(req)
  }
  await assert.rejects(cloud.sync(cfg, board, { gate: dying }), /connection lost/)
  await cloud.sync(cfg, board)
  const on = there().notes
  assert.equal(on.filter(n => n.text.startsWith('HalfA')).length, 1, 'A went up once')
  assert.equal(on.filter(n => n.text.startsWith('HalfB')).length, 1, 'B went up once')
})

test('cloud: what comes down never overwrites a note edited here while the round waited', async () => {
  write('stickies/race.md', 'Race\n\nbase\n')
  write('stickies/race-other.md', 'Other\n')
  const a = node('ra', 'note', 'stickies/race.md')
  await cloud.sync(cfg, [a])
  const id = there().notes.find(n => n.text.startsWith('Race')).id
  const cur = there().notes.find(n => n.id === id)
  cloud.standinGate({ op: 'save', items: [{ kind: 'note', id, rev: cur.rev, text: 'Race\n\ntheirs\n' }] })
  let edited = false
  // the file is edited here while another card is being sent
  const racing = async req => {
    if (req.op === 'save' && !edited) {
      edited = true
      write('stickies/race.md', 'Race\n\nours, typed meanwhile\n')
      const later = new Date(Date.now() + 5000)
      fs.utimesSync(path.join(notes, 'stickies/race.md'), later, later)
    }
    return cloud.standinGate(req)
  }
  await cloud.sync(cfg, [a, node('rb', 'note', 'stickies/race-other.md')], { gate: racing })
  assert.equal(read('stickies/race.md'), 'Race\n\nours, typed meanwhile\n', 'the edit made here stays')
  // the next round sees both sides changed: theirs in the file, ours kept as a copy
  const r = await cloud.sync(cfg, [a, node('rb', 'note', 'stickies/race-other.md')])
  assert.equal(r.conflicts.length, 1)
  assert.equal(read('stickies/race.md'), 'Race\n\ntheirs\n')
  assert.equal(read(r.cards.find(c => c.cloud === r.conflicts[0].copy).ref), 'Race\n\nours, typed meanwhile\n')
})

test('cloud: a note taken off there while this board had its space closed goes here too, and is never sent up again as new (21 Dec)', async () => {
  write('stickies/back.md', 'Comes back?\n')
  let r = await cloud.sync(cfg, [node('b1', 'note', 'stickies/back.md')])
  const id = r.cards.find(c => c.id === 'b1').cloud
  // seen once more, then taken off on the VPS (or by the other computer)
  r = await cloud.sync(cfg, [node('b1', 'note', 'stickies/back.md')])
  cloud.standinGate({ op: 'save', items: [{ kind: 'remove', id }] })
  // the board still shows it (its space was closed when it went): the round takes it off here, sends nothing up
  r = await cloud.sync(cfg, [node('b1', 'note', 'stickies/back.md')])
  assert.deepEqual(r.drop, ['stickies/back.md'], 'the board is told to take it off')
  assert.ok(!there().notes.some(n => n.text === 'Comes back?\n'), 'not put back up')
  // and if the board still had it next round (a window that missed the answer), still not sent up
  r = await cloud.sync(cfg, [node('b1', 'note', 'stickies/back.md')])
  assert.deepEqual(r.drop, ['stickies/back.md'])
  assert.ok(!there().notes.some(n => n.text === 'Comes back?\n'), 'still not put back up')
})

test("cloud: a cloud note's card on a board that never knew it was removed (another computer's state) is dropped by the VPS's tombstones", async () => {
  // made there, then removed there, before this Cockpit's state ever knew it: only its file and card are here
  const made = cloud.standinGate({ op: 'save', items: [{ kind: 'note', text: 'Elsewhere\n' }] }).results[0].item
  cloud.standinGate({ op: 'save', items: [{ kind: 'remove', id: made.id }] })
  write(`stickies/cloud-${made.id}.md`, 'Elsewhere\n')
  const r = await cloud.sync(cfg, [node('e1', 'note', `stickies/cloud-${made.id}.md`)])
  assert.deepEqual(r.drop, [`stickies/cloud-${made.id}.md`])
  assert.ok(!there().notes.some(n => n.text === 'Elsewhere\n'), 'not put back up')
})

// ---- contract v2: every card kind, arrows, drawings, comments and questions (21 Dec) ---------------------------------
const shown = await import('../server/lib/shown.js')
const drafts = await import('../server/lib/drafts.js')
const study = await import('../server/lib/study.js')
const commentsLib = await import('../server/lib/comments.js')
const questionsLib = await import('../server/lib/questions.js')
const CLOUD = path.join(T, 'data', 'cloud')
const fresh = () => {
  fs.rmSync(CLOUD, { recursive: true, force: true })
  cloud.setup('standin')
}
/** The VPS side's own writes (its MCP): one save, answering the first result. */
const vps = (item, by = 'Claude (VPS)') => cloud.standinGate({ op: 'save', by, vps: true, items: [item] }).results[0]
const vpsCard = (type, card, files, extra = {}) => vps({ kind: 'card', type, card, ...(files ? { files } : {}), ...extra }).item
/** A gate that counts what is asked of it. */
const counting = () => {
  const ops = []
  return { ops, gate: async req => (ops.push(req.op), cloud.standinGate(req)) }
}
const nodeFor = (r, cloudId) => ({ ...r.cards.find(c => c.cloud === cloudId) })
/** The nodes of what a round answered, as the board would hold them. */
const asNodes = r => r.cards.map(c => ({ ...c, id: c.id ?? `cloud-${c.cloud}` }))

test('cloud v2: a page goes up with its file; a caption and an edit made there come down; its file is fetched only when it changed', async () => {
  fresh()
  const e = shown.addShown({ content: '<h1>Plan</h1><p>first</p>', format: 'html', title: 'The plan' })
  const spy = counting()
  const n = { id: 'i1', type: 'item', ref: e.id, x: 10, y: 20, w: 400, h: 360, madeBy: 'Claude', caption: { text: 'Where we are', pin: true } }
  let r = await cloud.sync(cfg, [n], { gate: spy.gate })
  const up = there().cards
  assert.equal(up.length, 1)
  assert.equal(up[0].type, 'item')
  assert.equal(up[0].card.entry.title, 'The plan')
  assert.equal(up[0].card.entry.kind, 'content')
  assert.equal(up[0].card.ref, 'content.html')
  assert.equal(up[0].card.madeBy, 'Claude')
  assert.equal(up[0].card.caption.text, 'Where we are')
  assert.ok(!('x' in up[0].card) && !('w' in up[0].card), 'where it lies is the layout')
  const full = cloud.standinGate({ op: 'get', ids: [up[0].id] }).cards[0]
  assert.equal(full.files['content.html'].text, '<h1>Plan</h1><p>first</p>')
  const id = up[0].id
  assert.ok(r.cards.some(c => c.id === 'i1' && c.cloud === id))

  // nothing changed: nothing fetched, nothing sent
  spy.ops.length = 0
  r = await cloud.sync(cfg, [n], { gate: spy.gate })
  assert.deepEqual(spy.ops.filter(o => o !== 'list'), [], 'a quiet round only lists')

  // a caption changed there: the files weren't, so none are fetched
  const cur = there().cards[0]
  vpsCard('item', { ...cur.card, caption: { text: 'Edited there', by: 'Mira' } }, undefined, { id, rev: cur.rev })
  spy.ops.length = 0
  r = await cloud.sync(cfg, [n], { gate: spy.gate })
  assert.ok(!spy.ops.includes('get'), 'no file changed, no get')
  assert.deepEqual(r.cards.find(c => c.id === 'i1').fields.caption, { text: 'Edited there', by: 'Mira' }, "Mira's caption.by is kept")

  // the page itself edited there: fetched, written here
  const cur2 = there().cards[0]
  vpsCard('item', cur2.card, { 'content.html': { text: '<h1>Plan</h1><p>second</p>' } }, { id, rev: cur2.rev })
  spy.ops.length = 0
  r = await cloud.sync(cfg, [n], { gate: spy.gate })
  assert.equal(spy.ops.filter(o => o === 'get').length, 1)
  assert.equal(fs.readFileSync(shown.getShown(e.id).path, 'utf8'), '<h1>Plan</h1><p>second</p>')
})

test('cloud v2: a link, a picture and written text keep their entry; a picture goes up as bytes and a card of the VPS shows here', async () => {
  fresh()
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const file = path.join(T, 'pic.png')
  fs.writeFileSync(file, png)
  const pic = shown.addShown({ path: file, title: 'Diagram' })
  const text = shown.addShown({ content: '# Notes\n\nwords', format: 'markdown', title: 'Notes' })
  const r = await cloud.sync(cfg, [{ id: 'p1', type: 'item', ref: pic.id, x: 0, y: 0, w: 400, h: 360 }, { id: 'p2', type: 'item', ref: text.id, x: 500, y: 0, w: 400, h: 360 }])
  const cards = there().cards
  const up = cards.find(c => c.card.entry.kind === 'file')
  assert.equal(up.files['pic.png'].size, png.length)
  assert.equal(up.files['pic.png'].mime, 'image/png')
  const bytes = cloud.standinGate({ op: 'get', ids: [up.id] }).cards[0].files['pic.png']
  assert.deepEqual(Buffer.from(bytes.b64, 'base64'), png)
  assert.ok(cards.some(c => c.card.ref === 'content.md'))
  assert.equal(r.conflicts.length, 0)

  // made on the VPS: a page, a link and a picture show here as items
  vpsCard('item', { ref: 'content.html', entry: { kind: 'content', format: 'html', title: 'From the VPS' }, madeBy: 'Claude (VPS)' }, { 'content.html': { text: '<p>hello</p>' } })
  vpsCard('item', { ref: '', entry: { kind: 'link', format: 'link', url: 'https://example.com/', title: 'A link', siteName: 'example.com' } })
  vpsCard('item', { ref: 'x.png', entry: { kind: 'file', format: 'image', title: 'Their picture' } }, { 'x.png': { b64: png.toString('base64'), mime: 'image/png' } })
  const r2 = await cloud.sync(cfg, asNodes(r))
  const made = r2.cards.filter(c => c.type === 'item' && c.id.startsWith('cloud-'))
  assert.equal(made.length, 3)
  const byTitle = Object.fromEntries(made.map(c => [shown.getShown(c.ref).title, shown.getShown(c.ref)]))
  assert.equal(fs.readFileSync(byTitle['From the VPS'].path, 'utf8'), '<p>hello</p>')
  assert.equal(byTitle['A link'].url, 'https://example.com/')
  assert.deepEqual(fs.readFileSync(byTitle['Their picture'].path), png)
  assert.equal(made.find(c => shown.getShown(c.ref).title === 'From the VPS').fields.madeBy, 'Claude (VPS)')
})

test('cloud v2: a draft and a study deck round trip; edits there come down, edits here go up', async () => {
  fresh()
  const d = drafts.newDraft(cfg, { kind: 'email', to: 'ana@example.com', subject: 'Hello', body: 'Hi Ana', by: 'claude' })
  const deck = study.newDeck(cfg, 'Capitals', [{ q: 'France?', a: 'Paris' }])
  const nodes = [
    { id: 'd1', type: 'draft', ref: d.path, x: 0, y: 0, w: 420, h: 380 },
    { id: 's1', type: 'study', ref: deck.path, x: 500, y: 0, w: 420, h: 360 },
  ]
  let r = await cloud.sync(cfg, nodes)
  const cards = there().cards
  assert.deepEqual(cards.map(c => c.type).sort(), ['draft', 'study'])
  const dr = cloud.standinGate({ op: 'get', ids: [cards.find(c => c.type === 'draft').id] }).cards[0]
  assert.deepEqual(JSON.parse(dr.files['draft.json'].text), { kind: 'email', to: 'ana@example.com', subject: 'Hello', body: 'Hi Ana', by: 'claude' })
  assert.deepEqual(JSON.parse(cloud.standinGate({ op: 'get', ids: [cards.find(c => c.type === 'study').id] }).cards[0].files['deck.json'].text).cards.map(c => c.q), ['France?'])

  // edited there
  const cur = cards.find(c => c.type === 'draft')
  vpsCard('draft', cur.card, { 'draft.json': { text: JSON.stringify({ kind: 'email', to: 'ana@example.com', subject: 'Hello', body: 'Hi Ana, a better one', by: 'claude' }) } }, { id: cur.id, rev: cur.rev })
  r = await cloud.sync(cfg, nodes)
  assert.equal(drafts.readDraft(cfg, d.path).body, 'Hi Ana, a better one')
  // edited here
  drafts.saveDraft(cfg, d.path, { body: 'Mine now' })
  r = await cloud.sync(cfg, nodes)
  assert.equal(JSON.parse(cloud.standinGate({ op: 'get', ids: [cur.id] }).cards[0].files['draft.json'].text).body, 'Mine now')
  assert.equal(r.conflicts.length, 0)

  // a deck and a draft made on the VPS come down as files here
  vpsCard('study', { ref: 'deck.json' }, { 'deck.json': { text: JSON.stringify({ title: 'From there', cards: [{ id: 'a', q: 'Q?', a: 'A' }], results: {} }) } })
  vpsCard('draft', { ref: 'draft.json' }, { 'draft.json': { text: JSON.stringify({ kind: 'message', to: '#team', subject: '', body: 'ping', by: 'claude' }) } })
  r = await cloud.sync(cfg, nodes)
  const sd = r.cards.find(c => c.type === 'study' && c.id.startsWith('cloud-'))
  const dd = r.cards.find(c => c.type === 'draft' && c.id.startsWith('cloud-'))
  assert.equal(study.readDeck(cfg, sd.ref).title, 'From there')
  assert.equal(drafts.readDraft(cfg, dd.ref).body, 'ping')
  assert.equal(drafts.readDraft(cfg, dd.ref).kind, 'message')
})

test('cloud v2: shapes, tours and listens go up with cloud ids inside, and come down with board ids', async () => {
  fresh()
  write('stickies/t.md', 'A note\n')
  const shape = { kind: 'diamond', text: 'Decide', color: 'blue' }
  const nodes = [
    { id: 'n1', type: 'note', ref: 'stickies/t.md', x: 0, y: 0, w: 300, h: 280 },
    { id: 'sh1', type: 'shape', ref: 'sh1', x: 400, y: 0, w: 200, h: 100, shape, madeBy: 'Claude' },
    { id: 'tr1', type: 'tour', ref: 'tour:1', x: 0, y: 400, w: 300, h: 160, title: 'Walk', tour: { stops: [{ cards: ['n1', 'sh1', 'pc-only'], say: 'Look here' }, { cards: ['pc-only'], say: 'Never up' }], by: 'Claude' } },
    { id: 'li1', type: 'listen', ref: 'listen:1', x: 400, y: 400, w: 300, h: 160, title: 'Story', listen: { parts: [{ say: 'Once upon', title: 'One' }], by: 'Claude' } },
  ]
  const r = await cloud.sync(cfg, nodes)
  const up = there()
  const byType = t => up.cards.find(c => c.type === t)
  assert.deepEqual(byType('shape').card, { ref: '', shape, madeBy: 'Claude' })
  const noteId = up.notes[0].id
  const tour = byType('tour')
  assert.deepEqual(tour.card.tour.stops, [{ cards: [noteId, byType('shape').id], say: 'Look here' }], 'cloud ids, the PC-only card and its stop left out')
  assert.equal(tour.card.title, 'Walk')
  assert.equal(byType('listen').card.listen.parts[0].say, 'Once upon')
  assert.equal(up.layout.cards.filter(c => ['shape', 'tour', 'listen'].includes(c.type)).length, 3, 'each is placed in the layout')

  // a tour made on the VPS comes down with this board's ids
  const shapeId = byType('shape').id
  vpsCard('tour', { ref: '', title: 'There', tour: { stops: [{ cards: [noteId, shapeId], say: 'Over here' }], by: 'Claude' }, madeBy: 'Claude (VPS)' })
  const r2 = await cloud.sync(cfg, asNodes(r).map(c => ({ ...nodes.find(n => n.id === c.id), ...c, ...(nodes.find(n => n.id === c.id) || {}) })))
  const made = r2.cards.find(c => c.fields?.title === 'There')
  assert.deepEqual(made.fields.tour.stops[0].cards, ['n1', 'sh1'])
  assert.equal(made.fields.madeBy, 'Claude (VPS)')
  assert.ok(made.id.startsWith('cloud-'))
})

test('cloud v2: a chart follows its table by cloud id; a folder goes up as a listing; the PC panels never go up', async () => {
  fresh()
  const t = tables.newTable(cfg, 'Sales', [['Month', 'Cost'], ['Jan', '1'], ['Feb', '2']])
  const dir = path.join(T, 'a-folder')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'one.txt'), 'x')
  const nodes = [
    { id: 't1', type: 'table', ref: t.path, x: 0, y: 0, w: 520, h: 320 },
    { id: 'c1', type: 'chart', ref: `${t.path}#A1:B3|bar`, x: 600, y: 0, w: 420, h: 300 },
    { id: 'f1', type: 'folder', ref: dir, x: 0, y: 400, w: 360, h: 320 },
    { id: 'x1', type: 'snippets', ref: 'snippets', x: 0, y: 800, w: 300, h: 300 },
    { id: 'x2', type: 'tasks', ref: 'tasks', x: 0, y: 900, w: 300, h: 300 },
    { id: 'x3', type: 'outputs', ref: 'g', x: 0, y: 900, w: 300, h: 300 },
    { id: 'x4', type: 'chat', ref: 'c', title: 'Chat', x: 0, y: 900, w: 300, h: 300 },
    { id: 'x5', type: 'questions', ref: 'q', x: 0, y: 900, w: 300, h: 300 },
  ]
  const r = await cloud.sync(cfg, nodes)
  const up = there()
  const tableId = up.tables[0].id
  assert.equal(up.cards.find(c => c.type === 'chart').card.ref, `${tableId}#A1:B3|bar`)
  const folder = up.cards.find(c => c.type === 'folder')
  assert.equal(folder.card.folder.path, dir)
  assert.deepEqual(JSON.parse(cloud.standinGate({ op: 'get', ids: [folder.id] }).cards[0].files['listing.json'].text).entries.map(e => e.name), ['one.txt'])
  assert.deepEqual(up.cards.map(c => c.type).sort(), ['chart', 'folder'], 'no panel went up')
  assert.ok(!r.cards.some(c => ['snippets', 'tasks', 'outputs', 'chat', 'questions'].includes(c.type)))

  // a chart of a table made there comes down naming the local table file
  vps({ kind: 'table', title: 'Pie (data)', rows: [['A', 'N'], ['x', '1']] })
  const tid = there().tables.find(x => x.title === 'Pie (data)').id
  vpsCard('chart', { ref: `${tid}#A1:B2|pie`, madeBy: 'Claude (VPS)' })
  const r2 = await cloud.sync(cfg, asNodes(r).filter(c => c.id && !c.id.startsWith('cloud-')).map(c => nodes.find(n => n.id === c.id) || c))
  const ch = r2.cards.find(c => c.type === 'chart' && c.id.startsWith('cloud-'))
  const tbl = r2.cards.find(c => c.type === 'table' && c.id === null)
  assert.equal(ch.ref, `${tbl.ref}#A1:B2|pie`)
})

test('cloud v2: caption, locked and veiled of a note go up in a record beside it, and come down', async () => {
  fresh()
  write('stickies/cap.md', 'Caption me\n')
  let n = { id: 'c1', type: 'note', ref: 'stickies/cap.md', x: 0, y: 0, w: 300, h: 280 }
  let r = await cloud.sync(cfg, [n])
  assert.equal(there().cards.length, 0, 'a plain note needs no record of its own')
  n = { ...n, caption: { text: 'What it is' }, locked: true, veiled: true, madeBy: 'Claude' }
  r = await cloud.sync(cfg, [n])
  const noteId = there().notes[0].id
  const ov = there().cards[0]
  assert.equal(ov.id, noteId, 'the same id as the note')
  assert.equal(ov.type, 'note')
  assert.deepEqual(ov.card, { caption: { text: 'What it is' }, locked: true, veiled: true, madeBy: 'Claude' })
  assert.equal(there().layout.cards.filter(c => c.id === noteId).length, 1, 'not placed twice')
  // setCaption on the VPS
  vpsCard('note', { ...ov.card, caption: { text: 'Said there', by: 'Mira' } }, undefined, { id: noteId, rev: ov.rev })
  r = await cloud.sync(cfg, [n])
  assert.deepEqual(r.cards.find(c => c.id === 'c1').fields.caption, { text: 'Said there', by: 'Mira' })
  // a caption on a note that never had a record, made there
  write('stickies/cap2.md', 'Another\n')
  await cloud.sync(cfg, [n, { id: 'c2', type: 'note', ref: 'stickies/cap2.md', x: 500, y: 0, w: 300, h: 280 }])
  const id2 = there().notes.find(x => x.text === 'Another\n').id
  assert.equal(vpsCard('note', { caption: { text: 'Cap there', by: 'Claude (VPS)' } }, undefined, { id: id2 }).rev, 1)
  r = await cloud.sync(cfg, [n, { id: 'c2', type: 'note', ref: 'stickies/cap2.md', x: 500, y: 0, w: 300, h: 280 }])
  assert.equal(r.cards.find(c => c.id === 'c2').fields.caption.text, 'Cap there')
  // taken off here: the note and its record go together, listed once as a note
  await cloud.sync(cfg, [n])
  assert.ok(!there().cards.some(c => c.id === id2))
  assert.deepEqual(there().removed.filter(x => x.id === id2).map(x => x.kind), ['note'])
})

test('cloud v2: a shape changed on both sides keeps theirs, and ours as a copy; a removal both ways, and tombstones, for every kind', async () => {
  fresh()
  const sh = { id: 'sh1', type: 'shape', ref: 'sh1', x: 0, y: 0, w: 200, h: 100, shape: { kind: 'rect', text: 'v1' } }
  await cloud.sync(cfg, [sh])
  const cur = there().cards[0]
  vpsCard('shape', { ref: '', shape: { kind: 'rect', text: 'theirs' } }, undefined, { id: cur.id, rev: cur.rev })
  const r = await cloud.sync(cfg, [{ ...sh, shape: { kind: 'rect', text: 'ours' } }])
  assert.equal(r.conflicts.length, 1)
  assert.equal(r.cards.find(c => c.id === 'sh1').fields.shape.text, 'theirs')
  const copy = r.cards.find(c => c.cloud === r.conflicts[0].copy)
  assert.equal(copy.fields.shape.text, 'ours', 'ours comes back as a new card')

  // removed here: archived there, tombstone with its kind
  const d = drafts.newDraft(cfg, { kind: 'email', subject: 'Gone soon', body: 'x' })
  const nodes = [{ ...sh, shape: { kind: 'rect', text: 'theirs' } }, { id: 'dr', type: 'draft', ref: d.path, x: 0, y: 300, w: 420, h: 380 }]
  await cloud.sync(cfg, nodes)
  await cloud.sync(cfg, nodes)
  const draftId = there().cards.find(c => c.type === 'draft').id
  await cloud.sync(cfg, [nodes[0]])
  assert.ok(!there().cards.some(c => c.id === draftId))
  assert.deepEqual(there().removed.find(x => x.id === draftId)?.kind, 'card')

  // removed there: the board is told to take the node off, once; nothing goes up again
  const shId = there().cards.find(c => c.type === 'shape' && c.card.shape.text === 'theirs').id
  vps({ kind: 'remove', id: shId })
  let r2 = await cloud.sync(cfg, [nodes[0]])
  assert.deepEqual(r2.dropNodes, ['sh1'])
  assert.ok(!there().cards.some(c => c.id === shId))
  r2 = await cloud.sync(cfg, [nodes[0]])
  assert.ok(!there().cards.some(c => c.type === 'shape' && c.card.shape.text === 'theirs'), 'not put back up while the board still showed it')

  // a board that never knew it was removed (state lost): its cloud-<id> node is dropped by the tombstone, never sent up
  const made = vpsCard('shape', { ref: '', shape: { kind: 'pill', text: 'elsewhere' } })
  vps({ kind: 'remove', id: made.id })
  fs.rmSync(path.join(CLOUD, 'state.json'))
  cloud.setup('standin')
  const r3 = await cloud.sync(cfg, [{ id: `cloud-${made.id}`, type: 'shape', ref: `cloud-${made.id}`, x: 0, y: 0, w: 200, h: 100, shape: { kind: 'pill', text: 'elsewhere' } }], { gate: req => Promise.resolve(cloud.standinGate(req)) })
  assert.deepEqual(r3.dropNodes, [`cloud-${made.id}`])
  assert.ok(!there().cards.some(c => c.card.shape?.text === 'elsewhere'))
})

test('cloud v2: arrows and drawings go up with cloud ids, come down with board ids, and merge when both sides changed', async () => {
  fresh()
  write('stickies/a1.md', 'A\n')
  const nodes = [
    { id: 'n1', type: 'note', ref: 'stickies/a1.md', x: 0, y: 0, w: 300, h: 280 },
    { id: 'sh1', type: 'shape', ref: 'sh1', x: 400, y: 0, w: 200, h: 100, shape: { kind: 'rect', text: 'B' } },
  ]
  let r = await cloud.sync(cfg, nodes, { space: 'cloud', links: [{ id: 'l1', from: 'n1', to: 'sh1', label: 'then' }, { id: 'l2', from: 'n1', to: 'pc-only' }], drawings: [{ id: 'd1', kind: 'box', space: 'cloud', color: 'red', rect: { x: 1, y: 2, w: 30, h: 40 } }, { id: 'd2', kind: 'box', space: 'main', color: 'red', rect: { x: 1, y: 2, w: 3, h: 4 } }] })
  const up = there()
  const noteId = up.notes[0].id
  const shapeId = up.cards.find(c => c.type === 'shape').id
  assert.deepEqual(up.arrows.items, [{ id: 'l1', from: noteId, to: shapeId, label: 'then' }], 'only the arrow between cards of the space')
  assert.deepEqual(up.drawings.items.map(d => d.id), ['d1'])
  assert.ok(!('space' in up.drawings.items[0]), 'no space up there')
  assert.equal(r.links, undefined, 'nothing to change here')

  // an arrow and a drawing from the VPS
  const arrows = there().arrows
  vps({ kind: 'arrows', rev: arrows.rev, items: [...arrows.items, { id: 'v1', from: shapeId, to: noteId, dash: true }] })
  const dr = there().drawings
  vps({ kind: 'drawings', rev: dr.rev, items: [...dr.items, { id: 'v2', kind: 'text', color: 'blue', at: { x: 5, y: 6 }, text: 'hi', madeBy: 'Claude' }] })
  const links = [{ id: 'l1', from: 'n1', to: 'sh1', label: 'then' }]
  r = await cloud.sync(cfg, nodes, { space: 'cloud', links, drawings: [{ id: 'd1', kind: 'box', space: 'cloud', color: 'red', rect: { x: 1, y: 2, w: 30, h: 40 } }] })
  assert.deepEqual(r.links.map(l => [l.id, l.from, l.to]).sort(), [['l1', 'n1', 'sh1'], ['v1', 'sh1', 'n1']])
  assert.deepEqual(r.drawings.map(d => [d.id, d.space]).sort(), [['d1', 'cloud'], ['v2', 'cloud']])

  // both sides changed before a sync: both additions stay
  const a2 = there().arrows
  vps({ kind: 'arrows', rev: a2.rev, items: [...a2.items, { id: 'v3', from: noteId, to: shapeId, color: 'red' }] })
  r = await cloud.sync(cfg, nodes, { space: 'cloud', links: [...r.links, { id: 'l9', from: 'sh1', to: 'n1' }], drawings: r.drawings })
  assert.deepEqual(there().arrows.items.map(l => l.id).sort(), ['l1', 'l9', 'v1', 'v3'])
  assert.deepEqual(r.links.map(l => l.id).sort(), ['l1', 'l9', 'v1', 'v3'])
  // taken off here: off there
  r = await cloud.sync(cfg, nodes, { space: 'cloud', links: r.links.filter(l => l.id !== 'v1'), drawings: r.drawings ?? [] })
  assert.deepEqual(there().arrows.items.map(l => l.id).sort(), ['l1', 'l9', 'v3'])
})

test('cloud v2: comments go both ways (edits and removals too), questions both ways, and a question taken off here is not sent down again', async () => {
  fresh()
  write('stickies/cm.md', 'Talk\n')
  const nodes = [{ id: 'cm1', type: 'note', ref: 'stickies/cm.md', x: 0, y: 0, w: 300, h: 280 }]
  const opts = { space: 'cloud' }
  await cloud.sync(cfg, nodes, opts)
  const noteId = there().notes[0].id
  // a comment here goes up
  const mine = commentsLib.addComment({ card: 'cm1', text: 'my thought' })
  await cloud.sync(cfg, nodes, opts)
  assert.deepEqual(there().threads[noteId].comments.map(c => [c.by, c.text]), [['you', 'my thought']])
  // one there comes down (Claude (VPS) shows as Claude), once
  vps({ kind: 'comment', card: noteId, text: 'from the VPS', quote: 'Talk' })
  await cloud.sync(cfg, nodes, opts)
  await cloud.sync(cfg, nodes, opts)
  let list = commentsLib.listComments().cards.cm1
  assert.deepEqual(list.map(c => [c.by, c.text]), [['you', 'my thought'], ['Claude', 'from the VPS']])
  assert.equal(list[1].quote, 'Talk')
  assert.equal(there().threads[noteId].comments.length, 2, 'no duplicate up there')
  // edited here and there
  commentsLib.editComment(mine.id, 'my better thought')
  const theirId = there().threads[noteId].comments[1].id
  vps({ kind: 'comment', card: noteId, id: theirId, text: 'edited on the VPS' })
  await cloud.sync(cfg, nodes, opts)
  list = commentsLib.listComments().cards.cm1
  assert.deepEqual(list.map(c => c.text), ['my better thought', 'edited on the VPS'])
  assert.equal(there().threads[noteId].comments[0].text, 'my better thought')
  // removed here: removed there; removed there: removed here
  commentsLib.removeComment(mine.id)
  await cloud.sync(cfg, nodes, opts)
  assert.deepEqual(there().threads[noteId].comments.map(c => c.id), [theirId])
  assert.deepEqual(vps({ kind: 'uncomment', card: noteId, id: theirId }).item, { card: noteId, id: theirId, removed: true })
  await cloud.sync(cfg, nodes, opts)
  assert.equal(commentsLib.listComments().cards.cm1, undefined)

  // questions
  const q = questionsLib.askQuestion({ question: 'Which colour?', guess: 'blue', choices: ['blue', 'red'], space: 'cloud' })
  questionsLib.askQuestion({ question: 'Not in the cloud space', space: 'main' })
  await cloud.sync(cfg, nodes, opts)
  assert.deepEqual(there().questions.map(x => x.question), ['Which colour?'])
  vps({ kind: 'answer', id: there().questions[0].id, answer: 'red' })
  await cloud.sync(cfg, nodes, opts)
  assert.equal(questionsLib.listQuestions().find(x => x.id === q.id).answer, 'red')
  // asked there
  vps({ kind: 'question', question: 'Ship it?', guess: 'yes' }, 'Mira')
  await cloud.sync(cfg, nodes, opts)
  const got = questionsLib.listQuestions().find(x => x.question === 'Ship it?')
  assert.equal(got.space, 'cloud')
  assert.equal(got.by, 'Mira')
  // answered here: goes up
  questionsLib.answerQuestion(got.id, 'yes please')
  await cloud.sync(cfg, nodes, opts)
  assert.equal(there().questions.find(x => x.question === 'Ship it?').answer, 'yes please')
  // taken off here: never sent down again
  questionsLib.removeQuestion(got.id)
  await cloud.sync(cfg, nodes, opts)
  await cloud.sync(cfg, nodes, opts)
  assert.ok(!questionsLib.listQuestions().some(x => x.question === 'Ship it?'))
})

test('cloud: taking off every card in the space takes them off there too; an empty board that was never full takes nothing off (21 Dec)', async () => {
  fresh()
  write('stickies/all-a.md', 'All A\n')
  write('stickies/all-b.md', 'All B\n')
  const board = [node('a1', 'note', 'stickies/all-a.md'), node('b1', 'note', 'stickies/all-b.md', 400)]
  await cloud.sync(cfg, board)
  await cloud.sync(cfg, board)
  assert.equal(there().notes.length, 2)
  // a board still loading sends no cards: nothing is taken off there, and both come back
  let r = await cloud.sync(cfg, [])
  assert.equal(there().notes.length, 2, 'not taken off for a board that is still loading')
  assert.equal(r.cards.length, 2)
  // both taken off here (the board says it had cards and now has none): off there, and not sent back
  r = await cloud.sync(cfg, [], { emptied: true })
  assert.equal(there().notes.length, 0, 'both off there')
  assert.equal(r.cards.length, 0, 'nothing for the board to put back')
  r = await cloud.sync(cfg, [])
  assert.equal(r.cards.length, 0, 'still gone next round')
})

test('cloud v2: a comment written, changed or taken off here while a sync is out is kept so', async () => {
  fresh()
  write('stickies/cr.md', 'Race\n')
  const nodes = [{ id: 'cr1', type: 'note', ref: 'stickies/cr.md', x: 0, y: 0, w: 300, h: 280 }]
  const opts = { space: 'cloud' }
  await cloud.sync(cfg, nodes, opts)
  const noteId = there().notes.find(n => n.text === 'Race\n').id
  const a = commentsLib.addComment({ card: 'cr1', text: 'first' })
  const b = commentsLib.addComment({ card: 'cr1', text: 'second' })
  await cloud.sync(cfg, nodes, opts)
  // one there to take down, one here to send up; during that send, the person goes on
  vps({ kind: 'comment', card: noteId, text: 'from the VPS' })
  commentsLib.addComment({ card: 'cr1', text: 'third' })
  let did = false
  const gate = async req => {
    if (req.op === 'save' && !did) {
      did = true
      commentsLib.addComment({ card: 'cr1', text: 'typed meanwhile' })
      commentsLib.editComment(a.id, 'first, better')
      commentsLib.removeComment(b.id)
    }
    return cloud.standinGate(req)
  }
  await cloud.sync(cfg, nodes, { ...opts, gate })
  assert.ok(did)
  const here = () => commentsLib.listComments().cards.cr1.map(c => c.text).sort()
  assert.deepEqual(here(), ['first, better', 'from the VPS', 'third', 'typed meanwhile'])
  await cloud.sync(cfg, nodes, opts)
  assert.deepEqual(there().threads[noteId].comments.map(c => c.text).sort(), here(), 'and the VPS has the same after the next round')
})

test('cloud: a card made there that this board never took (closed before the answer) is not taken off there (28 Dec)', async () => {
  fresh()
  write('stickies/mine.md', 'Mine\n')
  const mine = node('m1', 'note', 'stickies/mine.md')
  await cloud.sync(cfg, [mine])
  const made = vps({ kind: 'note', text: 'From the VPS\n' }).item
  const shape = vpsCard('shape', { ref: '', shape: { kind: 'rect', text: 'there' } })
  // the round brings them down, but the board never puts them on: twice, it still sends only its own card
  let r = await cloud.sync(cfg, [mine])
  assert.ok(r.cards.some(c => c.cloud === made.id))
  r = await cloud.sync(cfg, [mine])
  assert.ok(there().notes.some(n => n.id === made.id) && there().cards.some(c => c.id === shape.id), 'both still there')
  assert.ok(r.cards.some(c => c.cloud === made.id) && r.cards.some(c => c.cloud === shape.id), 'and sent down again')
  // the board says it took them, and lacks them now: taken off here, so off there
  r = await cloud.sync(cfg, [mine], { got: [made.id, shape.id] })
  assert.ok(!there().notes.some(n => n.id === made.id) && !there().cards.some(c => c.id === shape.id))
})

test('cloud: a card taken off here and brought back (Undo) goes up again and stays (28 Dec)', async () => {
  fresh()
  write('stickies/keep.md', 'Keep\n')
  const keep = node('k1', 'note', 'stickies/keep.md')
  const made = vps({ kind: 'note', text: 'Undone\n' }).item
  const sh = { id: 'u1', type: 'shape', ref: 'u1', x: 0, y: 400, w: 200, h: 100, shape: { kind: 'rect', text: 'undone' } }
  let r = await cloud.sync(cfg, [keep, sh])
  const note = { ...nodeFor(r, made.id), id: `cloud-${made.id}` }
  await cloud.sync(cfg, [keep, sh, note])
  await cloud.sync(cfg, [keep])
  assert.equal(there().notes.length, 1)
  assert.equal(there().cards.length, 0, 'both off there')
  for (let i = 0; i < 2; i++) {
    r = await cloud.sync(cfg, [keep, sh, note])
    assert.deepEqual([r.drop, r.dropNodes], [[], []], 'neither is taken off here')
    assert.ok(there().notes.some(n => n.text === 'Undone\n') && there().cards.some(c => c.card.shape.text === 'undone'), 'both there again')
  }
  assert.equal(there().notes.length, 2, 'once each')
  // and taken off there after that, they go here too
  vps({ kind: 'remove', id: there().notes.find(n => n.text === 'Undone\n').id })
  r = await cloud.sync(cfg, [keep, sh, note])
  assert.deepEqual(r.drop, [note.ref])
  r = await cloud.sync(cfg, [keep, sh, note])
  assert.deepEqual(r.drop, [note.ref], 'and it is not sent up again')
})

test('cloud: moving a card here keeps the places of cards only the VPS knows (28 Dec)', async () => {
  fresh()
  write('stickies/move.md', 'Move\n')
  const m = node('mv', 'note', 'stickies/move.md')
  await cloud.sync(cfg, [m])
  const odd = vpsCard('hologram', { ref: '' })
  const lay = there().layout
  cloud.standinGate({ op: 'save', items: [{ kind: 'layout', rev: lay.rev, cards: lay.cards.map(c => (c.id === odd.id ? { ...c, x: 1234, y: 777 } : c)) }] })
  await cloud.sync(cfg, [m])
  await cloud.sync(cfg, [{ ...m, x: 60 }])
  const after = there().layout.cards
  assert.deepEqual(after.filter(c => c.id === odd.id).map(c => [c.x, c.y]), [[1234, 777]])
  assert.ok(after.some(c => c.x === 60), 'and the move is there')
  // a section taken off here doesn't come back through it
  const sec = { id: 'sx', type: 'section', title: 'Part', x: 0, y: 0, w: 600, h: 400 }
  await cloud.sync(cfg, [{ ...m, x: 60 }, sec])
  const r = await cloud.sync(cfg, [{ ...m, x: 60 }])
  assert.ok(!r.cards.some(c => c.type === 'section') && !there().layout.cards.some(c => c.type === 'section'))
})

test('cloud: a private card never goes up; made private, it is taken off there and stays here; made open again, it goes up (28 Dec)', async () => {
  fresh()
  write('stickies/open.md', 'Open\n')
  write('stickies/secret.md', 'Secret\n')
  const open = node('o1', 'note', 'stickies/open.md')
  const secret = node('p1', 'note', 'stickies/secret.md', 400, 0, { agents: 'private' })
  let r = await cloud.sync(cfg, [open, secret])
  assert.deepEqual(there().notes.map(n => n.text), ['Open\n'])
  await cloud.sync(cfg, [open, { ...secret, agents: undefined }])
  assert.equal(there().notes.length, 2)
  for (let i = 0; i < 2; i++) {
    r = await cloud.sync(cfg, [open, secret])
    assert.deepEqual(there().notes.map(n => n.text), ['Open\n'], 'off there')
    assert.deepEqual([r.drop, r.dropNodes], [[], []], 'and still on this board')
  }
  r = await cloud.sync(cfg, [open, { ...secret, agents: undefined }])
  assert.equal(there().notes.length, 2, 'open again: up again')
  assert.deepEqual(r.drop, [])
})

test('cloud: an answer the board never took (another space opened, the window closed) is told again; its old arrows, captions and places never go up over the VPS (28 Dec)', async () => {
  fresh()
  write('stickies/told.md', 'Told\n')
  const shape = { kind: 'diamond', text: 'old', color: 'blue' }
  const board = [node('n1', 'note', 'stickies/told.md'), { id: 'sh1', type: 'shape', ref: 'sh1', x: 400, y: 0, w: 200, h: 100, shape }]
  const links = [{ id: 'l1', from: 'n1', to: 'sh1' }]
  const drawings = [{ id: 'd1', space: 'cloud', kind: 'pen', color: 'ink', w: 2, points: [[0, 0], [10, 10]] }]
  const sync = (nodes, took, more = {}) => cloud.sync(cfg, nodes, { space: 'cloud', links, drawings, took, ...more })
  let r = await sync(board, '')
  const kept = r.round
  assert.ok(kept, 'an answer has its number')
  const nid = there().notes[0].id
  const sh = there().cards.find(c => c.type === 'shape')
  // the VPS changes everything a board holds by itself: a shape's words, an arrow, a place, a caption, a drawing; and makes a card
  vps({ kind: 'card', type: 'shape', id: sh.id, rev: sh.rev, card: { ...sh.card, shape: { ...shape, text: 'NEW from the VPS' } } })
  const made = vpsCard('shape', { ref: '', shape: { kind: 'rect', text: 'made there' } })
  vps({ kind: 'arrows', rev: there().arrows.rev, items: [...there().arrows.items, { id: 'v1', from: sh.id, to: nid }, { id: 'v2', from: nid, to: made.id }] })
  vps({ kind: 'drawings', rev: there().drawings.rev, items: [...there().drawings.items, { ...there().drawings.items[0], id: 'd2' }] })
  vps({ kind: 'card', type: 'note', id: nid, card: { caption: { text: 'said there', by: 'Claude' } } })
  const lay = there().layout
  cloud.standinGate({ op: 'save', items: [{ kind: 'layout', rev: lay.rev, cards: lay.cards.map(c => (c.id === nid ? { ...c, x: 777 } : c)) }] })
  const asThere = () => {
    const t = there()
    return { words: t.cards.filter(c => c.type === 'shape').map(c => c.card.shape.text).sort(), arrows: t.arrows.items.map(l => l.id).sort(), drawings: t.drawings.items.map(d => d.id).sort(), caption: t.cards.find(c => c.id === nid)?.card.caption?.text, x: t.layout.cards.find(c => c.id === nid)?.x }
  }
  const want = asThere()
  assert.deepEqual(want, { words: ['NEW from the VPS', 'made there'], arrows: ['l1', 'v1', 'v2'], drawings: ['d1', 'd2'], caption: 'said there', x: 777 })
  // three rounds whose answers are lost: the VPS keeps all of it, and each answer says all of it again
  for (let i = 0; i < 3; i++) {
    r = await sync(board, kept)
    assert.deepEqual(asThere(), want, `round ${i + 1}: nothing there was put back`)
    assert.equal(r.conflicts.length, 0)
    assert.equal(r.cards.find(c => c.id === 'sh1').fields?.shape.text, 'NEW from the VPS', `round ${i + 1}: the words`)
    assert.equal(r.cards.find(c => c.cloud === made.id).fields?.shape.text, 'made there', `round ${i + 1}: the new card's own words`)
    assert.equal(r.cards.find(c => c.id === 'n1').fields?.caption.text, 'said there')
    assert.equal(r.cards.find(c => c.id === 'n1').x, 777)
    assert.deepEqual(r.links?.map(l => l.id).sort(), ['l1', 'v1', 'v2'], `round ${i + 1}: the arrows`)
    assert.deepEqual(r.drawings?.map(d => d.id).sort(), ['d1', 'd2'])
  }
  // what is changed on the board meanwhile still goes up beside it: a new arrow, a move
  const l3 = { id: 'l3', from: 'sh1', to: 'n1' }
  r = await sync(board.map(n => (n.id === 'sh1' ? { ...n, y: 500 } : n)), kept, { links: [...links, l3] })
  assert.deepEqual(asThere(), { ...want, arrows: ['l1', 'l3', 'v1', 'v2'] })
  assert.equal(there().layout.cards.find(c => c.id === sh.id).y, 500)
  // a card changed on both sides since: theirs stays, the board's words are kept as a card of their own
  r = await sync(board.map(n => (n.id === 'sh1' ? { ...n, y: 500, shape: { ...shape, text: 'mine' } } : n)), kept, { links: [...links, l3] })
  assert.deepEqual(asThere().words, ['NEW from the VPS', 'made there', 'mine'])
  assert.equal(r.conflicts.length, 1)
  // taken at last: nothing is told again, and an arrow taken off here goes there
  const boardOf = r2 => r2.cards.map(c => ({ ...(board.find(n => n.id === c.id) ?? {}), id: c.id ?? `cloud-${c.cloud}`, type: c.type, ref: c.ref, x: c.x, y: c.y, w: c.w, h: c.h, ...(c.fields ?? {}) }))
  const now = boardOf(r)
  const nowLinks = r.links
  const nowDrawings = r.drawings
  r = await sync(now, r.round, { links: nowLinks, drawings: nowDrawings })
  assert.ok(!r.links && !r.drawings && !r.cards.some(c => c.fields), 'nothing more to tell')
  await sync(now, r.round, { links: nowLinks.filter(l => l.id !== 'v1'), drawings: nowDrawings })
  assert.deepEqual(asThere().arrows, ['l1', 'l3', 'v2'])
})

test('cloud: a round that failed after a note was taken off there still takes it off here (28 Dec)', async () => {
  fresh()
  write('stickies/off.md', 'Off\n')
  write('stickies/on.md', 'On\n')
  const board = [node('b', 'note', 'stickies/off.md'), node('c', 'note', 'stickies/on.md', 400), { id: 'gs', type: 'shape', ref: 'gs', x: 0, y: 400, w: 200, h: 100, shape: { kind: 'rect', text: 'off too' } }, { id: 'cs', type: 'shape', ref: 'cs', x: 300, y: 400, w: 200, h: 100, shape: { kind: 'rect', text: 'before' } }]
  let r = await cloud.sync(cfg, board, { took: '' })
  const took = r.round
  vps({ kind: 'remove', id: there().notes.find(n => n.text === 'Off\n').id })
  vps({ kind: 'remove', id: there().cards.find(c => c.card.shape.text === 'off too').id })
  const cs = there().cards.find(c => c.card.shape.text === 'before')
  vps({ kind: 'card', type: 'shape', id: cs.id, rev: cs.rev, card: { ...cs.card, shape: { kind: 'rect', text: 'after' } } })
  // the network goes as this board's own arrangement is sent, once the rest came down
  const dying = async q => {
    if (q.op === 'save' && q.items.some(i => i.kind === 'layout')) throw new Error('connection lost')
    return cloud.standinGate(q)
  }
  await assert.rejects(cloud.sync(cfg, board.map(n => ({ ...n, y: n.y + 5 })), { gate: dying, took }), /connection lost/)
  r = await cloud.sync(cfg, board, { took })
  assert.deepEqual(there().notes.map(n => n.text), ['On\n'], 'not sent up again as new')
  assert.deepEqual(there().cards.map(c => c.card.shape.text), ['after'], "nor the shape taken off, and the VPS's words stay")
  assert.deepEqual([r.drop, r.dropNodes], [['stickies/off.md'], ['gs']], 'both taken off here')
  assert.equal(r.cards.find(c => c.id === 'cs').fields?.shape.text, 'after', 'and the words come down')
})

test('cloud: another VPS with an empty space takes nothing off this board: its cards go up there; the same space at a new address goes on as it was (28 Dec)', async () => {
  fresh()
  write('stickies/move-a.md', 'MoveA\n')
  const board = [node('ma', 'note', 'stickies/move-a.md')]
  await cloud.sync(cfg, board)
  await cloud.sync(cfg, board.map(n => ({ ...n, x: 90 })))
  const id = there().notes[0].id
  // the same space, the VPS at another address
  cloud.setup('zuki@203.0.113.8')
  let r = await cloud.sync(cfg, board.map(n => ({ ...n, x: 90 })), { gate: async q => cloud.standinGate(q) })
  assert.equal(r.cards[0].cloud, id, 'known as before')
  assert.equal(there().notes.length, 1)
  // another VPS, nothing on it yet
  const other = path.join(T, 'other-vps')
  cloud.setup('zuki@203.0.113.9')
  r = await cloud.sync(cfg, board, { gate: async q => cloud.standinGate(q, other) })
  assert.deepEqual([r.drop, r.dropNodes, r.cards.length], [[], [], 1], 'nothing taken off here')
  assert.deepEqual(cloud.standinGate({ op: 'list' }, other).notes.map(n => n.text), ['MoveA\n'], 'and it went up there')
  // emptied there on purpose is still emptied here
  cloud.standinGate({ op: 'save', vps: true, by: 'Claude (VPS)', items: [{ kind: 'remove', id: r.cards[0].cloud }] }, other)
  r = await cloud.sync(cfg, board, { gate: async q => cloud.standinGate(q, other) })
  assert.deepEqual(r.drop, ['stickies/move-a.md'])
})

test("cloud v2: a comment Mira wrote on the VPS carries her name; one that came down as Claude's is put right", async () => {
  fresh()
  write('stickies/mira.md', 'Mira\n')
  const nodes = [node('mi1', 'note', 'stickies/mira.md')]
  const opts = { space: 'cloud' }
  await cloud.sync(cfg, nodes, opts)
  const noteId = there().notes[0].id
  const hers = vps({ kind: 'comment', card: noteId, text: 'from Mira' }, 'Mira').item
  vps({ kind: 'comment', card: noteId, text: 'from the VPS chat' })
  await cloud.sync(cfg, nodes, opts)
  const here = () => commentsLib.listComments().cards.mi1
  assert.deepEqual(here().map(c => [c.by, c.text]), [['Mira', 'from Mira'], ['Claude', 'from the VPS chat']])
  // as an earlier Cockpit kept it
  commentsLib.setThread('mi1', here().map(c => (c.id === hers.id ? { ...c, by: 'Claude' } : c)))
  await cloud.sync(cfg, nodes, opts)
  assert.equal(here()[0].by, 'Mira')
  // and one of hers that the VPS lacks (another VPS, say) still goes up
  commentsLib.addComment({ card: 'mi1', text: 'kept here only', by: 'Mira' })
  await cloud.sync(cfg, nodes, opts)
  assert.ok(there().threads[noteId].comments.some(c => c.text === 'kept here only'))
})

test('cloud: a layout changed on both sides is put together card by card: a move made here is never lost, one made there comes down', async () => {
  fresh()
  write('stickies/lay-a.md', 'LayA\n')
  write('stickies/lay-b.md', 'LayB\n')
  let board = [node('la', 'note', 'stickies/lay-a.md', 0, 0), node('lb', 'note', 'stickies/lay-b.md', 400, 0)]
  const round = async (more = {}) => {
    const r = await cloud.sync(cfg, board, more)
    // (as the board takes it)
    board = board.map(n => {
      const c = r.cards.find(c => c.id === n.id)
      return { ...n, x: c.x, y: c.y, w: c.w, h: c.h }
    })
    return r
  }
  await round()
  await round()
  const idOf = async id => (await round()).cards.find(c => c.id === id).cloud
  const [a, b] = [await idOf('la'), await idOf('lb')]
  const move = (ref, change) => (board = board.map(n => (n.id === ref ? { ...n, ...change } : n)))
  const vpsMove = (id, change) => {
    const lay = there().layout
    cloud.standinGate({ op: 'save', vps: true, items: [{ kind: 'layout', rev: lay.rev, cards: lay.cards.map(c => (c.id === id ? { ...c, ...change } : c)) }] })
  }
  const at = id => {
    const c = there().layout.cards.find(c => c.id === id)
    return [c.x, c.y, c.w, c.h]
  }
  const here = id => {
    const n = board.find(n => n.id === id)
    return [n.x, n.y, n.w, n.h]
  }

  // one card moved here, another there, since the last round
  move('la', { x: 10, y: 10 })
  vpsMove(b, { x: 700 })
  await round()
  assert.deepEqual([at(a), at(b)], [[10, 10, 300, 280], [700, 0, 300, 280]], 'both moves stand there')
  assert.deepEqual([here('la'), here('lb')], [at(a), at(b)], 'and here')

  // the same card: resized here, moved there
  move('la', { w: 500 })
  vpsMove(a, { x: 90 })
  await round()
  assert.deepEqual(at(a), [90, 10, 500, 280])
  assert.deepEqual(here('la'), at(a))

  // moved in both places: the one just made here stands
  move('la', { x: 20 })
  vpsMove(a, { x: 800 })
  await round()
  assert.deepEqual([at(a)[0], here('la')[0]], [20, 20])

  // changed there while this round's arrangement was on its way (refused as out of date)
  move('la', { x: 33 })
  let raced = false
  const racing = times => async req => {
    if (req.op === 'save' && req.items[0]?.kind === 'layout' && times-- > 0) (raced = true), vpsMove(b, { y: 900 + times })
    return cloud.standinGate(req)
  }
  await round({ gate: racing(1) })
  assert.ok(raced)
  assert.deepEqual([at(a)[0], here('la')[0], at(b)[1], here('lb')[1]], [33, 33, 900, 900])

  // refused every time: the move stays here, and goes up with the next round
  move('la', { x: 44 })
  await round({ gate: racing(99) })
  assert.equal(here('la')[0], 44, 'not put back')
  await round()
  assert.equal(at(a)[0], 44, 'and up it goes')
})

test("cloud: a note's colour and a card's fold changed on the VPS come down, and what was picked here stands", async () => {
  fresh()
  write('stickies/col.md', 'Col\n')
  let board = [node('co', 'note', 'stickies/col.md', 0, 0, { color: 'yellow' })]
  const round = async (more = {}) => {
    const r = await cloud.sync(cfg, board, more)
    const c = r.cards[0]
    board = [{ ...board[0], folded: !!c.folded, color: c.color }]
    return r
  }
  await round()
  await round()
  const id = there().notes[0].id
  const vpsLayout = change => {
    const lay = there().layout
    cloud.standinGate({ op: 'save', vps: true, items: [{ kind: 'layout', rev: lay.rev, cards: lay.cards.map(c => ({ ...c, ...change })) }] })
  }
  const vpsNote = color => cloud.standinGate({ op: 'save', vps: true, items: [{ kind: 'note', id, rev: there().notes[0].rev, text: 'Col\n', color }] })
  // recoloured in the note's own record there, and folded
  vpsNote('pink')
  vpsLayout({ folded: true })
  await round()
  assert.deepEqual([board[0].color, board[0].folded], ['pink', true])
  await round()
  assert.deepEqual([board[0].color, board[0].folded], ['pink', true], 'and stays')
  // recoloured in the arrangement there, and opened
  vpsLayout({ color: 'green', folded: false })
  await round()
  assert.deepEqual([board[0].color, board[0].folded], ['green', false])
  // picked here: it goes up, and the record's older colour doesn't take it back
  board = [{ ...board[0], color: 'orange', folded: true }]
  await round()
  await round()
  assert.deepEqual([board[0].color, board[0].folded], ['orange', true])
  assert.deepEqual([there().layout.cards[0].color, there().layout.cards[0].folded], ['orange', true])
  // an answer the board never took: its old colour and fold don't go up over theirs
  vpsNote('pink')
  vpsLayout({ color: 'pink', folded: false })
  const lost = await cloud.sync(cfg, board)
  const r = await cloud.sync(cfg, board, { took: 'not that one' })
  assert.ok(lost.round)
  assert.deepEqual([r.cards[0].color, !!r.cards[0].folded], ['pink', false])
  assert.deepEqual([there().layout.cards[0].color, !!there().layout.cards[0].folded], ['pink', false])
})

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

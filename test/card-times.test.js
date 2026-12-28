// When a card came on the board and last changed, as the server keeps them (server/lib/board.js): a card new to the
// board is added now; a card there before the times were kept has none (the board's since says from when); moving
// a card is no change, a new colour, title or caption is; a card's file has its own time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-times-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
fs.mkdirSync(process.env.COCKPIT_DATA, { recursive: true })
const { saveBoard, readBoard, cardTimes } = await import('../server/lib/board.js')

const card = (id, more = {}) => ({ id, type: 'note', ref: `${id}.md`, x: 0, y: 0, w: 300, h: 300, ...more })
const byId = () => Object.fromEntries(readBoard().cards.map(c => [c.id, c]))

test('card times: old cards none (since), new ones added now, a change marked, a move not', async () => {
  // a board from before the times were kept
  fs.writeFileSync(path.join(process.env.COCKPIT_DATA, 'board.json'), JSON.stringify({ rev: 3, cards: [card('old', { madeBy: 'Claude' })] }))
  const t0 = Date.now()
  saveBoard({ baseRev: 3, cards: [card('old', { madeBy: 'Claude' }), card('new', { added: 5 })] })
  const b = readBoard()
  assert.ok(b.since >= t0, 'the day the times started')
  let c = byId()
  assert.equal(c.old.added, undefined, 'an old card is not given today')
  assert.ok(c.new.added >= t0, 'a new card is added now (a made-up time is not taken)')
  assert.equal(c.new.changed, undefined)
  const added = c.new.added
  // the save said them back, so the window knows them without reading the board again
  const r = saveBoard({ cards: [card('old', { madeBy: 'Claude' }), card('new', { added }), card('third')] })
  assert.deepEqual(r.stamped?.map(x => x[0]), ['third'], 'only what the window did not send')
  assert.equal(r.since, b.since)
  await new Promise(r => setTimeout(r, 5))
  // moved: no change; the card says nothing of its times: they stay
  saveBoard({ cards: [card('old', { madeBy: 'Claude', x: 400 }), card('new', { x: 90 })] })
  c = byId()
  assert.equal(c.new.added, added)
  assert.equal(c.new.changed, undefined, 'a move is not a change')
  assert.equal(readBoard().since, b.since, 'since stays')
  // a new colour is a change, on an old card too
  saveBoard({ cards: [card('old', { madeBy: 'Claude', color: 'pink' }), card('new', { caption: { text: 'Why' } })] })
  c = byId()
  assert.ok(c.old.changed > added && c.new.changed > added)
  assert.equal(c.old.added, undefined)
  // a card taken off and brought back (Undo) keeps the time it had
  saveBoard({ cards: [card('old', { madeBy: 'Claude', color: 'pink' })] })
  saveBoard({ cards: [card('old', { madeBy: 'Claude', color: 'pink' }), card('new', { added, caption: { text: 'Why' } })] })
  assert.equal(byId().new.added, added)
})

test('card times: what the menu asks for, with the file\'s own time', () => {
  const f = path.join(T, 'old.md')
  fs.writeFileSync(f, 'words')
  const r = cardTimes({}, 'old', c => path.join(T, c.ref))
  assert.equal(r.found, true)
  assert.equal(r.by, 'Claude')
  assert.ok(r.since && r.changed && r.file)
  assert.equal(r.added, undefined)
  assert.deepEqual(cardTimes({}, 'nope', () => null), { found: false })
  assert.equal(cardTimes({}, 'new', () => { throw new Error('no file') }).file, undefined)
})

test('board: more cards than it holds are refused with words, never cut off quietly', () => {
  const many = n => Array.from({ length: n }, (_, i) => card(`m${i}`))
  assert.equal(saveBoard({ cards: many(900) }).count, 900)
  assert.throws(() => saveBoard({ cards: many(2001) }), /2001 cards together, and 2000 is the most/)
  assert.equal(readBoard().cards.length, 900, 'the board as it was')
})

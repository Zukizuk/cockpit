// Recently removed (server/lib/removed.js): what is taken off the board is kept 30 days, whole, to put back as it was;
// a card whose file has gone since is left out; the board's own check keeps a group's "where you left off".
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-removed-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
after(() => fs.rmSync(T, { recursive: true, force: true }))

const removed = await import('../server/lib/removed.js')
const board = await import('../server/lib/board.js')

const notesDir = path.join(T, 'notes')
fs.mkdirSync(path.join(notesDir, 'stickies'), { recursive: true })
fs.writeFileSync(path.join(notesDir, 'plan.md'), '# Plan\n')
const cfg = { notesDir }
const DAY = 86_400_000

const group = {
  cards: [
    { id: 's1', type: 'section', ref: 's1', x: 0, y: 0, w: 900, h: 600, title: 'Budget' },
    { id: 'n1', type: 'note', ref: 'plan.md', x: 40, y: 60, w: 300, h: 200, caption: { text: 'What we plan' } },
    { id: 'n2', type: 'note', ref: 'stickies/empty.md', x: 400, y: 60, w: 200, h: 200 },
  ],
  links: [
    { id: 'l1', from: 'n1', to: 'n2' },
    { id: 'l2', from: 'n1', to: 'kept' },
    { id: 'l3', from: 'a', to: 'b' },
  ],
  space: 'work',
  spaceName: 'Work',
  label: 'Budget and its 2 cards',
  titles: ['Budget', 'Plan', 'A sticky note'],
  seen: true,
}

test('removed: a group is kept whole and listed by name, newest first; its arrows to cards that stayed go with it', () => {
  const now = Date.now()
  const { id } = removed.addRemoved(group, now)
  removed.addRemoved({ cards: [{ id: 'x', type: 'item', ref: 'e1', x: 0, y: 0, w: 300, h: 200 }], label: 'A link' }, now + 1)
  const list = removed.listRemoved(cfg, now + 2)
  assert.deepEqual(list.map(r => r.label), ['A link', 'Budget and its 2 cards'])
  const b = list[1]
  assert.equal(b.id, id)
  assert.equal(b.spaceName, 'Work')
  assert.equal(b.seen, true)
  assert.equal(list[0].seen, undefined, 'seen only when the board said so')
  assert.equal(b.groups, 1)
  assert.equal('cards' in b, false, 'the list leaves the cards out')
  const whole = removed.getRemoved(cfg, id)
  assert.deepEqual(whole.links.map(l => l.id), ['l1', 'l2'], 'an arrow between two other cards is not kept')
  assert.equal(whole.cards.find(c => c.id === 'n1').caption.text, 'What we plan')
})

test('removed: a note whose file has gone since (an empty sticky thrown away) is left out; all gone, not listed', () => {
  const now = Date.now()
  const { id } = removed.addRemoved(group, now)
  assert.deepEqual(removed.getRemoved(cfg, id).cards.map(c => c.id), ['s1', 'n1'])
  assert.equal(removed.listRemoved(cfg, now).find(r => r.id === id).count, 1)
  const only = removed.addRemoved({ cards: [{ id: 'g', type: 'note', ref: 'stickies/gone.md', x: 0, y: 0, w: 200, h: 200 }], label: 'Gone' }, now)
  assert.equal(removed.listRemoved(cfg, now).some(r => r.id === only.id), false)
})

test('removed: kept 30 days; put back (or thrown away) it leaves the list', () => {
  const now = Date.now()
  const { id } = removed.addRemoved({ ...group, label: 'Old one' }, now - 31 * DAY)
  assert.equal(removed.listRemoved(cfg, now).some(r => r.id === id), false)
  const fresh = removed.addRemoved({ ...group, label: 'Fresh' }, now)
  removed.dropRemoved(fresh.id)
  assert.equal(removed.listRemoved(cfg, now).some(r => r.id === fresh.id), false)
  assert.throws(() => removed.getRemoved(cfg, fresh.id), e => e.status === 404)
  assert.throws(() => removed.addRemoved({ cards: [] }), /Nothing to keep/)
})

test('board: a group put away keeps where it was left off; a card on the board does not', () => {
  board.saveBoard({
    cards: [
      { id: 's1', type: 'section', ref: 's1', x: 0, y: 0, w: 900, h: 600, tucked: true, left: { at: 1000, card: 'n1' } },
      { id: 's2', type: 'section', ref: 's2', x: 0, y: 0, w: 900, h: 600, left: { at: 1000 } },
      { id: 'n1', type: 'note', ref: 'plan.md', x: 0, y: 0, w: 300, h: 200, tucked: true, left: { at: 1000 } },
    ],
  })
  const by = Object.fromEntries(board.readBoard().cards.map(c => [c.id, c]))
  assert.deepEqual(by.s1.left, { at: 1000, card: 'n1' })
  assert.equal(by.s2.left, undefined)
  assert.equal(by.n1.left, undefined)
})

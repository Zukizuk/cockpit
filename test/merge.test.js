// The merge after a refused board save (web/src/boardMerge.ts): Node runs the TypeScript file as it is.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { mergeBoards, canon } = await import('../web/src/boardMerge.ts')

const card = (id, x, more = {}) => ({ id, type: 'note', ref: `stickies/${id}.md`, x, y: 0, w: 300, h: 280, ...more })
const board = (cards, more = {}) => ({ cards, links: [], drawings: [], spaces: [{ id: 'main', name: 'Main' }], viewport: { x: 0, y: 0, zoom: 1 }, space: 'main', ...more })

test('merge: what this window changed is kept, what the other changed is taken, neither is written over', () => {
  const base = board([card('a', 0), card('b', 0), card('c', 0), card('d', 0)])
  // this window: moved a, removed c, added e
  const ours = board([card('a', 100), card('b', 0), card('d', 0), card('e', 0)], { viewport: { x: 5, y: 5, zoom: 2 } })
  // the other window: moved b, added f, removed d
  const theirs = board([card('a', 0), card('b', 200), card('c', 0), card('f', 0)], { rev: 7 })
  const m = mergeBoards(base, ours, theirs)
  const at = Object.fromEntries(m.cards.map(c => [c.id, c.x]))
  assert.deepEqual(at, { a: 100, b: 200, f: 0, e: 0 }, 'a ours, b theirs, c gone (ours), d gone (theirs), e and f both added')
  assert.equal(m.rev, 7, 'saved next on their version')
  assert.deepEqual(m.viewport, { x: 5, y: 5, zoom: 2 }, 'where this window looks stays its own')
})

test('merge: a card as the server saved it reads the same as this window has it (no false change that would win)', () => {
  const mine = { id: 'a', type: 'note', ref: 'x', x: 10.04, y: 0, w: 300, h: 280, folded: false, title: ' Plan ', color: undefined }
  const saved = { id: 'a', type: 'note', ref: 'x', x: 10, y: 0, w: 300, h: 280, title: 'Plan' }
  assert.deepEqual(canon(mine), canon(saved))
  // so the other window's move of it is taken
  const m = mergeBoards(board([saved]), board([mine]), board([{ ...saved, x: 400 }]))
  assert.equal(m.cards[0].x, 400)
})

test('merge: spaces and arrows merge the same way', () => {
  const link = (id, from, to) => ({ id, source: from, target: to })
  const base = board([card('a', 0), card('b', 0)], { links: [link('l1', 'a', 'b')] })
  const ours = board([card('a', 0), card('b', 0)], { links: [], spaces: [{ id: 'main', name: 'Main' }, { id: 'dev', name: 'Dev' }] })
  const theirs = board([card('a', 0), card('b', 0)], { links: [link('l1', 'a', 'b'), link('l2', 'b', 'a')] })
  const m = mergeBoards(base, ours, theirs)
  assert.deepEqual(m.links.map(l => l.id), ['l2'], 'our removal of l1 kept, their l2 taken')
  assert.deepEqual(m.spaces.map(s => s.id), ['main', 'dev'], 'our new space kept')
})

test('merge: a table typed in while an agent changed it keeps both, cell by cell', async () => {
  const { mergeCells } = await import('../web/src/boardMerge.ts')
  const base = [['Item', 'Cost'], ['Venue', '1200'], ['Food', '']]
  const ours = [['Item', 'Cost'], ['Venue', '1200'], ['Food', '300'], ['Drinks', '80']] // typed a cost, added a row
  const theirs = [['Item', 'Cost'], ['Venue', '1500'], ['Food', ''], ['Music', '200']] // the agent changed one, added one
  assert.deepEqual(mergeCells(base, ours, theirs), [['Item', 'Cost'], ['Venue', '1500'], ['Food', '300'], ['Music', '200'], ['Drinks', '80']])
})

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
  const { mergeCells } = await import('../web/src/lib/tableMerge.ts')
  const base = [['Item', 'Cost'], ['Venue', '1200'], ['Food', '']]
  const ours = [['Item', 'Cost'], ['Venue', '1200'], ['Food', '300'], ['Drinks', '80']] // typed a cost, added a row
  const theirs = [['Item', 'Cost'], ['Venue', '1500'], ['Food', ''], ['Music', '200']] // the agent changed one, added one
  assert.deepEqual(mergeCells(base, ours, theirs), [['Item', 'Cost'], ['Venue', '1500'], ['Food', '300'], ['Music', '200'], ['Drinks', '80']])
})

test('merge: a card that differs only in when it was added or changed was not edited here', () => {
  const m = mergeBoards(board([card('a', 0)]), board([card('a', 0, { added: 1 })]), board([card('a', 300, { added: 1, changed: 2 })]))
  assert.equal(m.cards[0].x, 300, "the other window's move is taken")
  const gone = mergeBoards(board([card('a', 0)]), board([card('a', 0, { added: 1 })]), board([]))
  assert.equal(gone.cards.length, 0, 'and its removal')
})

test('undo: a step takes in what another window changed, and still takes back this one', async () => {
  const { rebaseStep } = await import('../web/src/boardMerge.ts')
  const link = (id, from, to) => ({ id, from, to })
  // before this window moved a, added d and removed e
  const step = { ...board([card('a', 0), card('b', 0), card('c', 0), card('e', 0)], { links: [link('l1', 'b', 'c')] }) }
  const base = board([card('a', 100, { added: 5 }), card('b', 0), card('c', 0), card('d', 0)], { links: [link('l1', 'b', 'c')] })
  // the other window: recoloured a, moved b, removed c, added f
  const now = board([card('a', 100, { added: 5, color: 'pink' }), card('b', 70), card('d', 0), card('f', 0)])
  const s = rebaseStep(step, base, now)
  assert.deepEqual(Object.fromEntries(s.cards.map(c => [c.id, c.x])), { a: 0, b: 70, e: 0, f: 0 })
  assert.equal(s.cards.find(c => c.id === 'a').color, 'pink', 'its own place back, their colour kept')
  assert.deepEqual(s.links, [], 'an arrow to a card they removed goes too')
})

test('undo: a space made since is in the steps before it, so undoing one of them leaves it', async () => {
  const { rebaseStep } = await import('../web/src/boardMerge.ts')
  const main = { id: 'main', name: 'Main' }
  const step = { ...board([card('a', 0)]), spaces: [main, { id: 'old', name: 'Old' }] }
  const s = rebaseStep(step, { spaces: [main] }, { spaces: [main, { id: 'new', name: 'New' }] })
  assert.deepEqual(s.spaces.map(x => x.id), ['main', 'old', 'new'], 'one removed since still comes back')
  assert.equal(s.cards.length, 1)
})

test("undo what an agent did: its step is taken back from the board as it is, what the person did since stays", async () => {
  const { rebaseStep } = await import('../web/src/boardMerge.ts')
  // the agent moved a, added n and took off b; then the person moved c, and renamed what the agent moved
  const before = board([card('a', 0), card('b', 0), card('c', 0)])
  const after = board([card('a', 100), card('c', 0), card('n', 0)])
  const now = board([card('a', 100, { title: 'Mine' }), card('c', 40), card('n', 0), card('p', 0)])
  const s = rebaseStep(now, after, before)
  assert.deepEqual(Object.fromEntries(s.cards.map(c => [c.id, c.x])), { a: 0, c: 40, p: 0, b: 0 })
  assert.equal(s.cards.find(c => c.id === 'a').title, 'Mine')
})

test("merge: a row or column taken out here while Claude edits another keeps Claude's edit, on its own row (28 Dec)", async () => {
  const { mergeCells } = await import('../web/src/lib/tableMerge.ts')
  const base = [['Item', 'Cost'], ['Venue', '1200'], ['Food', '300'], ['Music', '200'], ['Total', '=SUM(B2:B4)']]
  const claude = base.map(r => [...r])
  claude[3] = ['Music', '250']
  assert.deepEqual(
    mergeCells(base, [['Item', 'Cost'], ['Food', '300'], ['Music', '200'], ['Total', '=SUM(B2:B3)']], claude),
    [['Item', 'Cost'], ['Food', '300'], ['Music', '250'], ['Total', '=SUM(B2:B3)']],
    'the row is out, the edit stays, the total follows',
  )
  // the row taken out is the one Claude changed: the change isn't lost
  assert.deepEqual(mergeCells(base, [['Item', 'Cost'], ['Venue', '1200'], ['Food', '300'], ['Total', '=SUM(B2:B3)']], claude)[3], ['Music', '250'])
  // Claude adds a row (over the total) while a row is taken out here
  assert.deepEqual(
    mergeCells(base, [['Item', 'Cost'], ['Food', '300'], ['Music', '200'], ['Total', '=SUM(B2:B3)']], [...base, ['Taxi', '40']]),
    [['Item', 'Cost'], ['Food', '300'], ['Music', '200'], ['Total', '=SUM(B2:B3)'], ['Taxi', '40']],
  )
  // sorted here while Claude edits: the order here, the edit on its row
  assert.deepEqual(
    mergeCells(base.slice(0, 4), [['Item', 'Cost'], ['Food', '300'], ['Music', '200'], ['Venue', '1200']], claude.slice(0, 4)),
    [['Item', 'Cost'], ['Food', '300'], ['Music', '250'], ['Venue', '1200']],
  )
  // a column taken out here, a cell of another changed there
  const wide = [['Item', 'Who', 'Cost'], ['Venue', 'Emma', '1200'], ['Food', 'Sam', '300']]
  const theirs = [['Item', 'Who', 'Cost'], ['Venue', 'Emma', '1300'], ['Food', 'Sam', '300']]
  assert.deepEqual(mergeCells(wide, [['Item', 'Cost'], ['Venue', '1200'], ['Food', '300']], theirs), [['Item', 'Cost'], ['Venue', '1300'], ['Food', '300']])
  // one row in here, another there, and a cell each
  assert.deepEqual(
    mergeCells(wide, [wide[0], ['Hall hire', 'Emma', '1200'], ['Bus', '', '60'], wide[2]], [wide[0], wide[1], ['Food', 'Sam', '350'], ['Music', 'Jack', '90']]),
    [wide[0], ['Hall hire', 'Emma', '1200'], ['Bus', '', '60'], ['Food', 'Sam', '350'], ['Music', 'Jack', '90']],
  )
  assert.deepEqual(mergeCells(base, base, base), base)
  // the most a table holds, changed all over: quick
  const big = Array.from({ length: 500 }, (_, r) => Array.from({ length: 30 }, (_, c) => `${r}.${c}`))
  const t0 = Date.now()
  mergeCells(big, big.map((r, i) => (i % 2 ? r : [...r.slice(1), 'x'])), big.slice(50).map((r, i) => (i % 3 ? r : ['y', ...r.slice(1)])))
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`)
})

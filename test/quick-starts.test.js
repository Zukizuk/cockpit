// Quick starts under the orb's line: a few one-click starts picked by simple rules from what's selected and what's on
// the board (web/src/lib/quickStarts.ts). No AI: the same board gives the same starts.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { quickStarts } = await import('../web/src/lib/quickStarts.ts')
const labels = ctx => quickStarts(ctx).map(s => s.label)

test('quick starts: an empty board offers ways to begin', () => {
  assert.deepEqual(labels({ selected: [], cards: 0 }), ['Plan something', 'Draw a diagram', 'Make a table'])
})

test('quick starts: a board with cards, nothing selected', () => {
  assert.deepEqual(labels({ selected: [], cards: 2 }), ["What's here?", 'Tidy the board'])
  assert.deepEqual(labels({ selected: [], cards: 6 }), ["What's here?", 'Tidy the board', 'Group by topic'])
})

test('quick starts: one card selected, by its kind', () => {
  assert.deepEqual(labels({ selected: ['table'], cards: 3 }), ['Chart this', 'Sum it up', 'Explain it'])
  assert.deepEqual(labels({ selected: ['note'], cards: 3 }), ['Sum it up', 'Make a checklist', 'Explain it'])
  assert.deepEqual(labels({ selected: ['file'], cards: 3 }), ['Sum it up', 'Key points', 'Explain it'])
  assert.deepEqual(labels({ selected: ['chart'], cards: 3 }), ['What does it show?', 'Explain it'])
  assert.deepEqual(labels({ selected: ['other'], cards: 3 }), ['Sum it up', 'Explain it'])
})

test('quick starts: several cards selected', () => {
  assert.deepEqual(labels({ selected: ['note', 'file'], cards: 3 }), ['Compare these', 'Sum them up', 'Group them'])
})

test('quick starts: at most three, each a whole message to send or finish', () => {
  for (const ctx of [{ selected: [], cards: 0 }, { selected: [], cards: 9 }, { selected: ['table'], cards: 1 }, { selected: ['note', 'note', 'note'], cards: 9 }]) {
    const s = quickStarts(ctx)
    assert.ok(s.length >= 1 && s.length <= 3)
    for (const x of s) assert.ok(x.prompt.length > x.label.length, `${x.label}: ${x.prompt}`)
  }
  // one to finish typing ends in a space, ready for the rest
  assert.match(quickStarts({ selected: [], cards: 0 })[1].prompt, / $/)
})

test('quick starts: where "Group by topic" starts, and one card on the board', () => {
  assert.deepEqual(labels({ selected: [], cards: 1 }), ["What's here?", 'Tidy the board'])
  assert.deepEqual(labels({ selected: [], cards: 4 }), ["What's here?", 'Tidy the board'])
  assert.deepEqual(labels({ selected: [], cards: 5 }), ["What's here?", 'Tidy the board', 'Group by topic'])
})

test('quick starts: several cards of different kinds are "these", whatever they are', () => {
  assert.deepEqual(labels({ selected: ['table', 'chart'], cards: 2 }), ['Compare these', 'Sum them up', 'Group them'])
  assert.equal(quickStarts({ selected: ['table'], cards: 1 })[0].prompt, 'Make a chart of this table')
})

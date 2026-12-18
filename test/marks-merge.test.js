// Claude adding highlights to a document keeps the ones already there (server/lib/shown.js mergeMarks).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { mergeMarks } = await import('../server/lib/shown.js')

test('added marks keep those already there; the same words take the new note; none added keeps them all', () => {
  const had = [{ text: 'first passage here', note: 'old' }, { text: 'second passage here' }]
  const out = mergeMarks(had, [{ text: 'second passage here', note: 'new note', kind: 'risk' }, { text: 'third passage here' }])
  assert.deepEqual(out.map(m => m.text), ['first passage here', 'second passage here', 'third passage here'])
  assert.equal(out[1].note, 'new note')
  assert.equal(out[1].kind, 'risk')
  assert.equal(out[0].note, 'old')
  assert.equal(mergeMarks(had, []).length, 2)
  assert.equal(mergeMarks(undefined, ['a passage']).length, 1)
})

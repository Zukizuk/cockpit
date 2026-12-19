// Claude adding highlights to a document keeps the ones already there (server/lib/shown.js mergeMarks).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { mergeMarks, cleanMarks } = await import('../server/lib/shown.js')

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

test('a red passage keeps the word Claude names it by (24 characters at most); others keep none', () => {
  const out = cleanMarks([
    { text: 'a clause that costs', kind: 'risk', label: ' Caution ' },
    { text: 'a plain passage here', label: 'Ignored' },
    { text: 'a long named passage', kind: 'risk', label: 'x'.repeat(40) },
  ])
  assert.equal(out[0].label, 'Caution')
  assert.equal(out[1].label, undefined)
  assert.equal(out[2].label.length, 24)
})

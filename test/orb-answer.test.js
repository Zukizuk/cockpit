// The orb's answers: beside the orb an answer shows as plain words (no Markdown marks, a table's pipes neither); in the
// open conversation one with a table, a list or code shows formatted (web/src/lib/orbAnswer.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { orbPlain } = await import('../web/src/lib/orbAnswer.ts')

test('orb plain: marks come off, links as their text', () => {
  assert.equal(orbPlain('## Done\n\n- **one** and `two`\n- see [the doc](https://x.y)'), 'Done\none and two\nsee the doc')
})

test('orb plain: a code block is left out', () => {
  assert.equal(orbPlain('Run this:\n\n```bash\nnpm test\n```\n\nThen go.'), 'Run this:\nThen go.')
})

test('orb plain: a table reads as its cells, without pipes or its rule', () => {
  const md = 'Two cards:\n\n| Name | Size |\n|---|:-:|\n| Plan | 3 |\n| Notes | 12 |\n'
  assert.equal(orbPlain(md), 'Two cards:\nName · Size\nPlan · 3\nNotes · 12')
})

test('orb plain: a lone pipe in words is kept', () => {
  assert.equal(orbPlain('Use a | b to pipe'), 'Use a | b to pipe')
})

test('orb plain: a table written without the outer pipes loses its rule', () => {
  assert.equal(orbPlain('a | b\n--- | ---\n1 | 2'), 'a | b\n1 | 2')
})

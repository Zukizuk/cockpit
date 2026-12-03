// A sticky note shows its Markdown formatted when it has some (a table, a heading, a list, code), split into its
// blocks with where each starts in the text, so a click puts the cursor near it (web/src/lib/markdownBlocks.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { markdownBlocks, hasMarkdownBlocks } = await import('../web/src/lib/markdownBlocks.ts')

const NOTE = '# Hi\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\ntext\nmore\n'

test('markdown blocks: each block with where it starts in the text', () => {
  const blocks = markdownBlocks(NOTE)
  assert.deepEqual(
    blocks.map(b => b.from),
    [0, 6, 37],
  )
  for (const b of blocks) assert.equal(NOTE.slice(b.from, b.from + b.raw.trimEnd().length), b.raw.trimEnd())
})

test('markdown blocks: Windows line endings count as one character, as the editor counts them', () => {
  const crlf = NOTE.replace(/\n/g, '\r\n')
  assert.deepEqual(
    markdownBlocks(crlf).map(b => b.from),
    [0, 6, 37],
  )
})

test('markdown blocks: which notes count as formatted', () => {
  for (const t of ['| a | b |\n|---|---|\n| 1 | 2 |', '# Heading', '- item', '1. item', '```\ncode\n```', '> quote', 'one\n\n---\n\ntwo'])
    assert.equal(hasMarkdownBlocks(t), true, JSON.stringify(t))
  for (const t of ['Shopping\n\neggs\nmilk', '', 'a | b', 'I am #1', 'Plain list\n\neggs\n', 'To do\n\n    indented line'])
    assert.equal(hasMarkdownBlocks(t), false, JSON.stringify(t))
})

test('markdown blocks: identical blocks each get their own place', () => {
  assert.deepEqual(
    markdownBlocks('# A\n\n# A\n').map(b => b.from),
    [0, 5],
  )
})

test('markdown blocks: a note too deep or too long to read safely is shown as plain lines', () => {
  assert.equal(hasMarkdownBlocks(`${'> '.repeat(3000)}x`), false, 'quotes nested thousands deep')
  assert.equal(hasMarkdownBlocks(`# Big\n\n${'word '.repeat(20_000)}`), false, 'over the size limit')
  assert.equal(hasMarkdownBlocks('   \n\n'), false)
})

// A table copied from a terminal (box lines, or the +---+ of psql and mysql) becomes a Markdown table when it's pasted
// into a note (web/src/lib/boxTable.ts), tested on its own: Node runs the TypeScript file as it is.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { boxTablesToMarkdown } = await import('../web/src/lib/boxTable.ts')

const MD = '| Name | Age |\n| --- | --- |\n| Ada | 36 |\n| Bob | 4 |'
const light = ['┌──────┬─────┐', '│ Name │ Age │', '├──────┼─────┤', '│ Ada  │ 36  │', '│ Bob  │ 4   │', '└──────┴─────┘'].join('\n')

test('box tables: light lines', () => {
  assert.equal(boxTablesToMarkdown(light), MD)
})

test('box tables: heavy and double lines', () => {
  const heavy = ['┏━━━━━━┳━━━━━┓', '┃ Name ┃ Age ┃', '┣━━━━━━╋━━━━━┫', '┃ Ada  ┃ 36  ┃', '┃ Bob  ┃ 4   ┃', '┗━━━━━━┻━━━━━┛'].join('\n')
  const double = ['╔══════╦═════╗', '║ Name ║ Age ║', '╠══════╬═════╣', '║ Ada  ║ 36  ║', '║ Bob  ║ 4   ║', '╚══════╩═════╝'].join('\n')
  assert.equal(boxTablesToMarkdown(heavy), MD)
  assert.equal(boxTablesToMarkdown(double), MD)
})

test('box tables: psql and mysql draw theirs with + - |', () => {
  const ascii = ['+------+-----+', '| Name | Age |', '+------+-----+', '| Ada  | 36  |', '+------+-----+'].join('\n')
  assert.equal(boxTablesToMarkdown(ascii), '| Name | Age |\n| --- | --- |\n| Ada | 36 |')
})

test('box tables: the lines around a table are kept as they were', () => {
  assert.equal(boxTablesToMarkdown(`Results:\n${light}\nDone.`), `Results:\n${MD}\nDone.`)
})

test('box tables: a cell wrapped onto a second line joins its row', () => {
  const wrapped = [
    '┌──────────┬───────┐',
    '│ Folder   │ Job   │',
    '├──────────┼───────┤',
    '│ src/lib/ │ Order │',
    '│ orders/  │ rules │',
    '├──────────┼───────┤',
    '│ server/  │ Keys  │',
    '├──────────┼───────┤',
    '│ web/     │ Board │',
    '└──────────┴───────┘',
  ].join('\n')
  assert.equal(boxTablesToMarkdown(wrapped), '| Folder | Job |\n| --- | --- |\n| src/lib/ orders/ | Order rules |\n| server/ | Keys |\n| web/ | Board |')
})

test('box tables: a | in a cell is kept as a character', () => {
  const t = ['┌─────┬───┐', '│ a   │ b │', '├─────┼───┤', '│ x|y │ 1 │', '└─────┴───┘'].join('\n')
  assert.equal(boxTablesToMarkdown(t), '| a | b |\n| --- | --- |\n| x\\|y | 1 |')
})

test('box tables: a short row is filled out', () => {
  const t = ['┌───┬───┬───┐', '│ a │ b │ c │', '├───┼───┼───┤', '│ 1 │ 2 │', '└───┴───┴───┘'].join('\n')
  assert.equal(boxTablesToMarkdown(t), '| a | b | c |\n| --- | --- | --- |\n| 1 | 2 |  |')
})

test('box tables: two rows, one with a wrapped cell (a first cell left empty carries the row on)', () => {
  const t = ['┌──────┬──────────┐', '│ Name │ Note     │', '├──────┼──────────┤', '│ Ada  │ a long   │', '│      │ wrapped  │', '├──────┼──────────┤', '│ Bob  │ short    │', '└──────┴──────────┘'].join('\n')
  assert.equal(boxTablesToMarkdown(t), '| Name | Note |\n| --- | --- |\n| Ada | a long wrapped |\n| Bob | short |')
})

test('box tables: a rule above a totals row leaves the rows before it apart', () => {
  const t = ['┌───┬───┐', '│ a │ b │', '├───┼───┤', '│ 1 │ 2 │', '│ 3 │ 4 │', '├───┼───┤', '│ Σ │ 6 │', '└───┴───┘'].join('\n')
  assert.equal(boxTablesToMarkdown(t), '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n| Σ | 6 |')
})

test('box tables: header rules of double lines, empty cells, no outer border', () => {
  const t = ['╒═══╤═══╕', '│ a │ b │', '╞═══╪═══╡', '│   │ 2 │', '│ 3 │   │', '╘═══╧═══╛'].join('\n')
  assert.equal(boxTablesToMarkdown(t), '| a | b |\n| --- | --- |\n|  | 2 |\n| 3 |  |')
  assert.equal(boxTablesToMarkdown(['│ a │ b │', '├───┼───┤', '│ 1 │ 2 │'].join('\n')), '| a | b |\n| --- | --- |\n| 1 | 2 |')
})

test('box tables: a very long paste is fine', () => {
  const rows = Array.from({ length: 200_000 }, (_, i) => `│ ${i} │ x │`)
  const out = boxTablesToMarkdown(['┌───┬───┐', '│ a │ b │', '├───┼───┤', ...rows, '└───┴───┘'].join('\n'))
  assert.equal(out.split('\n').length, 200_002)
})

test('box tables: anything else is left alone', () => {
  for (const text of ['hello', 'const a = b │ c', '+--------+', '| just | one line |', '| a | b |\n|---|---|\n| 1 | 2 |', '│ a │\n│ b │', '', '╭───────╮\n│ hello │\n╰───────╯', '+-----+\n| foo |\n+-----+'])
    assert.equal(boxTablesToMarkdown(text), null, JSON.stringify(text))
})

// How a table's cells show by their column's type, which cells a rule tints, and cells named as Excel names them
// (web/src/lib/tableFormat.ts), tested on its own: Node runs the TypeScript file as it is.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const f = await import('../web/src/lib/tableFormat.ts')

test('tables: cells and blocks by name, as in Excel (row 1 the header)', () => {
  assert.deepEqual(f.parseRange('B2'), { r0: 1, c0: 1, r1: 1, c1: 1 })
  assert.deepEqual(f.parseRange('c4:b2'), { r0: 1, c0: 1, r1: 3, c1: 2 }, 'either corner first')
  assert.deepEqual(f.parseRange('AA10'), { r0: 9, c0: 26, r1: 9, c1: 26 })
  assert.equal(f.parseRange('B0'), null)
  assert.equal(f.parseRange('hello'), null)
  assert.equal(f.rangeName({ r0: 1, c0: 1, r1: 3, c1: 2 }), 'B2:C4')
  assert.equal(f.rangeName(f.block({ r: 4, c: 0 }, { r: 4, c: 0 })), 'A5')
  assert.ok(f.inRange(f.parseRange('B2:C4'), 3, 2))
  assert.ok(!f.inRange(f.parseRange('B2:C4'), 4, 2))
  const refs = f.cellRefsIn('B2 times C2 gives D2; the total is in D2:D7, not in Q4 2026 or COVID19')
  assert.deepEqual(refs.map(r => r.text), ['B2', 'C2', 'D2', 'D2:D7', 'Q4'], 'cell names, not words with numbers')
})

test('tables: a cell shows by its column type; what is kept stays plain for Excel', () => {
  assert.deepEqual(f.display('1200.5', { type: 'number' }), { text: '1,200.5', right: true })
  assert.deepEqual(f.display('1200.5', { type: 'currency', symbol: '€' }), { text: '€1,200.50', right: true })
  assert.deepEqual(f.display('-30', { type: 'currency', symbol: 'GH₵' }), { text: '-GH₵ 30.00', right: true })
  assert.deepEqual(f.display('soon', { type: 'number' }), { text: 'soon' }, 'a word in a number column shows as written')
  assert.deepEqual(f.display('2026-11-29', { type: 'date' }), { text: '29 Nov 2026' })
  assert.deepEqual(f.display('29/11/2026', { type: 'date' }), { text: '29 Nov 2026' }, 'day first')
  assert.deepEqual(f.display('31/02/2026', { type: 'date' }), { text: '31/02/2026' }, 'no such day')
  assert.deepEqual(f.display('x', null), { text: 'x' })
  assert.equal(f.stored('3 Dec 2026', { type: 'date' }), '2026-12-03', 'a date is kept as Excel reads it')
  assert.equal(f.stored('next week', { type: 'date' }), 'next week')
  assert.equal(f.dateIn('3 Dec', 2026), '2026-12-03', 'no year: this year')
  assert.equal(f.dateIn('3/12', 2026), '2026-12-03')
  assert.equal(f.numberIn('GH₵ 1,250.75'), 1250.75)
  assert.ok(f.isTicked('TRUE') && f.isTicked('yes') && f.isTicked('✓') && !f.isTicked('FALSE') && !f.isTicked(''))
  assert.equal(f.typeFrom('money'), 'currency')
  assert.equal(f.typeFrom('Tick box'), 'checkbox')
  assert.equal(f.typeFrom('dropdown'), 'choice')
  assert.equal(f.typeFrom('colour'), null)
})

test('tables: highlight rules tint the cells that meet them, the first rule that matches wins', () => {
  const today = '2026-11-29'
  const m = (when, v, value) => f.meets({ when, value, color: 'red' }, v, today)
  assert.ok(m('above', '€1,200', '1000') && !m('above', '900', '1000') && !m('above', 'n/a', '1000'))
  assert.ok(m('below', '2026-11-01', '2026-11-15'), 'dates compare as dates')
  assert.ok(m('equals', '1,000', '1000') && m('equals', 'Done', 'done') && !m('equals', '', ''))
  assert.ok(m('contains', 'Blocked by IT', 'blocked') && !m('contains', 'x', ''))
  assert.ok(m('empty', '  ') && !m('empty', 'x'))
  assert.ok(m('overdue', '28/11/2026') && !m('overdue', '2026-11-29') && !m('overdue', 'soon'))
  assert.ok(m('ticked', 'TRUE') && !m('ticked', 'FALSE'))
  const set = { rules: [{ when: 'above', value: '100', color: 'red' }, { when: 'above', value: '50', color: 'orange' }] }
  assert.equal(f.shadeFor(set, '120', today), 'red')
  assert.equal(f.shadeFor(set, '70', today), 'orange')
  assert.equal(f.shadeFor(set, '10', today), undefined)
  assert.equal(f.ruleText({ when: 'above', value: '100', color: 'red' }), 'is above 100')
  assert.equal(f.ruleText({ when: 'overdue', color: 'red' }), 'is a date before today')
})

test("tables: a column's settings move with it when columns go in or out", () => {
  const meta = { columns: [{ type: 'number' }, null, { type: 'date' }] }
  assert.deepEqual(f.metaInsert(meta, 1).columns, [{ type: 'number' }, null, null, { type: 'date' }])
  assert.deepEqual(f.metaInsert(meta, 5).columns, meta.columns, 'after the last: nothing moves')
  assert.deepEqual(f.metaDrop(meta, 0).columns, [null, { type: 'date' }])
  assert.deepEqual(f.withSetting({ columns: [] }, 2, { type: 'checkbox' }).columns, [null, null, { type: 'checkbox' }])
  assert.deepEqual(f.withSetting(meta, 0, {}).columns[0], null, 'nothing set is nothing kept')
})

test('a whole-row rule colours the row its cell is in; a cell rule only the cell; the rule says so in words', () => {
  const meta = { columns: [null, { rules: [{ when: 'equals', value: 'Picked', color: 'yellow', row: true }] }] }
  const rows = [['Name', 'Status'], ['One', 'Picked'], ['Two', 'Idea']]
  const today = '2026-11-30'
  assert.equal(f.rowShadeFor(meta, c => rows[1][c], today), 'yellow')
  assert.equal(f.rowShadeFor(meta, c => rows[2][c], today), undefined)
  assert.equal(f.rowShadeFor({ columns: [null, { rules: [{ when: 'equals', value: 'Picked', color: 'yellow' }] }] }, c => rows[1][c], today), undefined, 'a cell rule leaves the row')
  assert.equal(f.ruleText(meta.columns[1].rules[0]), 'is Picked (whole row)'.replace('is Picked', f.ruleText({ when: 'equals', value: 'Picked', color: 'yellow' })))
})

test('tables: a column with no type set is guessed from its cells', () => {
  const rows = [['Item', 'Qty', 'Price', 'Paid', 'Phone', 'Note'], ['Pens', '3', '€2.50', 'TRUE', '0244123456', 'blue'], ['Paper', '1,200', '€10', 'false', '0201234567', '4'], ['Total', '=SUM(B2:B3)', '', '', '', '']]
  const g = f.guessColumns(rows)
  assert.equal(g[0], null, 'words stay text')
  assert.deepEqual(g[1], { type: 'number', guessed: true })
  assert.deepEqual(g[2], { type: 'currency', symbol: '€', guessed: true }, 'the same symbol on each: money')
  assert.deepEqual(g[3], { type: 'checkbox', guessed: true })
  assert.equal(g[4], null, 'a leading zero: an id or phone number, text')
  assert.equal(g[5], null, 'mixed: text')
  assert.deepEqual(f.display('1,200', g[1]), { text: '1,200', right: true }, 'guessed numbers show as written, to the right')
  assert.equal(f.guessColumns([['A'], ['5']])[0], null, 'one cell is too few to tell')
})

const calc = await import('../web/src/lib/formula.ts')

test('tables: cedis add up in a formula as every other currency does', () => {
  const rows = [['Item', 'Cost'], ['Rent', 'GH₵ 1,200'], ['Food', 'GH₵300'], ['Sum', '=SUM(B2:B3)']]
  assert.equal(calc.evaluate(rows)[3][1].value, '1,500')
})

test('tables: a total row is one that adds up other rows, not its own', () => {
  assert.ok(calc.isTotalRow(['Total', '=SUM(B2:B7)']))
  assert.ok(calc.isTotalRow(['', '=ROUND(AVERAGE($B$2:$B$7),1)']))
  assert.ok(!calc.isTotalRow(['Ama', '3', '4', '=SUM(B2:C2)']), 'a sum across its own row sorts with the rest')
  assert.ok(!calc.isTotalRow(['Ama', '=B2*C2']))
})

test('charts: the rows that total the others are left out; a heading or a name with "total" in it is not one', () => {
  const rows = [['Total', 'Cost'], ['Rent', '10'], ['Totally Fit gym', '5'], ['Total', '15'], ['', '=SUM(B2:B3)'], ['Grand total', '15']]
  assert.deepEqual([...calc.totalRows(rows)], [3, 4, 5])
})

test('tables: a date column keeps what is typed after the day', () => {
  const date = { type: 'date' }
  assert.equal(f.stored('3/12/2026', date), '2026-12-03')
  assert.equal(f.stored('2026-1-9', date), '2026-01-09')
  assert.equal(f.stored('2026-12-03', date), '2026-12-03')
  assert.equal(f.stored('2026-12-03 14:00', date), '2026-12-03 14:00')
  assert.equal(f.stored('2026-12-03 (to confirm)', date), '2026-12-03 (to confirm)')
})

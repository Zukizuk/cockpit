// The parts of a board for the step bar (web/src/parts.ts): numbered parts in number order, what is under a numbered
// heading goes with it, unnumbered groups after the part they follow.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { partsOf: partsIn, numberOf } = await import('../web/src/parts.ts')
const { readingOrder } = await import('../web/src/layout.ts')
const partsOf = items => partsIn(readingOrder(items))

const card = (id, x, y, name, w = 300, h = 120) => ({ id, x, y, w, h, name, section: false })
const group = (id, x, y, name, w = 500, h = 400) => ({ id, x, y, w, h, name, section: true })

test('parts: a number, a letter, then words', () => {
  assert.deepEqual(numberOf('5b. How we got here'), [5, 'b'])
  assert.deepEqual(numberOf('12) Last'), [12, ''])
  assert.equal(numberOf('2026 plan'), undefined)
  assert.equal(numberOf('Sources'), undefined)
  assert.equal(numberOf('3.5 million'), undefined)
})

test('parts: no numbers on the board, its groups in reading order and no loose cards', () => {
  const parts = partsOf([card('a', 0, 0, 'Note'), group('g2', 700, 0, 'Two'), group('g1', 0, 300, 'Three'), group('g0', 0, -500, 'One')])
  assert.deepEqual(parts.map(p => p.title), ['One', 'Two', 'Three'])
})

test('parts: numbered in number order; a heading takes what is under it; side by side keep apart', () => {
  const items = [
    card('h1', 0, 0, '1. Start here'),
    card('h3', 2000, 0, '3. What the report shows'),
    card('h2', 800, 0, '2. How rebate is worked out'),
    card('flow', 800, 200, 'Step A'),
    // part 4: a heading over four lanes, and part 5b beside it over its months
    card('h4', 0, 1000, '4. How the numbers get to the report'),
    group('lane1', 0, 1200, 'Sources', 300, 300),
    group('lane2', 350, 1200, 'Daily run', 300, 300),
    card('h5b', 1500, 1000, '5b. How we got here'),
    group('aug', 1500, 1200, 'Aug to Sep', 300, 300),
    group('oct', 1850, 1200, 'October', 300, 300),
    group('h6', 0, 2000, '6. Work tracker'),
    card('h5a', 800, 1600, '5a. Where changes go'),
    group('loose', 0, 3000, 'Parking lot'),
  ]
  const parts = partsOf(items)
  assert.deepEqual(
    parts.map(p => p.number ?? p.title),
    ['1', '2', '3', '4', '5a', '5b', '6', 'Parking lot'],
  )
  assert.deepEqual(parts.find(p => p.number === '2').ids, ['h2', 'flow'])
  assert.deepEqual(parts.find(p => p.number === '4').ids, ['h4', 'lane1', 'lane2'])
  assert.deepEqual(parts.find(p => p.number === '5b').ids, ['h5b', 'aug', 'oct'])
  // a numbered group is a part of its own, and cuts off the heading above it
  assert.deepEqual(parts.find(p => p.number === '6').ids, ['h6'])
})

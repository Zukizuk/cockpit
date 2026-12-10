// The geometry of the board's drawings (web/src/drawGeo.ts), tested on its own: Node runs the TypeScript file as it is.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { pointInPolygon, isLoop, shapeOf, cardsInside, textBounds, boundsOf, touches, movedBy, betweenEdges, closeGap, ringAround } = await import('../web/src/drawGeo.ts')

const card = (id, x, y, w = 100, h = 80) => ({ id, x, y, w, h })
// a loop round (0,0)-(400,300): corners, with the end a little short of the start
const loop = [[0, 0], [200, -10], [400, 0], [410, 150], [400, 300], [200, 310], [0, 300], [-10, 150], [5, 20]]

test('drawings: point in polygon, inside, outside and on a bent shape', () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]]
  assert.equal(pointInPolygon([5, 5], square), true)
  assert.equal(pointInPolygon([15, 5], square), false)
  assert.equal(pointInPolygon([5, -1], square), false)
  // a "C": the notch is outside even though it lies inside the bounding box
  const c = [[0, 0], [10, 0], [10, 3], [3, 3], [3, 7], [10, 7], [10, 10], [0, 10]]
  assert.equal(pointInPolygon([1, 5], c), true)
  assert.equal(pointInPolygon([7, 5], c), false)
})

test('drawings: a stroke is closed when its end is within 24 screen pixels (or a tenth of its larger side) of its start', () => {
  assert.equal(isLoop(loop), true, 'ends 25 away from the start on a 400 wide stroke: a tenth is 40')
  assert.equal(isLoop([[0, 0], [200, 0], [400, 0], [400, 300], [0, 300], [0, 100]]), false, 'the end is 100 from the start: open')
  assert.equal(isLoop([[0, 0], [100, 0], [100, 100], [0, 100], [0, 30]]), false, 'the end is 30 away on a 100 stroke: not within 24 or 10')
  assert.equal(isLoop([[0, 0], [100, 0], [100, 100], [0, 100], [0, 20]]), true, 'within 24')
  // at half zoom, 24 screen pixels is 48 on the board
  assert.equal(isLoop([[0, 0], [200, 0], [200, 200], [0, 200], [0, 40]], 0.5), true)
  assert.equal(isLoop([[0, 0], [200, 0], [200, 200], [0, 200], [0, 40]], 1), false)
  assert.equal(isLoop([[0, 0], [5, 5], [2, 2]]), false, 'a small scribble is no loop')
  assert.equal(isLoop([[0, 0], [100, 0]]), false, 'two points are a line')
  assert.equal(closeGap({ x: 0, y: 0, w: 400, h: 10 }), 40)
  assert.equal(closeGap({ x: 0, y: 0, w: 50, h: 10 }), 24)
  assert.equal(shapeOf({ kind: 'pen', points: loop }), 'loop')
  assert.equal(shapeOf({ kind: 'pen', points: [[0, 0], [300, 0]] }), 'line')
  assert.equal(shapeOf({ kind: 'box' }), 'box')
  assert.equal(shapeOf({ kind: 'text' }), 'text')
})

test('drawings: the cards in a closed shape are those whose middle is inside it', () => {
  // 'sticks' lies half over the loop's right side: its middle (430, 140) is outside, so it isn't in
  const cards = [card('in', 100, 100), card('sticks', 380, 100), card('out', 600, 100), card('low', 150, 200)]
  assert.deepEqual(cardsInside({ kind: 'pen', points: loop }, cards), ['in', 'low'])
  assert.deepEqual(cardsInside({ kind: 'box', rect: { x: 0, y: 0, w: 400, h: 300 } }, cards), ['in', 'low'])
  assert.deepEqual(cardsInside({ kind: 'box', rect: { x: 0, y: 0, w: 480, h: 300 } }, cards), ['in', 'sticks', 'low'], 'a wider box holds it')
  assert.deepEqual(cardsInside({ kind: 'pen', points: [[0, 0], [300, 0], [300, 300]] }, cards), [], 'an open line holds nothing')
  assert.deepEqual(cardsInside({ kind: 'text' }, cards), [], 'nor does a text')
})

test('drawings: a text takes up its longest line by its lines; a click anywhere in it hits it', () => {
  const b = textBounds('Hello\nWorld wide', { x: 10, y: 20 })
  assert.equal(b.x, 10)
  assert.equal(b.y, 20)
  assert.ok(Math.abs(b.w - 10 * 0.55 * 18) < 0.1, `width of the longest line (10 letters): ${b.w}`)
  assert.equal(b.h, Math.round(2 * 1.3 * 18 * 10) / 10, 'two lines')
  const text = { id: 't', kind: 'text', space: 'main', color: 'ink', at: { x: 10, y: 20 }, text: 'Hello' }
  assert.deepEqual(boundsOf(text), textBounds('Hello', { x: 10, y: 20 }))
  assert.equal(touches(text, [30, 30], 6), true)
  assert.equal(touches(text, [300, 30], 6), false)
})

test('drawings: a box is hit on its outline only, a stroke along its line, and moving shifts every kind', () => {
  const box = { id: 'b', kind: 'box', space: 'main', color: 'ink', rect: { x: 0, y: 0, w: 100, h: 100 } }
  assert.equal(touches(box, [50, 1], 6), true)
  assert.equal(touches(box, [50, 50], 6), false, 'inside a box is empty board')
  const pen = { id: 'p', kind: 'pen', space: 'main', color: 'ink', points: [[0, 0], [100, 0]] }
  assert.equal(touches(pen, [50, 5], 6), true)
  assert.equal(touches(pen, [50, 40], 6), false)
  assert.deepEqual(movedBy(box, 10, 20.04).rect, { x: 10, y: 20, w: 100, h: 100 })
  assert.deepEqual(movedBy(pen, 5, 5).points, [[5, 5], [105, 5]])
  assert.deepEqual(movedBy({ ...pen, kind: 'text', at: { x: 1, y: 2 }, text: 'x' }, 3, 3).at, { x: 4, y: 5 })
})

test('drawings: a line between two cards runs from the edge of one to the edge of the other', () => {
  const [a, b] = betweenEdges({ x: 0, y: 0, w: 100, h: 80 }, { x: 300, y: 0, w: 100, h: 80 })
  assert.deepEqual(a, [100, 40])
  assert.deepEqual(b, [300, 40])
  const [c, d] = betweenEdges({ x: 0, y: 0, w: 100, h: 80 }, { x: 0, y: 300, w: 100, h: 80 })
  assert.deepEqual(c, [50, 80])
  assert.deepEqual(d, [50, 300])
})

test('drawings: a small ring on part of a card points into it, it does not hold the card', () => {
  const table = card('t', 0, 0, 300, 200)
  // round one row near the middle of the table: the table's middle is inside, but the ring is far smaller than it
  const row = [[20, 80], [150, 70], [280, 80], [290, 100], [280, 120], [150, 130], [20, 120], [10, 100], [22, 82]]
  assert.deepEqual(cardsInside({ kind: 'pen', points: row }, [table]), [], 'a ring round a row')
  assert.deepEqual(cardsInside({ kind: 'box', rect: { x: 20, y: 80, w: 260, h: 40 } }, [table]), [], 'a box round a row')
  // a loop round the whole card still holds it, a little tight or not
  const round = [[-10, -10], [150, -14], [310, -10], [312, 100], [310, 210], [150, 214], [-10, 210], [-12, 100], [-8, 0]]
  assert.deepEqual(cardsInside({ kind: 'pen', points: round }, [table]), ['t'])
})

test("drawings: Claude's ring round some cells or a bar is a closed loop round them, the same every time", () => {
  for (const r of [{ x: 0, y: 0, w: 160, h: 24 }, { x: 50, y: 10, w: 30, h: 200 }, { x: 0, y: 0, w: 400, h: 300 }]) {
    const pts = ringAround(r)
    assert.ok(isLoop(pts), `a loop round ${JSON.stringify(r)}`)
    const b = boundsOf({ kind: 'pen', points: pts })
    assert.ok(b.x < r.x && b.y < r.y && b.x + b.w > r.x + r.w && b.y + b.h > r.y + r.h, 'all round it')
    assert.ok(b.w >= b.h * 0.45, 'never a thin sliver')
    assert.deepEqual(ringAround(r), pts, 'no randomness')
  }
})

// Tidy's packing (web/src/layout.ts), tested on its own: Node runs the TypeScript file as it is.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { pack, readingOrder } = await import('../web/src/layout.ts')

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const placed = (cards, spots) => cards.map(c => ({ ...c, ...spots.get(c.id) }))
const noneOverlap = boxes => boxes.every((a, i) => boxes.every((b, j) => i === j || !overlaps(a, b)))

test('layout: the board is read in rows, top to bottom, each left to right', () => {
  const cards = [
    { id: 'c', x: 900, y: 40, w: 100, h: 100 },
    { id: 'a', x: 0, y: 0, w: 100, h: 100 },
    { id: 'd', x: 0, y: 700, w: 100, h: 100 },
    { id: 'b', x: 500, y: 120, w: 100, h: 100 },
  ]
  assert.deepEqual(readingOrder(cards).map(c => c.id), ['a', 'b', 'c', 'd'])
})

test('layout: tidy packs from the top-left, keeps sizes and order, and nothing overlaps', () => {
  const cards = [
    { id: 'later', x: 300, y: 10, w: 440, h: 560 },
    { id: 'today', x: -200, y: 0, w: 420, h: 480 },
    { id: 'snip', x: 900, y: 30, w: 400, h: 200 },
    { id: 'note', x: 50, y: 900, w: 300, h: 280 },
    { id: 'item', x: 700, y: 950, w: 620, h: 700 },
  ]
  const spots = pack(cards, [], { x: 0, y: 0, w: 1400 }, 24)
  assert.deepEqual(spots.get('today'), { x: 0, y: 0 }, 'the first card read is top-left')
  assert.deepEqual(spots.get('later'), { x: 444, y: 0 }, 'the next one beside it, one gap away')
  assert.deepEqual(spots.get('snip'), { x: 908, y: 0 })
  assert.deepEqual(spots.get('note'), { x: 908, y: 224 }, 'a short card leaves room under it: the next fits there')
  assert.deepEqual(spots.get('item'), { x: 0, y: 584 }, 'the wide one goes where it fits highest (clear of the cards above it), then leftmost')
  assert.ok(noneOverlap(placed(cards, spots)))
})

test('layout: a locked card stays put and the others flow around it', () => {
  const locked = { id: 'pinned', x: 0, y: 0, w: 420, h: 300 }
  const cards = [
    { id: 'a', x: 0, y: 0, w: 400, h: 200 },
    { id: 'b', x: 500, y: 0, w: 400, h: 200 },
    { id: 'c', x: 0, y: 400, w: 400, h: 200 },
  ]
  const spots = pack(cards, [locked], { x: 0, y: 0, w: 1400 }, 24)
  const all = [...placed(cards, spots), locked]
  assert.ok(noneOverlap(all), 'nothing lands on the locked card')
  assert.deepEqual(spots.get('a'), { x: 444, y: 0 }, 'the first free spot is beside it')
})

test('layout: a card wider than the row still gets a place, and no gaps are lost on a narrow row', () => {
  const cards = [
    { id: 'wide', x: 0, y: 0, w: 900, h: 100 },
    { id: 'small', x: 0, y: 500, w: 200, h: 100 },
  ]
  const spots = pack(cards, [], { x: 10, y: 20, w: 500 }, 20)
  assert.deepEqual(spots.get('wide'), { x: 10, y: 20 })
  assert.deepEqual(spots.get('small'), { x: 10, y: 140 })
})

test('a card stranded far from the rest of its space comes back beside them; show everything leaves it out', async () => {
  const { gatherStrays, strayIds } = await import('../web/src/layout.ts')
  const cards = [
    { id: 'a', x: 0, y: 0, w: 300, h: 200 },
    { id: 'b', x: 400, y: 0, w: 300, h: 200 },
    { id: 'lost', x: 1_000_000, y: -1_000_000, w: 300, h: 280 },
    { id: 'elsewhere', x: 900_000, y: 0, w: 300, h: 200, space: 'other' },
  ]
  assert.deepEqual([...strayIds(cards.slice(0, 3))], ['lost'])
  const out = gatherStrays(cards)
  const lost = out.find(c => c.id === 'lost')
  assert.deepEqual({ x: lost.x, y: lost.y }, { x: 760, y: 0 }, 'to the right of the others, level with their top')
  assert.equal(out.find(c => c.id === 'elsewhere').x, 900_000, 'alone in its space: nothing to bring it beside')
  const two = cards.slice(0, 2)
  assert.equal(gatherStrays(two), two, 'nothing lost: the same cards back')
  assert.equal(strayIds([{ id: 'x', x: 1e6, y: 0, w: 1, h: 1 }, { id: 'y', x: -1e6, y: 0, w: 1, h: 1 }]).size, 1, 'two far apart: one is the rest')
})

test('a free spot on a crowded board: right of or below what is there, never thousands of px above it (16 Dec)', async () => {
  const { freeSpotAmong } = await import('../web/src/layout.ts')
  // a wall of cards 6,000 px wide, 3,000 tall, with free board above it: the old search went up
  const wall = []
  for (let r = 0; r < 10; r++) for (let c = 0; c < 20; c++) wall.push({ x: c * 300, y: r * 300, w: 280, h: 280 })
  const size = { w: 1200, h: 800 }
  const at = freeSpotAmong({ x: 2000, y: 1000 }, size, wall)
  const clear = wall.every(b => at.x + size.w + 28 <= b.x || b.x + b.w + 28 <= at.x || at.y + size.h + 28 <= b.y || b.y + b.h + 28 <= at.y)
  assert.ok(clear, `clear of every card: ${JSON.stringify(at)}`)
  assert.ok(at.y >= -size.h - 300, `just above at most, not far above the board: ${JSON.stringify(at)}`)
  assert.ok(at.x <= 6000 + 28 && at.y <= 3000 + 28, `beside or below it, not beyond: ${JSON.stringify(at)}`)
  // a free spot close by is still taken, whichever side
  const gap = freeSpotAmong({ x: 0, y: 0 }, { w: 100, h: 100 }, [{ x: 0, y: 0, w: 200, h: 200 }])
  assert.ok(Math.hypot(gap.x, gap.y) <= 400, `near: ${JSON.stringify(gap)}`)
  // nothing in the way: where it was asked
  assert.deepEqual(freeSpotAmong({ x: 5, y: 7 }, { w: 10, h: 10 }, []), { x: 5, y: 7 })
})

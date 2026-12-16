// The orb can be dragged to any corner of the window: let go, it goes to the nearest one and stays there (after a
// reload too). A drag starts only once the pointer has moved a little, so a click is still a click (web/src/lib/orbCorner.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { nearestCorner, cornerOf, isDrag, CORNERS } = await import('../web/src/lib/orbCorner.ts')

test('orb corner: let go, the nearest corner of the window', () => {
  assert.equal(nearestCorner(100, 100, 1280, 800), 'top-left')
  assert.equal(nearestCorner(1200, 90, 1280, 800), 'top-right')
  assert.equal(nearestCorner(80, 700, 1280, 800), 'bottom-left')
  assert.equal(nearestCorner(1100, 760, 1280, 800), 'bottom-right')
  // the middle of a narrow window still picks a side
  assert.equal(nearestCorner(196, 410, 390, 820), 'bottom-right')
})

test('orb corner: what was kept, or top-left (where it has always been) when there is none or it is not a corner', () => {
  for (const c of CORNERS) assert.equal(cornerOf(c), c)
  assert.equal(cornerOf(undefined), 'top-left')
  assert.equal(cornerOf('middle'), 'top-left')
  assert.equal(cornerOf(3), 'top-left')
})

test('orb corner: a drag starts once the pointer has moved 6 px; less is a click', () => {
  assert.equal(isDrag(0, 0, 3, 4), false)
  assert.equal(isDrag(0, 0, 5, 4), true)
  assert.equal(isDrag(10, 10, 10, 2), true)
})

test('orb corner: right on the middle lines, the bottom and the right win', () => {
  assert.equal(nearestCorner(640, 400, 1280, 800), 'bottom-right')
  assert.equal(nearestCorner(639, 399, 1280, 800), 'top-left')
})

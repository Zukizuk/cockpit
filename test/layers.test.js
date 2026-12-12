// The overlay stack (web/src/layers.ts) on its own: which surface is on top, which has the keys, what Esc closes.
// Rules from the board's "Overlay state rules" table. The last test throws random sequences of opening, changing and
// closing at it (fast-check) and checks each step against a plain model; a failure is shrunk to the shortest sequence.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'

const L = await import('../web/src/layers.ts')

beforeEach(() => L.resetSurfaces())
const ids = () => L.surfaces().map(e => e.id)

test('the newest on the highest layer is on top, whatever order they opened in', () => {
  L.openSurface({ id: 'dialog', layer: 'dialog', keys: true, esc: 'own' })
  L.openSurface({ id: 'questions', layer: 'panel', esc: () => {} })
  L.openSurface({ id: 'tour', layer: 'panel', keys: 'bare', esc: () => {} })
  assert.deepEqual(ids(), ['questions', 'tour', 'dialog'])
  assert.equal(L.topSurface().id, 'dialog')
  L.closeSurface('dialog')
  assert.equal(L.topSurface().id, 'tour')
})

test('a notice is never the top surface and never has the keys', () => {
  L.openSurface({ id: 'tour', layer: 'panel', keys: 'bare', esc: () => {} })
  L.openSurface({ id: 'toast', layer: 'notice' })
  assert.equal(L.topSurface().id, 'tour')
  assert.equal(L.keysOwner().id, 'tour')
})

test('the board has the keys until something that takes them opens; a tour leaves it the Ctrl ones', () => {
  assert.equal(L.boardHasKeys(), true)
  L.openSurface({ id: 'questions', layer: 'panel', esc: () => {} })
  assert.equal(L.boardHasKeys(), true, 'a side panel leaves the keys to the board')
  L.openSurface({ id: 'tour', layer: 'panel', keys: 'bare', esc: () => {} })
  assert.equal(L.boardHasKeys(), false)
  assert.equal(L.boardHasKeys(true), true, 'Ctrl+Z still undoes during a tour')
  L.openSurface({ id: 'full', layer: 'full', keys: true, modal: true, esc: () => {} })
  assert.equal(L.boardHasKeys(true), false, 'full screen has every key')
  assert.equal(L.hasKeys('full'), true)
  assert.equal(L.hasKeys('tour'), false)
})

test('Esc closes the top surface that closes on Esc; a Radix one closes itself', () => {
  L.openSurface({ id: 'tour', layer: 'panel', keys: 'bare', esc: () => {} })
  L.openSurface({ id: 'comments', layer: 'menu', keys: true, esc: 'own' })
  assert.equal(L.escTarget(null).id, 'comments')
  assert.equal(L.escTarget(null).esc, 'own')
  L.closeSurface('comments')
  assert.equal(L.escTarget(null).id, 'tour')
  assert.equal(L.escFree(), false)
  L.closeSurface('tour')
  assert.equal(L.escTarget(null), undefined)
  assert.equal(L.escFree(), true)
})

test('a surface changed while open keeps its place in the stack', () => {
  L.openSurface({ id: 'tour', layer: 'panel', keys: 'bare', esc: () => {} })
  L.openSurface({ id: 'questions', layer: 'panel', esc: () => {} })
  L.updateSurface('tour', { keys: false })
  assert.deepEqual(ids(), ['tour', 'questions'])
  assert.equal(L.boardHasKeys(), true)
  L.openSurface({ id: 'tour', layer: 'panel', keys: 'bare' })
  assert.deepEqual(ids(), ['tour', 'questions'], 'opened again: the same place')
})

test('random sequences: one top, one owner of the keys, Esc closes only the top (fast-check)', () => {
  const RANK = { chrome: 1, panel: 2, full: 3, dialog: 4, menu: 5, notice: 6 }
  const names = ['tour', 'questions', 'chat', 'comments', 'full', 'walk', 'dialog', 'menu', 'toast', 'goto']
  const action = fc.oneof(
    fc.record({
      do: fc.constant('open'),
      id: fc.constantFrom(...names),
      layer: fc.constantFrom('chrome', 'panel', 'full', 'dialog', 'menu', 'notice'),
      keys: fc.constantFrom(false, true, 'bare'),
      esc: fc.constantFrom('fn', 'own', 'none'),
    }),
    fc.record({ do: fc.constant('close'), id: fc.constantFrom(...names) }),
    fc.record({ do: fc.constant('keys'), id: fc.constantFrom(...names), keys: fc.constantFrom(false, true, 'bare') }),
    fc.record({ do: fc.constant('esc') }),
  )
  fc.assert(
    fc.property(fc.array(action, { maxLength: 40 }), actions => {
      L.resetSurfaces()
      // the model: what's open, in the order it opened
      let model = []
      let n = 0
      const closed = []
      for (const a of actions) {
        if (a.do === 'open') {
          const was = model.find(m => m.id === a.id)
          model = model.filter(m => m.id !== a.id)
          model.push({ ...a, order: was?.order ?? ++n })
          L.openSurface({
            id: a.id,
            layer: a.layer,
            keys: a.keys,
            esc: a.esc === 'fn' ? () => closed.push(a.id) : a.esc === 'own' ? 'own' : undefined,
          })
        } else if (a.do === 'close') {
          model = model.filter(m => m.id !== a.id)
          L.closeSurface(a.id)
        } else if (a.do === 'keys') {
          const m = model.find(x => x.id === a.id)
          if (m) m.keys = a.keys
          L.updateSurface(a.id, { keys: a.keys })
        } else {
          // Esc as the window's listener does it: the top one with an Esc; a function closes it (it calls back)
          const t = L.escTarget(null)
          const want = [...model].filter(m => m.esc !== 'none').sort((x, y) => RANK[x.layer] - RANK[y.layer] || x.order - y.order).at(-1)
          assert.equal(t?.id, want?.id, 'Esc goes to the top surface that closes on it')
          if (t && typeof t.esc === 'function') {
            const before = closed.length
            t.esc()
            assert.equal(closed.length, before + 1, 'one press, one thing closed')
            model = model.filter(m => m.id !== t.id)
            L.closeSurface(t.id)
          }
        }
        const sorted = [...model].sort((x, y) => RANK[x.layer] - RANK[y.layer] || x.order - y.order)
        assert.deepEqual(ids(), sorted.map(m => m.id), 'the stack is in layer, then opening, order')
        assert.equal(L.topSurface()?.id, sorted.filter(m => m.layer !== 'notice').at(-1)?.id, 'the top is the newest on the highest layer')
        const owner = sorted.filter(m => m.keys).at(-1)
        assert.equal(L.keysOwner()?.id, owner?.id, 'one surface has the keys, or the board')
        assert.equal(L.boardHasKeys(), !owner)
      }
    }),
    { numRuns: 500 },
  )
})

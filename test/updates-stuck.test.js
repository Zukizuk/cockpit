// An update that never finishes (the installer didn't kill the server) must not block the next try forever.
import { test } from 'node:test'
import assert from 'node:assert/strict'

test('updates: "installing" that outlives the grace goes back to idle with a message, and not before', async () => {
  const u = await import('../server/lib/updates.js')
  const t0 = Date.now()
  u._testState.set('installing', t0)
  assert.equal(u.status({ updates: true }).busy, 'installing', 'still within the grace')
  u._testState.expire(t0 + 4 * 60_000)
  assert.equal(u._testState.get().busy, 'installing')
  u._testState.expire(t0 + 6 * 60_000)
  const s = u.status({ updates: true })
  assert.equal(s.busy, '')
  assert.match(s.error, /didn't finish; try again/)
  u._testState.set('', 0)
})

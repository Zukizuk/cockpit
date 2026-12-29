// On a Mac or Linux the update downloads and installs in one go: a slow download must not look like an update that
// stopped (Try again would then start a second installer over the first).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'

process.env.COCKPIT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-update-clock-'))
const u = await import('../server/lib/updates.js')
const MIN = 60_000
const st = { available: true, latest: { version: '9.9.9' } }
/** Update now, with a stand-in for the install line. */
const begin = (systemdRun = '') => {
  u._testState.reset()
  const child = Object.assign(new EventEmitter(), { unref: () => {} })
  let runs = 0
  const opts = { systemdRun, run: () => (runs++, child) }
  u.applyUnix(st, opts)
  return { child, again: () => u.applyUnix(st, opts), runs: () => runs }
}

test('updates on a Mac or Linux: a slow download is still going, however long; one that ends says so', () => {
  const up = begin()
  u._testState.expire(Date.now() + 14 * MIN)
  assert.equal(u._testState.get().busy, 'installing', 'still downloading after 14 minutes')
  assert.throws(() => up.again(), /already running/)
  assert.equal(up.runs(), 1, 'one installer')
  up.child.emit('exit', 1)
  assert.equal(u._testState.get().busy, '')
  assert.match(u._testState.get().lastError, /Update failed/)

  // done, by its word, but this Cockpit is still the old one: said after the grace, so it can be tried again
  const done = begin()
  done.child.emit('exit', 0)
  u._testState.expire(Date.now() + 4 * MIN)
  assert.equal(u._testState.get().busy, 'installing')
  u._testState.expire(Date.now() + 6 * MIN)
  assert.equal(u._testState.get().busy, '')
  assert.match(u._testState.get().lastError, /didn't finish/)
})

test("updates on Linux under systemd: the unit's end isn't seen, so it has its download's 15 minutes and more", () => {
  const up = begin('/usr/bin/systemd-run')
  up.child.emit('exit', 0) // (systemd-run itself, at once)
  u._testState.expire(Date.now() + 16 * MIN)
  assert.equal(u._testState.get().busy, 'installing')
  u._testState.expire(Date.now() + 26 * MIN)
  assert.equal(u._testState.get().busy, '')
  u._testState.reset()
})

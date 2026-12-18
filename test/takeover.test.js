// A stuck Cockpit on the port is taken over only when it is this same server (server/lib/takeover.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { isSameServer } from '../server/lib/takeover.js'

const script = path.resolve('server/index.js')

test('the same server, by its full path or as "node server/index.js", is ours to take over; another program is not', () => {
  assert.equal(isSameServer(`"C:\\node.exe" "${script}"`, script), true)
  assert.equal(isSameServer('node server/index.js', script), true)
  assert.equal(isSameServer('node other/app.js --port 4790', script), false)
  assert.equal(isSameServer('', script), false)
})

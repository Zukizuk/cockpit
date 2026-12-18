// A picture card's picture saved as a file (server/lib/shown.js savePicture): into the folder named, never over a file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-savepic-'))
process.env.COCKPIT_HOME = home
process.env.COCKPIT_DATA = path.join(home, '.cockpit')
const shown = await import('../server/lib/shown.js')

test('a picture is saved into the folder named, as "name (2)" when one is there; anything else is turned back', () => {
  const src = path.join(home, 'shot.png')
  fs.writeFileSync(src, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  const e = shown.addShown({ path: src })
  assert.equal(e.format, 'image')
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-savepic-out-'))
  const a = shown.savePicture(e.id, { to: out, name: 'My picture' })
  assert.equal(a.path, path.join(out, 'My picture.png'))
  const b = shown.savePicture(e.id, { to: out, name: 'My picture' })
  assert.equal(b.path, path.join(out, 'My picture (2).png'))
  assert.throws(() => shown.savePicture(e.id, { to: path.join(out, 'nope') }), /No folder/)
})

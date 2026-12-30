// Adding a system's downloads to a release (scripts/release-add.mjs), against a stand-in for gh.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SYSTEMS, addToRelease, withNotes } from '../scripts/release-add.mjs'

const WINDOWS = 'To install, download Cockpit-Setup-1.2.3.exe and run it. Or paste this in PowerShell: `irm …`.'

/** A release, as gh answers for it: --clobber takes the old file off before the upload, which `fail` can make fail. */
function release(t, system, { fail = () => false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-release-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const ends = system === 'mac' ? ['mac-arm64.zip', 'mac-x64.zip'] : ['linux-x64.tar.gz', 'linux-arm64.tar.gz']
  for (const e of ends) fs.writeFileSync(path.join(dir, `Cockpit-1.2.3-${e}`), `built ${e}`)
  const r = { dir, body: WINDOWS, assets: new Map(), uploads: [], edits: 0 }
  r.gh = args => {
    if (args[1] === 'view') return JSON.stringify({ body: r.body, assets: [...r.assets].map(([name, digest]) => ({ name, digest, state: 'uploaded' })) })
    if (args[1] === 'edit') return (r.edits++, (r.body = args[args.indexOf('--notes') + 1]), '')
    const name = path.basename(args[3])
    r.uploads.push(name)
    r.assets.delete(name)
    if (fail(name, r.uploads.length)) throw new Error('HTTP 404: Not Found')
    r.assets.set(name, `sha256:${createHash('sha256').update(fs.readFileSync(args[3])).digest('hex')}`)
    return ''
  }
  r.add = () => addToRelease({ tag: 'v1.2.3', system, dir, gh: r.gh, wait: 0, log: () => {} })
  return r
}

test('release: the files go up under their own names and without the version; run again, none is taken off or sent again', async t => {
  const r = release(t, 'linux')
  await r.add()
  const names = ['Cockpit-1.2.3-linux-arm64.tar.gz', 'Cockpit-1.2.3-linux-x64.tar.gz', 'Cockpit-linux-arm64.tar.gz', 'Cockpit-linux-x64.tar.gz']
  assert.deepEqual([...r.assets.keys()].sort(), names)
  assert.equal(r.assets.get(names[0]), r.assets.get(names[2]), 'the same file')
  assert.equal(r.uploads.length, 4)
  await r.add()
  assert.equal(r.uploads.length, 4, 'nothing sent again')
  assert.equal(r.edits, 1, 'the notes written once')
  assert.deepEqual(fs.readdirSync(r.dir).length, 2, 'no copies left behind')
})

test('release: an upload that fails is tried again; a file built anew takes the old one\'s place; one that never goes up is an error', async t => {
  const r = release(t, 'mac', { fail: (_name, n) => n === 1 })
  await r.add()
  assert.equal(r.assets.size, 4)
  assert.equal(r.uploads.length, 5)
  fs.writeFileSync(path.join(r.dir, 'Cockpit-1.2.3-mac-x64.zip'), 'built again')
  await r.add()
  assert.deepEqual(r.uploads.slice(5), ['Cockpit-1.2.3-mac-x64.zip', 'Cockpit-mac-x64.zip'])
  const never = release(t, 'mac', { fail: name => name === 'Cockpit-mac-arm64.zip' })
  await assert.rejects(never.add(), /Cockpit-mac-arm64\.zip isn't on the release after 4 tries/)
  fs.rmSync(path.join(r.dir, 'Cockpit-1.2.3-mac-x64.zip'))
  await assert.rejects(r.add(), /0 files like/, 'a missing build is said')
})

test('release notes: Windows, the Mac, then Linux, each once, whichever is added first', () => {
  const both = [WINDOWS, SYSTEMS.mac.notes, SYSTEMS.linux.notes].join('\n\n')
  assert.equal(withNotes(withNotes(WINDOWS, 'mac'), 'linux'), both)
  assert.equal(withNotes(withNotes(WINDOWS, 'linux'), 'mac'), both, 'Linux first (no Mac was free): the Mac still gets its lines')
  assert.equal(withNotes(both, 'mac'), both)
  assert.equal(withNotes(both, 'linux'), both)
})

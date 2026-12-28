// A settings file that is there but can't be read (a typo made by hand, a mark an editor put at its start): never
// written over with next to nothing (server/lib/config.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-config-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
const { CONFIG_FILE, loadConfig, saveConfig, settleJournalExtra } = await import('../server/lib/config.js')

test('config: a file that cannot be read is left as it is, and saving says so', () => {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true })
  const broken = '{ "theme": "light", "trackers": ["C:/work"], }'
  fs.writeFileSync(CONFIG_FILE, broken)
  assert.equal(settleJournalExtra(), false)
  assert.throws(() => saveConfig({ tips: false }), /can't read its settings file/)
  assert.equal(fs.readFileSync(CONFIG_FILE, 'utf8'), broken)

  fs.writeFileSync(CONFIG_FILE, '\uFEFF{ "theme": "light" }')
  assert.equal(loadConfig().theme, 'light', 'a byte order mark is no reason not to read it')
  saveConfig({ tips: false })
  assert.deepEqual([loadConfig().theme, loadConfig().tips], ['light', false])

  // broken while Cockpit runs: what was last read is used, and still nothing is written over it
  fs.writeFileSync(CONFIG_FILE, broken)
  assert.equal(loadConfig().tips, false)
  assert.throws(() => saveConfig({ tips: true }), /left it as it is/)

  fs.rmSync(CONFIG_FILE)
  assert.equal(loadConfig().theme, 'system', 'none at all: the defaults')
  saveConfig({ theme: 'dark' })
  assert.equal(loadConfig().theme, 'dark')
})

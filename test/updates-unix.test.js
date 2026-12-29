// Update now on a Mac or Linux runs the install line itself, answered up front, into the folder this copy is in.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

test('updates: the Mac and Linux update runs get.sh with no questions, into this copy\'s folder; under systemd in its own unit', async () => {
  const u = await import('../server/lib/updates.js')
  const mac = u.unixUpdateCommand({ platform: 'darwin', dir: "/Users/ann/My Apps/Cockpit.app/Contents/Resources", log: '/tmp/u.log' })
  assert.equal(mac.file, '/bin/bash')
  assert.equal(mac.args[0], '-c')
  assert.match(mac.args[1], /^set -o pipefail; \{ curl -fsSL --proto =https 'https:\/\/raw\.githubusercontent\.com\/Zukizuk\/cockpit\/main\/scripts\/package\/get\.sh' \| \/bin\/bash -s -- --claude no --dir '\/Users\/ann\/My Apps'; \} >> '\/tmp\/u\.log' 2>&1$/)
  const linux = u.unixUpdateCommand({ platform: 'linux', dir: "/home/o'neil/.local/share/cockpit", systemdRun: '/usr/bin/systemd-run' })
  assert.equal(linux.file, '/usr/bin/systemd-run')
  assert.deepEqual(linux.args.slice(0, 5), ['--user', '--collect', '--quiet', '/bin/bash', '-c'])
  assert.match(linux.args[5], /--dir '\/home\/o'\\''neil\/\.local\/share\/cockpit'; \}$/, 'a quote in the folder name is kept safe')
})

// (Windows: Git's bash; the one in System32 is WSL's)
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash'
test('updates: a download that fails at once ends the Mac and Linux update as failed, with curl\'s reason in the log', { skip: !fs.existsSync(bash) }, async () => {
  const u = await import('../server/lib/updates.js')
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-line-')), 'u.log').replace(/\\/g, '/')
  const line = u.unixUpdateCommand({ platform: 'linux', dir: '/tmp/nowhere', log }).args.at(-1)
  // (curl stands in: it fails as it does with no network)
  const ran = spawnSync(bash, ['-c', `curl() { echo 'curl: (6) Could not resolve host' >&2; return 6; }; ${line}`])
  assert.equal(ran.status, 6, 'it says it failed')
  assert.match(fs.readFileSync(log, 'utf8'), /Could not resolve host/, 'and why')
})

// Update now on a Mac or Linux runs the install line itself, answered up front, into the folder this copy is in.
import { test } from 'node:test'
import assert from 'node:assert/strict'

test('updates: the Mac and Linux update runs get.sh with no questions, into this copy\'s folder; under systemd in its own unit', async () => {
  const u = await import('../server/lib/updates.js')
  const mac = u.unixUpdateCommand({ platform: 'darwin', dir: "/Users/ann/My Apps/Cockpit.app/Contents/Resources", log: '/tmp/u.log' })
  assert.equal(mac.file, '/bin/bash')
  assert.equal(mac.args[0], '-c')
  assert.match(mac.args[1], /^curl -fsSL --proto =https 'https:\/\/raw\.githubusercontent\.com\/Zukizuk\/cockpit\/main\/scripts\/package\/get\.sh' \| \/bin\/bash -s -- --claude no --dir '\/Users\/ann\/My Apps' >> '\/tmp\/u\.log' 2>&1$/)
  const linux = u.unixUpdateCommand({ platform: 'linux', dir: "/home/o'neil/.local/share/cockpit", systemdRun: '/usr/bin/systemd-run' })
  assert.equal(linux.file, '/usr/bin/systemd-run')
  assert.deepEqual(linux.args.slice(0, 5), ['--user', '--collect', '--quiet', '/bin/bash', '-c'])
  assert.match(linux.args[5], /--dir '\/home\/o'\\''neil\/\.local\/share\/cockpit'$/, 'a quote in the folder name is kept safe')
})

// The Linux release (scripts/package-linux.mjs, scripts/package/install-linux.sh, uninstall-linux.sh, get.sh): the
// .tar.gz, the one-line install, the server running on its own Node, Send to Cockpit, updating in place and taking it
// away again. Linux only, and only with a built web app (npm run build). Everything happens in a temporary home, on a
// free port, with this Node in place of the one the release downloads and no login start, so nothing is added to this
// computer and nothing is fetched.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const ready = process.platform === 'linux' && fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))
const skip = ready ? false : 'needs Linux and the built web app (npm run build)'
const arch = process.arch === 'arm64' ? 'arm64' : 'x64'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit linux release-'))
after(() => fs.rmSync(T, { recursive: true, force: true }))
const home = path.join(T, 'home')
const out = path.join(T, 'release')
const freePort = () =>
  new Promise(resolve => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
const until = async (check, ms = 15_000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await check()
    if (v || Date.now() > end) return v
    await new Promise(r => setTimeout(r, 150))
  }
}

test('the Linux release: packaged, installed with the one line, running on its own Node, Send to, updated, removed', { skip, timeout: 300_000 }, async () => {
  // packaged for this computer, with this Node (nothing downloaded)
  const made = spawnSync(process.execPath, [path.join(root, 'scripts', 'package-linux.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, COCKPIT_PACKAGE_ARCHS: arch, COCKPIT_PACKAGE_NODE: process.execPath, COCKPIT_PACKAGE_OUT: out },
  })
  assert.equal(made.status, 0, made.stderr || made.stdout)
  const tgz = path.join(out, `Cockpit-${pkg.version}-linux-${arch}.tar.gz`)
  assert.ok(fs.existsSync(tgz), 'the .tar.gz')

  // the one line, from a stand-in release list: the newest release with a Linux download, checked against its checksum
  const digest = crypto.createHash('sha256').update(fs.readFileSync(tgz)).digest('hex')
  const list = path.join(T, 'releases.json')
  fs.writeFileSync(
    list,
    JSON.stringify([
      { tag_name: 'v9.9.9', assets: [{ name: 'Cockpit-9.9.9-mac-arm64.zip', browser_download_url: 'file:///nope', digest: 'sha256:00' }] },
      { tag_name: `v${pkg.version}`, assets: [{ name: path.basename(tgz), browser_download_url: pathToFileURL(tgz).href, digest: `sha256:${digest}` }] },
    ]),
  )
  fs.mkdirSync(home, { recursive: true })
  const port = await freePort()
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: '', XDG_CONFIG_HOME: '', COCKPIT_PORT: String(port), COCKPIT_RELEASES_API: pathToFileURL(list).href }
  const get = () => spawnSync('/bin/bash', [path.join(root, 'scripts', 'package', 'get.sh'), '--no-startup', '--no-open', '--claude', 'no'], { encoding: 'utf8', env, input: '', timeout: 120_000 })
  let r = get()
  assert.equal(r.status, 0, r.stderr || r.stdout)
  assert.match(r.stdout, /v9\.9\.9\) has no Linux download yet, so this installs/, 'says which release it installs')

  const dir = path.join(home, '.local', 'share', 'cockpit')
  const app = path.join(dir, 'app')
  assert.ok(fs.existsSync(path.join(app, 'server', 'index.js')))
  assert.ok(fs.statSync(path.join(dir, 'runtime', 'node')).mode & 0o100, 'its own Node, runnable')
  assert.equal(fs.readlinkSync(path.join(home, '.local', 'bin', 'cockpit')), path.join(app, 'scripts', 'linux', 'open.sh'), 'the cockpit command')
  const entry = fs.readFileSync(path.join(home, '.local', 'share', 'applications', 'cockpit.desktop'), 'utf8')
  assert.match(entry, /^Exec=".*\/scripts\/linux\/open\.sh"$/m, 'the app menu entry')
  assert.ok(fs.existsSync(entry.match(/^Icon=(.*)$/m)[1]), 'its icon is there')
  assert.ok(fs.existsSync(path.join(home, '.local', 'share', 'nautilus', 'scripts', 'Send to Cockpit')), 'Send to Cockpit in Files')

  // the server, from its own Node
  spawnSync('/bin/bash', [path.join(app, 'scripts', 'linux', 'start.sh')], { env, timeout: 30_000 })
  const health = () => fetch(`http://127.0.0.1:${port}/api/health`).then(x => x.json()).catch(() => null)
  const up = await until(health)
  assert.equal(up?.version, pkg.version, 'the server answers')

  // Send to Cockpit: the file comes onto the board (COCKPIT_NO_OPEN: no window opened in a test)
  const sent = path.join(T, 'sent from Files.md')
  fs.writeFileSync(sent, '# Sent\n')
  spawnSync('/bin/bash', [path.join(app, 'scripts', 'linux', 'send-to.sh'), sent], { env: { ...env, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, COCKPIT_DATA: path.join(home, '.cockpit'), COCKPIT_NO_OPEN: '1' }, timeout: 30_000 })
  const shown = await until(async () => {
    const list = await fetch(`http://127.0.0.1:${port}/api/shown`, { headers: { 'X-Cockpit': '1' } }).then(x => x.json()).catch(() => [])
    return list.find(e => e.path === sent)
  })
  assert.ok(shown, 'on the board')

  // installed again over the running copy (an update): the old server is stopped, the new copy is in place
  r = get()
  assert.equal(r.status, 0, r.stderr || r.stdout)
  assert.ok(await until(async () => !(await health()), 10_000), 'the old server stopped for the update')
  assert.ok(fs.existsSync(path.join(app, 'server', 'index.js')))

  // taken away: the app, its command, its menu entry and Send to go; the notes and board stay
  r = spawnSync('/bin/bash', [path.join(dir, 'uninstall.sh'), '--claude', 'no'], { encoding: 'utf8', env, timeout: 60_000 })
  assert.equal(r.status, 0, r.stderr || r.stdout)
  assert.ok(!fs.existsSync(dir), 'the app is gone')
  assert.ok(!fs.existsSync(path.join(home, '.local', 'bin', 'cockpit')))
  assert.ok(!fs.existsSync(path.join(home, '.local', 'share', 'applications', 'cockpit.desktop')))
  assert.ok(!fs.existsSync(path.join(home, '.local', 'share', 'nautilus', 'scripts', 'Send to Cockpit')))
  assert.ok(fs.existsSync(path.join(home, '.cockpit')), 'the data stays')
})

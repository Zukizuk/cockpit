// The Mac release (scripts/package-mac.mjs, scripts/package/install.sh, uninstall.sh, get.sh): the zip, installing
// it, taking it away again and the one-line install. Mac only, and only with the Mac's Swift compiler and a built web
// app (npm run build). Everything happens in a temporary folder, with a stand-in for launchctl and this Node in place
// of the one the release downloads, so nothing is added to this Mac's apps or login items and nothing is fetched.
import { after, before, test } from 'node:test'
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
const swift = process.platform === 'darwin' && spawnSync('/bin/sh', ['-c', 'xcode-select -p && xcrun --find swiftc'], { stdio: 'ignore' }).status === 0
const ready = swift && fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))
const skip = ready ? false : 'needs a Mac with Swift (xcode-select --install) and the built web app (npm run build)'
const arch = process.arch === 'arm64' ? 'arm64' : 'x64'

// a space in the path, as in "Application Support"
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit release-'))
after(() => fs.rmSync(T, { recursive: true, force: true }))
// what Finder, the Dock and login items start with: no Homebrew, nvm or Node on the PATH
const BARE = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', SHELL: '/usr/bin/false' }
// in a session of its own, with no Terminal to ask in (as in CI), even when the tests run from one
const run = (file, args = [], env = {}, input = '') =>
  spawnSync('/usr/bin/perl', ['-MPOSIX', '-e', 'POSIX::setsid(); exec @ARGV', '/bin/bash', file, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 120_000, input })
const plistValue = (plist, key) => spawnSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' })
const freePort = () =>
  new Promise(resolve => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
const health = port => fetch(`http://127.0.0.1:${port}/api/health`).then(r => r.json()).catch(() => null)
const until = async (check, ms = 15_000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await check()
    if (v || Date.now() > end) return v
    await new Promise(r => setTimeout(r, 150))
  }
}
const fakeLaunchctl = name => {
  const calls = path.join(T, `${name} calls`)
  const fake = path.join(T, name)
  fs.writeFileSync(fake, `#!/bin/bash\necho "$*" >> '${calls}'\nexit 0\n`, { mode: 0o755 })
  return { fake, calls: () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : []) }
}
const stopPort = port => {
  const pids = spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
  for (const pid of pids) process.kill(Number(pid))
}

// This Node, in a form that runs from inside the app. Homebrew's is a small program that finds its library
// (libnode) beside it, so a copy of it alone can't start: that copy is pointed at the library where it is.
const nodeToCopy = () => {
  const real = fs.realpathSync(process.execPath)
  const lib = /@rpath\/(libnode\S*\.dylib)/.exec(spawnSync('otool', ['-L', real], { encoding: 'utf8' }).stdout)?.[1]
  if (!lib) return real
  const copy = path.join(T, 'node')
  fs.copyFileSync(real, copy)
  fs.chmodSync(copy, 0o755)
  const at = path.resolve(path.dirname(real), '..', 'lib', lib)
  for (const [cmd, ...args] of [['install_name_tool', '-change', `@rpath/${lib}`, at, copy], ['codesign', '--force', '--sign', '-', copy]]) {
    const r = spawnSync(cmd, args, { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
  }
  return copy
}

const out = path.join(T, 'release')
const zip = path.join(out, `Cockpit-${pkg.version}-mac-${arch}.zip`)
let built
before(() => {
  if (!ready) return
  // this Mac's kind only, with the Node running this test (the release downloads one for each kind)
  built = spawnSync(process.execPath, [path.join(root, 'scripts', 'package-mac.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, COCKPIT_PACKAGE_OUT: out, COCKPIT_PACKAGE_ARCHS: arch, COCKPIT_PACKAGE_NODE: nodeToCopy() },
    timeout: 300_000,
  })
})
/** The zip unzipped into a folder of its own, as Finder or get.sh would. */
const unzip = name => {
  const dir = path.join(T, name)
  fs.mkdirSync(dir, { recursive: true })
  assert.equal(spawnSync('/usr/bin/ditto', ['-x', '-k', zip, dir]).status, 0)
  return path.join(dir, 'Cockpit')
}

test('the Mac release: a zip for this kind of Mac, with Cockpit.app holding the app and its own Node, sealed', { skip }, () => {
  assert.equal(built.status, 0, built.stderr + built.stdout)
  assert.ok(fs.existsSync(zip), `${path.basename(zip)} was built`)
  const dir = unzip('look')
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Cockpit.app', 'Install.command', 'install.sh'])
  for (const f of ['Install.command', 'install.sh']) assert.ok(fs.statSync(path.join(dir, f)).mode & 0o100, `${f} can be run`)

  const res = path.join(dir, 'Cockpit.app', 'Contents', 'Resources')
  for (const p of ['app/server/index.js', 'app/server/mcp.js', 'app/server/claude/outputs-hook.js', 'app/server/claude/board-hook.js', 'app/web/dist/index.html', 'app/scripts/mac/start.sh', 'app/scripts/mac/install-startup.sh', 'app/scripts/claude-setup.mjs', 'app/scripts/wait-ping.mjs', 'app/scripts/phone-setup.mjs', 'app/package.json', 'app/THIRD-PARTY-LICENSES.txt', 'runtime/node', 'uninstall.sh'])
    assert.ok(fs.existsSync(path.join(res, p)), `${p} is in the app`)
  assert.ok(!fs.existsSync(path.join(res, 'app', 'node_modules')), 'the server is bundled: no node_modules')
  assert.equal(spawnSync(path.join(res, 'runtime', 'node'), ['--version'], { encoding: 'utf8' }).stdout.trim(), process.version, 'its own Node')

  // the app starts the start.sh inside it (a path from the app, so it works wherever the app is), with its own Node
  const plist = path.join(dir, 'Cockpit.app', 'Contents', 'Info.plist')
  assert.equal(plistValue(plist, 'CockpitStart').stdout.trim(), 'Contents/Resources/app/scripts/mac/start.sh')
  assert.notEqual(plistValue(plist, 'CockpitNode').status, 0, 'no Node from the Mac that built it')
  assert.equal(plistValue(plist, 'CFBundleShortVersionString').stdout.trim(), pkg.version)
  // sealed as it is: what's inside can't be changed without macOS noticing
  const verify = spawnSync('codesign', ['--verify', '--strict', path.join(dir, 'Cockpit.app')], { encoding: 'utf8' })
  assert.equal(verify.status, 0, verify.stderr)
})

test('install.sh: Cockpit.app where asked, its own server at login; again updates it; uninstall.sh takes it away and keeps the notes', { skip }, async () => {
  const dir = unzip('install')
  // downloaded in a browser: the files carry the "came from the internet" mark
  spawnSync('xattr', ['-w', '-r', 'com.apple.quarantine', '0081;00000000;Safari;', path.join(dir, 'Cockpit.app')])
  const home = path.join(T, 'home')
  const apps = path.join(home, 'Applications')
  const launchctl = fakeLaunchctl('launchctl')
  const env = { HOME: home, COCKPIT_LAUNCHCTL: launchctl.fake, COCKPIT_NODE: '' }

  let r = run(path.join(dir, 'install.sh'), ['--dir', apps, '--no-open', '--claude', 'no'], env)
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const app = path.join(apps, 'Cockpit.app')
  assert.ok(fs.existsSync(path.join(app, 'Contents', 'Resources', 'app', 'server', 'index.js')), 'installed')
  assert.doesNotMatch(spawnSync('xattr', ['-l', path.join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' }).stdout, /quarantine/, 'no second "came from the internet" question')
  assert.equal(spawnSync('codesign', ['--verify', '--strict', app]).status, 0, 'still sealed')

  // the login start runs the installed app's start.sh, and nothing makes it use another Node
  const agent = path.join(home, 'Library', 'LaunchAgents', 'com.zukizuk.cockpit.server.plist')
  const start = path.join(app, 'Contents', 'Resources', 'app', 'scripts', 'mac', 'start.sh')
  assert.equal(plistValue(agent, 'ProgramArguments:1').stdout.trim(), start)
  assert.notEqual(plistValue(agent, 'EnvironmentVariables:COCKPIT_NODE').status, 0)
  assert.ok(launchctl.calls().some(c => c.startsWith('bootstrap ')), 'the login start was added')

  // its server, as the login start runs it: its own Node, though the PATH is bare
  const port = await freePort()
  const data = path.join(home, '.cockpit')
  try {
    const started = run(start, [], { ...BARE, HOME: home, COCKPIT_PORT: String(port), COCKPIT_HOME: home, COCKPIT_DATA: data })
    assert.equal(started.status, 0, started.stderr)
    const up = await until(() => health(port))
    assert.equal(up?.app, 'cockpit', 'the server answers')
    assert.equal(up.version, pkg.version)
    // Settings knows it's an installed Mac copy: updated by installing again, not with git
    const st = await fetch(`http://127.0.0.1:${port}/api/update`).then(r => r.json())
    assert.equal(st.macApp, true, 'Settings says how to update it')
    assert.equal(st.installed, false, "no Install button: Settings can't update a Mac copy itself yet")
    const cmd = spawnSync('ps', ['-p', String(up.pid), '-o', 'command='], { encoding: 'utf8' }).stdout
    assert.ok(cmd.startsWith(path.join(app, 'Contents', 'Resources', 'runtime', 'node')), `on its own Node: ${cmd}`)

    // opened (hidden, as a login item can be): the app finds the start.sh inside it, and the board loads in its window
    stopPort(port)
    assert.ok(await until(async () => !(await health(port))), 'stopped')
    // (an id of its own for the test, so this Mac's real Cockpit keeps its window place and storage)
    spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleIdentifier com.zukizuk.cockpit.release-test', path.join(app, 'Contents', 'Info.plist')])
    assert.equal(spawnSync('codesign', ['--force', '--sign', '-', app]).status, 0)
    const env2 = { COCKPIT_PORT: String(port), COCKPIT_HOME: home, COCKPIT_DATA: data }
    const opened = spawnSync('open', ['-n', '-j', ...Object.entries(env2).flatMap(([k, v]) => ['--env', `${k}=${v}`]), app])
    assert.equal(opened.status, 0, String(opened.stderr))
    assert.equal((await until(() => health(port), 30_000))?.app, 'cockpit', 'the app started its server')
    assert.ok(await until(async () => (await health(port))?.windows >= 1, 30_000), 'the board is open in the app')

    // installing again (a newer version, say) stops that server and the app first, and replaces the app in place
    r = run(path.join(dir, 'install.sh'), ['--dir', apps, '--no-open', '--claude', 'no'], env)
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.deepEqual(fs.readdirSync(apps), ['Cockpit.app'], 'one app, updated')
    assert.ok(await until(async () => !(await health(port))), 'the old server was stopped')
    assert.equal(spawnSync('pgrep', ['-f', path.join(app, 'Contents', 'MacOS', 'Cockpit')]).status, 1, 'and the old app')
  } finally {
    spawnSync('pkill', ['-f', path.join(app, 'Contents', 'MacOS', 'Cockpit')])
    stopPort(port)
  }

  // a copy of uninstall.sh outside a Cockpit app deletes nothing
  const stray = path.join(T, 'Other.app', 'Contents', 'Resources')
  fs.mkdirSync(stray, { recursive: true })
  fs.copyFileSync(path.join(app, 'Contents', 'Resources', 'uninstall.sh'), path.join(stray, 'uninstall.sh'))
  r = run(path.join(stray, 'uninstall.sh'), ['--claude', 'no'], env)
  assert.notEqual(r.status, 0)
  assert.ok(fs.existsSync(path.join(T, 'Other.app')), 'not a Cockpit app: left alone')

  // uninstall: the login start and the app go; the notes and board (~/.cockpit) stay
  fs.mkdirSync(data, { recursive: true })
  fs.writeFileSync(path.join(data, 'board.json'), '{}')
  r = run(path.join(app, 'Contents', 'Resources', 'uninstall.sh'), ['--claude', 'no'], env)
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.ok(!fs.existsSync(app), 'the app is gone')
  assert.ok(!fs.existsSync(agent), 'the login start is gone')
  assert.ok(fs.existsSync(path.join(data, 'board.json')), 'the board is kept')

  // moved after installing (dragged to another folder): its login start still points at the old place, and goes too
  r = run(path.join(dir, 'install.sh'), ['--dir', apps, '--no-open', '--claude', 'no'], env)
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const moved = path.join(home, 'Elsewhere', 'Cockpit.app')
  fs.mkdirSync(path.dirname(moved))
  fs.renameSync(app, moved)
  r = run(path.join(moved, 'Contents', 'Resources', 'uninstall.sh'), ['--claude', 'no'], env)
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.ok(!fs.existsSync(agent), "the moved app's login start is gone")
  assert.ok(!fs.existsSync(moved))
})

test("get.sh: takes this Mac's zip from the latest release, refuses one that doesn't match its checksum, installs one that does", { skip }, () => {
  const home = path.join(T, 'get home')
  const apps = path.join(home, 'Applications')
  const launchctl = fakeLaunchctl('get launchctl')
  const sha = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex')
  const release = (assets, name) => {
    const file = path.join(T, `${name}.json`)
    fs.writeFileSync(file, JSON.stringify({ tag_name: `v${pkg.version}`, assets }))
    return pathToFileURL(file).href
  }
  const asset = (name, digest) => ({ name, browser_download_url: pathToFileURL(zip).href, size: fs.statSync(zip).size, digest })
  const get = api => run(path.join(root, 'scripts', 'package', 'get.sh'), ['--dir', apps, '--no-open', '--claude', 'no'], { HOME: home, COCKPIT_LAUNCHCTL: launchctl.fake, COCKPIT_NODE: '', COCKPIT_RELEASES_API: api }, '')

  // only the other kind of Mac's zip, or none
  const other = arch === 'arm64' ? 'x64' : 'arm64'
  let r = get(release([asset(`Cockpit-${pkg.version}-mac-${other}.zip`, `sha256:${sha}`), asset(`Cockpit-${pkg.version}-win-x64.zip`, `sha256:${sha}`)], 'other'))
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /no Mac download for this Mac/i)

  // a download that isn't the release's: nothing is installed
  r = get(release([asset(`Cockpit-${pkg.version}-mac-${arch}.zip`, `sha256:${'0'.repeat(64)}`)], 'bad'))
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /doesn't match/)
  assert.ok(!fs.existsSync(apps), 'nothing installed')

  // no checksum published: not installed either
  r = get(release([asset(`Cockpit-${pkg.version}-mac-${arch}.zip`, undefined)], 'none'))
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /checksum/)

  // the newest release is just out and has no Mac zip yet: the one before it, which has, is installed. With Claude Code
  // here but no one to answer its questions (no Terminal), Claude Code is left as it was
  const bin = path.join(T, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  const claudeCalls = path.join(T, 'claude calls')
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/bash\necho "$*" >> '${claudeCalls}'\n`, { mode: 0o755 })
  const list = path.join(T, 'list.json')
  fs.writeFileSync(list, JSON.stringify([
    { tag_name: 'v99.0.0', assets: [asset('Cockpit-99.0.0-win-x64.zip', `sha256:${sha}`)] },
    { tag_name: 'v98.0.0-beta', prerelease: true, assets: [asset(`Cockpit-98.0.0-mac-${arch}.zip`, `sha256:${'1'.repeat(64)}`)] },
    { tag_name: `v${pkg.version}`, assets: [asset(`Cockpit-${pkg.version}-mac-${arch}.zip`, `sha256:${sha}`)] },
  ]))
  r = run(path.join(root, 'scripts', 'package', 'get.sh'), ['--dir', apps, '--no-open'], { HOME: home, COCKPIT_LAUNCHCTL: launchctl.fake, COCKPIT_NODE: '', COCKPIT_RELEASES_API: pathToFileURL(list).href, PATH: `${bin}:${process.env.PATH}` }, '')
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.match(r.stdout, new RegExp(`Downloading Cockpit v${pkg.version.replace(/\./g, '\\.')}`), 'the release that has a Mac zip')
  assert.match(r.stdout, /newest release \(v99\.0\.0\) has no Mac download yet/, 'and it says so')
  assert.ok(fs.existsSync(path.join(apps, 'Cockpit.app', 'Contents', 'Resources', 'app', 'server', 'index.js')), 'installed')
  assert.ok(launchctl.calls().some(c => c.startsWith('bootstrap ')), 'with the login start')
  assert.ok(!fs.existsSync(claudeCalls), `Claude Code untouched: ${fs.existsSync(claudeCalls) ? fs.readFileSync(claudeCalls, 'utf8') : ''}`)
})

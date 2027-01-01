// Builds the Mac release: release/Cockpit-<version>-mac-arm64.zip (Apple silicon) and -mac-x64.zip (Intel). Each holds
// everything Cockpit needs to run, its own Node included, so the person installing it needs nothing else.
//
//   Cockpit/
//     Install.command, install.sh     double-click Install.command to install (or update) for this user
//     Cockpit.app/                    the Mac app (Cockpit.swift, built for both kinds of Mac), and in it, under
//       Contents/Resources/
//         app/                        the server (bundled: a few files, no node_modules), the built web app, the scripts
//         runtime/node                Node for that kind of Mac: the version this was built with, from nodejs.org
//         uninstall.sh                takes Cockpit away again (the notes and board stay)
//
// Run it with `npm run package:mac` (which builds the web app first), on a Mac with Xcode's Command Line Tools.
// COCKPIT_PACKAGE_ARCHS=arm64 (or x64) builds one; COCKPIT_PACKAGE_NODE=<node> uses that Node instead of downloading
// one (for one kind of Mac: the one it's for); COCKPIT_PACKAGE_OUT=<folder> puts the zips there instead of release/.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleServer } from './bundle-server.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const out = path.resolve(process.env.COCKPIT_PACKAGE_OUT || path.join(root, 'release'))
const stage = path.join(out, 'stage-mac')
const archs = (process.env.COCKPIT_PACKAGE_ARCHS || 'arm64 x64').split(/[\s,]+/).filter(Boolean)
const givenNode = process.env.COCKPIT_PACKAGE_NODE

if (process.platform !== 'darwin') throw new Error('The Mac release is built on a Mac (it builds Cockpit.app with Swift)')
if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) throw new Error('Build the web app first: npm run build')
for (const a of archs) if (!['arm64', 'x64'].includes(a)) throw new Error(`Unknown kind of Mac: ${a} (arm64 or x64)`)
if (givenNode && archs.length !== 1) throw new Error('COCKPIT_PACKAGE_NODE is for one kind of Mac. Set COCKPIT_PACKAGE_ARCHS too')

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts })

fs.rmSync(stage, { recursive: true, force: true })
fs.mkdirSync(stage, { recursive: true })

// the app's files, once: the server bundled (see bundle-server.mjs), its data, the built web app, the scripts it runs
const app = path.join(stage, 'app')
const copy = (from, to = from) => fs.cpSync(path.join(root, from), path.join(app, to), { recursive: true })
await bundleServer(app)
for (const p of ['server/data', 'web/dist', 'CHANGELOG.md', 'LICENSE', 'README.md', 'package.json']) copy(p)
for (const p of ['mac/start.sh', 'mac/install-startup.sh', 'claude-setup.mjs', 'wait-ping.mjs', 'phone-setup.mjs']) copy(`scripts/${p}`)

// the bundle carries code from these packages: their licences go along in one file, as on Windows
// (npm prints the project first; each package is read from where it is under the project, as npm may print a path
// with a part it takes for a secret hidden)
const [npmRoot, ...listed] = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], { cwd: root, encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(Boolean)
const deps = listed.map(d => path.join(root, path.relative(npmRoot, d)))
const notices = [...new Set(deps)].map(dir => {
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  const file = fs.readdirSync(dir).find(f => /^(licen[sc]e|copying)(\.|$)/i.test(f))
  const text = file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : 'No licence file in the package.'
  return `${p.name} ${p.version} (${p.license || 'see below'})\n\n${text}\n`
})
fs.writeFileSync(path.join(app, 'THIRD-PARTY-LICENSES.txt'), `Cockpit's server includes code from these packages.\n\n${notices.join(`\n${'-'.repeat(72)}\n\n`)}`)

// Cockpit.app, once: the native app for both kinds of Mac (make-app.sh), told to start the start.sh inside it
const template = path.join(stage, 'Cockpit.app')
run('/bin/bash', [path.join(root, 'scripts/mac/make-app.sh'), template, path.join(root, 'scripts/mac/open.sh')], { env: { ...process.env, COCKPIT_APP: 'native' } })
const plist = path.join(template, 'Contents', 'Info.plist')
const buddy = cmd => run('/usr/libexec/PlistBuddy', ['-c', cmd, plist], { stdio: 'ignore' })
buddy('Set :CockpitStart Contents/Resources/app/scripts/mac/start.sh')
// (its own Node is found beside the app: start.sh looks there first)
buddy('Delete :CockpitNode')

/** Node for one kind of Mac: the version building this, from nodejs.org, checked against the checksums published with it. */
async function nodeFor(arch, dir) {
  const version = process.version
  const name = `node-${version}-darwin-${arch}`
  const base = `https://nodejs.org/dist/${version}`
  const fetchOk = async url => {
    const r = await fetch(url, { signal: AbortSignal.timeout(300_000) })
    if (!r.ok) throw new Error(`${url}: ${r.status}`)
    return r
  }
  const sums = await (await fetchOk(`${base}/SHASUMS256.txt`)).text()
  const want = sums.split('\n').find(l => l.endsWith(`  ${name}.tar.gz`))?.split(/\s+/)[0]
  if (!want) throw new Error(`No checksum for ${name}.tar.gz in ${base}/SHASUMS256.txt`)
  const tarball = Buffer.from(await (await fetchOk(`${base}/${name}.tar.gz`)).arrayBuffer())
  if (crypto.createHash('sha256').update(tarball).digest('hex') !== want) throw new Error(`${name}.tar.gz doesn't match its checksum`)
  const tgz = path.join(stage, `${name}.tar.gz`)
  fs.writeFileSync(tgz, tarball)
  run('tar', ['-xzf', tgz, '-C', stage, `${name}/bin/node`, `${name}/LICENSE`])
  fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(path.join(stage, name, 'bin', 'node'), path.join(dir, 'node'))
  fs.copyFileSync(path.join(stage, name, 'LICENSE'), path.join(dir, 'LICENSE'))
}

const built = []
for (const arch of archs) {
  const dir = path.join(stage, arch, 'Cockpit')
  const bundle = path.join(dir, 'Cockpit.app')
  const res = path.join(bundle, 'Contents', 'Resources')
  fs.mkdirSync(dir, { recursive: true })
  run('/usr/bin/ditto', [template, bundle])
  run('/usr/bin/ditto', [app, path.join(res, 'app')])
  const runtime = path.join(res, 'runtime')
  if (givenNode) {
    fs.mkdirSync(runtime, { recursive: true })
    fs.copyFileSync(givenNode, path.join(runtime, 'node'))
  } else {
    await nodeFor(arch, runtime)
  }
  fs.chmodSync(path.join(runtime, 'node'), 0o755)
  fs.copyFileSync(path.join(root, 'scripts/package/uninstall.sh'), path.join(res, 'uninstall.sh'))
  fs.chmodSync(path.join(res, 'uninstall.sh'), 0o755)
  // sealed again with what's now inside it (ad hoc: not by a developer, so it isn't notarised)
  run('codesign', ['--force', '--sign', '-', bundle])
  for (const f of ['Install.command', 'install.sh']) {
    fs.copyFileSync(path.join(root, 'scripts/package', f), path.join(dir, f))
    fs.chmodSync(path.join(dir, f), 0o755)
  }
  const zip = path.join(out, `Cockpit-${pkg.version}-mac-${arch}.zip`)
  fs.rmSync(zip, { force: true })
  // ditto, as Finder zips: the app's permissions and seal come through
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', dir, zip])
  built.push(zip)
}

fs.rmSync(stage, { recursive: true, force: true })
for (const zip of built) console.log(`Built ${path.relative(process.cwd(), zip)} (${(fs.statSync(zip).size / 1048576).toFixed(1)} MB, Node ${process.version})`)

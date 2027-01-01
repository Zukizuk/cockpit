// Builds the Linux release: release/Cockpit-<version>-linux-x64.tar.gz and -linux-arm64.tar.gz. Each holds everything
// Cockpit needs to run, its own Node included, so the person installing it needs nothing else.
//
//   Cockpit/
//     install.sh       installs (or updates) Cockpit for this user, in ~/.local/share/cockpit (install-linux.sh)
//     uninstall.sh     copied into the install folder: takes Cockpit away again (the notes and board stay)
//     app/             the server (bundled: a few files, no node_modules), the built web app, the scripts
//     runtime/node     Node for that kind of computer: the version this was built with, from nodejs.org
//
// Run it with `npm run package:linux` (which builds the web app first), on Linux or a Mac (tar keeps the files'
// permissions). COCKPIT_PACKAGE_ARCHS=x64 (or arm64) builds one; COCKPIT_PACKAGE_NODE=<node> uses that Node instead of
// downloading one (for one kind: the one it's for); COCKPIT_PACKAGE_OUT=<folder> puts them there.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleServer } from './bundle-server.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const out = path.resolve(process.env.COCKPIT_PACKAGE_OUT || path.join(root, 'release'))
const stage = path.join(out, 'stage-linux')
const archs = (process.env.COCKPIT_PACKAGE_ARCHS || 'x64 arm64').split(/[\s,]+/).filter(Boolean)
const givenNode = process.env.COCKPIT_PACKAGE_NODE

if (process.platform === 'win32') throw new Error('The Linux release is built on Linux or a Mac (tar keeps the files\' permissions)')
if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) throw new Error('Build the web app first: npm run build')
for (const a of archs) if (!['x64', 'arm64'].includes(a)) throw new Error(`Unknown kind of computer: ${a} (x64 or arm64)`)
if (givenNode && archs.length !== 1) throw new Error('COCKPIT_PACKAGE_NODE is for one kind of computer. Set COCKPIT_PACKAGE_ARCHS too')

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts })

fs.rmSync(stage, { recursive: true, force: true })
fs.mkdirSync(stage, { recursive: true })

// the app's files, once: the server bundled (see bundle-server.mjs), its data, the built web app, the scripts it runs
const app = path.join(stage, 'app')
const copy = (from, to = from) => fs.cpSync(path.join(root, from), path.join(app, to), { recursive: true })
await bundleServer(app)
for (const p of ['server/data', 'web/dist', 'CHANGELOG.md', 'LICENSE', 'README.md', 'package.json']) copy(p)
for (const p of ['linux/start.sh', 'linux/open.sh', 'linux/send-to.sh', 'claude-setup.mjs', 'wait-ping.mjs', 'phone-setup.mjs']) copy(`scripts/${p}`)
for (const f of fs.readdirSync(path.join(app, 'scripts', 'linux'))) fs.chmodSync(path.join(app, 'scripts', 'linux', f), 0o755)

// the bundle carries code from these packages: their licences go along in one file, as on Windows and the Mac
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

/** Node for one kind of computer: the version building this, from nodejs.org, checked against its published checksums. */
async function nodeFor(arch, dir) {
  const version = process.version
  const name = `node-${version}-linux-${arch}`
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
  fs.chmodSync(path.join(dir, 'node'), 0o755)
}

const built = []
for (const arch of archs) {
  const top = path.join(stage, arch)
  const dir = path.join(top, 'Cockpit')
  fs.mkdirSync(dir, { recursive: true })
  fs.cpSync(app, path.join(dir, 'app'), { recursive: true })
  if (givenNode) {
    fs.mkdirSync(path.join(dir, 'runtime'), { recursive: true })
    fs.copyFileSync(givenNode, path.join(dir, 'runtime', 'node'))
    fs.chmodSync(path.join(dir, 'runtime', 'node'), 0o755)
  } else await nodeFor(arch, path.join(dir, 'runtime'))
  fs.copyFileSync(path.join(root, 'scripts/package/install-linux.sh'), path.join(dir, 'install.sh'))
  fs.copyFileSync(path.join(root, 'scripts/package/uninstall-linux.sh'), path.join(dir, 'uninstall.sh'))
  for (const f of ['install.sh', 'uninstall.sh']) fs.chmodSync(path.join(dir, f), 0o755)
  const tgz = path.join(out, `Cockpit-${pkg.version}-linux-${arch}.tar.gz`)
  fs.rmSync(tgz, { force: true })
  run('tar', ['-czf', tgz, '-C', top, 'Cockpit'])
  built.push(tgz)
}

fs.rmSync(stage, { recursive: true, force: true })
for (const t of built) console.log(`Built ${path.relative(process.cwd(), t)} (${(fs.statSync(t).size / 1048576).toFixed(1)} MB, Node ${process.version})`)

// Setting up the user's server from a terminal window Cockpit opens (scripts/phone-setup.mjs): what goes over ssh, and what
// it says of how that went. ssh is stood in for by a script that runs here what it's given.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-phone-setup-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, '.cockpit')
test.after(() => fs.rmSync(T, { recursive: true, force: true }))
const script = fileURLToPath(new URL('../scripts/phone-setup.mjs', import.meta.url))

/** The script run against a Cockpit that says `phone`, and answers its look with `after`. */
async function run(phone, after = {}) {
  const asked = []
  const cockpit = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`)
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(req.url.endsWith('/check') ? after : phone))
  })
  await new Promise(r => cockpit.listen(0, '127.0.0.1', r))
  const child = spawn(process.execPath, [script], { env: { ...process.env, PATH: `${T}:${process.env.PATH}`, COCKPIT_PORT: String(cockpit.address().port), OUT: path.join(T, 'out') } })
  let said = ''
  child.stdout.on('data', d => (said += d))
  child.stderr.on('data', d => (said += d))
  const code = await new Promise(r => child.on('close', r))
  cockpit.close()
  return { said, code, asked }
}

test('phone setup: what Cockpit gives is run on the server whole, whatever is in it, and Cockpit looks at the end', { skip: process.platform === 'win32' && "Windows has its own ssh, which can't be stood in for" }, async () => {
  fs.writeFileSync(path.join(T, 'ssh'), `#!/bin/sh\necho "$1 $2" > "$OUT.to"\nexec /bin/sh -c "$3"\n`, { mode: 0o755 })
  const setup = `cat > "$OUT" <<'END'\nit's "$HOME" & \\ é\nEND`
  const phone = { host: 'me@203.0.113.7', setup, serve: '', refused: true, address: '' }
  const fine = await run(phone, { address: 'https://server.example.ts.net:4790/', error: '' })
  assert.equal(fs.readFileSync(path.join(T, 'out'), 'utf8'), `it's "$HOME" & \\ é\n`)
  assert.equal(fs.readFileSync(path.join(T, 'out.to'), 'utf8'), '-t me@203.0.113.7\n')
  assert.deepEqual([fine.code, fine.asked], [0, ['GET /api/phone', 'POST /api/phone/check']])
  assert.match(fine.said, /asks for your password here[\s\S]*Done\. Go back to Cockpit/)
  // only the folder left to show: that, and not all of it again
  const left = await run({ ...phone, refused: false, serve: 'echo shown > "$OUT"' }, { address: 'https://x/', error: '' })
  assert.deepEqual([left.code, fs.readFileSync(path.join(T, 'out'), 'utf8')], [0, 'shown\n'])
  // it stops there: Cockpit isn't asked to look, and it isn't called done
  const no = await run({ ...phone, setup: 'echo "Tailscale is not on this server." >&2; exit 1' })
  assert.deepEqual([no.code, no.asked], [1, ['GET /api/phone']])
  assert.match(no.said, /Tailscale is not on this server\.[\s\S]*didn't go through/)
  const shut = await run(phone, { address: '', error: 'Permission denied (publickey).' })
  assert.equal(shut.code, 1)
  assert.match(shut.said, /can't use it yet: Permission denied/)
  // nothing to do: nothing is run
  fs.rmSync(path.join(T, 'out'))
  const done = await run({ ...phone, refused: false, address: 'https://x/' })
  assert.deepEqual([done.code, fs.existsSync(path.join(T, 'out'))], [0, false])
})

test('phone setup: the terminal window runs the script for this copy of Cockpit', { skip: process.platform === 'win32' && 'run as the Mac and Linux windows would' }, async () => {
  const runs = await import('../server/lib/runs.js')
  const own = path.join(T, "it's own.mjs")
  fs.writeFileSync(own, 'console.log(`port ${process.env.COCKPIT_PORT}, ${process.env.COCKPIT_DATA}`)')
  let launched
  runs.openOwnScript(own, { env: { COCKPIT_PORT: '4799', COCKPIT_DATA: "/made up/it's" }, launch: (_exe, args) => (launched = args.at(-1)), has: () => true })
  const ran = spawnSync('/bin/sh', [launched], { encoding: 'utf8', input: '', env: { ...process.env, HOME: T, ZDOTDIR: T } })
  assert.match(ran.stdout + ran.stderr, /port 4799, \/made up\/it's/)
})

test('a terminal on Windows: Windows Terminal is found by the link Windows makes for it, and the command arrives as written', { skip: process.platform !== 'win32' && 'only on Windows' }, async () => {
  const runs = await import('../server/lib/runs.js')
  const was = process.env.LOCALAPPDATA
  const apps = path.join(T, 'local', 'Microsoft', 'WindowsApps')
  fs.mkdirSync(apps, { recursive: true })
  const own = path.join(T, "it's own.mjs")
  fs.writeFileSync(own, 'console.log(process.env.COCKPIT_DATA)')
  const open = () => {
    let got
    runs.openOwnScript(own, { env: { COCKPIT_DATA: 'a;b "c d" & %PATH%' }, launch: (exe, args) => (got = [exe, args]) })
    return got
  }
  try {
    process.env.LOCALAPPDATA = path.join(T, 'local')
    assert.equal(open()[0], 'cmd.exe', 'not there: a console window by way of start')
    // (as Windows' own: a link that leads nowhere Node can look)
    fs.symlinkSync(path.join(T, 'nowhere'), path.join(apps, 'wt.exe'), 'junction')
    assert.equal(fs.existsSync(path.join(apps, 'wt.exe')), false)
    const [exe, args] = open()
    assert.equal(exe, path.join(apps, 'wt.exe'))
    const at = args.indexOf('-NoExit')
    const ran = spawnSync(args[at - 2], ['-NoProfile', ...args.slice(at + 1)], { encoding: 'utf8', input: '', windowsHide: true })
    assert.equal(ran.stdout.trim(), 'a;b "c d" & %PATH%')
  } finally {
    process.env.LOCALAPPDATA = was
  }
})

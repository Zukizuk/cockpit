// The Windows update, step by step, after 0.2.75 failed to install twice (13 Dec): on battery Windows held the
// installer's task back, the 5-minute grace ran out during the wait, Try again removed the files the held-back task
// then started on, its script error dialog kept the task "running", and every later try was refused while schtasks
// still said SUCCESS. Each test pins one of those, or a gap found beside them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const u = await import('../server/lib/updates.js')
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-upd-'))

test('updates: the installer task starts on battery, replaces a hung run, has a time limit, and keeps paths safe', () => {
  const xml = u.updateTaskXml('wscript.exe', '//B //NoLogo "C:\\Users\\A & B\\<x>\\run-update.vbs"')
  assert.match(xml, /<DisallowStartIfOnBatteries>false<\/DisallowStartIfOnBatteries>/, 'starts on battery (schtasks /Create says no)')
  assert.match(xml, /<StopIfGoingOnBatteries>false<\/StopIfGoingOnBatteries>/)
  assert.match(xml, /<MultipleInstancesPolicy>StopExisting<\/MultipleInstancesPolicy>/, 'a new run replaces one still hanging')
  assert.match(xml, /<ExecutionTimeLimit>PT30M<\/ExecutionTimeLimit>/)
  assert.match(xml, /<LogonType>InteractiveToken<\/LogonType>/, 'runs as the signed-in user, no password')
  assert.match(xml, /<Arguments>\/\/B \/\/NoLogo &quot;C:\\Users\\A &amp; B\\&lt;x&gt;\\run-update\.vbs&quot;<\/Arguments>/, 'escaped as XML')
  assert.match(xml, /\/\/B/, 'wscript in batch mode: a script problem ends it instead of opening a dialog no one sees')
})

test("updates: Task Scheduler's answer is read for why the installer didn't start", () => {
  // the line schtasks gave on 13 Dec: still "Running" (the dialog), the next run refused (0x800710E0)
  const csv = '"AMALITECH-PC-GH","\\Cockpit update","N/A","Running","Interactive only","12/13/2026 9:53:28 AM","-2147020576","N/A","wscript.exe ""C:\\x\\run-update.vbs""","N/A"\r\n'
  assert.deepEqual(u.parseTaskQuery(csv), { status: 'Running', result: '0x800710E0' })
  assert.deepEqual(u.parseTaskQuery('"h","\\t","N/A","Ready","Interactive only","x","1"'), { status: 'Ready', result: '0x00000001' })
  assert.equal(u.parseTaskQuery('ERROR: The system cannot find the file specified.'), null)
})

test("updates: an installer that doesn't start within the wait fails with Task Scheduler's reason; one that does goes on", async () => {
  const dir = tmp()
  const query = async () => ({ status: 'Queued', result: '0x00041325' })
  await assert.rejects(u.waitForInstaller(dir, { within: 60, every: 10, query }), e => {
    assert.match(e.message, /Windows didn't start the installer within 0 s \(Task Scheduler: Queued, last result 0x00041325\)/)
    assert.match(e.message, /Setup\.exe/, 'says what to do instead')
    return true
  })
  setTimeout(() => fs.writeFileSync(path.join(dir, 'install.log'), 'Transcript started'), 30)
  await u.waitForInstaller(dir, { within: 2000, every: 10, query })
  fs.rmSync(dir, { recursive: true, force: true })
})

test('updates: the grace starts when the installer does, not before the unzip (Windows holding the task back)', () => {
  const t0 = Date.now()
  for (const step of ['unzip', 'start']) {
    u._testState.set('installing', t0, step)
    u._testState.expire(t0 + 60 * 60_000)
    assert.equal(u._testState.get().busy, 'installing', `still ${step}: no "try again" that would remove its files`)
  }
  u._testState.set('installing', t0, 'install')
  u._testState.expire(t0 + 6 * 60_000)
  assert.equal(u._testState.get().busy, '')
  assert.match(u._testState.get().lastError, /didn't finish/)
  u._testState.reset()
})

test('updates: why an install stopped comes from its failed.json, else the last error in its install.log', () => {
  const dir = tmp()
  assert.equal(u.installerProblem(dir), '')
  fs.writeFileSync(path.join(dir, 'install.log'), 'Installing Cockpit\r\nCopying the app folder failed: ERROR 32 (in use)\r\n**********************\r\n')
  assert.match(u.installerProblem(dir), /^Copying the app folder failed: ERROR 32 \(in use\) \(more in .*install\.log\)$/)
  fs.writeFileSync(path.join(dir, 'failed.json'), '\uFEFF{"error":"The disk is full","at":"x"}')
  assert.equal(u.installerProblem(dir), 'The disk is full')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('updates: an install that stopped after taking Cockpit down is said once when Cockpit is back, then set aside', () => {
  const data = tmp()
  fs.writeFileSync(path.join(data, 'update.json'), JSON.stringify({ checkedAt: 1, latest: { version: '0.3.0' } }))
  const dir = path.join(data, 'updates', '0.3.0')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'failed.json'), JSON.stringify({ error: 'Copying the runtime folder failed: ERROR 32 node.exe' }))
  assert.equal(u.loadFailure({ dataDir: data, version: '0.4.0' }), '', 'not once a newer version runs')
  assert.equal(u.loadFailure({ dataDir: data, version: '0.2.75' }), 'The update to 0.3.0 stopped: Copying the runtime folder failed: ERROR 32 node.exe')
  assert.ok(fs.existsSync(path.join(dir, 'failed-seen.json')))
  assert.equal(u.loadFailure({ dataDir: data, version: '0.2.75' }), '', 'said once')
  fs.rmSync(data, { recursive: true, force: true })
})

const body = chunks =>
  new ReadableStream({
    async pull(c) {
      const next = chunks.shift()
      if (next === undefined) return c.close()
      if (next === 'hang') return new Promise(() => {})
      c.enqueue(Buffer.from(next))
    },
  })

test('updates: a download that stalls is tried again and carries on from where it stopped (Range)', async () => {
  const asked = []
  const get = async (url, { headers, signal }) => {
    asked.push(headers.Range || '')
    if (asked.length === 1) {
      const r = new Response(body(['hello ', 'hang']), { headers: { 'content-length': '11' } })
      signal.addEventListener('abort', () => {})
      return r
    }
    return new Response(body(['world']), { status: 206, headers: { 'content-length': '5' } })
  }
  const got = await u.download({ zip: 'https://x/z.zip', size: 11 }, { get, wait: 1, stall: 80 })
  assert.equal(String(got), 'hello world')
  assert.deepEqual(asked, ['', 'bytes=6-'])
})

test('updates: a server that ignores Range sends it all again, and the download starts over cleanly', async () => {
  let n = 0
  const get = async () => (++n === 1 ? new Response(body(['hel', 'hang'])) : new Response(body(['hello'])))
  assert.equal(String(await u.download({ zip: 'https://x/z.zip', size: 5 }, { get, wait: 1, stall: 60 })), 'hello')
})

test('updates: a download that keeps failing says why in words, after how many tries', async () => {
  const reset = async () => {
    throw new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) })
  }
  await assert.rejects(u.download({ zip: 'https://x/z.zip', size: 5 }, { get: reset, wait: 1, tries: 2 }), /^Error: the connection dropped \(ECONNRESET\) \(after 2 tries\)$/)
  const short = async () => new Response(body(['abc']))
  await assert.rejects(u.download({ zip: 'https://x/z.zip', size: 5 }, { get: short, wait: 1, tries: 2 }), /the download was incomplete \(3 of 5 bytes\) \(after 2 tries\)/)
  assert.match(u.netProblem({ cause: { code: 'ENOTFOUND' } }), /couldn't be reached/)
  const gone = async () => new Response('', { status: 404 })
  await assert.rejects(u.download({ zip: 'https://x/z.zip', size: 5 }, { get: gone, wait: 1 }), /^Error: the download failed \(404\)$/, 'a refusal is not tried again')
})

test('install.ps1: robocopy retries a few times, not a million; a file in use becomes a sentence with what to do', { skip: process.platform !== 'win32' }, () => {
  const ps1 = fs.readFileSync(path.join(root, 'scripts', 'package', 'install.ps1'), 'utf8')
  assert.match(ps1, /robocopy [^\r\n]*\/R:5 \/W:2/)
  // Get-CopyProblem, run on what robocopy prints when node.exe is held open
  const out = [
    '',
    '2026/12/13 10:00:00 ERROR 32 (0x00000020) Copying File C:\\Cockpit\\runtime\\node.exe',
    'The process cannot access the file because it is being used by another process.',
    'Waiting 2 seconds... Retrying...',
    'ERROR: RETRY LIMIT EXCEEDED.',
  ]
  const script = `
    $e = $null; $ast = [System.Management.Automation.Language.Parser]::ParseFile('${path.join(root, 'scripts', 'package', 'install.ps1').replace(/'/g, "''")}', [ref]$null, [ref]$e)
    $fn = $ast.FindAll({ param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq 'Get-CopyProblem' }, $true) | Select-Object -First 1
    $InstallDir = 'C:\\Cockpit'
    . ([scriptblock]::Create($fn.Extent.Text))
    Get-CopyProblem 'runtime' @(${out.map(l => `'${l.replace(/'/g, "''")}'`).join(', ')}) 9`
  const said = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim()
  assert.equal(
    said,
    "Copying the runtime folder failed: ERROR 32 Copying File C:\\Cockpit\\runtime\\node.exe: The process cannot access the file because it is being used by another process. A file in Cockpit's folder is in use: close anything running from C:\\Cockpit (a terminal or an editor open there) and try again.",
  )
})

test('install.ps1: an update that stops writes failed.json and the error file, and ends with 1 instead of hanging', { skip: process.platform !== 'win32' }, () => {
  // a release folder without the app in it: the installer stops at its first check
  const T = tmp()
  const from = path.join(T, 'updates', '9.9.9', 'Cockpit')
  fs.mkdirSync(from, { recursive: true })
  fs.copyFileSync(path.join(root, 'scripts', 'package', 'install.ps1'), path.join(from, 'install.ps1'))
  const errorFile = path.join(T, 'error.txt')
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(from, 'install.ps1'), '-InstallDir', path.join(T, 'Programs', 'Cockpit'), '-Update', '-ErrorFile', errorFile, '-TaskName', 'Cockpit update (test, none)'],
    { encoding: 'utf8', timeout: 60_000 },
  )
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(fs.readFileSync(errorFile, 'utf8'), /Run this from the unzipped Cockpit folder/)
  const failed = JSON.parse(fs.readFileSync(path.join(T, 'updates', '9.9.9', 'failed.json'), 'utf8'))
  assert.match(failed.error, /Run this from the unzipped Cockpit folder/)
  assert.ok(fs.existsSync(path.join(T, 'updates', '9.9.9', 'install.log')), 'its log is beside it')
  assert.match(u.installerProblem(path.join(T, 'updates', '9.9.9')), /unzipped Cockpit folder/)
  fs.rmSync(T, { recursive: true, force: true })
})

test('install.ps1: a file held open in the install folder fails the copy in seconds, with the file and what to do', { skip: process.platform !== 'win32' }, async () => {
  // a release with an app newer than the installed one, whose server file another program holds open
  const T = tmp()
  const from = path.join(T, 'updates', '9.9.9', 'Cockpit')
  const into = path.join(T, 'Programs', 'Cockpit')
  for (const d of [path.join(from, 'app', 'server'), path.join(from, 'runtime'), path.join(into, 'app', 'server')]) fs.mkdirSync(d, { recursive: true })
  fs.copyFileSync(path.join(root, 'scripts', 'package', 'install.ps1'), path.join(from, 'install.ps1'))
  fs.writeFileSync(path.join(from, 'app', 'server', 'index.js'), '// new\n'.repeat(50))
  const held = path.join(into, 'app', 'server', 'index.js')
  fs.writeFileSync(held, '// old\n')
  fs.utimesSync(held, new Date(2020, 0, 1), new Date(2020, 0, 1))
  const lock = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$f = [IO.File]::Open('${held.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); 'locked'; Start-Sleep 120`], { stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise(r => lock.stdout.once('data', r))
  try {
    const started = Date.now()
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(from, 'install.ps1'), '-InstallDir', into, '-Update', '-TaskName', 'Cockpit update (test, none)'], {
      encoding: 'utf8',
      timeout: 120_000,
    })
    const took = Date.now() - started
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.ok(took < 60_000, `it gave up in ${Math.round(took / 1000)} s, not robocopy's million retries`)
    const why = JSON.parse(fs.readFileSync(path.join(T, 'updates', '9.9.9', 'failed.json'), 'utf8')).error
    assert.match(why, /^Copying the app folder failed: ERROR 32 .*index\.js.* A file in Cockpit's folder is in use: close anything running from /)
  } finally {
    lock.kill()
    await new Promise(r => setTimeout(r, 300))
    fs.rmSync(T, { recursive: true, force: true })
  }
})

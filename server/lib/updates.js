// Updates for an installed Cockpit (one put in place by Install.cmd, with its own runtime\node.exe beside the app).
//
//   - about once a day it asks GitHub for the project's latest release (just that: the request carries nothing
//     about you or your board); Settings turns this off
//   - when there's a newer one, Settings says so and offers Update now
//   - Update now downloads the release zip (a stalled or dropped download is resumed), checks its size and SHA-256
//     against what GitHub publishes, unzips it and runs its installer with -Update through a one-off Task Scheduler
//     task, apart from this server (which the installer stops and starts again)
//   - every step that can fail says why in Settings: a download that keeps dropping, an installer Windows didn't
//     start, or an install that stopped (install.ps1 leaves failed.json and starts Cockpit again to show it)
// A copy run from a clone never checks by itself (it's updated with git), only when asked (Check now).
import { APP_ROOT } from './app-root.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { DATA_DIR, REPOSITORY, VERSION, writeFileAtomic } from './config.js'
import * as telemetry from './telemetry.js'

/** The installed layout: <dir>\app (APP_ROOT, where the server is) and <dir>\runtime\node.exe. */
export const installDir = () => path.dirname(APP_ROOT)
export const isInstalled = () => process.platform === 'win32' && fs.existsSync(path.join(installDir(), 'runtime', 'node.exe')) && fs.existsSync(path.join(installDir(), 'uninstall.ps1'))
/** A Mac copy installed from a release: Cockpit.app/Contents/Resources/app, its runtime/node beside it. Updated by
 * running the install line again, which Update now does for you (applyUnix). */
export const isMacApp = () =>
  process.platform === 'darwin' && APP_ROOT.endsWith(path.join('Contents', 'Resources', 'app')) && fs.existsSync(path.join(installDir(), 'runtime', 'node'))

/** A Linux copy installed from a release (~/.local/share/cockpit: app, runtime/node, uninstall.sh). Updated by running
 * the install line again, as on a Mac. */
export const isLinuxApp = () =>
  process.platform === 'linux' && fs.existsSync(path.join(installDir(), 'runtime', 'node')) && fs.existsSync(path.join(installDir(), 'uninstall.sh'))
/** A copy that can update itself from Settings: installed on Windows, or from a release on a Mac or Linux. */
export const canUpdate = () => isInstalled() || isMacApp() || isLinuxApp()

/** The install line, as people paste it in Terminal; Update now runs it for them on a Mac or Linux. */
export const GET_SH = 'https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh'

const CHECK_EVERY = 20 * 3600_000
/** The one-off Task Scheduler task that runs an update's installer (install.ps1 -Update removes it). */
export const UPDATE_TASK = 'Cockpit update'
const stateFile = () => path.join(DATA_DIR, 'update.json')
let busy = '' // '' (idle) | 'downloading' | 'installing' while an update runs; a failure is left in lastError
/** within 'installing', what's happening: 'unzip', 'start' (waiting for Windows to start the installer), 'install' */
let step = ''
/** when the installer itself started (not when the unzip began: a slow unzip, or Windows holding the task back, must
 * not run out the grace while this update is still going, or Try again would remove the files it's about to use).
 * On success the installer kills this server, so a server still here long after has failed without saying so. */
let installingAt = 0
const INSTALL_GRACE = 5 * 60_000
/** On Linux under systemd the update's own unit downloads too (get.sh gives that 15 minutes) and its end isn't seen here. */
const UNIT_GRACE = 25 * 60_000
let grace = INSTALL_GRACE
let lastError = ''
/** an install that stopped after it took this server down: install.ps1 leaves failed.json and starts Cockpit again,
 * which says so here (kept apart from lastError, which a later check clears) */
let failure = ''
/** the folder of the update being installed, for the reason when it doesn't finish (its install.log) */
let updateDir = ''
const setBusy = (b, now = Date.now()) => {
  busy = b
  step = b === 'installing' ? step || 'unzip' : ''
  installingAt = b === 'installing' && step === 'install' ? now : 0
  grace = INSTALL_GRACE
}
const setStep = (s, now = Date.now()) => {
  step = s
  installingAt = s === 'install' ? now : 0
}
/** Still "installing" past the grace after the installer started: the update didn't finish, so it can be tried again. */
function expireInstall(now = Date.now()) {
  if (busy === 'installing' && installingAt && now - installingAt > grace) {
    const why = installerProblem(updateDir)
    setBusy('')
    lastError = why ? `The update didn't finish: ${why}` : "The update didn't finish; try again"
  }
}
/** For tests: puts the state in place. */
export const _testState = {
  set: (b, at, s = b === 'installing' ? 'install' : '') => ((step = s), setBusy(b, at)),
  expire: now => expireInstall(now),
  get: () => ({ busy, step, lastError, failure }),
  reset: () => ((step = ''), setBusy(''), (lastError = ''), (failure = '')),
}
/** while downloading: how much has come of how much (bytes), and which try this is */
let progress = null

function readStateFrom(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'update.json'), 'utf8')) || {}
  } catch {
    return {}
  }
}
const readState = () => readStateFrom(DATA_DIR)

/** -1, 0 or 1, comparing "0.1.10" and "v0.2.0" by their numbers. */
export function compareVersions(a, b) {
  const n = v => String(v).replace(/^v/i, '').split(/[.-]/).map(x => Number(x) || 0)
  const x = n(a)
  const y = n(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1
  }
  return 0
}

/** owner/repo from package.json's repository (https://github.com/owner/repo). */
export const repoPath = () => /github\.com\/([^/]+\/[^/#?]+)/i.exec(REPOSITORY)?.[1]?.replace(/\.git$/, '') || ''

/** The download a release has for this system (Windows zip, Mac zip, Linux tarball), by name. */
const assetFor = (platform, arch) =>
  platform === 'darwin' ? new RegExp(`mac-${arch}\\.zip$`, 'i') : platform === 'linux' ? new RegExp(`linux-${arch}\\.tar\\.gz$`, 'i') : /win-x64\.zip$/i

/**
 * The latest release: its version, the download for this system and its fingerprint, and the page with its notes.
 * A release without a download for this system is no update: a Mac or Linux copy would otherwise offer it, reinstall
 * the newest release that has one (the same version) and offer it again, forever.
 */
export function parseRelease(r, { platform = process.platform, arch = process.arch } = {}) {
  const want = assetFor(platform, arch)
  const asset = (r.assets || []).find(a => want.test(a.name))
  if (!asset) return null
  return {
    version: String(r.tag_name || '').replace(/^v/i, ''),
    page: r.html_url || '',
    zip: asset.browser_download_url,
    size: asset.size || 0,
    sha256: /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '')?.[1] || '',
  }
}

/** A saved `latest` only if its download is this system's: one saved before a Mac or Linux copy checked for its own counts as none. */
export const forThisSystem = (latest, { platform = process.platform, arch = process.arch } = {}) =>
  latest && assetFor(platform, arch).test(latest.zip || '') ? latest : null

/** What Settings shows. */
let failureRead = false
export function status(cfg) {
  if (!failureRead) {
    failureRead = true
    failure = loadFailure()
  }
  expireInstall()
  const s = readState()
  const latest = forThisSystem(s.latest)
  return {
    installed: isInstalled(),
    canUpdate: canUpdate(),
    macApp: isMacApp(),
    linuxApp: isLinuxApp(),
    enabled: cfg.updates !== false,
    current: VERSION,
    latest,
    available: !!latest && compareVersions(latest.version, VERSION) > 0,
    checkedAt: s.checkedAt || 0,
    busy,
    // downloaded ahead and checked: Restart to update installs it straight away
    ready: !!latest && compareVersions(latest.version, VERSION) > 0 && readyZip(latest) !== '',
    ...(busy === 'installing' ? { step } : {}),
    ...(busy === 'downloading' && progress ? { progress } : {}),
    error: lastError || failure,
  }
}

/** Asks GitHub for the latest release (at most once in CHECK_EVERY, unless forced). */
export async function check(cfg, { force = false, get = fetch } = {}) {
  if (!repoPath() || (!force && (!canUpdate() || cfg.updates === false))) return status(cfg)
  const s = readState()
  if (!force && s.checkedAt && Date.now() - s.checkedAt < CHECK_EVERY) return status(cfg)
  try {
    const r = await get(`https://api.github.com/repos/${repoPath()}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Cockpit' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`)
    const latest = parseRelease(await r.json())
    writeFileAtomic(stateFile(), JSON.stringify({ checkedAt: Date.now(), latest }))
    lastError = ''
  } catch (e) {
    lastError = `Couldn't check for updates (${e.message})`
  }
  return status(cfg)
}

/** The zip of `latest` downloaded ahead and checked against the release, or '' (none, or not that one). */
function readyZip(latest) {
  try {
    const dir = path.join(DATA_DIR, 'updates', latest.version)
    const mark = JSON.parse(fs.readFileSync(path.join(dir, 'ready.json'), 'utf8'))
    const zip = path.join(dir, 'cockpit.zip')
    if (mark.version !== latest.version || (latest.sha256 && mark.sha256 !== latest.sha256.toLowerCase())) return ''
    return fs.statSync(zip).size === mark.size ? zip : ''
  } catch {
    return ''
  }
}

let prefetching = null
/**
 * Downloads a newer release ahead, quietly (an installed Windows copy, with updates on): checked against the release's
 * SHA-256 and kept, so "Restart to update" installs at once instead of waiting on the download. Nothing is installed.
 */
export function prefetch(cfg, { get = fetch } = {}) {
  const st = status(cfg)
  if (!st.installed || !st.enabled || !st.available || busy || prefetching || readyZip(st.latest)) return prefetching || Promise.resolve(false)
  const { latest } = st
  const dir = path.join(DATA_DIR, 'updates', latest.version)
  prefetching = (async () => {
    try {
      const buf = await download(latest, { get, tries: 3 })
      const sum = crypto.createHash('sha256').update(buf).digest('hex')
      if (latest.sha256 && sum !== latest.sha256.toLowerCase()) return false
      fs.rmSync(dir, { recursive: true, force: true })
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'cockpit.zip'), buf)
      writeFileAtomic(path.join(dir, 'ready.json'), JSON.stringify({ version: latest.version, sha256: sum, size: buf.length }))
      return true
    } catch {
      // a quiet try: Update now downloads it again, and says why if that fails
      return false
    } finally {
      progress = null
      prefetching = null
    }
  })()
  return prefetching
}

/** Runs a program and gives its output; one that runs past timeout is stopped, and says so. */
const run = (file, args, { timeout = 60_000 } = {}) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout }, (e, out, err) => {
      if (!e) return resolve(out)
      if (e.killed) return reject(new Error(`${path.basename(file)} didn't finish in ${Math.round(timeout / 1000)} s`))
      reject(new Error(String(err || e.message).trim()))
    }),
  )

/** A failed fetch in words: Node says "fetch failed" and keeps the reason (ECONNRESET, ENOTFOUND...) in its cause. */
export function netProblem(e) {
  const code = e?.cause?.code || e?.code || ''
  const words = {
    ECONNRESET: 'the connection dropped',
    ETIMEDOUT: 'the connection timed out',
    UND_ERR_CONNECT_TIMEOUT: 'the connection timed out',
    UND_ERR_SOCKET: 'the connection dropped',
    ENOTFOUND: "GitHub couldn't be reached (no internet?)",
    EAI_AGAIN: "GitHub couldn't be reached (no internet?)",
    ECONNREFUSED: 'the connection was refused',
  }[code]
  if (words) return `${words} (${code})`
  if (e?.name === 'TimeoutError') return 'the download took too long'
  return e?.message || String(e)
}

/**
 * Downloads the release's zip into memory, counting what has come (progress). A dropped connection, or one that stalls
 * (no data for `stall` ms), is tried again, carrying on from where it stopped when the server allows it (a Range
 * request: GitHub's downloads do), so a large zip on a shaky connection still gets there.
 */
export async function download(latest, { tries = 4, get = fetch, wait = 2000, stall = 45_000 } = {}) {
  let lastProblem
  let parts = []
  let have = 0
  let tried = 0
  for (let attempt = 1; attempt <= tries; attempt++) {
    tried = attempt
    progress = { received: have, total: latest.size || 0, attempt }
    const ctl = new AbortController()
    // a stall ends the read itself too (not only the request): a body can sit waiting with its connection still open
    const aborted = new Promise((_, reject) => ctl.signal.addEventListener('abort', () => reject(ctl.signal.reason), { once: true }))
    aborted.catch(() => {})
    let timer
    let reader
    const quiet = () => {
      clearTimeout(timer)
      timer = setTimeout(() => ctl.abort(new Error(`the download stalled (nothing came for ${Math.round(stall / 1000)} s)`)), stall)
    }
    try {
      quiet()
      const headers = { 'User-Agent': 'Cockpit', ...(have ? { Range: `bytes=${have}-` } : {}) }
      const r = await Promise.race([get(latest.zip, { headers, signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(30 * 60_000)]) }), aborted])
      if (!r.ok) throw new Error(`the download failed (${r.status})`)
      if (have && r.status !== 206) {
        // the server sent it all again: start over
        parts = []
        have = 0
      }
      const length = Number(r.headers.get('content-length')) || 0
      progress.total = latest.size || (length ? have + length : 0)
      progress.received = have
      reader = r.body.getReader()
      for (;;) {
        quiet()
        const { done, value } = await Promise.race([reader.read(), aborted])
        if (done) break
        parts.push(value)
        have += value.length
        progress.received = have
      }
      clearTimeout(timer)
      const buf = Buffer.concat(parts)
      if (latest.size && buf.length !== latest.size) {
        parts = []
        have = 0
        throw new Error(`the download was incomplete (${buf.length} of ${latest.size} bytes)`)
      }
      return buf
    } catch (e) {
      clearTimeout(timer)
      reader?.cancel().catch(() => {})
      const why = ctl.signal.aborted && ctl.signal.reason instanceof Error ? ctl.signal.reason : e
      lastProblem = /download (failed|was incomplete|stalled)/.test(why.message || '') ? why : new Error(netProblem(why))
      // a dropped connection, a stall or an incomplete download is tried again; a refusal (404 and the like) isn't
      if (/download failed \(4\d\d\)/.test(lastProblem.message)) break
      if (attempt < tries) await new Promise(r => setTimeout(r, wait * attempt))
    }
  }
  throw new Error(`${lastProblem.message}${tried > 1 ? ` (after ${tried} tries)` : ''}`)
}

/**
 * The one-off task that runs the installer, as Task Scheduler XML: unlike schtasks' own /Create, it starts on battery
 * too and isn't stopped when the charger comes out (13 Dec: on battery, Windows held the task back for nine minutes),
 * a new run replaces one still hanging, and it ends within 30 minutes whatever happens.
 */
export function updateTaskXml(command, args) {
  const x = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Installs a Cockpit update (the installer removes this task)</Description></RegistrationInfo>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>StopExisting</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <ExecutionTimeLimit>PT30M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author"><Exec><Command>${x(command)}</Command><Arguments>${x(args)}</Arguments></Exec></Actions>
</Task>
`
}

/** The update task as schtasks /Query /V /FO CSV gives it: its status and last result (as 0x...), or null. */
export function parseTaskQuery(csv) {
  const row = String(csv || '').trim().split(/\r?\n/).pop() || ''
  const cells = [...row.matchAll(/"((?:[^"]|"")*)"/g)].map(m => m[1].replace(/""/g, '"'))
  if (cells.length < 7) return null
  const n = Number(cells[6])
  const result = Number.isFinite(n) ? `0x${(n >>> 0).toString(16).toUpperCase().padStart(8, '0')}` : cells[6]
  return { status: cells[3], result }
}

/** Why an installer that started didn't finish: install.ps1's failed.json, else the last error in its install.log. */
export function installerProblem(dir) {
  if (!dir) return ''
  try {
    const f = JSON.parse(fs.readFileSync(path.join(dir, 'failed.json'), 'utf8').replace(/^\uFEFF/, ''))
    if (f?.error) return String(f.error)
  } catch {}
  try {
    const lines = fs.readFileSync(path.join(dir, 'install.log'), 'utf8').split(/\r?\n/).map(l => l.trim())
    const err = lines.filter(l => /error|failed|exception|denied|in use/i.test(l) && !/^\*+$/.test(l)).pop()
    if (err) return `${err} (more in ${path.join(dir, 'install.log')})`
  } catch {}
  return ''
}

/**
 * What an earlier install left when it stopped after taking Cockpit down (install.ps1 writes failed.json, then starts
 * Cockpit again): said once in Settings, then the record is set aside so it isn't said again.
 */
export function loadFailure({ dataDir = DATA_DIR, version = VERSION } = {}) {
  const latest = readStateFrom(dataDir).latest
  if (!latest?.version || compareVersions(latest.version, version) < 0) return ''
  const file = path.join(dataDir, 'updates', latest.version, 'failed.json')
  let why = ''
  try {
    why = String(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).error || '')
    fs.renameSync(file, file.replace(/failed\.json$/, 'failed-seen.json'))
  } catch {
    return ''
  }
  return why ? `The update to ${latest.version} stopped: ${why}` : ''
}

/**
 * Starts the update and answers at once: the download (its progress in status()), the check, the unzip, then the
 * installer (-Update) on its own. Settings follows it through status(), so it shows what's happening even after it
 * was closed and opened again. onInstall: called once the installer's task has started (Cockpit stops soon after).
 */
export async function apply(cfg, { log = () => {}, onInstall = () => {} } = {}) {
  const st = status(cfg)
  if (!st.installed && (st.macApp || st.linuxApp)) return applyUnix(st, { log, onInstall })
  if (!st.installed) throw new Error('This copy runs from source. Update it with git pull')
  if (!st.available) throw new Error('Cockpit is up to date')
  if (busy) throw new Error('An update is already running')
  const { latest } = st
  const dir = path.join(DATA_DIR, 'updates', latest.version)
  setBusy('downloading')
  lastError = ''
  failure = ''
  updateDir = dir
  progress = { received: 0, total: latest.size || 0, attempt: 1 }
  ;(async () => {
    try {
      // an earlier try's task goes first: a run Windows held back must never start later on files being replaced
      await removeUpdateTask()
      // (a quiet download ahead still running finishes first; one that's done is used as it is)
      if (prefetching) await prefetching
      const ahead = readyZip(latest)
      const zip = path.join(dir, 'cockpit.zip')
      let sum
      if (ahead) {
        const buf = fs.readFileSync(ahead)
        sum = crypto.createHash('sha256').update(buf).digest('hex')
        for (const old of fs.readdirSync(dir)) if (old !== 'cockpit.zip' && old !== 'ready.json') fs.rmSync(path.join(dir, old), { recursive: true, force: true })
      } else {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir, { recursive: true })
        const buf = await download(latest)
        sum = crypto.createHash('sha256').update(buf).digest('hex')
        if (latest.sha256 && sum !== latest.sha256.toLowerCase()) throw new Error("the download doesn't match the release (checksum); try again")
        fs.writeFileSync(zip, buf)
      }
      setStep('unzip')
      setBusy('installing')
      // .NET's own unzip: Expand-Archive takes many minutes over node_modules' thousands of small files
      const ps = v => v.replace(/'/g, "''")
      try {
        await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${ps(zip)}', '${ps(dir)}')`], { timeout: 10 * 60_000 })
      } catch (e) {
        throw new Error(`the download couldn't be unzipped (${e.message.split(/\r?\n/)[0]})`)
      }
      const installer = path.join(dir, 'Cockpit', 'install.ps1')
      if (!fs.existsSync(installer)) throw new Error('the release has no installer')
      log(`update: installing ${latest.version} (sha256 ${sum.slice(0, 12)}…)`)
      // Started by Task Scheduler, through a hidden script, not as a child of this server: the installer stops this
      // server, and a child can be taken down with it (when the server runs inside a job, as when a terminal or an
      // agent started it). The task is removed again by the installer. wscript runs with //B: a script problem ends it
      // instead of opening a dialog no one sees, which kept the task "running" and refused every later try (13 Dec).
      const runner = path.join(dir, 'run-update.vbs')
      const q = v => v.replace(/"/g, '""')
      fs.writeFileSync(
        runner,
        `CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""${q(installer)}"" -InstallDir ""${q(installDir())}"" -Update", 0, False\r\n`,
      )
      const xml = path.join(dir, 'update-task.xml')
      fs.writeFileSync(xml, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(updateTaskXml('wscript.exe', `//B //NoLogo "${runner}"`), 'utf16le')]))
      setStep('start')
      try {
        await run('schtasks.exe', ['/Create', '/TN', UPDATE_TASK, '/XML', xml, '/F'], { timeout: 30_000 })
        await run('schtasks.exe', ['/Run', '/TN', UPDATE_TASK], { timeout: 30_000 })
      } catch (e) {
        throw new Error(`Windows couldn't start the installer (Task Scheduler: ${e.message.split(/\r?\n/)[0]})`)
      }
      // schtasks says SUCCESS even when Windows refuses or holds back the run: wait for the installer's own log
      await waitForInstaller(dir)
      setStep('install')
      // (told only now that the installer has started: if the task couldn't be made, the chats were never asked to stop)
      onInstall(latest.version)
    } catch (e) {
      setBusy('')
      lastError = `Update failed: ${e.message}`
      log(`update: ${lastError}`)
      try {
        telemetry.count('err.update')
      } catch {}
    }
  })()
  return { ok: true, version: latest.version }
}

/** Takes away the update task, ending a run of it still going (a hung one would refuse every new run). */
async function removeUpdateTask() {
  if (process.platform !== 'win32') return
  await run('schtasks.exe', ['/End', '/TN', UPDATE_TASK], { timeout: 15_000 }).catch(() => {})
  await run('schtasks.exe', ['/Delete', '/TN', UPDATE_TASK, '/F'], { timeout: 15_000 }).catch(() => {})
}

/**
 * Waits for the installer to start (install.ps1 -Update begins its install.log at once). If it hasn't in `within` ms,
 * asks Task Scheduler why and fails with that, rather than waiting for an install that never began.
 */
export async function waitForInstaller(dir, { within = 90_000, every = 500, query = queryUpdateTask } = {}) {
  const started = () => fs.existsSync(path.join(dir, 'install.log')) || fs.existsSync(path.join(dir, 'failed.json'))
  const until = Date.now() + within
  while (Date.now() < until) {
    if (started()) return
    await new Promise(r => setTimeout(r, every))
  }
  if (started()) return
  const t = await query().catch(() => null)
  const said = t ? ` (Task Scheduler: ${t.status || 'no status'}, last result ${t.result})` : ''
  throw new Error(`Windows didn't start the installer within ${Math.round(within / 1000)} s${said}. Restart the PC and try again, or install with Setup.exe from the release page`)
}

async function queryUpdateTask() {
  return parseTaskQuery(await run('schtasks.exe', ['/Query', '/TN', UPDATE_TASK, '/V', '/FO', 'CSV', '/NH'], { timeout: 15_000 }))
}

/**
 * The command Update now runs on a Mac or Linux: the install line people paste in Terminal (get.sh: the newest release
 * for this computer, its checksum checked, then its installer), answered up front so it asks nothing (Claude Code's
 * link stays as it is), into the folder this copy is in. On Linux under systemd it runs in its own unit
 * (systemd-run), so stopping Cockpit's service, which the installer does, doesn't stop the update with it.
 */
export function unixUpdateCommand({ platform = process.platform, dir = installDir(), systemdRun = '', log = '' } = {}) {
  const q = v => `'${String(v).replace(/'/g, `'\\''`)}'`
  // the folder the installer puts Cockpit in: on a Mac the one holding Cockpit.app (Contents/Resources is this copy's)
  const into = platform === 'darwin' ? path.posix.resolve(dir, '..', '..', '..') : dir
  // pipefail: a download that fails at once leaves bash nothing to run, which would end as done; the braces put
  // curl's own reason in the log too, not only what the installer says
  const line = `set -o pipefail; { curl -fsSL --proto =https ${q(GET_SH)} | /bin/bash -s -- --claude no --dir ${q(into)}; }${log ? ` >> ${q(log)} 2>&1` : ''}`
  const args = ['-c', line]
  return systemdRun ? { file: systemdRun, args: ['--user', '--collect', '--quiet', '/bin/bash', ...args] } : { file: '/bin/bash', args }
}

const onPathUnix = name => (process.env.PATH || '').split(':').map(d => path.join(d, name)).find(f => fs.existsSync(f)) || ''

/**
 * Update now on a Mac or Linux: runs the install line apart from this server (its own session, or its own systemd
 * unit), which stops this copy, puts the new one in place and opens it again. Its output goes to updates/update.log;
 * if it ends while this server is still here, it failed, and the last line of that log says why.
 */
export function applyUnix(st, { log = () => {}, onInstall = () => {}, run: start = spawn, systemdRun = process.platform === 'linux' && process.env.INVOCATION_ID ? onPathUnix('systemd-run') : '' } = {}) {
  if (!st.available) throw new Error('Cockpit is up to date')
  if (busy) throw new Error('An update is already running')
  const dir = path.join(DATA_DIR, 'updates')
  fs.mkdirSync(dir, { recursive: true })
  const logFile = path.join(dir, 'update.log')
  fs.writeFileSync(logFile, `Update to ${st.latest.version} at ${new Date().toISOString()}\n`)
  // (systemdRun: a server started by Cockpit's systemd user service, whose update runs in a unit of its own)
  const { file, args } = unixUpdateCommand({ systemdRun, log: logFile })
  lastError = ''
  failure = ''
  setStep('install')
  setBusy('installing')
  // The install line downloads first, however long that takes. While it runs here nothing has failed, so no clock: one
  // that ran out would let Try again start a second installer over the first.
  if (systemdRun) grace = UNIT_GRACE
  else installingAt = 0
  log(`update: running the install line for ${st.latest.version}${systemdRun ? ' (systemd-run)' : ''}`)
  const child = start(file, args, { detached: true, stdio: 'ignore' })
  child.on('error', e => {
    setBusy('')
    lastError = `Update failed: ${e.message}`
    log(`update: ${lastError}`)
  })
  child.on('exit', code => {
    // systemd-run hands the work to its unit and returns at once; the unit's end isn't seen here (the grace covers it)
    if (systemdRun && code === 0) return
    // (it says it is done, and this server is still here: it should be gone within the grace)
    if (code === 0) return void (installingAt = Date.now())
    let why = ''
    try {
      why = fs.readFileSync(logFile, 'utf8').trim().split('\n').pop() || ''
    } catch {}
    setBusy('')
    lastError = `Update failed${why ? `: ${why}` : ''}`
    log(`update: ${lastError}`)
    try {
      telemetry.count('err.update')
    } catch {}
  })
  child.unref()
  // (chats listening to the board are asked to stop once the new copy is here and being unpacked: the download before
  // it can take many minutes, and an answer given on the board meanwhile would reach nobody)
  const since = Date.now()
  const watch = setInterval(() => {
    let said = ''
    try {
      said = fs.readFileSync(logFile, 'utf8')
    } catch {}
    const unpacking = /^(Unzipping|Unpacking)\.\.\.$/m.test(said)
    if (unpacking) onInstall(st.latest.version)
    if (unpacking || lastError || Date.now() - since > 30 * 60_000) clearInterval(watch)
  }, 250)
  watch.unref()
  return { ok: true, version: st.latest.version }
}

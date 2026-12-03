// Updates for an installed Cockpit (one put in place by Install.cmd, with its own runtime\node.exe beside the app).
//
//   - about once a day it asks GitHub for the project's latest release (just that: the request carries nothing
//     about you or your board); Settings turns this off
//   - when there's a newer one, Settings says so and offers Update now
//   - Update now downloads the release zip, checks its SHA-256 against the one GitHub publishes, unzips it and runs
//     its installer with -Update, apart from this server (which the installer stops and starts again)
// A copy run from a clone never checks by itself (it's updated with git), only when asked (Check now).
import { APP_ROOT } from './app-root.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { DATA_DIR, REPOSITORY, VERSION, writeFileAtomic } from './config.js'
import * as telemetry from './telemetry.js'

/** The installed layout: <dir>\app (APP_ROOT, where the server is) and <dir>\runtime\node.exe. */
export const installDir = () => path.dirname(APP_ROOT)
export const isInstalled = () => process.platform === 'win32' && fs.existsSync(path.join(installDir(), 'runtime', 'node.exe')) && fs.existsSync(path.join(installDir(), 'uninstall.ps1'))
/** A Mac copy installed from a release: Cockpit.app/Contents/Resources/app, its runtime/node beside it. It's updated
 * by installing again (Settings doesn't install updates on a Mac yet). */
export const isMacApp = () =>
  process.platform === 'darwin' && APP_ROOT.endsWith(path.join('Contents', 'Resources', 'app')) && fs.existsSync(path.join(installDir(), 'runtime', 'node'))

/** A Linux copy installed from a release (~/.local/share/cockpit: app, runtime/node, uninstall.sh). Updated by running
 * the install line again, as on a Mac. */
export const isLinuxApp = () =>
  process.platform === 'linux' && fs.existsSync(path.join(installDir(), 'runtime', 'node')) && fs.existsSync(path.join(installDir(), 'uninstall.sh'))

const CHECK_EVERY = 20 * 3600_000
/** The one-off Task Scheduler task that runs an update's installer (install.ps1 -Update removes it). */
export const UPDATE_TASK = 'Cockpit update'
const stateFile = () => path.join(DATA_DIR, 'update.json')
let busy = '' // '' (idle) | 'downloading' | 'installing' while an update runs; a failure is left in lastError
/** when 'installing' began (or the installer task started): on success the installer kills this server, so a server that
 * is still here long after it has failed without saying so */
let installingAt = 0
const INSTALL_GRACE = 5 * 60_000
let lastError = ''
const setBusy = (b, now = Date.now()) => {
  busy = b
  installingAt = b === 'installing' ? now : 0
}
/** Still "installing" past the grace: the update didn't finish, so it can be tried again. */
function expireInstall(now = Date.now()) {
  if (busy === 'installing' && now - installingAt > INSTALL_GRACE) {
    setBusy('')
    lastError = "The update didn't finish; try again"
  }
}
/** For tests: puts the state in place. */
export const _testState = { set: (b, at) => setBusy(b, at), expire: now => expireInstall(now), get: () => ({ busy, lastError }) }
/** while downloading: how much has come of how much (bytes), and which try this is */
let progress = null

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {}
  } catch {
    return {}
  }
}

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

/** The latest release: its version, the Windows zip and its fingerprint, and the page with its notes. */
export function parseRelease(r) {
  const asset = (r.assets || []).find(a => /win-x64\.zip$/i.test(a.name))
  if (!asset) return null
  return {
    version: String(r.tag_name || '').replace(/^v/i, ''),
    page: r.html_url || '',
    zip: asset.browser_download_url,
    size: asset.size || 0,
    sha256: /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '')?.[1] || '',
  }
}

/** What Settings shows. */
export function status(cfg) {
  expireInstall()
  const s = readState()
  const latest = s.latest || null
  return {
    installed: isInstalled(),
    macApp: isMacApp(),
    linuxApp: isLinuxApp(),
    enabled: cfg.updates !== false,
    current: VERSION,
    latest,
    available: !!latest && compareVersions(latest.version, VERSION) > 0,
    checkedAt: s.checkedAt || 0,
    busy,
    ...(busy === 'downloading' && progress ? { progress } : {}),
    error: lastError,
  }
}

/** Asks GitHub for the latest release (at most once in CHECK_EVERY, unless forced). */
export async function check(cfg, { force = false, get = fetch } = {}) {
  if (!repoPath() || (!force && (!isInstalled() || cfg.updates === false))) return status(cfg)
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

const run = (file, args) =>
  new Promise((resolve, reject) => execFile(file, args, { windowsHide: true }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim())) : resolve(out))))

/** Downloads the release's zip into memory, counting what has come (progress), retrying a dropped connection. */
export async function download(latest, { tries = 3, get = fetch, wait = 2000 } = {}) {
  let lastProblem
  for (let attempt = 1; attempt <= tries; attempt++) {
    progress = { received: 0, total: latest.size || 0, attempt }
    try {
      const r = await get(latest.zip, { headers: { 'User-Agent': 'Cockpit' }, signal: AbortSignal.timeout(15 * 60_000) })
      if (!r.ok) throw new Error(`the download failed (${r.status})`)
      progress.total = Number(r.headers.get('content-length')) || progress.total
      const parts = []
      const reader = r.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        parts.push(value)
        progress.received += value.length
      }
      const buf = Buffer.concat(parts)
      if (latest.size && buf.length !== latest.size) throw new Error('the download was incomplete')
      return buf
    } catch (e) {
      lastProblem = e
      // a dropped connection or an incomplete download is tried again; a refusal (404 and the like) isn't
      if (/download failed \(4\d\d\)/.test(e.message)) break
      if (attempt < tries) await new Promise(r => setTimeout(r, wait * attempt))
    }
  }
  throw lastProblem
}

/**
 * Starts the update and answers at once: the download (its progress in status()), the check, the unzip, then the
 * installer (-Update) on its own. Settings follows it through status(), so it shows what's happening even after it
 * was closed and opened again. onInstall: called once the installer's task has started (Cockpit stops soon after).
 */
export async function apply(cfg, { log = () => {}, onInstall = () => {} } = {}) {
  const st = status(cfg)
  if (!st.installed) throw new Error('This copy runs from source: update it with git pull')
  if (!st.available) throw new Error('Cockpit is up to date')
  if (busy) throw new Error('An update is already running')
  const { latest } = st
  const dir = path.join(DATA_DIR, 'updates', latest.version)
  setBusy('downloading')
  lastError = ''
  progress = { received: 0, total: latest.size || 0, attempt: 1 }
  ;(async () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.mkdirSync(dir, { recursive: true })
      const buf = await download(latest)
      const sum = crypto.createHash('sha256').update(buf).digest('hex')
      if (latest.sha256 && sum !== latest.sha256.toLowerCase()) throw new Error("the download doesn't match the release (checksum)")
      const zip = path.join(dir, 'cockpit.zip')
      fs.writeFileSync(zip, buf)
      setBusy('installing')
      // .NET's own unzip: Expand-Archive takes many minutes over node_modules' thousands of small files
      const ps = v => v.replace(/'/g, "''")
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${ps(zip)}', '${ps(dir)}')`])
      const installer = path.join(dir, 'Cockpit', 'install.ps1')
      if (!fs.existsSync(installer)) throw new Error("the release couldn't be unzipped (or has no installer)")
      log(`update: installing ${latest.version} (sha256 ${sum.slice(0, 12)}…)`)
      // Started by Task Scheduler, through a hidden script, not as a child of this server: the installer stops this
      // server, and a child can be taken down with it (when the server runs inside a job, as when a terminal or an
      // agent started it). The task is removed again by the installer.
      const runner = path.join(dir, 'run-update.vbs')
      const q = s => s.replace(/"/g, '""')
      fs.writeFileSync(
        runner,
        `CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""${q(installer)}"" -InstallDir ""${q(installDir())}"" -Update", 0, False\r\n`,
      )
      await run('schtasks.exe', ['/Create', '/TN', UPDATE_TASK, '/TR', `wscript.exe "${runner}"`, '/SC', 'ONCE', '/ST', '00:00', '/F'])
      await run('schtasks.exe', ['/Run', '/TN', UPDATE_TASK])
      // (told only now that the installer has started: if the task couldn't be made, the chats were never asked to stop)
      installingAt = Date.now()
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
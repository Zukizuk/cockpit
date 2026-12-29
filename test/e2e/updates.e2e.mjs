// Settings > Updates and the note over the board while an update runs, with the server's answers played back
// (/api/update stubbed in the page): each step says what it's doing, and an update that stops says why, over the
// board, instead of the note just going away or waiting for a Cockpit that never comes back. Own throwaway server, as
// board.e2e.mjs. Run after `npm run build`.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'
import { freePort } from '../free-port.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-updates-'))
const home = path.join(T, 'home')
const data = path.join(home, '.cockpit')
const port = await freePort()
const base = `http://127.0.0.1:${port}`
let server
let browser

const until = async (check, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await check().catch(() => false)
    if (v || Date.now() > end) return v
    await new Promise(r => setTimeout(r, 120))
  }
}

before(async () => {
  if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) throw new Error('Build the web app first: npm run build')
  fs.mkdirSync(data, { recursive: true })
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ tips: false }))
  server = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    env: { ...process.env, COCKPIT_HOME: home, COCKPIT_DATA: data, COCKPIT_PORT: String(port), COCKPIT_SLIDES_MAKERS: 'none', COCKPIT_FAKE_AGENTS: '1' },
    stdio: 'ignore',
  })
  assert.ok(await until(() => fetch(`${base}/api/health`).then(r => r.ok), 30000), 'the server started')
  browser = process.env.COCKPIT_E2E_BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: process.env.COCKPIT_E2E_CHANNEL || (process.platform === 'linux' ? 'chrome' : 'msedge') })
})

after(async () => {
  await browser?.close()
  server?.kill()
  fs.rmSync(T, { recursive: true, force: true })
})

/** A page whose /api/update answers whatever `state` is at the time (or nothing, while `down`). Its service worker is
 * blocked (requests from a page a service worker controls can go past page.route). Null where the stub still isn't
 * what the page gets (Playwright's WebKit has let the page's own answer past page.route before, see board.e2e.mjs):
 * the test is skipped there, saying so, rather than waiting on a status that never comes. */
async function stubbedPage() {
  const ctl = {
    down: false,
    applied: 0,
    state: {
      installed: true,
      canUpdate: true,
      enabled: true,
      current: '0.2.75',
      latest: { version: '9.9.9', page: 'https://example.test/r', zip: 'https://example.test/z.zip', size: 80e6, sha256: '' },
      available: true,
      checkedAt: Date.now(),
      busy: '',
      error: '',
    },
    set(s) {
      this.state = { ...this.state, ...s }
    },
  }
  const context = await browser.newContext({ viewport: { width: 1300, height: 860 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('close', () => void context.close().catch(() => {}))
  page.on('pageerror', e => console.log('page error:', e.message))
  await page.route(/\/api\/update(\/|$|\?)/, async route => {
    const url = route.request().url()
    if (ctl.down) return route.abort('connectionrefused')
    if (url.endsWith('/api/update/apply')) {
      ctl.applied++
      ctl.set({ busy: 'downloading', progress: { received: 12e6, total: 80e6, attempt: 2 } })
      return route.fulfill({ json: { ok: true, version: '9.9.9' } })
    }
    return route.fulfill({ json: ctl.state })
  })
  await page.goto(base + '/')
  await page.locator('.react-flow').waitFor()
  const stubbed = await page.evaluate(() => fetch('/api/update', { headers: { 'X-Cockpit': '1' } }).then(r => r.json()).then(s => s.latest?.version, () => ''))
  if (stubbed !== '9.9.9') {
    await page.close()
    return null
  }
  return { page, ctl }
}
const NOT_STUBBED = "this browser lets the page's own /api/update answer past page.route"


async function openUpdates(page) {
  // the dock's Settings button (named for the update when there is one), else the More menu's
  const dock = page.getByRole('button', { name: /^Settings/ }).first()
  if (await dock.isVisible().catch(() => false)) await dock.click()
  else {
    await page.getByRole('button', { name: 'More' }).first().click()
    await page.getByRole('menuitem', { name: /^Settings/ }).click()
  }
  await page.locator('.settings-tab', { hasText: 'Updates' }).click()
  return page.getByRole('button', { name: /Install 9\.9\.9|Downloading|Unpacking|Starting the installer|Installing|Try again/ })
}

test('Settings says each step of an update, and one Windows never started says why, over the board too', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  const button = await openUpdates(page)
  await button.waitFor()
  assert.equal(await button.textContent(), 'Install 9.9.9')
  await button.click()
  await page.getByRole('button', { name: 'Downloading… 12 of 80 MB (try 2)' }).waitFor()
  ctl.set({ busy: 'installing', step: 'unzip', progress: undefined })
  await page.getByRole('button', { name: 'Unpacking…' }).waitFor()
  ctl.set({ step: 'start' })
  await page.getByRole('button', { name: 'Starting the installer…' }).waitFor()
  assert.equal(await page.locator('.updating').count(), 0, 'no "Updating, Cockpit will reopen" while the installer has not started')
  const why = "Update failed: Windows didn't start the installer within 90 s (Task Scheduler: Queued, last result 0x00041325). Restart the PC and try again, or install with Setup.exe from the release page"
  ctl.set({ busy: '', step: undefined, error: why })
  await page.getByRole('button', { name: 'Try again' }).waitFor()
  await page.getByText(why).first().waitFor()
  const alert = page.getByRole('alert').filter({ hasText: "The update didn't install" })
  assert.equal(await alert.count(), 0, 'Settings says it already: no note over it')
  assert.equal(ctl.applied, 1)
  // Settings closed while it ran: the note over the board says why
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.getByRole('button', { name: /Downloading/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.settings-nav').waitFor({ state: 'detached' })
  ctl.set({ busy: 'installing', step: 'unzip', progress: undefined, error: '' })
  await page.waitForTimeout(1500)
  ctl.set({ busy: '', step: undefined, error: "Update failed: the download couldn't be unzipped (the archive is corrupt)" })
  await alert.waitFor()
  assert.match(await alert.textContent(), /couldn't be unzipped \(the archive is corrupt\)/)
  // Try again, there: the install starts over, and says so again if it stops again
  const before = ctl.applied
  await alert.getByRole('button', { name: 'Try again' }).click()
  await alert.waitFor({ state: 'detached' })
  assert.equal(ctl.applied, before + 1, 'the install started again')
  await page.waitForTimeout(1300)
  ctl.set({ busy: '', step: undefined, progress: undefined, error: 'Update failed: the download stopped' })
  await alert.waitFor()
  assert.match(await alert.textContent(), /the download stopped/)
  await alert.getByRole('button', { name: 'Close' }).click()
  await alert.waitFor({ state: 'detached' })
  assert.equal(ctl.applied, before + 1)
  await page.close()
})

test('an install that took Cockpit down and stopped: the note waits through the restart, then says why', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  ctl.set({ busy: 'installing', step: 'install' })
  // a reload mid-install: the note is back at once
  await page.reload()
  await page.locator('.react-flow').waitFor()
  const note = page.locator('.updating[role="status"]')
  await note.waitFor()
  assert.match(await note.textContent(), /Updating to Cockpit 9\.9\.9/)
  // the installer stops the server...
  ctl.down = true
  await page.waitForTimeout(2500)
  assert.equal(await note.count(), 1, 'still waiting while the server is away')
  // ...and its copy stopped: install.ps1 started the old Cockpit again, which says why
  ctl.down = false
  const why = "The update to 9.9.9 stopped: Copying the app folder failed: ERROR 32 Copying File C:\\Cockpit\\app\\server\\index.js: The process cannot access the file because it is being used by another process. A file in Cockpit's folder is in use: close anything running from C:\\Cockpit (a terminal or an editor open there) and try again."
  ctl.set({ busy: '', step: undefined, error: why })
  const alert = page.getByRole('alert').filter({ hasText: "The update didn't install" })
  await alert.waitFor({ timeout: 8000 })
  assert.ok((await alert.textContent()).includes('ERROR 32'), 'the reason, with the file in use')
  assert.equal(await note.count(), 0)
  await page.close()
})

test('a finished install reloads into the new version, which then says Updated with What\'s new (not the page before it)', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  ctl.set({ busy: 'installing', step: 'install' })
  await page.reload()
  await page.locator('.updating[role="status"]').waitFor()
  const reloaded = page.waitForEvent('load', { timeout: 10000 })
  ctl.set({ busy: '', step: undefined, current: '9.9.9', available: false })
  await reloaded
  // (the page before the reload saw the new version answer first, said Updated there and noted it as seen: after the
  // reload, nothing was said)
  const toast = page.getByText('Updated to Cockpit 9.9.9')
  await toast.waitFor({ timeout: 8000 })
  assert.equal(await page.getByRole('button', { name: "What's new" }).count() > 0, true, "What's new on it")
  // once: the next load says nothing
  await page.reload()
  await page.locator('.react-flow').waitFor()
  await page.waitForTimeout(2500)
  assert.equal(await toast.count(), 0, 'said once')
  await page.close()
})

// The website (site/): built into a temporary folder with the repo's Vite, served with the headers vercel.json gives
// it on Vercel (so the Content-Security-Policy is tested too), and checked in a browser: no errors or blocked
// resources, no sideways scroll at any width, the theme switch, the download for the visitor's computer, reduced
// motion, and GitHub being unreachable. GitHub is never called: every request to it is stopped.
// Same browsers as the board's tests: Edge (Chrome on Linux), or WebKit with COCKPIT_E2E_BROWSER=webkit.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const site = path.join(root, 'site')
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-site-'))
const release = JSON.parse(fs.readFileSync(path.join(site, 'src', 'release.json'), 'utf8'))
const inWebKit = process.env.COCKPIT_E2E_BROWSER === 'webkit'
const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' }

let server
let browser
let base

// vercel.json's header rules, as Vercel applies them: every rule whose source matches adds its headers
const rules = JSON.parse(fs.readFileSync(path.join(site, 'vercel.json'), 'utf8')).headers.map((r) => ({ re: new RegExp(`^${r.source}$`), headers: r.headers }))

before(async () => {
  // (the committed release.json, not GitHub: the build script's fetch is skipped)
  const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  const built = spawnSync(process.execPath, [vite, 'build', site, '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { encoding: 'utf8' })
  assert.equal(built.status, 0, built.stderr)
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    const file = path.join(out, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname))
    if (!file.startsWith(out) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return }
    for (const rule of rules) if (rule.re.test(url.pathname)) for (const h of rule.headers) res.setHeader(h.key, h.value)
    res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream')
    res.end(fs.readFileSync(file))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}/`
  browser = inWebKit ? await webkit.launch() : await chromium.launch({ channel: process.env.COCKPIT_E2E_CHANNEL || (process.platform === 'linux' ? 'chrome' : 'msedge') })
})

after(async () => {
  await browser?.close()
  server?.close()
  fs.rmSync(out, { recursive: true, force: true })
})

/** A fresh page (its own storage), with GitHub stopped and every error and CSP violation noted. */
async function open(options = {}, { load = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options })
  const page = await context.newPage()
  const problems = []
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(`console: ${m.text()}`) })
  // (requests to GitHub are stopped on purpose; any other failed request is a problem)
  page.on('requestfailed', (r) => { if (!r.url().startsWith('https://api.github.com/')) problems.push(`failed: ${r.url()}`) })
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP blocked ${e.blockedURI || 'inline'} (${e.violatedDirective})`)))
  await context.route('https://api.github.com/**', (route) => route.abort())
  if (load) await page.goto(base)
  return { page, context, problems }
}

test('loads clean: no errors, nothing the security policy blocks, fonts from this site', async () => {
  const { page, context, problems } = await open()
  await page.waitForTimeout(1200)
  assert.deepEqual(problems, [])
  assert.equal(await page.evaluate(() => document.fonts.check('16px Geist')), true)
  await context.close()
})

test('the page script runs (WebKit once refused it over the security policy)', async () => {
  const { page, context } = await open()
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('js')), true)
  await context.close()
})

test('no sideways scroll at 390, 768, 1280 and 1440, light and dark', async () => {
  for (const colorScheme of ['light', 'dark']) {
    for (const width of [390, 768, 1280, 1440]) {
      const { page, context } = await open({ viewport: { width, height: 900 }, colorScheme })
      // scroll to the end so every section has arrived
      await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)) } })
      const sw = await page.evaluate(() => document.documentElement.scrollWidth)
      assert.ok(sw <= width, `${colorScheme} ${width}: scrollWidth ${sw}`)
      await context.close()
    }
  }
})

test('the theme switch flips the theme and keeps it after a reload', async () => {
  const { page, context } = await open({ colorScheme: 'light' })
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme ?? null), null)
  await page.click('#theme')
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  assert.equal(await page.getAttribute('#theme', 'aria-label'), 'Switch to light theme')
  await page.reload()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  await context.close()
})

test("a Windows visitor's first button is the installer, and Windows comes first", async () => {
  const { page, context } = await open({ userAgent: WINDOWS_UA })
  assert.equal(await page.textContent('#heroDlText'), 'Download for Windows')
  assert.equal(await page.getAttribute('#heroDl', 'href'), release.downloads.win[0].url)
  assert.equal(await page.getAttribute('.os', 'data-os'), 'win')
  await context.close()
})

test('reduced motion shows every card on the board at once', async () => {
  const { page, context } = await open({ reducedMotion: 'reduce' })
  const hidden = await page.evaluate(() => [...document.querySelectorAll('#board .c')].filter((c) => !c.hidden && getComputedStyle(c).opacity !== '1').length)
  assert.equal(hidden, 0)
  await context.close()
})

test("GitHub unreachable: the page keeps the version and links it was built with", async () => {
  const { page, context } = await open()
  await page.waitForTimeout(800)
  assert.match(await page.textContent('#heroMeta'), new RegExp(`^Version ${release.version.replaceAll('.', '\\.')}`))
  assert.equal(await page.textContent('#dlVersion'), release.version)
  assert.deepEqual(await page.$$eval('.os[data-os="linux"] .files a', (as) => as.map((a) => a.href)), release.downloads.linux.map((d) => d.url))
  await context.close()
})

test('without JavaScript: the version, every download and the install lines are there', async () => {
  const { page, context } = await open({ javaScriptEnabled: false })
  assert.match(await page.textContent('#heroMeta'), /^Version /)
  const links = await page.$$eval('.os .files a', (as) => as.map((a) => a.getAttribute('href')))
  assert.deepEqual(links.sort(), Object.values(release.downloads).flat().map((d) => d.url).sort())
  assert.equal(await page.locator('.cmd code').count(), 3)
  await context.close()
})

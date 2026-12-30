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
    // (vercel.json's cleanUrls: /changelog is changelog.html)
    const clean = path.extname(url.pathname) === '' && url.pathname !== '/' ? `${url.pathname}.html` : url.pathname
    const file = path.join(out, url.pathname === '/' ? 'index.html' : path.normalize(clean))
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
  assert.equal(await page.locator('.os .cmd code').count(), 3)
  await context.close()
})

test('Get started has the two install lines and a first request; every video loads only when played, and its poster and file are served, on the home and docs pages', async () => {
  const { page, context } = await open({ javaScriptEnabled: false })
  const start = await page.$$eval('#start .cmd code', (cs) => cs.map((c) => c.textContent))
  assert.equal(start.length, 3)
  assert.match(start[0], /get\.ps1 \| iex$/)
  assert.match(start[1], /get\.sh \| bash$/)
  assert.equal(start[2], 'Review this branch for security issues and put the findings on the board.')
  const list = () => page.$$eval('video', (vs) => vs.map((v) => ({ preload: v.getAttribute('preload'), poster: v.getAttribute('poster'), src: v.querySelector('source')?.getAttribute('src'), label: v.getAttribute('aria-label') })))
  const videos = await list()
  assert.equal(videos.length, 6)
  // each story's videos come with what to ask
  assert.equal(await page.locator('#review .vcard .cmd code').count(), 2)
  assert.equal(await page.locator('#tours .vcard .cmd code').count(), 2)
  await page.goto(new URL('/docs', base).href)
  const docs = await list()
  assert.equal(docs.length, 2)
  videos.push(...docs)
  for (const v of videos) {
    assert.equal(v.preload, 'none', v.src)
    assert.ok(v.label, v.src)
    for (const url of [v.poster, v.src]) {
      const res = await page.request.get(new URL(url, page.url()).href)
      assert.equal(res.status(), 200, url)
    }
  }
  await context.close()
})

test('a newer release on GitHub replaces the version and links, and is asked for once a visit', async () => {
  const { page, context, problems } = await open({ userAgent: WINDOWS_UA }, { load: false })
  let asked = 0
  // (registered after open()'s block, so it answers first)
  await context.route('https://api.github.com/**', (route) => {
    asked++
    route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: 'v9.0.0',
        published_at: '2027-01-02T10:00:00Z',
        html_url: 'https://github.com/Zukizuk/cockpit/releases/tag/v9.0.0',
        assets: [{ name: 'Cockpit-Setup-9.0.0.exe' }, { name: 'Cockpit-9.0.0-linux-x64.tar.gz' }],
      }),
    })
  })
  await page.goto(base)
  await page.waitForFunction(() => document.querySelector('#dlVersion')?.textContent === '9.0.0')
  assert.match(await page.textContent('#heroMeta'), /^Version 9\.0\.0, 2 January 2027\./)
  assert.equal(await page.getAttribute('#heroDl', 'href'), 'https://github.com/Zukizuk/cockpit/releases/download/v9.0.0/Cockpit-Setup-9.0.0.exe')
  // a platform the new release has no file for points at all downloads, not at the old version
  assert.deepEqual(await page.$$eval('.os[data-os="mac"] .files a', (as) => as.map((a) => a.textContent)), ['See all downloads'])
  await page.reload()
  await page.waitForFunction(() => document.querySelector('#dlVersion')?.textContent === '9.0.0')
  assert.equal(asked, 1)
  assert.deepEqual(problems, [])
  await context.close()
})

test("an Intel Mac's first button is the Intel file (Chromium's hint; Safari stays on Apple silicon)", async () => {
  const { page, context } = await open({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' }, { load: false })
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'userAgentData', {
    configurable: true,
    get: () => ({ platform: 'macOS', getHighEntropyValues: async () => ({ architecture: 'x86' }) }),
  }))
  await page.goto(base)
  const intel = release.downloads.mac.find((d) => d.label === 'Intel').url
  await page.waitForFunction((url) => document.querySelector('#heroDl')?.getAttribute('href') === url, intel)
  assert.equal(await page.textContent('#heroDlText'), 'Download for Mac')
  assert.equal(await page.getAttribute('.os[data-os="mac"] .files a.pick', 'data-label'), 'Intel')
  await context.close()
})

test("vercel.json's rules give the page its security headers and the built files a long cache", async () => {
  const head = async (p) => (await fetch(new URL(p, base))).headers
  const page = await head('/')
  assert.match(page.get('content-security-policy'), /script-src 'self';/)
  assert.match(page.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.match(page.get('strict-transport-security'), /max-age=\d+/)
  assert.equal(page.get('x-content-type-options'), 'nosniff')
  assert.equal(page.get('x-frame-options'), 'DENY')
  const script = fs.readdirSync(path.join(out, 'assets')).find((f) => f.endsWith('.js'))
  assert.match((await head(`/assets/${script}`)).get('cache-control'), /immutable/)
})

test('Pause motion puts everything at rest, the whole board and every vignette showing, and is remembered', async () => {
  const { page, context } = await open()
  await page.click('#motion')
  assert.equal(await page.textContent('#motion'), 'Play motion')
  const state = () => page.evaluate(() => ({
    running: document.getAnimations().filter((a) => a instanceof CSSAnimation).length,
    missing: [...document.querySelectorAll('#board .drop')].filter((c) => !c.hidden && getComputedStyle(c).opacity !== '1').length,
  }))
  assert.deepEqual(await state(), { running: 0, missing: 0 })
  // the vignettes' pop-in cards show at rest, not frozen at their first, invisible frame
  await page.locator('.vig .pop').first().scrollIntoViewIfNeeded()
  await page.waitForTimeout(300)
  assert.deepEqual(await page.$$eval('.vig .pop', (els) => els.filter((e) => getComputedStyle(e).opacity !== '1').length), 0)
  await page.reload()
  assert.equal(await page.textContent('#motion'), 'Play motion')
  await page.waitForTimeout(300)
  assert.deepEqual(await state(), { running: 0, missing: 0 })
  await page.click('#motion')
  assert.equal(await page.textContent('#motion'), 'Pause motion')
  await context.close()
})

test('screen readers hear the board only after "Play again"', async () => {
  const { page, context } = await open({ reducedMotion: 'reduce' })
  await page.waitForTimeout(300)
  assert.equal(await page.textContent('#live'), '')
  await page.click('#replay')
  await page.waitForFunction(() => document.querySelector('#live')?.textContent !== '')
  assert.equal(await page.textContent('#live'), 'Two clicks, a comment and Send.')
  await context.close()
})

test('GitHub failing once is not asked again on every page of the visit', async () => {
  const { page, context } = await open({}, { load: false })
  let asked = 0
  await context.route('https://api.github.com/**', (route) => { asked++; route.fulfill({ status: 500, body: 'no' }) })
  await page.goto(base)
  await page.waitForFunction(() => sessionStorage.getItem('cockpit-release') !== null)
  await page.reload()
  await page.waitForTimeout(300)
  assert.equal(asked, 1)
  await context.close()
})

test('a stored answer is checked again before use: a bad one changes nothing', async () => {
  const { page, context, problems } = await open({}, { load: false })
  await page.addInitScript(() => sessionStorage.setItem('cockpit-release', JSON.stringify({
    tag_name: 'v9.9.9"><img src=x>', published_at: '2027-01-01T00:00:00Z', html_url: 'javascript:alert(1)', assets: [],
  })))
  await page.goto(base)
  await page.waitForTimeout(300)
  assert.equal(await page.textContent('#dlVersion'), release.version)
  assert.equal(await page.locator('#heroMeta img').count(), 0)
  assert.deepEqual(problems, [])
  await context.close()
})

test("the docs page: reached from the home page, its contents links lead somewhere, a Mac's keys on a Mac, clean at phone and desktop widths", async () => {
  const { page, context, problems } = await open({ userAgent: WINDOWS_UA })
  await page.click('.nav a:has-text("Docs")')
  await page.waitForURL(/\/docs$/)
  assert.equal(await page.locator('.nav a[aria-current="page"]').textContent(), 'Docs')
  assert.deepEqual(await page.$$eval('a[href^="#"]', (as) => as.map((a) => a.getAttribute('href')).filter((h) => !document.querySelector(h))), [])
  assert.ok(await page.locator('.kinds dt').count() >= 20)
  assert.ok(await page.locator('.keys tr').count() > 40)
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    const sw = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(sw <= width, `${width}: scrollWidth ${sw}`)
  }
  assert.deepEqual(problems, [])
  await context.close()
  const first = async (userAgent, platform) => {
    const { page: p, context: c } = await open({ userAgent }, { load: false })
    await p.addInitScript((v) => Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => v }), platform)
    await p.goto(new URL('/docs', base).href)
    const key = await p.locator('.keys .kbd').first().textContent()
    await c.close()
    return key
  }
  assert.equal(await first(WINDOWS_UA, 'Win32'), 'Ctrl')
  assert.equal(await first('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'MacIntel'), '⌘')
})

test('the changelog page: reached from the home page, every released version, clean at phone and desktop widths', async () => {
  const { page, context, problems } = await open()
  await page.click('a:has-text("Full changelog")')
  await page.waitForURL(/\/changelog$/)
  const md = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
  const newest = /^## \d{1,2} [A-Z][a-z]+ \d{4} \(version (\d+\.\d+\.\d+)\)/m.exec(md)[1]
  assert.equal(await page.locator('.cl-entry').first().getAttribute('id'), `v${newest}`)
  assert.ok(await page.locator('.cl-entry').count() > 20)
  assert.equal(await page.locator('.nav a[aria-current="page"]').textContent(), 'Changelog')
  await page.click('#theme')
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('is-dark')), true)
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    const sw = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(sw <= width, `${width}: scrollWidth ${sw}`)
  }
  assert.deepEqual(problems, [])
  await context.close()
})

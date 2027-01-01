// Boards on the phone, from the board's menu to a phone-sized page: Cockpit sends to its stand-in for a user's server (the
// script that runs there, on a folder here), and a small web server shows that folder as `tailscale serve` would.
// Own throwaway server and board, as board.e2e.mjs. Run after `npm run build`; needs Python 3, as the server does.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'
import { freePort } from '../free-port.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-phone-e2e-'))
const home = path.join(T, 'home')
const data = path.join(home, '.cockpit')
const notesDir = path.join(home, 'Documents', 'Cockpit')
const www = path.join(data, 'phone', 'standin', 'www')
const port = await freePort()
const base = `http://127.0.0.1:${port}`
const PYTHON = ['python3', 'python'].find(p => spawnSync(p, ['-c', 'import sys; sys.exit(sys.version_info < (3, 6))'], { windowsHide: true }).status === 0)
const needsPython = { skip: !PYTHON && 'Python is not on this computer' }
const inWebKit = process.env.COCKPIT_E2E_BROWSER === 'webkit'
let server
let web
let browser
let page
let phone
/** What the phone's page asked the made-up server for. */
const asked = []

const api = (p, init = {}) => fetch(base + p, { ...init, headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json', ...init.headers } }).then(r => r.json())
const status = () => api('/api/phone')
const until = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 100))) {
    const v = await check().catch(() => false)
    if (v || Date.now() > end) return v
  }
}

/** A folder, as `tailscale serve` shows one (Go's file server). */
function serve(folder, port) {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2' }
  return http
    .createServer((req, res) => {
      const at = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      asked.push(req.url)
      const file = path.join(folder, at.endsWith('/') ? `${at}index.html` : at)
      fs.readFile(file, (e, body) => (e ? res.writeHead(404).end('404 page not found\n') : res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(body)))
    })
    .listen(port, '127.0.0.1')
}

function seed() {
  const write = (file, text) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text))
  const sticky = (name, text) => write(path.join(notesDir, 'stickies', name), text)
  sticky('hours.md', 'Opening hours\n\nTue to Fri 8:00 to 17:00\n')
  sticky('wages.md', 'SECRET wages\n\n99999\n')
  sticky('letter.md', 'The first letter\n\nGoes out on **Friday**.\n')
  sticky('later.md', 'For next year\n\nA second oven\n')
  sticky('pin.md', 'The safe\n\nIts number is 4711\n')
  write(path.join(notesDir, 'tables', 'costs.csv'), 'Item,Cost\nOven,320\nSign,480\n')
  const now = Date.now()
  const shown = (id, title, file, format, at) => {
    const when = new Date(at)
    fs.utimesSync(file, when, when)
    write(path.join(data, 'shown', `${id}.json`), JSON.stringify({ id, kind: 'file', path: file, format, title, excerpt: '', from: 'Claude · cafe', createdAt: when.toISOString(), shownAt: when.toISOString(), seen: true, tags: [] }))
    return id
  }
  const work = path.join(T, 'work')
  write(path.join(work, 'review.html'), '<title>Review</title><link rel="stylesheet" href="look.css"><h1>Launch review</h1><p id="n">0</p><button onclick="n.textContent = Number(n.textContent) + 1">Count</button><a href="#costs">To the costs</a><button onclick="location.href = \'#settings\'">Settings</button><p id="costs">Costs</p><p id="settings">The settings</p><p id="from"></p><script>const own = document.querySelector("base") || document.createElement("base"); own.remove(); document.getElementById("from").textContent = [document.baseURI, document.referrer, new Request("").url].join(" "); document.head.prepend(own)</script><div style="height: 2000px"></div>')
  write(path.join(work, 'look.css'), 'h1 { color: rgb(10, 120, 60) } p:target { color: rgb(200, 30, 30) }')
  write(path.join(work, 'changed.md'), '# What changed\n\nBooking takes **two taps**.\n')
  const review = shown('aaaaaaaa-0000000000000001', 'Launch review', path.join(work, 'review.html'), 'html', now - 60_000)
  const changed = shown('aaaaaaaa-0000000000000002', 'What changed', path.join(work, 'changed.md'), 'markdown', now - 3600_000)
  const claude = { madeBy: 'Claude', agents: 'shared' }
  const shape = (id, text, x, more) => ({ id, type: 'shape', ref: id, x, y: 700, w: 160, h: 80, sized: true, diagram: 'd1', shape: { kind: 'rounded', text }, added: now - 7200_000, ...claude, ...more })
  write(
    path.join(data, 'board.json'),
    JSON.stringify({
      cards: [
        { id: 'review', type: 'item', ref: review, x: 0, y: 0, w: 420, h: 320, added: now - 60_000, ...claude },
        { id: 'changed', type: 'item', ref: changed, x: 460, y: 0, w: 320, h: 240, added: now - 3600_000, ...claude },
        { id: 'hours', type: 'note', ref: 'stickies/hours.md', x: 820, y: 0, w: 300, h: 240, color: 'yellow' },
        { id: 'costs', type: 'table', ref: 'tables/costs.csv', x: 0, y: 360, w: 420, h: 240 },
        { id: 'wages', type: 'note', ref: 'stickies/wages.md', x: 460, y: 360, w: 300, h: 240, agents: 'private' },
        shape('guest', 'Guest', 0),
        shape('site', 'Site', 300),
        shape('secret', 'Cash desk', 600, { veiled: true }),
        { id: 'pin', type: 'note', ref: 'stickies/pin.md', x: 820, y: 360, w: 300, h: 240, veiled: true },
        { id: 'later', type: 'note', ref: 'stickies/later.md', x: 1160, y: 0, w: 300, h: 240, tucked: true },
        { id: 'letter', type: 'note', ref: 'stickies/letter.md', x: 0, y: 0, w: 300, h: 240, space: 'news' },
      ],
      links: [{ id: 'l1', from: 'guest', to: 'site', label: 'picks a day' }],
      viewport: { x: 60, y: 90, zoom: 0.8 },
      spaces: [{ id: 'main', name: 'Café' }, { id: 'news', name: 'News' }],
      space: 'main',
    }),
  )
  write(path.join(data, 'config.json'), JSON.stringify({ extras: { tables: true }, tips: false }))
}

before(async () => {
  if (!fs.existsSync(path.join(root, 'web', 'dist', 'phone', 'index.html'))) throw new Error('Build the web app first: npm run build')
  const built = fs.statSync(path.join(root, 'web', 'dist', 'phone', 'index.html')).mtimeMs
  const newer = ['src', 'phone'].flatMap(d => fs.readdirSync(path.join(root, 'web', d), { recursive: true, withFileTypes: true })).filter(f => f.isFile()).map(f => path.join(f.parentPath, f.name)).find(f => fs.statSync(f).mtimeMs > built)
  if (newer) throw new Error(`${path.relative(root, newer)} changed after the last build: npm run build`)
  seed()
  const shownAt = await freePort()
  web = serve(www, shownAt)
  // (ssh, stood in for: a server that doesn't know this computer, or one that's been set up)
  fs.mkdirSync(path.join(T, 'ssh', 'server'), { recursive: true })
  fs.writeFileSync(path.join(T, 'ssh', 'as'), 'refused')
  fs.writeFileSync(path.join(T, 'ssh', 'ssh'), `#!/bin/sh\n[ "$(cat "${path.join(T, 'ssh', 'as')}")" = ready ] && exec "${PYTHON}" "${path.join(root, 'server', 'data', 'phone', 'receive.py')}" "${path.join(T, 'ssh', 'server')}"\necho 'me@203.0.113.7: Permission denied (publickey).' >&2\nexit 255\n`, { mode: 0o755 })
  server = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    env: { ...process.env, PATH: `${path.join(T, 'ssh')}${path.delimiter}${process.env.PATH}`, COCKPIT_HOME: home, COCKPIT_DATA: data, COCKPIT_PORT: String(port), COCKPIT_SLIDES_MAKERS: 'none', COCKPIT_FAKE_AGENTS: '1', COCKPIT_PYTHON: PYTHON || '', COCKPIT_PHONE_APART: '500', COCKPIT_PHONE_ADDRESS: `http://127.0.0.1:${shownAt}/` },
    stdio: 'ignore',
  })
  assert.ok(await until(() => fetch(`${base}/api/health`).then(r => r.ok), 30000), 'the server started')
  browser = inWebKit ? await webkit.launch() : await chromium.launch({ channel: process.env.COCKPIT_E2E_CHANNEL || (process.platform === 'linux' ? 'chrome' : 'msedge') })
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  page.on('pageerror', e => console.log('page error:', e.message))
  page.setDefaultTimeout(8000)
  await page.goto(base + '/', { timeout: 30_000 })
  await until(async () => (await page.locator('.react-flow__node').count()) >= 5, 15000)
  await page.waitForTimeout(800)
  phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: !inWebKit || undefined })).newPage()
  phone.on('pageerror', e => console.log('phone page error:', e.message))
  phone.setDefaultTimeout(8000)
})

after(async () => {
  await browser?.close()
  server?.kill()
  web?.close()
  fs.rmSync(T, { recursive: true, force: true })
})

const menu = async () => {
  await page.locator('.space-switch').click()
  await page.getByRole('menuitem', { name: 'Rename this board' }).waitFor()
}
const shut = async () => {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}
const addOns = async () => {
  await page.keyboard.press(',')
  await page.locator('.settings-tab', { hasText: 'Add-ons' }).click()
}
const panel = () => page.locator('.extra-row', { hasText: 'Boards on my phone' })
/** The phone looks again (by itself every 15 seconds, and when it's picked up). */
const lookAgain = () => phone.evaluate(() => dispatchEvent(new Event('online')))

test('boards on the phone: with no server of your own, Cockpit is as it was; connecting one sends nothing', needsPython, async () => {
  await menu()
  assert.equal(await page.getByRole('menuitem', { name: /phone/ }).count(), 0, 'no line in the menu')
  await shut()
  await addOns()
  assert.equal(await panel().count(), 0, 'nothing to turn on')
  await page.getByRole('button', { name: 'Have a server of your own?' }).click()
  await panel().getByLabel('Your server, as user@host').fill('my server')
  await panel().getByRole('button', { name: 'Connect' }).click()
  await panel().getByRole('alert').filter({ hasText: 'user@host' }).waitFor()
  await panel().getByLabel('Your server, as user@host').fill('standin')
  await panel().getByRole('button', { name: 'Connect' }).click()
  await panel().getByText('Connected to standin').waitFor()
  await panel().getByText('No board is on your phone yet.').waitFor()
  await shut()
  await menu()
  await page.getByRole('menuitem', { name: 'Show on my phone' }).waitFor()
  await shut()
  await page.waitForTimeout(1500)
  assert.equal(fs.existsSync(path.join(www, 'boards.json')), false, 'no board was chosen: none went')
})

test('boards on the phone: a board shown there says so beside its name, and its code opens it on the phone', needsPython, async () => {
  await menu()
  await page.getByRole('menuitem', { name: 'Show on my phone' }).click()
  assert.ok(await until(async () => (await api('/api/board')).spaces.find(s => s.id === 'main').phone === true), 'kept with the board')
  await page.getByRole('button', { name: 'Open it there' }).click()
  assert.ok(await until(async () => (await status()).boards[0]?.there, 60_000), JSON.stringify(await status()))
  await panel().getByRole('img', { name: "The code for your phone's camera" }).waitFor()
  await panel().getByText('9 cards').waitFor() // (the private one stays)
  await shut()
  await page.locator('.space-switch').getByLabel('On your phone too').waitFor()
  for (const f of fs.readdirSync(path.join(www, 'b'))) assert.ok(!fs.readFileSync(path.join(www, 'b', f)).includes('Opening'), 'nothing to read on the server')

  await phone.goto((await status()).link)
  await phone.getByRole('heading', { name: 'Café' }).waitFor()
  const rows = phone.locator('.row b')
  assert.deepEqual(await rows.allInnerTexts(), ['Launch review', 'What changed', 'Guest, Site'], 'from agents, newest first; a diagram is one')
  assert.ok(asked.every(u => !u.includes('k=')), 'the server never hears the code')
})

test('boards on the phone: a page works as it does on the board, and the next card is a step away', needsPython, async () => {
  await phone.getByRole('button', { name: /Launch review/ }).click()
  const inside = phone.frameLocator('.leaf.is-here iframe')
  await inside.getByRole('button', { name: 'Count' }).click()
  await inside.locator('#n', { hasText: '1' }).waitFor()
  assert.equal(await inside.locator('h1').evaluate(h => getComputedStyle(h).color), 'rgb(10, 120, 60)', 'with its own style sheet')
  // (the code is in this page's own address: the agent's page has no way to it)
  assert.ok(await inside.locator('#from').innerText())
  assert.ok(!(await inside.locator('#from').innerText()).includes('k='), await inside.locator('#from').innerText())
  assert.equal(await phone.locator('.bar-count').innerText(), '1/3')
  await phone.getByRole('button', { name: 'Back to the list' }).focus()
  await phone.keyboard.press('ArrowRight')
  await phone.locator('.leaf.is-here').getByText('two taps').waitFor()
  await phone.goBack()
  await phone.locator('.open').waitFor({ state: 'detached' })
  // the two opened are no longer new; the diagram still is
  assert.equal(await phone.locator('.row .dot').count(), 1)
})

test('boards on the phone: a page goes from screen to screen within itself, and one press still goes back to the list', needsPython, async () => {
  await phone.getByRole('button', { name: /Launch review/ }).click()
  const inside = phone.frameLocator('.leaf.is-here iframe')
  const lit = id => inside.locator(`${id}:target`).waitFor()
  await inside.getByRole('link', { name: 'To the costs' }).click()
  await lit('#costs')
  await inside.getByRole('button', { name: 'Settings' }).click()
  await lit('#settings')
  await inside.locator('html').evaluate(() => scrollTo(0, 400))
  await phone.getByRole('button', { name: 'Launch review: to the top' }).click()
  assert.ok(await until(() => inside.locator('html').evaluate(() => scrollY === 0)), 'its title goes back to the top')
  await phone.getByRole('button', { name: 'Back to the list' }).click()
  await phone.locator('.open').waitFor({ state: 'detached' })
  // (more steps than the browser keeps: the one the page was opened from is forgotten)
  await phone.getByRole('button', { name: /Launch review/ }).click()
  await inside.locator('html').evaluate(async () => {
    for (let i = 0; i < 70; i++) {
      location.hash = `n${i}`
      await new Promise(r => setTimeout(r, 5))
    }
  })
  await phone.getByRole('button', { name: 'Back to the list' }).click()
  await phone.locator('.open').waitFor({ state: 'detached' })
  // and one written anew while it's being read is no step of its own either
  await phone.getByRole('button', { name: /Launch review/ }).click()
  await inside.getByRole('heading', { name: 'Launch review' }).waitFor()
  fs.writeFileSync(path.join(T, 'work', 'review.html'), '<title>Review</title><h1>Ready to launch</h1>')
  // (a shown file is looked at now and then; a note says at once that it changed, and the page goes along)
  await api('/api/notes/file', { method: 'PUT', body: JSON.stringify({ path: 'stickies/hours.md', text: 'Opening hours\n\nTue to Fri 8:00 to 17:00, as before\n' }) })
  assert.ok(await until(async () => (await lookAgain(), inside.getByRole('heading', { name: 'Ready to launch' }).isVisible()), 20_000), JSON.stringify(await status()))
  await phone.goBack()
  await phone.locator('.open').waitFor({ state: 'detached' })
})

test('boards on the phone: everything on it but what is private, and the board as it is laid out', needsPython, async () => {
  await phone.getByRole('tab', { name: 'Everything' }).click()
  const rows = phone.locator('.row b')
  await phone.getByRole('button', { name: /Opening hours/ }).waitFor()
  assert.deepEqual((await rows.allInnerTexts()).sort(), ['Guest, Site', 'Hidden', 'Launch review', 'Opening hours', 'What changed', 'costs'], 'what is tucked away is out of the way')
  await phone.getByRole('button', { name: 'Tucked away 1' }).click()
  assert.equal(await phone.locator('.put-away .row b').innerText(), 'For next year')
  await phone.locator('.put-away .row').click()
  await phone.locator('.bar-title small').getByText('tucked away').waitFor()
  await phone.goBack()
  await phone.getByRole('button', { name: 'Tucked away 1' }).click()
  await phone.getByText('Only on your computer: 1 private card.').waitFor()
  assert.ok(!(await phone.locator('body').innerText()).includes('SECRET'))
  await phone.getByRole('button', { name: /costs/ }).click()
  await phone.locator('.leaf.is-here').getByText('320').waitFor()
  await phone.goBack()
  await phone.getByRole('tab', { name: 'Board' }).click()
  await phone.locator('.board-view').getByText('Opening hours').first().waitFor()
  assert.equal(await phone.locator('.board-view').getByText('For next year').count(), 0, 'it is not on the board now')
  await phone.getByRole('tab', { name: 'From agents' }).click()
})

test('boards on the phone: what is hidden on the board shows once it is asked for, and hides again', needsPython, async () => {
  const here = phone.locator('.leaf.is-here')
  const secret = async () => /4711|safe|Cash/i.test(await phone.locator('body').innerText())
  await phone.getByRole('tab', { name: 'Board' }).click()
  await phone.locator('.board-view').getByText('Hidden').first().waitFor()
  assert.equal(await secret(), false, 'on the board')
  await phone.getByRole('tab', { name: 'Everything' }).click()
  await phone.getByRole('button', { name: /^Hidden/ }).click()
  await here.getByText('Hidden on your board.').waitFor()
  assert.equal(await secret(), false)
  await here.getByRole('button', { name: 'Show it' }).click()
  await here.getByText('Its number is 4711').waitFor()
  await phone.locator('.bar-title b', { hasText: 'The safe' }).waitFor()
  await phone.getByRole('button', { name: 'Hide it again' }).click()
  await here.getByText('Hidden on your board.').waitFor()
  assert.equal(await secret(), false)
  // looking at another card hides it too
  await here.getByRole('button', { name: 'Show it' }).click()
  await here.getByText('Its number is 4711').waitFor()
  const [at, all] = (await phone.locator('.bar-count').innerText()).split('/').map(Number)
  const [away, back] = at < all ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight']
  await phone.keyboard.press(away)
  await phone.locator('.bar-title b', { hasNotText: 'The safe' }).waitFor()
  await phone.keyboard.press(back)
  await here.getByText('Hidden on your board.').waitFor()
  await phone.goBack()
  // a diagram: all of it but the piece that's hidden
  await phone.getByRole('button', { name: /^Guest, Site/ }).click()
  await here.getByText('Guest').waitFor()
  assert.equal(await secret(), false)
  await phone.getByRole('button', { name: "Show what's hidden in it" }).click()
  await here.getByText('Cash desk').waitFor()
  await phone.goBack()
  await phone.locator('.open').waitFor({ state: 'detached' })
  assert.equal(await secret(), false)
  await phone.getByRole('tab', { name: 'From agents' }).click()
})

test('boards on the phone: what was seen opens with no connection', { skip: needsPython.skip || (inWebKit && 'the page keeps itself with a service worker, which needs https there') }, async () => {
  // (the page keeps itself on the phone a moment after it first opens)
  assert.ok(await until(() => phone.evaluate(async () => !!navigator.serviceWorker.controller && !!(await (await caches.open('cockpit-phone-page')).match('./'))), 15_000), 'the page is kept')
  await phone.context().setOffline(true)
  try {
    await phone.reload()
    await phone.getByText("Your server can't be reached").waitFor()
    await phone.getByRole('button', { name: /What changed/ }).click()
    await phone.locator('.leaf.is-here').getByText('two taps').waitFor()
    await phone.goBack()
  } finally {
    await phone.context().setOffline(false)
  }
  await lookAgain()
  await phone.getByText("Your server can't be reached").waitFor({ state: 'detached' })
})

test('boards on the phone: with no room left on the phone its page still opens', { skip: needsPython.skip || (inWebKit && 'only Chrome can be told it is full') }, async () => {
  // (a newer page, whose files aren't kept yet, and nowhere to put them)
  await phone.evaluate(async () => {
    const kept = await caches.open('cockpit-phone-page')
    for (const r of await kept.keys()) if (r.url.includes('/assets/')) await kept.delete(r)
  })
  const chrome = await phone.context().newCDPSession(phone)
  const origin = new URL(phone.url()).origin
  await chrome.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 })
  await chrome.send('Network.setCacheDisabled', { cacheDisabled: true })
  try {
    await phone.reload()
    await phone.getByRole('button', { name: /What changed/ }).click()
    await phone.locator('.leaf.is-here').getByText('two taps').waitFor()
    await phone.goBack()
  } finally {
    await chrome.send('Storage.overrideQuotaForOrigin', { origin })
    await chrome.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
})

test('boards on the phone: a change on the computer comes up there, while the card is open too', needsPython, async () => {
  await phone.getByRole('tab', { name: 'Everything' }).click()
  await phone.getByRole('button', { name: /Opening hours/ }).click()
  await phone.locator('.leaf.is-here').getByText('8:00 to 17:00').waitFor()
  await api('/api/notes/file', { method: 'PUT', body: JSON.stringify({ path: 'stickies/hours.md', text: 'Opening hours\n\nTue to Sat 9:00 to 18:00\n' }) })
  assert.ok(await until(async () => (await lookAgain(), phone.locator('.leaf.is-here').getByText('9:00 to 18:00').isVisible()), 20_000), JSON.stringify(await status()))
  await phone.goBack()
})

test('boards on the phone: a card tucked away on the computer goes out of the way there too, and comes back', needsPython, async () => {
  const count = () => phone.locator('main .row b').allInnerTexts()
  await phone.getByRole('tab', { name: 'Everything' }).click()
  assert.ok((await count()).includes('What changed'))
  const title = page.locator('.react-flow__node', { hasText: 'What changed' }).locator('.card-head, header').first()
  await title.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Tuck away/ }).click()
  assert.ok(await until(async () => (await lookAgain(), !(await count()).includes('What changed')), 20_000), JSON.stringify(await status()))
  await phone.getByRole('button', { name: 'Tucked away 2' }).waitFor()
  await phone.getByRole('tab', { name: 'From agents' }).click()
  assert.ok(!(await count()).includes('What changed'), 'nor among what came from agents')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  assert.ok(await until(async () => (await lookAgain(), (await count()).includes('What changed')), 20_000), 'brought back')
})

test('boards on the phone: a new code is pasted, or scanned with the camera, in the page itself', { skip: needsPython.skip || (inWebKit && 'only Chrome lets a test paste, and has a camera to stand in for') }, async () => {
  const { code, link } = await status()
  const other = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] })).newPage()
  other.setDefaultTimeout(8000)
  await other.goto(link.split('#')[0])
  await other.evaluate(() => navigator.clipboard.writeText('nothing of use'))
  await other.getByRole('button', { name: 'Paste it' }).click()
  await other.getByText("There's no code in what you copied").waitFor()
  await other.evaluate(t => navigator.clipboard.writeText(t), code)
  await other.getByRole('button', { name: 'Paste it' }).click()
  await other.getByRole('heading', { name: 'Café' }).waitFor()

  // the code as Cockpit draws it, held before the camera
  await addOns()
  await panel().getByRole('button', { name: 'Open it on my phone' }).click()
  const svg = await panel().getByRole('img', { name: "The code for your phone's camera" }).evaluate(e => new XMLSerializer().serializeToString(e))
  await shut()
  await other.evaluate(() => localStorage.clear())
  await other.goto('about:blank')
  await other.goto(link.split('#')[0])
  const see = async (svg, allowed = true) =>
    other.evaluate(
      async ([svg, allowed]) => {
        const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 })
        const g = c.getContext('2d')
        const img = new Image()
        img.src = `data:image/svg+xml,${encodeURIComponent(svg.replace('<svg', '<svg width="360" height="360"'))}`
        if (svg) await img.decode()
        const draw = () => {
          g.fillStyle = '#556'
          g.fillRect(0, 0, 1280, 720)
          g.setTransform(1, 0.06, -0.06, 1, 480, 160)
          g.fillStyle = '#fff'
          g.fillRect(-20, -20, 400, 400)
          if (svg) g.drawImage(img, 0, 0)
          g.setTransform(1, 0, 0, 1, 0, 0)
        }
        draw()
        setInterval(draw, 50)
        window.camera = c.captureStream(20)
        navigator.mediaDevices.getUserMedia = async () => {
          if (!allowed) throw new DOMException('no', 'NotAllowedError')
          return window.camera
        }
      },
      [svg, allowed],
    )
  await see('', false)
  await other.getByRole('button', { name: 'Scan the code' }).click()
  await other.getByText('Your phone keeps the camera from Cockpit').waitFor()
  await other.getByRole('button', { name: 'Close the camera' }).click()
  await see(svg)
  await other.getByRole('button', { name: 'Scan the code' }).click()
  await other.getByRole('heading', { name: 'Café' }).waitFor()
  assert.equal(await other.evaluate(() => window.camera.getTracks().every(t => t.readyState === 'ended')), true, 'the camera is off again')
  await other.context().close()
})

test('boards on the phone: a second board is picked at the top; one that stops updating is plainly an old copy, until it is deleted', needsPython, async () => {
  await menu()
  await page.getByRole('menuitem', { name: /^News/ }).click()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await menu()
  await page.getByRole('menuitem', { name: 'Show on my phone' }).click()
  assert.ok(await until(async () => (await status()).boards.find(b => b.id === 'news')?.there, 30_000), JSON.stringify(await status()))
  await lookAgain()
  await phone.getByRole('button', { name: /Café/ }).click()
  await phone.getByRole('dialog', { name: 'Your boards' }).getByRole('button', { name: /News/ }).click()
  await phone.getByRole('heading', { name: 'News' }).waitFor()
  await phone.getByRole('tab', { name: 'Everything' }).click()
  await phone.getByRole('button', { name: /The first letter/ }).click()
  await phone.locator('.leaf.is-here').getByText('Friday').waitFor()
  await phone.goBack()

  const before = fs.readdirSync(path.join(www, 'b')).length
  await addOns()
  await panel().getByRole('button', { name: 'Stop updating News on my phone' }).click()
  await panel().getByText('Old copy, stopped just now').waitFor()
  assert.ok(await until(async () => (await lookAgain(), phone.getByText('Old copy. It stopped updating').isVisible()), 30_000), JSON.stringify(await status()))
  await api('/api/notes/file', { method: 'PUT', body: JSON.stringify({ path: 'stickies/letter.md', text: 'The second letter\n' }) })
  await api('/api/notes/file', { method: 'PUT', body: JSON.stringify({ path: 'stickies/hours.md', text: 'Opening hours\n\nEvery day\n' }) })
  const sentAt = (await status()).sentAt
  assert.ok(await until(async () => (await status()).sentAt > sentAt, 20_000))
  await lookAgain()
  await phone.getByRole('button', { name: /The first letter/ }).click()
  await phone.locator('.leaf.is-here').getByText('Friday').waitFor()
  await phone.getByText('Old copy, stopped updating').waitFor()
  await phone.goBack()
  await phone.getByRole('button', { name: 'News', exact: true }).click()
  assert.deepEqual(await phone.getByRole('dialog', { name: 'Your boards' }).locator('b').allInnerTexts(), ['Café', 'News'])
  await phone.getByRole('heading', { name: 'Old copies' }).waitFor()
  await phone.keyboard.press('Escape')
  // in the board's menu: what there is to do about it now
  await shut()
  await menu()
  await page.getByRole('menuitem', { name: 'Update on my phone again' }).click()
  assert.ok(await until(async () => (await lookAgain(), phone.getByRole('button', { name: /The second letter/ }).isVisible()), 30_000), JSON.stringify(await status()))
  assert.equal(await phone.getByText('Old copy').count(), 0)
  await menu()
  await page.getByRole('menuitem', { name: 'Stop updating on my phone' }).click()
  assert.ok(await until(async () => (await status()).boards.find(b => b.id === 'news')?.stopped, 30_000))
  await page.getByRole('button', { name: 'Delete the copy' }).click()
  assert.ok(await until(async () => (await status()).boards.every(b => b.id !== 'news'), 30_000), JSON.stringify(await status()))
  assert.equal(fs.readdirSync(path.join(www, 'b')).length, before - 2, 'its note and its list of cards')
  await lookAgain()
  await phone.getByRole('heading', { name: 'Café' }).waitFor()
})

test('boards on the phone: letting go of the server takes everything off it, and the phone says so', needsPython, async () => {
  await addOns()
  await panel().getByRole('button', { name: 'Disconnect' }).click()
  await panel().getByText("Your boards' copies are deleted from the server").waitFor()
  await panel().getByRole('button', { name: 'Disconnect' }).click()
  await panel().getByLabel('Your server, as user@host').waitFor()
  assert.deepEqual(await status(), { host: '' })
  assert.deepEqual(fs.readdirSync(path.join(www, 'b')), [])
  assert.ok(await until(async () => (await api('/api/board')).spaces.every(s => !s.phone)), 'no board is marked any more')
  await shut()
  await menu()
  assert.equal(await page.getByRole('menuitem', { name: /phone/ }).count(), 0)
  await shut()
  assert.equal(await page.locator('.space-switch [aria-label*="phone"]').count(), 0)
  await lookAgain()
  await phone.getByText('No board here yet').waitFor()
})

test('boards on the phone: a server is set up from a window Cockpit opens, and the panel goes on by itself', { skip: needsPython.skip || (process.platform === 'win32' && "Windows has its own ssh, which can't be stood in for") }, async () => {
  // (the window itself is not opened here: test/phone-setup.test.js runs what it runs)
  let opened = 0
  await page.route('**/api/phone/run', r => (opened++, r.fulfill({ json: { ok: true } })))
  await addOns()
  if (!(await panel().count())) await page.getByRole('button', { name: 'Have a server of your own?' }).click()
  await panel().getByLabel('Your server, as user@host').fill('me@203.0.113.7')
  await panel().getByRole('button', { name: 'Connect' }).click()
  await panel().getByText("me@203.0.113.7 doesn't let Cockpit in yet.").waitFor()
  assert.equal(await panel().locator('code').count(), 0, 'nothing to copy unless it is asked for')
  await panel().getByRole('button', { name: 'See what it runs' }).click()
  assert.match(await panel().locator('code').innerText(), /authorized_keys/)
  await panel().getByRole('button', { name: 'Hide what it runs' }).click()
  await panel().getByRole('button', { name: 'Set it up' }).click()
  await panel().getByText('A terminal window is open').waitFor()
  assert.equal(opened, 1)
  // (done there: its script has Cockpit look)
  fs.writeFileSync(path.join(T, 'ssh', 'as'), 'ready')
  await api('/api/phone/check', { method: 'POST', body: '{}' })
  await panel().getByText('Connected to me@203.0.113.7').waitFor()
  await shut()
})

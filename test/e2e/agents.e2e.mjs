// An agent at work on the board, as its tools see it: what it reads of a page and a picture, the picture it's given of the
// board, what it may take back, and Focus. Each of these stopped a real chat (the audit of 1 Jan 2027).
//   npm run build, then: node --test test/e2e/agents.e2e.mjs
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-agents-e2e-'))
const data = path.join(T, 'home', '.cockpit')
const inWebKit = process.env.COCKPIT_E2E_BROWSER === 'webkit'
let base, server, browser, page
const api = (p, init = {}) => fetch(base + p, { ...init, headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json', ...init.headers } }).then(r => r.json())
const agent = (tool, input = {}, chat = 'run-1') => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool, input, agent: 'claude-code', label: `Claude · ${chat}`, chat }) }).then(r => r.output)
const act = (ref, action, args = [], chat) => agent('act', { steps: [{ ref, action, args }] }, chat)
const until = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 100))) {
    const v = await check()
    if (v || Date.now() > end) return v
  }
}

before(async () => {
  const port = await new Promise(r => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => r(port))
    })
  })
  base = `http://127.0.0.1:${port}`
  fs.mkdirSync(data, { recursive: true })
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ extras: { tables: true }, tips: false }))
  fs.writeFileSync(path.join(data, 'board.json'), JSON.stringify({ cards: [], links: [], viewport: { x: 60, y: 90, zoom: 0.8 }, spaces: [{ id: 'main', name: 'Plans', agents: 'shared' }], space: 'main' }))
  server = spawn(process.execPath, [path.join(root, 'server', 'index.js')], { env: { ...process.env, COCKPIT_HOME: path.join(T, 'home'), COCKPIT_DATA: data, COCKPIT_PORT: String(port), COCKPIT_SLIDES_MAKERS: 'none', COCKPIT_FAKE_AGENTS: '1' }, stdio: 'ignore' })
  assert.ok(await until(() => fetch(`${base}/api/health`).then(r => r.ok, () => false), 30_000), 'the server started')
  browser = inWebKit ? await webkit.launch() : await chromium.launch({ channel: process.env.COCKPIT_E2E_CHANNEL || (process.platform === 'linux' ? 'chrome' : 'msedge') })
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  page.setDefaultTimeout(8000)
  await page.goto(base + '/', { timeout: 30_000 })
  await until(async () => Array.isArray(await agent('snapshot')), 15_000)
  fs.writeFileSync(path.join(T, 'live.html'), '<body style="margin:0"><h1>Sales</h1><p id="a">Loading</p><div style="height:60px;background:rgb(255,99,71)"></div><script>document.getElementById("a").textContent = "Drawn by a script: 42"</script>')
  const green = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 400, height: 300 })
    const g = c.getContext('2d')
    g.fillStyle = 'rgb(20,200,90)'
    g.fillRect(0, 0, 400, 300)
    return c.toDataURL('image/png').split(',')[1]
  })
  fs.writeFileSync(path.join(T, 'green.png'), Buffer.from(green, 'base64'))
  for (const [action, args] of [['show', [path.join(T, 'live.html')]], ['show', [path.join(T, 'green.png')]], ['addTable', ['Costs', [['Item', 'Cost'], ['Oven', '320']]]]]) assert.equal((await act('Board', action, args)).ok, true, action)
})
after(async () => {
  await browser?.close()
  server?.kill()
  fs.rmSync(T, { recursive: true, force: true })
})

test('an agent reads what a page shows, not only what is in its file; and a picture has no words to wait for', async () => {
  const read = async ref => (await act(ref, 'read')).steps[0].result
  const live = await until(async () => (r => r.showsNow && r)(await read('live.html')))
  assert.match(live.text, /Loading/)
  assert.match(live.showsNow, /Drawn by a script: 42/)
  const picture = await read('green.png')
  assert.match(picture.text, /A picture/)
  assert.doesNotMatch(picture.text, /still being read/)
})

test("an agent's look at the board has the pictures in it, and each page once", async () => {
  const seen = (await act('Board', 'look', [['live.html', 'green.png']])).steps[0].result
  const png = fs.readFileSync(seen.file).toString('base64')
  const { bands, green } = await page.evaluate(async png => {
    const img = new Image()
    img.src = `data:image/png;base64,${png}`
    await img.decode()
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    const near = (i, r, gr, b) => Math.abs(d[i] - r) + Math.abs(d[i + 1] - gr) + Math.abs(d[i + 2] - b) < 30
    let green = 0
    let bands = 0
    for (let i = 0; i < d.length; i += 4) if (near(i, 20, 200, 90)) green++
    // (down the column with most of the page's red in it: how many times it starts)
    for (let x = 0; x < c.width; x += 8) {
      let n = 0
      for (let y = 0, was = false; y < c.height; y++) {
        const is = near((y * c.width + x) * 4, 255, 99, 71)
        if (is && !was) n++
        was = is
      }
      bands = Math.max(bands, n)
    }
    return { bands, green }
  }, png)
  assert.ok(green > 5000, `the picture's own colour is there (${green} points)`)
  assert.equal(bands, 1, 'the page is drawn once')
})

test('a question an agent asked is its own to take back until it is answered; another waits for Allow', async () => {
  const open = async () => (await api('/api/questions')).map(q => q.question)
  await act('Questions list', 'ask', ['Blue or green?', 'Blue'])
  assert.ok(await until(async () => (await open()).includes('Blue or green?')))
  await until(async () => JSON.stringify(await act('Questions list', 'read')).includes('Blue or green?'))
  assert.equal((await act('Questions list', 'remove', ['Blue or green?'])).ok, true)
  assert.ok(await until(async () => (await open()).length === 0), 'its own goes at once')
  await act('Questions list', 'ask', ['Left or right?'])
  await until(async () => JSON.stringify(await act('Questions list', 'read')).includes('Left or right?'))
  const other = act('Questions list', 'remove', ['Left or right?'], 'run-2')
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  await allow.waitFor()
  assert.deepEqual(await open(), ['Left or right?'])
  await allow.click()
  assert.equal((await other).ok, true)
})

test("an agent's own Focus ends by itself when it works on; the user's is left alone", async () => {
  const focus = async () => (await agent('snapshot')).find(c => c.component === 'board').value.focus
  await act('Board', 'focusOn', [['Costs']])
  assert.ok(await until(async () => (await focus())?.length))
  assert.equal((await act('Board', 'tidy')).ok, true)
  assert.equal(await focus(), undefined)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  await page.locator('.react-flow__node', { hasText: 'Costs' }).first().click({ button: 'right', position: { x: 40, y: 8 } })
  await page.getByRole('menuitem', { name: 'Focus on this card' }).click()
  assert.ok(await until(async () => (await focus())?.length), 'the user put it in Focus')
  await page.waitForTimeout(300)
  const no = await act('Board', 'tidy')
  assert.match(no.error.message, /Focus, which the user turned on/)
  assert.ok((await focus())?.length)
  await act('Board', 'bringBack')
})

test('a group named where a card goes: the answer says what it is and what does work', async () => {
  await act('Board', 'addSection', ['3. Drafts', ['Costs']])
  await until(async () => (await agent('snapshot')).find(c => c.component === 'board').value.sections?.includes('3. Drafts'))
  const no = await act('3. Drafts', 'focus')
  assert.equal(no.ok, false)
  assert.match(no.error.message, /"3\. Drafts" is a group, not a card.*focusOn\(\["3\. Drafts"\]\)/)
  const caption = (await act('green.png', 'setCaption', ['1. The room'])).steps[0].result
  assert.match(caption, /"1\. The room" shows/)
})

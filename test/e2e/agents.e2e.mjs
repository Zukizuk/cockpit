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

const sections = async () => (await agent('snapshot')).find(c => c.component === 'board').value
const card = async label => (await agent('query', { text: label })).find(c => c.component === 'card' && c.label === label)
const sticky = async text => assert.equal((await act('Board', 'addSticky', [text])).ok, true, text)

test('a group made round cards that are put away has them in it', async () => {
  for (const t of ['Alpha note', 'Beta note']) await sticky(t)
  await until(async () => (await card('Alpha note')) && card('Beta note'))
  for (const t of ['Alpha note', 'Beta note']) assert.equal((await act(t, 'tuck')).ok, true)
  await until(async () => (await card('Beta note'))?.value.tucked)
  const made = await act('Board', 'addSection', ['Put away', ['Alpha note', 'Beta note']])
  assert.equal(made.ok, true, JSON.stringify(made))
  const inIt = await until(async () => (await card('Alpha note'))?.value.section === 'Put away' && (await card('Beta note'))?.value.section === 'Put away')
  assert.ok(inIt, `both are in it: ${JSON.stringify([(await card('Alpha note'))?.value, (await card('Beta note'))?.value])}`)
})

test('a group that went with the one it was in is not asked about again, and one that never was says so', async () => {
  for (const t of ['Gamma note', 'Delta note']) await sticky(t)
  await until(async () => (await card('Gamma note')) && card('Delta note'))
  assert.equal((await act('Board', 'addSection', ['Short lived', ['Gamma note', 'Delta note']])).ok, true)
  await until(async () => (await sections()).sections?.includes('Short lived'))
  assert.equal((await act('Board', 'removeSection', ['Short lived', true])).ok, true)
  const began = Date.now()
  const again = await act('Board', 'removeSection', ['Short lived', true])
  assert.equal(again.ok, true, JSON.stringify(again))
  assert.match(JSON.stringify(again), /off the board already/)
  const never = await act('Board', 'removeSection', ['Nobody made this'])
  assert.equal(never.ok, false)
  assert.match(never.error.message, /No section "Nobody made this"/)
  assert.ok(Date.now() - began < 6000, 'neither waited for Allow')
})

test('a table takes its rows as objects, a new title, and a colour for the cells that say a word', async () => {
  const rowsOf = async t => (await act(t, 'read')).steps[0].result
  const made = await act('Board', 'addTable', ['Checks', [{ Name: 'Login', Status: 'Good' }, { Name: 'Export', Status: 'Late', Owner: 'Ann' }]])
  assert.equal(made.ok, true, JSON.stringify(made))
  await until(() => card('Checks'))
  assert.deepEqual((await rowsOf('Checks')).rows, [['Name', 'Status', 'Owner'], ['Login', 'Good', ''], ['Export', 'Late', 'Ann']])
  assert.equal((await act('Checks', 'setRows', [[{ Owner: 'Bo', Name: 'Login', Status: 'Good' }]])).ok, true)
  assert.deepEqual((await rowsOf('Checks')).rows, [['Name', 'Status', 'Owner'], ['Login', 'Good', 'Bo']], 'its columns keep their order')
  const lit = await act('Checks', 'highlight', ['Status', 'Good', 'green'])
  assert.equal(lit.ok, true, JSON.stringify(lit))
  const cols = JSON.stringify((await rowsOf('Checks')).columns)
  assert.match(cols, /Good/)
  assert.match(cols, /green/)
  assert.match((await act('Checks', 'highlight', [{ rows: [1] }, 'green'])).error.message, /highlight\(column, when/)
  assert.match((await act('Checks', 'highlight', ['Status', 'Goood', 'green'])).error.message, /A rule is above/)
  const was = (await card('Checks')).ref
  await act('Checks', 'setCell', [1, 'Owner', was])
  assert.equal((await rowsOf('Checks')).rows[1][2], was, "a cell's words stay as written, like a card's ref or not")
  await act('Checks', 'setCell', [1, 'Owner', 'Bo'])
  assert.equal((await act('Checks', 'rename', ['Release checks'])).ok, true)
  const now = await until(() => card('Release checks'))
  assert.equal(now?.ref, was, 'the same card, by its new name')
  assert.deepEqual((await rowsOf('Release checks')).rows[1], ['Login', 'Good', 'Bo'])
  assert.equal(await until(async () => (await page.locator('.react-flow__node-table', { hasText: 'Release checks' }).count()) === 1), true)
})

test('a page is renamed on the board; a file shown says how it is changed', async () => {
  assert.equal((await act('Board', 'addPage', ['First draft', '<p>Hello</p>'])).ok, true)
  await until(() => card('First draft'))
  const named = await act('First draft', 'rename', ['Second draft'])
  assert.equal(named.ok, true, JSON.stringify(named))
  assert.ok(await until(() => card('Second draft')))
  assert.ok(await until(() => page.locator('.react-flow__node-item', { hasText: 'Second draft' }).count()), 'on the card too')
  fs.writeFileSync(path.join(T, 'plan.md'), '# The plan\n\nOne step.\n')
  assert.equal((await act('Board', 'show', [path.join(T, 'plan.md')])).ok, true)
  const md = await until(async () => (await agent('snapshot')).find(c => c.component === 'card' && /plan/i.test(c.label)))
  const no = await act(md.ref, 'append', ['Another step.'])
  assert.equal(no.ok, false)
  assert.match(no.error.message, /your own file tools/)
})

test("a card's whole title is that card, beside a longer one that holds it", async () => {
  for (const t of ['Launch', 'Launch party list']) await sticky(t)
  await until(async () => (await card('Launch')) && card('Launch party list'))
  const r = await act('Launch', 'comment', ['This one'])
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.match(JSON.stringify((await act((await card('Launch')).ref, 'read')).steps[0].result), /This one/)
})

test('a view moved by a key stays: the board does not go to what an agent just did', async () => {
  const zoom = () => page.evaluate(() => Number(/scale\((.+)\)/.exec(document.querySelector('.react-flow__viewport').style.transform)[1]))
  const made = ['One in a row', 'Two in a row', 'Three in a row', 'Four in a row']
  for (const t of made) await sticky(t)
  await until(() => card(made[3]))
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 450 } })
  await page.keyboard.press('0')
  await page.waitForTimeout(4200) // (the click counts as moving the view for 4 s)
  const r = await agent('act', { steps: made.map(ref => ({ ref, action: 'comment', args: ['Looked at'] })) })
  assert.equal(r.ok, true, JSON.stringify(r))
  // zoomed in with the keys as it ends: what it worked on no longer fits on the screen, and the view stays all the same
  const was = await zoom()
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Control+=')
    await page.waitForTimeout(60)
  }
  await page.waitForTimeout(300)
  const mine = await zoom()
  assert.ok(mine > was, 'zoomed in')
  await page.waitForTimeout(1200)
  assert.equal(await zoom(), mine, 'left where the keys put it')
})

test('a ref from before the page loaded again still means its card, or says what it was', async () => {
  const before = (await agent('snapshot')).filter(c => c.component === 'card')
  assert.ok(before.length > 5)
  await page.reload()
  await until(async () => Array.isArray(await agent('snapshot', {}, 'run-other')) && (await agent('snapshot', {}, 'run-other')).some(c => c.component === 'card'), 15_000)
  await until(async () => (await agent('snapshot', {}, 'run-other')).filter(c => c.component === 'card').length >= before.length)
  const after = new Map((await agent('snapshot', {}, 'run-other')).map(c => [c.ref, c.label]))
  const moved = before.filter(c => after.get(c.ref) !== c.label)
  const some = (moved.length ? moved : before).filter(c => before.filter(b => b.label === c.label).length === 1).slice(0, 5)
  for (const c of some) {
    const r = await act(c.ref, 'comment', [`For ${c.label}`])
    assert.equal(r.ok, true, `${c.ref} ${c.label}: ${JSON.stringify(r)}`)
    assert.match(JSON.stringify((await act(c.label, 'read', [], 'run-other')).steps[0].result), new RegExp(`For ${c.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  }
  console.log(`      ${moved.length} of ${before.length} refs named another card after the reload`)
})

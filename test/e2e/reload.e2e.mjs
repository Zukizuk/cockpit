// Every kind of card survives a reload with its data: made the way an agent makes it, changed the way the user changes
// it, then the page reloaded and the server asked again. What the agent sees before and after must be the same, and
// what the user typed must be in the file. Own throwaway server and board, as board.e2e.mjs. Run after `npm run build`.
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
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-reload-'))
const home = path.join(T, 'home')
const data = path.join(home, '.cockpit')
const port = await freePort()
const base = `http://127.0.0.1:${port}`
const H = { 'X-Cockpit': '1', 'Content-Type': 'application/json' }
let server
let browser
let page

const api = (p, init = {}) => fetch(base + p, { ...init, headers: { ...H, ...(init.headers || {}) } }).then(r => r.json())
const agent = (tool, input = {}) => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool, input, agent: 'claude-code', label: 'Claude · reload' }) })
const act = async steps => {
  const r = await agent('act', { steps })
  assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 400))
  return r.output
}
const until = async (check, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await check().catch(() => false)
    if (v || Date.now() > end) return v
    await new Promise(r => setTimeout(r, 120))
  }
}
/** What an agent sees of each card: kind, name and value, sorted, without what changes by itself (times, ids). */
const strip = v => JSON.parse(JSON.stringify(v ?? null, (k, x) => (/^(at|when|updated|modified|mtime|ts|time|id|ref|seen|ago|selected|inView|onScreen)$/i.test(k) ? undefined : x)))
const seen = async () => {
  const out = (await agent('snapshot')).output
  const cards = (Array.isArray(out) ? out : []).filter(c => c.component === 'card')
  // and each card read in full, as an agent reads one (the overview leaves contents out)
  const read = await agent('act', { steps: cards.map(c => ({ ref: c.label, action: 'read' })) })
  const full = read.output?.steps || []
  return cards
    .map((c, i) => ({ label: c.label, value: strip(c.value), read: strip(full[i]?.result) }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

before(async () => {
  if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) throw new Error('Build the web app first: npm run build')
  fs.mkdirSync(data, { recursive: true })
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ extras: { tables: true }, tips: false }))
  server = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    env: { ...process.env, COCKPIT_HOME: home, COCKPIT_DATA: data, COCKPIT_PORT: String(port), COCKPIT_SLIDES_MAKERS: 'none', COCKPIT_FAKE_AGENTS: '1' },
    stdio: 'ignore',
  })
  assert.ok(await until(() => fetch(`${base}/api/health`).then(r => r.ok), 30000), 'the server started')
  browser = process.env.COCKPIT_E2E_BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: process.env.COCKPIT_E2E_CHANNEL || (process.platform === 'linux' ? 'chrome' : 'msedge') })
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  page.on('pageerror', e => console.log('page error:', e.message))
  await page.addInitScript(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1 })))
  await page.goto(base + '/')
  await page.locator('.react-flow').waitFor()
  await page.waitForTimeout(800)
})

after(async () => {
  await browser?.close()
  server?.kill()
  fs.rmSync(T, { recursive: true, force: true })
})

test('every kind of card an agent makes is the same after a reload', async () => {
  await act([
    { ref: 'Board', action: 'addSticky', args: ['Groceries\n- eggs\n- bread'] },
    { ref: 'Board', action: 'addTable', args: ['Spend', [['Item', 'Cost'], ['Rent', '1200'], ['Food', '300']]] },
    { ref: 'Board', action: 'addStudy', args: ['Capitals', [{ q: 'Capital of Ghana?', a: 'Accra' }, { q: 'Capital of Kenya?', a: 'Nairobi', choices: ['Nairobi', 'Mombasa'] }]] },
    { ref: 'Board', action: 'addDraft', args: [{ to: 'Jane Cooper', subject: 'Friday', body: 'Hi Jane,\n\nAre we still on for Friday?' }] },
    { ref: 'Board', action: 'addPage', args: ['Hello page', '<h1>Hello</h1><p>A page.</p>'] },
  ])
  await act([{ ref: 'Spend', action: 'makeChart', args: ['A1:B3', 'bar'] }])
  await act([{ ref: 'Board', action: 'drawLayout', args: [{ kind: 'flow', title: 'Order flow', steps: ['Order', 'Pay', 'Ship'] }] }])
  await act([{ ref: 'Board', action: 'addSection', args: ['Kept together', ['Groceries', 'Spend']] }])
  await act([{ ref: 'Board', action: 'tour', args: ['Quick look', [{ card: 'Groceries', say: 'The list.' }, { card: 'Spend', say: 'The money.' }]] }])
  await page.locator('.tour-panel').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1500)
  const before = await seen()
  assert.ok(before.length >= 8, `the cards are there: ${JSON.stringify(before.map(c => c.label))}`)
  await page.reload()
  await page.locator('.react-flow').waitFor()
  await page.waitForTimeout(1500)
  const now = await seen()
  assert.deepEqual(now, before, 'what an agent sees is the same after a reload')
  console.log('cards checked:', before.map(c => c.label).join(', '))
})

test('what the user types in a sticky note and a table cell is kept through a reload', async () => {
  const notes = path.join(home, 'Documents', 'Cockpit')
  const cards = (await api('/api/board')).cards
  const sticky = cards.find(c => c.type === 'note' && fs.existsSync(path.join(notes, c.ref)) && fs.readFileSync(path.join(notes, c.ref), 'utf8').startsWith('Groceries'))
  const table = cards.find(c => c.type === 'table')
  assert.ok(sticky && table, 'the sticky note and the table')
  const card = page.locator(`.react-flow__node[data-id="${sticky.id}"]`)
  // (a card's contents are drawn only while it's in view: brought into view first, as the user would scroll to it)
  await act([{ ref: 'Groceries', action: 'focus' }])
  // a sticky note shows its words drawn; a click on them opens the editor where it was clicked
  await card.getByText('bread').click()
  await card.locator('.cm-content').waitFor()
  await card.locator('.cm-content').click()
  assert.ok(await until(() => card.locator('.cm-content').evaluate(el => el === document.activeElement)), 'the cursor in the note')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n- milk')
  await page.keyboard.press('Escape')
  // a cell: Food's cost (row 2, column 1), as the user types it
  await act([{ ref: 'Spend', action: 'focus' }])
  const cell = page.locator(`.react-flow__node[data-id="${table.id}"] input[data-cell="2:1"]`)
  await cell.waitFor()
  await cell.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('320')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1500)
  await page.reload()
  await page.locator('.react-flow').waitFor()
  assert.ok(await until(async () => fs.readFileSync(path.join(notes, sticky.ref), 'utf8').includes('- milk')), 'the note file has milk in it')
  await act([{ ref: 'Groceries', action: 'focus' }])
  assert.ok(await until(async () => (await page.locator(`.react-flow__node[data-id="${sticky.id}"]`, { hasText: 'milk' }).count()) > 0), 'and the card shows it after the reload')
  await act([{ ref: 'Spend', action: 'focus' }])
  assert.ok(await until(async () => (await page.locator(`.react-flow__node[data-id="${table.id}"] input[data-cell="2:1"]`).inputValue()) === '320'), 'the cell kept 320 through the reload')
})

test('what an agent adds while Cockpit is closed is on the board when it opens', async () => {
  await page.goto('about:blank')
  const kept = (await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Made while closed', [['Step', 'Done'], ['Pack', ''], ['Label', '']]] }, { ref: 'Board', action: 'addSticky', args: ['Left for you'] }] })).output
  assert.match(kept?.waiting || '', /NOT on the board yet/, JSON.stringify(kept))
  const edit = (await agent('act', { steps: [{ ref: 'Made while closed', action: 'setCell', args: ['Pack', 'Done', 'yes'] }] })).output
  assert.match(edit?.waiting || '', /NOT on the board yet/, JSON.stringify(edit))
  await page.goto(base + '/')
  await page.locator('.react-flow').waitFor()
  assert.ok(await until(async () => (await page.locator('.react-flow__node', { hasText: 'Left for you' }).count()) === 1, 15000), 'the sticky note is there')
  const r = await agent('act', { steps: [{ ref: 'Made while closed', action: 'read' }] })
  assert.match(r.output.earlierCalls || '', /your waiting changes went in/, JSON.stringify(r).slice(0, 400))
  assert.ok(r.output.steps?.[0], JSON.stringify(r).slice(0, 700))
  assert.deepEqual(r.output.steps[0].result.rows, [['Step', 'Done'], ['Pack', 'yes'], ['Label', '']])
})

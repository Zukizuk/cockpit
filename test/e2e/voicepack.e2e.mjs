// Settings > Voice and the voice pack, with the server's answers played back (/api/voice-pack and /api/tour-audio
// stubbed in the page, so nothing 119 MB is downloaded): Download shows its progress and Cancel, a stopped download
// carries on, a ready pack can be removed (after a second press) and its tour audio cleared, and the dialog's sections
// are grouped. Own throwaway server, as board.e2e.mjs. Run after `npm run build`.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-voicepack-'))
const home = path.join(T, 'home')
const data = path.join(home, '.cockpit')
const port = 5260 + Math.floor(Math.random() * 40)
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

const SIZE = 119273859
/** A quarter of a second of silence, as a clip (16-bit at 24 kHz). */
const SILENCE = (() => {
  const n = 6000
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0, 'ascii')
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8, 'ascii')
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(24000, 24)
  b.writeUInt32LE(48000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii')
  b.writeUInt32LE(n * 2, 40)
  return b
})()
const VOICES = [
  { id: 'af_heart', name: 'Heart', accent: 'US', gender: 'woman' },
  { id: 'bm_george', name: 'George', accent: 'UK', gender: 'man' },
]

async function stubbedPage() {
  const ctl = {
    calls: [],
    clips: { bytes: 3.4e6, clips: 42, cap: 150 * 1048576 },
    state: { id: 'kokoro-82m-q8-2', size: SIZE, voices: VOICES, state: 'none', onDisk: 0 },
    set(s) {
      this.state = { id: this.state.id, size: SIZE, voices: VOICES, onDisk: this.state.onDisk, ...s }
    },
  }
  const context = await browser.newContext({ viewport: { width: 1300, height: 860 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('close', () => void context.close().catch(() => {}))
  page.on('pageerror', e => console.log('page error:', e.message))
  await page.route(/\/api\/voice-pack(\/|$)/, async route => {
    const url = new URL(route.request().url())
    const what = url.pathname.split('/')[3] || ''
    if (what) ctl.calls.push(what)
    if (what === 'download') ctl.set({ state: 'downloading', progress: { received: 45e6, total: SIZE, file: 'kokoro/onnx/model_quantized.onnx', attempt: 2 } })
    if (what === 'cancel') ctl.set({ state: 'none', onDisk: 45e6 })
    if (what === 'remove') ctl.set({ state: 'none', onDisk: 0 })
    return route.fulfill({ json: ctl.state })
  })
  await page.route(/\/api\/tour-audio(\/|$)/, async route => {
    const url = new URL(route.request().url())
    const what = url.pathname.split('/')[3] || ''
    if (what === 'clear') {
      ctl.calls.push('clear')
      ctl.clips = { ...ctl.clips, bytes: 0, clips: 0 }
    }
    // Cockpit's Kokoro, played back: nothing is made until allMade, then every sentence asked about is
    const maker = { state: ctl.allMade ? 'idle' : 'making', queued: ctl.allMade ? 0 : 3, speed: 0.7, measured: true }
    if (what === 'make' || what === 'progress') {
      const texts = route.request().postDataJSON()?.texts ?? []
      if (what === 'make') ctl.calls.push(`make${route.request().postDataJSON()?.first ? ' first' : ''}`)
      return route.fulfill({ json: { keys: texts.map((_, i) => `${i}`.padStart(32, 'a')), ready: ctl.allMade ? texts.length : 0, total: texts.length, left: ctl.allMade ? 0 : 130, maker } })
    }
    if (what === 'say') return ctl.allMade ? route.fulfill({ json: { key: 'b'.repeat(32) } }) : route.fulfill({ status: 400, json: { error: 'not yet' } })
    if (/^[0-9a-f]{32}$/.test(what)) return route.fulfill({ body: SILENCE, contentType: 'audio/wav' })
    return route.fulfill({ json: ctl.clips })
  })
  await page.goto(base + '/')
  await page.locator('.react-flow').waitFor()
  const stubbed = await page.evaluate(() => fetch('/api/voice-pack').then(r => r.json()).then(s => s.voices?.length, () => 0))
  if (stubbed !== 2) {
    await page.close()
    return null
  }
  return { page, ctl }
}
const NOT_STUBBED = "this browser lets the page's own /api/voice-pack answer past page.route"

async function openSettings(page, section) {
  const dock = page.getByRole('button', { name: /^Settings/ }).first()
  if (await dock.isVisible().catch(() => false)) await dock.click()
  else {
    await page.getByRole('button', { name: 'More' }).first().click()
    await page.getByRole('menuitem', { name: /^Settings/ }).click()
  }
  if (section) await page.locator('.settings-tab', { hasText: section }).click()
}

test('Settings > Voice: the voice pack downloads with progress, cancels keeping what came, carries on, and comes off again', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  await openSettings(page, 'Voice')
  const download = page.getByRole('button', { name: 'Download (119.3 MB)' })
  await download.waitFor()
  await page.getByText('Tours speak').waitFor()
  await download.click()
  await page.getByRole('progressbar', { name: 'Voice pack download' }).waitFor()
  await page.getByText('45 of 119.3 MB · connection dropped, trying again (try 2)').waitFor()
  await page.getByRole('button', { name: 'Cancel' }).click()
  // what came is kept: the next press carries on, or it can be removed
  const carry = page.getByRole('button', { name: 'Carry on (45 of 119.3 MB here)' })
  await carry.waitFor()
  await page.getByRole('button', { name: 'Remove what came' }).waitFor()
  await carry.click()
  await page.getByRole('progressbar', { name: 'Voice pack download' }).waitFor()
  // done: tours speak in the pack's voice from now on
  ctl.set({ state: 'ready', onDisk: SIZE })
  await page.getByText('The voice pack is on this computer').waitFor({ timeout: 4000 })
  assert.equal(await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('cockpit.tour.voice') || '{}').voice === 'kokoro:af_heart')), true, 'the pack voice is picked')
  await page.getByText('3.4 MB, 42 sentences').waitFor()
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByText('Nothing made yet').waitFor()
  // Remove asks once more, and Keep it leaves it
  await page.getByRole('button', { name: 'Remove the voice pack' }).click()
  await page.getByRole('button', { name: 'Keep it' }).click()
  assert.equal(ctl.calls.includes('remove'), false)
  await page.getByRole('button', { name: 'Remove the voice pack' }).click()
  await page.getByRole('button', { name: 'Remove 119.3 MB' }).click()
  await download.waitFor()
  assert.deepEqual(ctl.calls.filter(c => !c.startsWith('make')), ['download', 'cancel', 'download', 'clear', 'remove'])
  await page.close()
})

test('Settings: wider, sections with icons, Board settings grouped (Look, Working), tours under Voice', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page } = stub
  await openSettings(page)
  const box = await page.locator('.settings').boundingBox()
  assert.ok(box && box.width >= 860 && box.height >= 660, `roomy (${box?.width}×${box?.height})`)
  assert.equal(await page.locator('.settings-tab svg').count(), await page.locator('.settings-tab').count(), 'every section has its icon')
  assert.deepEqual(await page.locator('.settings h4').allTextContents(), ['Look', 'Working'])
  assert.equal(await page.getByText('Tours speak').count(), 0, 'not under Board')
  await page.locator('.settings-tab', { hasText: 'Voice' }).click()
  assert.deepEqual(await page.locator('.settings h4').allTextContents(), ['Tours', 'Voice pack'])
  await page.close()
})

test("a tour in the voice pack's voice: the offer says how far its audio is and can wait for it, starting by itself; paused, Next stays paused; sound has its own button", async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  ctl.set({ state: 'ready', onDisk: SIZE })
  await page.reload()
  await page.locator('.react-flow').waitFor()
  const agent = steps => fetch(`${base}/api/agent/call`, { method: 'POST', headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: 'act', input: { steps }, agent: 'claude-code', label: 'Claude · e2e' }) }).then(r => r.json())
  const made = await agent([
    { ref: 'Board', action: 'addSticky', args: ['Voice stop one'] },
    { ref: 'Board', action: 'addSticky', args: ['Voice stop two'] },
    { ref: 'Board', action: 'tour', args: ['Voice tour e2e', [{ cards: ['Voice stop one'], say: 'The first stop. It has two sentences.' }, { cards: ['Voice stop two'], say: 'The second stop.' }]] },
  ])
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const panel = page.locator('.tour-panel')
  await panel.locator('.tour-audio').getByText(/0 of 3 sentences made/).waitFor()
  await panel.getByRole('button', { name: 'Start now' }).waitFor()
  // the card says it too, with Make it first
  const card = page.locator('.react-flow__node', { hasText: 'Voice tour e2e' })
  await card.getByText(/Making Heart's audio: 0 of 3/).waitFor()
  assert.equal(await card.getByRole('button', { name: 'Make it first' }).count(), 1)
  assert.ok(ctl.calls.includes('make first'), 'the offered tour is asked for first')
  assert.match(await panel.locator('.tour-audio').innerText(), /about 2 min more/)
  // wait for it: it starts by itself once the audio is made
  await panel.getByRole('button', { name: 'Start when ready' }).click()
  await panel.getByText(/Starts by itself/).waitFor()
  ctl.allMade = true
  await page.locator('.tour-panel:not(.tour-offer)').waitFor({ timeout: 10000 })
  await card.getByText("Audio ready in Heart's voice").waitFor({ timeout: 8000 })
  // paused, Next goes on and stays paused (nothing said, nothing timed)
  const play = panel.locator('.tour-btn.is-play')
  await page.keyboard.press('p')
  assert.equal(await play.getAttribute('aria-label'), 'Play (P)')
  await page.keyboard.press('ArrowRight')
  await panel.locator('.tour-count', { hasText: '2 of 2' }).waitFor()
  await page.waitForTimeout(1500)
  assert.equal(await play.getAttribute('aria-label'), 'Play (P)', 'still paused')
  assert.equal(await panel.locator('.tour-timer').count(), 0, 'nothing timed')
  // sound: a button of its own, not in the voice menu
  const sound = panel.locator('.tour-sound')
  assert.equal(await sound.getAttribute('aria-label'), 'Sound off (M)')
  await sound.click()
  assert.equal(await sound.getAttribute('aria-label'), 'Sound on (M)')
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('cockpit.tour.voice') || '{}').on), false)
  await sound.click()
  // a click on the board that only closes the voice menu leaves the tour playing
  await page.keyboard.press('p')
  assert.equal(await play.getAttribute('aria-label'), 'Pause (P)')
  await panel.getByRole('button', { name: 'Voice and speed' }).click()
  await page.getByRole('menu').waitFor()
  await page.mouse.click(300, 400)
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  assert.equal(await play.getAttribute('aria-label'), 'Pause (P)', 'still playing')
  await page.keyboard.press('Escape')
  await page.close()
})

test('Settings > Voice: an earlier voice pack offers the update; the pack says what its maker is doing, or why it will not start; a computer it has no engine for gets no Download', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  ctl.set({ state: 'none', older: true, onDisk: 116e6 })
  await openSettings(page, 'Voice')
  await page.getByText('A faster voice pack is out').waitFor()
  await page.getByRole('button', { name: 'Update (119.3 MB)' }).waitFor()
  await page.getByRole('button', { name: 'Remove the old voice pack' }).waitFor()
  ctl.set({ state: 'ready', onDisk: SIZE, maker: { state: 'making', queued: 7, speed: 0.7, measured: true } })
  await page.reload()
  await page.locator('.react-flow').waitFor()
  await openSettings(page, 'Voice')
  await page.getByText(/Making tour audio: 7 sentences to go/).waitFor()
  ctl.set({ state: 'ready', onDisk: SIZE, maker: { state: 'failed', error: "Kokoro won't start on this computer: no engine", queued: 0, speed: 0.6, measured: false } })
  await page.getByText(/no engine\. Tours use the system's voice/).waitFor({ timeout: 8000 })
  ctl.set({ state: 'none', supported: false, onDisk: 0 })
  await page.reload()
  await page.locator('.react-flow').waitFor()
  await openSettings(page, 'Voice')
  await page.getByText(/no engine for this computer's processor/).waitFor()
  assert.equal(await page.getByRole('button', { name: /^Download/ }).count(), 0)
  await page.close()
})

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
import { freePort } from '../free-port.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-voicepack-'))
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

const SIZE = 119273859
/** Silence as a clip (16-bit at 24 kHz): a quarter of a second unless said. */
const silence = (n = 6000) => {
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
}
const SILENCE = silence()
// COCKPIT_FEATURE_SHOTS=<folder>: one picture of a feature at work, named for it (to show the person what was built)
const featureShot = async (page, name, el) => {
  const dir = process.env.COCKPIT_FEATURE_SHOTS
  if (!dir) return
  fs.mkdirSync(dir, { recursive: true })
  await page.waitForTimeout(400)
  await (el ?? page).screenshot({ path: path.join(dir, `${name}.png`) }).catch(e => console.log('no feature shot:', e.message))
}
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
    // Stop: nothing waits any more; Try again: the natural voice starts again
    if (what === 'stop') {
      ctl.calls.push('stop')
      ctl.asked = false
    }
    if (what === 'retry') {
      ctl.calls.push('retry')
      ctl.set({ ...ctl.state, maker: { state: 'idle', queued: 0 } })
    }
    if (what === 'clear') {
      ctl.calls.push('clear')
      ctl.clips = { ...ctl.clips, bytes: 0, clips: 0 }
    }
    // Cockpit's Kokoro, played back: nothing is made until asked for, nor ready until allMade, then every sentence is
    const maker = { state: ctl.allMade ? 'idle' : ctl.asked ? 'making' : 'off', queued: ctl.allMade || !ctl.asked ? 0 : 3, speed: 0.7, measured: true }
    if (what === 'make' || what === 'progress') {
      const texts = route.request().postDataJSON()?.texts ?? []
      if (what === 'make') {
        ctl.calls.push(`make${route.request().postDataJSON()?.first ? ' first' : ''}`)
        ctl.asked = true
      }
      // (madeIn: made in that voice only)
      const all = ctl.allMade && (!ctl.madeIn || route.request().postDataJSON()?.voice === ctl.madeIn)
      // (slow: how far another voice is takes a moment to come)
      if (ctl.madeIn && !all) await new Promise(r => setTimeout(r, 700))
      return route.fulfill({ json: { keys: texts.map((_, i) => `${i}`.padStart(32, 'a')), ready: all ? texts.length : 0, total: texts.length, queued: ctl.allMade || !ctl.asked ? 0 : texts.length, left: ctl.allMade ? 0 : 130, maker } })
    }
    if (what === 'all') {
      if (route.request().method() === 'POST') {
        ctl.calls.push('all')
        ctl.asked = true
      }
      return route.fulfill({ json: { voice: ctl.voice ?? '', ahead: !!ctl.ahead, tours: 1, ready: ctl.allMade ? 1 : 0, sentences: ctl.allMade ? 0 : 3, queued: ctl.allMade || !ctl.asked ? 0 : 3, left: ctl.allMade ? 0 : 130, maker } })
    }
    if (what === 'say') ctl.calls.push(`say ${route.request().postDataJSON()?.voice}`)
    if (what === 'say') return ctl.allMade ? route.fulfill({ json: { key: 'b'.repeat(32) } }) : route.fulfill({ status: 400, json: { error: 'not yet' } })
    if (what === 'join') {
      ctl.calls.push('join')
      return ctl.allMade ? route.fulfill({ body: SILENCE, contentType: 'audio/wav' }) : route.fulfill({ status: 400, json: { error: 'not made yet' } })
    }
    if (/^[0-9a-f]{32}$/.test(what)) return route.fulfill({ body: ctl.long ? silence(36000) : SILENCE, contentType: 'audio/wav' })
    return route.fulfill({ json: ctl.clips })
  })
  // (the voice tours speak in, and whether they're made ahead, go on to Cockpit: kept here to look at)
  await page.route(/\/api\/config$/, async route => {
    const tv = route.request().method() === 'POST' ? route.request().postDataJSON()?.tourVoice : null
    if (tv) {
      ctl.calls.push(`config ${JSON.stringify(tv)}`)
      if ('ahead' in tv) ctl.ahead = tv.ahead
      if ('voice' in tv) ctl.voice = tv.voice
      return route.fulfill({ json: {} })
    }
    return route.continue()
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
  const download = page.getByRole('button', { name: 'Get natural voices (119.3 MB)' })
  await download.waitFor()
  await page.getByText('Tours speak').waitFor()
  await download.click()
  await page.getByRole('progressbar', { name: 'Natural voices download' }).waitFor()
  await page.getByText('45 of 119.3 MB · connection dropped, trying again (try 2)').waitFor()
  await page.getByRole('button', { name: 'Cancel' }).click()
  // what came is kept: the next press carries on, or it can be removed
  const carry = page.getByRole('button', { name: 'Carry on (45 of 119.3 MB here)' })
  await carry.waitFor()
  await page.getByRole('button', { name: 'Remove what came' }).waitFor()
  await carry.click()
  await page.getByRole('progressbar', { name: 'Natural voices download' }).waitFor()
  // done: tours speak in the pack's voice from now on
  ctl.set({ state: 'ready', onDisk: SIZE })
  await page.getByText('Natural voices are on this computer').waitFor({ timeout: 4000 })
  assert.equal(await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('cockpit.tour.voice') || '{}').voice === 'kokoro:af_heart')), true, 'the pack voice is picked')
  await page.getByText('3.4 MB, 42 sentences').waitFor()
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByText('Nothing made yet').waitFor()
  // Remove asks once more, and Keep it leaves it
  await page.getByRole('button', { name: 'Remove the natural voices' }).click()
  await page.getByRole('button', { name: 'Keep them' }).click()
  assert.equal(ctl.calls.includes('remove'), false)
  await page.getByRole('button', { name: 'Remove the natural voices' }).click()
  await page.getByRole('button', { name: 'Remove 119.3 MB' }).click()
  await download.waitFor()
  assert.deepEqual(ctl.calls.filter(c => !c.startsWith('make') && !c.startsWith('config') && !c.startsWith('say')), ['download', 'cancel', 'download', 'clear', 'remove'])
  await page.close()
})

test('Settings: wider, sections with icons, Board settings grouped (Look, Working), tours under Voice', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page } = stub
  await openSettings(page)
  // (measured once it has opened: it zooms in from a little smaller)
  let box = null
  for (let i = 0; i < 20 && !(box && box.width >= 860 && box.height >= 660); i++) box = (await page.waitForTimeout(50), await page.locator('.settings').boundingBox())
  assert.ok(box && box.width >= 860 && box.height >= 660, `roomy (${box?.width}×${box?.height})`)
  assert.equal(await page.locator('.settings-tab svg').count(), await page.locator('.settings-tab').count(), 'every section has its icon')
  assert.deepEqual(await page.locator('.settings h4').allTextContents(), ['Look', 'Working'])
  assert.equal(await page.getByText('Tours speak').count(), 0, 'not under Board')
  await page.locator('.settings-tab', { hasText: 'Voice' }).click()
  assert.deepEqual(await page.locator('.settings h4').allTextContents(), ['Tours', 'Natural voices'])
  await page.close()
})

test("a tour in a natural voice: nothing made until asked; its card says so and holds sound, voice and speed; the offer can wait for its audio, starting by itself; paused, Next stays paused; sound has its own button", async t => {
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
  await panel.locator('.tour-audio').getByText(/not made yet \(about 2 min\)/).waitFor()
  await panel.getByRole('button', { name: 'Start now' }).waitFor()
  // the card says it too, with Make its audio; nothing is made by itself
  const card = page.locator('.react-flow__node', { hasText: 'Voice tour e2e' })
  await card.getByText(/Audio in the Heart voice not made yet/).waitFor()
  assert.equal(await card.getByRole('button', { name: 'Make its audio' }).count(), 1)
  assert.ok(!ctl.calls.some(c => c.startsWith('make')), 'nothing asked for by itself')
  // Cockpit is told which voice tours speak in
  for (let i = 0; i < 60 && !ctl.calls.includes('config {"voice":"af_heart"}'); i++) await page.waitForTimeout(50)
  assert.ok(ctl.calls.includes('config {"voice":"af_heart"}'), ctl.calls.join(', '))
  // its menu: start from a stop, sound, voice (one for every tour, with the one picked checked), speed
  await card.locator('.tour-play').click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  await menu.getByRole('menuitem', { name: 'Turn sound off' }).waitFor()
  await menu.getByRole('menuitem', { name: 'Start from a stop' }).waitFor()
  await menu.getByRole('menuitem', { name: 'Voice' }).hover()
  await page.getByText('Natural voices', { exact: true }).waitFor()
  await page.getByRole('menuitem', { name: 'George (UK)' }).waitFor()
  await menu.getByRole('menuitem', { name: 'Speed' }).click()
  await page.getByRole('menuitem', { name: '1.15×' }).click()
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('cockpit.tour.voice') || '{}').rate), 1.15)
  // wait for it: its audio is asked for first, and it starts by itself once made
  await panel.getByRole('button', { name: 'Start when ready' }).click()
  await panel.getByText(/Starts by itself/).waitFor()
  assert.ok(ctl.calls.includes('make first'), 'the tour waited for is asked for first')
  await card.getByText(/Making the audio in the Heart voice: 0 of 3/).waitFor()
  assert.equal(await card.getByRole('button', { name: 'Make it first' }).count(), 1)
  // (where there's room for its card can be under the tour's panel, top right: the board scrolled clear of it first)
  const under = async () => {
    const c = await card.boundingBox()
    return c.x + c.width + 20 - (await panel.boundingBox()).x
  }
  await page.mouse.move(650, 700)
  for (let i = 0; i < 8 && (await under()) > 0; i++) {
    await page.mouse.wheel(await under(), 0)
    await page.waitForTimeout(150)
  }
  // Stop: making stops (what is made stays), and Make its audio goes on from there
  await card.getByRole('button', { name: 'Stop', exact: true }).click()
  for (let i = 0; i < 60 && !ctl.calls.includes('stop'); i++) await page.waitForTimeout(50)
  assert.ok(ctl.calls.includes('stop'), ctl.calls.join(', '))
  await card.getByText(/Audio in the Heart voice not made yet/).waitFor()
  await card.getByRole('button', { name: 'Make its audio' }).click()
  await card.getByText(/Making the audio in the Heart voice: 0 of 3/).waitFor()
  ctl.allMade = true
  await page.locator('.tour-panel:not(.tour-offer)').waitFor({ timeout: 10000 })
  await card.getByText('Audio ready in the Heart voice').waitFor({ timeout: 8000 })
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
  // another voice picked in the middle, its audio not made: the system's voice goes on, and Kokoro isn't asked to make
  // each sentence as it is said (the first voice's audio, all made, was taken for the new one's)
  ctl.madeIn = 'af_heart'
  await panel.getByRole('button', { name: 'Voice and speed' }).click()
  await page.getByRole('menuitem', { name: /George/ }).or(page.getByRole('menuitemradio', { name: /George/ })).first().click()
  await page.waitForTimeout(2500)
  assert.ok(!ctl.calls.includes('say bm_george'), ctl.calls.filter(c => c.startsWith('say')).join(', '))
  await page.keyboard.press('Escape')
  await page.close()
})

test('the natural voice failed: the card says so, which voice speaks instead and why, and Try again starts it again', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  ctl.set({ state: 'ready', onDisk: SIZE, maker: { state: 'failed', error: 'The natural voice took too long to start' } })
  await page.reload()
  await page.locator('.react-flow').waitFor()
  const agent = steps => fetch(`${base}/api/agent/call`, { method: 'POST', headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: 'act', input: { steps }, agent: 'claude-code', label: 'Claude · e2e' }) }).then(r => r.json())
  const made = await agent([{ ref: 'Board', action: 'explainAloud', args: ['Voice failed e2e', [{ title: 'One', say: 'A sentence to hear.' }]] }])
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const card = page.locator('.react-flow__node', { hasText: 'Voice failed e2e' })
  await card.getByText(/The natural voice stopped, so .+ \(system voice\) speaks for now/).waitFor()
  await featureShot(page, 'voice-failed-try-again', card)
  await card.getByRole('button', { name: 'Try again' }).click()
  for (let i = 0; i < 60 && !ctl.calls.includes('retry'); i++) await page.waitForTimeout(50)
  assert.ok(ctl.calls.includes('retry'), ctl.calls.join(', '))
  await card.getByText(/The natural voice stopped/).waitFor({ state: 'hidden', timeout: 8000 })
  await page.close()
})

test('an explanation to listen to: Claude makes it in parts and its audio is asked for; Listen waits for it, then says it part by part with the sentence lit; Save as audio file gives one file; Claude reads it back', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  ctl.set({ state: 'ready', onDisk: SIZE })
  ctl.long = true
  await page.reload()
  await page.locator('.react-flow').waitFor()
  const agent = steps => fetch(`${base}/api/agent/call`, { method: 'POST', headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: 'act', input: { steps }, agent: 'claude-code', label: 'Claude · e2e' }) }).then(r => r.json())
  // (heard, not read: a list is refused)
  const refused = await agent([{ ref: 'Board', action: 'explainAloud', args: ['Listen e2e', [{ title: 'A list', say: '- one\n- two' }]] }])
  assert.match(JSON.stringify(refused.output), /plain sentences/)
  const made = await agent([
    { ref: 'Board', action: 'explainAloud', args: ['How tour audio is made e2e', [{ title: 'The idea', say: 'Tours speak in a natural voice. Cockpit makes it.' }, { title: 'What happens', say: 'Each sentence is made once. Then it is kept.' }]] },
  ])
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const card = page.locator('.react-flow__node', { hasText: 'How tour audio is made e2e' })
  await card.getByText('2 parts · about 1 min · by Claude').waitFor()
  await card.locator('.listen-part', { hasText: 'What happens' }).getByText('Then it is kept.').waitFor()
  // made to be heard: its audio asked for at once, first
  for (let i = 0; i < 60 && !ctl.calls.includes('make first'); i++) await page.waitForTimeout(50)
  assert.ok(ctl.calls.includes('make first'), ctl.calls.join(', '))
  await card.getByText(/Making the audio in the Heart voice: 0 of 4/).waitFor()
  // Listen before it is made: it waits, then plays by itself
  await card.locator('.tour-play').click()
  await card.locator('.tour-play', { hasText: 'Plays when its audio is made · 0 of 4' }).waitFor()
  // the making stopped: it no longer waits (made some other day, it would start speaking by itself)
  await page.evaluate(() => fetch('/api/tour-audio/stop', { method: 'POST' }))
  await card.locator('.tour-play', { hasText: /^Listen$/ }).waitFor({ timeout: 8000 })
  await card.locator('.tour-play').click()
  await card.locator('.tour-play', { hasText: 'Plays when its audio is made · 0 of 4' }).waitFor()
  ctl.allMade = true
  await card.locator('.tour-play', { hasText: 'Pause · part 1 of 2' }).waitFor({ timeout: 10000 })
  await card.locator('.listen-line.is-now', { hasText: 'Tours speak in a natural voice.' }).waitFor()
  await card.locator('.listen-line.is-now', { hasText: 'Cockpit makes it.' }).waitFor({ timeout: 6000 })
  await card.locator('.tour-play', { hasText: 'Pause · part 2 of 2' }).waitFor({ timeout: 8000 })
  // paused, it goes on from where it was
  await card.locator('.tour-play').click()
  await card.locator('.tour-play', { hasText: 'Go on listening' }).waitFor()
  // after a reload too, its place is there to go on from
  await page.reload()
  await card.locator('.tour-play', { hasText: 'Go on listening' }).waitFor()
  // a sentence clicked plays from there
  await card.getByText('Then it is kept.').click()
  await card.locator('.listen-line.is-now', { hasText: 'Then it is kept.' }).waitFor()
  await card.locator('.tour-play', { hasText: /^Listen$/ }).waitFor({ timeout: 8000 })
  // one file, to take away
  await card.locator('.tour-play').click({ button: 'right' })
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Save as audio file' }).click()])
  assert.equal(file.suggestedFilename(), 'How tour audio is made e2e.wav')
  assert.ok(ctl.calls.includes('join'))
  // Claude reads what it says
  const read = await agent([{ ref: 'How tour audio is made e2e', action: 'read' }])
  assert.match(JSON.stringify(read.output), /The idea: Tours speak in a natural voice/)
  await page.close()
})

test('Settings > Voice: an earlier pack is replaced by itself (no Update to press); Make all now and Make tour audio ahead; what the maker is doing, or why it will not start; no engine: nothing to get', async t => {
  const stub = await stubbedPage()
  if (!stub) return t.skip(NOT_STUBBED)
  const { page, ctl } = stub
  ctl.set({ state: 'none', older: true, onDisk: 116e6 })
  await openSettings(page, 'Voice')
  await page.getByText('Getting the new natural voices…').waitFor()
  await page.getByText(/Cockpit is getting a newer, faster copy by itself/).waitFor()
  assert.equal(await page.getByRole('button', { name: /^Update \(/ }).count(), 0)
  // it comes while Settings is open: the voice picked before, and sound off, stay as they were
  const mine = { on: false, rate: 1, voice: 'kokoro:bm_george' }
  await page.evaluate(v => localStorage.setItem('cockpit.tour.voice', JSON.stringify(v)), mine)
  await page.reload()
  await page.locator('.react-flow').waitFor()
  ctl.set({ state: 'downloading', older: true, progress: { received: 45e6, total: SIZE, file: 'kokoro/onnx/model_quantized.onnx', attempt: 1 } })
  await openSettings(page, 'Voice')
  await page.getByRole('progressbar', { name: 'Natural voices download' }).waitFor()
  ctl.set({ state: 'ready', onDisk: SIZE })
  await page.getByText('Natural voices are on this computer').waitFor({ timeout: 8000 })
  await page.waitForTimeout(500)
  assert.deepEqual(await page.evaluate(() => (({ on, voice }) => ({ on, voice }))(JSON.parse(localStorage.getItem('cockpit.tour.voice')))), { on: false, voice: 'kokoro:bm_george' }, 'nothing picked was changed')
  await page.evaluate(() => localStorage.removeItem('cockpit.tour.voice'))
  await page.reload()
  await page.locator('.react-flow').waitFor()
  await openSettings(page, 'Voice')
  // every tour on every board: Make all now; and made by itself only when turned on
  await page.getByText(/0 of 1 tours ready\. 3 sentences to make, about 2 min/).waitFor()
  await page.getByRole('button', { name: 'Make all now' }).click()
  assert.ok(ctl.calls.includes('all'))
  await page.getByText(/Making the rest: 3 sentences/).waitFor()
  const ahead = page.locator('.settings-row', { hasText: 'Make tour audio ahead' })
  assert.equal(await ahead.getByRole('radio', { name: 'Off' }).getAttribute('aria-checked'), 'true', 'off by default')
  await ahead.getByRole('radio', { name: 'On' }).click()
  for (let i = 0; i < 40 && !ctl.calls.includes('config {"ahead":true}'); i++) await page.waitForTimeout(50)
  assert.ok(ctl.calls.includes('config {"ahead":true}'), ctl.calls.join(', '))
  await ahead.locator('[aria-checked="true"]', { hasText: 'On' }).waitFor()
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
  assert.equal(await page.getByRole('button', { name: /^Get natural voices/ }).count(), 0)
  await page.close()
})

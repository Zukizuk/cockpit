// The overlay stack in the real board (web/src/layers.ts; rules on the board's "Overlay state rules" table): every
// pair of states opened one after the other, then random sequences of the same actions (fast-check), each step
// checked the same way:
//   - the top surface is the one under its own middle (nothing drawn over it);
//   - one surface has the keys: a board key (N, a new sticky note) does nothing unless the board has them;
//   - Esc closes the top surface only, and focus is not lost on <body>.
// Then each state is checked with axe-core, and pictured light and dark at a narrow width (COCKPIT_E2E_SHOTS keeps
// them), and the whole run is done once with the keyboard alone.
// Own throwaway server and board, as board.e2e.mjs. Run after `npm run build`.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'
import fc from 'fast-check'
import { freePort } from '../free-port.js'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-layers-'))
const home = path.join(T, 'home')
const data = path.join(home, '.cockpit')
const notesDir = path.join(home, 'Documents', 'Cockpit')
const port = await freePort()
const base = `http://127.0.0.1:${port}`
const H = { 'X-Cockpit': '1', 'Content-Type': 'application/json' }
const inWebKit = process.env.COCKPIT_E2E_BROWSER === 'webkit'
const shots = process.env.COCKPIT_E2E_SHOTS
let server
let browser
let page

const api = (p, init = {}) => fetch(base + p, { ...init, headers: { ...H, ...(init.headers || {}) } }).then(r => r.json())
const agent = (tool, input = {}) => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool, input, agent: 'claude-code', label: 'Claude · layers' }) })
const act = steps => agent('act', { steps })
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await check().catch(() => false)
    if (v || Date.now() > end) return v
    await new Promise(r => setTimeout(r, 100))
  }
}
const stack = () => page.evaluate(() => window.cockpitLayers())
const ids = async () => (await stack()).filter(s => s.layer !== 'notice').map(s => s.id)
const stickies = () => page.locator('.react-flow__node-note').count()

function seed() {
  fs.mkdirSync(path.join(notesDir, 'stickies'), { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  fs.writeFileSync(path.join(notesDir, 'stickies', 'plan.md'), 'The plan\n\nthe first line of the plan\n')
  fs.writeFileSync(path.join(notesDir, 'stickies', 'risks.md'), 'The risks\n\nrunning late\n')
  const n = (id, ref, x, y) => ({ id, type: 'note', ref, x, y, w: 300, h: 240, agents: 'shared' })
  fs.writeFileSync(
    path.join(data, 'board.json'),
    JSON.stringify({ cards: [n('plan', 'stickies/plan.md', 0, 0), n('risks', 'stickies/risks.md', 340, 0)], viewport: { x: 60, y: 90, zoom: 1 }, spaces: [{ id: 'main', name: 'Main' }], space: 'main' }),
  )
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ extras: { tables: true }, tips: false }))
}

before(async () => {
  if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) throw new Error('Build the web app first: npm run build')
  seed()
  server = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    env: { ...process.env, COCKPIT_HOME: home, COCKPIT_DATA: data, COCKPIT_PORT: String(port), COCKPIT_SLIDES_MAKERS: 'none', COCKPIT_FAKE_AGENTS: '1' },
    stdio: 'ignore',
  })
  assert.ok(await until(() => fetch(`${base}/api/health`).then(r => r.ok), 30000), 'the server started')
  browser = inWebKit ? await webkit.launch() : await chromium.launch({ channel: process.env.COCKPIT_E2E_CHANNEL || (process.platform === 'linux' ? 'chrome' : 'msedge') })
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  page.on('pageerror', e => console.log('page error:', e.message))
  // COCKPIT_E2E_SLOW=4: the page runs 4 times slower, like a busy CI machine (Chromium only)
  if (process.env.COCKPIT_E2E_SLOW && !inWebKit) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.COCKPIT_E2E_SLOW) })
  page.setDefaultTimeout(6000)
  await page.route('**/api/open-url', route => route.fulfill({ json: { ok: true } }))
  await page.addInitScript(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1 })))
  // (the first load, with other browsers starting beside it, can take longer than a step may)
  await page.goto(base + '/', { timeout: 30_000 })
  await until(async () => (await page.locator('.react-flow__node', { hasText: 'running late' }).count()) >= 1, 15000)
  await page.waitForTimeout(800)
  // a comment on the plan, so its bubble is there to open the thread
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card: 'plan', text: 'Is this right?', by: 'you' }) })
  // a question waiting, so the Questions tab is there to open the panel (it comes out by itself the first time)
  await act([{ ref: 'Questions list', action: 'ask', args: ['Which week suits?', 'The first'] }])
  await until(async () => (await page.locator('.qpanel').count()) > 0)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  // the tour the states use: made once, ended, started again from its card each time
  const made = await act([{ ref: 'Board', action: 'tour', args: ['Layers', [{ card: 'The plan', say: 'The plan.' }, { card: 'The risks', say: 'The risks.' }, { card: 'The plan', say: 'Back to the plan.' }]] }])
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  await page.locator('.tour-panel').waitFor()
  await page.keyboard.press('Escape')
  await until(async () => !(await page.locator('.tour-panel').count()))
  await page.waitForTimeout(500)
})

after(async () => {
  await browser?.close()
  server?.kill()
  fs.rmSync(T, { recursive: true, force: true })
})

/** Back to the plain board: everything closed, nothing selected. */
async function reset() {
  for (let i = 0; i < 8 && (await ids()).length; i++) {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
  }
  const left = await ids()
  if (left.length) {
    // what Esc leaves open on purpose (the Pinned panel kept open): closed its own way
    await page.evaluate(() => document.querySelector('[data-slot="sheet-close"]')?.click())
    await page.waitForTimeout(300)
  }
  await page.mouse.click(1300, 860)
  await page.waitForTimeout(150)
}

// The states: how each is opened, and the surface id it puts on the stack
const STATES = {
  tour: {
    id: 'tour',
    open: async () => {
      await page.locator('.react-flow__node-tour').locator('.tour-play').dispatchEvent('click')
      return until(async () => (await page.locator('.tour-panel:not(.is-aside)').count()) > 0)
    },
  },
  questions: {
    id: 'questions',
    open: async () => {
      await page.locator('.qpanel-tab').click()
      return until(async () => (await page.locator('.qpanel').count()) > 0)
    },
  },
  chat: {
    id: 'chat',
    open: async () => {
      await page.locator('.orb').click()
      return until(async () => (await page.locator('.orb-panel').count()) > 0)
    },
  },
  comments: {
    id: 'comment',
    open: async () => {
      // (the plan in view first: a tour or full screen can leave the board moved away from it)
      const node = page.locator('.react-flow__node[data-id="plan"]')
      const box = await node.boundingBox()
      const size = page.viewportSize()
      if (!box || box.x < 0 || box.y < 0 || box.x + box.width > size.width || box.y + box.height > size.height) {
        await act([{ ref: 'The plan', action: 'focus' }])
        await page.waitForTimeout(600)
      }
      // (its bubble shows on a card with comments; if not, pointing at the card brings it, even under the chat)
      const bubble = node.locator('.comment-bubble')
      if (!(await bubble.isVisible())) await node.hover({ force: true })
      await bubble.click()
      return until(async () => (await page.locator('.comment-pop').count()) > 0)
    },
  },
  full: {
    id: 'full',
    open: async () => {
      // (the button itself, wherever the board has been moved to)
      await page.locator('.react-flow__node[data-id="risks"]').getByRole('button', { name: 'Open full screen' }).dispatchEvent('click')
      return until(async () => (await page.locator('.reader').count()) > 0)
    },
  },
  menu: {
    id: 'menu',
    open: async () => {
      // somewhere the empty board shows
      const spot = await page.evaluate(() => {
        for (let y = innerHeight - 120; y > 200; y -= 40)
          for (let x = innerWidth - 200; x > 200; x -= 60) if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
      })
      if (!spot) return false
      await page.mouse.click(spot.x, spot.y, { button: 'right' })
      return until(async () => (await page.locator('[role="menu"]').count()) > 0)
    },
  },
  palette: {
    id: 'dialog',
    open: async () => {
      await page.keyboard.press('Control+k')
      return until(async () => (await page.locator('.palette').count()) > 0)
    },
  },
  keys: {
    id: 'dialog',
    open: async () => {
      await page.keyboard.press('?')
      return until(async () => (await page.getByRole('dialog').count()) > 0)
    },
  },
}
// COCKPIT_LAYERS=tour,full checks only those (for looking into one failure)
const NAMES = process.env.COCKPIT_LAYERS ? process.env.COCKPIT_LAYERS.split(',') : Object.keys(STATES)

/** The checks after every step. */
async function check(label) {
  const s = await stack()
  const shown = s.filter(x => x.layer !== 'notice')
  const top = shown.at(-1)
  // the top surface is under its own middle: nothing else is drawn over it
  if (top && top.hit === false) assert.fail(`${label}: ${top.id} is on top of the stack but "${top.covering}" covers its middle; stack ${JSON.stringify(shown.map(x => x.id))}`)
  // one surface has the keys: N makes a sticky note only when the board has them
  const keys = await page.evaluate(() => document.body.dataset.keys)
  const owner = shown.filter(x => x.keys).at(-1)
  assert.equal(keys, owner?.id ?? 'board', `${label}: <body data-keys> names the one with the keys`)
  return { s: shown, top, keys }
}

async function escClosesTopOnly(label) {
  const before = await ids()
  if (!before.length) return
  // the top one; with the cursor in a text box of one under it (the chat line), that one
  const typingIn = await page.evaluate(() => {
    const a = document.activeElement
    if (!a?.closest('input, textarea, [contenteditable="true"], .cm-editor')) return null
    return window.cockpitLayers().filter(x => x.focused).at(-1)?.id ?? null
  })
  const top = typingIn ?? before.at(-1)
  const at = await page.evaluate(() => {
    const a = document.activeElement
    window.__escSeen = null
    window.cockpitLastEsc = null
    addEventListener('keydown', e => e.key === 'Escape' && (window.__escSeen = e.defaultPrevented ? 'prevented before the window' : 'reached the window'), { once: true })
    return a ? `${a.tagName}.${String(a.className).slice(0, 40)}` : 'none'
  })
  await page.keyboard.press('Escape')
  // (a dialog or panel that slides out stays on the stack until it has gone: a slow machine takes longer)
  const want = JSON.stringify(before.filter(x => x !== top))
  await until(async () => JSON.stringify(await ids()) === want, 3000)
  const now = await ids()
  // a surface that doesn't close on Esc (Pinned kept open) stays; otherwise exactly the top one goes
  const how = await page.evaluate(() => window.__escSeen ?? (window.cockpitLastEsc ? `taken by the stack for ${window.cockpitLastEsc}` : 'stopped before the window'))
  assert.deepEqual(now, before.filter(x => x !== top), `${label}: Esc closed only ${top}; focus was on ${at}, Esc ${how} (before ${JSON.stringify(before)}, after ${JSON.stringify(now)})`)
  const isLost = () => page.evaluate(() => !document.activeElement || document.activeElement === document.body)
  const lost = !(await until(async () => !(await isLost()), 1500))
  assert.ok(!lost, `${label}: focus went back somewhere after Esc closed ${top}, not to the page itself`)
}

test('every pair of states: the top one is on top, has the keys if it takes them, and Esc closes it alone', async () => {
  const failures = []
  for (const a of NAMES)
    for (const b of NAMES) {
      if (a === b) continue
      const label = `${a} then ${b}`
      try {
        await reset()
        if (!(await STATES[a].open().catch(e => { throw new Error(`${label}: opening ${a}: ${e.message.split('\n').slice(0, 9).join(' | ')}`) }))) throw new Error(`${label}: ${a} did not open`)
        await page.waitForTimeout(250)
        await check(`${label} (after ${a})`)
        // over full screen, a dialog or a menu the board is out of reach (inert, or under it): B can't be opened from
        // the board then, and mustn't be. Else it must open.
        const covered = await page.evaluate(() => (window.cockpitLayers().filter(x => x.layer !== 'notice').at(-1)?.layer ?? 'board'))
        // (Ctrl+K opens the palette over full screen and dialogs, as before; never from under an open menu)
        // (and a key typed in a text box is the box's: ? in the chat line is a question mark)
        const typing = await page.evaluate(() => !!document.activeElement?.closest('input, textarea, [contenteditable="true"], .cm-editor'))
        const blocked = b === 'palette' ? covered === 'menu' : ['full', 'dialog', 'menu'].includes(covered) || (b === 'keys' && typing)
        const opened = await STATES[b].open().catch(() => false)
        if (opened && blocked && b === 'palette') throw new Error(`${label}: Ctrl+K opened the palette while a menu had the keys`)
        if (!opened && !blocked) throw new Error(`${label}: ${b} did not open over ${a}`)
        await page.waitForTimeout(300)
        const { keys } = await check(label)
        // N: a sticky note only when the board has the keys
        if (opened) {
          const n = await stickies()
          // (in a text box N is a letter; with a note selected it goes into the note: both by design)
          const typingIn = await page.evaluate(() => !!document.activeElement?.closest('input, textarea, [contenteditable="true"], .cm-editor') || !!document.querySelector('.react-flow__node.selected'))
          if (!typingIn) {
            await page.keyboard.press('n')
            await page.waitForTimeout(250)
            const made = (await stickies()) - n
            if (keys === 'board') {
              if (made !== 1) throw new Error(`${label}: the board has the keys, but N made ${made} notes`)
              await page.keyboard.press('Escape')
              await page.keyboard.press('Control+z')
              await page.waitForTimeout(200)
            } else if (made) throw new Error(`${label}: ${keys} has the keys, yet N made a note on the board`)
          }
        }
        await escClosesTopOnly(label)
      } catch (e) {
        failures.push(e.message.split('\n')[0])
        if (shots) {
          fs.mkdirSync(path.join(shots, 'pairs'), { recursive: true })
          await page.screenshot({ path: path.join(shots, 'pairs', `${a}-then-${b}.png`) }).catch(() => {})
          fs.appendFileSync(path.join(shots, 'pairs', 'stacks.txt'), `${label}: ${JSON.stringify(await stack().catch(() => null))} qpanel=${await page.locator('.qpanel').count()} tab=${await page.locator('.qpanel-tab').count()}\n`)
        }
      }
    }
  await reset()
  assert.deepEqual(failures, [], `${failures.length} of ${NAMES.length * (NAMES.length - 1)} pairs went wrong:\n${failures.join('\n')}`)
})

test('comments: one Esc closes them though a tooltip is showing, and closed right after the click they stay closed', async () => {
  await reset()
  const pop = page.locator('.comment-pop')
  const bubble = page.locator('.react-flow__node[data-id="plan"] .comment-bubble')
  await STATES.comments.open()
  await pop.getByRole('button', { name: 'Delete comment' }).hover()
  await page.locator('[data-slot="tooltip-content"]').waitFor()
  await page.keyboard.press('Escape')
  const closed = await until(async () => (await pop.count()) === 0, 2000)
  // and the next key is the board's as usual: Delete takes the picked card off
  const risks = page.locator('.react-flow__node[data-id="risks"]')
  const rb = await risks.boundingBox()
  await page.mouse.click(rb.x + 14, rb.y + 14)
  await page.locator('.react-flow__node[data-id="risks"].selected').waitFor()
  await page.keyboard.press('Delete')
  const deleted = await until(async () => (await risks.count()) === 0, 2000)
  if (deleted) await page.keyboard.press('Control+z')
  assert.ok(deleted, 'Delete works after it')
  await risks.waitFor()
  await reset()
  // the pointer resting on the bubble opens the thread by itself after a moment: not once it was clicked
  await page.mouse.move(5, 5)
  await bubble.click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(900)
  const back = await pop.count()
  await reset()
  assert.ok(closed, 'closed by the one Esc')
  assert.equal(back, 0, 'it stays closed')
})

test('one Esc under a tooltip closes one thing: comments over full screen close, full screen stays (29 Dec)', async () => {
  await reset()
  const card = page.locator('.react-flow__node[data-id="plan"]')
  // (everything in view first: run on its own, the card is partly off screen here)
  await page.keyboard.press('0')
  await page.waitForTimeout(700)
  const cb = await card.boundingBox()
  await page.mouse.click(cb.x + 14, cb.y + 14)
  await page.locator('.react-flow__node[data-id="plan"].selected').waitFor()
  await page.keyboard.press('Space')
  const reader = page.locator('.reader')
  await reader.waitFor()
  await reader.locator('.reader-comments').click()
  const pop = page.locator('.comment-pop')
  await pop.getByRole('button', { name: 'Delete comment' }).hover()
  await page.locator('[data-slot="tooltip-content"]').waitFor()
  // (the tooltip passes the Esc on to what's under it: once. It went on for as long as the tooltip took to fade, about 25
  // times, and closed whatever came next: full screen, or a box just opened to type in)
  await page.evaluate(() => {
    window.escs = 0
    addEventListener('keydown', e => e.key === 'Escape' && !e.isTrusted && window.escs++, true)
  })
  await page.keyboard.press('Escape')
  const closed = await until(async () => (await pop.count()) === 0, 2000)
  await page.waitForTimeout(500)
  const [stays, passed] = [await reader.count(), await page.evaluate(() => window.escs)]
  await reset()
  assert.ok(closed, 'the comments closed')
  assert.equal(stays, 1, 'full screen stays')
  assert.equal(passed, 1, 'passed on once')
})

test('random sequences of opening and Esc keep one top, one owner of the keys, and close one thing per Esc (fast-check)', async () => {
  await reset()
  await fc.assert(
    fc.asyncProperty(fc.array(fc.oneof(fc.constantFrom(...NAMES), fc.constant('Escape'), fc.constant('resize')), { minLength: 2, maxLength: 7 }), async steps => {
      await reset()
      for (const [i, st] of steps.entries()) {
        const label = `step ${i + 1} of ${JSON.stringify(steps)}`
        if (st === 'Escape')
          await escClosesTopOnly(label).catch(e => {
            console.log('random sequence failed:', e.message.split('\n')[0])
            throw e
          })
        else if (st === 'resize') {
          await page.setViewportSize({ width: 900, height: 700 })
          await page.waitForTimeout(200)
          await page.setViewportSize({ width: 1400, height: 900 })
          await page.waitForTimeout(200)
        } else await STATES[st].open().catch(() => false) // (under full screen or a dialog the board can't be reached: right)
        await page.waitForTimeout(200)
        try {
          await check(label)
        } catch (e) {
          console.log('random sequence failed:', e.message.split('\n')[0])
          throw e
        }
      }
    }),
    { numRuns: Number(process.env.COCKPIT_E2E_RUNS || 25), endOnFailure: true },
  )
  await reset()
})

test('every state: no axe-core violations, light and dark at a narrow width', async () => {
  // in a page of its own that lets axe-core's script in (the board's Content-Security-Policy rightly refuses it)
  const main = page
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, bypassCSP: true })
  page = await ctx.newPage()
  page.setDefaultTimeout(4000)
  await page.addInitScript(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1 })))
  // (the first load, with other browsers starting beside it, can take longer than a step may)
  await page.goto(base + '/', { timeout: 30_000 })
  await until(async () => (await page.locator('.react-flow__node', { hasText: 'running late' }).count()) >= 1, 15000)
  await page.waitForTimeout(800)
  const withAxe = () => page.evaluate(() => !!window.axe).then(has => has || page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') }))
  const found = []
  await page.setViewportSize({ width: 900, height: 760 })
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const name of ['board', ...NAMES]) {
      await reset()
      if (name !== 'board') await STATES[name].open()
      await page.waitForTimeout(400)
      await withAxe()
      // (cards a tour dims on purpose, a spotlight on the stop, are left out of the check: they are not to be read then)
      const r = await page.evaluate(() => {
        const dimmed = [...document.querySelectorAll('.tour-on .react-flow__node')].filter(n => Number(getComputedStyle(n).opacity) < 0.5).map(n => [`.react-flow__node[data-id="${CSS.escape(n.getAttribute('data-id'))}"]`])
        return window.axe.run({ include: [['body']], exclude: dimmed }, { runOnly: ['wcag2a', 'wcag2aa'], resultTypes: ['violations'] })
      })
      for (const v of r.violations) found.push(`${scheme} ${name}: ${v.id} (${v.impact}) ×${v.nodes.length}: ${v.nodes[0]?.target?.join(' ')} | ${v.nodes[0]?.html?.slice(0, 160)} | ${v.nodes[0]?.failureSummary?.replace(/\s+/g, ' ').slice(0, 200)}`)
      if (shots) {
        fs.mkdirSync(path.join(shots, 'states'), { recursive: true })
        await page.screenshot({ path: path.join(shots, 'states', `${name}-${scheme}.png`) })
      }
    }
  }
  await ctx.close()
  page = main
  if (process.env.COCKPIT_AXE_REPORT) fs.writeFileSync(process.env.COCKPIT_AXE_REPORT, found.join('\n'))
  assert.deepEqual(found, [], `${found.length} axe violations:\n${found.join('\n')}`)
})

test('the keyboard alone: open a tour, present it with clicker keys, blank the screen, jump to a stop, end it', async () => {
  await reset()
  // Tab from the board to the tour card's Play, as someone without a mouse would; Enter starts it
  const play = page.locator('.react-flow__node-tour').locator('.tour-play')
  await play.focus()
  assert.ok(await until(() => play.evaluate(el => document.activeElement === el)), 'Play has the focus')
  await page.keyboard.press('Enter')
  const panel = page.locator('.tour-panel:not(.is-aside)')
  if (!(await until(async () => (await panel.count()) > 0, 15000)))
    assert.fail(`Enter on Play started no tour: ${await page.evaluate(() => JSON.stringify({ active: `${document.activeElement?.tagName}.${String(document.activeElement?.className).slice(0, 50)}`, layers: window.cockpitLayers(), panels: [...document.querySelectorAll('.tour-panel')].map(p => p.className), keys: document.body.dataset.keys, top: document.body.dataset.top }))}`)
  const count = () => panel.locator('.tour-count').innerText()
  assert.match(await count(), /1 of 3/)
  await page.keyboard.press('ArrowDown')
  assert.ok(await until(async () => /2 of 3/.test(await count())), 'Down: the next stop, as a clicker sends')
  await page.keyboard.press('Backspace')
  assert.ok(await until(async () => /1 of 3/.test(await count())), 'Backspace: back')
  await page.keyboard.press('End')
  assert.ok(await until(async () => /3 of 3/.test(await count())), 'End: the last stop')
  await page.keyboard.press('2')
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => /2 of 3/.test(await count())), '2, Enter: stop 2')
  await page.keyboard.press('b')
  assert.ok(await until(async () => (await page.locator('.tour-blank.is-black').count()) === 1), 'B: the screen goes black')
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => (await page.locator('.tour-blank').count()) === 0), 'any key brings it back')
  assert.match(await count(), /2 of 3/, 'and does only that')
  await page.keyboard.press('w')
  assert.ok(await until(async () => (await page.locator('.tour-blank.is-white').count()) === 1), 'W: white')
  await page.keyboard.press('w')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.tour-panel').count()) === 0), 'Esc ends it')
  const lost = !(await until(() => page.evaluate(() => !!document.activeElement && document.activeElement !== document.body), 1500))
  assert.ok(!lost, 'focus is back on the board, not lost')
})

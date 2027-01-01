// Browser tests: the board in Edge (the one on every Windows PC and CI runner, so nothing is downloaded), against a
// throwaway Cockpit with a board made up front. They cover what broke by hand before: pasting and Later, what an agent
// sees and changes, sticky notes rolling up, Fold all, the card menu's order and the board menu closing.
// Run with `npm run test:e2e` (after `npm run build`). Never touches the real notes, board or Claude settings.
// COCKPIT_E2E_BROWSER=webkit runs them in WebKit instead, the engine of the Mac app's window (Playwright's build of it:
// npx playwright-core install webkit).
import { after, afterEach, before, beforeEach, test as nodeTest } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'
import { freePort } from '../free-port.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-e2e-'))
const home = path.join(T, 'home')
const data = path.join(home, '.cockpit')
const notesDir = path.join(home, 'Documents', 'Cockpit')
// (a picture saved as a file goes here, not the PC's own Downloads)
const downloads = path.join(home, 'Downloads')
// COCKPIT_E2E_SHARD=2/3 runs the second third of the tests, in order (npm run test:e2e:fast runs the parts side by side,
// each with its own server, folder and browser): later tests build on cards earlier ones in the same part made
const [shardAt, shards] = (process.env.COCKPIT_E2E_SHARD || '1/1').split('/').map(Number)
const total = (fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').match(/^test\(/gm) || []).length
let nth = 0
const test = (...a) => (Math.floor((nth++ * shards) / total) === shardAt - 1 ? nodeTest(...a) : undefined)
// a test that builds on the one before it (what that one drew, say): always in the same part as it
const withPrevious = (...a) => (nth--, test(...a))
const port = await freePort()
const base = `http://127.0.0.1:${port}`
const H = { 'X-Cockpit': '1', 'Content-Type': 'application/json' }
const inWebKit = process.env.COCKPIT_E2E_BROWSER === 'webkit'
/** Lets the page read and write the clipboard. Playwright's WebKit has no such permission to give: it lets them be. */
const allowClipboard = options => (inWebKit ? Promise.resolve() : page.context().grantPermissions(['clipboard-read', 'clipboard-write'], options))

let server
let browser
let page
/** Links the board asked to open in the browser: noted here, never opened, so a test can't open the user's browser. */
const opened = []

const api = (p, init = {}) => {
  const go = () => fetch(base + p, { ...init, headers: { ...H, ...(init.headers || {}) } }).then(r => r.json())
  // a read whose kept-alive connection the server closed just then (more likely while parts run side by side) is
  // asked again; a change never is
  return init.method && init.method !== 'GET' ? go() : go().catch(err => (/fetch failed/.test(err?.message) ? go() : Promise.reject(err)))
}
/** One board-tool call, as Claude Code's makes it. */
const agent = (tool, input = {}) => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool, input, agent: 'claude-code', label: 'Claude · e2e' }) })
const cardsSeen = out => (Array.isArray(out.output) ? out.output : []).filter(c => c.component === 'card').map(c => c.label).sort()
const note = title => page.locator('.react-flow__node-note', { hasText: title }).first()
const height = async loc => Math.round((await loc.boundingBox()).height)
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await check()
    if (v || Date.now() > end) return v
    await new Promise(r => setTimeout(r, 100))
  }
}

function seed() {
  const sticky = (name, text) => fs.writeFileSync(path.join(notesDir, 'stickies', name), text)
  fs.mkdirSync(path.join(notesDir, 'stickies'), { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  sticky('shared.md', 'Shared plan\n\nthe first line of the plan\n')
  sticky('private.md', 'Private diary\n\nnot for agents\n')
  sticky('plain.md', 'Plain list\n\neggs\n')
  const n = (id, ref, x, y, extra = {}) => ({ id, type: 'note', ref, x, y, w: 300, h: 280, ...extra })
  const board = {
    cards: [
      n('shared', 'stickies/shared.md', 0, 0, { agents: 'shared' }),
      n('private', 'stickies/private.md', 340, 0, { agents: 'private' }),
      n('plain', 'stickies/plain.md', 680, 0),
      { id: 'later', type: 'later', ref: 'later', x: 0, y: 330, w: 440, h: 360 },
      { id: 'away', type: 'snippets', ref: 'snippets', x: 0, y: 0, w: 380, h: 300, space: 'work' },
    ],
    viewport: { x: 40, y: 60, zoom: 1 },
    spaces: [{ id: 'main', name: 'Main' }, { id: 'work', name: 'Work' }],
    space: 'main',
  }
  fs.writeFileSync(path.join(data, 'board.json'), JSON.stringify(board))
  // tables on (an extra): a table Claude fills in
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ extras: { tables: true } }))
}

before(async () => {
  if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) throw new Error('Build the web app first: npm run build')
  // the tests use the built app: one older than its source would test yesterday's app
  const built = fs.statSync(path.join(root, 'web', 'dist', 'index.html')).mtimeMs
  const newer = fs.readdirSync(path.join(root, 'web', 'src'), { recursive: true, withFileTypes: true })
    .filter(f => f.isFile())
    .map(f => path.join(f.parentPath ?? f.path, f.name))
    .find(f => fs.statSync(f).mtimeMs > built)
  if (newer) throw new Error(`${path.relative(root, newer)} changed after the last build: npm run build`)
  seed()
  server = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    // (no PowerPoint or LibreOffice for decks: the same on every computer; a deck shows its text)
    env: { ...process.env, COCKPIT_HOME: home, COCKPIT_DATA: data, COCKPIT_PORT: String(port), COCKPIT_SLIDES_MAKERS: 'none', COCKPIT_FAKE_AGENTS: '1', COCKPIT_DOWNLOADS: downloads },
    stdio: 'ignore',
  })
  // (30 s: a busy PC, or one just done building, can take a while to start it)
  const up = await until(() => fetch(`${base}/api/health`).then(r => r.ok, () => false), 30000)
  assert.ok(up, 'the server started')
  // Edge on Windows and macOS; on Linux, Chrome (what GitHub's Ubuntu machines have); COCKPIT_E2E_CHANNEL picks another
  browser = inWebKit ? await webkit.launch() : await chromium.launch({ channel: process.env.COCKPIT_E2E_CHANNEL || (process.platform === 'linux' ? 'chrome' : 'msedge') })
  // (WebKit: a request a service worker passes on never reaches page.route, so it has none there)
  page = await browser.newPage({ viewport: { width: 1400, height: 900 }, ...(inWebKit && { serviceWorkers: 'block' }) })
  // WebKit lets a page read the clipboard only after a click in it: there, what the board writes is kept to check
  if (inWebKit)
    await page.addInitScript(() => {
      const write = navigator.clipboard.write.bind(navigator.clipboard)
      navigator.clipboard.write = items => ((window.__copied = items), write(items))
    })
  page.on('pageerror', e => console.log('page error:', e.message))
  await page.route('**/api/open-url', route => {
    opened.push(route.request().postDataJSON()?.url)
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto(base + '/')
  await until(async () => (await page.locator('.react-flow__node').count()) >= 4, 15000)
  await page.waitForTimeout(800)
  await orbAside(true)
})

/** The orb (top left, under the space switcher) sits over the cards these tests drag there: it lets the pointer through, but in its own test. */
const orbAside = on =>
  page.evaluate(on => {
    document.getElementById('e2e-orb-aside')?.remove()
    if (on) document.head.insertAdjacentHTML('beforeend', '<style id="e2e-orb-aside">.orb, .orb-whisper { pointer-events: none !important; }</style>')
  }, on)

// COCKPIT_FEATURE_SHOTS=<folder>: one picture of a feature at work, named for it (to show the person what was built)
const featureShot = async name => {
  const dir = process.env.COCKPIT_FEATURE_SHOTS
  if (!dir || !page) return
  fs.mkdirSync(dir, { recursive: true })
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(dir, `${name}.png`) }).catch(e => console.log('no feature shot:', e.message))
}

// COCKPIT_E2E_SHOTS=<folder>: a picture of the page when a test fails (CI keeps the folder), to see what the browser showed
afterEach(async t => {
  const dir = process.env.COCKPIT_E2E_SHOTS
  if (t.passed || !dir || !page) return
  fs.mkdirSync(dir, { recursive: true })
  const name = t.name.replace(/[^\w]+/g, '-').slice(0, 80)
  await page.screenshot({ path: path.join(dir, `${name}.png`) }).catch(e => console.log('no screenshot:', e.message))
})

// Room for the next test's boards: many tests make a board and leave it with cards in it, and at 20 (the most there can
// be) the next one couldn't make its own (CI 13 Dec, three tests at once). Older test boards go, down to 14.
beforeEach(async () => {
  if (!page) return
  const n = (await api('/api/board').catch(() => ({ spaces: [] }))).spaces.length
  if (n >= 17) await dropSpacesForTest(() => true, n - 14)
})

after(async () => {
  await browser?.close()
  server?.kill()
  fs.rmSync(T, { recursive: true, force: true })
  // on a Mac the secret's key went in the login Keychain, one item for this data folder
  if (process.platform === 'darwin') spawnSync('/usr/bin/security', ['delete-generic-password', '-a', data, '-s', 'Cockpit snippets key'], { stdio: 'ignore' })
})

/** The items of the open menu whose words run onto a second line (an item is one line, about 32px tall). */
const wrapped = () =>
  page.evaluate(() => [...document.querySelectorAll('[role=menu]:last-of-type [role=menuitem]')].filter(el => el.getBoundingClientRect().height > 40).map(el => el.textContent))

/** A spot of empty board: right of the cards, above the dock and the zoom buttons. */
const EMPTY = { x: 1200, y: 450 }
/** A small PDF of lines of text (Helvetica), 40 lines a page. */
function makePdf(lines) {
  const pages = []
  for (let i = 0; i < lines.length; i += 40) pages.push(lines.slice(i, i + 40))
  const esc = l => l.replace(/[\\()]/g, m => '\\' + m)
  const objs = []
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  pages.forEach((ls, i) => {
    const stream = `BT /F1 12 Tf 16 TL 72 740 Td ${ls.map(l => `(${esc(l)}) Tj T*`).join(' ')} ET`
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`
    objs[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })
  let out = '%PDF-1.4\n'
  const offs = []
  for (let n = 1; n < objs.length; n++) {
    offs[n] = out.length
    out += `${n} 0 obj\n${objs[n]}\nendobj\n`
  }
  const x = out.length
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offs.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}
/** To the end of a text box: on a Mac, Ctrl+End does nothing in a plain one. */
const toEnd = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End'
/** Where the board is scrolled to: the view's offset in screen pixels. */
const viewAt = () =>
  page.evaluate(() => {
    const m = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform)
    return { x: m.e, y: m.f }
  })
/** The board's glide to a new card has ended (a click during it can land beside what it was meant for). */
const viewStill = async () => {
  let was = await viewAt()
  assert.ok(
    await until(async () => {
      await page.waitForTimeout(200)
      const now = await viewAt()
      const same = now.x === was.x && now.y === was.y
      was = now
      return same
    }, 15_000),
    'the board stops moving',
  )
}
/** Writes the board's file as something else would, and opens the board again. The page is left first: open, it takes
 *  the change up and saves its own board back as the one shown. */
const rewriteBoard = async change => {
  await page.goto('about:blank')
  await page.waitForTimeout(300) // (what it saved as it closed is in)
  await api('/api/board', { method: 'PUT', body: JSON.stringify(change(await api('/api/board'))) })
  await page.goto(base)
}
/** Scrolls the board (the wheel pans it) until the view is back at `to` from viewAt(). */
const panBack = async to => {
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(450) // (after the glide into view has ended)
    // (over bare board: over a card, the wheel scrolls the card's own text and the view stays where it is)
    const at = await bareSpot()
    await page.mouse.move(at.x, at.y)
    const now = await viewAt()
    const dx = now.x - to.x
    const dy = now.y - to.y
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return
    await page.mouse.wheel(dx, dy)
  }
  // (left elsewhere, the ten tests after it fail for no reason of their own: said here instead)
  const now = await viewAt()
  assert.fail(`the view is back: at ${now.x},${now.y}, not ${to.x},${to.y}`)
}
/** A click there: nothing selected. */
const clearSelection = async () => {
  await page.keyboard.press('Escape')
  const at = await bareSpot()
  await page.mouse.click(at.x, at.y)
  await page.waitForTimeout(250)
}
/** EMPTY, unless a card has landed there by now (new cards go where there's room in view): then the nearest bare board. */
const bareSpot = (on = page, near = EMPTY) =>
  on.evaluate(([x, y]) => {
    const bare = (x, y) => document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')
    if (bare(x, y)) return { x, y }
    for (let yy = innerHeight - 120; yy > 150; yy -= 40) for (let xx = innerWidth - 200; xx > 200; xx -= 60) if (bare(xx, yy)) return { x: xx, y: yy }
    return { x, y }
  }, [near.x, near.y])

test('the board menu: Undo and Redo greyed with nothing to undo; the rest of the settings under More', async () => {
  await clearSelection()
  await page.mouse.click(EMPTY.x, EMPTY.y, { button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  const top = (await menu.locator(':scope > [role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0])
  for (const l of ['Sticky note here', 'Group here', 'Add or find…', 'Fold all cards', 'Tidy', 'Show everything', 'Undo', 'Redo', 'More']) assert.ok(top.some(x => x.startsWith(l)), `${l} is in the board menu: ${top}`)
  for (const l of ['Keyboard shortcuts', "What's new", 'Settings', 'Send feedback']) assert.ok(!top.includes(l), `${l} is under More`)
  assert.equal(await menu.getByRole('menuitem', { name: /^Undo/ }).getAttribute('data-disabled'), '', 'Undo is greyed: nothing done yet')
  assert.equal(await menu.getByRole('menuitem', { name: /^Redo/ }).getAttribute('data-disabled'), '', 'Redo is greyed')
  await menu.getByRole('menuitem', { name: 'More', exact: true }).hover()
  for (const l of ['Keyboard shortcuts', "What's new", 'Settings', 'Send feedback']) await page.getByRole('menuitem', { name: new RegExp('^' + l) }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
})

// (before any test writes in it: once written in, a note shows its editor, marks and all)
test('a sticky note written in markdown, as agents write them, reads as it means: no ** on the board', async () => {
  const plain = path.join(notesDir, 'stickies', 'plain.md')
  const was = fs.readFileSync(plain, 'utf8')
  fs.writeFileSync(plain, 'Plain list\n\n- **eggs** and *milk*\n')
  const n = note('Plain list')
  // (a list makes it a formatted sticky, shown as Read shows a note: a bullet list with the word in bold)
  await n.locator('.note-rich li strong', { hasText: 'eggs' }).waitFor({ timeout: 8000 })
  const text = await n.innerText()
  assert.ok(!text.includes('**') && /eggs and milk/.test(text), text)
  fs.writeFileSync(plain, was)
  await n.locator('.note-rich').waitFor({ state: 'detached', timeout: 8000 })
})

test('agents see only what is shared or selected; read gives one card; a private card never shows', async () => {
  await clearSelection()
  assert.deepEqual(cardsSeen(await agent('snapshot')), ['Shared plan'], 'only the shared card')
  const snap = await agent('snapshot')
  const board = snap.output.find(c => c.component === 'board')
  assert.match(board.value.sharing, /only what the user shares/)
  const shared = snap.output.find(c => c.label === 'Shared plan')
  assert.equal(shared.value.text, undefined, 'the overview has no contents')

  // on the paper, not the strip (its title button keeps the click, to rename)
  await note('Plain list').click({ position: { x: 150, y: 200 } })
  await page.waitForTimeout(300)
  assert.deepEqual(cardsSeen(await agent('snapshot')), ['Plain list', 'Shared plan'], 'a selected card shows')
  await clearSelection()

  const read = await agent('act', { steps: [{ ref: 'Shared plan', action: 'read' }] })
  assert.match(read.output.steps[0].result.text, /first line of the plan/)
  const priv = await agent('act', { steps: [{ ref: 'Private diary', action: 'read' }] })
  assert.equal(priv.output.ok, false)
  assert.deepEqual(cardsSeen(await agent('query', { text: 'Private' })), [])
})

test("look: a picture of the board as the user sees it, with only the agent's cards in it, or of the cards named; the board tools attach it", async () => {
  await clearSelection()
  const pngSize = file => {
    const b = fs.readFileSync(file)
    assert.equal(b.readUInt32BE(0), 0x89504e47, 'a PNG')
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  }
  const all = await agent('act', { steps: [{ ref: 'Board', action: 'look' }] })
  assert.equal(all.output.ok, true, JSON.stringify(all.output).slice(0, 300))
  const seen = all.output.steps[0].result
  assert.ok(fs.existsSync(seen.file), 'saved where the board tools can read it')
  assert.ok(Math.max(pngSize(seen.file).w, pngSize(seen.file).h) <= 1600, 'a size a chat takes')
  assert.ok(seen.cards.includes('Shared plan'), `the shared card is in it: ${seen.cards}`)
  assert.ok(!seen.cards.includes('Private diary') && !seen.cards.includes('Plain list'), 'cards not shared are left out')
  await until(async () => (await page.getByText('Claude took a look at the board').count()) > 0)
  // one card: just it, its words big enough to read
  const one = await agent('act', { steps: [{ ref: 'Board', action: 'look', args: [['Shared plan']] }] })
  assert.deepEqual(one.output.steps[0].result.cards, ['Shared plan'])
  assert.notEqual(one.output.steps[0].result.file, seen.file)
  // a card it can't see isn't found
  const priv = await agent('act', { steps: [{ ref: 'Board', action: 'look', args: [['Private diary']] }] })
  assert.equal(priv.output.ok, false, 'a private card is not looked at')
  // the MCP server sends the picture with the answer, as an image
  const { picturesRead } = await import('../../server/mcp.js')
  const sent = picturesRead(one.output)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].mimeType, 'image/png')
})

test('a big board stays light: a card added keeps no appear animation, the zoom is no variable on the page root, and no rule restyles the page when a tooltip comes or goes', async () => {
  // (each of these made a board of 130 cards slow: a held animation put every card added on a layer of its own, a
  // variable on the root restyled all 19,500 elements at each step of a zoom, and a :has() on data-state with more
  // after it did the same each time anything with a tooltip came or went, as the cards-out-of-view chip does in a pan)
  const light = `Light ${Date.now()}`
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: [light] }] })
  assert.equal(made.output.ok, true, JSON.stringify(made.output).slice(0, 300))
  assert.ok(await until(() => page.evaluate(() => !document.getAnimations().some(a => a.animationName === 'card-in'))), 'no card keeps card-in once it has eased in')
  await page.keyboard.press('Control+0')
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--board-zoom')), '', 'the zoom is not on the page root')
  const broad = await page.evaluate(() => {
    const out = []
    const walk = list => {
      for (const r of list) {
        if (r.cssRules && !r.selectorText) walk(r.cssRules)
        else if (/:has\([^)]*data-state[^)]*\)\s*\S/.test(r.selectorText || '')) out.push(r.selectorText)
      }
    }
    for (const s of document.styleSheets) {
      try {
        walk(s.cssRules)
      } catch {}
    }
    return out
  })
  assert.deepEqual(broad, [], 'no :has() on data-state with more after it')
  // (taken off again: left on the board, later tests found it where their cards go; the view put back where it was, as
  // the board goes to a card Claude takes off)
  const view = await viewAt()
  const gone = await agent('act', { steps: [{ ref: light, action: 'remove' }] })
  assert.notEqual(gone.output?.ok, false, JSON.stringify(gone.output).slice(0, 300))
  await panBack(view)
})

test('an agent adds to a shared note and it shows at once; a rewrite happens at once, and Undo puts it back', async () => {
  const line = `added ${Date.now()}`
  // (the board goes to the card Claude works on, unless the person was just moving about: put back at the end, as the
  // tests after this one click where the board is bare)
  const view = await viewAt()
  const added = await agent('act', { steps: [{ ref: 'Shared plan', action: 'append', args: [line] }] })
  assert.equal(added.output.steps[0].result, 'done')
  assert.ok(await until(async () => (await note(line).count()) > 0), 'the card shows it without a reload')
  const file = path.join(notesDir, 'stickies', 'shared.md')
  const before = fs.readFileSync(file, 'utf8')

  // no Allow to press: it's done, and the toast says so with Undo
  const rewrite = await agent('act', { steps: [{ ref: 'Shared plan', action: 'setText', args: ['Shared plan\n\nrewritten'] }] })
  assert.equal(rewrite.output.ok, true)
  assert.match(fs.readFileSync(file, 'utf8'), /rewritten/)
  assert.equal(await page.getByRole('button', { name: 'Allow', exact: true }).count(), 0, 'nothing asked')
  await page.getByText('Claude rewrote Shared plan').waitFor()
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click()
  assert.ok(await until(async () => fs.readFileSync(file, 'utf8') === before), 'Undo: the words as they were')
  assert.ok(await until(async () => (await note(line).count()) > 0), 'and the card shows them')
  await panBack(view)
})

test("Claude asks to see a space that isn't shared: Not now leaves it, Share shares it (and For a minute never does)", async () => {
  const board = out => out.output.find(c => c.component === 'board').value
  const before = board(await agent('snapshot'))
  assert.ok(before.notSharedWithYou >= 1, `Claude is told how many cards it can't see: ${before.notSharedWithYou}`)
  const share = page.getByRole('button', { name: 'Share', exact: true })
  const notNow = page.getByRole('button', { name: 'Not now', exact: true })
  // Not now: nothing shared, and Claude is told not to ask again
  let asked = agent('act', { steps: [{ ref: 'Board', action: 'askToShare', args: ['tidy the board'] }] })
  assert.ok(await until(async () => (await share.count()) > 0), 'the question, with Share')
  await page.getByText(/Claude asks to see the board "Main" to tidy the board/).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Go ahead in this chat' }).count(), 0, 'no "go ahead" on a share')
  await notNow.click()
  const no = await asked
  assert.equal(no.output.ok, false, 'refused')
  assert.match(JSON.stringify(no.output), /pressed No/)
  assert.equal(board(await agent('snapshot')).notSharedWithYou, before.notSharedWithYou, 'still not shared')
  // Share: the space is shared, and Claude is told so
  asked = agent('act', { steps: [{ ref: 'Board', action: 'askToShare', args: ['tidy the board'] }] })
  assert.ok(await until(async () => (await share.count()) > 0), 'asked again')
  await share.click()
  const yes = await asked
  assert.match(yes.output.steps?.[0]?.result ?? JSON.stringify(yes.output), /pressed Share: you can see "Main" now/)
  assert.equal(board(await agent('snapshot')).notSharedWithYou, undefined, 'it sees the whole space now')
  // (back as it was, for the tests after: the space's own menu)
  await page.getByRole('button', { name: /^Board: Main/ }).click()
  await page.getByRole('menuitem', { name: 'Stop letting agents see this' }).click()
  assert.ok(await until(async () => board(await agent('snapshot')).notSharedWithYou >= 1), 'not shared again')
})

test('a sticky note rolls up into its strip and back; Fold all leaves sticky notes and other spaces be', async () => {
  await clearSelection()
  const n = note('Plain list')
  const open = await height(n)
  await n.hover()
  await n.getByRole('button', { name: 'Roll up into its strip (F)' }).click()
  assert.ok(await until(async () => (await height(n)) === 36), 'rolled to its strip')
  await n.hover()
  await n.getByRole('button', { name: 'Unroll' }).click()
  assert.ok(await until(async () => (await height(n)) === open), 'unrolled')

  await page.mouse.click(EMPTY.x, EMPTY.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Fold all cards', exact: true }).click()
  await page.waitForTimeout(1500) // the board is saved a moment after a change
  const b = await api('/api/board')
  const folded = id => !!b.cards.find(c => c.id === id).folded
  assert.equal(folded('later'), true, 'Later folded')
  assert.equal(folded('plain'), false, 'a sticky note left as it is')
  assert.equal(folded('away'), false, "a card in another space left as it is")
  await page.mouse.click(EMPTY.x, EMPTY.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Unfold all cards', exact: true }).click()
})

test("a card's menu: everything it does, with only what its strip has too under More; Remove from board last; fits", async () => {
  await clearSelection()
  const box = await note('Shared plan').boundingBox()
  await page.mouse.click(box.x + 60, box.y + 12, { button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  const labels = (await menu.locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(Boolean)
  assert.deepEqual(await wrapped(), [], 'no item wraps onto a second line')
  const at = l => labels.findIndex(x => x.startsWith(l))
  // what the strip has too (full screen, roll up, hide) are under More, but Tuck away, which people come here for; the rest, sharing and spaces
  // included (even once shared), is in the menu itself
  const order = ['Focus on this card', 'Tuck away', 'Put on the shelf', 'Stop letting agents see this', 'Move to another board', 'More', 'Remove from board']
  // Comment is the bubble on the card's corner; Compare is for several cards; Fit and the editor are under More
  for (const l of ['Comment', 'Compare side by side', 'Bring everything back', 'Open in Notepad', 'Open in VS Code', 'Open in its own program']) assert.ok(at(l) < 0, `${l} is not in the menu itself`)
  for (const l of ['Open full screen', 'Roll up into its strip', 'Hide its contents']) assert.ok(at(l) < 0, `${l} is under More`)
  for (const l of ['Copy the text']) assert.ok(at(l) >= 0, `${l} is in the menu`)
  // trimmed (18 Dec: the menu took most of the window): what's rarely used, or only adds, is under More
  for (const l of ['Pin to Quick access', 'Lock in place']) assert.ok(at(l) < 0, `${l} is under More`)
  // a sticky's copy is in the menu itself (it is what people copy most); a sticky has its title, no caption
  assert.ok(at('Duplicate') >= 0 && at('Add a caption') < 0, `Duplicate in the menu, no caption: ${labels}`)
  assert.ok(labels.length <= 12, `at most 12 rows: ${labels}`)
  for (const l of order) assert.ok(at(l) >= 0, `${l} is in the menu`)
  assert.deepEqual([...order].sort((a, b) => at(a) - at(b)), order, 'in this order')
  assert.equal(labels.at(-1), 'Remove from board')
  assert.match(await menu.getByRole('menuitem', { name: /^Remove from board/ }).innerText(), /Del/, 'Remove from board shows its key')
  // the menu is all on the screen, and More opens beside it with the strip's own
  const m = await menu.boundingBox()
  const vp = page.viewportSize()
  assert.ok(m.y >= 0 && m.y + m.height <= vp.height && m.x + m.width <= vp.width, 'on the screen')
  await menu.getByRole('menuitem', { name: 'More', exact: true }).hover()
  const sub = page.locator('[role=menu]').last()
  assert.ok(await until(async () => (await sub.innerText().catch(() => '')).includes('Open full screen')), 'More opens on hover')
  for (const l of ['Pin to Quick access', 'Lock in place']) assert.ok((await sub.innerText()).includes(l), `${l} is under More`)
  assert.ok(at('Move to Work') < 0, 'boards are in the side menu, not the menu itself')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // a card neither shared nor private: sharing is right in its menu too
  const plain = await note('Plain list').boundingBox()
  await page.mouse.click(plain.x + 60, plain.y + 12, { button: 'right' })
  const m2 = page.locator('[role=menu]').last()
  await m2.waitFor()
  const l2 = (await m2.locator(':scope > [role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0])
  assert.ok(l2.includes('Let agents see this'), `sharing in the menu: ${l2.join(', ')}`)
  await page.keyboard.press('Escape')
})

test('a quick right-click opens the menu and picks nothing: on the board, on a card, low on the screen', async () => {
  await clearSelection()
  const board = async () => JSON.stringify((await api('/api/board')).cards)
  const before = await board()
  const links = opened.length
  // a click is down and up at once; on a Mac the menu is already open, under the pointer, when the button comes up
  const opens = async (x, y, how = { button: 'right' }) => {
    await page.mouse.click(x, y, how)
    await page.locator('[role=menu]').last().waitFor()
    await page.waitForTimeout(400) // the menu's slide-in, during which a stray pick would land
    const menus = await page.locator('[role=menu]').count()
    assert.equal(menus, 1, `the menu stays open at ${x},${y} (${menus} open; opened: ${opened.join(', ')})`)
    await page.keyboard.press('Escape')
    assert.ok(await until(async () => (await page.locator('[role=menu]').count()) === 0), 'and closes')
  }
  await opens(EMPTY.x, EMPTY.y)
  // it closes where it was opened, not at the top-left corner
  const anchor = await page.locator('span[data-anchor="board"]').evaluate(el => ({ left: el.style.left, top: el.style.top }))
  assert.deepEqual(anchor, { left: `${EMPTY.x}px`, top: `${EMPTY.y}px` })
  const card = await note('Shared plan').boundingBox()
  await opens(card.x + 60, card.y + 12)
  // low on the screen: the menu moves up to fit, over the pointer
  const size = page.viewportSize()
  await page.setViewportSize({ width: size.width, height: 360 })
  // (WebKit can drop a click sent while the window is still taking its new size: wait for it, and two frames)
  await page.waitForFunction(() => window.innerHeight === 360)
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.waitForTimeout(300)
  try {
    await opens(card.x + 60, 320)
    await opens(EMPTY.x, 320)
    // a press in a menu let go outside it leaves the next menu guarded all the same
    await page.mouse.click(EMPTY.x, 100, { button: 'right' })
    const menu = await page.locator('[role=menu]').last().boundingBox()
    await page.mouse.move(menu.x + menu.width / 2, menu.y + 2)
    await page.mouse.down()
    await page.mouse.move(EMPTY.x - 400, 200, { steps: 4 })
    await page.mouse.up()
    await page.keyboard.press('Escape')
    assert.ok(await until(async () => (await page.locator('[role=menu]').count()) === 0), 'closed')
    await opens(EMPTY.x, 320)
    // a Mac's Ctrl+click is a right-click
    if (process.platform === 'darwin') {
      await page.keyboard.down('Control')
      try {
        await opens(card.x + 60, 320, {})
      } finally {
        await page.keyboard.up('Control')
      }
    }
  } finally {
    await page.setViewportSize(size)
  }
  await page.waitForTimeout(1500) // the board is saved a moment after a change
  assert.equal(await board(), before, 'nothing on the board changed')
  assert.equal(opened.length, links, 'nothing opened in the browser')
})

test('full screen has the menu too (⋮ and a right-click on its bar), with only what makes sense there', async () => {
  await clearSelection()
  await note('Plain list').hover()
  await note('Plain list').getByRole('button', { name: 'Open full screen' }).click()
  const bar = page.locator('.reader .reader-bar')
  await bar.waitFor()
  const labels = async () => {
    const menu = page.locator('[role=menu]').last()
    await menu.waitFor()
    const l = (await menu.locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(Boolean)
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    return l
  }
  await bar.getByRole('button', { name: 'More' }).click()
  const viaButton = await labels()
  await bar.click({ button: 'right', position: { x: 60, y: 20 } })
  assert.deepEqual(await labels(), viaButton, 'right-click on the bar: the same menu')
  for (const l of ['Copy the text', 'Comment', 'Let agents see this', 'Move to another board', 'Archive note', 'Remove from board']) assert.ok(viaButton.includes(l), `${l} is in it`)
  for (const l of ['Open full screen', 'Roll up into its strip', 'Focus on this card', 'Tuck away', 'Lock in place', 'Hide its contents']) assert.ok(!viaButton.includes(l), `${l} is not`)
  assert.equal(viaButton.at(-1), 'Remove from board')
  assert.ok(await bar.isVisible(), 'Esc on the menu left full screen open')
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'hidden' })
})

test('full screen: Comment opens the thread under the bar, ready to type, and full screen stays; Esc closes the thread first', async () => {
  await clearSelection()
  await note('Plain list').hover()
  await note('Plain list').getByRole('button', { name: 'Open full screen' }).click()
  const bar = page.locator('.reader .reader-bar')
  await bar.waitFor()
  await bar.getByRole('button', { name: 'More' }).click()
  await page.locator('[role=menu]').last().getByRole('menuitem', { name: 'Comment' }).click()
  const box = page.getByRole('textbox', { name: 'New comment' })
  await box.waitFor()
  assert.ok(await until(() => box.evaluate(el => el === document.activeElement)), 'the box is ready to type in')
  assert.ok(await bar.isVisible(), 'full screen stays')
  // (still there once the menu has finished closing: it used to hand focus back to ⋮)
  await page.waitForTimeout(400)
  assert.ok(await box.evaluate(el => el === document.activeElement), 'the box keeps focus after the menu closes')
  await page.keyboard.type('Read this before Friday')
  await page.keyboard.press('Enter')
  const said = page.locator('.comment-pop .comment-text', { hasText: 'Read this before Friday' })
  await said.waitFor()
  assert.equal(await bar.locator('.reader-comments').innerText(), '1', 'the bar counts it')
  await page.keyboard.press('Escape')
  await box.waitFor({ state: 'hidden' })
  assert.ok(await bar.isVisible(), 'Esc closed the thread, not full screen')
  // the bar's button opens it again; the comment taken off, so the card is as it was
  await bar.locator('.reader-comments').click()
  // (by its name: the pencil before it is Edit, and editing hides the words too)
  await page.locator('.comment-pop').getByRole('button', { name: 'Delete comment' }).click()
  await said.waitFor({ state: 'hidden' })
  assert.ok(await until(async () => !((await api('/api/comments')).cards?.plain || []).length), 'the comment is gone')
  await page.keyboard.press('Escape')
  await box.waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'hidden' })
})

test('arrows: drag from a card to another, change it from its menu, take it off and undo, and it hides with its card', async () => {
  await clearSelection()
  const links = async () => (await api('/api/board')).links || []
  const saved = async check => until(async () => check(await links()), 4000)
  const dot = async (id, side) => {
    await page.locator(`.react-flow__node[data-id="${id}"]`).hover({ position: { x: 150, y: 200 } })
    const b = await page.locator(`.react-flow__node[data-id="${id}"] .link-${side}`).boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 })
    await page.mouse.move(to.x, to.y, { steps: 5 })
    await page.mouse.up()
  }
  // to the middle of the next card, not to one of its dots
  const shared = await dot('shared', 'right')
  const target = await page.locator('.react-flow__node[data-id="private"]').boundingBox()
  await drag(shared, { x: target.x + target.width / 2, y: target.y + target.height / 2 })
  assert.ok(await saved(l => l.some(x => x.from === 'shared' && x.to === 'private')), 'saved')
  const arrow = page.locator('.react-flow__edge').first()
  assert.equal(await arrow.count(), 1, 'drawn')

  // its menu, from a right-click on the line itself
  const onLine = () =>
    page.evaluate(() => {
      const p = document.querySelector('.react-flow__edge .arrow-line')
      const at = p.getPointAtLength(p.getTotalLength() / 2)
      const m = p.getScreenCTM()
      return { x: at.x * m.a + m.e, y: at.y * m.d + m.f }
    })
  // the two cards are close: the middle of the line is under their dots, which pass the click on to it
  let at = await onLine()
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Dashed line' }).click()
  assert.ok(await saved(l => l[0]?.dash === true), 'dashed')
  at = await onLine()
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Point the other way' }).click()
  assert.ok(await saved(l => l[0]?.from === 'private' && l[0]?.to === 'shared'), 'reversed')

  // Arrowheads: one submenu (One end, Both ends, None) in place of the two toggles, the current one ticked
  const heads = async choice => {
    at = await onLine()
    await page.mouse.click(at.x, at.y, { button: 'right' })
    const top = (await page.locator('[role=menu]').last().locator(':scope > [role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0])
    assert.ok(top.includes('Arrowheads'), `Arrowheads is in the arrow's menu: ${top}`)
    for (const l of ['Plain line, no arrowhead', 'Make it an arrow', 'Arrowheads at both ends', 'Arrowhead at one end']) assert.ok(!top.includes(l), `${l} is gone`)
    await page.getByRole('menuitem', { name: 'Arrowheads' }).hover()
    await page.getByRole('menuitem', { name: 'One end', exact: true }).waitFor()
    const ticked = async name => (await page.getByRole('menuitem', { name, exact: true }).locator('svg.lucide-check').count()) === 1
    const now = []
    for (const name of ['One end', 'Both ends', 'None']) if (await ticked(name)) now.push(name)
    if (choice) await page.getByRole('menuitem', { name: choice, exact: true }).click()
    else await page.keyboard.press('Escape'), await page.keyboard.press('Escape')
    return now
  }
  assert.deepEqual(await heads('Both ends'), ['One end'], 'one end is ticked to start with')
  assert.ok(await saved(l => l[0]?.heads === 'both'), 'both ends')
  assert.deepEqual(await heads('None'), ['Both ends'], 'the current one is ticked')
  assert.ok(await saved(l => l[0]?.heads === 'none'), 'no arrowheads')
  assert.deepEqual(await heads('One end'), ['None'])
  assert.ok(await saved(l => l[0] && l[0].heads === undefined), 'one end again')
  assert.deepEqual(await heads(null), ['One end'])

  // a label: double-click, type, Enter
  at = await onLine()
  await page.mouse.dblclick(at.x, at.y)
  await page.getByRole('textbox', { name: 'Arrow label' }).fill('feeds')
  await page.keyboard.press('Enter')
  assert.ok(await saved(l => l[0]?.label === 'feeds'), 'labelled')
  assert.equal(await page.locator('.arrow-label').innerText(), 'feeds')

  at = await onLine()
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await page.getByRole('menuitem', { name: /Remove the arrow/ }).click()
  assert.ok(await saved(l => l.length === 0), 'removed')
  await page.mouse.click(EMPTY.x, EMPTY.y)
  await page.keyboard.press('Control+z')
  assert.ok(await saved(l => l.length === 1 && l[0].label === 'feeds'), 'Undo brought it back')

  // a card in another space: its arrow goes out of view with it, and comes back
  await note('Private diary').click({ position: { x: 150, y: 200 } })
  await note('Private diary').click({ button: 'right', position: { x: 60, y: 12 } })
  await page.getByRole('menuitem', { name: 'Move to another board' }).hover()
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click()
  assert.ok(await until(async () => (await page.locator('.react-flow__edge').count()) === 0), 'hidden with its card')
  assert.equal((await links()).length, 1, 'still saved')
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => (await page.locator('.react-flow__edge').count()) === 1), 'back with Undo')

  // let go on empty board: a new shape there (an outline box, ready to type), with the arrow to it, not a sticky note
  const notes = await page.locator('.react-flow__node-note').count()
  const before = await page.locator('.react-flow__node-shape').count()
  await clearSelection()
  await drag(await dot('plain', 'bottom'), { x: 1000, y: 760 })
  assert.ok(await until(async () => (await page.locator('.react-flow__node-shape').count()) === before + 1), 'a new shape')
  assert.equal(await page.locator('.react-flow__node-note').count(), notes, 'no new sticky note')
  await page.getByRole('textbox', { name: "The shape's words" }).waitFor()
  const made = await until(async () => {
    const b = await api('/api/board')
    return b.cards?.find(c => c.type === 'shape' && (b.links || []).some(x => x.from === 'plain' && x.to === c.id))
  })
  assert.ok(made, 'with an arrow to it')
  assert.equal(made.shape.hollow, true, 'an outline box')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
})

test('Claude draws an arrow between cards it can see, sees it on both, and taking it away waits for Allow', async () => {
  await clearSelection()
  await note('Plain list').click({ position: { x: 150, y: 200 } })
  const drew = await agent('act', { steps: [{ ref: 'Shared plan', action: 'connectTo', args: ['Plain list', 'next'] }] })
  assert.equal(drew.output.ok, true)
  const links = async () => (await api('/api/board')).links || []
  assert.ok(await until(async () => (await links()).some(l => l.from === 'shared' && l.to === 'plain' && l.label === 'next')), 'saved')
  const snap = await agent('snapshot')
  const arrowsOf = t => snap.output.find(c => c.label === t)?.value.arrows || []
  assert.ok(arrowsOf('Shared plan').includes('→ "Plain list": next'))
  assert.ok(arrowsOf('Plain list').includes('← "Shared plan": next'))
  assert.ok(!arrowsOf('Shared plan').some(a => /Private/.test(a)), 'no arrow to a card it cannot see')

  // lined up beside a card it has an arrow to, a card leaves room for the arrow: 96 apart, not 28
  const cards = async () => (await api('/api/board')).cards
  const was = (await cards()).find(c => c.id === 'shared')
  // (to the right of Plain list: in view, so the view stays where it is)
  const placed = await agent('act', { steps: [{ ref: 'Shared plan', action: 'placeNextTo', args: ['Plain list', 'right'] }] })
  assert.equal(placed.output.ok, true)
  assert.ok(
    await until(async () => {
      const all = await cards()
      const s = all.find(c => c.id === 'shared')
      const p = all.find(c => c.id === 'plain')
      return s.x === p.x + p.w + 96 && s.y === p.y
    }),
    'beside it, with room for the arrow',
  )
  // (Ctrl+Z goes to the board with nothing focused)
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => (await cards()).find(c => c.id === 'shared').x === was.x), 'Undo puts it back')

  const gone = agent('act', { steps: [{ ref: 'Shared plan', action: 'disconnect', args: ['Plain list'] }] })
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  assert.ok(await until(async () => (await allow.count()) > 0), 'the Allow toast')
  await allow.click()
  assert.equal((await gone).output.ok, true)
  assert.ok(await until(async () => !(await links()).some(l => l.from === 'shared' && l.to === 'plain')), 'taken away')
  await clearSelection()
})


test('an arrow leaves and reaches the middle of a side; a card dragged near level snaps into line and the arrow runs straight', async () => {
  await clearSelection()
  const card = id => page.locator(`.react-flow__node[data-id="${id}"]`)
  const ys = () =>
    page.evaluate(() => {
      const d = document.querySelector('.react-flow__edge[aria-label="Edge from private to shared"] .arrow-line').getAttribute('d')
      const n = d.match(/-?\d+(\.\d+)?/g).map(Number)
      return [...new Set(n.filter((_, i) => i % 2 === 1).map(Math.round))]
    })
  // the strip, right of its title: drag it by dy (the first pixel's move only starts the drag)
  const dragBy = async (id, dy) => {
    const b = await card(id).boundingBox()
    await page.mouse.move(b.x + 125, b.y + 10)
    await page.mouse.down()
    await page.mouse.move(b.x + 125, b.y + 10 + 3 * Math.sign(dy))
    await page.mouse.move(b.x + 125, b.y + 10 + 4 * Math.sign(dy))
    await page.mouse.move(b.x + 125, b.y + 10 + dy / 2, { steps: 4 })
    await page.mouse.move(b.x + 125, b.y + 10 + dy, { steps: 4 })
    await page.mouse.up()
    await page.waitForTimeout(900) // saved a moment after
  }
  const yOf = async id => (await api('/api/board')).cards.find(c => c.id === id).y

  await dragBy('private', 60)
  const down = await yOf('private')
  assert.ok(down >= 50 && down <= 62, `moved down, out of line (${down})`)
  // the ends stay at the middles of the two sides (140 and 140 + down), so the arrow steps between them
  const bent = await ys()
  assert.ok(bent.includes(140) && bent.includes(140 + down), `from middle to middle: ${bent}`)
  // to a few pixels short of level: it snaps the rest of the way, and runs straight from middle to middle
  await dragBy('private', -(down - 4))
  assert.equal(await yOf('private'), 0, 'snapped level with the card it points to')
  assert.deepEqual(await ys(), [140])
})

test('with several cards selected, a card menu acts on all of them, and leaves out what is for one card', async () => {
  await clearSelection()
  await note('Plain list').click({ position: { x: 150, y: 200 } })
  await note('Shared plan').click({ position: { x: 150, y: 200 }, modifiers: ['Shift'] })
  await note('Shared plan').click({ button: 'right', position: { x: 60, y: 12 } })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  const labels = (await menu.locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(Boolean)
  for (const l of ['Fold these 2', 'Tuck these 2 away', 'Lock these 2 in place', 'Hide their contents', 'Archive these 2 notes', 'Remove these 2 from board'])
    assert.ok(labels.includes(l), `${l} is in it`)
  for (const l of ['Open full screen', 'Rename', 'Add a title', 'Copy the text', 'Comment']) assert.ok(!labels.includes(l), `${l} is not`)
  assert.ok(labels.includes('Compare side by side'), 'two notes can be compared')
  // one shared and one private: neither label claims they all are
  assert.ok(labels.includes('Let agents see this'), `labels fit all of them: ${labels}`)
  await page.keyboard.press('Escape')

  // a note and a Later card: they can't be compared, so it isn't offered
  await clearSelection()
  await note('Plain list').click({ position: { x: 150, y: 200 } })
  await page.locator('.react-flow__node-later').click({ position: { x: 200, y: 20 }, modifiers: ['Shift'] })
  await note('Plain list').click({ button: 'right', position: { x: 60, y: 12 } })
  const mixed = page.locator('[role=menu]').last()
  await mixed.waitFor()
  const l2 = (await mixed.locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(Boolean)
  assert.ok(l2.includes('Fold these 2') && !l2.includes('Compare side by side'), `no Compare for a Later card: ${l2}`)
  await page.keyboard.press('Escape')
  await clearSelection()
  await note('Plain list').click({ position: { x: 150, y: 200 } })
  await note('Shared plan').click({ position: { x: 150, y: 200 }, modifiers: ['Shift'] })
  await note('Shared plan').click({ button: 'right', position: { x: 60, y: 12 } })
  await page.locator('[role=menu]').last().waitFor()
  await page.locator('[role=menu]').last().getByRole('menuitem', { name: 'Remove these 2 from board' }).click()
  const on = async () => (await api('/api/board')).cards.map(c => c.id)
  assert.ok(await until(async () => !(await on()).includes('plain') && !(await on()).includes('shared')), 'both taken off')
  await page.mouse.click(EMPTY.x, EMPTY.y)
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => (await on()).includes('plain') && (await on()).includes('shared')), 'one Undo brings both back')
  await clearSelection()
})

test('sections: one from the board menu or around selected cards, named, dragged with what is in it, and Claude sees it', async () => {
  await clearSelection()
  const board = () => api('/api/board')
  const sections = async () => (await board()).cards.filter(c => c.type === 'section')
  const titleBox = page.locator('.react-flow__node-section .section-title')
  // a new section's title box has the cursor (it takes it back from the closing menu)
  // (and keeps it: a closing menu hands focus back once more, a moment later, and the box takes it back again)
  const titleReady = async () => {
    await until(() => page.evaluate(() => document.activeElement?.matches('.section-title input')))
    await page.waitForTimeout(400)
    assert.ok(await page.evaluate(() => document.activeElement?.matches('.section-title input')), "the title box has the cursor")
  }
  const removeSection = async title => {
    await page.locator('.react-flow__node-section .section-title', { hasText: title }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: /^Remove the group/ }).waitFor()
    assert.deepEqual(await wrapped(), [], 'no item in the section menu wraps')
    await page.getByRole('menuitem', { name: /^Remove the group/ }).click()
  }

  // from the board's menu: a new one where it was right-clicked, its title ready to type
  await page.mouse.click(EMPTY.x, EMPTY.y, { button: 'right' })
  await page.getByRole('menuitem', { name: /Group here/ }).click()
  await titleReady()
  // into the title box itself (typing at the keyboard can lose a letter while focus settles)
  await page.locator('.section-title input').fill('Ideas')
  await page.locator('.section-title input').press('Enter')
  assert.ok(await until(async () => (await sections()).some(s => s.title === 'Ideas')), 'made and named')
  await removeSection('Ideas')
  assert.ok(await until(async () => (await sections()).length === 0), 'taken off')

  // around two selected cards (Ctrl+Alt+G); the one between them is in it too, its middle being inside. (The board
  // scrolled down a little first: a section's title sits above it, and the cards are at the top of the window.)
  await page.mouse.move(EMPTY.x, EMPTY.y)
  await page.mouse.wheel(0, -160)
  await page.waitForTimeout(400)
  await note('Plain list').click({ position: { x: 150, y: 200 } })
  await note('Shared plan').click({ position: { x: 150, y: 200 }, modifiers: ['Shift'] })
  await page.keyboard.press('Control+Alt+g')
  await titleReady()
  await page.locator('.section-title input').fill('Plan')
  await page.locator('.section-title input').press('Enter')
  assert.ok(await until(async () => (await sections()).some(s => s.title === 'Plan')), 'around the two')
  const snap = await agent('snapshot')
  assert.equal(snap.output.find(c => c.label === 'Shared plan').value.section, 'Plan', 'Claude sees which section a card is in')
  assert.ok(!snap.output.some(c => c.component === 'card' && /^Plan$|^Section$/.test(c.label)), 'a section is not a card to Claude')

  // dragged by its title: what's in it comes along
  const before = Object.fromEntries((await board()).cards.map(c => [c.id, { x: c.x, y: c.y }]))
  const t = await titleBox.boundingBox()
  await page.mouse.move(t.x + 20, t.y + t.height / 2)
  await page.mouse.down()
  await page.mouse.move(t.x + 23, t.y + t.height / 2 + 3)
  await page.mouse.move(t.x + 24, t.y + t.height / 2 + 4)
  await page.mouse.move(t.x + 70, t.y + t.height / 2 + 34, { steps: 5 })
  await page.mouse.move(t.x + 120, t.y + t.height / 2 + 64, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(900)
  const after = Object.fromEntries((await board()).cards.map(c => [c.id, { x: c.x, y: c.y }]))
  const plan = (await sections())[0]
  const dx = after[plan.id].x - before[plan.id].x
  const dy = after[plan.id].y - before[plan.id].y
  assert.ok(dx > 50 && dy > 30, `the section moved (${dx}, ${dy})`)
  for (const id of ['plain', 'shared', 'private']) assert.deepEqual([after[id].x - before[id].x, after[id].y - before[id].y], [dx, dy], `${id} came along`)
  assert.deepEqual(after.later, before.later, 'a card outside it stayed')

  // Claude fits it to what's in it: 40 round the cards
  const fitted = await agent('act', { steps: [{ ref: 'Board', action: 'fitSection', args: ['Plan'] }] })
  assert.equal(fitted.output.ok, true)
  assert.ok(
    await until(async () => {
      const b = await board()
      const s = b.cards.find(c => c.type === 'section')
      const inside = b.cards.filter(c => ['plain', 'shared', 'private'].includes(c.id))
      return s.x === Math.min(...inside.map(c => c.x)) - 40 && s.y === Math.min(...inside.map(c => c.y)) - 40
    }),
    'fitted',
  )

  // Claude takes it off (after the user's Allow), its cards staying
  await clearSelection()
  const off = agent('act', { steps: [{ ref: 'Board', action: 'removeSection', args: ['Plan'] }] })
  const allowIt = page.getByRole('button', { name: 'Allow', exact: true })
  assert.ok(await until(async () => (await allowIt.count()) === 1), 'it asks first')
  await allowIt.click()
  assert.equal((await off).output.ok, true)
  assert.ok(await until(async () => (await sections()).length === 0), 'its cards stay when it goes')
  assert.ok((await board()).cards.some(c => c.id === 'plain'))
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await clearSelection()
})

test('a section folds to its bar and opens, tucks away with its cards, and goes with its last cards; Claude does both too', async () => {
  await clearSelection()
  const board = () => api('/api/board')
  const plan = async () => (await board()).cards.find(c => c.type === 'section' && c.title === 'Plan')
  // the section from the test before (put back by its undo), or a new one round the shared note
  if (!(await until(plan, 3000))) {
    await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Plan', ['Shared plan']] }] })
    assert.ok(await until(plan), 'a section to work with')
  }
  const s = await plan()
  const all = async () => (await board()).cards
  const heldIds = async () => (await all()).filter(c => c.inside === s.id).map(c => c.id).sort()
  const inIt = (await all()).filter(c => c.type !== 'section' && !c.space && !c.tucked && c.x + c.w / 2 > s.x && c.x + c.w / 2 < s.x + s.w && c.y + c.h / 2 > s.y && c.y + c.h / 2 < s.y + s.h).map(c => c.id).sort()
  assert.ok(inIt.includes('shared'), 'the shared note is in it')
  const title = page.locator(`.react-flow__node-section[data-id="${s.id}"] .section-title`)
  const visible = id => page.locator(`.react-flow__node[data-id="${id}"]`).isVisible()

  // folded by the chevron in its title: a bar, the cards out of sight where they were
  await title.locator('.section-fold').click()
  assert.ok(await until(async () => (await plan()).folded && (await heldIds()).join() === inIt.join()), 'folded, holding what was in it')
  assert.equal(await visible('shared'), false, 'its cards are out of sight')
  assert.match(await page.locator('.section-bar').innerText(), new RegExp(`${inIt.length} cards? in it`), 'the bar says how many')
  const snap = await agent('snapshot')
  assert.equal(snap.output.find(c => c.label === 'Shared plan').value.inFoldedSection, true, 'Claude sees the card is in a folded section')
  assert.deepEqual(snap.output.find(c => c.component === 'board').value.foldedSections, ['Plan'])

  // dragged folded: what it holds comes along, out of sight
  const before = Object.fromEntries((await all()).map(c => [c.id, { x: c.x, y: c.y }]))
  const t = await title.boundingBox()
  await page.mouse.move(t.x + 40, t.y + t.height / 2)
  await page.mouse.down()
  await page.mouse.move(t.x + 43, t.y + t.height / 2 + 3)
  await page.mouse.move(t.x + 44, t.y + t.height / 2 + 4)
  await page.mouse.move(t.x + 100, t.y + t.height / 2 + 34, { steps: 5 })
  await page.mouse.move(t.x + 140, t.y + t.height / 2 + 54, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(900)
  const after = Object.fromEntries((await all()).map(c => [c.id, { x: c.x, y: c.y }]))
  const dx = after[s.id].x - before[s.id].x
  const dy = after[s.id].y - before[s.id].y
  assert.ok(dx > 50, `the section moved (${dx}, ${dy})`)
  for (const id of inIt) assert.deepEqual([after[id].x - before[id].x, after[id].y - before[id].y], [dx, dy], `${id} came along`)

  // opened from its bar: all back, in it
  await page.locator('.section-bar').click()
  assert.ok(await until(async () => !(await plan()).folded && (await heldIds()).length === 0), 'open again')
  assert.ok(await until(() => visible('shared')), 'its cards are back')

  // tucked from its menu: one tab, the cards with it
  await title.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Tuck away', exact: true }).click()
  assert.ok(await until(async () => (await plan()).tucked && (await heldIds()).join() === inIt.join()), 'tucked with what was in it')
  const tabs = page.locator('.tuck-tab')
  assert.deepEqual(await tabs.allInnerTexts(), ['Plan'], 'one tab, the section')
  assert.match(await tabs.first().getAttribute('class'), /is-section/, "a section's tab looks apart (dashed)")
  assert.deepEqual((await agent('snapshot')).output.find(c => c.component === 'board').value.tuckedSections, ['Plan'], 'Claude sees it tucked')
  await tabs.first().click()
  assert.ok(await until(async () => !(await plan()).tucked && (await heldIds()).length === 0), 'back')
  assert.ok(await until(() => visible('shared')), 'with its cards')

  // its cards tucked: it goes with them, no empty box left
  await title.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Select what/ }).click()
  await page.locator(`.react-flow__node[data-id="${inIt[0]}"]`).click({ button: 'right', position: { x: 60, y: 12 } })
  await page.getByRole('menuitem', { name: /^Tuck (these \d+ )?away/ }).click()
  assert.ok(await until(async () => (await plan()).tucked && (await heldIds()).join() === inIt.join()), 'the section went with its last cards')
  assert.deepEqual(await tabs.allInnerTexts(), ['Plan'], 'one tab, the section')

  // Claude brings it back, folds it and opens it
  const act = (action, args) => agent('act', { steps: [{ ref: 'Board', action, args }] })
  assert.equal((await act('tuckSection', ['Plan', false])).output.ok, true)
  assert.ok(await until(async () => !(await plan()).tucked && (await heldIds()).length === 0), 'Claude brought it back')
  assert.equal((await act('foldSection', ['Plan'])).output.ok, true)
  assert.ok(await until(async () => (await plan()).folded), 'Claude folded it')
  assert.equal((await act('foldSection', ['Plan', false])).output.ok, true)
  assert.ok(await until(async () => !(await plan()).folded && (await heldIds()).length === 0), 'Claude opened it')
  await clearSelection()
})

test("a folded group opening over a group put under its bar moves that group down, whole, instead of taking it in (18 Dec)", async () => {
  // a board of its own: a folded group (open, 400 high) with a group put right under its bar
  await page.waitForTimeout(700)
  const shape = (id, text, x, y, extra = {}) => ({ id, type: 'shape', ref: '', space: 'room-t', x, y, w: 200, h: 120, shape: { kind: 'rounded', text }, ...extra })
  const cards = [
    { id: 'room-up', type: 'section', ref: '', space: 'room-t', title: 'Room upper', x: 1000, y: 1000, w: 600, h: 400, folded: true },
    shape('room-up-a', 'Upper card', 1040, 1100, { inside: 'room-up' }),
    { id: 'room-low', type: 'section', ref: '', space: 'room-t', title: 'Room lower', x: 1000, y: 1070, w: 600, h: 300 },
    shape('room-low-a', 'Lower card', 1040, 1150),
    // (beside it, further right: not in its way, stays put)
    shape('room-side', 'Side card', 1900, 1100),
  ]
  await rewriteBoard(b => ({ ...b, spaces: [...b.spaces, { id: 'room-t', name: 'Room test' }], space: 'room-t', cards: [...b.cards, ...cards] }))
  const bar = page.locator('.react-flow__node[data-id="room-up"] .section-bar')
  await bar.waitFor()
  await bar.click()
  const byId = async () => Object.fromEntries((await api('/api/board')).cards.map(c => [c.id, c]))
  assert.ok(await until(async () => !(await byId())['room-up'].folded), 'open')
  // (both moves are in one save, or the lower group's in the next: waited for, not timed)
  await until(async () => (c => c['room-low'].y >= c['room-up'].y + c['room-up'].h)(await byId()))
  await page.waitForTimeout(700)
  const c = await byId()
  const mid = (n, s) => n.x + n.w / 2 > s.x && n.x + n.w / 2 < s.x + s.w && n.y + n.h / 2 > s.y && n.y + n.h / 2 < s.y + s.h
  assert.ok(c['room-low'].y >= c['room-up'].y + c['room-up'].h, `the lower group moved below the opened one (${c['room-low'].y} vs ${c['room-up'].y + c['room-up'].h})`)
  assert.equal(c['room-low-a'].y - c['room-low'].y, 80, 'its card came with it')
  assert.ok(mid(c['room-low-a'], c['room-low']) && !mid(c['room-low-a'], c['room-up']), 'its card is in it, not in the upper group')
  assert.ok(mid(c['room-up-a'], c['room-up']), "the upper group's own card is back in it")
  assert.ok(!c['room-up-a'].inside, 'held no more')
  assert.deepEqual([c['room-side'].x, c['room-side'].y], [1900, 1100], 'what is beside it stays put')
  // (its board of its own taken off again)
  await rewriteBoard(b => ({ ...b, spaces: b.spaces.filter(x => x.id !== 'room-t'), space: 'main', cards: b.cards.filter(x => x.space !== 'room-t') }))
  await page.locator('.react-flow').waitFor()
})

test('a card dragged into a section lights it up; let go on its cards, it moves beside them, and the section grows round it', async () => {
  await clearSelection()
  const cards = async () => (await api('/api/board')).cards
  const s0 = (await cards()).find(c => c.type === 'section' && c.title === 'Plan')
  assert.ok(s0, 'the section from the tests before')
  const sec = await page.locator(`.react-flow__node-section[data-id="${s0.id}"]`).boundingBox()
  const head = page.locator('.react-flow__node[data-id="later"] .card-drag').first()
  const h = await head.boundingBox()
  const card = await page.locator('.react-flow__node[data-id="later"]').boundingBox()
  // its middle just inside the section's lower edge, the rest hanging out below
  const to = { x: sec.x + sec.width / 2, y: sec.y + sec.height - 20 - card.height / 2 + (h.y + h.height / 2 - card.y) }
  await page.mouse.move(h.x + 40, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + 44, h.y + h.height / 2 - 4)
  await page.mouse.move(to.x, to.y, { steps: 12 })
  assert.ok(await until(async () => (await page.locator('.section.is-drop').count()) === 1, 2000), 'it lights up while the card is over it')
  await page.mouse.up()
  assert.ok(await until(async () => (await page.locator('.section.is-drop').count()) === 0, 2000), 'and not once let go')
  assert.ok(
    await until(async () => {
      const all = await cards()
      const s = all.find(c => c.id === s0.id)
      const l = all.find(c => c.id === 'later')
      return s.h > s0.h && s.y + s.h >= l.y + l.h + 40 && s.x <= l.x - 40
    }),
    'the section grew round it, with room',
  )
  // let go on top of the notes in it: it moved beside one of them instead
  const now = await cards()
  const l = now.find(c => c.id === 'later')
  const over = now.filter(c => ['shared', 'private', 'plain'].includes(c.id) && !(l.x + l.w <= c.x || c.x + c.w <= l.x || l.y + l.h <= c.y || c.y + c.h <= l.y))
  assert.deepEqual(over.map(c => c.id), [], 'not on top of a card in the section')
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => (await cards()).find(c => c.id === s0.id).h === s0.h), 'one Undo puts both back')
  await clearSelection()
})

test("a right-click inside a section gives its menu, then what can go there; outside, the board's menu", async () => {
  await clearSelection()
  const s0 = (await api('/api/board')).cards.find(c => c.type === 'section' && c.title === 'Plan')
  assert.ok(s0, 'the section from the tests before')
  const sec = await page.locator(`.react-flow__node-section[data-id="${s0.id}"]`).boundingBox()
  const labels = async () => (await page.locator('[role=menu]').last().locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(Boolean)
  // the empty strip along its bottom, under the notes (away from its left corner, where Later reaches in)
  await page.mouse.click(sec.x + sec.width * 0.6, sec.y + sec.height - 14, { button: 'right' })
  await page.locator('[role=menu]').last().waitFor()
  assert.match(await page.locator('.pane-section-label').innerText(), /Plan/, 'its name heads the menu')
  const inside = await labels()
  for (const l of ['Fold it to its bar', "Fit it to what's in it", 'Sticky note here', 'Group here']) assert.ok(inside.includes(l), `${l} is in it`)
  for (const l of ['Tidy', 'Settings', 'Show everything', 'Undo']) assert.ok(!inside.includes(l), `${l} is not (board-wide)`)
  assert.deepEqual(await wrapped(), [], 'nothing wraps')
  await page.getByRole('menuitem', { name: 'Fold it to its bar' }).click()
  const plan = async () => (await api('/api/board')).cards.find(c => c.id === s0.id)
  assert.ok(await until(async () => (await plan()).folded), 'folded from there')
  await page.locator('.section-bar').click()
  assert.ok(await until(async () => !(await plan()).folded), 'open again')

  // outside it: the board's menu, no section in it
  await page.mouse.click(Math.min(1380, sec.x + sec.width + 80), sec.y + sec.height / 2, { button: 'right' })
  await page.locator('[role=menu]').last().waitFor()
  const outside = await labels()
  assert.ok(outside.includes('Tidy') && !outside.includes('Fold it to its bar'), "the board's own menu")
  assert.equal(await page.locator('.pane-section-label').count(), 0)
  await page.keyboard.press('Escape')
  await clearSelection()
})

test('while Claude reads a card a frame round it says so, the pill says Claude is at work, and both go a moment later', async () => {
  await clearSelection()
  const out = await agent('act', { steps: [{ ref: 'Shared plan', action: 'read' }] })
  assert.equal(out.output.ok, true)
  const frame = page.locator('.agent-frame', { hasText: 'Claude · reading' })
  assert.ok(await until(async () => (await frame.count()) === 1), 'framed')
  const f = await frame.boundingBox()
  const c = await page.locator('.react-flow__node[data-id="shared"]').boundingBox()
  assert.ok(f.x < c.x && f.y < c.y && f.x + f.width > c.x + c.width && f.y + f.height > c.y + c.height, 'round the card read')
  // (a read is over in a moment: by now the pill says Claude worked on the board, just now)
  assert.match(await page.locator('.agent-pill.is-shown').innerText(), /Claude (is working on|worked on) the board/)
  assert.ok(await until(async () => (await page.locator('.agent-frame').count()) === 0, 9000), 'gone a few seconds later')
  // the pill stays a while, saying when Claude last was at work
  assert.match(await page.locator('.agent-pill.is-shown.is-after').innerText(), /Claude worked on the board · (just now|\d+ s ago)/)
})

test("a comment can be deleted from its card's thread, Claude's too", async () => {
  await clearSelection()
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card: 'plain', text: 'Mine', by: 'you' }) })
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card: 'plain', text: 'From Claude', by: 'Claude' }) })
  const thread = async () => ((await api('/api/comments')).cards?.plain || []).map(c => c.text)
  await page.locator('.react-flow__node[data-id="plain"] .comment-bubble').click()
  const del = page.getByRole('button', { name: 'Delete comment' })
  assert.ok(await until(async () => (await del.count()) === 2), 'a delete button on each')
  await del.last().click()
  assert.ok(await until(async () => JSON.stringify(await thread()) === JSON.stringify(['Mine'])), "Claude's comment deleted")
  await page.locator('.toast', { hasText: 'Comment deleted' }).getByRole('button', { name: 'Undo' }).click()
  assert.ok(await until(async () => JSON.stringify(await thread()) === JSON.stringify(['Mine', 'From Claude'])), 'Undo brings it back, in its place')
  assert.ok(await until(async () => (await del.count()) === 2), 'both shown, the thread still open')
  await del.last().click()
  assert.ok(await until(async () => (await thread()).length === 1))
  await del.first().click()
  assert.ok(await until(async () => (await thread()).length === 0), 'and mine')
  await page.keyboard.press('Escape')
})

test('G finds what is out of sight too: a tucked card comes back, one in a folded group opens it', async () => {
  await spaceForTest('Go to hidden')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Plain sight'] }, { ref: 'Board', action: 'addSticky', args: ['Tucked receipt'] }, { ref: 'Board', action: 'addSticky', args: ['Folded recipe'] }] })
  await note('Folded recipe').waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Cooking', ['Folded recipe']] }] })
  await agent('act', { steps: [{ ref: 'Tucked receipt', action: 'tuck' }, { ref: 'Board', action: 'foldSection', args: ['Cooking'] }] })
  assert.ok(await until(async () => (await note('Tucked receipt').count()) === 0 && (await note('Folded recipe').count()) === 0), 'both out of sight')
  const go = async (words, said) => {
    await clearSelection()
    await page.keyboard.press('g')
    await page.getByRole('textbox', { name: 'Go to' }).fill(words)
    const row = page.locator('.goto-item')
    assert.equal(await row.count(), 1)
    assert.equal(await row.locator('.goto-kind').innerText(), said)
    await page.keyboard.press('Enter')
  }
  await go('receipt', 'tucked away')
  await note('Tucked receipt').waitFor()
  await go('recipe', 'in Cooking')
  await note('Folded recipe').waitFor()
  assert.ok(await until(async () => /\bselected\b/.test((await note('Folded recipe').getAttribute('class')) || '')), 'it is the one picked')
  await dropTestSpace('Go to hidden', ['Plain sight', 'Tucked receipt', 'Folded recipe', 'Cooking'].map(ref => ({ ref, action: 'remove' })))
})

test('comments: the bubble clicked as soon as the pointer reaches it: Esc right after closes the thread for good, and it stays open when the pointer leaves', async () => {
  await clearSelection()
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card: 'plain', text: 'Quick one', by: 'you' }) })
  const bubble = page.locator('.react-flow__node[data-id="plain"] .comment-bubble')
  const open = async () => (await page.locator('.comment-pop[data-state=open]').count()) === 1
  assert.ok(await until(async () => (await bubble.innerText()) === '1'), 'the comment is on its bubble')
  // (the pointer resting there opens it by itself after 350 ms: all of this comes sooner)
  await bubble.click()
  assert.ok(await until(open), 'open')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(800)
  assert.equal(await open(), false, 'closed, and it stays closed')
  await page.mouse.move(EMPTY.x, EMPTY.y)
  await page.waitForTimeout(500)
  await bubble.click()
  await page.waitForTimeout(600)
  await page.mouse.move(EMPTY.x, EMPTY.y)
  await page.waitForTimeout(800)
  assert.equal(await open(), true, 'clicked open, it stays')
  await page.getByRole('button', { name: 'Delete comment' }).click()
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => !(await open())), 'closed')
})

test('the first note clicked after Cockpit opens has the cursor at once: what is typed goes into it, not to the board', async () => {
  await page.reload()
  await page.locator('.react-flow__node[data-id="plain"] .cm-content').waitFor()
  // (the editor's file comes once the board has been drawn)
  assert.ok(await until(() => page.evaluate(() => performance.getEntriesByType('resource').some(r => /\/Editor-[^/]*\.js/.test(r.name))), 10000), "the editor's file is here")
  await page.waitForTimeout(1000)
  await orbAside(true)
  await page.evaluate(() => {
    window.__cursorAfter = null
    addEventListener('mouseup', () => {
      const from = performance.now()
      const look = () => (document.activeElement?.closest('.cm-editor') ? (window.__cursorAfter = performance.now() - from) : requestAnimationFrame(look))
      look()
    }, { capture: true, once: true })
  })
  await page.locator('.react-flow__node[data-id="plain"] .cm-content').click()
  assert.ok(await until(() => page.evaluate(() => window.__cursorAfter !== null)), 'the cursor is in it')
  const ms = Math.round(await page.evaluate(() => window.__cursorAfter))
  assert.ok(ms < 250, `the cursor came after ${ms} ms`)
  await page.keyboard.press('Escape')
  await clearSelection()
})

test('words selected on a card (a page too): Comment opens its thread with them quoted, the comment keeps them; your own comment can be edited (17 Dec)', async () => {
  await clearSelection()
  const thread = async () => (await api('/api/comments')).cards?.plain || []
  // (dragged across, as a person selects: a note's words are in its editor)
  const words = await page.locator('.react-flow__node[data-id="plain"]').getByText('Plain list').first().boundingBox()
  // (the note isn't being written in: the drag brings its editor with the words selected)
  await page.mouse.move(words.x + 1, words.y + words.height / 2)
  await page.mouse.down()
  await page.mouse.move(words.x + words.width - 1, words.y + words.height / 2, { steps: 6 })
  await page.mouse.up()
  const chip = page.locator('.select-comment')
  await chip.waitFor()
  await chip.click()
  await page.locator('.comment-quoting', { hasText: 'Plain list' }).waitFor()
  const box = page.getByRole('textbox', { name: 'New comment' })
  assert.equal(await box.getAttribute('placeholder'), 'Comment on these words')
  await box.pressSequentially('Rename this?')
  await box.press('Enter')
  assert.ok(await until(async () => (await thread()).some(c => c.text === 'Rename this?' && c.quote === 'Plain list')), 'kept with its words')
  await page.locator('.comment-quote', { hasText: 'Plain list' }).waitFor()
  assert.equal(await page.locator('.comment-quoting').count(), 0, 'the next comment is on the whole card')
  // edited in place: Enter saves, and it says so
  await page.locator('.comment', { hasText: 'Rename this?' }).hover()
  await page.getByRole('button', { name: 'Edit comment' }).click()
  const edit = page.getByRole('textbox', { name: 'Edit comment' })
  await edit.fill('Rename it to Shopping?')
  await edit.press('Enter')
  assert.ok(await until(async () => (await thread()).some(c => c.text === 'Rename it to Shopping?' && c.edited && c.quote === 'Plain list')), 'saved, quote kept')
  await page.locator('.comment', { hasText: 'Rename it to Shopping?' }).getByText(/edited/).waitFor()
  for (const c of await thread()) await api(`/api/comments/${c.id}/remove`, { method: 'POST', body: '{}' })
  await page.keyboard.press('Escape')
  // words selected in a page (it is in a frame of its own): the same Comment, above them
  const view = await viewAt()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addPage', args: ['Select page e2e', '<p>Budget review notes</p><p>Second line</p>'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const card = page.locator('.react-flow__node', { hasText: 'Select page e2e' })
  const words2 = card.frameLocator('iframe').getByText('Budget review notes')
  await words2.waitFor()
  await viewStill()
  // (tried again: on a busy PC the browser doesn't hand a page that just opened its first clicks)
  assert.ok(await until(async () => (await words2.click({ clickCount: 3 }), await page.waitForTimeout(400), (await chip.count()) === 1), 20_000), 'Comment, above the words')
  // selected right after a click on the board or the page's card: Comment stays (28 Dec: that click took it away)
  await page.evaluate(() => document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })))
  await words2.click({ clickCount: 3 })
  await page.waitForTimeout(900)
  assert.equal(await chip.count(), 1, 'and it stays')
  await featureShot('comment-on-page-words')
  await chip.click()
  await page.locator('.comment-quoting', { hasText: 'Budget review' }).waitFor()
  await page.keyboard.press('Escape')
  await agent('act', { steps: [{ ref: 'Select page e2e', action: 'remove' }] })
  // the view back where it was (the new page was brought into view): the next tests use the cards seeded at the top
  await panBack(view)
})

test('a comment offers @Claude: typing @ suggests it, Enter puts it in; the Send to Claude switch sends it without @Claude in it', async () => {
  await clearSelection()
  // (with no comments its + shows while the card is hovered)
  await page.locator('.react-flow__node[data-id="plain"]').hover()
  await page.locator('.react-flow__node[data-id="plain"] .comment-bubble').click()
  const box = page.getByRole('textbox', { name: 'New comment' })
  await box.click()
  await box.pressSequentially('Check the dates @cl')
  const offer = page.getByRole('option', { name: /@Claude/ })
  await offer.waitFor()
  await page.keyboard.press('Enter')
  assert.equal(await box.inputValue(), 'Check the dates @Claude ', 'Enter takes the suggestion, and sends nothing')
  assert.equal(await offer.count(), 0, 'and it goes')
  await page.locator('.comment-to-claude', { hasText: 'Claude gets this' }).waitFor()
  // the switch: nothing put in the words, the cursor stays where it is
  await box.press('ControlOrMeta+a')
  await box.press('Backspace')
  await page.keyboard.type('what changed?')
  const sw = page.getByRole('switch', { name: /Send to Claude/ })
  assert.equal(await sw.getAttribute('aria-checked'), 'false', 'off on a thread Claude has not answered')
  await sw.click()
  assert.equal(await sw.getAttribute('aria-checked'), 'true')
  assert.equal(await box.inputValue(), 'what changed?', 'the words are left as typed')
  await page.keyboard.type(' since Monday')
  assert.equal(await box.inputValue(), 'what changed? since Monday', 'and the cursor stayed in the box')
  // (not sent: a comment to Claude with no chat listening waits for the next one, the next test's)
  await box.press('ControlOrMeta+a')
  await box.press('Backspace')
  await page.keyboard.press('Escape')
})

test('Claude asks a question with its guess in grey and carries on; the person answers or takes the guess; Claude reads it', async () => {
  await clearSelection()
  const asked = await agent('act', { steps: [{ ref: 'Questions list', action: 'ask', args: ['How many are coming?', 'About 25', 'Shared plan'] }] })
  assert.equal(asked.output.ok, true)
  const box = page.getByRole('textbox', { name: 'Answer: How many are coming?' })
  assert.ok(await until(async () => (await box.count()) === 1), 'the Questions card came onto the board, with the question')
  assert.equal(await box.getAttribute('placeholder'), 'About 25', 'the guess, in grey where the answer goes')
  await box.fill('40')
  // the arrow in the box keeps it (Enter does too)
  await page.getByRole('button', { name: 'Save the answer' }).first().click()
  const read = async () => {
    const o = (await agent('act', { steps: [{ ref: 'Questions list', action: 'read' }] })).output
    return o.steps?.[0]?.result || []
  }
  assert.ok(await until(async () => (await read()).some(q => q.question === 'How many are coming?' && q.answer === '40' && q.state === 'answered')), 'Claude reads the answer')

  // a chat listening gets the answer straight away (no Tell Claude needed), and the card says it has it
  await agent('act', { steps: [{ ref: 'Questions list', action: 'ask', args: ['Which room?', 'The big one'] }] })
  // (once the server has it as listening: under load that can take longer than any fixed wait)
  const listening = async () => (await api('/api/agent/listening')).listening.includes('Claude · answers')
  const listener = api(`/api/agent/wait?label=${encodeURIComponent('Claude · answers')}`)
  assert.ok(await until(listening), 'the chat listens')
  await page.getByRole('button', { name: 'Use the guess' }).click()
  const heard = await listener
  assert.match(heard.ping?.text || '', /answered your question "Which room\?": The big one/, `the answer, to the listening chat: ${JSON.stringify(heard)}`)
  assert.ok(await until(async () => (await read()).some(q => q.question === 'Which room?' && q.answer === 'The big one')), 'the guess taken as the answer')
  assert.ok(await until(async () => (await api('/api/questions')).find(q => q.question === 'Which room?')?.told === 'Claude · answers'), 'it knows who has it')

  // choices: buttons to pick from, the guess marked
  await agent('act', { steps: [{ ref: 'Questions list', action: 'ask', args: ['Which day?', 'Friday', '', ['Thursday', 'Friday', 'Saturday']] }] })
  const friday = page.getByRole('button', { name: /^Friday/ })
  assert.ok(await until(async () => (await friday.count()) === 1), 'the choices, as buttons')
  assert.match(await friday.innerText(), /Claude's guess/)
  await page.getByRole('button', { name: 'Saturday' }).click()
  assert.ok(await until(async () => (await read()).some(q => q.question === 'Which day?' && q.answer === 'Saturday' && q.choices?.length === 3)), 'picked')

  // several open: an answer waits for the rest (the chat wakes once for them all, not once an answer); Send now sends it
  await agent('act', { steps: [{ ref: 'Questions list', action: 'ask', args: ['Starters?', 'Soup', '', ['Soup', 'Salad']] }, { ref: 'Questions list', action: 'ask', args: ['Dessert?', 'Cake', '', ['Cake', 'Fruit']] }] })
  const salad = page.getByRole('button', { name: 'Salad' })
  assert.ok(await until(async () => (await salad.count()) === 1), 'both asked')
  const waiting = api(`/api/agent/wait?label=${encodeURIComponent('Claude · answers')}`)
  assert.ok(await until(listening), 'it listens again')
  await salad.click()
  const bar = page.getByRole('status').filter({ hasText: 'Your answer waits' })
  assert.ok(await until(async () => (await bar.count()) === 1), 'the card says the answer waits for the other question')
  assert.match(await bar.innerText(), /other question, then go together/)
  await bar.getByRole('button', { name: 'Send now' }).click()
  const together = await waiting
  assert.deepEqual(together.ping?.answers?.map(x => x.answer), ['Salad'], 'Send now: the answer so far')
  assert.match(together.ping.text, /1 more of your questions is still open/)
  assert.ok(await until(async () => (await bar.count()) === 0), 'nothing waits any more')
  await page.getByRole('button', { name: 'Fruit' }).click()

  // the questions show in the Questions panel at the side (no card brought onto the board)
  assert.equal(await page.locator('.react-flow__node-questions').count(), 0, 'no Questions card made')
  assert.ok(await page.getByRole('complementary', { name: 'Questions' }).isVisible(), 'the panel')
  // taking a question away waits for Allow
  const gone = agent('act', { steps: [{ ref: 'Questions list', action: 'remove', args: ['Which day?'] }] })
  await page.getByRole('button', { name: 'Allow', exact: true }).click()
  assert.equal((await gone).output.ok, true)

  // several in one call: one question for all of them, before any runs; not allowed, none run
  const two = [{ ref: 'Questions list', action: 'remove', args: ['How many are coming?'] }, { ref: 'Questions list', action: 'remove', args: ['Which room?'] }]
  const left = async () => (await api('/api/questions')).map(q => q.question)
  // (the 20 s the Allow waits is cut to a second here: what's checked is what Claude is told, not the wait)
  await page.evaluate(() => {
    const real = (window.__realSetTimeout = window.setTimeout)
    window.setTimeout = (f, ms, ...a) => real(f, ms >= 20_000 && ms <= 30_000 ? 1000 : ms, ...a)
  })
  const refused = agent('act', { steps: two })
  assert.ok(await until(async () => /Claude wants to do 2 things/.test(await page.locator('body').innerText())), 'one question for both')
  const no = (await refused).output
  await page.evaluate(() => (window.setTimeout = window.__realSetTimeout))
  assert.equal(no.ok, false, 'not allowed (it timed out): nothing ran')
  assert.match(no.error?.message || '', /Nobody pressed Allow/, 'Claude is told nobody answered, not only "refused"')
  assert.ok((await left()).includes('How many are coming?') && (await left()).includes('Which room?'))
  // (from a chat, the missed Allow waits in Questions as Claude's plan: taken away here, it isn't what's tested)
  for (const q of (await api('/api/questions')).filter(q => q.kind === 'proposal')) await api(`/api/questions/${q.id}/remove`, { method: 'POST' })
  const both = agent('act', { steps: two })
  const all = page.getByRole('button', { name: 'Allow all' })
  assert.ok(await until(async () => (await all.count()) === 1, 15_000), `Allow all: ${await Promise.race([both, page.locator('.agent-hud, [role="alertdialog"], [role="dialog"]').allInnerTexts()]).then(x => JSON.stringify(x).slice(0, 400))}`)
  assert.ok((await all.boundingBox()).height <= 30, '"Allow all" on one line')
  await all.click()
  assert.equal((await both).output.ok, true)
  assert.ok(await until(async () => !(await left()).some(q => q === 'How many are coming?' || q === 'Which room?')), 'both gone, one Allow')
  // an answer half typed stays while the panel slides away and back
  await agent('act', { steps: [{ ref: 'Questions list', action: 'ask', args: ['Draft kept?', 'Yes'] }] })
  const draft = page.getByRole('textbox', { name: 'Answer: Draft kept?' })
  assert.ok(await until(async () => (await draft.count()) === 1, 10000), 'asked')
  await draft.fill('half typed')
  await page.getByRole('button', { name: 'Slide the questions away (Esc)' }).click()
  assert.ok(await until(async () => (await draft.count()) === 0), 'slid away')
  await page.locator('.qpanel-tab').click()
  assert.equal(await draft.inputValue(), 'half typed', 'what was typed is still there')
  await page.getByRole('button', { name: 'Save the answer' }).first().click()
  assert.ok(await until(async () => (await api('/api/questions')).find(q => q.question === 'Draft kept?')?.answer === 'half typed'), 'and sent')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.getByRole('complementary', { name: 'Questions' }).count()) === 0), 'Esc slides the panel away')
})

test('Questions and the orb\'s chat stay open beside each other: a click in one leaves the other, a click on the board puts both away', async () => {
  await clearSelection()
  await orbAside(false)
  await page.keyboard.press('Escape')
  await agent('act', { steps: [{ ref: 'Questions list', action: 'ask', args: ['Both panels?', 'Yes'] }] })
  const q = page.locator('.qpanel')
  const chat = page.locator('.orb-panel')
  if (!(await until(async () => (await q.count()) === 1, 2000))) await page.locator('.qpanel-tab').click()
  await q.waitFor()
  await page.locator('button.orb').click()
  await chat.waitFor()
  await page.waitForTimeout(300)
  assert.equal(await q.count(), 1, 'opening the chat leaves Questions out')
  await q.locator('.qpanel-title').click()
  await page.getByRole('textbox', { name: /^Message to / }).click()
  await page.waitForTimeout(300)
  assert.equal(await chat.count(), 1, 'a click in Questions leaves the chat open')
  assert.equal(await q.count(), 1, 'a click in the chat leaves Questions out')
  // somewhere the empty board shows: both go
  const spot = await page.evaluate(() => {
    for (let y = innerHeight - 140; y > 100; y -= 40)
      for (let x = innerWidth / 2 + 200; x > 200; x -= 40) if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
  })
  await page.mouse.click(spot.x, spot.y)
  assert.ok(await until(async () => (await q.count()) === 0 && (await chat.count()) === 0), 'a click on the board puts both away')
  // the orb in a right corner: Questions keeps clear of it (it lay over the orb, so the chat couldn't be opened)
  const moveOrb = async corner => {
    await page.locator('button.orb').click({ button: 'right' })
    await page.getByRole('menuitem', { name: /^Move to/ }).hover()
    await page.getByRole('menuitemradio', { name: corner }).click()
    await page.waitForTimeout(700)
  }
  for (const corner of ['Top right', 'Bottom right']) {
    await moveOrb(corner)
    await page.locator('.qpanel-tab').click()
    await q.waitFor()
    await page.waitForTimeout(400)
    const covered = await page.locator('button.orb').evaluate(o => {
      const r = o.getBoundingClientRect()
      return !o.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    })
    assert.equal(covered, false, `Questions is not over the orb (${corner})`)
    await page.keyboard.press('Escape')
    await q.waitFor({ state: 'detached' })
  }
  await moveOrb('Top left')
  await orbAside(true)
  for (const x of (await api('/api/questions')).filter(x => x.question === 'Both panels?')) await api(`/api/questions/${x.id}/remove`, { method: 'POST' })
})

test('a chat listening for the board shows on the pill; Tell Claude wakes it with what was typed', async () => {
  await clearSelection()
  // (Claude looks once: an answer it hasn't had yet, the test before's, would go to it as soon as it listens)
  await agent('snapshot')
  // what scripts/wait-ping.mjs does: an open request, answered when the user pings
  const waiting = fetch(`${base}/api/agent/wait?label=${encodeURIComponent('Claude · e2e')}`, { headers: H }).then(r => r.json())
  // (the pill says "Claude is listening", or, in the half minute after Claude worked, that it did; the button either way)
  const tell = page.locator('.agent-pill.is-shown').getByRole('button', { name: 'Tell Claude' })
  assert.ok(await until(async () => (await tell.count()) === 1), 'the pill has a Tell Claude button')
  // changed your mind: the close button sends nothing and leaves Tell Claude there
  let woke = false
  waiting.then(() => (woke = true))
  await tell.click()
  await page.getByRole('textbox', { name: /Tell Claude/ }).fill('never mind')
  await page.getByRole('button', { name: 'Close without telling Claude' }).click()
  assert.equal(await tell.count(), 1, 'Tell Claude is back')
  await page.waitForTimeout(400)
  assert.equal(woke, false, 'nothing was sent')
  await tell.click()
  await page.getByRole('textbox', { name: /Tell Claude/ }).fill('Have a look at my plan')
  await page.keyboard.press('Enter')
  const got = await waiting
  assert.equal(got.ping?.text, 'Have a look at my plan')
  assert.ok(await until(async () => (await page.getByRole('button', { name: 'Tell Claude' }).count()) === 0), 'no one listening now: no button')
})

test('typing to Tell Claude with a card selected while Claude works on the board: the box stays and has all of it; the board takes none of it', async () => {
  await clearSelection()
  const waiting = fetch(`${base}/api/agent/wait?label=${encodeURIComponent('Claude · e2e')}`, { headers: H }).then(r => r.json())
  const tell = page.locator('.agent-pill.is-shown').getByRole('button', { name: 'Tell Claude' })
  assert.ok(await until(async () => (await tell.count()) === 1), 'the pill has a Tell Claude button')
  // a note selected: Space there opens it full screen, letters go into it
  await note('Plain list').click({ position: { x: 30, y: 8 } })
  await page.locator('.react-flow__node.selected').first().waitFor()
  const stickies = () => page.locator('.react-flow__node-note').count()
  const before = await stickies()
  await tell.click()
  const box = page.getByRole('textbox', { name: /Tell Claude/ })
  await box.waitFor()
  // Claude starts on the board halfway through (the pill goes busy; a sticky it makes used to take the cursor)
  const typing = page.keyboard.type('look at the dates and then the names', { delay: 40 })
  await page.waitForTimeout(300)
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Made while you typed'] }] })
  await typing
  assert.equal(await box.inputValue(), 'look at the dates and then the names', 'all of it is in the box')
  assert.equal(await page.locator('.reader').count(), 0, 'Space opened nothing full screen')
  assert.ok(!(await note('Made while you typed').innerText()).includes('names'), "nothing typed went into Claude's sticky")
  await page.keyboard.press('Enter')
  // about the card selected as the box opened, not the one Claude made (and selected) meanwhile
  assert.equal((await waiting).ping?.text, 'look at the dates and then the names (selected on the board: "Plain list")')
  // (Claude's sticky taken off again, for the tests after)
  await clearSelection()
  await page.keyboard.press('ControlOrMeta+z')
  assert.ok(await until(async () => (await stickies()) === before), 'undo took the sticky off')
})

// last: a pasted card lands where the mouse is, on the empty spot the other tests use
test('pasting: a link becomes a card, Ctrl+Shift+V keeps one on Later, a short password goes to Snippets', async () => {
  await clearSelection()
  const paste = text =>
    page.evaluate(t => {
      const dt = new DataTransfer()
      dt.setData('text/plain', t)
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
    }, text)
  const items = () => page.locator('.react-flow__node-item').count()

  const n0 = await items()
  await paste(`${base}/api/health?card`)
  assert.ok(await until(async () => (await items()) === n0 + 1, 15000), 'a card')

  await page.keyboard.down('Control')
  await page.keyboard.down('Shift')
  await page.keyboard.press('KeyV')
  await page.keyboard.up('Shift')
  await page.keyboard.up('Control')
  await paste(`${base}/api/health?later`)
  const kept = await until(async () => (await api('/api/shown')).find(e => /later$/.test(e.url || '') && e.later === 'todo'))
  assert.ok(kept, 'kept on Later')
  assert.equal(await items(), n0 + 1, 'no card for it')

  await paste('nkC6Hsyvm8UnRe')
  const secret = await until(async () => (await api('/api/snippets')).find(s => s.secret))
  assert.ok(secret, 'kept in Snippets as a secret')
})

test('text comes in the same way dropped or typed as pasted: a secret goes to Snippets, a path opens the file; words pasted on the Later card are kept there; twenty files dropped are twenty cards', async () => {
  await clearSelection()
  await spaceForTest('Text in')
  const drop = (text, files = 0) =>
    page.evaluate(
      ([t, n, at]) => {
        const dt = new DataTransfer()
        if (t) dt.setData('text/plain', t)
        for (let i = 0; i < n; i++) dt.items.add(new File([`file ${i}`], `Dropped ${i}.txt`, { type: 'text/plain' }))
        const pane = document.querySelector('.react-flow__pane')
        for (const type of ['dragover', 'drop']) pane.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }))
      },
      [text, files, { x: 300, y: 300 }],
    )
  const secrets = async () => (await api('/api/snippets')).filter(s => s.secret).length
  const stickies = () => page.locator('.react-flow__node-note').count()
  const n0 = await secrets()
  await drop('Zk9qVt4mWx7pRb')
  assert.ok(await until(async () => (await secrets()) === n0 + 1), 'dropped: kept as a secret')
  assert.equal(await stickies(), 0, 'not a note anyone can read')
  const file = path.join(T, 'Dropped path.md')
  fs.writeFileSync(file, '# Opened from its path\n')
  await drop(file)
  await page.locator('.react-flow__node-item', { hasText: 'Dropped path' }).waitFor()
  await drop('Call the caterer')
  assert.ok(await until(async () => (await stickies()) === 1), 'plain words: a sticky')
  // Ctrl+K: a secret typed there is offered as one, first
  await clearSelection()
  await page.keyboard.press('Control+k')
  await page.locator('[cmdk-input]').fill('Hq3nTz8yLd5wCv')
  await page.locator('[cmdk-item]', { hasText: 'Keep as a secret snippet' }).waitFor()
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => (await secrets()) === n0 + 2), 'Enter keeps it as a secret')
  // the Later card selected: words pasted are kept on it, not put on the board
  await clearSelection()
  await page.keyboard.press('l')
  const later = page.locator('.react-flow__node-later')
  await later.waitFor()
  await page.waitForTimeout(500)
  await selectOnly(later)
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'Compare the two quotes (later e2e)')
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
  })
  assert.ok(await until(async () => (await api('/api/shown')).some(e => e.later === 'todo' && /two quotes/.test(`${e.title} ${e.text || ''}`))), 'kept on Later')
  assert.equal(await stickies(), 1, 'no sticky for it')
  // files past a dozen aren't left out
  const items = () => page.locator('.react-flow__node-item').count()
  const i0 = (await api('/api/board')).cards.filter(c => c.type === 'item').length
  await drop('', 20)
  assert.ok(await until(async () => (await api('/api/board')).cards.filter(c => c.type === 'item').length === i0 + 20, 12000), `all twenty: ${await items()}`)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await dropSpacesForTest(s => s.name === 'Text in')
})

test('pasting a terminal table: into a sticky it is written as a Markdown table, onto the board a new sticky gets one', async () => {
  const BOX = '┌──────┬─────┐\n│ Name │ Age │\n├──────┼─────┤\n│ Ada  │ 36  │\n└──────┴─────┘'
  const MD = '| Name | Age |\n| --- | --- |\n| Ada | 36 |'
  const pasteOn = (selector, t) =>
    page.evaluate(
      ([sel, t]) => {
        const dt = new DataTransfer()
        dt.setData('text/plain', t)
        const el = sel ? document.activeElement : document.body
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
      },
      [selector, t],
    )
  const stickyWith = () =>
    until(async () => {
      const dir = path.join(notesDir, 'stickies')
      // (not the temporary file of a save going on, which is gone a moment later)
      return fs.readdirSync(dir).find(f => f.endsWith('.md') && fs.readFileSync(path.join(dir, f), 'utf8').includes(MD))
    }, 5000)

  // into a note
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Paste here\n\n'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const c = await until(async () => {
    for (const x of (await api('/api/board')).cards.filter(x => x.type === 'note' && x.ref.startsWith('stickies/'))) {
      try {
        if (fs.readFileSync(path.join(notesDir, x.ref), 'utf8').startsWith('Paste here')) return x
      } catch {}
    }
  })
  assert.ok(c, 'the sticky')
  const card = page.locator(`.react-flow__node[data-id="${c.id}"]`)
  await card.scrollIntoViewIfNeeded()
  await card.locator('.cm-content').click()
  // (the cursor is in the note before the paste: a note just made may still be taking it)
  assert.ok(await until(() => card.locator('.cm-content').evaluate(el => el === document.activeElement)), 'the cursor in the note')
  await page.waitForTimeout(150)
  await page.keyboard.press('ControlOrMeta+End')
  await pasteOn('active', BOX)
  const inNote = await until(() => fs.readFileSync(path.join(notesDir, c.ref), 'utf8').includes(`Paste here\n\n${MD}`), 5000)
  assert.ok(inNote, `written as Markdown, on its own line: ${fs.readFileSync(path.join(notesDir, c.ref), 'utf8')}`)
  // between words on a line: the table goes on lines of its own, the words either side of it kept apart
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n\nabcdef')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft')
  await pasteOn('active', BOX)
  assert.ok(await until(() => fs.readFileSync(path.join(notesDir, c.ref), 'utf8').includes(`abc\n\n${MD}\n\ndef`), 5000), 'kept apart')
  // in a code block it stays as it was copied
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n\n```\n')
  await pasteOn('active', BOX)
  assert.ok(await until(() => fs.readFileSync(path.join(notesDir, c.ref), 'utf8').includes(`\`\`\`\n${BOX}`), 5000), 'kept as copied in code')
  await page.keyboard.press('Escape')

  // onto the board: the + box opens with it, and a new sticky note takes it
  for (const f of fs.readdirSync(path.join(notesDir, 'stickies'))) if (f !== path.basename(c.ref) && fs.readFileSync(path.join(notesDir, 'stickies', f), 'utf8').includes(MD)) assert.fail('none yet')
  await clearSelection()
  await pasteOn(null, BOX)
  await page.locator('.palette').waitFor()
  await page.keyboard.press('Enter')
  const others = await until(async () => {
    const dir = path.join(notesDir, 'stickies')
    return fs.readdirSync(dir).find(f => f !== path.basename(c.ref) && fs.readFileSync(path.join(dir, f), 'utf8').includes(MD))
  }, 5000)
  assert.ok(others, 'a new sticky note with the Markdown table')
})

test('Ctrl+K shows a few recent things, Show more opens up the rest, and typing searches all of them', async () => {
  await clearSelection()
  // a long history: 30 kept links, the oldest first
  for (let i = 1; i <= 30; i++) {
    await api('/api/shown', { method: 'POST', body: JSON.stringify({ url: `${base}/api/health?kept${i}`, title: `Kept page ${String(i).padStart(2, '0')}${i === 1 ? ' zebra' : ''}` }) })
    await new Promise(r => setTimeout(r, 15))
  }
  const box = page.locator('[cmdk-root]')
  const group = box.locator('[cmdk-group]', { hasText: /^Kept/ })
  const rows = () => group.locator('[cmdk-item]:not([data-value^="__more"])').count()
  const moreRow = group.locator('[cmdk-item][data-value^="__more"]')
  await until(async () => (await api('/api/shown')).length >= 30)
  await page.keyboard.press('Control+KeyK')
  assert.ok(await until(async () => (await rows()) === 6, 8000), 'six recent kept things, not the whole history')
  // (the board may still be taking in the last of the 30 when Ctrl+K opens: "Show 18 more" once under load)
  assert.ok(await until(async () => /Show 20 more/.test(await moreRow.innerText().catch(() => '')), 8000), `Show 20 more: ${await moreRow.innerText().catch(() => 'no row')}`)
  await moreRow.click()
  assert.ok(await until(async () => (await rows()) === 26), 'twenty more after Show more')

  // the oldest one is far past what is shown, and typing finds it
  const input = box.locator('[cmdk-input]')
  assert.ok(await until(() => input.evaluate(el => el === document.activeElement), 2000), 'the search box keeps the keys after Show more')
  await page.keyboard.type('zebra')
  const found = await until(async () => (await rows()) === 1 && /Kept page 01 zebra/.test(await group.innerText()))
  assert.ok(found, `found by searching all of them; typed "${await input.inputValue()}", shown: ${(await box.innerText()).slice(0, 300)}`)
  await page.keyboard.press('Escape')
})

test('on a Mac the shortcuts say ⌘ (Windows keeps Ctrl), and ⌘⌥G makes a section though Option turns the G into ©', async () => {
  await clearSelection()
  const sections = async () => (await api('/api/board')).cards.filter(c => c.type === 'section')
  const had = (await sections()).length
  // what a Mac sends for ⌘⌥G: the key is ©, only its place on the keyboard says G
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '©', code: 'KeyG', metaKey: true, altKey: true, bubbles: true, cancelable: true })))
  assert.ok(await until(async () => (await sections()).length === had + 1), 'a section was made')
  await until(() => page.evaluate(() => document.activeElement?.matches('.section-title input')))
  await page.locator('.section-title input').fill('Mac keys')
  await page.locator('.section-title input').press('Enter')
  // (its title may sit under another card here, so its menu is opened on it directly)
  await page.locator('.react-flow__node-section .section-title', { hasText: 'Mac keys' }).dispatchEvent('contextmenu', { bubbles: true, button: 2 })
  await page.getByRole('menuitem', { name: /^Remove the group/ }).click()
  assert.ok(await until(async () => (await sections()).length === had), 'taken off again')

  await clearSelection()
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
  const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await list.waitFor()
  const text = await list.innerText()
  if (process.platform === 'darwin') {
    assert.match(text, /⌘/, 'the list says ⌘')
    assert.doesNotMatch(text, /Ctrl/, 'and never Ctrl')
    assert.doesNotMatch(text, /anywhere in Windows/, 'no Windows-only hotkey')
  } else {
    assert.match(text, /Ctrl/)
    assert.doesNotMatch(text, /⌘/)
  }
  // tabs by where you are; nothing selected, it opens on Everyday; each tab fits without scrolling
  const tabs = list.getByRole('tab')
  assert.deepEqual(await tabs.allInnerTexts(), ['Everyday', 'Cards', 'Moving around', 'Tables', 'Drawing', 'Tours', 'Kinds of card'])
  assert.equal(await list.getByRole('tab', { name: 'Everyday' }).getAttribute('aria-selected'), 'true')
  assert.match(await list.getByRole('tabpanel').innerText(), /New sticky note/)
  // a key's "also" shows in the line under the list as it's pointed at (and is read out with it)
  await list.locator('.keys-row', { hasText: 'Undo' }).first().hover()
  assert.ok(await until(async () => /Undo: .*redoes/.test(await list.locator('.keys-hint').innerText())), 'the hint line says more')
  // (and every kind of card, in a tab of its own)
  for (const t of ['Kinds of card', 'Everyday', 'Cards', 'Moving around', 'Tables', 'Drawing', 'Tours']) {
    await list.getByRole('tab', { name: t }).click()
    if (t === 'Kinds of card') {
      assert.match(await list.getByRole('tabpanel').innerText(), /Sticky note[\s\S]*Listen[\s\S]*Chat/)
      await featureShot('card-kinds-list')
    }
    const [sh, ch] = await list.evaluate(el => [el.scrollHeight, el.clientHeight])
    assert.ok(sh <= ch + 2, `${t} fits without scrolling (${sh} > ${ch})`)
  }
  assert.match(await list.getByRole('tabpanel').innerText(), /Next stop/)
  // ↑ ↓ go along the tabs
  await page.keyboard.press('ArrowUp')
  assert.equal(await list.getByRole('tab', { name: 'Drawing' }).getAttribute('aria-selected'), 'true')
  // the search looks through every tab, and says how many each has
  await list.getByRole('textbox', { name: 'Find a shortcut or a kind of card' }).fill('excel')
  assert.ok(await until(async () => !/Sticky/i.test(await list.getByRole('tabpanel').innerText())), 'only what matches')
  assert.match(await list.getByRole('tabpanel').innerText(), /Copy the block, ready for Excel/)
  assert.equal(await list.getByRole('tab', { name: /Tables/ }).locator('.keys-hits').innerText(), '1')
  await list.getByRole('textbox', { name: 'Find a shortcut or a kind of card' }).fill('zzzz')
  await list.getByText('Nothing for').waitFor()
  await page.keyboard.press('Escape')
  // (closed for good before a key goes to the board: while it's still fading, N is the dialog's)
  await list.waitFor({ state: 'hidden' })

  // a Mac's delete key (Backspace) takes a selected card off the board; elsewhere only Delete does
  await clearSelection()
  // (the note N makes: not one an earlier test left on the board)
  const before = new Set((await api('/api/board')).cards.map(c => c.id))
  await page.keyboard.press('n')
  const sticky = await until(async () => (await api('/api/board')).cards.find(c => c.type === 'note' && !before.has(c.id)))
  assert.ok(sticky, 'a new sticky note')
  // Esc leaves the note, which stays selected
  await page.keyboard.press('Escape')
  await until(() => page.evaluate(id => document.querySelector(`.react-flow__node[data-id="${id}"]`)?.classList.contains('selected') && document.activeElement === document.body, sticky.id))
  await page.keyboard.press('Backspace')
  const gone = async () => !(await api('/api/board')).cards.some(c => c.id === sticky.id)
  if (process.platform === 'darwin') assert.ok(await until(gone), 'Backspace took it off')
  else {
    await page.waitForTimeout(800)
    assert.ok(!(await gone()), 'Backspace leaves it on Windows')
    await page.keyboard.press('Delete')
    assert.ok(await until(gone), 'Delete takes it off')
  }
})

test('many tucked cards: as many tabs as fit, the rest under "N more", found and brought back from its list', async () => {
  await clearSelection()
  for (let i = 1; i <= 16; i++) await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: [`Parked idea ${i}

for later`] }] })
  let lastTuck
  for (let i = 1; i <= 16; i++) {
    let r
    for (let k = 0; k < 20; k++) {
      r = await agent('act', { steps: [{ ref: `Parked idea ${i}`, action: 'tuck' }] })
      if (r.output?.ok !== false) break
      await new Promise(res => setTimeout(res, 150))
    }
    lastTuck = r
  }
  const shown = page.locator('.tuck-tray .tuck-tab:not(.is-over):not(.tuck-more)')
  const more = page.locator('.tuck-tray .tuck-more')
  assert.ok(await until(async () => (await more.count()) === 1, 8000), `an N more tab; tabs: ${await page.locator('.tuck-tray .tuck-tab').count()}, notes: ${await page.locator('.react-flow__node-note').count()}, last: ${JSON.stringify(lastTuck).slice(0, 300)}`)
  const n = await shown.count()
  assert.ok(n > 0 && n < 16, `some tabs fit across, not all (${n})`)
  const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.tuck-tray .tuck-tab:not(.is-over)')].map(t => t.getBoundingClientRect().right)))
  assert.ok(right <= 1400, 'nothing runs off the screen')
  assert.match(await more.innerText(), new RegExp(`${16 - n} more`))

  await more.click()
  const rows = page.locator('.tuck-row')
  assert.equal(await rows.count(), 16 - n, 'the rest, listed')
  // a long list has a search box
  if (16 - n > 7) {
    await page.locator('.tuck-search').fill('idea 16')
    assert.ok(await until(async () => (await rows.count()) === 1), 'found by its title')
  }
  await rows.filter({ hasText: 'Parked idea 16' }).click()
  assert.ok(await until(async () => (await page.locator('.react-flow__node-note', { hasText: 'Parked idea 16' }).count()) === 1), 'brought back to the board')
  await page.keyboard.press('Escape')
})

test('a card brought back from the tray whose spot is out of sight comes into view; the cards in view stay in view', async () => {
  await clearSelection()
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Back in view\n\nfrom the tray'] }] })
  const card = note('Back in view')
  await card.waitFor()
  await page.keyboard.press('Escape')
  const flowAt = () => card.evaluate(el => el.style.transform.match(/translate\(([-\d.]+)px, ?([-\d.]+)px\)/).slice(1).map(Number))
  const [fx, fy] = await flowAt()
  await agent('act', { steps: [{ ref: 'Back in view', action: 'tuck' }] })
  const tab = page.locator('.tuck-tray .tuck-tab:not(.is-over)', { hasText: 'Back in view' })
  assert.ok(await until(async () => (await tab.count()) === 1 || (await page.locator('.tuck-tray .tuck-more').count()) === 1), 'tucked')
  // zoom in on the corner of the screen furthest from where it was
  const vp = () => page.evaluate(() => document.querySelector('.react-flow__viewport').style.transform.match(/translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([-\d.]+)\)/).slice(1).map(Number))
  const [x0, y0, z0] = await vp()
  const sx = x0 + fx * z0
  const sy = y0 + fy * z0
  const vw = page.viewportSize().width
  const vh = page.viewportSize().height
  await page.mouse.move(sx < vw / 2 ? vw - 60 : 60, sy < vh / 2 ? vh - 140 : 140)
  await page.keyboard.down('Control')
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -200), await page.waitForTimeout(60)
  await page.keyboard.up('Control')
  await page.waitForTimeout(500)
  const [x1, y1, z1] = await vp()
  const was = { x: x1 + fx * z1, y: y1 + fy * z1 }
  const offScreen = was.x > vw || was.y > vh || was.x + 300 * z1 < 0 || was.y + 280 * z1 < 0
  const inView = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.react-flow__node')]
        .filter(n => n.style.visibility !== 'hidden' && !n.classList.contains('react-flow__node-section'))
        .filter(n => { const b = n.getBoundingClientRect(); return b.right > 0 && b.bottom > 0 && b.left < innerWidth && b.top < innerHeight })
        .map(n => n.dataset.id),
    )
  const seenBefore = await inView()
  // from the tray (or its list); (the tray may still be drawing its tabs: looked for again till it is one or the other)
  const more = page.locator('.tuck-tray .tuck-more')
  const row = page.locator('.tuck-row', { hasText: 'Back in view' })
  const brought = await until(async () => {
    if (await tab.count()) return (await tab.click({ timeout: 2000 }).then(() => true, () => false))
    if (await more.count()) {
      await more.click({ timeout: 2000 }).catch(() => {})
      if (await row.count()) return row.click({ timeout: 2000 }).then(() => true, () => false)
      await page.keyboard.press('Escape')
    }
    return false
  }, 10000)
  assert.ok(brought, 'brought back from the tray')
  await card.waitFor()
  await page.waitForTimeout(600)
  const box = await card.boundingBox()
  assert.ok(box.x + box.width / 2 > 0 && box.x + box.width / 2 < vw && box.y + box.height / 2 > 0 && box.y + box.height / 2 < vh, `in view (${JSON.stringify(box)}), its spot was ${offScreen ? 'out of sight' : 'in sight'}`)
  const [, , z2] = await vp()
  assert.equal(z2, z1, 'the zoom stays')
  const seenAfter = await inView()
  if (offScreen) assert.ok(seenBefore.filter(id => seenAfter.includes(id)).length > 0, `the cards in view stay in view (before ${seenBefore.length}, still ${seenBefore.filter(id => seenAfter.includes(id)).length})`)
  // and it lies on no card
  const over = await card.evaluate(el => {
    const a = el.getBoundingClientRect()
    return [...document.querySelectorAll('.react-flow__node')]
      .filter(n => n !== el && n.style.visibility !== 'hidden' && !n.classList.contains('react-flow__node-section'))
      .filter(n => { const b = n.getBoundingClientRect(); return a.left < b.right - 4 && b.left < a.right - 4 && a.top < b.bottom - 4 && b.top < a.bottom - 4 })
      .map(n => n.textContent.slice(0, 30))
  })
  assert.deepEqual(over, [], 'on no other card')
  await page.keyboard.press('0')
})

test('a tucked tab dragged down onto the board comes out where it is let go; a click on a tab still brings it back', async () => {
  await clearSelection()
  await page.keyboard.press('0')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Dragged out\n\nof the tray'] }] })
  const card = note('Dragged out')
  await card.waitFor()
  const size = await card.boundingBox()
  await agent('act', { steps: [{ ref: 'Dragged out', action: 'tuck' }] })
  const tab = page.locator('.tuck-tray .tuck-tab:not(.is-over)', { hasText: 'Dragged out' })
  // (the tray may be full from the tests before: make room)
  if (!(await until(async () => (await tab.count()) === 1, 3000))) {
    const others = await page.locator('.tuck-tray .tuck-tab:not(.is-over):not(.tuck-more)').count()
    for (let i = 0; i < others && !(await tab.count()); i++) await page.locator('.tuck-tray .tuck-tab:not(.is-over):not(.tuck-more)').first().click(), await page.waitForTimeout(150)
  }
  await tab.waitFor()
  // a spot on the board to drop on: an empty one if there is room, else any bit of open board (it goes beside the card there)
  const spot = await page.evaluate(({ w, h }) => {
    const boxes = [...document.querySelectorAll('.react-flow__node')].filter(n => n.style.visibility !== 'hidden').map(n => n.getBoundingClientRect())
    let any = null
    for (let y = 120; y < innerHeight - 140; y += 30)
      for (let x = 120; x < innerWidth - 120; x += 30) {
        if (!document.elementFromPoint(x, y)?.closest('.react-flow__pane')) continue
        any ??= { x, y, empty: false }
        const r = { left: x - w / 2 - 10, right: x + w / 2 + 10, top: y - 30, bottom: y + h + 10 }
        if (y + h < innerHeight - 60 && boxes.every(b => b.right < r.left || r.right < b.left || b.bottom < r.top || r.bottom < b.top)) return { x, y, empty: true }
      }
    return any
  }, { w: size.width, h: size.height })
  assert.ok(spot, 'an empty spot to drop on')
  const t = await tab.boundingBox()
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2)
  await page.mouse.down()
  await page.mouse.move(t.x + t.width / 2, t.y + 80, { steps: 4 })
  assert.equal(await page.locator('.tuck-ghost').count(), 1, 'a ghost follows the pointer')
  await page.mouse.move(spot.x, spot.y, { steps: 8 })
  await page.mouse.up()
  assert.ok(await until(async () => await card.isVisible()), 'on the board')
  const b = await card.boundingBox()
  if (spot.empty) assert.ok(Math.abs(b.x + b.width / 2 - spot.x) < 30 && Math.abs(b.y - spot.y) < 40, `where it was let go (${JSON.stringify(b)} vs ${JSON.stringify(spot)})`)
  else assert.ok(Math.abs(b.x + b.width / 2 - spot.x) < b.width * 1.5 + 60 && Math.abs(b.y + b.height / 2 - spot.y) < b.height * 1.5 + 60, `near where it was let go (${JSON.stringify(b)} vs ${JSON.stringify(spot)})`)
  // on no other card
  const over = await card.evaluate(el => {
    const a = el.getBoundingClientRect()
    return [...document.querySelectorAll('.react-flow__node')]
      .filter(n => n !== el && n.style.visibility !== 'hidden' && !n.classList.contains('react-flow__node-section'))
      .filter(n => { const r = n.getBoundingClientRect(); return a.left < r.right - 4 && r.left < a.right - 4 && a.top < r.bottom - 4 && r.top < a.bottom - 4 })
      .map(n => n.textContent.slice(0, 30))
  })
  assert.deepEqual(over, [], 'on no other card')
  assert.equal(await page.locator('.tuck-ghost').count(), 0, 'the ghost goes')
  // a click still brings a tab back
  await agent('act', { steps: [{ ref: 'Dragged out', action: 'tuck' }] })
  assert.ok(await until(async () => await card.isHidden()), 'tucked again')
  await tab.click()
  assert.ok(await until(async () => await card.isVisible()), 'a click brings it back')
  // a row of the "N more" list drags out too (a narrow window and two tucked: every tab is in the list)
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Also tucked\n\nfor the list'] }] })
  await note('Also tucked').waitFor()
  await agent('act', { steps: [{ ref: 'Also tucked', action: 'tuck' }, { ref: 'Dragged out', action: 'tuck' }] })
  assert.ok(await until(async () => await card.isHidden()), 'tucked once more')
  const wide = page.viewportSize()
  await page.setViewportSize({ width: 460, height: wide.height })
  try {
    const more = page.locator('.tuck-tray .tuck-more')
    await more.waitFor()
    await more.click()
    const row = page.locator('.tuck-row', { hasText: 'Dragged out' })
    await row.waitFor()
    const r = await row.boundingBox()
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width / 2 - 30, r.y + 70, { steps: 4 })
    assert.ok(await until(async () => (await page.locator('.tuck-row').count()) === 0), 'the list closes as the drag starts')
    assert.equal(await page.locator('.tuck-ghost').count(), 1, 'a ghost follows the pointer')
    const drop = await page.evaluate(() => {
      for (let y = innerHeight - 90; y > 120; y -= 20)
        for (let x = 60; x < innerWidth - 60; x += 20) if (document.elementFromPoint(x, y)?.closest('.react-flow__pane')) return { x, y }
      return null
    })
    assert.ok(drop, 'open board to drop on')
    await page.mouse.move(drop.x, drop.y, { steps: 6 })
    await page.mouse.up()
    assert.ok(await until(async () => await card.isVisible()), 'out of the list onto the board')
    assert.equal(await page.locator('.tuck-ghost').count(), 0, 'the ghost goes')
  } finally {
    await page.mouse.up().catch(() => {})
    await page.setViewportSize(wide)
  }
})

test('put away on the shelf: until when, off the board and the tray, listed with its day, back on its day or by hand', async () => {
  await clearSelection()
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Team call notes\n\nfor the 27th'] }] })
  const card = note('Team call notes')
  assert.ok(await until(async () => (await card.count()) === 1, 8000), 'the card')
  await agent('act', { steps: [{ ref: 'Team call notes', action: 'focus' }] })
  await page.waitForTimeout(500)
  // (it may sit partly above the window: bring it down)
  const box = await card.boundingBox()
  if (box && box.y < 80) {
    await page.mouse.move(700, 600)
    await page.mouse.wheel(0, box.y - 160)
    await page.waitForTimeout(400)
  }
  await card.click({ button: 'right', position: { x: 60, y: 14 } })
  // put away at once (no question first); the toast's "Pick a day…" asks until when
  await page.getByRole('menuitem', { name: 'Put on the shelf' }).click()
  assert.ok(await until(async () => (await card.isHidden())), 'off the board at once')
  await page.getByRole('button', { name: 'Pick a day…' }).click()
  // (it stays on the shelf while the day is picked: it used to come back onto the board till then)
  await page.getByRole('button', { name: /^In two weeks/ }).waitFor()
  await page.waitForTimeout(300)
  assert.equal(await card.isHidden(), true, 'still off the board while the day is picked')
  await page.getByRole('button', { name: /^In two weeks/ }).click()
  assert.ok(await until(async () => (await card.isHidden())), 'off the board')
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.shelf?.until > Date.now() + 10 * 86_400_000)), 'its day is set: two weeks')
  const shelfTab = page.locator('.shelf-corner')
  assert.ok(await until(async () => /Shelf\s*1/.test(await shelfTab.innerText().catch(() => ''))), 'the shelf tab counts it')
  assert.equal(await page.locator('.tuck-tray .tuck-tab', { hasText: 'Team call notes' }).count(), 0, 'not among the tucked tabs')
  await shelfTab.click()
  const row = page.locator('.shelf-row', { hasText: 'Team call notes' })
  assert.match(await row.innerText(), /back /, 'says the day it comes back')
  await page.keyboard.press('Escape')

  // its day comes (the clock moved on 15 days): back on the board where the user is looking, tagged, off the shelf
  // (it used to wait in the tray, where it went unseen among the tucked tabs)
  const vpBefore = await page.evaluate(() => document.querySelector('.react-flow__viewport').style.transform)
  await page.evaluate(() => {
    const real = (window.__realNow = Date.now)
    Date.now = () => real() + 15 * 86_400_000
    dispatchEvent(new Event('focus'))
  })
  assert.ok(await until(async () => (await card.isVisible())), 'back on the board')
  assert.equal(await shelfTab.count(), 0, 'the shelf is empty')
  assert.equal(await page.locator('.tuck-tray .tuck-tab', { hasText: 'Team call notes' }).count(), 0, 'not in the tray')
  const tag = card.locator('.back-tag')
  assert.ok(await until(async () => (await tag.count()) === 1), 'tagged "Back from the shelf"')
  const cb = await card.boundingBox()
  assert.ok(cb.x + cb.width / 2 > 0 && cb.x + cb.width / 2 < page.viewportSize().width && cb.y + cb.height / 2 > 0 && cb.y + cb.height / 2 < page.viewportSize().height, 'in view')
  assert.equal(await page.evaluate(() => document.querySelector('.react-flow__viewport').style.transform), vpBefore, 'the view stays')
  // the tag stays after a reload, and goes once the card is touched
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.back)), 'kept in the saved board')
  await tag.click()
  assert.ok(await until(async () => (await tag.count()) === 0), 'the tag goes when touched')

  // put away with no day, and brought back from the shelf's list
  await card.click({ button: 'right', position: { x: 60, y: 14 } })
  await page.getByRole('menuitem', { name: 'Put on the shelf' }).click()
  await until(async () => (await shelfTab.count()) === 1)
  assert.equal(await page.getByRole('button', { name: 'Until I bring it back' }).count(), 0, 'no question asked')
  await shelfTab.click()
  await page.locator('.shelf-row', { hasText: 'Team call notes' }).click()
  assert.ok(await until(async () => (await card.isVisible())), 'brought back by hand')
  // the saved board keeps it as it is now: on the board, not on the shelf
  const saved = (await api('/api/board')).cards.find(c => c.type === 'note' && /team-call|Team call/i.test(c.ref + (c.title || '')))
  assert.ok(!saved || !saved.shelf, 'not on the shelf in the saved board')

  // Claude puts it on the shelf for three days, and brings it back
  await page.evaluate(() => {
    Date.now = window.__realNow
    dispatchEvent(new Event('focus'))
  })
  const r1 = await agent('act', { steps: [{ ref: 'Team call notes', action: 'putOnShelf', args: [3] }] })
  assert.notEqual(r1.output?.ok, false, JSON.stringify(r1).slice(0, 200))
  assert.ok(await until(async () => (await shelfTab.count()) === 1 && (await card.isHidden())), 'Claude put it on the shelf')
  assert.ok(await until(async () => (await api('/api/board')).cards.find(c => c.shelf)?.shelf?.until > Date.now() + 2 * 86_400_000), 'back in about three days')
  await agent('act', { steps: [{ ref: 'Team call notes', action: 'bringBack' }] })
  assert.ok(await until(async () => await card.isVisible()), 'and brought back')
})

/** A card taken off the board by the agent, with the person's Allow if it asks for one. */
async function takeOffCard(title) {
  const gone = agent('act', { steps: [{ ref: title, action: 'remove' }] })
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  await Promise.race([gone, allow.first().waitFor({ timeout: 10000 }).then(() => allow.last().click())]).catch(() => {})
  assert.notEqual((await gone).output?.ok, false, `${title} taken off`)
  assert.ok(await until(async () => (await page.locator('.react-flow__node', { hasText: title }).count()) === 0), `${title} gone from the board`)
}

test('the wheel moves the board across cards: a scroll from the board carries on over them, and a card with nothing to scroll moves the board', async () => {
  await clearSelection()
  const r = await agent('act', { steps: [{ ref: 'Board', action: 'addPage', args: ['Wheel page', '<p>Short page, nothing to scroll.</p>'] }] })
  assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'Wheel page' })
  assert.ok(await until(async () => (await card.count()) === 1, 10000), 'the page is on the board')
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Wheel page']] }] })
  await page.waitForTimeout(600)
  await card.frameLocator('iframe').locator('p').waitFor()
  const y = () => page.evaluate(() => Number(/translate\([-\d.]+px, ?([-\d.]+)px\)/.exec(document.querySelector('.react-flow__viewport').style.transform)[1]))
  const box = await card.locator('iframe').boundingBox()
  // an empty spot of board beside it
  const empty = await page.evaluate(({ x, y, h }) => {
    for (let dx = 60; dx < 600; dx += 20) for (const yy of [y, y + h / 2, y + h]) if (document.elementFromPoint(x - dx, yy)?.classList.contains('react-flow__pane')) return { x: x - dx, y: yy }
    return null
  }, { x: box.x, y: box.y, h: box.height })
  assert.ok(empty, 'an empty spot beside the card')
  // a scroll started on the board, then over the page: the board keeps moving
  await page.mouse.move(empty.x, empty.y)
  const y0 = await y()
  await page.mouse.wheel(0, 100)
  assert.ok(await until(async () => (await y()) < y0, 2000), 'the board moved')
  const y1 = await y()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 100)
  assert.ok(await until(async () => (await y()) < y1, 2000), `still moving over the page (${y1} → ${await y()})`)
  // a scroll that starts on the page, which has nothing to scroll: the board moves too
  await page.waitForTimeout(700)
  const y2 = await y()
  const b2 = await card.locator('iframe').boundingBox()
  await page.mouse.move(b2.x + b2.width / 2, b2.y + Math.min(40, b2.height / 2))
  await page.mouse.wheel(0, 100)
  assert.ok(await until(async () => (await y()) < y2, 3000), `a page with nothing to scroll moves the board (${y2} → ${await y()})`)
  // (out of Focus and its card taken off: the tests after it find Main as they expect)
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  await takeOffCard('Wheel page')
})

test('a page card far out of view is not drawn but keeps running: back in view, what was typed is still there', async () => {
  await clearSelection()
  const r = await agent('act', { steps: [{ ref: 'Board', action: 'addPage', args: ['Far page', '<label>Name <input id="who"></label>'] }] })
  assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'Far page' })
  assert.ok(await until(async () => (await card.count()) === 1, 10000), 'the page is on the board')
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Far page']] }] })
  const frame = card.locator('iframe')
  await card.frameLocator('iframe').locator('#who').fill('kept words')
  assert.equal(await frame.getAttribute('data-far'), null, 'in view, drawn')
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  // the board moved well away from it (a scroll on empty board, to the right)
  await page.mouse.move(EMPTY.x, EMPTY.y)
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 600)
    await page.waitForTimeout(30)
  }
  assert.ok(await until(async () => (await frame.getAttribute('data-far')) !== null, 4000), 'far out of view: not drawn')
  assert.equal(await frame.evaluate(f => getComputedStyle(f).visibility), 'hidden')
  // Claude's picture of it still shows the page (its stand-in doesn't take the hidden mark)
  const look = await agent('act', { steps: [{ ref: 'Board', action: 'look', args: [['Far page']] }] })
  assert.notEqual(look.output?.ok, false, JSON.stringify(look).slice(0, 300))
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Far page']] }] })
  assert.ok(await until(async () => (await frame.getAttribute('data-far')) === null, 4000), 'back in view: drawn again')
  assert.equal(await card.frameLocator('iframe').locator('#who').inputValue(), 'kept words', 'what was typed is kept')
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  await takeOffCard('Far page')
})

test('a page filled in full screen shows the same on its card, and the other way round', async () => {
  await clearSelection()
  const html = `<label>Name <input id="who"></label><label><input id="ok" type="checkbox"> OK</label>`
  const r = await agent('act', { steps: [{ ref: 'Board', action: 'addPage', args: ['Fill both ways', html] }] })
  assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'Fill both ways' })
  assert.ok(await until(async () => (await card.count()) === 1, 10000), 'the page is on the board')
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Fill both ways']] }] })
  await page.waitForTimeout(600)
  const inCard = card.frameLocator('iframe')
  // (a page takes what it keeps once it has loaded: typed before that, the kept values come in over it)
  const loaded = f => f.locator('body').evaluate(() => new Promise(r => window.cockpit.onReady(r)))
  await inCard.locator('#who').waitFor()
  await loaded(inCard)
  // typed in full screen: there on the card after closing it
  await card.hover()
  await card.getByRole('button', { name: 'Open full screen' }).click()
  const bar = page.locator('.reader .reader-bar')
  await bar.waitFor()
  const big = page.locator('.reader').frameLocator('iframe')
  await big.locator('#who').waitFor()
  await loaded(big)
  await big.locator('#who').fill('Ada')
  // (ticked as a click on it does, without the pointer: on CI's crowded board a pointer click there didn't land)
  const tick = (f, on) => f.locator('#ok').evaluate((el, on) => { if (el.checked !== on) el.click() }, on)
  await tick(big, true)
  // (closed with its X: Esc goes to the page while it's being typed in)
  await bar.getByRole('button', { name: 'Close (Esc)' }).click()
  await bar.waitFor({ state: 'hidden' })
  assert.ok(await until(async () => (await inCard.locator('#who').inputValue()) === 'Ada', 3000), `the card shows what was typed in full screen (${await inCard.locator('#who').inputValue()})`)
  assert.ok(await inCard.locator('#ok').isChecked(), 'and the tick')
  // typed on the card: there in full screen
  await inCard.locator('#who').fill('Grace')
  await tick(inCard, false)
  await card.hover()
  await card.getByRole('button', { name: 'Open full screen' }).click()
  await bar.waitFor()
  await big.locator('#who').waitFor()
  await loaded(big)
  assert.ok(await until(async () => (await big.locator('#who').inputValue().catch(() => '')) === 'Grace', 3000), `full screen shows what was typed on the card: ${await big.locator('#who').inputValue().catch(e => e.message)} ${await big.locator('#ok').isChecked().catch(() => '?')}; the card: ${await inCard.locator('#who').inputValue().catch(e => e.message)}; kept: ${JSON.stringify((await api('/api/shown')).find(e => e.title === 'Fill both ways')?.pageState?.fields)}`)
  assert.ok(!(await big.locator('#ok').isChecked()), 'and the untick')
  await bar.getByRole('button', { name: 'Close (Esc)' }).click()
  await bar.waitFor({ state: 'hidden' })
  // (out of Focus and its card taken off: the tests after it find Main as they expect)
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  await takeOffCard('Fill both ways')
})

test('a page Claude makes keeps what is typed and ticked in it, after the board reloads; Claude reads it back', async () => {
  await clearSelection()
  const html = `<style>body{font:16px sans-serif;padding:12px}</style>
    <label>People <input id="people" type="number" value="1"></label>
    <label>Cost <input id="cost" type="number" value="0"></label>
    <label><input id="paid" type="checkbox"> Paid</label>
    <p>Each: <b id="each">0</b></p>
    <ul id="list"></ul>
    <button id="add" type="button">Add</button>
    <script>
      const calc = () => (document.getElementById('each').textContent = (Number(cost.value) / Math.max(1, Number(people.value))).toFixed(2))
      document.addEventListener('input', calc)
      calc()
      const draw = () => (document.getElementById('list').innerHTML = (cockpit.get('items') || []).map((x, i) => '<li><input type="checkbox" id="it-' + i + '"> ' + x + '</li>').join(''))
      document.getElementById('add').onclick = () => { cockpit.set('items', [...(cockpit.get('items') || []), 'Item ' + ((cockpit.get('items') || []).length + 1)]); draw() }
      addEventListener('cockpit-ready', draw)
    </script>`
  // (every board save the page sends during this test, and console errors: said if it fails)
  const saves = []
  const onSave = async res => {
    const req = res.request()
    if (new URL(res.url()).pathname !== '/api/board' || req.method() === 'GET') return
    let n = '?'
    try { n = JSON.parse(req.postData() || '{}').cards?.length } catch {}
    saves.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${req.method()} ${res.status()} cards:${n}${res.status() >= 300 ? ' ' + (await res.text().catch(() => '')).slice(0, 80) : ''}`)
  }
  const onFail = req => req.url().includes('/api/board') && saves.push(`failed ${req.method()} ${req.failure()?.errorText}`)
  // (sent, as well as answered: a save sent and never answered looks different from one never sent)
  const onSend = req => new URL(req.url()).pathname === '/api/board' && req.method() !== 'GET' && saves.push(`${((Date.now() - t0) / 1000).toFixed(1)}s sent ${req.method()}`)
  const onConsole = m => m.type() === 'error' && saves.push('console: ' + m.text().slice(0, 120))
  const t0 = Date.now()
  page.on('response', onSave)
  page.on('request', onSend)
  page.on('requestfailed', onFail)
  page.on('console', onConsole)
  const r = await agent('act', { steps: [{ ref: 'Board', action: 'addPage', args: ['Trip splitter', html] }] })
  assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'Trip splitter' })
  assert.ok(await until(async () => (await card.count()) === 1, 10000), `the page is on the board; items: ${JSON.stringify(await page.locator('.react-flow__node-item').allInnerTexts()).slice(0, 400)}; shown: ${JSON.stringify((await api('/api/shown')).slice(0, 3).map(e => [e.title, e.path]))}; r: ${JSON.stringify(r).slice(0, 200)}`)
  // (earlier tests leave cards about: bring it into view, alone)
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Trip splitter']] }] })
  await page.waitForTimeout(600)
  const frame = card.frameLocator('iframe')
  await frame.locator('#people').fill('4')
  await frame.locator('#cost').fill('300')
  await frame.locator('#paid').click()
  await frame.locator('#add').click()
  await frame.locator('#add').click()
  // a checkbox the page drew itself, after it loaded
  await frame.locator('#it-1').click()
  assert.equal(await frame.locator('#each').innerText(), '75.00')
  // Ctrl+wheel over the page zooms the board (never the window): the page passes it on
  const zoomOf = () => page.evaluate(() => Number(/scale\(([\d.]+)\)/.exec(document.querySelector('.react-flow__viewport').style.transform)?.[1]))
  const z0 = await zoomOf()
  const box = await card.locator('iframe').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 120)
  await page.keyboard.up('Control')
  assert.ok(await until(async () => (await zoomOf()) < z0, 3000), `the board zoomed out (${z0} → ${await zoomOf()})`)
  // (a moment for the agent to have the new card)
  assert.ok(await until(async () => JSON.stringify((await agent('snapshot', {})).output || '').includes('Trip splitter'), 8000), 'Claude sees the page')
  // Claude fills in boxes on the page as it is (no second copy): there at once, worked out by the page's own script
  const filled = await agent('act', { steps: [{ ref: 'Trip splitter', action: 'fill', args: [{ '#people': '6' }] }] })
  assert.notEqual(filled.output?.ok, false, JSON.stringify(filled).slice(0, 300))
  assert.ok(await until(async () => (await frame.locator('#people').inputValue()) === '6', 3000), 'the box Claude filled')
  assert.equal(await frame.locator('#each').innerText(), '50.00', 'and the page worked it out again')
  // a screenshot pasted inside the page goes on the board as a picture card (a page can't keep a picture)
  const pictures = () => page.locator('.react-flow__node-item').count()
  const before = await pictures()
  await frame.locator('#people').evaluate(el => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))
    const dt = new DataTransfer()
    dt.items.add(new File([png], 'dot.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  assert.ok(await until(async () => (await pictures()) === before + 1, 8000), 'the pasted picture is a card on the board')
  assert.equal(await frame.locator('#people').inputValue(), '6', 'and the box it was pasted in is as it was')
  // (back as typed, for what's checked after the reload)
  await agent('act', { steps: [{ ref: 'Trip splitter', action: 'fill', args: [{ people: 4 }] }] })
  assert.ok(await until(async () => (await frame.locator('#people').inputValue()) === '4', 3000), 'a key without # and a number are fine too')
  // kept by the board (a moment for the page to say so)
  const entry = async () => (await api('/api/shown')).find(e => e.title === 'Trip splitter')
  assert.ok(
    await until(async () => {
      const st = (await entry())?.pageState
      return st?.fields?.['#people'] === '4' && st?.fields?.['#cost'] === '300' && st?.fields?.['#paid'] === true && st?.data?.items?.length === 2 && st?.fields?.['#it-1'] === true
    }, 5000),
    `saved with the card: ${JSON.stringify((await entry())?.pageState)}`,
  )

  // (when it fails on a slow machine: where the board file has the card, and what the page shows)
  const savedCard = async () => {
    const id = (await entry())?.id
    const b = await api('/api/board')
    return JSON.stringify({ rev: b.rev, count: b.cards?.length, card: b.cards?.find(c => id && c.ref?.includes(id)) ?? null, space: b.space })
  }
  const shownCards = () => page.evaluate(() => JSON.stringify({ nodes: document.querySelectorAll('.react-flow__node').length, items: document.querySelectorAll('.react-flow__node-item').length, space: document.querySelector('.space-switch, [class*=space]')?.textContent?.slice(0, 40), toasts: [...document.querySelectorAll('[class*=toast]')].map(t => t.textContent.slice(0, 80)) }))
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  // (what saving was doing as the page went: a save out and unanswered, a change waiting, the last one that came back)
  saves.push(`before reload: ${await page.evaluate(() => JSON.stringify(window.__cockpitSave?.() ?? null)).catch(e => e.message)}`)
  saves.push('reload')
  await page.reload()
  const cardAgain = page.locator('.react-flow__node-item', { hasText: 'Trip splitter' })
  const again = cardAgain.frameLocator('iframe')
  // (a page loads once it's near the view, and the view after the reload is the one from before Focus, which earlier
  // tests leave anywhere: CI had it far from the card, so nothing loaded. Brought into view first)
  let focused
  assert.ok(
    await until(async () => (focused = await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Trip splitter']] }] })).output?.ok === true, 20000),
    `the page brought into view after the reload: ${JSON.stringify(focused).slice(0, 400)}`,
  )
  assert.ok(
    await until(async () => (await again.locator('#cost').inputValue().catch(() => '')) === '300', 15000),
    `the cost is back (cards: ${await cardAgain.count()}, kept: ${JSON.stringify((await entry())?.pageState?.fields)}, card says: ${(await cardAgain.first().innerText().catch(() => '?')).slice(0, 120)}; saved: ${await savedCard()}; on the page: ${await shownCards()}; saves: ${saves.slice(-25).join(' | ')})`,
  )
  page.off('response', onSave).off('request', onSend).off('requestfailed', onFail).off('console', onConsole)
  assert.equal(await again.locator('#people').inputValue(), '4')
  assert.equal(await again.locator('#paid').isChecked(), true)
  assert.equal(await again.locator('#each').innerText(), '75.00', 'and the page worked it out again')
  assert.equal(await again.locator('#list li').count(), 2, 'what the page kept itself')
  assert.ok(await until(async () => await again.locator('#it-1').isChecked()), 'a field drawn later gets its tick back too')
  assert.equal(await again.locator('#it-0').isChecked(), false)

  const read = await agent('act', { steps: [{ ref: 'Trip splitter', action: 'read' }] })
  const typed = read.output?.steps?.[0]?.result?.typed
  assert.equal(typed?.fields?.['#people'], '4', `Claude reads what's typed: ${JSON.stringify(read).slice(0, 300)}`)
  assert.deepEqual(typed?.data?.items, ['Item 1', 'Item 2'])
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
})

test('a board save that never gets an answer is given up and tried again: what changed still reaches the server', async () => {
  await clearSelection()
  // the next save hangs (sent, never answered), as a stuck connection would
  let stuck = null
  await page.route('**/api/board', route => {
    if (route.request().method() === 'PUT' && !stuck) return void (stuck = route)
    return route.continue()
  })
  // (the 15 s it waits for an answer is cut to a second here)
  await page.evaluate(() => {
    const real = (window.__realSetTimeout = window.setTimeout)
    window.setTimeout = (f, ms, ...a) => real(f, ms === 15_000 ? 1000 : ms, ...a)
  })
  const notes = async () => (await api('/api/board')).cards.filter(c => c.type === 'note').length
  const before = await notes()
  try {
    await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['After a stuck save'] }] })
    const saved = async () => (await notes()) === before + 1
    assert.ok(await until(async () => !!stuck, 5000), 'the save went out and hangs')
    assert.ok(await until(saved, 12000), `saved all the same: ${await page.evaluate(() => JSON.stringify(window.__cockpitSave?.()))}`)
  } finally {
    await page.evaluate(() => (window.setTimeout = window.__realSetTimeout))
    await page.unroute('**/api/board')
    await stuck?.abort().catch(() => {})
  }
})

test("a page's Send: each answer read back with its question (on a page its script drew too), and it goes to the chat that made it", async () => {
  await clearSelection()
  // the questions drawn by the page's own script, as an agent sometimes writes it: in its file there's only the heading
  const html = `<h2>Your picks</h2><div id="list"></div>
    <script>
      const items = ['Shortcuts on by default', 'Errors say JSON']
      document.getElementById('list').innerHTML = items.map((t, i) => '<div class="i"><b>' + (i + 1) + '. ' + t + '</b>' +
        '<label><input type="radio" name="p' + i + '" id="fix' + i + '" value="fix"> Fix</label>' +
        '<label><input type="radio" name="p' + i + '" id="skip' + i + '" value="skip"> Skip</label>' +
        '<textarea id="note' + i + '" placeholder="Your thoughts"></textarea></div>').join('')
    </script>`
  const r = await agent('act', { steps: [{ ref: 'Board', action: 'addPage', args: ['Your picks', html] }] })
  assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'Your picks' })
  assert.ok(await until(async () => (await card.count()) === 1, 10000), 'the page is on the board')
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Your picks']] }] })
  await page.waitForTimeout(600)
  const frame = card.frameLocator('iframe')
  await frame.locator('#fix0').click()
  await frame.locator('#skip1').click()
  await frame.locator('#note1').fill('not now')
  const send = frame.locator('[data-cockpit-send] button')
  assert.equal(await send.innerText(), 'Send to Claude', 'the button names the agent that made the page')
  await send.click()
  // no chat of that name is listening: the page says so, and how to tell it
  assert.ok(await until(async () => /isn't listening/.test(await frame.locator('[data-cockpit-send] [data-say]').innerText()), 5000), `the page says how it went: ${await frame.locator('[data-cockpit-send] [data-say]').innerText()}`)
  const entry = (await api('/api/shown')).find(e => e.title === 'Your picks')
  assert.deepEqual(entry?.madeFor, { label: 'Claude · e2e' }, 'the page knows the chat that made it')
  assert.ok(entry?.sent?.at && !entry.sent.told, 'sent, not told yet')

  // the chat's next board call brings it, each answer with the question it sits under
  const read = await agent('act', { steps: [{ ref: 'Your picks', action: 'read' }] })
  const sent = read.output?.pagesSentToYou?.[0]
  assert.equal(sent?.page, 'Your picks', `came with the next call: ${JSON.stringify(read.output).slice(0, 400)}`)
  const answers = Object.fromEntries((sent.answers || []).map(a => [a.question, a.answer]))
  assert.equal(answers['1. Shortcuts on by default'], 'Fix', JSON.stringify(sent.answers))
  assert.equal(answers['2. Errors say JSON'], 'Skip')
  assert.equal(answers['2. Errors say JSON (Your thoughts)'], 'not now', 'a box, under its question, with its own placeholder')
  // read() gives the page as it shows (its script's questions included) and the same answers
  const got = read.output?.steps?.[0]?.result
  assert.match(got?.text || '', /2\. Errors say JSON/, 'the text read is the page as shown')
  assert.ok(got?.answers?.some(a => a.question === '1. Shortcuts on by default' && a.answer === 'Fix'))
  const once = await agent('snapshot', {})
  assert.ok(!JSON.stringify(once.output).includes('pressed Send on a page'), 'only once')

  // listening: Send reaches it at once
  const listener = api('/api/agent/wait?label=' + encodeURIComponent('Claude · e2e'))
  await page.waitForTimeout(300)
  await frame.locator('#fix1').click()
  await send.click()
  const heard = await listener
  assert.match(heard?.ping?.text || '', /pressed Send on your page "Your picks"[\s\S]*Errors say JSON: Fix/)
  assert.ok(await until(async () => /^Sent to Claude · e2e/.test(await frame.locator('[data-cockpit-send] [data-say]').innerText()), 5000), 'the page says it was sent')
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
})

test('a table tucked away: Claude adds to it and fills a cell, each once, answered at once', async () => {
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Roadmap test', [['Feature', 'Status'], ['Arrows', 'Done']]] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  assert.ok(await until(async () => (await page.locator('.react-flow__node-table', { hasText: 'Roadmap test' }).count()) === 1, 8000), 'the table')
  // in a section, and the section tucked away (as the user had it)
  const sec = await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Roadmap', ['Roadmap test']] }] })
  assert.notEqual(sec.output?.ok, false, JSON.stringify(sec).slice(0, 300))
  const tuck = await agent('act', { steps: [{ ref: 'Board', action: 'tuckSection', args: ['Roadmap', true] }] })
  assert.notEqual(tuck.output?.ok, false, JSON.stringify(tuck).slice(0, 300))
  // the window minimised: the page hidden, and its timers slowed right down, as the browser does to a hidden page
  await page.evaluate(() => {
    const st = window.setTimeout
    window.__fastSetTimeout = st
    window.setTimeout = (f, ms, ...a) => st(f, Math.max(Number(ms) || 0, 20000), ...a)
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
  })
  const t0 = Date.now()
  const r = await agent('act', { steps: [{ ref: 'Roadmap test', action: 'addRows', args: [[['Shelf', 'Done']]] }, { ref: 'Roadmap test', action: 'setCell', args: ['Arrows', 'Status', 'Done · 0.2.9'] }] })
  const took = Date.now() - t0
  assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 300))
  assert.ok(took < 8000, `answered at once, though hidden (took ${took} ms)`)
  // and the page's own timers back once it's answered
  assert.ok(await page.evaluate(() => String(window.setTimeout).includes('20000')), "the page's timers are its own again")
  await page.evaluate(() => {
    window.setTimeout = window.__fastSetTimeout
    delete document.hidden
  })
  const read = await agent('act', { steps: [{ ref: 'Roadmap test', action: 'read' }] })
  assert.deepEqual(read.output?.steps?.[0]?.result?.rows, [['Feature', 'Status'], ['Arrows', 'Done · 0.2.9'], ['Shelf', 'Done']], 'each change made once')
  // rows given as objects by heading land in their columns (19 Dec: they were one "[object Object]" cell); a heading
  // the table hasn't is turned back
  const byName = await agent('act', { steps: [{ ref: 'Roadmap test', action: 'addRows', args: [[{ status: 'Planned', Feature: 'Tours' }]] }] })
  assert.notEqual(byName.output?.ok, false, JSON.stringify(byName).slice(0, 300))
  const odd = await agent('act', { steps: [{ ref: 'Roadmap test', action: 'addRows', args: [[{ Feature: 'X', Owner: 'Ama' }]] }] })
  assert.match(String(odd.output?.error?.message), /No column "Owner"/, JSON.stringify(odd).slice(0, 300))
  const again = await agent('act', { steps: [{ ref: 'Roadmap test', action: 'read' }] })
  assert.deepEqual(again.output?.steps?.[0]?.result?.rows?.at(-1), ['Tours', 'Planned'], 'in their columns')
})

test("the board holds a Web Lock, so the browser doesn't freeze it in the background", async () => {
  // a frozen page answers nothing
  const locks = await page.evaluate(async () => (await navigator.locks.query()).held.map(l => l.name))
  assert.ok(locks.includes('cockpit-board-tools'), `held: ${locks}`)
})

// (Playwright's WebKit lets the page's answer past page.route, so a slow answer can't be made up there)
test('a call Claude stopped waiting for, done later all the same: its next call says so, once', { skip: inWebKit && "Playwright's WebKit doesn't hold the answer" }, async () => {
  // the window's answer is slow, and the agent's side gives up first (as an MCP server with a shorter wait did)
  let held = 0
  await page.route('**/api/agent/result', async route => {
    if (held++ === 0) await new Promise(r => setTimeout(r, 2500))
    return route.continue()
  })
  const gaveUp = new AbortController()
  setTimeout(() => gaveUp.abort(), 800)
  const first = await fetch(`${base}/api/agent/call`, {
    method: 'POST', headers: H, signal: gaveUp.signal,
    body: JSON.stringify({ tool: 'act', input: { steps: [{ ref: 'Roadmap test', action: 'setCell', args: ['Shelf', 'Status', 'Late'] }] }, agent: 'claude-code', label: 'Claude · e2e' }),
  }).then(() => 'answered', () => 'gave up')
  assert.equal(first, 'gave up')
  await page.waitForTimeout(3000) // the window's answer arrives after all
  await page.unroute('**/api/agent/result')
  const next = await agent('act', { steps: [{ ref: 'Roadmap test', action: 'read' }] })
  assert.match(String(next.output?.earlierCalls), /setCell on Roadmap test\) did go through/, JSON.stringify(next).slice(0, 300))
  assert.equal(next.output?.steps?.[0]?.result?.rows?.[2]?.[1], 'Late', 'the change was made')
  const again = await agent('act', { steps: [{ ref: 'Roadmap test', action: 'read' }] })
  assert.equal(again.output?.earlierCalls, undefined, 'said once')
})

test('Claude sees cards on top of each other, a section lays them out, a whole section goes on the shelf in one step, and a dialog hides nothing', async () => {
  await clearSelection()
  const made = await agent('act', { steps: ['Lay A', 'Lay B', 'Lay C'].map(t => ({ ref: 'Board', action: 'addSticky', args: [t] })) })
  assert.equal(made.output.ok, true, JSON.stringify(made).slice(0, 300))
  // (just after a reload the window isn't answering yet: nothing)
  const snap = async () => {
    const o = (await agent('snapshot')).output
    return Array.isArray(o) ? o : []
  }
  const boardOf = async () => (await snap()).find(c => c.component === 'board')?.value
  const card = async t => (await snap()).find(c => c.label === t)?.value
  assert.ok(await until(async () => !!(await card('Lay C'))), 'made')
  await page.waitForTimeout(1500)

  // two of them put on top of each other (as Claude's first layout left the user's board), the board reloaded
  const spots = [[5000, 5000], [5040, 5030], [5000, 5700]]
  await rewriteBoard(b => {
    const notesNow = b.cards.filter(c => c.type === 'note').slice(-3)
    notesNow.forEach((c, i) => Object.assign(c, { x: spots[i][0], y: spots[i][1] }))
    return b
  })
  assert.ok(await until(async () => (await card('Lay B'))?.overlaps?.includes('Lay A'), 15000), 'a card says what it lies on top of')
  assert.ok((await boardOf()).overlapping?.some(p => p.includes('"Lay A"') && p.includes('"Lay B"')), 'the board lists the pair')
  assert.equal((await card('Lay C'))?.overlaps, undefined, 'one apart from them overlaps nothing')

  // a section round them lays them out in rows: nothing on top of anything, nothing sticking out
  const sec = await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Lay out', ['Lay A', 'Lay B', 'Lay C']] }] })
  assert.equal(sec.output.ok, true, JSON.stringify(sec).slice(0, 300))
  assert.equal(sec.output.layout, undefined, `nothing overlaps once it's made: ${JSON.stringify(sec.output.layout)}`)
  const v = await boardOf()
  assert.ok(!v.overlapping?.some(p => p.includes('Lay ')) && !v.stickingOut?.some(p => p.includes('Lay ')), 'laid out inside it')

  // the dialog the user opens (Settings) doesn't hide the board from Claude
  await page.getByRole('button', { name: /^Settings/ }).click()
  assert.ok(await until(async () => (await page.getByRole('dialog').count()) > 0), 'a dialog open')
  const behind = await snap()
  assert.ok(behind.some(c => c.component === 'board') && behind.some(c => c.label === 'Lay A'), 'Claude still sees the board behind it')
  await page.keyboard.press('Escape')

  // the whole section on the shelf, in one step: Claude sees it there, and its cards say so
  const shelf = await agent('act', { steps: [{ ref: 'Board', action: 'putSectionOnShelf', args: ['Lay out', 3] }] })
  assert.equal(shelf.output.ok, true, JSON.stringify(shelf).slice(0, 300))
  assert.ok(await until(async () => /^Lay out \(until /.test((await boardOf())?.shelvedSections?.[0] || '')), 'the board lists it on the shelf, with its day')
  assert.match((await card('Lay A'))?.onShelf || '', /^until /, 'its cards say they are on the shelf')
  const saved = async () => (await api('/api/board')).cards.find(c => c.type === 'section' && c.title === 'Lay out')
  assert.ok(await until(async () => { const s = await saved(); return s?.tucked && s?.shelf?.until > Date.now() }), 'kept on the shelf, with its day (once saved)')

  // tidy(section) after it's back: the same rows
  assert.equal((await agent('act', { steps: [{ ref: 'Board', action: 'tuckSection', args: ['Lay out', false] }] })).output.ok, true)
  const t = await agent('act', { steps: [{ ref: 'Board', action: 'tidy', args: ['Lay out'] }] })
  assert.equal(t.output.ok, true, JSON.stringify(t).slice(0, 300))
  assert.equal(t.output.layout, undefined)

  // the user's own: "Tidy what's in it" on the section's menu
  const lay = page.locator('.react-flow__node-section', { hasText: 'Lay out' }).locator('.section-title')
  await lay.click({ button: 'right' })
  await page.getByRole('menuitem', { name: "Tidy what's in it" }).click()
  assert.ok(await until(async () => /Tidied/.test(await page.locator('.toast').innerText())), 'tidied, with Undo')
  assert.ok(!(await boardOf()).overlapping?.some(p => p.includes('Lay ')), 'nothing on top of anything')
  await clearSelection()
})

test('a question comes out of a tucked section; moving into a tucked section brings it back; a ref names the other card; made by Claude; Stop listening', async () => {
  await clearSelection()
  const snap = async () => {
    const o = (await agent('snapshot')).output
    return Array.isArray(o) ? o : []
  }
  const card = async t => (await snap()).find(c => c.label === t)
  const ok = async steps => {
    const r = await agent('act', { steps })
    assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 400))
    return r.output
  }
  await ok([{ ref: 'Board', action: 'addSticky', args: ['Hold me'] }, { ref: 'Board', action: 'addSticky', args: ['Join later'] }])
  assert.ok(await until(async () => !!(await card('Join later'))), 'made')
  assert.equal((await card('Hold me')).value.madeBy, 'Claude', 'a card Claude made says so')

  // a section tucked away, as the user had it
  await ok([{ ref: 'Board', action: 'addSection', args: ['Hide here', ['Hold me']] }])
  await ok([{ ref: 'Board', action: 'tuckSection', args: ['Hide here', true] }])
  await ok([{ ref: 'Questions list', action: 'ask', args: ['Seen now?', 'Yes'] }])
  // the Questions panel slides in at the side with it; the card stays where the user put it
  const panel = page.getByRole('complementary', { name: 'Questions' })
  assert.ok(await until(() => panel.getByRole('textbox', { name: 'Answer: Seen now?' }).isVisible()), 'the question shows in the Questions panel')
  // one thing per Esc (layers.ts): with the cursor in a note on the board, the first leaves the note, the next slides
  // the panel away
  if (await page.evaluate(() => !!document.activeElement?.closest('.react-flow .cm-editor'))) {
    await page.keyboard.press('Escape')
    assert.ok(await until(() => page.evaluate(() => !document.activeElement?.closest('.cm-editor'))), 'the first Esc leaves the note')
    assert.equal(await panel.count(), 1, 'and leaves the panel out')
  }
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await panel.count()) === 0), 'Esc slides the panel away')
  assert.equal(await page.locator('.qpanel-tab .qpanel-count').innerText(), '1', 'the tab says one is waiting')

  // into the tucked section: it comes back first, and the card goes in
  await ok([{ ref: 'Join later', action: 'moveToSection', args: ['Hide here'] }])
  const sec = async () => (await api('/api/board')).cards.find(c => c.type === 'section' && c.title === 'Hide here')
  assert.ok(await until(async () => !(await sec())?.tucked), 'the section is back')
  assert.equal((await card('Join later')).value.section, 'Hide here', 'and the card is in it')

  // another card named by its ref, where a title is wanted
  const ref = (await card('Hold me')).ref
  await ok([{ ref: 'Join later', action: 'placeNextTo', args: [ref, 'below'] }])

  // Stop listening, from the board: the listening chat is let go
  const waiting = api('/api/agent/wait?label=' + encodeURIComponent('Claude · e2e'))
  const stop = page.getByRole('button', { name: 'Stop listening' })
  assert.ok(await until(async () => (await stop.count()) === 1), 'Stop listening shows while a chat listens')
  await stop.click()
  assert.deepEqual(await waiting, { stopped: true }, 'the listener is told the user stopped it')
  assert.ok(await until(async () => (await stop.count()) === 0), 'and the button goes')
  await clearSelection()
})

test('a picture bigger than its card: a click shows it at actual size, the spot clicked under the pointer, and it scrolls; the next click fits it; a small one has no magnifier (28 Dec)', async () => {
  await clearSelection()
  const picture = async (name, w, h) => {
    const data = await page.evaluate(([w, h]) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const x = c.getContext('2d')
      x.fillStyle = '#888'
      x.fillRect(0, 0, w, h)
      x.fillStyle = '#c33'
      x.fillRect(w * 0.7, h * 0.7, w * 0.1, h * 0.1)
      return c.toDataURL('image/png').split(',')[1]
    }, [w, h])
    const made = await api('/api/shown/image', { method: 'POST', body: JSON.stringify({ data, type: 'image/png', name }) })
    const out = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [made.path] }, { ref: name, action: 'focus' }] })
    assert.notEqual(out.output?.ok, false, JSON.stringify(out).slice(0, 300))
    const view = page.locator('.react-flow__node-item', { hasText: name }).locator('.image-view')
    await view.locator('img').waitFor()
    assert.ok(await until(() => view.locator('img').evaluate(i => i.complete && i.naturalWidth > 0)), 'loaded')
    await page.waitForTimeout(900) // (the card fits itself to the picture, and the board glides to it)
    return view
  }
  const at = view =>
    view.evaluate(b => {
      const i = b.querySelector('img')
      const r = i.getBoundingClientRect()
      return { shown: i.offsetWidth, natural: i.naturalWidth, box: b.clientWidth, cursor: getComputedStyle(b).cursor, left: r.left, top: r.top, width: r.width, height: r.height, scrollLeft: b.scrollLeft, scrollTop: b.scrollTop, maxLeft: b.scrollWidth - b.clientWidth }
    })
  const big = await picture('Big shot', 2400, 1500)
  assert.ok(await until(async () => (await at(big)).cursor === 'zoom-in'), 'a plus on the magnifier')
  const was = await at(big)
  assert.ok(was.shown <= was.box && was.shown < was.natural, `fitted: ${JSON.stringify(was)}`)
  // a click on a spot (not the middle): actual size, and that spot is still under the pointer
  const p = { x: was.left + was.width * 0.7, y: was.top + was.height * 0.6 }
  await page.mouse.click(p.x, p.y)
  assert.ok(await until(async () => (await at(big)).shown === 2400), 'actual size')
  const now = await at(big)
  assert.equal(now.cursor, 'zoom-out', 'a minus on the magnifier')
  assert.ok(Math.abs((p.x - now.left) / now.width - 0.7) < 0.01 && Math.abs((p.y - now.top) / now.height - 0.6) < 0.01, `the spot stays: ${JSON.stringify(now)}`)
  await featureShot('picture-actual-size')
  // the wheel scrolls the picture, not the board, to its very corner
  const view = await viewAt()
  await page.mouse.wheel(-4000, -4000)
  assert.ok(await until(async () => { const a = await at(big); return a.scrollLeft === 0 && a.scrollTop === 0 }), 'scrolled to the top left')
  assert.deepEqual(await viewAt(), view, 'the board stayed')
  await page.mouse.click(p.x, p.y)
  assert.ok(await until(async () => (await at(big)).shown === was.shown), 'the next click fits it again')
  assert.equal((await at(big)).cursor, 'zoom-in')
  // the same in full screen
  await page.locator('.react-flow__node-item', { hasText: 'Big shot' }).getByRole('button', { name: 'Open full screen' }).click()
  const full = page.locator('.reader .image-view')
  assert.ok(await until(async () => (await at(full).catch(() => null))?.cursor === 'zoom-in'), 'a plus in full screen')
  await full.click()
  assert.ok(await until(async () => (await at(full)).shown === 2400), 'actual size in full screen')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.reader').count()) === 0), 'closed')
  // one already at its own size: no magnifier, and a click changes nothing
  const small = await picture('Small shot', 200, 120)
  const s = await at(small)
  assert.equal(s.cursor, 'auto', 'no magnifier')
  await small.locator('img').click()
  assert.deepEqual([(await at(small)).shown, (await at(small)).cursor], [s.shown, 'auto'], 'as it was')
  await agent('act', { steps: [{ ref: 'Big shot', action: 'remove' }, { ref: 'Small shot', action: 'remove' }] })
  await clearSelection()
})

test('typing in a full-screen note leaves the card behind it undrawn (each key took ~200 ms in a long one), and the card has the words once full screen closes (29 Dec)', async () => {
  await spaceForTest('Held card e2e')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Held note\n\n**first** words'] }] })
  const card = note('Held note')
  await card.waitFor()
  await page.keyboard.press('0')
  await page.waitForTimeout(600)
  await card.hover()
  await card.getByRole('button', { name: 'Open full screen' }).click()
  const content = page.locator('.reader-page .cm-content')
  await content.waitFor()
  await content.press('Control+End')
  await page.keyboard.type(' typedfullscreen')
  assert.ok(await until(async () => (await content.innerText()).includes('typedfullscreen')), 'typed in full screen')
  assert.doesNotMatch(await card.innerText(), /typedfullscreen/, 'the card behind is not drawn again for each key')
  await page.locator('.reader').getByRole('button', { name: /close/i }).first().click()
  assert.ok(await until(async () => (await card.innerText()).includes('typedfullscreen')), 'the card has the words once full screen closes')
  await dropTestSpace('Held card e2e', [])
})

test('full screen, card to card: the next document opens at its top, not as far down as the last one was; one put away meanwhile is gone past', async () => {
  await spaceForTest('Step docs e2e')
  const doc = n => {
    const file = path.join(T, `Step doc ${n}.md`)
    fs.writeFileSync(file, `# Step doc ${n}\n\n${Array.from({ length: 160 }, (_, i) => `Paragraph ${i + 1} of document ${n}.`).join('\n\n')}\n`)
    return file
  }
  const made = await agent('act', { steps: [1, 2, 3].map(n => ({ ref: 'Board', action: 'show', args: [doc(n)] })) })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = n => page.locator('.react-flow__node-item', { hasText: `Step doc ${n}` }).first()
  await card(3).waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'tidy' }] })
  await page.waitForTimeout(900)
  await page.keyboard.press('0')
  await page.waitForTimeout(600)
  const reader = page.locator('.reader')
  const at = () => page.locator('.reader-steps-at').innerText().catch(() => '')
  const doc1 = async () => (await reader.locator('.reader-bar').innerText().catch(() => '')).match(/Step doc \d/)?.[0]
  const top = () => reader.evaluate(el => el.scrollTop)
  const kept = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('cockpit.readAt') || '{}')).length)
  await clearSelection()
  await page.evaluate(() => localStorage.removeItem('cockpit.readAt'))
  // the first in reading order, from wherever it opens
  await selectOnly(card(1))
  await page.keyboard.press('Space')
  assert.ok(await until(async () => / of 3$/.test(await at())), 'three to go through')
  while (!/^1 of/.test(await at())) {
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(150)
  }
  const first = await doc1()
  assert.ok(await until(() => reader.evaluate(el => el.scrollHeight > el.clientHeight * 3)), 'a long document')
  await reader.evaluate(el => (el.scrollTop = el.scrollHeight / 2))
  assert.ok(await until(async () => (await kept()) === 1), 'where you are in it is kept')
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => /^2 of 3$/.test(await at())), 'the next')
  await reader.getByText(/^Paragraph 1 of document/).waitFor()
  await page.waitForTimeout(900)
  assert.equal(await top(), 0, 'the next one is at its top')
  assert.equal(await kept(), 1, 'and not taken for read half way')
  await page.keyboard.press('ArrowLeft')
  assert.ok(await until(async () => (await doc1()) === first && (await top()) > 500), `back to the first: where you were (${await top()})`)
  // the second put away meanwhile: → goes to the one after it
  const second = await (async () => {
    await page.keyboard.press('ArrowRight')
    await until(async () => /^2 of 3$/.test(await at()))
    const t = await doc1()
    await page.keyboard.press('ArrowLeft')
    await until(async () => /^1 of 3$/.test(await at()))
    return t
  })()
  const away = await agent('act', { steps: [{ ref: second, action: 'tuck' }] })
  assert.notEqual(away.output?.ok, false, JSON.stringify(away).slice(0, 300))
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => /^2 of 2$/.test(await at())), await at())
  assert.notEqual(await doc1(), second)
  await page.keyboard.press('Escape')
  await reader.waitFor({ state: 'detached' })
  await dropTestSpace('Step docs e2e', [])
})

test('full screen, card to card: ← → and the ‹ › bar go through a group, the cards selected, or the board; a note keeps its arrows while written in; Esc ends on the card you got to (29 Dec)', async () => {
  await page.keyboard.press('Escape')
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Step test'] }] })
  await page.waitForTimeout(400)
  const picture = async (name, w = 300, h = 200) => {
    const data = await page.evaluate(([w, h]) => Object.assign(document.createElement('canvas'), { width: w, height: h }).toDataURL('image/png').split(',')[1], [w, h])
    const made = await api('/api/shown/image', { method: 'POST', body: JSON.stringify({ data, type: 'image/png', name }) })
    const out = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [made.path] }] })
    assert.notEqual(out.output?.ok, false, JSON.stringify(out).slice(0, 300))
    await page.locator('.react-flow__node-item', { hasText: name }).waitFor()
  }
  await picture('Step one')
  await picture('Step two', 3000, 900)
  await picture('Step three')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Step note\n\nsome words'] }] })
  await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Step table', [['a', 'b'], ['1', '2']]] }] })
  await page.locator('.react-flow__node-table', { hasText: 'Step table' }).waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'tidy' }] })
  await page.waitForTimeout(900)
  await page.keyboard.press('0')
  await page.waitForTimeout(600)
  const name = t => t.match(/Step (one|two|three|note|table)/)?.[0]
  const card = t => page.locator('.react-flow__node-item, .react-flow__node-note', { hasText: t }).first()
  const picked = async () => (await page.locator('.react-flow__node.selected').allInnerTexts()).map(name)
  const pick = async (...names) => {
    await clearSelection()
    for (const n of names) await card(n).locator('.card-head').click({ position: { x: 12, y: 12 }, modifiers: n === names[0] ? [] : ['Shift'] })
    assert.ok(await until(async () => (await picked()).length === names.length), `picked ${names} (${await picked()})`)
  }
  const reader = page.locator('.reader')
  const title = async () => name(await reader.locator('.reader-bar').innerText())
  const at = () => page.locator('.reader-steps-at').innerText()
  const is = async (t, n, why) => assert.ok(await until(async () => (await title().catch(() => '')) === t && (await at().catch(() => '')) === n), `${why}: ${await title()} ${await at().catch(() => 'no bar')}, not ${t} ${n}`)
  const closed = () => reader.waitFor({ state: 'detached' })

  // the order Tab goes in on the board, the table left out (it has no full screen)
  await pick('Step one')
  const order = ['Step one']
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab')
    await page.waitForTimeout(120)
    order.push((await picked())[0])
  }
  while (order[0] !== 'Step one' || order.length > 5) order.pop()
  const cards = await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map(n => ({ t: n.innerText, y: new DOMMatrix(getComputedStyle(n).transform).f, x: new DOMMatrix(getComputedStyle(n).transform).e })))
  assert.equal(new Set(order).size, 5, `five cards, once each: ${order} ${JSON.stringify(cards).slice(0, 300)}`)
  // (from the first on the board: Tab goes round)
  const first = [...cards].filter(c => name(c.t)).sort((a, b) => (Math.abs(a.y - b.y) < 160 ? a.x - b.x : a.y - b.y))[0]
  const from = order.indexOf(name(first.t))
  const all = [...order.slice(from), ...order.slice(0, from)].filter(n => n !== 'Step table')

  // from the first to the last and no further
  await pick(all[0])
  await page.keyboard.press('Space')
  if (all[0] === 'Step note') await page.locator('.reader-steps').getByRole('button', { name: 'Next card' }).click()
  else {
    await is(all[0], '1 of 4', 'opened')
    assert.ok(await page.getByRole('button', { name: 'Previous card' }).isDisabled(), 'nothing before the first')
    await page.keyboard.press('ArrowRight')
  }
  for (const [i, n] of all.entries()) {
    if (!i) continue
    // (through the note too: gone past, it leaves the arrows to full screen until it's clicked)
    await is(n, `${i + 1} of 4`, 'the next')
    await page.keyboard.press('ArrowRight')
  }
  await page.waitForTimeout(200)
  await is(all[3], '4 of 4', '→ on the last stays there')
  await featureShot('full-screen-card-to-card')
  await page.getByRole('button', { name: 'Previous card' }).click()
  await is(all[2], '3 of 4', 'the bar goes back')
  // gone past, not read: not in Recent
  const recent = () => page.evaluate(() => JSON.parse(localStorage.getItem('cockpit.recent') || '[]').length)
  const had = await recent()
  await page.keyboard.press('ArrowLeft')
  await is(all[1], '2 of 4', '←')
  assert.equal(await recent(), had, 'passing a card adds nothing to Recent')
  await page.keyboard.press('Escape')
  await closed()
  assert.ok(await until(async () => (await picked()).join() === all[1]), `Esc: the card you got to is selected (${await picked()})`)

  // a note opened to write in keeps its arrows; the bar goes on from it
  await pick('Step note')
  await page.keyboard.press('Space')
  await reader.locator('.cm-content').waitFor()
  assert.ok(await until(() => reader.locator('.cm-content').evaluate(el => el === document.activeElement)), 'the note has the cursor')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(200)
  assert.equal(await title(), 'Step note', 'the arrows are the cursor’s')
  await page.keyboard.press('Escape')
  await closed()

  // three selected: only those
  const three = all.filter(n => n !== 'Step two')
  await pick(...three)
  await page.keyboard.press('Space')
  await page.locator('.reader-steps').waitFor()
  assert.equal(await at(), '1 of 3', 'the three selected')
  await page.keyboard.press('Escape')
  await closed()

  // a group: only what's in it. A picture at actual size keeps the arrows, to scroll
  await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Step group', ['Step one', 'Step two']] }] })
  await page.waitForTimeout(900)
  await page.keyboard.press('0')
  await page.waitForTimeout(600)
  await pick('Step two')
  await page.keyboard.press('Space')
  await page.locator('.reader-steps').waitFor()
  assert.match(await at(), /^[12] of 2$/, 'the two in the group')
  const big = reader.locator('.image-view')
  await big.click()
  assert.ok(await until(() => big.evaluate(b => b.scrollWidth > b.clientWidth)), 'at actual size')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(200)
  assert.equal(await title(), 'Step two', 'the arrows scroll it')
  await page.keyboard.press('Escape')
  await closed()
  await clearSelection()
})

test('a video card: a double-click opens it full screen, an upright one fits the window with its controls, it carries on where the card was, and ← → are its once clicked (29 Dec)', async () => {
  await page.keyboard.press('Escape')
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Video test'] }] })
  await page.waitForTimeout(400)
  const file = path.join(T, 'Upright clip.mp4')
  fs.copyFileSync(path.join(root, 'test', 'fixtures', 'upright.mp4'), file)
  const out = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [file] }] })
  assert.notEqual(out.output?.ok, false, JSON.stringify(out).slice(0, 300))
  const video = page.locator('.react-flow__node-item', { hasText: 'Upright clip' }).locator('video')
  await video.waitFor()
  assert.ok(await until(() => video.evaluate(v => v.readyState >= 1)), 'loaded')
  await page.waitForTimeout(900)
  await video.evaluate(v => (v.currentTime = 2))
  await video.dblclick({ position: { x: 60, y: 60 } })
  const full = page.locator('.reader video')
  await full.waitFor()
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), false, "Cockpit's full screen, not the browser's")
  assert.ok(await until(() => full.evaluate(v => v.currentTime >= 1.9)), 'from where the card was')
  const box = await full.boundingBox()
  assert.ok(box.y >= 0 && box.y + box.height <= 900, `all of it in the window: ${JSON.stringify(box)}`)
  assert.ok(Math.abs(box.width / box.height - 270 / 480) < 0.02, `its own shape: ${JSON.stringify(box)}`)
  await page.waitForTimeout(700) // (Chrome plays a clicked video 0.3 s after the click)
  assert.ok(await video.evaluate(v => v.paused), 'the card has stopped, and stays stopped')
  await featureShot('video-full-screen')
  await full.evaluate(v => (v.pause(), (v.currentTime = 0), v.focus()))
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(() => full.evaluate(v => v.currentTime >= 4.9 && v.currentTime <= 5.2)), '→: 5 seconds on')
  await page.keyboard.press('Escape')
  await page.locator('.reader').waitFor({ state: 'detached' })
  assert.ok(await until(() => video.evaluate(v => v.currentTime >= 4.9)), 'the card is where you got to')
  // one that is playing: it plays on full screen, and only there
  await video.evaluate(v => ((v.muted = true), (v.currentTime = 1), v.play()))
  await video.dblclick({ position: { x: 60, y: 60 } })
  await full.waitFor()
  await page.waitForTimeout(700)
  assert.ok(await video.evaluate(v => v.paused), 'the card that was playing has stopped, and stays stopped')
  assert.ok(await full.evaluate(v => !v.paused), 'full screen plays on')
  await page.keyboard.press('Escape')
  await page.locator('.reader').waitFor({ state: 'detached' })
  assert.ok(await video.evaluate(v => v.paused), 'closed: nothing plays by itself')
  await clearSelection()
})

test('a recording opens where you stopped, on the board and full screen; dragged back to the start, or near the end, it starts from the top', async () => {
  await clearSelection()
  await spaceForTest('Media place')
  // two minutes of silence, small enough to write here
  const secs = 120
  const rate = 4000
  const wav = Buffer.alloc(44 + secs * rate, 128)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + secs * rate, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(secs * rate, 40)
  const file = path.join(T, 'Long talk.wav')
  fs.writeFileSync(file, wav)
  const out = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [file] }] })
  assert.notEqual(out.output?.ok, false, JSON.stringify(out).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'Long talk' })
  const audio = card.locator('audio')
  const loaded = async loc => (await loc.waitFor(), assert.ok(await until(() => loc.evaluate(a => a.readyState >= 1)), 'loaded'))
  const goTo = t => audio.evaluate((a, t) => new Promise(r => (a.addEventListener('seeked', () => r(), { once: true }), (a.currentTime = t))), t)
  const at = loc => loc.evaluate(a => a.currentTime)
  await loaded(audio)
  await goTo(70)
  await page.reload()
  await loaded(audio)
  assert.ok(await until(async () => Math.abs((await at(audio)) - 70) < 1), `where it was: ${await at(audio)}`)
  await selectOnly(card)
  await page.keyboard.press('Space')
  const full = page.locator('.reader audio')
  await loaded(full)
  assert.ok(await until(async () => Math.abs((await at(full)) - 70) < 1), 'full screen too')
  await page.keyboard.press('Escape')
  // near the end, or back at the start: nothing to go back to
  for (const t of [110, 0]) {
    await goTo(70)
    await goTo(t)
    await page.reload()
    await loaded(audio)
    await page.waitForTimeout(300)
    assert.equal(await at(audio), 0, `stopped at ${t}: from the top`)
  }
  await dropTestSpace('Media place', [{ ref: 'Long talk', action: 'remove' }])
})

test('a picture: Claude draws on it, the user draws on it and saves, and goes back to the original', async () => {
  await clearSelection()
  // a picture pasted into Cockpit (made here: a grey square with a dark band)
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 400
    c.height = 240
    const x = c.getContext('2d')
    x.fillStyle = '#888'
    x.fillRect(0, 0, 400, 240)
    x.fillStyle = '#222'
    x.fillRect(0, 100, 400, 40)
    return c.toDataURL('image/png').split(',')[1]
  })
  const made = await api('/api/shown/image', { method: 'POST', body: JSON.stringify({ data, type: 'image/png', name: 'Shot' }) })
  const shot = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [made.path] }] })
  assert.notEqual(shot.output?.ok, false, JSON.stringify(shot).slice(0, 300))
  const card = async () => {
    const o = (await agent('snapshot')).output
    return (Array.isArray(o) ? o : []).find(c => c.label === 'Shot')
  }
  assert.ok(await until(async () => (await card())?.value?.image === true, 8000), 'Claude sees a picture')
  const entry = async () => (await api(`/api/shown/${made.id}`)).entry

  // Claude draws a box and an arrow on it
  const m = await agent('act', { steps: [{ ref: 'Shot', action: 'markUp', args: [[{ shape: 'box', x: 0.1, y: 0.35, w: 0.8, h: 0.3 }, { shape: 'arrow', from: [0.9, 0.1], to: [0.6, 0.4], color: 'yellow' }, { shape: 'text', x: 0.05, y: 0.05, text: 'here' }]] }] })
  assert.notEqual(m.output?.ok, false, JSON.stringify(m).slice(0, 300))
  assert.ok(await until(async () => (await entry()).original?.path === made.path), 'the edit is shown, the original kept')
  const firstEdit = (await entry()).path
  assert.ok(await until(async () => (await card())?.value?.drawnOn === true), 'Claude sees it was drawn on')
  const bad = await agent('act', { steps: [{ ref: 'Shot', action: 'markUp', args: [[{ shape: 'box', x: 2, y: 0, w: 1, h: 1 }]] }] })
  assert.equal(bad.output?.ok, false, 'a place outside the picture is refused')

  // the user draws on it: Draw on it, a box, Save
  const node = page.locator('.react-flow__node-item', { hasText: 'Shot' })
  await node.getByRole('button', { name: 'Draw on it' }).click()
  const editor = page.getByRole('dialog', { name: 'Draw on Shot' })
  assert.ok(await until(() => editor.isVisible()), 'the editor opens')
  // hover text is a light box over the editor's dark backdrop, in the light theme too (29 Dec: dark on dark, hardly seen)
  const theme = await page.evaluate(() => { const was = document.documentElement.dataset.theme; document.documentElement.dataset.theme = 'light'; return was })
  const hint = page.locator('[data-slot=tooltip-content]')
  for (const [name, says] of [['Pen', 'Pen (P)'], ['red', 'Red']]) {
    await editor.getByLabel(name, { exact: true }).hover()
    assert.ok(await until(async () => (await hint.allInnerTexts()).some(t => t.startsWith(says))), `${name} has hover text`)
  }
  const paper = await hint.last().evaluate(el => getComputedStyle(el).backgroundColor)
  assert.ok(Number(paper.match(/oklch\(([\d.]+)/)?.[1]) > 0.8, `a light box: ${paper}`)
  await page.evaluate(was => { if (was) document.documentElement.dataset.theme = was; else delete document.documentElement.dataset.theme }, theme)
  const box = await editor.locator('canvas').boundingBox()
  // words: Text, a click where they go, typed, Enter
  await editor.getByRole('button', { name: 'Text' }).click()
  assert.equal(await editor.getByRole('button', { name: 'Save' }).isDisabled(), true, 'nothing to save yet')
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.75)
  const words = editor.getByRole('textbox', { name: 'Text to add' })
  assert.ok(await until(() => words.evaluate(el => el === document.activeElement).catch(() => false)), 'a text box, ready to type in')
  await page.keyboard.type('Look here')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-typing.png') })
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => (await words.count()) === 0), 'put on the picture')
  assert.equal(await editor.getByRole('button', { name: 'Save' }).isDisabled(), false, 'the words are a change to save')
  await editor.getByRole('button', { name: 'Box' }).click()
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6, { steps: 6 })
  await page.mouse.up()
  // (SHOT=<file.png>: a picture of the editor, for a look)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await editor.getByRole('button', { name: 'Save' }).click()
  assert.ok(await until(async () => { const e = await entry(); return e.path !== firstEdit && e.original?.path === made.path }), 'saved: a new edit, the same original')
  assert.ok(await until(async () => !(await editor.count())), 'the editor closes')

  // the picture itself onto the clipboard, from its strip: a PNG to paste to Claude
  await allowClipboard()
  await node.hover()
  await node.getByRole('button', { name: 'Copy the picture' }).click()
  assert.ok(await until(async () => (await page.locator('[data-sonner-toast], [role=status]').allInnerTexts()).join(' ').includes('Picture copied')), 'it says so')
  const pasted = await page.evaluate(async () => {
    const [item] = window.__copied || (await navigator.clipboard.read())
    return item.types.includes('image/png') ? (await item.getType('image/png')).size : 0
  })
  assert.ok(pasted > 100, `a PNG on the clipboard (${pasted} bytes)`)

  // back to the original, from the card's menu
  await node.click({ button: 'right', position: { x: 60, y: 12 } })
  if (process.env.SHOT) await page.waitForTimeout(400), await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-menu.png') })
  await page.getByRole('menuitem', { name: 'Back to the original' }).click()
  assert.ok(await until(async () => { const e = await entry(); return e.path === made.path && !e.original }), 'the original again')

  // saved as a file: from the menu's More (to Downloads, a second time "(2)"), and by Claude into a folder it names
  fs.mkdirSync(downloads, { recursive: true })
  await node.click({ button: 'right', position: { x: 60, y: 12 } })
  await page.getByRole('menuitem', { name: 'More' }).click()
  await featureShot('save-picture-menu')
  await page.getByRole('menuitem', { name: 'Save as a file' }).click()
  assert.ok(await until(() => fs.existsSync(path.join(downloads, 'Shot.png'))), 'the file is in Downloads')
  assert.ok(await until(async () => (await page.locator('[data-sonner-toast], [role=status]').allInnerTexts()).join(' ').includes('Saved to Downloads')), 'it says where')
  const into = path.join(T, 'saved-pictures')
  fs.mkdirSync(into, { recursive: true })
  const sv = await agent('act', { steps: [{ ref: 'Shot', action: 'savePicture', args: [into] }] })
  assert.notEqual(sv.output?.ok, false, JSON.stringify(sv).slice(0, 300))
  assert.match(JSON.stringify(sv.output), /saved-pictures/, 'Claude is told where')
  assert.ok(fs.existsSync(path.join(into, 'Shot.png')), 'saved where Claude said')
  const twice = await agent('act', { steps: [{ ref: 'Shot', action: 'savePicture', args: [into] }] })
  assert.match(JSON.stringify(twice.output), /Shot \(2\)\.png/, 'a second copy does not overwrite the first')
  const nowhere = await agent('act', { steps: [{ ref: 'Shot', action: 'savePicture', args: [path.join(T, 'no-such-folder')] }] })
  assert.equal(nowhere.output?.ok, false, 'a folder that is not there is refused')
  await clearSelection()
})

test('drawing on a picture closed without saving: Undo opens it again with what was drawn; the tool and colour used last are there next time', async () => {
  await clearSelection()
  await spaceForTest('Picture undo')
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 400
    c.height = 240
    c.getContext('2d').fillRect(0, 0, 400, 240)
    return c.toDataURL('image/png').split(',')[1]
  })
  const made = await api('/api/shown/image', { method: 'POST', body: JSON.stringify({ data, type: 'image/png', name: 'Undo shot' }) })
  await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [made.path] }] })
  const node = page.locator('.react-flow__node-item', { hasText: 'Undo shot' })
  const editor = page.getByRole('dialog', { name: 'Draw on Undo shot' })
  const open = async () => {
    await node.hover()
    await node.getByRole('button', { name: 'Draw on it' }).click()
    await editor.waitFor()
  }
  const save = editor.getByRole('button', { name: 'Save' })
  const on = name => editor.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')
  await open()
  await editor.getByRole('button', { name: 'Arrow' }).click()
  await editor.getByRole('radio', { name: 'blue' }).click()
  // nothing drawn: it just closes
  await page.keyboard.press('Escape')
  await editor.waitFor({ state: 'detached' })
  assert.equal(await page.getByText('Closed without saving').count(), 0, 'nothing to say')
  await page.reload()
  await open()
  assert.equal(await on('Arrow'), 'true', 'the tool used last')
  assert.equal(await editor.getByRole('radio', { name: 'blue' }).getAttribute('aria-checked'), 'true', 'and the colour')
  const box = await editor.locator('canvas').boundingBox()
  await page.mouse.move(box.x + 40, box.y + 40)
  await page.mouse.down()
  await page.mouse.move(box.x + 200, box.y + 120, { steps: 5 })
  await page.mouse.up()
  assert.ok(await until(async () => !(await save.isDisabled())), 'an arrow to save')
  await page.keyboard.press('Escape')
  await editor.waitFor({ state: 'detached' })
  await page.locator('.toast', { hasText: 'Closed without saving' }).getByRole('button', { name: 'Undo' }).click()
  await editor.waitFor()
  assert.equal(await save.isDisabled(), false, 'the arrow is back')
  await editor.getByRole('button', { name: 'Undo' }).click()
  assert.ok(await until(() => save.isDisabled()), 'with its own Undo')
  // Crop isn't the tool the next picture starts with
  await editor.getByRole('button', { name: 'Crop' }).click()
  await page.keyboard.press('Escape')
  await editor.waitFor({ state: 'detached' })
  await open()
  assert.equal(await on('Arrow'), 'true')
  await page.keyboard.press('Escape')
  await editor.waitFor({ state: 'detached' })
  await page.evaluate(() => (localStorage.removeItem('cockpit.image.tool'), localStorage.removeItem('cockpit.image.color')))
  await page.reload()
  await node.waitFor()
  await dropTestSpace('Picture undo', [{ ref: 'Undo shot', action: 'remove' }])
})

// after the last: a card made and taken off (making one moves the view)
test("a card taken off isn't in what Claude sees any more", async () => {
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Gone soon'] }] })
  assert.equal(made.output.ok, true)
  const titles = async () => (await agent('snapshot')).output.filter(c => c.component === 'card').map(c => c.label)
  assert.ok(await until(async () => (await titles()).includes('Gone soon')), 'there')
  // (a card Claude made itself: taken off without asking)
  const off = await agent('act', { steps: [{ ref: 'Gone soon', action: 'remove' }] })
  assert.equal(off.output.ok, true, JSON.stringify(off.output))
  assert.equal(await page.getByRole('button', { name: 'Allow', exact: true }).count(), 0, 'nothing to allow')
  assert.ok(await until(async () => !(await titles()).includes('Gone soon')), 'not listed, not even as off the page')
  assert.deepEqual((await agent('query', { text: 'Gone soon' })).output, [], 'not found either')
})

/** The table three tests below use: made by whichever of them runs first (they can fall in different parts). */
const sortTable = async () => {
  const card = page.locator('.react-flow__node-table', { hasText: 'Sort test' })
  if (!(await card.count())) {
    const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Sort test', [['Name', 'Amount'], ['pear', '10'], ['Apple', '9'], ['fig', ''], ['banana', '1,200']]] }] })
    assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
    await card.waitFor()
  }
  return card
}

test('a table: sort by a column from its menu, filter rows by what is typed, and Claude sorts it too', async () => {
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Sort test', [['Name', 'Amount'], ['pear', '10'], ['Apple', '9'], ['fig', ''], ['banana', '1,200']]] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-table', { hasText: 'Sort test' })
  await card.waitFor()
  const rowsOf = async () => (await agent('act', { steps: [{ ref: 'Sort test', action: 'read' }] })).output?.steps?.[0]?.result?.rows
  // a right-click on a cell of Amount: sort by it, numbers as numbers, the empty cell last
  await card.locator('input[data-cell="1:1"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Sort by Amount, A to Z' }).click()
  assert.ok(await until(async () => JSON.stringify((await rowsOf())?.map(r => r[0])) === JSON.stringify(['Name', 'Apple', 'pear', 'banana', 'fig']), 4000), `sorted by Amount: ${JSON.stringify(await rowsOf())}`)
  // Z to A by Name, any case
  await card.locator('input[data-cell="1:0"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Sort by Name, Z to A' }).click()
  assert.ok(await until(async () => JSON.stringify((await rowsOf())?.map(r => r[0])) === JSON.stringify(['Name', 'pear', 'fig', 'banana', 'Apple']), 4000), 'sorted by Name, Z to A')
  // filter: only the rows with "an" in Name show; the file keeps them all
  await card.locator('input[data-cell="1:0"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Filter rows' }).click()
  await card.getByLabel('Filter Name').fill('AN')
  assert.equal(await card.locator('input[data-cell]').count(), 2 + 2, 'the header and one row (banana) of two columns')
  await card.getByText('Showing 1 of 4 rows').waitFor()
  assert.equal((await rowsOf()).length, 5, 'every row is still in the table')
  await card.getByRole('button', { name: 'Clear the filter' }).click()
  assert.equal(await card.locator('input[data-cell]').count(), 10, 'all rows back')
  // Claude sorts it, by a column's heading
  const sorted = await agent('act', { steps: [{ ref: 'Sort test', action: 'sortBy', args: ['Amount', 'desc'] }] })
  assert.notEqual(sorted.output?.ok, false, JSON.stringify(sorted).slice(0, 300))
  assert.deepEqual((await rowsOf()).map(r => r[0]), ['Name', 'banana', 'pear', 'Apple', 'fig'], 'Z to A by Amount, the empty cell still last')
})

test('a table: formulas show their result, the formula while editing; Claude sees both; sorting keeps the total row last', async () => {
  await clearSelection()
  const rows = [['Item', 'Qty', 'Price', 'Total'], ['Pens', '3', '1.50', '=B2*C2'], ['Paper', '2', '4', '=B3*C3'], ['Sum', '=SUM(B2:B3)', '', '=SUM(D2:D3)'], ['Oops', '1', '0', '=B5/C5']]
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Formula test', rows] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-table', { hasText: 'Formula test' })
  await card.waitFor()
  const cell = (r, c) => card.locator(`input[data-cell="${r}:${c}"]`)
  assert.equal(await cell(1, 3).inputValue(), '4.5', 'the result shows')
  assert.equal(await cell(3, 3).inputValue(), '12.5', 'a sum of formulas')
  assert.equal(await cell(4, 3).inputValue(), '#DIV/0!', "an error, as Excel's")
  await cell(1, 3).click()
  assert.equal(await cell(1, 3).inputValue(), '=B2*C2', 'the formula while editing')
  await cell(1, 1).fill('10')
  await cell(1, 0).click()
  assert.equal(await cell(1, 3).inputValue(), '15', 'worked out again')
  // Claude: what's written, and what shows (once the typed 10 is saved)
  await page.waitForTimeout(1000)
  const read = (await agent('act', { steps: [{ ref: 'Formula test', action: 'read' }] })).output?.steps?.[0]?.result
  assert.equal(read?.rows?.[1]?.[3], '=B2*C2')
  assert.equal(read?.values?.[1]?.[3], '15')
  // sorted by Total, Z to A: the rows move with their formulas, the total row stays last
  const sorted = await agent('act', { steps: [{ ref: 'Formula test', action: 'sortBy', args: ['Total', 'desc'] }] })
  assert.notEqual(sorted.output?.ok, false, JSON.stringify(sorted).slice(0, 300))
  const after = (await agent('act', { steps: [{ ref: 'Formula test', action: 'read' }] })).output?.steps?.[0]?.result
  assert.deepEqual(after.rows.map(r => r[0]), ['Item', 'Pens', 'Paper', 'Oops', 'Sum'], JSON.stringify(after.rows))
  assert.equal(after.rows[3][3], '=B4/C4', "a moved row's formula follows it")
  assert.equal(after.values[1][3], '15')
})

test('drawing: a pen stroke and a box on the board, the eraser, Undo, Esc gives the cards back, and a reload keeps them', async () => {
  await clearSelection()
  // the drawings of the space shown, as saved (it saves a moment after a change)
  const saved = async () => {
    const b = await api('/api/board')
    return (b.drawings || []).filter(d => d.space === b.space)
  }
  const count = async n => (await until(async () => (await saved()).length === n, 4000)) && (await saved())
  const tool = name => page.getByRole('button', { name, exact: true }).click()
  const sheet = page.getByTestId('draw-sheet')

  await tool('Draw')
  await sheet.waitFor()
  // the pen: a bent line
  await page.mouse.move(900, 200)
  await page.mouse.down()
  await page.mouse.move(950, 240, { steps: 10 })
  await page.mouse.move(1000, 200, { steps: 10 })
  await page.mouse.up()
  // the box with Shift: an outline only (without it, on empty board, it's a shape to type in)
  await tool('Box')
  await page.keyboard.down('Shift')
  await page.mouse.move(900, 300)
  await page.mouse.down()
  await page.mouse.move(1100, 380, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  const two = await count(2)
  assert.ok(two, `two drawings saved, got ${(await saved()).length}`)
  const pen = two.find(d => d.kind === 'pen')
  const box = two.find(d => d.kind === 'box')
  assert.ok(pen && pen.points.length >= 3 && pen.points.length < 100, `the stroke is thinned: ${pen?.points.length} points`)
  assert.ok(box && box.rect.w > 50 && box.rect.h > 20, `the box has a size: ${JSON.stringify(box?.rect)}`)

  // the eraser rubs out what it touches: a click on the stroke itself, found on screen
  await tool('Eraser')
  const onScreen = await page.evaluate(([i]) => {
    const path = document.querySelector(':is([data-testid=drawings], [data-testid=drawings-over]) path')
    const m = path.getScreenCTM()
    const pt = path.getPointAtLength(path.getTotalLength() * i)
    return { x: pt.x * m.a + m.e, y: pt.y * m.d + m.f }
  }, [0.5])
  await page.mouse.click(onScreen.x, onScreen.y)
  const one = await count(1)
  assert.ok(one && one[0].kind === 'box', 'the stroke is gone, the box stays')

  // Undo brings it back
  await page.keyboard.press('Control+z')
  assert.ok(await count(2), 'Undo brings the stroke back')

  // Esc leaves draw mode: the sheet goes and a card can be dragged again
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  // a new note, brought into view (earlier tests have left the board panned and zoomed); dragged by its strip
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Drag me'] }] })
  const mine = page.locator('.react-flow__node-note', { hasText: 'Drag me' })
  await mine.waitFor()
  await agent('act', { steps: [{ ref: 'Drag me', action: 'focus' }] })
  await page.waitForTimeout(700)
  const id = await mine.getAttribute('data-id')
  const yOf = async () => (await api('/api/board')).cards.find(c => c.id === id).y
  const yBefore = await yOf()
  // dragged by its strip, as a person drags a sticky note
  const t = await mine.locator('.card-drag').first().boundingBox()
  await page.mouse.move(t.x + 40, t.y + t.height / 2)
  await page.mouse.down()
  await page.mouse.move(t.x + 43, t.y + t.height / 2 + 3)
  await page.mouse.move(t.x + 44, t.y + t.height / 2 + 4)
  await page.mouse.move(t.x + 60, t.y + t.height / 2 + 40, { steps: 5 })
  await page.mouse.move(t.x + 80, t.y + t.height / 2 + 70, { steps: 5 })
  await page.mouse.up()
  assert.ok(await until(async () => (await yOf()) !== yBefore, 4000), 'the card moved')
  assert.equal((await saved()).length, 2, 'dragging the card drew nothing')

  // a reload keeps them, drawn again where they were
  await page.reload()
  await until(async () => (await page.locator('.react-flow__node').count()) >= 4, 15000)
  assert.ok(await until(async () => (await page.locator(':is([data-testid=drawings], [data-testid=drawings-over]) :is(path, rect)').count()) === 2, 5000), 'both drawings are back after a reload')
  assert.equal((await saved()).length, 2)
})

test('Approve on the board: Claude proposes a change, Do it wakes the listening chat at once; Don\'t says leave it', async () => {
  await clearSelection()
  const proposed = await agent('act', { steps: [{ ref: 'Questions list', action: 'propose', args: ['Line up the cards in the Sort test table section', 'Sort test'] }] })
  assert.notEqual(proposed.output?.ok, false, JSON.stringify(proposed).slice(0, 300))
  const plan = page.locator('.question.proposal', { hasText: 'Line up the cards' })
  await plan.waitFor()
  await plan.scrollIntoViewIfNeeded()
  assert.match(await plan.innerText(), /Claude wants to/)
  // a chat listening, as scripts/wait-ping.mjs listens: the click answers it, no Tell Claude needed
  const waiting = api('/api/agent/wait?label=' + encodeURIComponent('Claude · e2e'))
  await page.waitForTimeout(300)
  await plan.getByRole('button', { name: 'Do it', exact: true }).click()
  const woke = await waiting
  assert.match(woke.ping?.text || '', /said Do it to your plan: "Line up the cards/, JSON.stringify(woke))
  assert.equal(woke.ping?.approval?.answer, 'do it')
  await plan.getByText('You said do it').waitFor()
  // Claude reads it as a plan, answered
  const read = (await agent('act', { steps: [{ ref: 'Questions list', action: 'read' }] })).output?.steps?.[0]?.result
  const mine = read.find(q => q.question.startsWith('Line up the cards'))
  assert.deepEqual([mine.kind, mine.answer, mine.state], ['plan', 'Do it', 'answered'])
  // Don't
  await agent('act', { steps: [{ ref: 'Questions list', action: 'propose', args: ['Move every sticky note to Work'] }] })
  const other = page.locator('.question.proposal', { hasText: 'Move every sticky note' })
  await other.waitFor()
  const waiting2 = api('/api/agent/wait?label=' + encodeURIComponent('Claude · e2e'))
  await page.waitForTimeout(300)
  await other.getByRole('button', { name: "Don't", exact: true }).click()
  assert.match((await waiting2).ping?.text || '', /said Don't .* Leave it as it is/)
})

test('a folded card: Unfold is in the menu itself, and a folded table says how many rows it has', async () => {
  await clearSelection()
  const table = await sortTable()
  await table.scrollIntoViewIfNeeded()
  await agent('act', { steps: [{ ref: 'Sort test', action: 'fold' }] })
  await table.locator('.bare-sub', { hasText: '4 rows · folded' }).waitFor()
  await table.locator('.bare-label').click({ button: 'right', position: { x: 30, y: 10 } })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  const items = (await menu.locator(':scope > [role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0])
  assert.ok(items.includes('Unfold'), `Unfold is in the menu itself: ${items}`)
  await page.keyboard.press('Escape')
  await table.getByRole('button', { name: 'Unfold (F)' }).click()
  await table.locator('input[data-cell="1:0"]').waitFor()
})

/** The browser's own menu (Cut, Copy, Paste) may be open now: a click anywhere else closes it. */
const closeNativeMenu = async () => {
  await page.keyboard.press('Escape')
  await page.mouse.click(SIDE.x, SIDE.y)
  await page.waitForTimeout(250)
}
/** Empty board at the right edge, where a new note is never put (EMPTY may be under it). */
const SIDE = { x: 1395, y: 300 }

/** A new sticky note, with the board fitted so all of it shows; where its strip and its text are, to click. */
const probeNote = async text => {
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: [text] }] })
  const card = note(text)
  await card.waitFor()
  // an agent's sticky shows as it reads: a click opens it for typing, as a person would
  await card.locator('.note-edit').click()
  await card.locator('.cm-content').waitFor()
  await page.keyboard.press('Escape')
  await page.mouse.click(SIDE.x, SIDE.y)
  // (brought into view on its own: with everything in view, another card can lie over it)
  await agent('act', { steps: [{ ref: text, action: 'focus' }] })
  await page.waitForTimeout(700)
  return { card, ...(await where(card)) }
}
const where = async card => {
  const strip = await card.locator('.sticky-strip').boundingBox()
  const body = await card.locator('.cm-content').boundingBox()
  return { strip: { x: strip.x + 12, y: strip.y + strip.height / 2 }, body: { x: body.x + 20, y: body.y + 10 } }
}

test("a table's menus: a cell's is only about the cell, its row and column; the title's is the table's; typing in a cell keeps the browser's", async () => {
  await clearSelection()
  const card = await sortTable()
  await card.scrollIntoViewIfNeeded()
  const items = async () => (await page.locator('[role=menu]').last().locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(Boolean)
  await card.locator('input[data-cell="2:1"]').click({ button: 'right' })
  await page.locator('[role=menu]').last().waitFor()
  const cell = await items()
  for (const l of ['Sort by Amount, A to Z', 'Sort by Amount, Z to A', 'Filter rows', 'Insert a row above', 'Insert a row below', 'Insert a column left', 'Insert a column right', 'Delete this row', 'Delete Amount'])
    assert.ok(cell.includes(l), `${l} is in the cell's menu: ${cell}`)
  for (const l of ['Rename', 'Copy the table', 'Open in Excel', 'Fold to its title', 'Focus on this card', 'Lock in place', 'Let agents see this', 'Move to another board', 'Delete table', 'Remove from board', 'More'])
    assert.ok(!cell.includes(l), `${l} is not in the cell's menu`)
  await page.keyboard.press('Escape')

  // its title: the table's, with no cell's Sort; Fold is in it (a table has no fold button); Delete table last but one
  await card.locator('.bare-label').click({ button: 'right', position: { x: 30, y: 10 } })
  await page.locator('[role=menu]').last().waitFor()
  const title = await items()
  // Add a caption in the menu itself: nothing on the card offers it until it has one (18 Dec)
  for (const l of ['Rename', 'Copy the table', 'Add a caption', 'Fold to its title', 'Delete table']) assert.ok(title.includes(l), `${l} is in the title's menu: ${title}`)
  assert.ok(title.length <= 12, `at most 12 rows: ${title}`)
  assert.ok(!title.includes('Filter rows') && title.includes('More'), `Filter rows is under More (a cell's menu has it): ${title}`)
  assert.ok(!title.some(l => /^Sort by|^Insert a|^Delete this|Markdown|Excel$/.test(l) && l !== 'Open in Excel'), `no cell items or Markdown: ${title}`)
  assert.deepEqual(title.slice(-2), ['Delete table', 'Remove from board'])
  await page.keyboard.press('Escape')

  // ⋮ after a cell right-click: still the table's, with Filter rows (it was hidden by the cell clicked before)
  await card.locator('input[data-cell="2:1"]').click({ button: 'right' })
  await page.locator('[role=menu]').last().waitFor()
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'More', exact: true }).click()
  await page.locator('[role=menu]').last().waitFor()
  const dots = await items()
  assert.ok(dots.includes('Rename') && dots.includes('Copy the table') && !dots.some(l => l.startsWith('Sort by')), `the ⋮ menu is the table's: ${dots}`)
  await page.keyboard.press('Escape')

  // the cell with the cursor in it gets the browser's own menu (Cut, Copy, Paste): the page doesn't stop it
  await page.evaluate(() => {
    window.__ctx = []
    document.addEventListener('contextmenu', e => setTimeout(() => window.__ctx.push(e.defaultPrevented), 0), true)
  })
  assert.ok(await until(async () => (await page.locator('[role=menu]').count()) === 0), 'the ⋮ menu has closed')
  await card.locator('input[data-cell="1:0"]').click()
  await card.locator('input[data-cell="1:0"]').click({ button: 'right' })
  await page.waitForTimeout(300)
  assert.equal(await page.locator('[role=menu]').count(), 0, 'no card menu over the cell being typed in')
  assert.deepEqual(await page.evaluate(() => window.__ctx), [false], "and the browser's menu isn't blocked")
  await closeNativeMenu()
  // another cell, not being edited, still gets the cell's menu
  await card.locator('input[data-cell="3:1"]').click({ button: 'right' })
  await page.locator('[role=menu]').last().waitFor()
  assert.ok((await items()).includes('Delete Amount'), 'a cell not being edited has its menu')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // the same in a note's text: typing there keeps the browser's menu; its strip still has the card's
  const p = await probeNote('Menu probe')
  await page.mouse.click(p.body.x, p.body.y)
  await page.evaluate(() => (window.__ctx = []))
  await page.mouse.click(p.body.x, p.body.y, { button: 'right' })
  await page.waitForTimeout(300)
  assert.equal(await page.locator('[role=menu]').count(), 0, 'no card menu over the note being typed in')
  assert.deepEqual(await page.evaluate(() => window.__ctx), [false])
  await closeNativeMenu()
  await page.mouse.click(p.strip.x, p.strip.y, { button: 'right' })
  await page.locator('[role=menu]').last().waitFor()
  await page.keyboard.press('Escape')
  await clearSelection()
})

test('while Focus is on: no Focus, Lock, Tuck or Shelf in a card menu, no Tidy or Fold all in the board menu; tucking the card ends Focus', async () => {
  const { card, strip } = await probeNote('Focus probe')
  await page.mouse.click(strip.x, strip.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Focus on this card' }).click()
  const back = page.getByRole('button', { name: 'Bring everything back' })
  await back.waitFor()
  // only the card in focus shows: every group and other card is put aside out of sight (18 Dec)
  const othersShown = () => page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].filter(s => getComputedStyle(s).visibility !== 'hidden').length)
  assert.ok(await until(async () => (await othersShown()) === 1, 2000), `only the card in focus shows (${await othersShown()} do)`)
  const items = async () => (await page.locator('[role=menu]').last().locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(Boolean)
  await page.waitForTimeout(800)
  const now = await where(card)
  await page.mouse.click(now.strip.x, now.strip.y, { button: 'right' })
  await page.locator('[role=menu]').last().waitFor()
  const l = await items()
  for (const x of ['Focus on this card', 'Bring everything back', 'Lock in place', 'Unlock', 'Tuck away', 'Put on the shelf']) assert.ok(!l.includes(x), `${x} is not in a card's menu while Focus is on`)
  assert.ok(l.includes('Remove from board') && (l.includes('Let agents see this') || l.includes('Stop letting agents see this')), `the rest is: ${l}`)
  await page.keyboard.press('Escape')

  // the board's menu, on a bit of empty board (looked for: where sections lie differs between runs)
  // (a section faded by Focus counts as empty board: its menu would offer Tuck, Shelf and Lock)
  const spot = await page.evaluate(() => {
    for (let y = 120; y < innerHeight - 40; y += 40)
      for (let x = innerWidth - 60; x > 200; x -= 40)
        if (document.elementFromPoint(x, y)?.matches('.react-flow__pane')) return { x, y }
    return null
  })
  assert.ok(spot, 'there is a bit of empty board')
  await page.mouse.click(spot.x, spot.y, { button: 'right' })
  await page.locator('[role=menu]').last().waitFor()
  const b = await items()
  assert.ok(b.includes('Show everything') && b.includes('Sticky note here'), `the board's menu: ${b}`)
  for (const x of ['Tidy', 'Fold all cards', 'Unfold all cards']) assert.ok(!b.some(y => y.startsWith(x)), `${x} is not in the board's menu while Focus is on`)
  await page.keyboard.press('Escape')

  // tucked away, the card in Focus doesn't leave Focus on with nothing in it
  await card.getByRole('button', { name: 'Tuck away at the top' }).click()
  assert.ok(await until(async () => (await back.count()) === 0), 'Focus ended')
  assert.ok(await until(async () => (await card.count()) === 0 || !(await card.isVisible())), 'and the card is tucked')
  await page.mouse.click(EMPTY.x, EMPTY.y)
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => await card.isVisible()), 'Undo brings it back')
  await clearSelection()
})

// ---- drawings: picked, moved, written, made into sections, and seen and drawn by Claude (a space of their own) --------

/** The drawings of the "Sketch" space, as saved (it saves a moment after a change). */
const sketch = async () => {
  const b = await api('/api/board')
  const id = b.spaces.find(s => s.name === 'Sketch')?.id
  return (b.drawings || []).filter(d => d.space === id)
}
/** On the "Sketch" space, made if it isn't there yet (a test run on its own, or a part run side by side, starts without it). */
const inSketch = async () => {
  const b = await api('/api/board')
  const id = b.spaces.find(s => s.name === 'Sketch')?.id
  if (id && b.space === id) return
  await agent('act', { steps: [{ ref: 'Board', ...(id ? { action: 'switchSpace', args: ['Sketch'] } : { action: 'newSpace', args: ['Sketch'] }) }] })
  await page.waitForTimeout(600)
}
const sketchCount = async n => (await until(async () => (await sketch()).length === n, 4000)) && (await sketch())
const outlines = () => page.locator('[data-testid=draw-outlines] rect')
/** A stroke made with the pen (draw mode is on): through these screen points. */
const pen = async (...pts) => {
  await page.mouse.move(...pts[0])
  await page.mouse.down()
  for (const p of pts.slice(1)) await page.mouse.move(p[0], p[1], { steps: 8 })
  await page.mouse.up()
}
/** A box drawn with Shift held: an outline only, not a shape card. */
const outlineBox = async (from, to) => {
  await page.keyboard.down('Shift')
  await pen(from, to)
  await page.keyboard.up('Shift')
}
const undo = async () => {
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  await page.keyboard.press('Control+z')
}
const drawMode = async () => {
  await page.getByRole('button', { name: 'Draw', exact: true }).click()
  await page.getByTestId('draw-sheet').waitFor()
}
const menuTexts = async menu => (await menu.locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(Boolean)

test('drawing: the colour and tool used last are there after a reload, the eraser not', async () => {
  await clearSelection()
  const on = name => page.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')
  await drawMode()
  await page.getByRole('button', { name: 'Box', exact: true }).click()
  await page.getByRole('button', { name: 'Colour: green' }).click()
  await page.getByRole('button', { name: 'Eraser', exact: true }).click()
  await page.reload()
  await page.locator('.react-flow__node').first().waitFor()
  await drawMode()
  assert.equal(await on('Colour: green'), 'true')
  assert.equal(await on('Box'), 'true', 'the tool before the eraser')
  await page.getByRole('button', { name: 'Colour: ink' }).click()
  await page.getByRole('button', { name: 'Pen', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.getByTestId('draw-sheet').waitFor({ state: 'detached' })
})

test('drawings: a click picks one with a dashed outline, Delete takes it off, a drag moves it, the menu recolours and duplicates it, each one Undo', async () => {
  await allowClipboard({ origin: base })
  await clearSelection()
  await inSketch()
  await drawMode()
  // the colours have hover text, as the tools do
  await page.getByRole('toolbar', { name: 'Draw' }).getByRole('button', { name: 'Colour: green' }).hover()
  assert.ok(await until(async () => (await page.locator('[data-slot=tooltip-content]').allInnerTexts()).some(t => t.startsWith('Green'))), 'a colour says its name')
  await pen([400, 200], [500, 260], [600, 200])
  await page.getByRole('button', { name: 'Box', exact: true }).click()
  await outlineBox([400, 350], [600, 430])
  assert.ok(await sketchCount(2), 'a stroke and a box')
  await page.keyboard.press('Escape')
  await page.getByTestId('draw-sheet').waitFor({ state: 'detached' })

  // a click on the stroke picks it: a dashed outline round it; a click on empty board lets go
  await page.mouse.click(500, 260)
  assert.ok(await until(async () => (await outlines().count()) === 1), 'one outline')
  assert.notEqual(await outlines().first().evaluate(el => getComputedStyle(el).strokeDasharray), 'none', 'dashed')
  await page.mouse.click(900, 600)
  assert.ok(await until(async () => (await outlines().count()) === 0), 'empty board lets go')
  // inside a box is empty board (only its outline is the drawing)
  await page.mouse.click(500, 390)
  await page.waitForTimeout(200)
  assert.equal(await outlines().count(), 0, 'inside a box picks nothing')

  // Delete takes it off, one Undo brings it back
  await page.mouse.click(500, 260)
  await page.keyboard.press('Delete')
  assert.ok(await sketchCount(1), 'Delete took the stroke off')
  await undo()
  assert.ok(await sketchCount(2), 'Undo brings it back')

  // a drag moves it (every point), as one Undo
  const before = (await sketch()).find(d => d.kind === 'pen').points
  await page.mouse.move(500, 260)
  await page.mouse.down()
  await page.mouse.move(500, 300, { steps: 8 })
  assert.equal(await page.locator('.react-flow__selection').count(), 0, 'no selection box while a drawing is dragged')
  await page.mouse.move(500, 330, { steps: 8 })
  await page.mouse.up()
  const moved = await until(async () => {
    const p = (await sketch()).find(d => d.kind === 'pen')?.points
    return p && Math.abs(p[0][1] - before[0][1] - 70) < 3 && p
  })
  assert.ok(moved, 'the stroke moved down 70')
  assert.equal(moved.length, before.length, 'with all its points')
  assert.ok(Math.abs(moved[0][0] - before[0][0]) < 1, 'and not sideways')
  await undo()
  assert.ok(await until(async () => Math.abs((await sketch()).find(d => d.kind === 'pen').points[0][1] - before[0][1]) < 0.2), 'one Undo puts the whole drag back')

  // Shift+click adds the box to the pick; the menu then acts on both
  await page.mouse.click(500, 260)
  await page.keyboard.down('Shift')
  await page.mouse.click(400, 390)
  await page.keyboard.up('Shift')
  assert.ok(await until(async () => (await outlines().count()) === 2), 'two picked')
  await page.mouse.click(400, 390, { button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  assert.deepEqual(await menuTexts(menu), ['Duplicate', 'Copy as a picture', 'Remove these 2'], 'nothing that does not fit: no section, no text to edit')
  await page.keyboard.press('Escape')

  // the menu of the box alone: the five colours first (one ticked), then the rest
  await page.mouse.click(900, 600)
  await page.mouse.click(400, 390, { button: 'right' })
  await menu.waitFor()
  const swatches = menu.getByRole('group', { name: 'Colour' }).getByRole('menuitem')
  assert.equal(await swatches.count(), 5)
  assert.ok((await swatches.first().getAttribute('class')).includes('is-on'), 'ink is ticked')
  assert.deepEqual((await menuTexts(menu)).slice(-3), ['Duplicate', 'Copy as a picture', 'Remove'])
  assert.deepEqual(await wrapped(), [], 'no item wraps')
  await menu.getByRole('menuitem', { name: 'Red', exact: true }).click()
  assert.ok(await until(async () => (await sketch()).find(d => d.kind === 'box').color === 'red'), 'recoloured')

  // Duplicate: the copy lands 24 down and right, picked; one Undo
  const box = (await sketch()).find(d => d.kind === 'box')
  await page.mouse.click(400, 390, { button: 'right' })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: /^Duplicate/ }).click()
  const three = await sketchCount(3)
  assert.ok(three, 'a copy')
  const copy = three.find(d => d.kind === 'box' && d.id !== box.id)
  assert.deepEqual(copy.rect, { ...box.rect, x: box.rect.x + 24, y: box.rect.y + 24 }, '24 px down and right')
  assert.equal(copy.color, 'red')
  assert.ok(await until(async () => (await outlines().count()) === 1 && (await outlines().first().getAttribute('data-draw')) === copy.id), 'the copy is the one picked')
  await undo()
  assert.ok(await sketchCount(2), 'one Undo takes the copy off')
  // Ctrl+D does it from the keys
  await page.mouse.click(400, 390)
  await page.keyboard.press('Control+d')
  assert.ok(await sketchCount(3), 'Ctrl+D copies')
  await undo()
  assert.ok(await sketchCount(2))

  // Copy as a picture: a PNG on the clipboard, 2x with 16 px of margin, on the board's background
  await page.mouse.click(900, 600)
  await page.mouse.click(500, 260)
  await page.mouse.click(500, 260, { button: 'right' })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: /^Copy as a picture/ }).click()
  await page.getByText('Copied the drawing').waitFor()
  const png = await page.evaluate(async () => {
    const [item] = window.__copied || (await navigator.clipboard.read())
    const bmp = await createImageBitmap(await item.getType('image/png'))
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const g = c.getContext('2d')
    g.drawImage(bmp, 0, 0)
    return { types: item.types, w: bmp.width, h: bmp.height, corner: [...g.getImageData(2, 2, 1, 1).data] }
  })
  assert.deepEqual(png.types, ['image/png'])
  // the stroke is 200 wide and 60 tall, and its line 3 wide; 16 px of margin each side; at 2x
  assert.ok(Math.abs(png.w - 2 * (203 + 32)) <= 4 && Math.abs(png.h - 2 * (63 + 32)) <= 4, `the picture's size: ${png.w} x ${png.h}`)
  const bg = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 1
    const g = c.getContext('2d', { willReadFrequently: true })
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--background').trim()
    g.fillRect(0, 0, 1, 1)
    return [...g.getImageData(0, 0, 1, 1).data]
  })
  assert.deepEqual(png.corner, bg, "on the board's own background colour")

  // Esc lets go of the pick
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await outlines().count()) === 0), 'Esc lets go')
})

test('drawings: text is written in draw mode (T), written again by a double-click, moved, recoloured, and the eraser takes it', async () => {
  await inSketch()
  const texts = async () => (await sketch()).filter(d => d.kind === 'text')
  const box = page.getByTestId('draw-text')
  await drawMode()
  await page.keyboard.press('t')
  assert.equal(await page.getByRole('button', { name: 'Text', exact: true }).getAttribute('aria-pressed'), 'true', 'T picks the Text tool')
  await page.mouse.click(700, 500)
  // (typed once the box has the cursor: a busy machine can be slower than a fixed wait)
  await until(async () => await box.evaluate(el => el === document.activeElement || el.contains(document.activeElement)))
  await page.waitForTimeout(150)
  await page.keyboard.type('Plan A')
  await page.keyboard.press('Enter')
  await page.keyboard.type('still open')
  await page.keyboard.press('Escape')
  await box.waitFor({ state: 'detached' })
  const one = await until(async () => (await texts()).length === 1 && (await texts())[0])
  assert.ok(one, 'the text is kept')
  assert.equal(one.text, 'Plan A\nstill open', 'the line break is kept')
  assert.equal(one.color, 'ink')
  // drawn in the board, behind the cards; Esc finished the text and stayed in draw mode
  assert.equal(await page.locator(':is([data-testid=drawings], [data-testid=drawings-over]) text').count(), 1)
  assert.equal(await page.getByTestId('draw-sheet').count(), 1, 'still drawing')
  // an empty text is dropped
  await page.mouse.click(900, 560)
  await box.waitFor()
  await page.waitForTimeout(150) // (the box takes the cursor a moment after it opens)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  assert.equal((await texts()).length, 1, 'an empty text is dropped')
  // a click elsewhere finishes a text, and starts the next one there
  await page.mouse.click(900, 560)
  await box.waitFor()
  await page.waitForTimeout(150)
  await page.keyboard.type('Two')
  await page.mouse.click(1000, 620)
  assert.ok(await until(async () => (await texts()).length === 2), 'a click elsewhere finished it')
  await box.waitFor()
  await page.waitForTimeout(150)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByTestId('draw-sheet').waitFor({ state: 'detached' })
  assert.equal((await texts()).length, 2, 'the new one was empty and dropped')
  // one Undo per text written
  await undo()
  assert.ok(await until(async () => (await texts()).length === 1), 'Undo takes the last text off')

  // double-click it: written again in place; one Undo
  const spot = { x: 730, y: 510 }
  await page.mouse.dblclick(spot.x, spot.y)
  await box.waitFor()
  assert.equal(await box.inputValue(), 'Plan A\nstill open')
  await page.waitForTimeout(100)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Plan B')
  await page.mouse.click(1100, 300)
  assert.ok(await until(async () => (await texts())[0]?.text === 'Plan B'), 'written again')
  await undo()
  assert.ok(await until(async () => (await texts())[0]?.text === 'Plan A\nstill open'), 'one Undo puts the words back')

  // right-click it: Edit the text is there, and the colours work on it
  await page.mouse.click(spot.x, spot.y, { button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  assert.deepEqual((await menuTexts(menu)).slice(-4), ['Edit the text', 'Duplicate', 'Copy as a picture', 'Remove'])
  await menu.getByRole('menuitem', { name: 'Green', exact: true }).click()
  assert.ok(await until(async () => (await texts())[0]?.color === 'green'), 'recoloured')
  await page.mouse.click(spot.x, spot.y, { button: 'right' })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: 'Edit the text' }).click()
  await box.waitFor()
  await page.waitForTimeout(150)
  await page.keyboard.press('Escape')
  await box.waitFor({ state: 'detached' })

  // a drag moves it
  const was = (await texts())[0].at
  await pen([spot.x, spot.y], [spot.x + 40, spot.y + 40], [spot.x + 80, spot.y + 40])
  assert.ok(await until(async () => Math.abs((await texts())[0].at.x - was.x - 80) < 3), 'moved')
  await undo()
  assert.ok(await until(async () => Math.abs((await texts())[0].at.x - was.x) < 0.2), 'one Undo puts it back')

  // the eraser takes a text it touches
  await drawMode()
  await page.getByRole('button', { name: 'Eraser', exact: true }).click()
  await page.mouse.click(spot.x, spot.y)
  assert.ok(await until(async () => (await texts()).length === 0), 'the eraser took the text')
  await page.keyboard.press('Escape')
  await undo()
  assert.ok(await until(async () => (await texts()).length === 1), 'Undo brings it back')
})

/** Where a card lies on screen. */
const rectOf = title => page.locator('.react-flow__node', { hasText: title }).first().boundingBox()

test('drawings: a loop round cards offers a section of them; it and the drawing going are one Undo; the menu offers it later', async () => {
  await inSketch()
  for (const t of ['Loop A', 'Loop B', 'Loop C']) await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: [t] }] })
  await page.waitForTimeout(400)
  // lined up as wanted: B right of A, C below A
  await agent('act', { steps: [{ ref: 'Loop B', action: 'placeNextTo', args: ['Loop A', 'right'] }] })
  await agent('act', { steps: [{ ref: 'Loop C', action: 'placeNextTo', args: ['Loop A', 'below'] }] })
  await page.waitForTimeout(500)
  await clearSelection() // (a new note has the cursor: a key would be typed into it)
  await page.keyboard.press('0') // show everything
  await page.waitForTimeout(800)
  const a = await rectOf('Loop A')
  const b = await rectOf('Loop B')
  const c = await rectOf('Loop C')
  assert.ok(c.y > a.y + a.height * 0.9, 'C is below A')
  const l = a.x - 30
  const r = b.x + b.width + 30
  const t = a.y - 30
  const bt = a.y + a.height + 12 // above C's middle
  assert.ok(bt < c.y + c.height / 2, "C's middle is outside the loop")
  const mid = (l + r) / 2
  const loop = [[l, t], [mid, t - 6], [r, t], [r + 6, (t + bt) / 2], [r, bt], [mid, bt + 6], [l, bt], [l - 6, (t + bt) / 2], [l + 4, t + 14]]
  const before = (await sketch()).length
  const sections = () => page.locator('.react-flow__node-section').count()
  const sectionsBefore = await sections()
  const offer = page.getByTestId('draw-offer')
  await drawMode()
  await page.getByRole('button', { name: 'Pen', exact: true }).click()
  await pen(...loop)
  await offer.waitFor()
  assert.equal((await offer.innerText()).trim(), 'Make a group of these 2 cards')
  // the next stroke takes the offer away
  await pen([r + 60, t], [r + 100, t + 30])
  assert.ok(await until(async () => (await offer.count()) === 0), 'the next stroke clears the offer')
  await page.keyboard.press('Escape')
  await undo() // the little stroke goes
  await undo() // and the loop with it: start again below
  assert.ok(await until(async () => (await sketch()).length === before), 'both strokes undone')

  await drawMode()
  await pen(...loop)
  await offer.waitFor()
  await offer.getByRole('button', { name: /Make a group/ }).click()
  assert.ok(await until(async () => (await sections()) === sectionsBefore + 1), 'a section round the two cards')
  assert.ok(await until(async () => (await sketch()).length === before), 'and the loop drawing is gone')
  await page.getByTestId('draw-sheet').waitFor({ state: 'detached' })
  // one Undo takes the section away and brings the drawing back
  await page.keyboard.press('Escape')
  await undo()
  assert.ok(await until(async () => (await sections()) === sectionsBefore), 'Undo takes the section off')
  assert.ok(await until(async () => (await sketch()).length === before + 1), 'and brings the loop back')

  // later: right-click the loop, on its line, for the same
  await page.mouse.click(r, bt, { button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  const items = await menuTexts(menu)
  assert.equal(items[0], 'Make a group of the 2 cards in it', `first after the colours: ${items}`)
  await menu.getByRole('menuitem', { name: /^Make a group of/ }).click()
  assert.ok(await until(async () => (await sections()) === sectionsBefore + 1), 'a section from the menu')
  await page.keyboard.press('Escape')
  await undo()
  assert.ok(await until(async () => (await sections()) === sectionsBefore), 'Undo takes it off again')
  assert.ok(await until(async () => (await sketch()).length === before + 1), 'the loop is back')
})

withPrevious('Claude sees a loop with the cards inside it, draws a box, a line and a label, and erasing waits for Allow', async () => {
  await inSketch()
  const snap = async () => (await agent('snapshot')).output.find(c => c.component === 'board').value
  const loops = (await snap()).drawings.filter(d => d.shape === 'loop')
  assert.equal(loops.length, 1, JSON.stringify((await snap()).drawings))
  assert.deepEqual([...loops[0].around].sort(), ['Loop A', 'Loop B'], 'the cards inside it, not the one outside')
  assert.match(loops[0].ref, /^d\d+$/)
  assert.equal(loops[0].kind, 'pen')
  assert.ok(loops[0].bounds.w > 100 && loops[0].bounds.h > 50, 'where it lies')

  const box = await agent('act', { steps: [{ ref: 'Board', action: 'draw', args: [{ shape: 'box', around: ['Loop A', 'Loop B'], color: 'red' }] }] })
  assert.equal(box.output.ok, true, JSON.stringify(box).slice(0, 400))
  const boxRef = box.output.steps[0].result
  assert.match(String(boxRef), /^d\d+$/, 'it returns the ref')
  const line = await agent('act', { steps: [{ ref: 'Board', action: 'draw', args: [{ shape: 'line', from: 'Loop A', to: 'Loop C' }] }] })
  assert.equal(line.output.ok, true, JSON.stringify(line).slice(0, 400))
  const label = await agent('act', { steps: [{ ref: 'Board', action: 'draw', args: [{ shape: 'text', text: 'Pair', at: 'Loop B', side: 'below', color: 'green' }] }] })
  assert.equal(label.output.ok, true, JSON.stringify(label).slice(0, 400))
  const bad = await agent('act', { steps: [{ ref: 'Board', action: 'draw', args: [{ shape: 'box', around: ['Private diary'] }] }] })
  assert.equal(bad.output.ok, false, 'a card it cannot see is not drawn round')

  const now = (await snap()).drawings
  const mine = now.find(d => d.ref === boxRef)
  assert.equal(mine.shape, 'box')
  assert.equal(mine.madeBy, 'Claude')
  assert.equal(mine.color, 'red')
  assert.deepEqual([...mine.around].sort(), ['Loop A', 'Loop B'])
  assert.ok(await until(async () => (await sketch()).some(d => d.kind === 'box' && d.madeBy === 'Claude' && d.color === 'red')), "saved as Claude's")
  const ln = now.find(d => d.shape === 'line' && d.madeBy === 'Claude')
  assert.equal(ln.from, 'Loop A')
  assert.equal(ln.to, 'Loop C')
  assert.equal(ln.madeBy, 'Claude')
  const words = now.find(d => d.shape === 'text' && d.madeBy === 'Claude')
  assert.equal(words.text, 'Pair')
  assert.equal(words.near, 'Loop B', 'a text names the card nearest it')

  // taking one off waits for the user's Allow
  const gone = agent('act', { steps: [{ ref: 'Board', action: 'eraseDrawing', args: [boxRef] }] })
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  assert.ok(await until(async () => (await allow.count()) > 0), 'the Allow toast')
  assert.ok((await snap()).drawings.some(d => d.ref === boxRef), 'not gone before Allow')
  await allow.click()
  assert.equal((await gone).output.ok, true)
  assert.ok(await until(async () => !(await snap()).drawings.some(d => d.ref === boxRef)), 'taken off')

  // a loop made into a section by Claude, in one step
  const sec = await agent('act', { steps: [{ ref: 'Board', action: 'drawingToSection', args: [loops[0].ref, 'The pair'] }] })
  assert.equal(sec.output.ok, true, JSON.stringify(sec).slice(0, 400))
  assert.ok(await until(async () => (await page.locator('.react-flow__node-section', { hasText: 'The pair' }).count()) === 1), 'the section')
  assert.ok(await until(async () => !(await snap()).drawings?.some(d => d.ref === loops[0].ref)), 'and the loop is gone')
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('Undo and Redo of something on another board say which board, with a way there; on this board they say nothing', async () => {
  await spaceForTest('Undo there')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Moved over there'] }] })
  await note('Moved over there').waitFor()
  const x = async () => (await api('/api/board')).cards.find(c => c.space === 'undo-there')?.x
  assert.ok(await until(async () => (await x()) !== undefined), 'saved')
  await page.waitForTimeout(900)
  const was = await x()
  await selectOnly(note('Moved over there'))
  await page.keyboard.press('Control+ArrowRight')
  assert.ok(await until(async () => (await x()) !== was), 'nudged')
  const moved = await x()
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await clearSelection()
  await page.keyboard.press('Control+z')
  await page.locator('.toast', { hasText: 'Undone on Undo there' }).waitFor()
  assert.ok(await until(async () => (await x()) !== moved), 'the nudge undone')
  await page.keyboard.press('Control+y')
  await page.locator('.toast', { hasText: 'Redone on Undo there' }).getByRole('button', { name: 'Show' }).click()
  await page.getByRole('button', { name: /^Board: Undo there/ }).waitFor()
  assert.ok(await until(async () => (await x()) === moved), 'the nudge back')
  await clearSelection()
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => (await x()) !== moved))
  assert.equal(await page.getByText('Undone on').count(), 0, 'seen here: nothing to say')
  await dropTestSpace('Undo there', [{ ref: 'Moved over there', action: 'remove' }])
})

test('Show everything (0) takes in the drawings too: in a space with no cards, they come to the middle', async () => {
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Fit'] }] })
  assert.equal(made.output.ok, true)
  await page.waitForTimeout(600)
  await drawMode()
  await pen([200, 150], [300, 200], [380, 160])
  await page.getByRole('button', { name: 'Box', exact: true }).click()
  await outlineBox([220, 260], [360, 330])
  await page.keyboard.press('Escape')
  await page.getByTestId('draw-sheet').waitFor({ state: 'detached' })
  // the new space is saved a moment after the last change, so it's looked up each time
  const fitDrawings = async () => {
    const b = await api('/api/board')
    const id = b.spaces.find(s => s.name === 'Fit')?.id
    return (b.drawings || []).filter(d => id && d.space === id)
  }
  assert.ok(await until(async () => (await fitDrawings()).length === 2), 'a stroke and a box')
  const ds = await fitDrawings()
  await page.mouse.click(900, 600)
  await page.keyboard.press('0')
  await page.waitForTimeout(600)
  const off = await page.evaluate(ds => {
    const vp = document.querySelector('.react-flow__viewport')
    const m = new DOMMatrix(getComputedStyle(vp).transform)
    const r = document.querySelector('.react-flow').getBoundingClientRect()
    const xs = ds.flatMap(d => (d.points ? d.points.map(p => p[0]) : [d.rect.x, d.rect.x + d.rect.w]))
    const ys = ds.flatMap(d => (d.points ? d.points.map(p => p[1]) : [d.rect.y, d.rect.y + d.rect.h]))
    const cx = r.left + m.e + ((Math.min(...xs) + Math.max(...xs)) / 2) * m.a
    const cy = r.top + m.f + ((Math.min(...ys) + Math.max(...ys)) / 2) * m.a
    return [Math.abs(cx - (r.left + r.width / 2)), Math.abs(cy - (r.top + r.height / 2))]
  }, ds)
  assert.ok(off[0] < 8 && off[1] < 8, `Show everything centres the drawings (off by ${off.map(Math.round)})`)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('a table: a column deleted, a row deleted, cells emptied, a sort and a paste over cells each have an Undo that puts back what was there', async () => {
  await spaceForTest('Table undo e2e')
  const start = [['Item', 'Cost'], ['Venue', '1200'], ['Food', '850'], ['Sound', '300']]
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Undo table', start] }, { ref: 'Undo table', action: 'setColumnType', args: ['Cost', 'currency', '€'] }, { ref: 'Undo table', action: 'makeChart', args: ['A1:B4', 'bar'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-table', { hasText: 'Undo table' })
  await card.waitFor()
  const p = encodeURIComponent((await api('/api/tables/list')).find(x => x.title === 'Undo table').path)
  const file = () => api(`/api/tables?p=${p}`)
  const same = async rows => until(async () => JSON.stringify((await file()).rows) === JSON.stringify(rows))
  const undoIt = async said => {
    const toast = page.locator('.toast', { hasText: said })
    await toast.waitFor()
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
  }
  const chartRef = async () => (await api('/api/board')).cards.find(c => c.type === 'chart' && decodeURIComponent(c.ref).includes('Undo table'))?.ref
  assert.ok(await until(chartRef), 'the chart is saved')
  const chartWas = await chartRef()
  const cellMenu = async (r, c, name) => {
    await card.locator(`[data-cell="${r}:${c}"]`).click({ button: 'right' })
    await page.locator('[role=menu]').last().getByRole('menuitem', { name }).click()
  }
  // a column: its cells, its currency and the chart drawn from it
  await cellMenu(0, 1, 'Delete Cost')
  assert.ok(await same([['Item'], ['Venue'], ['Food'], ['Sound']]), JSON.stringify((await file()).rows))
  await undoIt('Cost deleted')
  assert.ok(await same(start), 'the column is back')
  assert.ok(await until(async () => (await file()).meta.columns[1]?.symbol === '€'), 'still in euros')
  assert.ok(await until(async () => (await chartRef()) === chartWas), 'its chart as it was')
  // a row
  await cellMenu(2, 0, 'Delete this row')
  assert.ok(await same([start[0], start[1], start[3]]))
  await undoIt('Row deleted')
  assert.ok(await same(start), 'the row is back')
  // a sort
  await cellMenu(1, 0, /^Sort by .*A to Z/)
  assert.ok(await same([start[0], start[2], start[3], start[1]]))
  await undoIt('Sorted by Item')
  assert.ok(await same(start), 'in the order they were')
  // cells emptied, then others pasted over
  await card.locator('[data-cell="1:0"]').click()
  await card.locator('[data-cell="2:1"]').click({ modifiers: ['Shift'] })
  await page.keyboard.press('Delete')
  assert.ok(await same([start[0], ['', ''], ['', ''], start[3]]))
  await undoIt('A2:B3 emptied')
  assert.ok(await same(start), 'the cells are back')
  await card.locator('[data-cell="1:0"]').evaluate(el => {
    const d = new DataTransfer()
    d.setData('text/plain', 'x\t1\ny\t2')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
  })
  assert.ok(await same([start[0], ['x', '1'], ['y', '2'], start[3]]))
  await undoIt('Pasted over what was there')
  assert.ok(await same(start), 'as before the paste')
  // typed since: Undo leaves the typing (the block let go first: its cells have the block's menu)
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await card.locator('td.is-sel').count()) === 0), 'no block')
  await cellMenu(2, 0, 'Delete this row')
  await page.locator('.toast', { hasText: 'Row deleted' }).waitFor()
  await card.locator('[data-cell="1:0"]').fill('Hall')
  await undoIt('Row deleted')
  await page.locator('.toast', { hasText: 'has changed since' }).waitFor()
  assert.ok(await same([start[0], ['Hall', '1200'], start[3]]), 'what was typed stays')
  await dropTestSpace('Table undo e2e', [])
})

test('tables: column types and highlights, a block selected that Claude sees, a walk-through, and a chart', async () => {
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Sheets'] }] })
  assert.equal(made.output.ok, true)
  await page.waitForTimeout(500)
  const rows = [['Item', 'Cost', 'Due', 'Status', 'Done'], ['Venue', '1200', '2026-01-20', 'Booked', 'TRUE'], ['Food', '850.5', '2099-12-05', 'Waiting', 'FALSE'], ['Sound', '300', '2099-11-25', 'Waiting', 'FALSE'], ['Total', '=SUM(B2:B4)', '', '', '']]
  // made and used in one call: the next step waits for the new table
  const t = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Event test', rows] }, { ref: 'Event test', action: 'setColumnType', args: ['Done', 'checkbox'] }] })
  assert.notEqual(t.output?.ok, false, JSON.stringify(t).slice(0, 300))
  const card = page.locator('.react-flow__node-table', { hasText: 'Event test' })
  await card.waitFor()
  const cell = (r, c) => card.locator(`[data-cell="${r}:${c}"]`)
  const td = (r, c) => cell(r, c).locator('xpath=ancestor::td[1]')
  const act = steps => agent('act', { steps: steps.map(([action, ...args]) => ({ ref: 'Event test', action, args })) })

  // Claude sets the types and a highlight; the cells stay plain in the file
  const set = await act([['setColumnType', 'Cost', 'currency', 'GH₵'], ['setColumnType', 'Due', 'date'], ['setColumnType', 'Status', 'choice'], ['setColumnType', 'Done', 'checkbox'], ['highlight', 'Cost', 'above', '800', 'red'], ['highlight', 'Due', 'overdue', '', 'orange']])
  assert.equal(set.output.ok, true, JSON.stringify(set).slice(0, 400))
  assert.ok(await until(async () => (await cell(1, 1).inputValue()) === 'GH₵ 1,200.00'), 'currency shows with its sign')
  assert.equal(await cell(4, 1).inputValue(), 'GH₵ 2,350.50', 'a formula result too')
  assert.equal(await cell(1, 2).inputValue(), '20 Jan 2026', 'a date in words')
  assert.equal(await cell(1, 4).getAttribute('type'), 'checkbox')
  assert.ok(await cell(1, 4).isChecked())
  assert.equal(await cell(2, 3).evaluate(el => el.tagName), 'SELECT', 'a dropdown of the choices')
  assert.equal(await cell(4, 4).getAttribute('type'), null, 'a total row stays plain')
  assert.match(await td(1, 1).getAttribute('class'), /shade-red/, 'above 800 is red')
  assert.doesNotMatch(await td(3, 1).getAttribute('class'), /shade-/)
  assert.doesNotMatch(await td(4, 1).getAttribute('class'), /shade-/, 'the total row is no item: left out')
  assert.match(await td(1, 2).getAttribute('class'), /shade-orange/, 'a date gone by is orange')
  // (by the tables list: the file itself, there at once; the board is saved a moment later)
  const listed = (await api('/api/tables/list')).find(x => x.title === 'Event test')
  assert.ok(listed, 'the table file')
  const file = await api(`/api/tables?p=${encodeURIComponent(listed.path)}`)
  assert.equal(file.rows[1][1], '1200', 'the file keeps the plain number')
  assert.equal(file.meta.columns[1].symbol, 'GH₵')
  const info = (await act([['read']])).output.steps[0].result
  assert.deepEqual(info.columns.map(c => c.column), ['Cost', 'Due', 'Status', 'Done'], 'Claude reads the columns back')

  // a box ticked by a click is kept as TRUE or FALSE
  await cell(2, 4).click()
  assert.ok(await until(async () => (await api(`/api/tables?p=${encodeURIComponent(file.path)}`)).rows[2][4] === 'TRUE'), 'ticked')

  // a drag across cells selects a block; Claude sees it and reads it
  const a = await cell(1, 0).boundingBox()
  const b = await cell(3, 1).boundingBox()
  await page.mouse.move(a.x + 10, a.y + 10)
  await page.mouse.down()
  await page.mouse.move(b.x + 20, b.y + 10, { steps: 6 })
  await page.mouse.up()
  assert.ok(await until(async () => (await card.locator('td.is-sel').count()) === 6), 'six cells tinted')
  const snap = await agent('snapshot')
  assert.equal(snap.output.find(c => c.label === 'Event test')?.value?.selection, 'A2:B4', 'Claude sees the block')
  const seen = (await act([['read']])).output.steps[0].result.selected
  assert.deepEqual(seen.rows, [['Venue', '1200'], ['Food', '850.5'], ['Sound', '300']])

  // its menu: a chart of the block
  await page.mouse.click(a.x + 10, a.y + 10, { button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: 'Make a chart of A2:B4' }).click()
  const chart = page.locator('.react-flow__node-chart')
  assert.ok(await until(async () => (await chart.count()) === 1), 'a chart card')
  // (the card reads its table first: a slow runner draws the bars a moment after the card)
  assert.ok(await until(async () => (await chart.locator('path.chart-fill').count()) === 3), 'three bars')

  // the block stays while the person does something else (the menu, another card: answering Claude about it)
  const selection = async () => (await agent('snapshot')).output.find(c => c.label === 'Event test')?.value?.selection
  assert.equal(await selection(), 'A2:B4', 'kept through the menu')
  await chart.locator('.card-title, header').first().click()
  assert.equal(await selection(), 'A2:B4', 'kept through a click on another card')
  // a click on empty board lets it go; Claude sees nothing selected
  const box = await card.boundingBox()
  // (under the table: the chart is to its right, and the table may be partly off screen to the left)
  await page.mouse.click(Math.max(30, box.x + box.width / 2), box.y + box.height + 80)
  assert.ok(await until(async () => !(await selection())), 'no selection')

  // Claude walks through the total, step by step
  const walk = await act([['walkThrough', [{ cells: 'B5', say: 'B5 is the total: =SUM(B2:B4).' }, { cells: ['B2:B4', 'B5'], say: 'SUM adds B2 to B4, and B5 shows it.' }]]])
  assert.equal(walk.output.ok, true, JSON.stringify(walk).slice(0, 300))
  const bar = card.locator('.tbl-guide')
  await bar.waitFor()
  // a mode of its own: the table in Focus, the rest folded aside
  assert.ok(await until(async () => (await page.getByRole('button', { name: 'Bring everything back' }).count()) === 1), 'the walk-through puts the table in Focus')
  assert.match(await bar.innerText(), /step 1 of 2/)
  assert.ok(await until(async () => (await card.locator('td.guide-1').count()) === 1), 'the first step lights B5')
  await bar.getByRole('button', { name: 'Next' }).click()
  assert.ok(await until(async () => (await card.locator('td.guide-1').count()) === 3), 'B2:B4 in the first colour')
  assert.ok(await until(async () => (await card.locator('td.guide-2').count()) === 1), 'B5 in the second')
  assert.equal(await bar.locator('.guide-text-2').first().innerText(), 'B5', 'its name in its colour')
  assert.equal((await agent('snapshot')).output.find(c => c.label === 'Event test')?.value?.walkThrough, 'step 2 of 2')
  await bar.getByRole('button', { name: 'Done' }).click()
  assert.ok(await until(async () => (await card.locator('.tbl-guide').count()) === 0), 'Done ends it')
  assert.ok(await until(async () => (await page.getByRole('button', { name: 'Bring everything back' }).count()) === 0), 'and the Focus it started')
  const bad = await act([['walkThrough', [{ cells: 'Z99', say: 'nowhere' }]]])
  assert.equal(bad.output.ok, false, 'a cell outside the table is refused')

  // Format this column: the panel by the heading sets a type
  await cell(1, 0).click({ button: 'right' })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: /^Format this column/ }).click()
  const panel = page.locator('.col-panel')
  await panel.waitFor()
  // it stays open as the menu closes (the menu hands the cursor back to the cell: that isn't leaving the panel)
  await page.waitForTimeout(700)
  assert.equal(await panel.count(), 1, 'the panel stays open')
  await panel.getByRole('radio', { name: 'Checkbox' }).click()
  assert.ok(await until(async () => (await api(`/api/tables?p=${encodeURIComponent(file.path)}`)).meta.columns[0]?.type === 'checkbox', 4000), 'kept beside the table')
  await panel.getByRole('radio', { name: 'Text' }).click()
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await panel.count()) === 0), 'Esc closes it')
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('rings on a table or chart: Claude circles cells or bars over the card, and a loop the user draws on part of one says which cells or bars it holds', async () => {
  await clearSelection()
  assert.equal((await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Rings'] }] })).output.ok, true)
  await page.waitForTimeout(500)
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Ring spend', [['Month', 'Spent'], ['Jun', '40'], ['Jul', '42'], ['Aug', '91'], ['Sep', '44']]] }] })
  assert.equal(made.output.ok, true, JSON.stringify(made).slice(0, 300))
  const chartMade = await agent('act', { steps: [{ ref: 'Ring spend', action: 'makeChart', args: ['A1:B5', 'bar'] }] })
  const chart = chartMade.output.appeared?.[0]?.label
  assert.ok(chart, JSON.stringify(chartMade).slice(0, 300))
  await agent('act', { steps: [{ ref: 'Board', action: 'bringTogether', args: [] }] })
  await page.waitForTimeout(800)
  const snap = async () => (await agent('snapshot')).output.find(c => c.component === 'board').value

  // Claude rings a row and a bar: drawn over the cards (they'd hide it behind), read back as what they hold
  const row = await agent('act', { steps: [{ ref: 'Board', action: 'draw', args: [{ shape: 'circle', on: 'Ring spend', cells: 'A4:B4', label: 'the jump' }] }] })
  assert.equal(row.output.ok, true, JSON.stringify(row).slice(0, 400))
  const bar = await agent('act', { steps: [{ ref: 'Board', action: 'draw', args: [{ shape: 'circle', on: chart, at: 'Aug' }] }] })
  assert.equal(bar.output.ok, true, JSON.stringify(bar).slice(0, 400))
  const wrong = await agent('act', { steps: [{ ref: 'Board', action: 'draw', args: [{ shape: 'circle', on: chart, at: 'Dec' }] }] })
  assert.equal(wrong.output.ok, false, 'a label the chart lacks')
  assert.match(wrong.output.error.message, /Its labels: Jun, Jul, Aug, Sep/)
  assert.ok(await until(async () => (await page.getByTestId('drawings-over').locator('path').count()) >= 2), 'the rings are over the cards')
  let d = (await snap()).drawings
  const mineRow = d.find(x => x.ref === row.output.steps[0].result)
  assert.equal(mineRow.shape, 'loop')
  assert.equal(mineRow.on, 'Ring spend')
  assert.equal(mineRow.cells, 'A4:B4')
  assert.deepEqual(mineRow.values, { A4: 'Aug', B4: '91' })
  assert.equal(mineRow.around, undefined, 'a ring on a row does not hold the whole table')
  assert.ok(d.some(x => x.shape === 'text' && x.text === 'the jump' && x.madeBy === 'Claude'), 'its label beside it')
  assert.deepEqual(d.find(x => x.ref === bar.output.steps[0].result).marks?.map(m => m.label), ['Aug'])

  // the user rings the Jul bar with the pen: Claude is told which bar, and its value
  const jul = await page.locator('[data-mark="Jul"]').first().boundingBox()
  const cx = jul.x + jul.width / 2, cy = jul.y + jul.height / 2, rx = jul.width, ry = jul.height * 0.7
  const loop = Array.from({ length: 25 }, (_, i) => { const a = -Math.PI / 2 + (i / 24) * Math.PI * 2.02; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] })
  await drawMode()
  await page.getByRole('button', { name: 'Pen', exact: true }).click() // the tool last used is kept: earlier tests leave Box
  await pen(...loop)
  await page.keyboard.press('Escape')
  await page.getByTestId('draw-sheet').waitFor({ state: 'detached' })
  assert.ok(await until(async () => (await snap()).drawings.some(x => !x.madeBy && x.on === chart)), JSON.stringify((await snap()).drawings))
  d = (await snap()).drawings
  const theirs = d.find(x => !x.madeBy && x.on === chart)
  assert.deepEqual(theirs.marks.map(m => [m.label, m.value]), [['Jul', '42']])
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('charts: totals by a column from raw rows (sum, average, count), money as its column shows it, and a chart sized by its corner', async () => {
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Spend charts'] }] })
  assert.equal(made.output.ok, true)
  assert.ok(await until(async () => /Spend charts/.test(await page.getByRole('button', { name: /Spend charts/ }).first().innerText().catch(() => ''))), 'the new space is shown')
  const rows = [['Date', 'Team', 'Item', 'Cost'], ['2026-11-02', 'Design', 'Fonts', '120'], ['2026-11-05', 'Data', 'Fabric', '1450'], ['2026-11-09', 'Design', 'Photos', '340'], ['2026-11-12', 'Ops', 'Laptops', '2200'], ['2026-11-15', 'Data', 'Licences', '600'], ['2026-11-20', 'Ops', 'Desks', '800']]
  const t = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Spend test', rows] }, { ref: 'Spend test', action: 'setColumnType', args: ['Cost', 'currency', 'GH₵'] }] })
  assert.notEqual(t.output?.ok, false, JSON.stringify(t).slice(0, 300))
  const card = page.locator('.react-flow__node-table', { hasText: 'Spend test' })
  await card.waitFor()

  // a cell's menu in a column whose values repeat: Chart totals by Team (not offered on a column of one-offs)
  await card.locator('[data-cell="2:2"]').click({ button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  assert.equal(await menu.getByRole('menuitem', { name: /^Chart totals by/ }).count(), 0, 'not for Item')
  await page.keyboard.press('Escape')
  await card.locator('[data-cell="2:1"]').click({ button: 'right' })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: 'Chart totals by Team' }).click()
  // (one chart in this space: its title changes as it counts instead of adding up)
  await page.locator('.react-flow__node-chart', { hasText: 'Cost by Team' }).waitFor()
  const chart = page.locator(`.react-flow__node[data-id="${await page.locator('.react-flow__node-chart', { hasText: 'Cost by Team' }).getAttribute('data-id')}"]`)
  assert.ok(await until(async () => (await chart.locator('path.chart-fill').count()) === 3), 'a bar per team')
  assert.deepEqual(await chart.locator('.chart-label').allTextContents(), ['Design', 'Data', 'Ops'])
  // the axis in the column's money; the tooltip as the table shows it
  assert.ok((await chart.locator('.chart-axis text').allTextContents()).some(s => s.startsWith('GH₵')), 'GH₵ on the axis')
  const hit = chart.locator('rect.chart-hit').nth(1)
  await hit.hover()
  assert.match(await chart.locator('.chart-tip').innerText(), /Data\s+Cost: GH₵ 2,050\.00/)
  assert.match(await chart.innerText(), /total of 6 rows/)

  // averages, then a count of the rows, from its menu
  const chartMenu = async name => {
    await chart.locator('.card-title, header').first().click({ button: 'right' })
    await menu.waitFor()
    await menu.getByRole('menuitem', { name }).click()
  }
  await chartMenu('Add up: averages')
  await hit.hover()
  assert.ok(await until(async () => /Cost: GH₵ 1,025\.00/.test(await chart.locator('.chart-tip').innerText().catch(() => ''))), 'Data averages GH₵ 1,025')
  await chartMenu('Count the rows')
  await hit.hover()
  assert.ok(await until(async () => /Rows: 2/.test(await chart.locator('.chart-tip').innerText().catch(() => ''))), 'Data has 2 rows')
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.type === 'chart' && /\|by=B:count$/.test(c.ref))), 'kept in its ref')

  // a row put in, a row and a column taken out: the chart still counts by Team, every row in it (28 Dec)
  const chartRef = async () => (await api('/api/board')).cards.find(c => c.type === 'chart' && c.id === chartId)?.ref ?? ''
  const chartId = await chart.getAttribute('data-id')
  const grew = await agent('act', { steps: [{ ref: 'Spend test', action: 'addRows', args: [[['2026-11-22', 'Data', 'Cables', '40']]] }, { ref: 'Spend test', action: 'removeRow', args: [1] }] })
  assert.equal(grew.output.ok, true, JSON.stringify(grew).slice(0, 300))
  assert.ok(await until(async () => /count of 6 rows|6 rows/.test(await chart.innerText())), 'six rows: one added, one out')
  await card.locator('[data-cell="1:0"]').click({ button: 'right' })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: 'Delete Date' }).click()
  assert.ok(await until(async () => /\|by=A:count$/.test(await chartRef())), 'still by Team, now column A')
  assert.deepEqual(await chart.locator('.chart-label').allTextContents(), ['Data', 'Design', 'Ops'])

  // sized by its corner: the chart fills it
  await chart.locator('.card-title, header').first().click()
  const before = await chart.locator('.chart-plot svg').boundingBox()
  const corner = await chart.locator('.rz-handle.bottom.right').boundingBox()
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await page.mouse.down()
  await page.mouse.move(corner.x + 160, corner.y + 90, { steps: 8 })
  await page.mouse.up()
  let after
  assert.ok(await until(async () => {
    after = await chart.locator('.chart-plot svg').boundingBox()
    return after.width > before.width + 100 && after.height > before.height + 50
  }), `the chart grows with its card (${JSON.stringify({ before, corner, after, view: page.viewportSize() })})`)

  // Claude sees it as totals by Team, and can make one too
  const seen = (await agent('snapshot')).output.find(c => c.component === 'card' && /by Team/.test(c.label))
  assert.ok(seen, 'Claude sees it by what it adds up')
  const byAgent = await agent('act', { steps: [{ ref: 'Spend test', action: 'makeChart', args: ['', 'pie', 'Team', 'sum'] }] })
  assert.equal(byAgent.output.ok, true, JSON.stringify(byAgent).slice(0, 300))
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.type === 'chart' && /\|pie\|by=A:sum$/.test(c.ref))), 'a pie of totals by Team')

  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})
test('spaces: "the Work space" is the space Work, never a second one; an agent removes an empty space it made, not Main', async () => {
  const before = (await api('/api/board')).spaces.length
  for (const name of ['Work space', 'WORK', 'work-space']) {
    const r = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: [name] }] })
    assert.equal(r.output.ok, false, `${name} is turned back`)
    assert.match(JSON.stringify(r.output), /The space \\"Work\\" is already there: switchSpace/)
  }
  assert.equal((await api('/api/board')).spaces.length, before, 'no space made')
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Workshop notes'] }] })
  assert.equal(made.output.ok, true, 'a name that only starts the same is a new space')
  assert.ok(await until(async () => (await api('/api/board')).spaces.some(s => s.name === 'Workshop notes')))
  const main = await agent('act', { steps: [{ ref: 'Board', action: 'removeSpace', args: ['Main'] }] })
  assert.equal(main.output.ok, false, 'Main stays')
  const gone = await agent('act', { steps: [{ ref: 'Board', action: 'removeSpace', args: ['Workshop notes'] }] })
  assert.equal(gone.output.ok, true)
  assert.ok(await until(async () => !(await api('/api/board')).spaces.some(s => s.name === 'Workshop notes')), 'the empty space is gone')
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})
test('Chart this on a CSV or Excel file: its rows go into a table beside it, and a chart of totals by the column whose values repeat, or a line over dates', async () => {
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['From a file'] }] })
  assert.equal(made.output.ok, true)
  assert.ok(await until(async () => /From a file/.test(await page.getByRole('button', { name: /From a file/ }).first().innerText().catch(() => ''))), 'the new space is shown')
  const file = path.join(T, 'sales.csv')
  fs.writeFileSync(file, 'Order,Region,Amount\n1001,North,"1,200"\n1002,South,300\n1003,North,450\n1004,East,800\n1005,South,700\n')
  const shown = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [file] }] })
  assert.notEqual(shown.output?.ok, false, JSON.stringify(shown).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'sales' }).first()
  await card.waitFor()
  assert.ok(await until(async () => (await card.innerText()).includes('North')), 'the rows show')
  await card.locator('.card-title, header').first().click({ button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: 'Chart this' }).click()
  const chart = page.locator('.react-flow__node-chart', { hasText: 'by Region' })
  await chart.waitFor()
  assert.deepEqual(await chart.locator('.chart-label').allTextContents(), ['North', 'South', 'East'])
  await chart.locator('rect.chart-hit').first().hover()
  assert.match(await chart.locator('.chart-tip').innerText(), /Amount: 1,650/)
  assert.ok(await until(async () => (await page.locator('.react-flow__node-table', { hasText: 'sales' }).count()) === 1), 'its table beside it')

  // an Excel sheet with dates down its first column: every row, as a line
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Day', 'Visits'], ['2026-12-01', 40], ['2026-12-02', 55], ['2026-12-03', 48]]), 'Traffic')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Month', 'Sales'], ['2026-10-01', 7], ['2026-11-01', 9]]), 'Sales')
  const book = path.join(T, 'traffic.xlsx')
  fs.writeFileSync(book, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
  await clearSelection()
  const shownBook = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [book] }] })
  assert.notEqual(shownBook.output?.ok, false, JSON.stringify(shownBook).slice(0, 300))
  const bookCard = page.locator('.react-flow__node-item', { hasText: 'traffic' }).first()
  await bookCard.waitFor()
  assert.ok(await until(async () => (await bookCard.innerText()).includes('Visits'), 12000), 'the sheet shows')
  await bookCard.locator('.card-title, header').first().click({ button: 'right' })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: 'Chart this' }).click()
  const line = page.locator('.react-flow__node-chart', { hasText: 'traffic' })
  await line.waitFor()
  assert.ok(await until(async () => (await line.locator('path.chart-line').count()) === 1), 'a line')
  assert.equal(await line.locator('circle.chart-dot').count(), 3, 'a point a day')
  // its other tab open: that sheet is the one charted (28 Dec)
  await bookCard.getByRole('button', { name: 'Sales', exact: true }).evaluate(b => b.click())
  assert.ok(await until(async () => (await bookCard.innerText()).includes('Month')), 'the other sheet shows')
  // (the view may have gone to the chart just made, the card's header out of it)
  await bookCard.locator('header').first().dispatchEvent('contextmenu', { button: 2, clientX: 600, clientY: 400 })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: 'Chart this' }).click()
  const second = page.locator('.react-flow__node-chart', { hasText: 'traffic, Sales' })
  assert.ok(await until(async () => (await second.locator('circle.chart-dot').count()) === 2, 8000), 'the open sheet, a point a month')
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('a workbook opens on the sheet you left, on the board and full screen, and Ctrl+C copies the cell picked', { skip: inWebKit && "Playwright's WebKit can't read the clipboard" }, async () => {
  await spaceForTest('Sheet place')
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Team', 'Lead'], ['Design', 'Ana']]), 'Teams')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Item', 'Cost'], ['Laptops', 'Quote due Friday']]), 'Costs')
  const book = path.join(T, 'Office plan.xlsx')
  fs.writeFileSync(book, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
  const out = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [book] }] })
  assert.notEqual(out.output?.ok, false, JSON.stringify(out).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'Office plan' })
  await card.getByText('Ana').waitFor()
  await card.getByRole('button', { name: 'Costs', exact: true }).click()
  await card.getByText('Laptops').waitFor()
  await page.reload()
  await card.getByText('Laptops').waitFor()
  assert.equal(await card.getByText('Ana', { exact: true }).count(), 0, 'on the sheet left open')
  await allowClipboard()
  await card.getByText('Quote due Friday').click()
  await page.keyboard.press('Control+c')
  await card.getByText('Copied', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Quote due Friday')
  // clicked somewhere else since: the keys are the board's again
  await page.evaluate(() => navigator.clipboard.writeText('other'))
  await page.mouse.click(EMPTY.x, EMPTY.y)
  await page.keyboard.press('Control+c')
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'other')
  await selectOnly(card)
  await page.keyboard.press('Space')
  await page.locator('.reader').getByText('Laptops').waitFor()
  await page.keyboard.press('Escape')
  await dropTestSpace('Sheet place', [{ ref: 'Office plan', action: 'remove' }])
})

// the stand-in's file written whole, as the VPS gate writes it (a half-written one read by the stand-in mid-sync
// would be another test)
const writeWhole = (file, text) => {
  fs.writeFileSync(file + '.test.tmp', text)
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(file + '.test.tmp', file)
    } catch (e) {
      if (i > 20) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
    }
  }
}
// Something made "on the VPS" by the test: the stand-in's file is read, changed and written back from this process
// while Cockpit's server may still be saving to it (a sticky's place goes up a moment after the sticky). A save that
// read the file before ours and writes after it loses ours, so: wait until the file is quiet, write, and check that
// the change is still there a moment later, else do it again.
const editStandin = async (change, kept) => {
  const file = path.join(data, 'cloud', 'standin', 'space.json')
  for (let i = 0; i < 5; i++) {
    let last = fs.statSync(file).mtimeMs
    for (let quiet = 0; quiet < 1200; ) {
      await page.waitForTimeout(150)
      const m = fs.statSync(file).mtimeMs
      quiet = m === last ? quiet + 150 : 0
      last = m
    }
    const db = JSON.parse(fs.readFileSync(file, 'utf8'))
    change(db)
    writeWhole(file, JSON.stringify(db))
    await page.waitForTimeout(1200)
    if (kept(JSON.parse(fs.readFileSync(file, 'utf8')))) return
  }
  assert.fail('the stand-in kept losing the change')
}

test('the cloud space (an extra): connected, made from the space menu; a note made in it goes up, a table made there comes down, a move goes up', async () => {
  const standin = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(data, 'cloud', 'standin', 'space.json'), 'utf8'))
    } catch {
      return null
    }
  }
  await api('/api/config', { method: 'POST', body: JSON.stringify({ extras: { cloud: true } }) })
  const set = await api('/api/cloud/setup', { method: 'POST', body: JSON.stringify({ host: 'standin' }) })
  assert.equal(set.host, 'standin')
  await page.reload()
  await page.waitForTimeout(800)
  await page.locator('.space-switch').click()
  await page.getByRole('menuitem', { name: 'New cloud space' }).click()
  assert.ok(await until(async () => (await api('/api/board')).spaces.some(s => s.cloud && s.name === 'Cloud')), 'the cloud space, marked')
  await page.waitForTimeout(600)

  // a sticky note made in it goes up
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Cloud note\n\nmade in the cloud space'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  assert.ok(await until(async () => Object.values(standin()?.notes || {}).some(n => n.text.startsWith('Cloud note')), 15000), 'the note is on the VPS')

  // a table made there (Claude on the VPS) comes down, the next time the space is opened
  await editStandin(
    db => {
      db.tables.tvps = { id: 'tvps', rev: 1, updated: new Date().toISOString(), by: 'Claude', title: 'From the VPS', rows: [['Item', 'Cost'], ['Venue', '1200']], meta: { columns: [] } }
      db.layout = { ...db.layout, rev: db.layout.rev + 1, cards: [...db.layout.cards.filter(c => c.id !== 'tvps'), { id: 'tvps', type: 'table', x: 600, y: 80, w: 520, h: 320 }] }
    },
    db => db.tables.tvps && db.layout.cards.some(c => c.id === 'tvps'),
  )
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Cloud'] }] })
  const table = page.locator('.react-flow__node-table', { hasText: 'From the VPS' })
  assert.ok(await until(async () => (await table.count()) === 1, 15000), 'the table is on the board')
  assert.ok(fs.existsSync(path.join(notesDir, 'tables', 'cloud', 'From the VPS.csv')), 'a file here too')

  // (a card moved here going up is checked in test/cloud.test.js)

  // made there (by Claude or Mira) while the space is open and idle: Sync now (the space menu) brings it
  await editStandin(
    db => {
      db.notes.nvps = { id: 'nvps', rev: 1, updated: new Date().toISOString(), by: 'Claude', text: 'From Claude on the VPS\n\nhello' }
    },
    db => !!db.notes.nvps,
  )
  await page.locator('.space-switch').click()
  await page.getByRole('menuitem', { name: 'Sync now with the VPS' }).click()
  const vps = page.locator('.react-flow__node-note', { hasText: 'From Claude on the VPS' })
  assert.ok(await until(async () => (await vps.count()) === 1, 10000), 'Sync now brings it')
  await page.waitForTimeout(500)
  assert.ok(!(await vps.evaluate(el => el.classList.contains('selected') || el.contains(document.activeElement))), 'not selected, no cursor in it')
  // and it stays as it was made there: the card coming in never saves it back (empty, or as yours), and a key pressed
  // meanwhile (a letter: it would have gone into the note) goes nowhere near it
  await page.keyboard.press('x')
  await page.waitForTimeout(3000)
  await page.locator('.space-switch').click()
  await page.getByRole('menuitem', { name: 'Sync now with the VPS' }).click()
  await page.waitForTimeout(2500)
  const kept = standin().notes.nvps
  assert.equal(kept.text, 'From Claude on the VPS\n\nhello', 'its text, unchanged on the VPS')
  assert.equal(kept.by, 'Claude', 'still by Claude')
  assert.equal(kept.rev, 1, 'never saved again')

  // the VPS can't be reached: Sync now says why (it said "Synced with the VPS"), a change after that doesn't say it
  // again, and back online it syncs by itself
  let rounds = 0
  const down = route => (rounds++, route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: "The VPS didn't answer" }) }))
  await page.route('**/api/cloud/sync', down)
  const toast = page.locator('.toast.is-on')
  const syncNow = async () => {
    await page.locator('.space-switch').click()
    await page.getByRole('menuitem', { name: 'Sync now with the VPS' }).click()
  }
  await syncNow()
  await toast.getByText("The VPS didn't answer").waitFor()
  assert.equal(await toast.getByText('Synced with the VPS').count(), 0, 'never both')
  assert.ok(await until(async () => (await toast.count()) === 0, 15000), 'the toast goes')
  const before = rounds
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Made while the VPS was away'] }] })
  assert.ok(await until(async () => rounds > before, 10000), 'the change was tried')
  await page.waitForTimeout(500)
  assert.equal(await toast.getByText("The VPS didn't answer").count(), 0, 'the same trouble is said once')
  await page.unroute('**/api/cloud/sync', down)
  await page.evaluate(() => dispatchEvent(new Event('online')))
  assert.ok(await until(async () => Object.values(standin()?.notes || {}).some(n => n.text.startsWith('Made while the VPS was away')), 10000), 'back online, it goes up by itself')
  await syncNow()
  await toast.getByText('Synced with the VPS').waitFor()

  // the add-on turned off: the space and its cards stay, its mark says syncing is paused, Settings keeps its row to
  // turn it back on (it hid behind a link), and the space menu turns it on in one click
  await api('/api/config', { method: 'POST', body: JSON.stringify({ extras: { cloud: false } }) })
  await page.reload()
  await page.locator('.space-switch').waitFor()
  assert.ok(await until(async () => (await page.locator('.space-switch [aria-label^="Cloud space paused"]').count()) === 1), 'the mark says paused')
  assert.ok(await until(async () => (await page.locator('.react-flow__node-note', { hasText: 'Cloud note' }).count()) === 1), 'its cards stay')
  await page.keyboard.press(',')
  await page.getByRole('button', { name: 'Add-ons', exact: true }).click()
  await page.getByRole('dialog').getByText('Off: your cloud space and its cards stay on the board').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.locator('.space-switch').click()
  assert.equal(await page.getByRole('menuitem', { name: 'Sync now with the VPS' }).count(), 0, 'no Sync now while paused')
  await page.getByRole('menuitem', { name: 'Syncing is paused: turn it on' }).click()
  assert.ok(await until(async () => (await api('/api/config')).extras?.cloud === true), 'on again')
  assert.ok(await until(async () => (await page.locator('.space-switch [aria-label="kept on the VPS too"]').count()) === 1), 'the mark says it syncs')
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('the cloud space carries a page, a shape with an arrow and a draft; the cloud copies edited there come back', async () => {
  const standin = () => JSON.parse(fs.readFileSync(path.join(data, 'cloud', 'standin', 'space.json'), 'utf8'))
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Cloud'] }] })
  await page.waitForTimeout(600)
  const made = await agent('act', {
    steps: [
      { ref: 'Board', action: 'addPage', args: ['Cloud page e2e', '<p>Page words on the PC</p>'] },
      { ref: 'Board', action: 'addDraft', args: [{ to: 'ana@example.com', subject: 'Cloud draft e2e', body: 'Draft words on the PC' }] },
      { ref: 'Board', action: 'drawLayout', args: [{ kind: 'flow', steps: ['Alpha block', 'Beta block'] }] },
    ],
  })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 400))
  const types = () => Object.values(standin().cards || {}).map(c => c.type)
  assert.ok(await until(async () => ['item', 'draft'].every(t => types().includes(t)) && types().filter(t => t === 'shape').length >= 2 && (standin().arrows?.items?.length ?? 0) >= 1, 20000), `all three are on the VPS: ${types()}`)
  const db = standin()
  const find = type => Object.values(db.cards).find(c => c.type === type)
  assert.equal(find('item').card.entry.title, 'Cloud page e2e')
  assert.match(Object.values(find('item').files)[0].text, /Page words on the PC/, 'a page goes up as its words')
  assert.equal(JSON.parse(find('draft').files['draft.json'].text).subject, 'Cloud draft e2e')
  const arrow = db.arrows.items[0]
  assert.ok(db.cards[arrow.from] && db.cards[arrow.to], 'the arrow joins two cards by their cloud ids')

  // each edited on the VPS (its copy changed, a revision up): they come back with Sync now
  const alpha = Object.values(db.cards).find(c => c.type === 'shape' && /Alpha block/.test(c.card.shape.text))
  const edited = new Set()
  await editStandin(
    d => {
      for (const c of Object.values(d.cards)) {
        if (c.type === 'item' && c.card.entry.title === 'Cloud page e2e') Object.assign(c, { rev: c.rev + 1, files: { [Object.keys(c.files)[0]]: { text: '<p>Page words edited on the VPS</p>' } } })
        if (c.type === 'draft' && JSON.parse(c.files['draft.json'].text).subject === 'Cloud draft e2e') Object.assign(c, { rev: c.rev + 1, files: { 'draft.json': { text: JSON.stringify({ ...JSON.parse(c.files['draft.json'].text), body: 'Draft words edited on the VPS' }) } } })
        if (c.id === alpha.id) Object.assign(c, { rev: c.rev + 1, card: { ...c.card, shape: { ...c.card.shape, text: 'Alpha edited on the VPS' } } })
      }
      edited.add(1)
    },
    d => Object.values(d.cards).some(c => c.type === 'item' && /edited on the VPS/.test(Object.values(c.files)[0].text)) && Object.values(d.cards).some(c => c.id === alpha.id && /edited on the VPS/.test(c.card.shape.text)),
  )
  await page.locator('.space-switch').click()
  await page.getByRole('menuitem', { name: 'Sync now with the VPS' }).click()
  assert.ok(await until(async () => (await page.locator('.react-flow__node-shape', { hasText: 'Alpha edited on the VPS' }).count()) === 1, 15000), 'the shape shows its new words')
  const draftFiles = fs.readdirSync(path.join(notesDir, 'messages')).map(f => fs.readFileSync(path.join(notesDir, 'messages', f), 'utf8'))
  assert.ok(draftFiles.some(t => t.includes('Draft words edited on the VPS')), 'the draft file has the new body')
  const entry = (await api('/api/shown')).find(e => e.title === 'Cloud page e2e')
  assert.ok(await until(async () => fs.readFileSync(entry.path, 'utf8').includes('Page words edited on the VPS')), 'the page file has the new words')
  // the arrow is still there, and the cards are not made twice
  assert.equal((await page.locator('.react-flow__edge').count()) >= 1, true)
  assert.equal(Object.values(standin().cards).filter(c => c.type === 'shape').length, types().filter(t => t === 'shape').length)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('the cloud space: a comment and a question written here go up by themselves, a moment later', async () => {
  const standin = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(data, 'cloud', 'standin', 'space.json'), 'utf8'))
    } catch {
      return null
    }
  }
  await api('/api/config', { method: 'POST', body: JSON.stringify({ extras: { cloud: true } }) })
  await api('/api/cloud/setup', { method: 'POST', body: JSON.stringify({ host: 'standin' }) })
  await page.reload()
  await page.waitForTimeout(800)
  if (!(await api('/api/board')).spaces.some(s => s.cloud)) {
    await page.locator('.space-switch').click()
    await page.getByRole('menuitem', { name: 'New cloud space' }).click()
  }
  assert.ok(await until(async () => (await api('/api/board')).spaces.some(s => s.cloud)), 'a cloud space')
  const space = (await api('/api/board')).spaces.find(s => s.cloud)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: [space.name] }] })
  await page.waitForTimeout(600)
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Talk about this\n\non the VPS'] }] })
  assert.ok(await until(async () => Object.values(standin()?.notes || {}).some(n => n.text.startsWith('Talk about this')), 15000), 'the note is on the VPS')
  const card = (await api('/api/board')).cards.find(c => c.space === space.id && c.type === 'note' && fs.readFileSync(path.join(notesDir, c.ref), 'utf8').startsWith('Talk about this'))
  // (past the rounds the new note itself set off, so only the comment can set off the next one)
  await page.waitForTimeout(6000)
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card: card.id, text: 'Sent without touching a card' }) })
  assert.ok(await until(async () => Object.values(standin()?.threads || {}).some(t => t.comments.some(c => c.text === 'Sent without touching a card')), 10000), 'the comment went up by itself')
  await page.waitForTimeout(4000)
  await api('/api/questions', { method: 'POST', body: JSON.stringify({ question: 'Does a question go up by itself?', space: space.id, by: 'Claude' }) })
  assert.ok(await until(async () => (standin()?.questions || []).some(q => q.question === 'Does a question go up by itself?'), 10000), 'the question went up by itself')
  // (off the board again: later tests have cards and questions of their own)
  await agent('act', { steps: [{ ref: 'Talk about this', action: 'remove' }] })
  for (const q of (await api('/api/questions')).filter(q => q.question === 'Does a question go up by itself?')) await api(`/api/questions/${q.id}/remove`, { method: 'POST' })
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('a save refused while another window added a card never goes again without that card', async () => {
  await clearSelection()
  await page.waitForTimeout(1500)
  // (this page doesn't take the other's change up on its own first: its own save meets it)
  const late = route => route.abort()
  await page.route('**/api/board?sync=1', late)
  const sent = []
  const note = r => r.method() === 'PUT' && new URL(r.url()).pathname === '/api/board' && sent.push(r.postDataJSON())
  page.on('request', note)
  try {
    fs.writeFileSync(path.join(notesDir, 'stickies', 'from-elsewhere.md'), 'Added elsewhere\n')
    const was = await api('/api/board')
    const added = { id: 'from-elsewhere', type: 'note', ref: 'stickies/from-elsewhere.md', x: 2600, y: 2600, w: 300, h: 280 }
    const put = await api('/api/board', { method: 'PUT', body: JSON.stringify({ ...was, cards: [...was.cards, added], baseRev: was.rev }) })
    assert.ok(put.ok, JSON.stringify(put).slice(0, 200))
    const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Added here\n'] }] })
    assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
    await page.waitForTimeout(3000)
    const after = sent.filter(b => b.baseRev > was.rev)
    assert.ok(after.length >= 1, `it saved again on their version (${sent.map(b => b.baseRev)} after ${was.rev})`)
    assert.deepEqual(after.filter(b => !b.cards.some(c => c.id === added.id)).length, 0, `no save on their version leaves their card out (${after.length} sent)`)
    assert.ok((await api('/api/board')).cards.some(c => c.id === added.id), 'and it is on the board')
  } finally {
    page.off('request', note)
    await page.unroute('**/api/board?sync=1', late)
  }
})

test("the cloud space: a note's colour, and a fold, made on the VPS show on the board", async () => {
  const standin = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(data, 'cloud', 'standin', 'space.json'), 'utf8'))
    } catch {
      return null
    }
  }
  await api('/api/config', { method: 'POST', body: JSON.stringify({ extras: { cloud: true } }) })
  await api('/api/cloud/setup', { method: 'POST', body: JSON.stringify({ host: 'standin' }) })
  await page.reload()
  await page.waitForTimeout(800)
  if (!(await api('/api/board')).spaces.some(s => s.cloud)) {
    await page.locator('.space-switch').click()
    await page.getByRole('menuitem', { name: 'New cloud space' }).click()
  }
  assert.ok(await until(async () => (await api('/api/board')).spaces.some(s => s.cloud)), 'a cloud space')
  const space = (await api('/api/board')).spaces.find(s => s.cloud)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: [space.name] }] })
  await page.waitForTimeout(600)
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Paint me\n\nand fold me'] }] })
  const id = () => Object.values(standin()?.notes || {}).find(n => n.text.startsWith('Paint me'))?.id
  assert.ok(await until(async () => standin()?.layout.cards.some(c => c.id === id()), 15000), 'the note is on the VPS')
  const card = async () => (await api('/api/board')).cards.find(c => c.space === space.id && c.type === 'note' && fs.readFileSync(path.join(notesDir, c.ref), 'utf8').startsWith('Paint me'))
  await page.waitForTimeout(6000)
  const change = async (folded, color) => {
    const nid = id()
    await editStandin(
      db => {
        db.notes[nid] = { ...db.notes[nid], rev: db.notes[nid].rev + 1, color, by: 'Claude (VPS)' }
        db.layout = { ...db.layout, rev: db.layout.rev + 1, cards: db.layout.cards.map(c => (c.id === nid ? { ...c, folded, color } : c)) }
      },
      db => db.notes[nid].color === color && !!db.layout.cards.find(c => c.id === nid)?.folded === folded,
    )
    await page.locator('.space-switch').click()
    await page.getByRole('menuitem', { name: 'Sync now with the VPS' }).click()
  }
  await change(true, 'pink')
  assert.ok(await until(async () => { const c = await card(); return c.folded === true && c.color === 'pink' }, 10000), `folded and pink: ${JSON.stringify(await card())}`)
  // and it isn't sent back as it was
  await page.waitForTimeout(5000)
  assert.equal(standin().layout.cards.find(c => c.id === id()).folded, true)
  await change(false, 'green')
  assert.ok(await until(async () => { const c = await card(); return !c.folded && c.color === 'green' }, 10000), `opened and green: ${JSON.stringify(await card())}`)
  assert.ok((await height(note('Paint me'))) > 100, 'open on screen')
  // a colour alone is kept by the board too
  await page.waitForTimeout(5000)
  await change(false, 'orange')
  assert.ok(await until(async () => (await card()).color === 'orange', 10000), `orange: ${JSON.stringify(await card())}`)
  // (off the board again: later tests have cards and questions of their own)
  await agent('act', { steps: [{ ref: 'Paint me', action: 'remove' }] })
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('the cloud space: a move made on the VPS is saved in the board, not only shown', async () => {
  const standin = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(data, 'cloud', 'standin', 'space.json'), 'utf8'))
    } catch {
      return null
    }
  }
  await api('/api/config', { method: 'POST', body: JSON.stringify({ extras: { cloud: true } }) })
  await api('/api/cloud/setup', { method: 'POST', body: JSON.stringify({ host: 'standin' }) })
  await page.reload()
  await page.waitForTimeout(800)
  if (!(await api('/api/board')).spaces.some(s => s.cloud)) {
    await page.locator('.space-switch').click()
    await page.getByRole('menuitem', { name: 'New cloud space' }).click()
  }
  assert.ok(await until(async () => (await api('/api/board')).spaces.some(s => s.cloud)), 'a cloud space')
  const space = (await api('/api/board')).spaces.find(s => s.cloud)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: [space.name] }] })
  await page.waitForTimeout(600)
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Move me\n\nfrom there'] }] })
  const id = () => Object.values(standin()?.notes || {}).find(n => n.text.startsWith('Move me'))?.id
  assert.ok(await until(async () => standin()?.layout.cards.some(c => c.id === id()), 15000), 'the note is on the VPS')
  const card = async () => (await api('/api/board')).cards.find(c => c.space === space.id && c.type === 'note' && fs.readFileSync(path.join(notesDir, c.ref), 'utf8').startsWith('Move me'))
  await page.waitForTimeout(6000)
  const wantX = standin().layout.cards.find(c => c.id === id()).x + 240
  await editStandin(
    db => (db.layout = { ...db.layout, rev: db.layout.rev + 1, cards: db.layout.cards.map(c => (c.id === id() ? { ...c, x: wantX } : c)) }),
    db => db.layout.cards.find(c => c.id === id())?.x === wantX,
  )
  await page.locator('.space-switch').click()
  await page.getByRole('menuitem', { name: 'Sync now with the VPS' }).click()
  assert.ok(await until(async () => (await card()).x === wantX, 10000), `the board keeps the new place: ${(await card()).x}, ${wantX}`)
  // (off the board again: later tests have cards and questions of their own)
  await agent('act', { steps: [{ ref: 'Move me', action: 'remove' }] })
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('a PowerPoint deck: Slides and Text at the top; with nothing to draw its slides, it says why and shows the text', async () => {
  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  zip.file('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Quarter review</a:t></a:r></a:p><a:p><a:r><a:t>Revenue up</a:t></a:r></a:p></p:sld>')
  const deck = path.join(T, 'Quarter review.pptx')
  fs.writeFileSync(deck, await zip.generateAsync({ type: 'nodebuffer' }))
  await clearSelection()
  const shown = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [deck] }] })
  assert.notEqual(shown.output?.ok, false, JSON.stringify(shown).slice(0, 300))
  const card = page.locator('.react-flow__node', { hasText: 'Quarter review.pptx' }).first()
  await card.getByRole('tab', { name: 'Slides' }).waitFor({ timeout: 10000 })
  await card.getByText('needs PowerPoint or LibreOffice').waitFor({ timeout: 10000 })
  assert.equal(await card.getByRole('tab', { name: 'Text' }).getAttribute('aria-selected'), 'true', 'on the text')
  await card.getByText('Revenue up').waitFor()
  // (into view whole: the board leaves the view be for 4 s after a click, and a card mostly in view where it is)
  await agent('act', { steps: [{ ref: 'Quarter review.pptx', action: 'focus' }] })
  await viewStill()
  // Slides again: still the reason, not an empty frame
  await card.getByRole('tab', { name: 'Slides' }).click()
  await card.getByText('needs PowerPoint or LibreOffice').waitFor()
  assert.equal(await card.locator('iframe').count(), 0)
  await card.click({ button: 'right', position: { x: 60, y: 14 } })
  await page.getByRole('menuitem', { name: /^Remove from board/ }).click()
})

test('Claude reads a Word file on the board as text, and can open a space it sees nothing in', async () => {
  // a Word file: Claude's own tools can't open one, so its card's read() gives the text
  const JSZip = (await import('jszip')).default
  const docx = new JSZip()
  docx.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  docx.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  docx.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Invoices are paid within 30 days.</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Late fees: </w:t></w:r><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>2% a month, highlighted in Word.</w:t></w:r></w:p></w:body></w:document>')
  const file = path.join(T, 'Contract.docx')
  fs.writeFileSync(file, await docx.generateAsync({ type: 'nodebuffer' }))
  await clearSelection()
  const shown = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [file] }] })
  assert.notEqual(shown.output?.ok, false, JSON.stringify(shown).slice(0, 300))
  let said = ''
  const read = async () => {
    said = JSON.stringify((await agent('act', { steps: [{ ref: 'Contract.docx', action: 'read' }] })).output)
    return /paid within 30 days/.test(said)
  }
  // (the first Word file read loads its reader cold: slow on a busy machine)
  assert.ok(await until(read, 30000), `its text comes back: ${said.slice(0, 400)}`)
  const card = page.locator('.react-flow__node', { hasText: 'Contract.docx' }).first()
  // (earlier tests can leave the board zoomed far out, where the bar's buttons are a few pixels wide and a click on Done
  // landed on Back beside it (macOS CI): the card brought into view first)
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Contract.docx']] }] })
  await page.waitForTimeout(400)

  // Claude marks what matters in it: lit up where it is; a passage that isn't there is said
  const markedOf = async () => page.evaluate(() => (typeof CSS !== 'undefined' && CSS.highlights?.get('cockpit-mark')?.size) || 0)
  const twoMarks = await agent('act', { steps: [{ ref: 'Contract.docx', action: 'markText', args: [[{ text: 'Invoices are paid within 30 days.', note: 'When you get paid' }, { text: 'A clause that is not in it at all' }]] }] })
  assert.equal(twoMarks.output?.ok, false, 'a passage not found fails the step')
  assert.match(JSON.stringify(twoMarks.output), /Marked 1 of 2.*not in it at all/, JSON.stringify(twoMarks.output).slice(0, 400))
  assert.ok(await until(async () => (await markedOf()) === 1), 'one passage lit up')
  // what was highlighted in Word itself shows on the card too, in its colour
  assert.ok(await until(async () => (await card.locator('mark.wh-yellow').innerText().catch(() => '')).includes('2% a month')), "Word's own highlight on the card")
  await featureShot('word-highlights-on-card')
  // walked through: the file opens full screen, the note beside the passage says where and why, Done ends it and
  // takes the person back to the board
  const walked = await agent('act', { steps: [{ ref: 'Contract.docx', action: 'markText', args: [[{ text: 'invoices are PAID   within 30 days', note: 'When you get paid' }], true] }] })
  assert.notEqual(walked.output?.ok, false, `case and spaces needn't match: ${JSON.stringify(walked.output).slice(0, 300)}`)
  // (its panel stays in one place at every passage, it used to sit beside each one and move, 13 Dec: in the margin
  // right of the page, clear of the words, or at the bottom centre when there's no margin, 15 Dec)
  const guide = page.locator('.doc-guide.is-bar')
  assert.ok(await until(async () => /1 of 1[\s\S]*When you get paid/.test(await guide.innerText().catch(() => ''))), `full screen, with the note: ${await guide.innerText().catch(() => '')}`)
  const where = () => guide.evaluate(el => { const r = el.getBoundingClientRect(); const p = document.querySelector('.reader .reader-page').getBoundingClientRect(); return { docked: el.classList.contains('is-docked'), clear: r.left >= p.right, below: innerHeight - r.bottom, off: Math.abs(r.left + r.width / 2 - innerWidth / 2), fixed: getComputedStyle(el).position } })
  const docked = await where()
  assert.ok(docked.fixed === 'fixed' && docked.docked && docked.clear, `in the margin, clear of the page: ${JSON.stringify(docked)}`)
  await page.setViewportSize({ width: 700, height: 900 })
  assert.ok(await until(async () => { const b = await where(); return !b.docked && b.below >= 0 && b.below < 60 && b.off < 4 }), `no margin: at the bottom centre: ${JSON.stringify(await where())}`)
  await page.setViewportSize({ width: 1400, height: 900 })
  // (the card under full screen keeps it lit too: the one asked about is in full screen)
  assert.ok(await page.evaluate(() => [...(CSS.highlights?.get('cockpit-mark-now') || [])].some(r => r.startContainer.parentElement?.closest('.reader'))), 'the passage shown now, lit up more')
  await guide.getByRole('button', { name: 'Done' }).click()
  assert.ok(await until(async () => (await page.locator('.reader').count()) === 0), 'Done closes full screen')
  const start = card.locator('.doc-marks-start')
  assert.ok(await until(async () => /1 marked · Walk through/.test(await start.innerText().catch(() => ''))), `the person can start it again from the card: ${await start.innerText().catch(e => e.message)}`)
  // from the card: full screen again, and Esc closes it
  await start.getByRole('button').click()
  assert.ok(await until(async () => /1 of 1/.test(await guide.innerText().catch(() => ''))), 'the card starts it again, full screen')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.reader').count()) === 0), 'Esc closes it')
  await agent('act', { steps: [{ ref: 'Contract.docx', action: 'clearMarks' }] })
  assert.ok(await until(async () => (await markedOf()) === 0 && (await start.count()) === 0), 'clearMarks takes them off')
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  // taken off by Claude, with the person's Allow (a right-click by a spot missed the card on the board the tests before
  // leave full, after 60 cards: CI)
  const takeOff = async title => {
    const gone = agent('act', { steps: [{ ref: title, action: 'remove' }] })
    const allow = page.getByRole('button', { name: 'Allow', exact: true })
    await Promise.race([gone, allow.first().waitFor({ timeout: 10000 }).then(() => allow.last().click())]).catch(() => {})
    assert.notEqual((await gone).output?.ok, false, `${title} taken off`)
    assert.ok(await until(async () => (await page.locator('.react-flow__node', { hasText: title }).count()) === 0), `${title} gone from the board`)
  }
  await takeOff('Contract.docx')

  // a PDF: pdf.js draws it once it's marked, its words found and lit (the browser's own viewer can't be marked);
  // read() gives its words page by page, and a walk-through goes to a passage on page 2
  const pdfLines = ['Supplier agreement', 'Payment is due within 45 days of the invoice date.', 'Late payments carry interest of 2% a month.']
  for (let i = 0; i < 45; i++) pdfLines.push(`Clause ${i + 10}: standard terms apply.`)
  pdfLines.push('The buyer must give feedback within 10 working days.')
  const pdfFile = path.join(T, 'Agreement.pdf')
  fs.writeFileSync(pdfFile, makePdf(pdfLines))
  const pdfShown = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [pdfFile] }] })
  assert.notEqual(pdfShown.output?.ok, false, JSON.stringify(pdfShown).slice(0, 300))
  let pdfSaid = ''
  assert.ok(await until(async () => {
    pdfSaid = JSON.stringify((await agent('act', { steps: [{ ref: 'Agreement.pdf', action: 'read' }] })).output)
    return /## Page 2.*feedback within 10 working days/.test(pdfSaid)
  }, 15000), `its words, page by page: ${pdfSaid.slice(0, 400)}`)
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Agreement.pdf']] }] })
  const pdfWalk = await agent('act', { steps: [{ ref: 'Agreement.pdf', action: 'markText', args: [[{ text: 'Late payments carry interest of 2% a month.', note: 'About 27% a year' }, { text: 'The buyer must give feedback within 10 working days.', note: 'On page 2' }, { text: 'Not in this agreement at all' }], true] }] })
  assert.match(JSON.stringify(pdfWalk.output), /Marked 2 of 3.*Not in this agreement/, `two found, one said missing: ${JSON.stringify(pdfWalk.output).slice(0, 400)}`)
  assert.ok(await until(async () => /1 of 3[\s\S]*About 27% a year/.test(await guide.innerText().catch(() => ''))), 'full screen, at the first')
  assert.ok(await page.evaluate(() => [...(CSS.highlights?.get('cockpit-mark-now') || [])].some(r => r.startContainer.parentElement?.closest('.reader .textLayer'))), 'lit up in the PDF itself')
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => /2 of 3[\s\S]*On page 2/.test(await guide.innerText().catch(() => ''))), 'the next, on page 2')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.reader').count()) === 0), 'Esc closes it')
  await agent('act', { steps: [{ ref: 'Agreement.pdf', action: 'clearMarks' }] })
  const pdfCard = page.locator('.react-flow__node', { hasText: 'Agreement.pdf' }).first()
  assert.ok(await until(async () => (await pdfCard.locator('iframe').count()) === 1), 'unmarked, the browser viewer again')
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  await takeOff('Agreement.pdf')

  // a space with nothing shared in it isn't listed to Claude, but it can still show it when the user names it
  const there = await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Work'] }] })
  assert.match(JSON.stringify(there.output), /Nothing in it is shared with you yet/)
  await page.getByRole('button', { name: /^Board: Work/ }).waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.getByRole('button', { name: /^Board: Main/ }).waitFor()
})

// (a PDF printed by Edge itself, so its fonts are real ones: Georgia, justified, as an order form is set)
test("a mark on a PDF starts at its first letter, however far along a justified line (20 Dec: one letter late)", { skip: inWebKit || process.platform === 'linux' }, async () => {
  await spaceForTest('PDF marks e2e')
  const css = `@page { size: A4; margin: 22mm 20mm } body { margin: 0; font: 10.5pt/1.5 Georgia, serif } p { margin: 0 0 8px; text-align: justify }`
  const lead = ['Fieldline ("Fieldline") will tell the Customer\'s ', "It's the Customer's own duty, not the vendor's, to tell its "]
  const maker = await browser.newPage({ viewport: { width: Math.round((170 / 25.4) * 96), height: 900 } })
  await maker.setContent(`<!doctype html><style>${css}</style>${lead.map((l, i) => `<p>${l}<span>account manager ${i}</span> or through the support portal is not a valid notice under this Order Form.</p>`).join('')}`)
  const file = path.join(T, 'Order form marks.pdf')
  await maker.pdf({ path: file, preferCSSPageSize: true })
  await maker.emulateMedia({ media: 'print' })
  // where each marked passage starts in the page as printed, in CSS pixels from the paper's left edge
  const printed = await maker.evaluate(() => [...document.querySelectorAll('span')].map(e => (20 / 25.4) * 96 + e.getBoundingClientRect().left))
  await maker.close()
  await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [file] }] })
  await page.locator('.react-flow__node', { hasText: 'Order form marks.pdf' }).waitFor()
  const out = await agent('act', { steps: [{ ref: 'Order form marks.pdf', action: 'markText', args: [lead.map((_, i) => ({ text: `account manager ${i}` })), true] }] })
  assert.match(JSON.stringify(out.output), /Marked all 2/)
  const off = () =>
    page.evaluate(printed => {
      const paper = document.querySelector('.reader .pdf-page')?.getBoundingClientRect()
      if (!paper) return []
      const marks = [...CSS.highlights.get('cockpit-mark'), ...CSS.highlights.get('cockpit-mark-now')].filter(r => r.startContainer.parentElement?.closest('.reader'))
      return marks.map(r => Math.abs(r.getClientRects()[0].left - paper.left - (printed[Number(r.toString().at(-1))] * paper.width) / ((210 / 25.4) * 96)))
    }, printed)
  let worst = []
  assert.ok(await until(async () => (worst = await off()).length >= 2 && worst.every(d => d < 2), 15000), `each mark starts where its first letter is drawn, within 2 px: ${worst}`)
  await page.keyboard.press('Escape')
  // in a font this PC lacks, the words are left as they were laid out
  const odd = path.join(T, 'Odd font.pdf')
  fs.writeFileSync(odd, Buffer.from(makePdf(['Payment is due within 45 days of the invoice date.']).toString('latin1').replace('/Helvetica', '/Nosuchfnt'), 'latin1'))
  await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [odd] }] })
  await page.locator('.react-flow__node', { hasText: 'Odd font.pdf' }).waitFor()
  await agent('act', { steps: [{ ref: 'Odd font.pdf', action: 'markText', args: [[{ text: 'within 45 days' }], true] }] })
  await page.locator('.reader .textLayer span', { hasText: 'within 45 days' }).waitFor()
  await page.waitForTimeout(1500) // (the page is drawn, and its fonts looked at, after its words)
  assert.equal(await page.locator('.reader .textLayer span[data-own], .reader .textLayer span[style*="word-spacing"]').count(), 0, 'left as laid out')
  await page.keyboard.press('Escape')
  await dropTestSpace('PDF marks e2e', [])
})

test('a file copied in Explorer (Ctrl+C), pasted on the board: a card of the real file, from the path the server reads off the clipboard', async t => {
  // (Playwright's WebKit can't stand in for the server's answer here)
  if (inWebKit) return t.skip('page.route')
  const file = path.join(T, 'Copied in Explorer.md')
  fs.writeFileSync(file, '# Copied in Explorer\n\nthe real file\n')
  await page.route('**/api/clipboard/files', route => route.fulfill({ json: { paths: [file] } }))
  await clearSelection()
  await page.mouse.move(700, 450)
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['bytes only'], 'Copied in Explorer.md', { type: 'text/markdown' }))
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
  })
  const card = page.locator('.react-flow__node', { hasText: 'Copied in Explorer.md' }).first()
  await card.waitFor({ timeout: 8000 })
  const entry = (await api('/api/shown')).find(e => e.title === 'Copied in Explorer.md')
  assert.equal(path.resolve(entry.path), path.resolve(file), 'the real file, not a copy')
  await page.unroute('**/api/clipboard/files')
  await card.click({ button: 'right', position: { x: 60, y: 14 } })
  await page.getByRole('menuitem', { name: /^Remove from board/ }).click()
})

test("Settings > Agents > Other agents: only the agents on this computer; Connect puts Cockpit's board tools in that agent's own config; Activity on its own page", async () => {
  // Cursor "installed" (its folder is there) in the test's home, with a server of its own already
  const cursor = path.join(home, '.cursor', 'mcp.json')
  fs.mkdirSync(path.dirname(cursor), { recursive: true })
  fs.writeFileSync(cursor, JSON.stringify({ mcpServers: { github: { command: 'npx' } } }))
  await clearSelection()
  await page.getByRole('button', { name: /^Settings/ }).click()
  const dialog = page.getByRole('dialog')
  // one Agents tab: the other agents are folded under it
  await dialog.getByRole('button', { name: 'Agents', exact: true }).click()
  await dialog.getByRole('button', { name: /^Other agents/ }).click()
  await dialog.getByText(/^Agents on this /).waitFor()
  const row = dialog.locator('li', { hasText: 'Cursor' })
  await row.getByText(/Not connected/).waitFor()
  // Codex (and the ChatGPT app, which shares its settings) isn't installed here: not listed at all
  assert.equal(await dialog.locator('li', { hasText: 'Codex and ChatGPT' }).count(), 0, 'only installed agents listed')
  await row.getByRole('button', { name: 'Connect' }).click()
  await row.getByText('Connected', { exact: true }).waitFor()
  const j = JSON.parse(fs.readFileSync(cursor, 'utf8'))
  assert.ok(j.mcpServers.github && j.mcpServers.cockpit, 'Cockpit added, the other server kept')
  await row.getByRole('button', { name: 'Disconnect' }).click()
  await row.getByText(/Not connected/).waitFor()
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(cursor, 'utf8')).mcpServers), ['github'])
  // what agents looked at has a page of its own now, in plain words: a step that failed says so, with why
  await agent('act', { steps: [{ ref: 'No such card here', action: 'read' }] })
  await dialog.getByRole('button', { name: 'Activity', exact: true }).click()
  await dialog.getByText('What your agents looked at and did on the board, newest first.').waitFor()
  const activity = dialog.getByRole('list', { name: 'Activity' })
  await activity.getByText(/Stopped at "read No such card here": /).first().waitFor()
  assert.doesNotMatch(await activity.innerText(), /did: |addRows on|setCell on/, 'no raw action names')
  await page.keyboard.press('Escape')
})

test('the orb: a message folds the line away and the answer shows beside the orb; a follow-up, Tab to the other agent, Stop, selected cards, past chats; only the page starts one', async () => {
  // (the agents are stand-ins: COCKPIT_FAKE_AGENTS)
  await orbAside(false)
  await page.keyboard.press('Escape')
  await api('/api/config', { method: 'POST', body: JSON.stringify({ chat: { agent: 'codex' } }) })
  const orb = page.locator('button.orb')
  const whisper = page.locator('.orb-whisper')
  const box = page.getByRole('textbox', { name: /^Message to / })
  const say = async (text, { tab = false } = {}) => {
    if (!(await box.isVisible())) await orb.click()
    await box.fill(text)
    if (tab) await box.press('Tab')
    await box.press('Enter')
  }

  await say('line up the notes')
  assert.ok(await until(async () => !(await box.isVisible())), 'sent: the line folds back into the orb')
  await whisper.getByText('You said: line up the notes').waitFor()
  assert.equal(await whisper.locator('.is-live').count(), 0, 'folded, its words never stream beside the orb')

  // a follow-up in the same chat
  await say('and tidy them')
  await whisper.getByText('You said: and tidy them').waitFor()

  // Tab: this one message to Claude, who is told what came before
  await say('your view?', { tab: true })
  await whisper.getByText(/I was told what came before/).waitFor()

  // a long one: what it's doing shows beside the orb, and ■ stops it
  await say('work slowly')
  await whisper.getByText(/^Codex is /).waitFor()
  await whisper.getByRole('button', { name: 'Stop' }).click()
  await orb.click()
  await page.locator('.orb-panel').getByText('Stopped', { exact: true }).waitFor()
  // Tab's pick stays through a click on the board and back to the orb (it was going back to the one in Settings)
  const pickedWho = page.locator('.orb-who')
  assert.equal(await pickedWho.textContent(), 'Codex')
  await box.press('Tab')
  assert.ok(await until(async () => (await pickedWho.textContent()) === 'Claude'), 'Tab picks Claude')
  // (on the board, away from the panel, wherever the orb sits)
  const pb = await page.locator('.orb-panel').boundingBox()
  const vw = page.viewportSize()
  await page.mouse.click(pb.x > vw.width / 2 ? 120 : vw.width - 120, vw.height / 2)
  assert.ok(await until(async () => !(await box.isVisible())), 'a click on the board folds the line')
  await orb.click()
  await box.waitFor()
  await page.waitForTimeout(400)
  assert.equal(await pickedWho.textContent(), 'Claude', 'back at the orb, Claude is still the one picked')
  await box.fill('one more')
  await box.press('Enter')
  await whisper.getByText(/You said: one more/).waitFor()
  // sent: the next message goes to the usual one again
  await orb.click()
  await box.waitFor()
  assert.ok(await until(async () => (await pickedWho.textContent()) === 'Codex'), 'after sending, back to the one in Settings')
  // a long chat (five messages now) offers to clear itself away at its end
  const clear = page.locator('.orb-panel').getByRole('button', { name: 'Clear the chat' })
  await clear.waitFor({ timeout: 15000 })
  await clear.click()
  assert.ok(await until(async () => (await page.locator('.orb-panel .orb-turn').count()) === 0), 'cleared: an empty chat')
  await page.keyboard.press('Escape')

  // cards selected on the board: the message is about them
  await clearSelection()
  // (a note of its own, made in view: what's on the board by now depends on the tests before)
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Orb question'] }] })
  await note('Orb question').waitFor()
  await note('Orb question').click({ position: { x: 30, y: 8 } })
  assert.ok(await until(async () => (await page.locator('.react-flow__node-note.selected', { hasText: 'Orb question' }).count()) > 0), 'the note is selected')
  // (the chips come from what Claude sees selected, which follows the board a beat later)
  assert.ok(await until(async () => JSON.stringify((await agent('snapshot')).output?.find?.(c => c.component === 'board')?.value?.selected || []).includes('Orb question')), 'Claude sees it selected')
  await orb.click()
  await page.locator('.orb-about').waitFor()
  assert.equal(await page.locator('.orb-chip', { hasText: 'Orb question' }).count(), 1, `the selected card shows as a chip (chips: ${await page.locator('.orb-chip').allInnerTexts()})`)
  // Tab after the box has lost focus (a click on the panel's words, then off): still the next agent, never the board's cards
  const who = page.locator('.orb-who')
  const before = await who.textContent()
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('Tab')
  await page.waitForFunction(b => document.querySelector('.orb-who')?.textContent !== b, before, { timeout: 2000 }).catch(() => {})
  assert.notEqual(await who.textContent(), before, 'Tab switched the agent though the box had lost focus')
  assert.ok(await box.evaluate(el => el === document.activeElement), 'and the box has focus again')
  assert.equal(await page.locator('.react-flow__node-note.selected', { hasText: 'Orb question' }).count(), 1, "the board's selection stayed put")
  await page.keyboard.press('Shift+Tab')
  await page.waitForFunction(b => document.querySelector('.orb-who')?.textContent === b, before, { timeout: 2000 }).catch(() => {})
  assert.equal(await who.textContent(), before, 'Shift+Tab goes back')
  await page.locator('.orb-chip-name').first().click()
  assert.ok(await box.evaluate(el => el === document.activeElement), "a click on the panel's words keeps you typing")
  await box.fill('what is this')
  await box.press('Enter')
  // (the stand-in repeats what it was told: the cards come first)
  await whisper.getByText(/the card the user selected on the board: [\s\S]*what is this/).waitFor()
  await orb.click()
  assert.ok(await page.locator('.orb-you-about').first().isVisible(), 'the conversation says which cards it was about')
  await page.keyboard.press('Escape')

  // past chats, from the orb's menu
  await orb.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Past chats' }).hover()
  await page.getByRole('menuitem', { name: /line up the notes/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // only Cockpit's own window starts a chat (not a tool an agent runs)
  const refused = await api('/api/chats', { method: 'POST', body: JSON.stringify({ agent: 'codex', text: 'x' }) })
  assert.match(refused.error || '', /Only Cockpit's own window/)
  await api('/api/config', { method: 'POST', body: JSON.stringify({ chat: { agent: 'claude' } }) })
  await orbAside(true)
})

test("the orb: a message whose turn failed goes again with one press, about the same card, and what is half typed stays in the line", async () => {
  await orbAside(false)
  await page.keyboard.press('Escape')
  await spaceForTest('Orb again e2e')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Orb again card'] }] })
  await note('Orb again card').click({ position: { x: 30, y: 8 } })
  assert.ok(await until(async () => JSON.stringify((await agent('snapshot')).output?.find?.(c => c.component === 'board')?.value?.selected || []).includes('Orb again card')), 'the note is selected')
  const orb = page.locator('button.orb')
  const box = page.getByRole('textbox', { name: /^Message to / })
  const panel = page.locator('.orb-panel')
  await orb.click()
  await panel.locator('.orb-chip', { hasText: 'Orb again card' }).waitFor()
  await box.fill('trip up on this')
  await box.press('Enter')
  await page.locator('.orb-whisper').getByText(/The agent stopped with an error/).waitFor()
  await orb.click()
  const again = panel.getByRole('button', { name: 'Send again' })
  await again.waitFor()
  await box.fill('half typed')
  await again.click()
  await page.locator('.orb-whisper').getByText(/trip up on this/).waitFor()
  await orb.click()
  assert.equal(await box.inputValue(), 'half typed', 'the line keeps what was typed')
  const sent = panel.locator('.orb-you', { hasText: 'trip up on this' })
  assert.equal(await sent.count(), 2, 'sent once more, once')
  assert.match(await sent.first().innerText(), /About "Orb again card/, 'about the same card')
  assert.equal(await again.count(), 0, 'only under a message that failed last')
  await box.fill('')
  await page.keyboard.press('Escape')
  await dropTestSpace('Orb again e2e', [])
})

test("the orb's answers keep their shape: a table shows as one in the conversation and as words beside the orb; Copy, and Put on the board makes it a sticky note", async () => {
  await orbAside(false)
  await page.keyboard.press('Escape')
  await allowClipboard()
  const orb = page.locator('button.orb')
  const box = page.getByRole('textbox', { name: /^Message to / })
  const panel = page.locator('.orb-panel')
  // in a space of its own: a chat of its own
  const go = async name => {
    const r = await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: [name] }] })
    if (r.output?.ok === false) await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: [name] }] })
    await page.waitForTimeout(400)
  }
  await go('Orb answers')
  await orb.click()
  await box.fill('make a table of the cards')
  await box.press('Enter')
  // beside the orb: the table's cells as words, never its pipes
  const whisper = page.locator('.orb-whisper')
  await whisper.getByText(/Plan · 3/).waitFor()
  assert.doesNotMatch(await whisper.innerText(), /\|/, 'no pipes beside the orb')
  // in the conversation: a real table, with Copy and Put on the board under it
  await orb.click()
  await panel.locator('.orb-md table').waitFor()
  assert.deepEqual(await panel.locator('.orb-md table th').allInnerTexts(), ['Name', 'Size'])
  // one answer, one row of buttons
  assert.equal(await panel.getByRole('button', { name: 'Copy', exact: true }).count(), 1)
  await panel.getByRole('button', { name: 'Copy', exact: true }).click()
  const toast = text => page.getByRole('status').filter({ hasText: text }).first()
  if (inWebKit) await toast(/Copied the answer|The browser blocked copying/).waitFor()
  else {
    await toast('Copied the answer').waitFor()
    assert.equal(await (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n"), 'Two cards:\n\n| Name | Size |\n|---|---|\n| Plan | 3 |\n| Notes | 12 |\n', 'its Markdown is on the clipboard')
  }
  await panel.getByRole('button', { name: 'Put on the board' }).click()
  await toast('Put on the board').waitFor()
  await page.keyboard.press('Escape')
  const sticky = page.locator('.react-flow__node-note', { hasText: 'Two cards' }).first()
  await sticky.waitFor()
  await sticky.locator('table').waitFor({ timeout: 5000 })
  assert.deepEqual(await sticky.locator('th').allInnerTexts(), ['Name', 'Size'], 'the sticky note shows the table formatted')
  // a plain answer stays plain words; one still coming has no buttons under it
  await orb.click()
  await box.fill('hello')
  await box.press('Enter')
  await orb.click()
  const newest = panel.locator('.orb-turn').first()
  await newest.getByText('You said: hello').waitFor()
  assert.equal(await newest.locator('.orb-md').count(), 0, 'plain words, not formatted')
  await box.fill('work slowly')
  await box.press('Enter')
  await orb.click()
  await panel.getByText('work slowly').waitFor()
  assert.equal(await panel.locator('.orb-turn').first().getByRole('button', { name: 'Copy', exact: true }).count(), 0, 'nothing to copy while it works')
  await page.keyboard.press('Escape')
  await page.locator('.orb-whisper').getByRole('button', { name: 'Stop' }).click()
  await orb.click()
  await panel.getByText('Stopped', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await go('Main')
  await orbAside(true)
})

test('quick starts under the orb\'s line: an empty board offers ways to begin, a click puts the message in the line, a selected sticky note gets its own', async () => {
  await orbAside(false)
  await page.keyboard.press('Escape')
  const orb = page.locator('button.orb')
  const box = page.getByRole('textbox', { name: /^Message to / })
  const starts = page.getByRole('group', { name: 'Quick starts' })
  const go = async name => {
    const r = await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: [name] }] })
    if (r.output?.ok === false) await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: [name] }] })
    await page.waitForTimeout(400)
  }
  await go('Quick starts')
  await orb.click()
  await box.fill('')
  assert.deepEqual(await starts.getByRole('button').allInnerTexts(), ['Plan something', 'Draw a diagram', 'Make a table'])
  await starts.getByRole('button', { name: 'Draw a diagram' }).click()
  assert.equal(await box.inputValue(), 'Draw a diagram of ', 'the message is in the line, to finish')
  assert.ok(await until(() => box.evaluate(el => el === document.activeElement), 2000), 'and the cursor is in the line')
  assert.equal(await starts.count(), 0, 'with words in the line, the starts step aside')
  // by keys: ↓ from the empty line to the starts, → along them, Enter picks one
  await box.fill('')
  await box.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Draw a diagram')
  await page.keyboard.press('Enter')
  assert.equal(await box.inputValue(), 'Draw a diagram of ')
  await box.fill('')
  await page.keyboard.press('Escape')
  // a sticky note selected: starts for a note
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Errands\n\nmilk, stamps'] }] })
  await note('Errands').click()
  await orb.click()
  await starts.getByRole('button', { name: 'Make a checklist' }).waitFor()
  await page.keyboard.press('Escape')
  await go('Main')
  await orbAside(true)
})

test('the orb can be dragged to any corner: it goes to the nearest one and stays there after a reload, its conversation opening from there; Move to in its menu does it without a drag; a click is still a click', async () => {
  await orbAside(false)
  await page.keyboard.press('Escape')
  const orb = page.locator('button.orb')
  const panel = page.locator('.orb-panel')
  const box = page.getByRole('textbox', { name: /^Message to / })
  const vp = page.viewportSize()
  const centre = async () => {
    const b = await orb.boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  // dragged most of the way to the bottom right, and let go (over a page card, if an earlier test left one there): it goes into that corner
  const at = await centre()
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 40, at.y + 40, { steps: 4 })
  await page.mouse.move(vp.width * 0.7, vp.height * 0.7, { steps: 8 })
  await page.mouse.up()
  assert.ok(await until(async () => (await orb.getAttribute('class')).includes('at-bottom-right')), 'in the bottom-right corner')
  await page.waitForTimeout(400)
  let c = await centre()
  assert.ok(c.x > vp.width - 60 && c.y > vp.height - 140, `near the corner (at ${Math.round(c.x)}, ${Math.round(c.y)})`)
  assert.equal(await panel.count(), 0, 'letting go of a drag opens nothing')
  // after a reload, still there
  await page.reload()
  await until(async () => (await page.locator('.react-flow__node').count()) >= 1, 15000)
  await orb.waitFor()
  assert.match(await orb.getAttribute('class'), /at-bottom-right/, 'kept after a reload')
  // a click opens the conversation, on that side, with the line to type in nearest the orb
  await orb.click()
  await box.waitFor()
  assert.match(await panel.getAttribute('class'), /at-bottom-right/)
  const p = await panel.boundingBox()
  assert.ok(p.x + p.width > vp.width - 4, 'the conversation is on the right')
  const line = await box.boundingBox()
  assert.ok(line.y > vp.height / 2, 'the line to type in is at the bottom, near the orb')
  await page.keyboard.press('Escape')
  // Esc during a drag: it goes back where it was
  let b = await centre()
  await page.mouse.move(b.x, b.y)
  await page.mouse.down()
  await page.mouse.move(vp.width * 0.2, vp.height * 0.2, { steps: 8 })
  assert.equal(await page.evaluate(() => document.body.classList.contains('orb-dragging')), true, 'pages on cards let the pointer through while it is dragged')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.match(await orb.getAttribute('class'), /at-bottom-right/, 'Esc: still in its corner')
  assert.doesNotMatch(await orb.getAttribute('class'), /is-dragging/)
  assert.equal(await page.evaluate(() => document.body.classList.contains('orb-dragging')), false)
  assert.equal(await panel.count(), 0, 'and letting go after Esc opens nothing')
  // a press that moves a little (3 px) is a click, and so is the next click after a drag
  b = await centre()
  await page.mouse.move(b.x, b.y)
  await page.mouse.down()
  await page.mouse.move(b.x + 3, b.y)
  await page.mouse.up()
  await box.waitFor()
  assert.match(await orb.getAttribute('class'), /at-bottom-right/, 'a small move is no drag')
  await page.keyboard.press('Escape')
  await orb.click()
  await box.waitFor()
  await page.keyboard.press('Escape')
  // Move to, in its menu: no drag needed
  await orb.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Move to/ }).hover()
  await page.getByRole('menuitemradio', { name: 'Top right' }).click()
  assert.ok(await until(async () => (await orb.getAttribute('class')).includes('at-top-right')), 'moved to the top right')
  await orb.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Move to/ }).hover()
  await page.getByRole('menuitemradio', { name: 'Top left' }).click()
  assert.ok(await until(async () => (await orb.getAttribute('class')).includes('at-top-left')), 'and back to where it was')
  c = await centre()
  assert.ok(c.x < 60 && c.y < 120, 'top left again')
  await orbAside(true)
})

test('Settings > Storage: a picture no card uses (and days old) is offered, and archived on a press, never deleted', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
  const e = await api('/api/shown/image', { method: 'POST', body: JSON.stringify({ data: png, type: 'image/png', name: 'Old screenshot' }) })
  // (two days old: anything newer is left alone, a card may be on its way)
  const old = new Date(Date.now() - 2 * 86_400_000)
  fs.utimesSync(e.path, old, old)
  fs.utimesSync(path.join(data, 'shown', `${e.id}.json`), old, old)
  await clearSelection()
  await page.getByRole('button', { name: /^Settings/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Storage', exact: true }).click()
  await dialog.getByText(/^Pasted pictures · 1 · /).waitFor()
  await dialog.getByRole('button', { name: /^Archive 1 file/ }).click()
  await dialog.getByText(/^Archived 1 file/).waitFor()
  assert.equal(fs.existsSync(e.path), false, 'moved out of the pasted pictures')
  const day = new Date().toISOString().slice(0, 10)
  assert.equal(fs.existsSync(path.join(data, 'archive', day, 'pictures', path.basename(e.path))), true, 'into the archive folder')
  await page.keyboard.press('Escape')
})

test("a chat belongs to its space: another space shows its own chat (or a new one), past chats say where", async () => {
  await orbAside(false)
  await page.keyboard.press('Escape')
  const orb = page.locator('button.orb')
  const box = page.getByRole('textbox', { name: /^Message to / })
  const panel = page.locator('.orb-panel')
  const go = async name => {
    const r = await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: [name] }] })
    if (r.output?.ok === false) await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: [name] }] })
    await page.waitForTimeout(400)
  }
  await go('Trip chat')
  await orb.click()
  assert.match((await box.getAttribute('placeholder')) || '', /anything about "Trip chat"/, 'a new chat, in this space')
  await box.fill('plan the trip')
  await box.press('Enter')
  await page.locator('.orb-whisper').getByText('You said: plan the trip').waitFor()
  // back in Main: Main's own chat, not this one
  await go('Main')
  await orb.click()
  assert.ok(await until(async () => (await panel.getByText('plan the trip').count()) === 0), "Main's chat shows there")
  await page.keyboard.press('Escape')
  // and back: the trip chat again
  await go('Trip chat')
  await orb.click()
  assert.ok(await until(async () => (await panel.getByText('plan the trip').count()) > 0), 'the space shows its chat again')
  await page.keyboard.press('Escape')
  // past chats: this space's first; others under "In other spaces"
  await go('Main')
  await orb.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Past chats' }).hover()
  await page.getByRole('menuitem', { name: /plan the trip.*Trip chat/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const chats = await api('/api/chats')
  assert.equal(chats.find(c => c.title === 'plan the trip')?.space !== undefined && chats.find(c => c.title === 'plan the trip').space !== 'main', true, 'kept with its space')
  await orbAside(true)
})

test("the orb's chat works in the space shown only: another space's cards aren't listed or changed; an Allow for one elsewhere names its space; its answer shows whole", async () => {
  await orbAside(false)
  await page.keyboard.press('Escape')
  const orb = page.locator('button.orb')
  const box = page.getByRole('textbox', { name: /^Message to / })
  const whisper = page.locator('.orb-whisper')
  const go = async name => {
    const r = await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: [name] }] })
    if (r.output?.ok === false) await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: [name] }] })
    await page.waitForTimeout(400)
  }
  // the user's own note in another space (a space an agent made is shared with agents; a note it made, it could take
  // back without asking, so this one is typed here)
  await go('Elsewhere room')
  await clearSelection()
  const before = new Set((await api('/api/board')).cards.map(c => c.id))
  await page.keyboard.press('n')
  const mine = await until(async () => (await api('/api/board')).cards.find(c => c.type === 'note' && !before.has(c.id)), 10000)
  assert.ok(mine, 'a sticky of my own')
  await page.locator(`.react-flow__node[data-id="${mine.id}"] .cm-content`).waitFor()
  await page.waitForTimeout(300)
  await page.keyboard.type('Elsewhere only note')
  await page.keyboard.press('Escape')
  await note('Elsewhere only note').waitFor()
  await clearSelection()
  await go('Main')
  const labels = out => (Array.isArray(out) ? out : []).map(c => c.label)
  // a board not shared itself, with one card on it that is
  fs.writeFileSync(path.join(notesDir, 'stickies', 'half.md'), 'Half shared card\n')
  await rewriteBoard(b => ({ ...b, space: 'main', spaces: [...b.spaces, { id: 's-half', name: 'Half room' }], cards: [...b.cards, { id: 'half', type: 'note', ref: 'stickies/half.md', x: 0, y: 0, w: 300, h: 240, space: 's-half', agents: 'shared' }] }))
  await until(async () => (await page.locator('.react-flow__node').count()) >= 1, 15000)
  await orbAside(false)

  // the orb's chat, at work in Main (the stand-in keeps working on "slowly")
  await orb.click()
  await box.fill('clean up slowly')
  await box.press('Enter')
  await whisper.getByText(/ is /).first().waitFor()
  // (the space's chat goes on: the one at work now)
  let chat
  await until(async () => (chat = (await api('/api/chats')).find(c => c.state === 'working')))
  assert.ok(chat?.id, 'the chat was made')
  const orbCall = (tool, input = {}) => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool, input, agent: 'claude-code', label: 'Claude', chat: chat.id }) })
  const seen = (await orbCall('snapshot')).output
  assert.ok(!labels(seen).includes('Elsewhere only note'), `the orb's chat doesn't see another space's cards (it saw: ${labels(seen).slice(0, 12)})`)
  const value = seen.find(c => c.component === 'board')?.value
  assert.match(value?.onlyThisSpace || '', /switchSpace/, 'and is told why, and how to work on another')
  assert.ok((value?.spaces || []).some(s => s.name === 'Elsewhere room' && s.cards > 0), 'the other space is still named, with its count')
  const tried = await orbCall('act', { steps: [{ ref: 'Elsewhere only note', action: 'remove' }] })
  assert.equal(tried.output?.ok, false, 'nor can it take one away')
  // going to the board with a shared card on it isn't answered with "nothing is shared"
  const half = await orbCall('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Half room'] }] })
  assert.notEqual(half.output?.ok, false, JSON.stringify(half.output).slice(0, 300))
  assert.doesNotMatch(JSON.stringify(half.output.steps ?? ''), /Nothing in it is shared/, 'it holds a shared card')
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await rewriteBoard(b => ({ ...b, space: 'main', spaces: b.spaces.filter(s => s.id !== 's-half'), cards: b.cards.filter(c => c.id !== 'half') }))
  // any other agent sees it as before
  assert.ok(await until(async () => labels((await agent('snapshot')).output).includes('Elsewhere only note'), 15000), 'a Claude Code chat still sees shared spaces')
  await whisper.getByRole('button', { name: 'Stop' }).click()
  assert.ok(await until(async () => (await api('/api/chats')).find(c => c.id === chat.id)?.state !== 'working'), 'stopped')
  // (and the page knows: while its chat works, the orb takes any Allow asked)
  assert.ok(await until(async () => (await whisper.getByRole('button', { name: 'Stop' }).count()) === 0), 'the orb is at rest')

  // another agent taking a card from a space the user isn't in: the Allow says which space
  const removing = agent('act', { steps: [{ ref: 'Elsewhere only note', action: 'remove' }] })
  await page.getByText(/remove "Elsewhere only note" from the board "Elsewhere room" \(not the one you're looking at\)/).waitFor()
  await page.getByRole('button', { name: 'Allow', exact: true }).click()
  assert.notEqual((await removing).output?.ok, false, 'allowed, it went')

  // the answer beside the orb: all of it, from its first words (it used to show the last 240 characters)
  const long = `${'every word here counts '.repeat(14)}and this is the end`
  await orb.click()
  await box.fill(long)
  await box.press('Enter')
  const said = whisper.locator('.orb-words.is-answer')
  await said.waitFor()
  const shown = await said.innerText()
  assert.match(shown, /^You said: every word/, `it starts at the start (shown: ${shown.slice(0, 60)})`)
  assert.match(shown, /and this is the end/, 'and goes to the end')
  await orbAside(true)
})

test("a card an agent makes isn't selected, and the person's own selection stays (29 Dec: the orb took the next message to be about the agent's card)", async () => {
  await clearSelection()
  const picked = async () => (await page.locator('.react-flow__node.selected').allInnerTexts()).map(t => t.replace(/\s+/g, ' '))
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Agent made one'] }] })
  await note('Agent made one').waitFor()
  await page.waitForTimeout(500)
  assert.deepEqual(await picked(), [], 'nothing was selected, and nothing is')
  await page.keyboard.press('n')
  await page.locator('.react-flow__node-note .cm-content').first().waitFor()
  await page.waitForTimeout(300)
  await page.keyboard.type('Mine picked')
  await page.keyboard.press('Escape')
  await note('Mine picked').waitFor()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Agent table one', [['A'], ['1']]] }, { ref: 'Board', action: 'addSticky', args: ['Agent made two'] }, { ref: 'Board', action: 'addSection', args: ['Agent group one', 'Agent made one', 'Agent made two'] }] })
  assert.ok(made.output.ok, JSON.stringify(made.output).slice(0, 400))
  await note('Agent made two').waitFor()
  await page.waitForTimeout(500)
  const now = await picked()
  assert.ok(now.length === 1 && now[0].includes('Mine picked'), `the person's note stays the one selected: ${JSON.stringify(now)}`)
  await agent('act', { steps: [{ ref: 'Board', action: 'removeSection', args: ['Agent group one'] }] })
  for (const ref of ['Agent made one', 'Agent made two', 'Mine picked', 'Agent table one']) {
    let done = false
    const gone = agent('act', { steps: [{ ref, action: 'remove' }] }).finally(() => (done = true))
    // (pressed only while this removal waits: never the next test's Allow)
    const allow = page.getByRole('button', { name: 'Allow', exact: true })
    await until(async () => done || ((await allow.count()) > 0 && (await allow.first().click().then(() => true))), 15000)
    assert.ok((await gone).output.ok, `${ref} taken off`)
  }
  await clearSelection()
})

test("the orb: an Allow is its own chat's: another agent's isn't taken, New chat doesn't answer it or bounce back, the turn's end takes it away; a past chat on another board opens, not that board's newest", async () => {
  await orbAside(false)
  await page.keyboard.press('Escape')
  const orb = page.locator('button.orb')
  const box = page.getByRole('textbox', { name: /^Message to / })
  const whisper = page.locator('.orb-whisper')
  const pressOrb = async item => {
    await orb.click({ button: 'right' })
    if (item) await page.getByRole('menuitem', { name: item }).click()
  }
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Orb asks e2e'] }] })
  await clearSelection()
  await page.keyboard.press('n')
  await page.locator('.react-flow__node-note .cm-content').first().waitFor()
  await page.waitForTimeout(300)
  await page.keyboard.type('Orb asks mine')
  await page.keyboard.press('Escape')
  await note('Orb asks mine').waitFor()
  await clearSelection()
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Orb asks other'] }] })
  // (an agent's new sticky comes selected, and what is typed in the orb would be about it)
  await clearSelection()

  await orb.click()
  await box.fill('ask me slowly')
  await box.press('Enter')
  await whisper.getByRole('button', { name: 'Stop' }).waitFor()
  let chat
  assert.ok(await until(async () => (chat = (await api('/api/chats')).find(c => c.state === 'working'))))
  await page.evaluate(() => {
    window.__asks = []
    addEventListener('cockpit:agent-ask', e => window.__asks.push(e.detail))
  })
  const claimed = () => page.evaluate(() => window.__asks.at(-1)?.claimed)
  const remove = (label, id) => {
    const call = { answered: false }
    call.done = api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool: 'act', input: { steps: [{ ref: 'Orb asks mine', action: 'remove' }] }, agent: 'claude-code', label, chat: id }) }).then(r => ((call.answered = true), r.output))
    return call
  }
  // another agent's, while the orb's chat works: a toast, not the orb
  const other = remove('Claude · elsewhere', 'run-elsewhere')
  assert.ok(await until(() => page.evaluate(() => window.__asks.length === 1)))
  assert.equal(await claimed(), false, "another agent's Allow isn't the orb's")
  await page.getByRole('button', { name: 'Not now' }).or(page.getByRole('button', { name: "Don't" })).first().click().catch(() => {})
  if (!other.answered) await page.evaluate(() => window.__asks.at(-1).deny())
  await other.done

  // its own: beside the orb. New chat: not answered for the user, and the working chat doesn't come back by itself
  const own = remove('Claude', chat.id)
  assert.ok(await until(() => page.evaluate(() => window.__asks.length === 2)))
  assert.equal(await claimed(), true)
  await pressOrb('New chat')
  await page.waitForTimeout(800)
  assert.equal(own.answered, false, 'New chat says nothing to it')
  await page.keyboard.press('Escape')
  await page.locator('.orb-allow').waitFor()
  // the turn stopped: it goes, and Claude isn't told the user said no
  await page.evaluate(id => fetch(`/api/chats/${id}/stop`, { method: 'POST', headers: { 'X-Cockpit': '1' } }), chat.id)
  const out = await own.done
  assert.equal(out.ok, false)
  assert.doesNotMatch(out.error?.message || '', /pressed No/, JSON.stringify(out.error))
  assert.ok(await until(async () => (await page.locator('.orb-allow').count()) === 0), 'gone from beside the orb')
  assert.equal(await note('Orb asks mine').count(), 1)

  // two chats here; from another board, the older of them picked in Past chats is the one that opens
  await orb.click()
  await box.fill('the newer one')
  await box.press('Enter')
  await whisper.getByText('You said: the newer one').waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(500)
  await pressOrb()
  await page.getByRole('menuitem', { name: 'Past chats' }).hover()
  await page.getByRole('menuitem', { name: /ask me slowly.*Orb asks e2e/ }).click()
  await page.locator('.orb-panel').getByText('ask me slowly').waitFor()
  await page.waitForTimeout(1000)
  assert.equal(await page.locator('.orb-panel').getByText('You said: the newer one').count(), 0, "that board's newest chat didn't take its place")
  assert.equal(await page.locator('.orb-panel').getByText('ask me slowly').count() > 0, true)
  await page.keyboard.press('Escape')
  await orbAside(true)
  await dropTestSpace('Orb asks e2e', [{ ref: 'Orb asks other', action: 'remove' }, { ref: 'Orb asks mine', action: 'remove' }])
})

test("What's new: a window of every version, newest first, the installed one marked, older ones as you scroll", async () => {
  await page.keyboard.press('Escape')
  await clearSelection()
  await page.keyboard.press('Control+k')
  await page.keyboard.type("what's new")
  // (Enter would make a sticky of the words: the first choice)
  await page.getByRole('option', { name: "What's new", exact: true }).click()
  const dialog = page.getByRole('dialog', { name: "What's new in Cockpit" })
  await dialog.waitFor()
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
  await dialog.getByText(`You're on ${version}`, { exact: false }).waitFor()
  const releases = dialog.locator('.wn-release')
  await releases.first().waitFor()
  assert.equal(await releases.count(), 4, 'a few at a time')
  // (whichever the latest versions have: a run of fixes has no New)
  assert.ok(await dialog.locator('.wn-group h4').first().isVisible(), 'New, Improved and Fixed are labelled')
  await dialog.locator('[role=list]').evaluate(el => (el.scrollTop = el.scrollHeight))
  assert.ok(await until(async () => (await releases.count()) > 4), 'older versions come in as you scroll')
  await page.keyboard.press('Escape')
})

test('Ctrl+K Recent: a card opened is there, one taken off is under Recently removed and a click puts it back; trackers only with their extra on', async () => {
  await page.keyboard.press('Escape')
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Recent check\n\nEggs, milk, bread'] }] })
  assert.equal(made.output.ok, true)
  const card = note('Recent check')
  await card.waitFor()
  const recentRow = () => page.locator('[cmdk-item][data-value^="recent note"]', { hasText: 'Recent check' })
  // (the card you're on, selected, is left out: Recent is where to go next)
  await clearSelection()
  await page.keyboard.press('Control+k')
  assert.ok(await until(async () => (await recentRow().count()) > 0), 'the card just opened is under Recent')
  assert.match(await recentRow().innerText(), /Open/)
  await page.keyboard.press('Escape')
  // taken off: Closed, and a click brings it back
  // (taken off by Claude, as a click on it can land on a card above it on a busy board: same way off, same Undo)
  const off = agent('act', { steps: [{ ref: 'Recent check', action: 'remove' }] })
  const allow = page.getByRole('button', { name: /^Allow/ }).first()
  await until(async () => (await allow.count()) > 0 || (await note('Recent check').count()) === 0, 5000)
  if (await allow.count()) await allow.click()
  assert.equal((await off).output.ok, true)
  assert.ok(await until(async () => (await note('Recent check').count()) === 0), 'taken off')
  await page.keyboard.press('Control+k')
  // (a card taken off is offered under Recently removed, not Recent: there it comes back with its group, 17 Dec)
  const removedRow = page.locator('[cmdk-item][data-value^="removed"]', { hasText: 'Recent check' })
  assert.ok(await until(async () => (await removedRow.count()) > 0), 'under Recently removed')
  assert.equal(await recentRow().count(), 0, 'not also under Recent')
  await removedRow.click()
  assert.ok(await until(async () => (await note('Recent check').count()) > 0), 'put back on the board')
  // trackers: off until the extra is turned on (and nothing about them in Ctrl+K meanwhile)
  assert.equal((await api('/api/config')).extras.trackers, false, 'the Trackers extra starts off')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('tracker')
  assert.equal(await page.getByRole('option', { name: /^Tracker:/ }).count(), 0, 'no tracker rows')
  await page.keyboard.press('Escape')
})

// (last: for a minute after it, no Allow is asked, which the tests above rely on)
test('Go ahead in this chat: one press and that chat stops asking (each change says so, Ask again ends it); another chat still asks', async () => {
  const from = chat => (tool, input) => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool, input, agent: 'claude-code', label: 'Claude · e2e', chat }) })
  const a = from('e2e-chat-a')
  const b = from('e2e-chat-b')
  // (taking off a question another chat asked waits for Allow; its own goes at once, and rewrites happen, with Undo)
  const qs = ['Go 1?', 'Go 2?', 'Go 3?', 'Go 4?', 'Go 5?']
  const asker = from('e2e-chat-asker')
  for (const q of qs) await asker('act', { steps: [{ ref: 'Questions list', action: 'ask', args: [q, 'Yes'] }] })
  const takeOff = (who, q) => who('act', { steps: [{ ref: 'Questions list', action: 'remove', args: [q] }] })
  const left = async () => (await api('/api/questions')).map(q => q.question)
  const goAhead = page.getByRole('button', { name: 'Go ahead in this chat' })
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  const first = takeOff(a, 'Go 1?')
  assert.ok(await until(async () => (await goAhead.count()) > 0), 'the Allow toast offers to go ahead in this chat')
  await goAhead.first().click()
  assert.equal((await first).output.ok, true)
  // the same chat's next call goes through without a toast to press, and says so
  const second = await takeOff(a, 'Go 2?')
  assert.equal(second.output.ok, true)
  assert.ok(await until(async () => !(await left()).includes('Go 2?')), 'taken off')
  assert.ok(await until(async () => (await page.getByText('Claude went ahead: remove "Go 2?"').count()) > 0, 10000), 'what it did is said')
  // (a line off a list is not one of the board's Undo steps: an Undo here took back some other change of the board's)
  assert.equal(await page.locator('.toast', { hasText: 'Claude went ahead' }).getByRole('button', { name: 'Undo', exact: true }).count(), 0, 'no Undo it does not have')
  // kept through a reload (8 hours): the same chat still goes ahead
  assert.ok(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('cockpit.goAhead') || '{}')).includes('e2e-chat-a')), 'kept in storage')
  // another chat still asks
  const other = takeOff(b, 'Go 3?')
  assert.ok(await until(async () => (await allow.count()) > 0), 'another chat asks')
  await allow.last().click()
  assert.equal((await other).output.ok, true)
  // Ask again: the first chat asks once more
  await takeOff(a, 'Go 4?')
  const again = page.getByRole('button', { name: 'Ask again' })
  assert.ok(await until(async () => (await again.count()) > 0), 'Ask again on what it said')
  await again.last().click()
  assert.ok(await page.evaluate(() => !Object.keys(JSON.parse(localStorage.getItem('cockpit.goAhead') || '{}')).includes('e2e-chat-a')), 'gone from storage')
  const fifth = takeOff(a, 'Go 5?')
  assert.ok(await until(async () => (await allow.count()) > 0), 'asked again')
  await allow.last().click()
  assert.equal((await fifth).output.ok, true)
})

test('diagram shapes: an agent draws a diagram in the whiteboard format; its sections carry their shapes, a shape takes typing, Undo takes it back', async () => {
  await page.keyboard.press('Escape')
  const els = [
    { id: 'e1', type: 'text', x: 0, y: -150, size: 'title', text: 'Garden year' },
    { id: 'e2', type: 'container', x: 0, y: 0, w: 330, h: 330, text: 'Sow' },
    { id: 'e3', type: 'container', x: 394, y: 0, w: 330, h: 330, text: 'Grow' },
    { id: 'e4', type: 'container', x: 788, y: 0, w: 330, h: 330, text: 'Harvest' },
    { id: 'e5', type: 'shape', kind: 'rounded', color: 'white', textAlign: 'left', x: 24, y: 24, w: 282, h: 128, text: '**Seed trays**\n- Tomatoes in March\n- Beans in April' },
    { id: 'e6', type: 'shape', kind: 'diamond', color: 'yellow', x: 24, y: 176, w: 282, h: 128, text: 'Frost gone?' },
    { id: 'e7', type: 'shape', kind: 'rounded', color: 'green', textAlign: 'left', x: 418, y: 24, w: 282, h: 128, text: '**Water daily**\n- Evenings in June' },
    { id: 'e8', type: 'shape', kind: 'database', color: 'blue', x: 812, y: 24, w: 282, h: 128, text: 'Seed bank' },
    { id: 'e9', type: 'arrow', from: 'e2', fromSide: 'right', to: 'e3', toSide: 'left' },
    { id: 'e10', type: 'arrow', from: 'e4', fromSide: 'bottom', to: 'e2', toSide: 'bottom', color: 'terracotta', dash: true, label: 'next season' },
  ]
  const drawn = await agent('act', { steps: [{ ref: 'Board', action: 'drawDiagram', args: [els] }] })
  assert.equal(drawn.output.ok, true, JSON.stringify(drawn.output))
  const said = drawn.output.steps[0].result
  assert.deepEqual(said.drawn, { sections: 3, shapes: 5, arrows: 2 }, 'three sections, five shapes (the title is one), two arrows')
  assert.ok(!said.cutOff && !said.overlaps && !said.crosses, `nothing to fix: ${JSON.stringify(said)}`)
  const shape = text => page.locator('.react-flow__node-shape', { hasText: text }).first()
  await shape('Seed trays').waitFor()
  // (the view glides to it: measured once it has)
  await page.waitForTimeout(900)
  assert.ok(await until(async () => (await page.locator('.arrow-label', { hasText: 'next season' }).count()) === 1), 'the dashed arrow with its label')
  assert.ok((await page.locator('.react-flow__node-shape .shape-k-diamond').count()) >= 1, 'a diamond is drawn as one')

  // an agent sees a shape by its words
  const seen = await agent('query', { text: 'Seed trays' })
  assert.ok(JSON.stringify(seen).includes('"shape":"rounded"'), `seen as a rounded shape: ${JSON.stringify(seen).slice(0, 300)}`)

  // the section's title drags what's in it along
  const before = await shape('Seed trays').boundingBox()
  const title = await page.locator('.react-flow__node-section .section-title', { hasText: 'Sow' }).boundingBox()
  await page.mouse.move(title.x + 12, title.y + title.height / 2)
  await page.mouse.down()
  await page.mouse.move(title.x + 30, title.y + title.height / 2 + 10, { steps: 4 })
  await page.mouse.move(title.x + 92, title.y + title.height / 2 + 52, { steps: 6 })
  await page.mouse.up()
  assert.ok(await until(async () => {
    const now = await shape('Seed trays').boundingBox()
    return now.x - before.x > 40 && now.y - before.y > 25
  }), 'the shape went with its section')

  // double-click, type, Ctrl+Enter: its words; one Undo takes them back
  await shape('Water daily').dblclick()
  const box = page.getByRole('textbox', { name: "The shape's words" })
  await box.fill('**Water daily**\n- Evenings in June\n- Mulch in July')
  await box.press('Control+Enter')
  await shape('Mulch in July').waitFor()
  assert.equal(await shape('Water daily').locator('li').count(), 2, 'its bullets are a list')
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => (await page.locator('.react-flow__node-shape', { hasText: 'Mulch in July' }).count()) === 0), 'Undo took the words back')

  // too many words for its size: drawDiagram says so
  const small = await agent('act', { steps: [{ ref: 'Board', action: 'drawDiagram', args: [[{ id: 'e1', type: 'shape', kind: 'rounded', x: 0, y: 0, w: 120, h: 40, text: 'A long sentence that will never fit in a box this small, however it wraps' }]] }] })
  assert.equal(small.output.steps[0].result.cutOff?.length, 1, `the cut-off shape is named: ${JSON.stringify(small.output.steps[0].result)}`)
})

test('laid-out diagrams: an agent gives a tree and a flow by their structure; Cockpit places them, words fitting, nothing to fix', async () => {
  await page.keyboard.press('Escape')
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Layouts'] }] })
  await page.waitForTimeout(400)
  const tree = { kind: 'org chart', title: 'Who runs the shop', root: { text: '**Owner**\n- Ama Mensah', children: [{ text: '**Kitchen**\n- Head cook', children: ['Prep cook', 'Dishwasher'] }, { text: '**Front**\n- Manager', children: ['Waiter', 'Cashier', 'Host'] }] } }
  const t = await agent('act', { steps: [{ ref: 'Board', action: 'drawLayout', args: [tree] }] })
  assert.equal(t.output.ok, true, JSON.stringify(t.output))
  const said = t.output.steps[0].result
  assert.equal(said.layout, 'tree')
  assert.deepEqual(said.drawn, { sections: 0, shapes: 9, arrows: 7 }, 'eight blocks and the title; seven arrows')
  assert.ok(!said.cutOff && !said.overlaps && !said.crosses, `nothing to fix: ${JSON.stringify(said)}`)

  const flow = { kind: 'flow', takeaway: 'Order to table in five steps', steps: ['**Order**\n- at the counter', '**Ticket**\n- to the kitchen', { id: 'cook', text: '**Cook**\n- head cook checks it', color: 'yellow' }, '**Plate**', '**Serve**\n- waiter takes it'], arrows: [{ from: 'cook', to: 'Plate', label: 'when ready' }] }
  const f = await agent('act', { steps: [{ ref: 'Board', action: 'drawLayout', args: [JSON.stringify(flow), 'Owner'] }] })
  assert.equal(f.output.ok, true, JSON.stringify(f.output))
  assert.ok(!f.output.steps[0].result.cutOff && !f.output.steps[0].result.overlaps && !f.output.steps[0].result.crosses, JSON.stringify(f.output.steps[0].result))
  assert.ok(await until(async () => (await page.locator('.arrow-label', { hasText: 'when ready' }).count()) === 1), 'the labelled arrow')
  // as the board draws them: no block's words run past its edge
  await page.waitForTimeout(900)
  // (blocks only: words with no box, a title, aren't kept inside anything)
  const cut = await page.evaluate(() => [...document.querySelectorAll('.react-flow__node-shape .shape:not(.is-words) .shape-words')].filter(el => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2).map(el => [el.textContent, el.scrollWidth, el.clientWidth, el.scrollHeight, el.clientHeight].join(' ')))
  assert.deepEqual(cut, [], 'every block shows all its words')

  const bad = await agent('act', { steps: [{ ref: 'Board', action: 'drawLayout', args: [{ kind: 'venn', steps: ['a'] }] }] })
  assert.match(JSON.stringify(bad.output), /flow .* cycle .* tree .* columns .* lanes/, 'an unknown kind says which there are')

  // drawDiagram also takes the whiteboard's own { title, elements } form; placed by hand into an overlap, it points at drawLayout
  const wrapped = await agent('act', { steps: [{ ref: 'Board', action: 'drawDiagram', args: [{ title: 'Hand placed', elements: [
    { type: 'shape', id: 'a', text: '1. First', x: 0, y: 0, w: 200, h: 80 }, { type: 'shape', id: 'b', text: '2. Second', x: 100, y: 20, w: 200, h: 80 }] }] }] })
  const drew = wrapped.output.steps[0].result
  assert.equal(drew.drawn.shapes, 3, 'two blocks and the title: ' + JSON.stringify(wrapped.output))
  assert.match(drew.easier, /drawLayout/)
  // drawn soon after the flow, it goes under it, to read in order; a block saying "2. Second" reads 2
  const fat = f.output.steps[0].result.at
  assert.ok(drew.at.y >= fat.y + fat.h, `under the flow: ${JSON.stringify(drew.at)} vs ${JSON.stringify(fat)}`)
  assert.ok(await until(async () => (await page.locator('.shape-words ol[start="2"]', { hasText: 'Second' }).count()) === 1), 'numbered as given')

  // Tidy moves a drawn diagram as one piece: its blocks keep their places relative to each other
  const gaps = () => page.evaluate(() => {
    // (in board coordinates, as the node's own transform says: the view may zoom meanwhile)
    const at = t => {
      const m = /translate\((-?[\d.]+)px, *(-?[\d.]+)px\)/.exec([...document.querySelectorAll('.react-flow__node-shape')].find(n => n.textContent.includes(t))?.style.transform || '')
      return { x: Number(m[1]), y: Number(m[2]) }
    }
    const [a, b, c] = ['at the counter', 'to the kitchen', 'head cook checks it'].map(at)
    return [Math.round(b.x - a.x), Math.round(b.y - a.y), Math.round(c.x - a.x), Math.round(c.y - a.y)]
  })
  const before = await gaps()
  await agent('act', { steps: [{ ref: 'Board', action: 'tidy' }] })
  await page.waitForTimeout(900)
  assert.deepEqual(await gaps(), before, 'the flow is still laid out as drawn')
})

test('getting around: Tab and arrows go card to card, Z zooms and Esc comes back, Ctrl+arrows nudge, G finds a card, Alt+← goes back, a long title drags without renaming, Alt+drag moves', async () => {
  await page.keyboard.press('Escape')
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Nav test'] }] })
  await page.waitForTimeout(400)
  const els = [
    { id: 'a', type: 'shape', kind: 'rounded', x: 0, y: 0, w: 220, h: 100, text: 'Alpha' },
    { id: 'b', type: 'shape', kind: 'rounded', x: 400, y: 0, w: 220, h: 100, text: 'Beta' },
    { id: 's', type: 'container', x: -24, y: 260, w: 268, h: 148, text: 'Nav section' },
    { id: 'c', type: 'shape', kind: 'rounded', x: 0, y: 284, w: 220, h: 100, text: 'Gamma' },
  ]
  const drawn = await agent('act', { steps: [{ ref: 'Board', action: 'drawDiagram', args: [els] }] })
  assert.equal(drawn.output.ok, true, JSON.stringify(drawn.output))
  const shape = t => page.locator('.react-flow__node-shape', { hasText: t }).first()
  await shape('Gamma').waitFor()
  await page.waitForTimeout(1100)
  const picked = async () => (await page.locator('.react-flow__node.selected').allInnerTexts()).map(t => t.trim())
  const vp = () => page.evaluate(() => [...document.querySelectorAll('.react-flow__viewport')].map(el => el.style.transform).find(t => t && t !== 'translate(0px, 0px) scale(1)') ?? '')

  // Tab and arrows
  await shape('Alpha').click()
  await page.keyboard.press('Tab')
  assert.ok(await until(async () => (await picked()).join() === 'Beta'), `Tab: the next card in reading order (${await picked()})`)
  await page.keyboard.press('Shift+Tab')
  assert.ok(await until(async () => (await picked()).join() === 'Alpha'), 'Shift+Tab: the one before')
  await page.keyboard.press('ArrowDown')
  assert.ok(await until(async () => (await picked()).join() === 'Gamma'), `↓: the card below (${await picked()})`)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => (await picked()).join() === 'Beta'), `↑ then →: back up, then right (${await picked()})`)

  // Z zooms to it; Esc comes back to the same view
  const before = await vp()
  await page.keyboard.press('z')
  assert.ok(await until(async () => (await vp()) !== before), 'Z zoomed')
  await page.waitForTimeout(450)
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await vp()) === before), `Esc came back (${await vp()} vs ${before})`)

  // Ctrl+→ nudges; one Undo puts it back
  const x0 = (await shape('Beta').boundingBox()).x
  await page.keyboard.press('Control+ArrowRight')
  await page.keyboard.press('Control+ArrowRight')
  assert.ok(await until(async () => (await shape('Beta').boundingBox()).x - x0 > 20), 'nudged right')
  await page.waitForTimeout(800)
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => Math.abs((await shape('Beta').boundingBox()).x - x0) < 2), 'one Undo for the run of nudges')

  // G: go to a card by name; Alt+← back to where you were
  const here = await vp()
  await page.keyboard.press('g')
  await page.getByRole('textbox', { name: 'Go to' }).fill('gam')
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => (await picked()).join() === 'Gamma' && (await vp()) !== here), 'G found Gamma and went there')
  await page.waitForTimeout(450)
  await page.keyboard.press('Alt+ArrowLeft')
  assert.ok(await until(async () => (await vp()) === here), 'Alt+← went back')

  // Page Down: to the section
  await page.keyboard.press('Escape')
  const atSection = await vp()
  await page.keyboard.press('PageDown')
  assert.ok(await until(async () => (await vp()) !== atSection), 'Page Down went to the section')
  await page.waitForTimeout(450)
  await page.keyboard.press('Escape')

  // M: the map
  await page.keyboard.press('m')
  await page.locator('.board-map').waitFor()
  await page.keyboard.press('m')
  assert.ok(await until(async () => (await page.locator('.board-map').count()) === 0), 'M hid the map')
  // opened by mistake, it's never stuck: its × closes it, and so does Esc; the hand says it can be dragged
  await page.keyboard.press('m')
  await page.locator('.board-map').waitFor()
  assert.equal(await page.locator('.board-map svg').evaluate(el => getComputedStyle(el).cursor), 'grab', 'a hand over the map')
  // it names the sections, and a click on one goes there
  const label = page.locator('.board-map .board-map-label', { hasText: 'Nav section' })
  assert.equal(await label.count(), 1, `the map names the section: ${await page.locator('.board-map .board-map-label').allInnerTexts()}`)
  const beforeMapClick = await vp()
  // (laid out a moment after the map opens on a slow machine)
  await label.waitFor({ state: 'visible' })
  // (the place it was found at: asked again, a re-draw of the map in between can leave it with none for a moment)
  let lb = null
  assert.ok(await until(async () => !!(lb = await label.boundingBox())), 'the label has a place on the map')
  await page.mouse.click(lb.x + lb.width / 2, lb.y + lb.height / 2)
  assert.ok(await until(async () => (await vp()) !== beforeMapClick), 'a click on it on the map went there')
  await page.waitForTimeout(450)
  await page.getByRole('button', { name: 'Close the map' }).click()
  assert.ok(await until(async () => (await page.locator('.board-map, .board-map-bar').count()) === 0), 'its × closed the map')
  await clearSelection()
  await page.keyboard.press('m')
  await page.locator('.board-map').waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.board-map').count()) === 0), 'Esc closed the map')

  // a long table title: a drag moves the card and doesn't rename it; a click on the title of the selected card does
  await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['A table with a very long title that fills its whole header', [['Name', 'Owner'], ['One', 'Ama']]] }] })
  await page.locator('.react-flow__node-table', { hasText: 'A table with a very long title' }).first().waitFor()
  // (by its id: while it's being renamed its title is in a box, not in its text)
  const tableId = await page.locator('.react-flow__node-table', { hasText: 'A table with a very long title' }).first().getAttribute('data-id')
  const table = page.locator(`.react-flow__node[data-id="${tableId}"]`)
  await page.waitForTimeout(900)
  const title = table.locator('.note-title')
  const t0 = await title.boundingBox()
  const b0 = await table.boundingBox()
  await page.mouse.move(t0.x + 40, t0.y + t0.height / 2)
  await page.mouse.down()
  await page.mouse.move(t0.x + 60, t0.y + t0.height / 2 + 10, { steps: 4 })
  await page.mouse.move(t0.x + 140, t0.y + t0.height / 2 + 60, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  const b1 = await table.boundingBox()
  assert.ok(b1.x - b0.x > 50, `dragged by its title (${b0.x} → ${b1.x})`)
  assert.equal(await table.locator('.note-title-input').count(), 0, 'not renaming after a drag')
  const tb = await title.boundingBox()
  await page.mouse.click(tb.x + 20, tb.y + tb.height / 2)
  await table.locator('.note-title-input').waitFor({ timeout: 4000 })
  await page.keyboard.press('Escape')

  // Alt+drag on its body moves it too
  const body = await table.locator('.card-body').boundingBox()
  // (a point on the body nothing lies over: low on a small screen, the dock can cover its middle)
  const grab = await page.evaluate(({ x, y, width, height }) => {
    for (const fy of [0.5, 0.3, 0.15, 0.7]) for (const fx of [0.5, 0.2, 0.8, 0.1]) {
      const px = x + width * fx, py = y + height * fy
      if (document.elementFromPoint(px, py)?.closest('.card-body')) return { x: px, y: py }
    }
    return { x: x + width / 2, y: y + height / 2 }
  }, body)
  await page.keyboard.down('Alt')
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x + 30, grab.y + 10, { steps: 4 })
  await page.mouse.move(grab.x + 110, grab.y + 40, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  assert.ok(await until(async () => (await table.boundingBox()).x - b1.x > 60), 'Alt+drag on its cells moved it')
})

test('step through: Page Down goes part by part by their numbers, a heading brings the groups under it, a number jumps, the list picks one, Esc comes back; the map names the parts', async () => {
  await page.keyboard.press('Escape')
  await spaceForTest('Steps e2e')
  const els = [
    { id: 'h2', type: 'shape', kind: 'rounded', x: 0, y: 0, w: 300, h: 60, text: '2. How it works' },
    { id: 'l1', type: 'container', x: 0, y: 120, w: 260, h: 150, text: 'Lane one' },
    { id: 'a', type: 'shape', kind: 'rounded', x: 20, y: 160, w: 200, h: 60, text: 'Collect' },
    { id: 'l2', type: 'container', x: 320, y: 120, w: 260, h: 150, text: 'Lane two' },
    { id: 'b', type: 'shape', kind: 'rounded', x: 340, y: 160, w: 200, h: 60, text: 'Report' },
    { id: 'h1', type: 'shape', kind: 'rounded', x: 1000, y: 0, w: 300, h: 60, text: '1. Start here' },
    { id: 's3', type: 'container', x: 0, y: 520, w: 300, h: 150, text: '3. Notes' },
    { id: 'c', type: 'shape', kind: 'rounded', x: 20, y: 560, w: 200, h: 60, text: 'Later' },
  ]
  const drawn = await agent('act', { steps: [{ ref: 'Board', action: 'drawDiagram', args: [els] }] })
  assert.equal(drawn.output.ok, true, JSON.stringify(drawn.output))
  await page.locator('.react-flow__node-shape', { hasText: 'Later' }).first().waitFor()
  await page.waitForTimeout(1100)
  await clearSelection()
  const vp = () => page.evaluate(() => [...document.querySelectorAll('.react-flow__viewport')].map(el => el.style.transform).find(t => t && t !== 'translate(0px, 0px) scale(1)') ?? '')
  const bar = async () => ((await page.locator('.step-bar').count()) ? (await page.locator('.step-bar .step-now').innerText()).replace(/\s+/g, ' ').trim() : '')
  const start = await vp()

  // part 1 first, though part 2 comes first in reading order
  await page.keyboard.press('PageDown')
  assert.ok(await until(async () => (await bar()) === '1 of 3 1. Start here'), `Page Down: part 1 (${await bar()})`)
  await page.waitForTimeout(450)
  await page.keyboard.press('PageDown')
  assert.ok(await until(async () => (await bar()) === '2 of 3 2. How it works'), `then part 2 (${await bar()})`)
  await page.waitForTimeout(500)
  // its lanes are part of it: both in view
  const inView = async t => {
    const b = await page.locator('.react-flow__node-section', { hasText: t }).first().boundingBox()
    const v = page.viewportSize()
    return !!b && b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width && b.y + b.height <= v.height
  }
  assert.ok((await inView('Lane one')) && (await inView('Lane two')), 'part 2 shows the lanes under its heading')
  // a part's number jumps to it
  await page.keyboard.press('3')
  assert.ok(await until(async () => (await bar()) === '3 of 3 3. Notes'), `3: part 3 (${await bar()})`)
  // the list of parts picks one
  await page.locator('.step-bar .step-now').click()
  const options = page.locator('.step-list [role="option"]')
  assert.deepEqual((await options.allInnerTexts()).map(t => t.trim()), ['1. Start here', '2. How it works', '3. Notes'], 'the list has the parts in order')
  await options.filter({ hasText: '2. How it works' }).click()
  assert.ok(await until(async () => (await bar()) === '2 of 3 2. How it works'), `the list went to part 2 (${await bar()})`)
  await page.waitForTimeout(450)
  // Esc: the bar goes and the view is where it was
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await bar()) === '' && (await vp()) === start), `Esc came back (${await vp()} vs ${start})`)

  // the map names the parts, not the lanes inside one
  await page.keyboard.press('m')
  await page.locator('.board-map').waitFor()
  let words = []
  assert.ok(await until(async () => (words = (await page.locator('.board-map .board-map-label').allTextContents()).map(t => t.trim())).length === 3), `three labels: ${words}`)
  assert.deepEqual(words.map(w => w[0]).sort(), ['1', '2', '3'], `each part's number: ${words}`)
  assert.ok(!words.some(w => w.startsWith('Lane')), `no lane named: ${words}`)
  // Step through on the map opens the bar on the first part
  await page.locator('.board-map-step').click()
  assert.ok(await until(async () => (await bar()) === '1 of 3 1. Start here'), `Step through: part 1 (${await bar()})`)
  await page.getByRole('button', { name: 'Close the step bar' }).click()
  assert.ok(await until(async () => (await bar()) === ''), 'its × closed the bar')
  await page.getByRole('button', { name: 'Close the map' }).click()
  // (its cards off the board: the snapshot lists the first 100 cards, and later tests look for theirs in it)
  await dropTestSpace('Steps e2e', [])
})

test("a group left with nothing in it: Claude's is taken off, the user's stays and Claude is told", async () => {
  await page.keyboard.press('Escape')
  await spaceForTest('Empty groups e2e')
  const act = async steps => {
    const r = await agent('act', { steps })
    assert.notEqual(r.output.ok, false, JSON.stringify(r.output))
    return r.output
  }
  const sections = async () => (await api('/api/board')).cards.filter(c => c.type === 'section' && /^(Inbox|Keep|Mine)$/.test(c.title)).map(c => c.title)
  await act([
    { ref: 'Board', action: 'addSticky', args: ['Move me\n\nout'] },
    { ref: 'Board', action: 'addSticky', args: ['Stay put\n\nhere'] },
  ])
  await note('Stay put').waitFor()
  await page.waitForTimeout(600)
  await act([
    { ref: 'Board', action: 'addSection', args: ['Inbox', ['Move me']] },
    { ref: 'Board', action: 'addSection', args: ['Keep', ['Stay put']] },
  ])
  assert.ok(await until(async () => (await sections()).includes('Inbox') && (await sections()).includes('Keep')), `both groups made: ${await sections()}`)
  await page.waitForTimeout(600)
  // Claude moves the only card out of its own group: the group goes with the answer saying so
  const moved = await act([{ ref: 'Move me', action: 'moveToSection', args: ['Keep'] }])
  assert.match(moved.layout?.removedEmpty ?? '', /"Inbox" had nothing left/, `the answer says so: ${JSON.stringify(moved.layout)}`)
  assert.ok(await until(async () => !(await sections()).includes('Inbox')), `the empty group is gone: ${await sections()}`)
  assert.ok((await sections()).includes('Keep'), 'the other stays')

  // a group the user made (Ctrl+Alt+G) around a card: emptied, it stays, and Claude is told
  await act([{ ref: 'Board', action: 'addSticky', args: ['Lone card\n\nalone'] }])
  await note('Lone card').waitFor()
  await page.waitForTimeout(600)
  await clearSelection()
  await note('Lone card').click({ position: { x: 150, y: 60 } })
  await page.keyboard.press('Control+Alt+g')
  await until(() => page.evaluate(() => document.activeElement?.matches('.section-title input')))
  await page.waitForTimeout(400)
  await page.locator('.section-title input').fill('Mine')
  await page.locator('.section-title input').press('Enter')
  assert.ok(await until(async () => (await sections()).includes('Mine')), `the user's group: ${await sections()}`)
  await page.waitForTimeout(600)
  const out = await act([{ ref: 'Lone card', action: 'moveToSection', args: ['Keep'] }])
  assert.match(out.layout?.emptyNow ?? '', /"Mine" has nothing left/, `Claude is told: ${JSON.stringify(out.layout)}`)
  await page.waitForTimeout(600)
  assert.ok((await sections()).includes('Mine'), "the user's group stays")
  await dropTestSpace('Empty groups e2e', [])
})

test('a chat keeps to its own board: its new cards, diagrams and groups go there while the user reads another, and the view stays', async () => {
  const as = (chat, steps) => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool: 'act', input: { steps }, agent: 'claude-code', label: `Claude · ${chat}`, chat }) })
  await page.keyboard.press('Escape')
  await spaceForTest('Home chat e2e')
  // the chat makes a card on the board shown: that is its board now
  const first = await as('home-chat', [{ ref: 'Board', action: 'addSticky', args: ['First from the home chat'] }])
  assert.notEqual(first.output?.ok, false, JSON.stringify(first.output).slice(0, 300))
  await note('First from the home chat').waitFor()
  // the user goes to read another board
  await spaceForTest('Reading e2e')
  const shown = async () => (await api('/api/board')).space
  let reading
  assert.ok(await until(async () => { const b = await api('/api/board'); reading = b.spaces.find(s => s.name === 'Reading e2e')?.id; return !!reading && b.space === reading }), 'the board shows Reading e2e')
  // the chat goes on: its card goes to its own board, and the user stays where they are reading
  const next = await as('home-chat', [{ ref: 'Board', action: 'addSticky', args: ['Second from the home chat'] }])
  assert.notEqual(next.output?.ok, false, JSON.stringify(next.output).slice(0, 300))
  assert.match(next.output.placed ?? '', /"Home chat e2e", the board this chat works on/, `the answer says where: ${JSON.stringify(next.output).slice(0, 400)}`)
  const b = await api('/api/board')
  const home = b.spaces.find(s => s.name === 'Home chat e2e').id
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.type === 'note' && c.space === home && c.ref && /Second from the home chat/.test(fs.readFileSync(path.join(notesDir, c.ref), 'utf8')))), 'the card is on its board')
  assert.equal(await shown(), reading, 'the user still sees the board they were reading')
  assert.equal(await page.locator('.react-flow__node-note', { hasText: 'Second from the home chat' }).count(), 0, 'and nothing arrived there')
  // a diagram and a group go there too, laid out on that board, and the view stays
  const drawn = await as('home-chat', [{ ref: 'Board', action: 'drawLayout', args: [{ kind: 'flow', title: 'Home flow', steps: ['Gather', 'Check', 'Send'] }] }])
  assert.notEqual(drawn.output?.ok, false, JSON.stringify(drawn.output).slice(0, 400))
  assert.equal(drawn.output.steps[0].result.drawn.shapes, 4, 'three blocks and the title')
  const grouped = await as('home-chat', [{ ref: 'Board', action: 'addSection', args: ['Home group', ['First from the home chat', 'Second from the home chat']] }])
  assert.notEqual(grouped.output?.ok, false, JSON.stringify(grouped.output).slice(0, 400))
  const blocks = b => b.cards.filter(c => c.type === 'shape' && ['Gather', 'Check', 'Send'].some(w => (c.shape?.text || '').includes(w)))
  let after
  await until(async () => { after = await api('/api/board'); return blocks(after).length === 3 && after.cards.some(c => c.type === 'section' && c.title === 'Home group') })
  const shapes = blocks(after)
  assert.equal(shapes.length, 3, `the blocks are saved: ${JSON.stringify(after.cards.filter(c => c.type === 'shape').map(c => [c.space, c.shape])).slice(0, 600)} ${JSON.stringify(drawn.output).slice(0, 600)}`)
  assert.ok(shapes.every(c => c.space === home), `the diagram is on the chat's board: ${JSON.stringify(shapes.map(c => c.space))}`)
  const group = after.cards.find(c => c.type === 'section' && c.title === 'Home group')
  assert.equal(group?.space, home, 'the group is on the chat\'s board')
  const inGroup = after.cards.filter(c => c.type === 'note' && c.space === home && c.x >= group.x && c.y >= group.y && c.x + (c.w || 0) <= group.x + group.w && c.y + (c.h || 0) <= group.y + group.h)
  assert.equal(inGroup.length, 2, 'both notes inside it')
  assert.equal(await shown(), reading, 'the user still sees the board they were reading')
  assert.equal(await page.locator('.react-flow__node', { hasText: 'Gather' }).count(), 0, 'and no diagram arrived there')
  // a board named in the step still wins
  const named = await as('home-chat', [{ ref: 'Board', action: 'addSticky', args: ['Put here on purpose', 'Reading e2e'] }])
  assert.equal(named.output.placed, undefined, 'no redirect when a board is named')
  await note('Put here on purpose').waitFor()
  // and when the user goes there, it's all in place
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Home chat e2e'] }] })
  await note('Second from the home chat').waitFor()
  await page.locator('.react-flow__node', { hasText: 'Gather' }).first().waitFor()
  await dropTestSpace('Reading e2e', [])
  await dropTestSpace('Home chat e2e', [])
})

test("a chat working on a board the user isn't reading: a card goes into a group there, open or tucked, without opening it; bringTogether and tucking say so instead (18 Dec)", async () => {
  const as = (steps, chat = 'away-chat') => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool: 'act', input: { steps }, agent: 'claude-code', label: `Claude · ${chat}`, chat }) })
  await page.keyboard.press('Escape')
  await spaceForTest('Away groups e2e')
  const made = await as([
    { ref: 'Board', action: 'addSticky', args: ['Away one'] },
    { ref: 'Board', action: 'addSticky', args: ['Away two'] },
    { ref: 'Board', action: 'addSection', args: ['Away group', ['Away one']] },
  ])
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await note('Away one').waitFor()
  await spaceForTest('Away reading e2e')
  let reading, away
  assert.ok(
    await until(async () => {
      const b = await api('/api/board')
      reading = b.spaces.find(s => s.name === 'Away reading e2e')?.id
      away = b.spaces.find(s => s.name === 'Away groups e2e')?.id
      return !!reading && !!away && b.space === reading
    }),
    'the user reads another board',
  )
  // bringTogether would pack up the board the user is reading: nothing runs, and Claude is told how to say which
  const packed = await as([{ ref: 'Board', action: 'bringTogether' }])
  assert.match(JSON.stringify(packed.output), /nothing ran/, `refused: ${JSON.stringify(packed.output).slice(0, 300)}`)
  assert.match(JSON.stringify(packed.output), /switchSpace\(\\"Away groups e2e\\"\)/, 'it says how to do it on its own board')
  // into the open group on its own board: in it there, and the user stays where they are
  const moved = await as([{ ref: 'Away two', action: 'moveToSection', args: ['Away group'] }])
  assert.notEqual(moved.output?.ok, false, JSON.stringify(moved.output).slice(0, 300))
  assert.match(JSON.stringify(moved.output), /In the group \\"Away group\\" on the board \\"Away groups e2e\\"/, JSON.stringify(moved.output).slice(0, 300))
  const inGroup = (b, words) => {
    const g = b.cards.find(c => c.type === 'section' && c.title === 'Away group')
    const c = b.cards.find(c => c.type === 'note' && c.space === away && c.ref && fs.readFileSync(path.join(notesDir, c.ref), 'utf8').includes(words))
    return { g, c, inside: !!g && !!c && c.x >= g.x && c.y >= g.y && c.x + (c.w || 0) <= g.x + g.w && c.y + (c.h || 0) <= g.y + g.h }
  }
  assert.ok(await until(async () => inGroup(await api('/api/board'), 'Away two').inside), `in the group: ${JSON.stringify(inGroup(await api('/api/board'), 'Away two'))}`)
  assert.equal((await api('/api/board')).space, reading, 'the user still reads their board')
  // tucking it needs its board in view: said, not done on the board shown
  const tuck = await as([{ ref: 'Board', action: 'tuckSection', args: ['Away group'] }])
  assert.match(JSON.stringify(tuck.output), /not the one the user is looking at/, JSON.stringify(tuck.output).slice(0, 300))
  // the group tucked on its board (by the user, there), then the user reads elsewhere again
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Away groups e2e'] }, { ref: 'Board', action: 'tuckSection', args: ['Away group'] }, { ref: 'Board', action: 'switchSpace', args: ['Away reading e2e'] }] })
  assert.ok(await until(async () => (await api('/api/board')).space === reading), 'back on the board read')
  const third = await as([{ ref: 'Board', action: 'addSticky', args: ['Away three'] }])
  assert.notEqual(third.output?.ok, false, JSON.stringify(third.output).slice(0, 300))
  const into = await as([{ ref: 'Away three', action: 'moveToSection', args: ['Away group'] }])
  assert.notEqual(into.output?.ok, false, JSON.stringify(into.output).slice(0, 300))
  assert.match(JSON.stringify(into.output), /tucked away: it comes back with the group/, JSON.stringify(into.output).slice(0, 300))
  let b1
  assert.ok(await until(async () => { b1 = await api('/api/board'); const { g, c } = inGroup(b1, 'Away three'); return !!g?.tucked && c?.inside === g.id }), `held by the tucked group: ${JSON.stringify(inGroup(b1, 'Away three'))}`)
  assert.equal(b1.space, reading, 'the user still reads their board')
  assert.equal(await page.locator('.react-flow__node-section', { hasText: 'Away group' }).count(), 0, 'the group did not come out on the board read')
  // brought back on its board: the card is in it
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Away groups e2e'] }, { ref: 'Board', action: 'tuckSection', args: ['Away group', false] }] })
  await note('Away three').waitFor()
  assert.ok(await until(async () => inGroup(await api('/api/board'), 'Away three').inside), 'in the group once it is back')
  await dropTestSpace('Away reading e2e', [])
  await dropTestSpace('Away groups e2e', [])
})

test('what Claude shows lands clear of a group in the middle of the view, not in it or half across it (16 Dec)', async () => {
  await page.keyboard.press('Escape')
  await spaceForTest('Show clear e2e')
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Held one'] }, { ref: 'Board', action: 'addSection', args: ['Busy group', ['Held one']] }, { ref: 'Held one', action: 'focus' }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  await page.waitForTimeout(800)
  const file = path.join(T, 'show-clear.md')
  fs.writeFileSync(file, '# Show clear\n\nA page Claude shows.\n')
  const shown = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [file] }] })
  assert.notEqual(shown.output?.ok, false, JSON.stringify(shown).slice(0, 300))
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  let b, g, c
  assert.ok(
    await until(async () => {
      b = await api('/api/board')
      g = b.cards.find(x => x.type === 'section' && x.title === 'Busy group')
      c = b.cards.find(x => x.type === 'item' && x.space === g?.space && String(x.ref || '').length && b.items?.find?.(i => i.id === x.ref)?.title === 'show-clear.md')
      c ??= b.cards.filter(x => x.type === 'item' && x.space === g?.space).pop()
      return !!g && !!c && !overlaps({ x: c.x, y: c.y, w: c.w || 400, h: c.h || 300 }, { x: g.x, y: g.y - 40, w: g.w, h: g.h + 40 })
    }, 6000),
    `clear of the group: ${JSON.stringify({ g, c })}`,
  )
  await dropTestSpace('Show clear e2e', [])
})

test('moveSection: Claude moves a group whole, what is in it and all, beside a card, clear of what else is there (16 Dec)', async () => {
  await page.keyboard.press('Escape')
  await spaceForTest('Move group e2e')
  const made = await agent('act', {
    steps: [
      { ref: 'Board', action: 'addSticky', args: ['Anchor card'] },
      { ref: 'Board', action: 'addSticky', args: ['Group card A'] },
      { ref: 'Board', action: 'addSticky', args: ['Group card B'] },
      { ref: 'Board', action: 'addSection', args: ['Moving group', ['Group card A', 'Group card B']] },
    ],
  })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  await page.waitForTimeout(600)
  const moved = await agent('act', { steps: [{ ref: 'Board', action: 'moveSection', args: ['Moving group', 'Anchor card', 'below'] }] })
  assert.notEqual(moved.output?.ok, false, JSON.stringify(moved).slice(0, 300))
  assert.match(JSON.stringify(moved.output), /Moved the group \\"Moving group\\" with the 2 things in it below/, JSON.stringify(moved.output).slice(0, 300))
  let b, g
  const sp = (await api('/api/board')).spaces.find(s => s.name === 'Move group e2e').id
  await until(async () => { b = await api('/api/board'); g = b.cards.find(c => c.type === 'section' && c.title === 'Moving group'); return g && g.y > 600 }, 4000)
  const notes = b.cards.filter(c => c.type === 'note' && c.space === sp).map(c => ({ ...c, text: fs.readFileSync(path.join(notesDir, c.ref), 'utf8') }))
  const anchor = notes.find(c => /Anchor card/.test(c.text))
  const inG = notes.filter(c => /Group card/.test(c.text))
  assert.ok(g.y >= anchor.y + (anchor.h || 0), `below the anchor: ${JSON.stringify({ g, anchor })}`)
  assert.equal(inG.filter(c => c.x >= g.x && c.y >= g.y && c.x + (c.w || 0) <= g.x + g.w && c.y + (c.h || 0) <= g.y + g.h).length, 2, 'its cards went with it')
  const bad = await agent('act', { steps: [{ ref: 'Board', action: 'moveSection', args: ['Moving group', 'Group card A'] }] })
  assert.match(JSON.stringify(bad.output), /inside the group/, 'not beside its own card')
  await featureShot('move-group')
  await dropTestSpace('Move group e2e', [])
})

test("a group's colour is its own Undo: the step before it stays", async () => {
  await spaceForTest('Group colour')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Paint me'] }] })
  await note('Paint me').waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Colours', ['Paint me']] }] })
  const group = page.locator('.react-flow__node-section', { hasText: 'Colours' })
  await group.waitFor()
  const colour = async () => (await api('/api/board')).cards.find(c => c.type === 'section' && c.title === 'Colours')?.color
  // (a change of the person's own first: with no step for the colour, one Undo took back both)
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Moved by hand'] }] })
  await note('Moved by hand').waitFor()
  const id = await note('Moved by hand').getAttribute('data-id')
  const x = async () => (await api('/api/board')).cards.find(c => c.id === id)?.x
  await page.waitForTimeout(900)
  await selectOnly(note('Moved by hand'))
  const from = await until(x)
  await page.keyboard.press('Control+ArrowRight')
  assert.ok(await until(async () => (await x()) > from), 'moved')
  const to = await x()
  await clearSelection()
  await group.getByText('Colours').first().click({ button: 'right' })
  await page.locator('.sticky-swatches [aria-label]:not([aria-label="No colour"])').first().click()
  assert.ok(await until(colour), 'coloured')
  await clearSelection()
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => !(await colour())), 'Undo takes the colour off')
  assert.equal(await group.count(), 1, 'and leaves the group')
  assert.equal(await x(), to, 'and the move before it')
  await dropTestSpace('Group colour', [{ ref: 'Moved by hand', action: 'remove' }, { ref: 'Colours', action: 'remove' }, { ref: 'Paint me', action: 'remove' }])
})

test('a group dropped into another by hand is said, and Take it out puts it back beside that group (18 Dec)', async () => {
  await page.keyboard.press('Escape')
  await spaceForTest('Nest drop e2e')
  const made = await agent('act', {
    steps: [
      ...['Outer one', 'Outer two', 'Outer three', 'Outer four'].map(t => ({ ref: 'Board', action: 'addSticky', args: [t] })),
      { ref: 'Board', action: 'addSection', args: ['Outer box', ['Outer one', 'Outer two', 'Outer three', 'Outer four']] },
      { ref: 'Board', action: 'addSticky', args: ['Small card'] },
      { ref: 'Board', action: 'addSection', args: ['Small box', ['Small card']] },
      { ref: 'Board', action: 'moveSection', args: ['Small box', 'Outer box', 'below'] },
      { ref: 'Board', action: 'bringTogether' },
    ],
  })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 400))
  await page.waitForTimeout(900)
  const section = t => page.locator('.react-flow__node-section', { hasText: t }).first()
  const title = section('Small box').locator('.section-title')
  const outer = await section('Outer box').boundingBox()
  const t = await title.boundingBox()
  const small = await section('Small box').boundingBox()
  // dragged by its title so its middle lands in the middle of the big group
  const to = { x: outer.x + outer.width / 2 - small.width / 2 + (t.x - small.x) + 20, y: outer.y + outer.height / 2 - small.height / 2 + (t.y - small.y) + t.height / 2 }
  await page.mouse.move(t.x + 20, t.y + t.height / 2)
  await page.mouse.down()
  await page.mouse.move(t.x + 24, t.y + t.height / 2 + 4)
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
  const toast = page.getByRole('status').filter({ hasText: '"Small box" is now inside "Outer box"' }).first()
  await toast.waitFor()
  await featureShot('group-dropped-in-group')
  await toast.getByRole('button', { name: 'Take it out' }).click()
  const box = async n => (await api('/api/board')).cards.find(c => c.type === 'section' && c.title === n)
  assert.ok(
    await until(async () => {
      const o = await box('Outer box')
      const sm = await box('Small box')
      return !!(o && sm) && sm.x >= o.x + o.w
    }),
    `beside it, outside: ${JSON.stringify([await box('Outer box'), await box('Small box')])}`,
  )
  await dropTestSpace('Nest drop e2e', [])
})

test('Delete on a group takes it off with its cards, and one Undo brings them all back (19 Dec)', async () => {
  await page.keyboard.press('Escape')
  await spaceForTest('Delete group e2e')
  const made = await agent('act', {
    steps: [
      { ref: 'Board', action: 'addSticky', args: ['Gone one'] },
      { ref: 'Board', action: 'addSticky', args: ['Gone two'] },
      { ref: 'Board', action: 'addSection', args: ['Delete box', ['Gone one', 'Gone two']] },
    ],
  })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 400))
  await page.locator('.react-flow__node-section', { hasText: 'Delete box' }).first().locator('.section-title').click()
  await page.keyboard.press('Delete')
  assert.ok(await until(async () => (await page.locator('.react-flow__node-section', { hasText: 'Delete box' }).count()) === 0), 'the group is off')
  assert.ok(await until(async () => (await page.locator('.react-flow__node', { hasText: /Gone (one|two)/ }).count()) === 0), 'its cards went with it')
  await page.getByRole('status').filter({ hasText: '3 cards taken off the board' }).first().waitFor()
  await undo()
  assert.ok(await until(async () => (await page.locator('.react-flow__node', { hasText: /Gone (one|two)/ }).count()) === 2), 'Undo brings the cards back')
  assert.ok(await until(async () => (await page.locator('.react-flow__node-section', { hasText: 'Delete box' }).count()) === 1), 'and the group')
  await dropTestSpace('Delete group e2e', [])
})

test('a comment wakes a listening Claude only when it says @Claude, and brings the notes left before it', async () => {
  const waiting = fetch(`${base}/api/agent/wait?label=${encodeURIComponent('Claude · mentions')}`, { headers: H }).then(r => r.json())
  let woke = null
  waiting.then(r => (woke = r))
  await page.waitForTimeout(300)
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card: 'shared', text: 'first thought, for later', by: 'you' }) })
  await page.waitForTimeout(1500)
  assert.equal(woke, null, 'a plain comment leaves Claude be')
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card: 'shared', text: '@Claude have a look at both', by: 'you' }) })
  assert.ok(await until(async () => woke !== null, 5000), 'the @Claude comment woke it')
  const said = JSON.stringify(woke)
  assert.ok(said.includes('first thought, for later') && said.includes('have a look at both'), `it carries both notes: ${said.slice(0, 300)}`)
  // sent with the switch: no @Claude in the words, it wakes Claude all the same
  const again = fetch(`${base}/api/agent/wait?label=${encodeURIComponent('Claude · mentions')}`, { headers: H }).then(r => r.json())
  let woke2 = null
  again.then(r => (woke2 = r))
  await page.waitForTimeout(300)
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card: 'shared', text: 'and the totals?', by: 'you', toClaude: true }) })
  assert.ok(await until(async () => woke2 !== null, 5000), 'the switch woke it')
  assert.ok(JSON.stringify(woke2).includes('and the totals?'))
  assert.equal((await api('/api/comments')).cards.shared.at(-1).to, 'Claude', 'kept as sent to Claude')
})

test("a comment for Claude with no chat listening says so, and one press takes its words to Cockpit's own chat, where Enter sends them; no copy is left for the next listener", async () => {
  await orbAside(false)
  await spaceForTest('Nobody listening e2e')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Unheard card'] }] })
  await note('Unheard card').waitFor()
  await clearSelection()
  const card = (await api('/api/board')).cards.find(c => c.type === 'note' && /Unheard card/.test(c.ref))?.id ?? (await note('Unheard card').getAttribute('data-id'))
  await api('/api/comments', { method: 'POST', body: JSON.stringify({ card, text: '@Claude is this still right?', by: 'you' }) })
  const toast = page.locator('.toast', { hasText: 'No chat is listening now' })
  await toast.waitFor()
  await toast.getByRole('button', { name: "Ask in Cockpit's chat" }).click()
  const box = page.getByRole('textbox', { name: /^Message to / })
  await box.waitFor()
  assert.ok(await until(async () => (await box.inputValue()) === '@Claude is this still right?'), `its words are in the line: ${await box.inputValue()}`)
  assert.equal(await page.locator('.orb-chip', { hasText: 'Unheard card' }).count(), 1, 'about its card')
  // the copy that waited is gone: a chat that listens now isn't handed it
  let woke = null
  const listener = fetch(`${base}/api/agent/wait?label=${encodeURIComponent('Claude · late')}`, { headers: H }).then(r => r.json()).then(r => (woke = r))
  await page.waitForTimeout(1200)
  assert.equal(woke, null, `nothing waited for it: ${JSON.stringify(woke)}`)
  await api('/api/agent/ping', { method: 'POST', body: JSON.stringify({ text: 'done' }) })
  await listener
  // nothing was sent until Enter
  assert.equal(await page.locator('.orb-you', { hasText: 'is this still right?' }).count(), 0, 'not sent by itself')
  await box.press('Enter')
  await page.locator('.orb-whisper').getByText(/is this still right\?/).waitFor()
  await dropTestSpace('Nobody listening e2e', [])
})

test('a working card comes with its name and a line for a note to Claude; F2 renames a file card; in Focus a new card is put aside', async () => {
  await page.keyboard.press('Escape')
  // (its own board: Focus lays out what is on the board shown, and Main is full by now)
  await spaceForTest('Working card e2e')
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addPage', args: ['Working card test', '<p>Fill me in</p><input id="a1">'] }, { ref: 'Working card test', action: 'focus' }] })
  assert.equal(made.output.ok, true, `named from the start, so the next step finds it by name: ${JSON.stringify(made.output).slice(0, 300)}`)
  const card = page.locator('.react-flow__node-item', { hasText: 'Working card test' }).first()
  await card.waitFor()
  const id = await card.getAttribute('data-id')
  const byId = page.locator(`.react-flow__node[data-id="${id}"]`)
  // the page ends with "Anything else for Claude", part of the form: kept with it, read with it
  const extra = byId.frameLocator('iframe').getByLabel('Anything else for Claude')
  await extra.fill('Also: it is due on Friday')
  let typed
  assert.ok(await until(async () => {
    const r = await agent('act', { steps: [{ ref: 'Working card test', action: 'read' }] })
    typed = r.output?.steps?.[0]?.result?.typed
    return typed?.fields?.['#cockpit-anything-else'] === 'Also: it is due on Friday'
  }, 8000), `Claude reads it with the rest of the form: ${JSON.stringify(typed)}`)

  // F2 renames it on the board
  await byId.locator('.card-head').click({ position: { x: 12, y: 12 } })
  await page.keyboard.press('F2')
  const box = byId.locator('.note-title-input')
  await box.waitFor()
  await box.fill('Renamed working card')
  await box.press('Enter')
  assert.ok(await until(async () => (await byId.locator('.note-title').innerText()).includes('Renamed working card')), 'renamed')

  // Focus on it, then a new card: put aside (out of sight, in the list); back out, it shows
  await byId.locator('.card-head').click({ position: { x: 12, y: 12 } })
  await page.keyboard.press('Shift+Z')
  await page.locator('.focus-bar').waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Arrived during focus'] }] })
  const late = page.locator('.react-flow__node-note', { hasText: 'Arrived during focus' }).first()
  await late.waitFor({ state: 'attached' })
  assert.ok(await until(async () => !(await late.isVisible())), 'out of sight')
  await page.locator('.focus-bar').getByRole('button', { name: /Put aside/ }).click()
  assert.ok(await until(async () => (await page.locator('.focus-aside-item', { hasText: 'Arrived during focus' }).count()) === 1), 'in the Put aside list')
  // Esc closes the list, then (once it has gone) the next Esc ends Focus
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.focus-aside').count()) === 0), 'the list closed')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.focus-bar[role=status]').count()) === 0 && (await late.isVisible())), `everything back, and it shows (focus bar: ${await page.locator('.focus-bar[role=status]').count()})`)
})

test('an agent found on this PC is offered only once the window is in front of someone: in the background it waits, and is not counted as offered', async () => {
  const two = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await two.addInitScript(() => {
      window.__agentOffer = 300
      window.__shown = 'hidden'
      Object.defineProperty(document, 'visibilityState', { get: () => window.__shown })
    })
    await two.route('**/api/harnesses', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: 'e2e-agent', name: 'E2E agent', installed: true, connected: 'no' }]) }))
    await two.goto(base + '/')
    await two.locator('.react-flow').waitFor()
    await two.waitForTimeout(1500)
    const offered = () => two.evaluate(() => localStorage.getItem('cockpit.agentsOffered') || '')
    const toast = two.locator('.toast', { hasText: 'E2E agent is on this PC' })
    assert.equal(await toast.count(), 0, 'nobody is looking: not offered')
    assert.ok(!(await offered()).includes('e2e-agent'), 'nor counted as offered')
    await two.evaluate(() => {
      window.__shown = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await toast.waitFor()
    assert.ok((await offered()).includes('e2e-agent'), 'offered now, once')
  } finally {
    await two.close()
  }
})

test('two windows: a save from a board another window has changed since is merged into it, never written over', async () => {
  await clearSelection()
  const two = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await two.goto(base + '/')
    await until(async () => (await two.locator('.react-flow__node').count()) >= 4, 15000)
    await two.waitForTimeout(800)
    // window one makes a sticky; window two makes another
    const before = new Set((await api('/api/board')).cards.map(c => c.id))
    // (each window in front and clicked on empty board before its N, as a person would)
    await page.bringToFront()
    // (bare board: an earlier test's card can sit at EMPTY, and N would go into it)
    const bare = await bareSpot()
    await page.mouse.click(bare.x, bare.y)
    await page.keyboard.press('n')
    const one = await until(async () => (await api('/api/board')).cards.find(c => c.type === 'note' && !before.has(c.id)), 10000)
    assert.ok(one, "window one's sticky is saved")
    await page.keyboard.press('Escape')
    await two.bringToFront()
    // window two shows window one's sticky by now, and N there would open that empty one: it makes its own from words
    await two.mouse.move(EMPTY.x + 400, EMPTY.y)
    await two.evaluate(() => {
      const dt = new DataTransfer()
      dt.setData('text/plain', 'Window two e2e')
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
    })
    const both = await until(async () => {
      const cards = (await api('/api/board')).cards
      const mine = cards.find(c => c.type === 'note' && !before.has(c.id) && c.id !== one.id)
      return mine && cards.some(c => c.id === one.id) ? mine : null
    }, 10000)
    assert.ok(both, "both stickies are on the board: window two's save didn't write over window one's")
    assert.ok(await until(async () => (await two.locator(`.react-flow__node[data-id="${one.id}"]`).count()) === 1), "and window two shows window one's")
    assert.ok(await until(async () => (await page.locator(`.react-flow__node[data-id="${both.id}"]`).count()) === 1), "window one shows window two's, no reload")
    // and then they're still: neither saves back what it just read from the other
    await page.waitForTimeout(1500)
    const rev = (await api('/api/board')).rev
    await page.waitForTimeout(2500)
    assert.equal((await api('/api/board')).rev, rev, 'no saving back and forth')
    await two.keyboard.press('Escape')
  } finally {
    await two.close()
    await page.bringToFront()
  }
})

test('a note changed elsewhere while you type: closing it keeps both (what you typed is added at its end)', async () => {
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Conflict test\n\nfirst line'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const c = await until(async () => {
    for (const x of (await api('/api/board')).cards.filter(x => x.type === 'note' && x.ref.startsWith('stickies/'))) {
      try {
        if (fs.readFileSync(path.join(notesDir, x.ref), 'utf8').startsWith('Conflict test')) return x
      } catch {}
    }
  })
  assert.ok(c, 'the sticky')
  const card = page.locator(`.react-flow__node[data-id="${c.id}"]`)
  await card.scrollIntoViewIfNeeded()
  await card.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\nmine line')
  // written elsewhere before that is saved (an agent, a sync)
  fs.writeFileSync(path.join(notesDir, c.ref), 'Conflict test\n\nchanged elsewhere\n')
  assert.ok(await until(async () => (await card.innerText()).includes('Changed elsewhere'), 8000), 'it says so')
  // the card goes (taken off the board): nothing typed is lost, nothing elsewhere written over
  await page.keyboard.press('Escape')
  await page.keyboard.press(process.platform === 'darwin' ? 'Backspace' : 'Delete')
  assert.ok(await until(async () => !(await api('/api/board')).cards.some(x => x.id === c.id)), 'off the board')
  const kept = await until(async () => {
    const t = fs.readFileSync(path.join(notesDir, c.ref), 'utf8')
    return t.includes('mine line') ? t : null
  })
  assert.ok(kept, 'what was typed is kept')
  assert.match(kept, /changed elsewhere/, 'and the other version')
})

test('a note changed elsewhere while you type, and the page closed or read again before you choose: both kept', async () => {
  await spaceForTest('Leave conflict e2e')
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Leave conflict\n\nfirst line'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-note', { hasText: 'Leave conflict' }).first()
  await card.waitFor()
  const id = await card.getAttribute('data-id')
  const c = await until(async () => (await api('/api/board')).cards.find(x => x.id === id))
  const file = path.join(notesDir, c.ref)
  await card.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\nmine, unsaved')
  fs.writeFileSync(file, 'Leave conflict\n\ntheirs\n')
  assert.ok(await until(async () => (await card.innerText()).includes('Changed elsewhere'), 8000), 'it says so')
  await page.keyboard.type(' and more')
  await page.reload()
  await page.locator('.react-flow__node').first().waitFor()
  assert.ok(await until(async () => /theirs[\s\S]*mine, unsaved and more/.test(fs.readFileSync(file, 'utf8')), 8000), fs.readFileSync(file, 'utf8'))
  assert.equal(fs.readFileSync(file, 'utf8').match(/mine, unsaved/g).length, 1, 'once')
  await dropTestSpace('Leave conflict e2e', [])
})

test("a table whose columns are set up elsewhere while a cell is typed in: the typing and the columns' setup are both kept", async () => {
  await spaceForTest('Table setup e2e')
  const rows = [['Item', 'Cost'], ['Fonts', '120'], ['Desks', '800']]
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Setup both', rows] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-table', { hasText: 'Setup both' })
  await card.waitFor()
  const ref = (await until(async () => (await api('/api/board')).cards.find(x => x.type === 'table' && /Setup both/.test(x.ref)))).ref
  const file = () => api(`/api/tables?p=${encodeURIComponent(ref)}`)
  const cell = (r, c) => card.locator(`[data-cell="${r}:${c}"]`)
  await cell(1, 0).click()
  await page.keyboard.press('End')
  const now = await file()
  // typed here, and set up in another window, before either is saved here
  await page.keyboard.type(' and icons')
  await api('/api/tables', { method: 'PUT', body: JSON.stringify({ path: ref, rows, baseMtime: now.mtime, meta: { ...now.meta, columns: [null, { type: 'currency', symbol: 'GH₵' }] } }) })
  assert.ok(await until(async () => (await file()).rows[1][0] === 'Fonts and icons'), 'the typing is saved')
  assert.ok(await until(async () => (await cell(1, 1).inputValue()) === 'GH₵ 120.00'), `the column's money shows here: ${await cell(1, 1).inputValue()}`)
  assert.equal((await file()).meta.columns[1].symbol, 'GH₵', 'and stays in the file')
  await dropTestSpace('Table setup e2e', [])
})

/** A sticky note made the way Claude makes one; its card once it's on the board. */
async function stickyMade(text) {
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: [text] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const first = text.split('\n')[0]
  const c = await until(async () => {
    for (const x of (await api('/api/board')).cards.filter(x => x.type === 'note' && x.ref.startsWith('stickies/'))) {
      try {
        if (fs.readFileSync(path.join(notesDir, x.ref), 'utf8').startsWith(first)) return x
      } catch {}
    }
  })
  assert.ok(c, `the sticky "${first}"`)
  const card = page.locator(`.react-flow__node[data-id="${c.id}"]`)
  await card.scrollIntoViewIfNeeded()
  return { c, card }
}

test('a sticky with a Markdown table shows the table; a click edits it, Esc shows the table again; a plain sticky stays plain', async () => {
  await clearSelection()
  const { card } = await stickyMade(`Folders\n\n| Folder | Job |\n|---|---|\n| src/lib | rules |\n\nSee [health](${base}/api/health)\nnext line`)
  // just made, it may have the cursor: elsewhere on the board, it shows formatted
  await clearSelection()
  const rich = card.locator('.editor.is-rich')
  const editing = card.locator('.cm-content[contenteditable="true"]')
  assert.ok(await until(async () => (await rich.count()) === 1), 'shown formatted')
  assert.equal(await card.locator('table th').first().innerText(), 'Folder')
  assert.ok((await card.locator('.md p', { hasText: 'next line' }).locator('br').count()) > 0, 'a line break in the note is kept')

  // selecting words with the mouse leaves it formatted
  const th = await card.locator('table th').first().boundingBox()
  await page.mouse.move(th.x + 2, th.y + th.height / 2)
  await page.mouse.down()
  await page.mouse.move(th.x + th.width - 2, th.y + th.height / 2, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  assert.equal(await rich.count(), 1, 'a selection is not a click to write')

  // a link opens, and isn't a click to write either
  const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 5000 }), card.locator('a', { hasText: 'health' }).click()])
  await popup.close()
  await page.bringToFront()
  assert.equal(await rich.count(), 1, 'the link opened; still formatted')

  // a click writes, with the cursor in the table it was on
  await card.locator('td', { hasText: 'rules' }).click()
  assert.ok(await until(async () => (await editing.count()) === 1, 3000), 'the editor came')
  // (it takes the cursor back from the board a moment after it comes: no one types sooner than that)
  await page.waitForTimeout(150)
  assert.equal(await rich.count(), 0)
  const line = await page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest('.cm-line')?.textContent || '')
  assert.match(line, /^\| Folder/, 'the cursor is at the table')

  // its own search keeps the editor; Esc closes the search, Esc again leaves the note, formatted
  await page.keyboard.press('ControlOrMeta+f')
  assert.ok(await until(async () => (await card.locator('.cm-search').count()) === 1, 2000), 'search opened')
  assert.equal(await editing.count(), 1, 'still writing while searching')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await rich.count()) === 1, 3000), 'formatted again')
  assert.equal(await card.locator('table').count(), 1)

  // a sticky of plain lines is shown as before: its lines (or its editor), never formatted
  const plain = (await stickyMade('Groceries\n\neggs\nmilk')).card
  await clearSelection()
  assert.equal(await plain.locator('.cm-content').count(), 1)
  assert.equal(await plain.locator('.editor.is-rich').count(), 0)
})

test('a plain sticky turns formatted: when an agent writes a table into it, and when a heading is typed in it and the cursor leaves', async () => {
  await clearSelection()
  const { c, card } = await stickyMade('Groceries list\n\neggs')
  await clearSelection()
  const rich = card.locator('.editor.is-rich')
  assert.equal(await rich.count(), 0, 'plain lines stay plain')
  fs.writeFileSync(path.join(notesDir, c.ref), 'Groceries list\n\n| Item | Qty |\n|---|---|\n| eggs | 6 |\n')
  // (once the note has it: a click elsewhere lets it rest, formatted)
  assert.ok(await until(async () => (await card.innerText()).includes('Item'), 5000), 'the change came in')
  await clearSelection()
  assert.ok(await until(async () => (await card.locator('.editor.is-rich table').count()) === 1, 10000), 'the table an agent wrote shows formatted')

  const todo = (await stickyMade('Todo for Friday\n\nfirst')).card
  // (a new card can land on the usual empty spot: a click well to the right of every card instead)
  const elsewhere = () => page.mouse.click(1340, 250)
  await page.keyboard.press('Escape')
  await elsewhere()
  await todo.locator('.cm-content').click()
  // (the first note written in fetches the editor: a person types once the cursor is there)
  assert.ok(await until(() => todo.locator('.cm-content').evaluate(el => el.contains(document.activeElement))), 'the cursor is in it')
  await page.waitForTimeout(150)
  await page.keyboard.press('ControlOrMeta+End')
  // (Enter in a list carries it on, as a person typing it sees)
  await page.keyboard.type('\n\n# Title\n\n- a\nb')
  await elsewhere()
  assert.ok(await until(async () => (await todo.locator('.editor.is-rich h1').count()) === 1, 3000), 'formatted once the cursor left')
  assert.equal(await todo.locator('.editor.is-rich h1').innerText(), 'Title')
  assert.equal(await todo.locator('.editor.is-rich li').count(), 2)
})

test("on the board, a sticky's picture from the web is a link, and a link to a file beside it doesn't leave the board", async () => {
  await clearSelection()
  const { card } = await stickyMade('Pictures and files\n\n- see ![a chart](https://example.invalid/chart.png)\n- and [the plan](plan.md)\n\n<img src="https://example.invalid/pixel.gif" alt="pixel"> <video poster="https://example.invalid/p.jpg"></video>\n\n- [x] Done thing\n- [ ] Open thing\n\n<input type="text" value="typed">')
  await clearSelection()
  await card.locator('.editor.is-rich').waitFor()
  assert.equal(await card.locator('img[src], video').count(), 0, 'nothing loaded from the web by itself, raw HTML neither')
  assert.equal(await card.locator('a', { hasText: 'Picture: a chart' }).getAttribute('href'), 'https://example.invalid/chart.png')
  // a checklist keeps its ticks (which can't be changed there), and no other form part shows
  const ticks = card.locator('input')
  assert.equal(await ticks.count(), 2, 'only the two ticks')
  assert.deepEqual(await ticks.evaluateAll(els => els.map(e => [e.type, e.checked, e.disabled])), [['checkbox', true, true], ['checkbox', false, true]])
  const url = page.url()
  await card.locator('a', { hasText: 'the plan' }).click()
  await page.waitForTimeout(300)
  assert.equal(page.url(), url, 'still on the board')
  assert.equal(await card.locator('.editor.is-rich').count(), 1)
})

test('a picture kept beside a note or a document shows in it, written the Markdown way or as HTML', async () => {
  await clearSelection()
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
  const folder = path.join(home, 'beside-e2e')
  fs.mkdirSync(path.join(folder, 'pics'), { recursive: true })
  fs.writeFileSync(path.join(folder, 'pics', 'dot.png'), png)
  fs.writeFileSync(path.join(folder, 'With pictures.md'), '# With pictures\n\n![one](pics/dot.png)\n\n<img src="pics/dot.png" alt="two">\n')
  fs.writeFileSync(path.join(notesDir, 'stickies', 'dot.png'), png)
  const { card } = await stickyMade('Beside a note\n\n## Its pictures\n\n![one](dot.png) <img src="dot.png" alt="two">')
  await clearSelection()
  const out = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [path.join(folder, 'With pictures.md')] }, { ref: 'With pictures', action: 'focus' }] })
  assert.notEqual(out.output?.ok, false, JSON.stringify(out).slice(0, 300))
  for (const [what, where] of [['the document', page.locator('.react-flow__node-item', { hasText: 'With pictures' })], ['the note', card]]) {
    const all = () => where.locator('.md img, .editor.is-rich img').evaluateAll(imgs => imgs.map(i => [i.alt, i.complete && i.naturalWidth > 0]))
    assert.ok(await until(async () => JSON.stringify(await all()) === '[["one",true],["two",true]]'), `${what}: ${JSON.stringify(await all())}`)
  }
})

test("the pill shows a listening chat only on its own board, and Stop listening there stops that chat", async () => {
  await page.keyboard.press('Escape')
  await spaceForTest('Pill home e2e')
  // the chat makes a card here: this is its board
  const made = await api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool: 'act', input: { steps: [{ ref: 'Board', action: 'addSticky', args: ['From the pill chat'] }] }, agent: 'claude-code', label: 'Claude · pill-chat', chat: 'pill-chat' }) })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await note('From the pill chat').waitFor()
  const ac = new AbortController()
  const heard = fetch(`${base}/api/agent/wait?label=${encodeURIComponent('Claude · pill-chat')}&chat=pill-chat`, { headers: H, signal: ac.signal }).then(r => r.json(), () => null)
  const tell = page.locator('.agent-pill .tell-btn', { hasText: 'Tell Claude' })
  await tell.waitFor()
  // on another board: not this board's chat, so no pill for it
  await spaceForTest('Pill other e2e')
  assert.ok(await until(async () => (await tell.count()) === 0), 'not shown on a board it does not work on')
  // back on its board: there again, and Stop listening stops it
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Pill home e2e'] }] })
  await tell.waitFor()
  await page.locator('.agent-pill .tell-stop').click()
  const got = await Promise.race([heard, new Promise(r => setTimeout(() => r('no answer'), 5000))])
  assert.equal(got?.stopped, true, `the chat is stopped: ${JSON.stringify(got)}`)
  ac.abort()
  await dropTestSpace('Pill other e2e', [])
  await dropTestSpace('Pill home e2e', [])
})

test('in Focus, an agent switching or making a space is told to bring everything back first; bringing back twice is fine', async () => {
  await clearSelection()
  // (a card of its own, in the space shown)
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Focus guard test\n\nhere'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  await page.waitForTimeout(600)
  // (the user's own Focus: one an agent turned on, it leaves by itself)
  await note('Focus guard test').locator('.card-head, .card-title').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Focus on this card' }).click()
  assert.ok(await until(async () => (await page.locator('.focus-bar[role=status]').count()) === 1), 'in Focus')
  const sw = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Not now'] }] })
  assert.equal(sw.output?.ok, false, 'refused')
  assert.match(JSON.stringify(sw.output), /bringBack\(\) first/)
  assert.ok(!(await api('/api/board')).spaces.some(s => s.name === 'Not now'), 'no space made')
  const back = await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }, { ref: 'Board', action: 'bringBack' }] })
  assert.notEqual(back.output?.ok, false, JSON.stringify(back).slice(0, 300))
  assert.ok(await until(async () => (await page.locator('.focus-bar[role=status]').count()) === 0), 'out of Focus')
})

test('in Focus the rest is put aside out of sight, listed by group; a click brings one beside and back; Claude turning Focus on takes no group off; Bring back puts all where it was (18 Dec)', async () => {
  await clearSelection()
  const made = await agent('act', {
    steps: [
      { ref: 'Board', action: 'addSticky', args: ['Aside card A\n\none'] },
      { ref: 'Board', action: 'addSticky', args: ['Aside card B\n\ntwo'] },
      { ref: 'Board', action: 'addSticky', args: ['Focus lead card\n\nthe one in focus'] },
      { ref: 'Board', action: 'addSection', args: ['Aside group', ['Aside card A', 'Aside card B']] },
    ],
  })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  await page.waitForTimeout(800)
  const where = async () => {
    const b = await api('/api/board')
    const group = b.cards.find(c => c.type === 'section' && c.title === 'Aside group')
    return { group, cards: Object.fromEntries(b.cards.filter(c => c.type !== 'section').map(c => [c.id, `${Math.round(c.x)},${Math.round(c.y)},${Math.round(c.w)}`])) }
  }
  const before = await where()
  assert.ok(before.group, 'the group is made')
  // Claude turns Focus on (its own call: what it looks like after it must not count the group as emptied)
  const on = await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Focus lead card']] }] })
  assert.notEqual(on.output?.ok, false, JSON.stringify(on).slice(0, 300))
  assert.ok(await until(async () => (await page.locator('.focus-bar[role=status]').count()) === 1), 'in Focus')
  assert.doesNotMatch(JSON.stringify(on.output), /removedEmpty|nothing left/, 'no group taken off or said to be empty')
  const node = t => page.locator('.react-flow__node', { hasText: t }).first()
  assert.ok(await until(async () => !(await node('Aside card A').isVisible()) && !(await page.locator('.react-flow__node-section', { hasText: 'Aside group' }).isVisible())), 'the group and its cards are out of sight')
  assert.ok(await node('Focus lead card').isVisible(), 'the card in focus shows')
  // the list: the group's cards under its name
  await page.locator('.focus-bar').getByRole('button', { name: /Put aside/ }).click()
  const group = page.locator('.focus-aside [role=group][aria-label="Aside group"]')
  await group.waitFor()
  assert.deepEqual((await group.locator('.focus-aside-item').allInnerTexts()).map(t => t.trim()), ['Aside card A', 'Aside card B'], 'its cards under its name')
  // a click brings one beside the card in focus, open, to its right; again puts it back out of sight
  await group.locator('.focus-aside-item', { hasText: 'Aside card A' }).click()
  assert.ok(await until(async () => await node('Aside card A').isVisible()), 'brought beside')
  await page.waitForTimeout(700) // (the view fits them in: measured once it has settled)
  const lead = await node('Focus lead card').boundingBox()
  const a = await node('Aside card A').boundingBox()
  assert.ok(a.x > lead.x + lead.width - 1 && Math.abs(a.y - lead.y) < 4, `to the right of the card in focus, tops lined up (${JSON.stringify({ lead, a })})`)
  assert.equal(await group.locator('.focus-aside-item[aria-pressed=true]').innerText().then(t => t.trim()), 'Aside card A', 'still under its group, marked beside')
  await group.locator('.focus-aside-item', { hasText: 'Aside card A' }).click()
  assert.ok(await until(async () => !(await node('Aside card A').isVisible())), 'put back aside')
  // brought beside again, then everything back: all where it was
  await group.locator('.focus-aside-item', { hasText: 'Aside card B' }).click()
  assert.ok(await until(async () => await node('Aside card B').isVisible()), 'B beside')
  await page.keyboard.press('Escape')
  assert.ok((await api('/api/board')).cards.some(c => c.type === 'section' && c.title === 'Aside group'), 'the group is still there')
  const back = await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  assert.notEqual(back.output?.ok, false, JSON.stringify(back).slice(0, 300))
  assert.ok(await until(async () => (await page.locator('.focus-bar[role=status]').count()) === 0), 'out of Focus')
  await page.waitForTimeout(800)
  const after = await where()
  assert.ok(after.group, 'the group came back')
  assert.deepEqual([after.group.x, after.group.y, after.group.w, after.group.h].map(Math.round), [before.group.x, before.group.y, before.group.w, before.group.h].map(Math.round), 'the group where it was')
  for (const [id, at] of Object.entries(before.cards)) if (after.cards[id]) assert.equal(after.cards[id], at, `card ${id} where it was`)
  assert.equal(await page.locator('.react-flow__node.is-aside-gone').count(), 0, 'nothing left out of sight')
  // Claude focusing on a group by its title: its cards, in reading order (it was "No card" before, 18 Dec review)
  const grp = await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Aside group']] }] })
  assert.notEqual(grp.output?.ok, false, JSON.stringify(grp).slice(0, 300))
  assert.ok(await until(async () => (await node('Aside card A').isVisible()) && (await node('Aside card B').isVisible()) && !(await node('Focus lead card').isVisible())), "the group's cards in focus, the rest aside")
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  assert.ok(await until(async () => (await page.locator('.focus-bar[role=status]').count()) === 0), 'out of Focus again')
})

test('a card in Focus taken off: Undo brings that card back and nothing before it; the rest stays out of sight through a reload and another window\'s change', async () => {
  await spaceForTest('Focus undo e2e')
  const made = await agent('act', { steps: ['Focus undo A', 'Focus undo B', 'Focus undo C'].map(t => ({ ref: 'Board', action: 'addSticky', args: [`${t}\n\nwords`] })) })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const node = t => page.locator('.react-flow__node-note', { hasText: t })
  const folded = async t => {
    const id = await node(t).first().getAttribute('data-id')
    return !!(await api('/api/board')).cards.find(c => c.id === id)?.folded
  }
  await node('Focus undo C').first().waitFor()
  await agent('act', { steps: [{ ref: 'Focus undo C', action: 'fold' }] })
  assert.ok(await until(() => folded('Focus undo C')), 'C folded')
  const inFocus = async () => (await page.locator('.focus-bar[role=status]').count()) === 1
  const focusOn = async t => {
    const on = await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [[t]] }] })
    assert.notEqual(on.output?.ok, false, JSON.stringify(on).slice(0, 300))
    assert.ok(await until(inFocus), 'in Focus')
  }
  const alone = async () => (await node('Focus undo B').first().isVisible()) && !(await node('Focus undo A').first().isVisible()) && !(await node('Focus undo C').first().isVisible())
  await focusOn('Focus undo B')
  assert.ok(await until(alone), 'only B shows')
  // the page read again, and the board changed elsewhere: the rest is still out of sight
  await page.waitForTimeout(900) // (saved)
  await page.reload()
  await node('Focus undo B').first().waitFor()
  assert.ok(await until(inFocus), 'still in Focus')
  await page.waitForTimeout(500)
  assert.ok(await alone(), 'after a reload the rest is still out of sight')
  const b = await api('/api/board')
  await api('/api/board', { method: 'PUT', body: JSON.stringify({ ...b, cards: b.cards.map(c => ({ ...c, y: c.y + 1 })) }) })
  await page.waitForTimeout(1500)
  assert.ok(await alone(), "after another window's change too")
  await agent('act', { steps: [{ ref: 'Board', action: 'bringBack' }] })
  assert.ok(await until(async () => !(await inFocus())), 'out of Focus')

  // a change, then Focus, then the card in focus is taken off: one Undo brings it back, and the change stays
  await agent('act', { steps: [{ ref: 'Focus undo A', action: 'fold' }] })
  assert.ok(await until(() => folded('Focus undo A')), 'A folded')
  await focusOn('Focus undo B')
  await page.waitForTimeout(600)
  await selectOnly(node('Focus undo B').first())
  await page.keyboard.press('Delete')
  assert.ok(await until(async () => (await node('Focus undo B').count()) === 0), 'B taken off')
  assert.ok(await until(async () => !(await inFocus())), 'which ends Focus')
  await page.locator('.toast').getByRole('button', { name: 'Undo', exact: true }).click()
  assert.ok(await until(async () => (await node('Focus undo B').count()) === 1), 'B is back')
  await page.waitForTimeout(900)
  assert.ok(await folded('Focus undo A'), 'and A is still folded')
  // the Undo before that takes back the fold, as ever
  await clearSelection()
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => !(await folded('Focus undo A'))), 'the next Undo opens A')
  await dropTestSpace('Focus undo e2e', [])
})

test("an agent's change that was refused doesn't leave the board taking the person's next change for the agent's", async () => {
  const from = chat => (tool, input) => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool, input, agent: 'claude-code', label: 'Claude · e2e', chat }) })
  await spaceForTest('Refused e2e')
  // a chat at home on this board; the person then reads another one, and its Tidy is refused
  const home = from('e2e-refused')
  assert.notEqual((await home('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Refused home note'] }] })).output?.ok, false)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
  const refused = await home('act', { steps: [{ ref: 'Board', action: 'tidy' }] })
  assert.ok(refused.output?.error, `refused: ${JSON.stringify(refused.output).slice(0, 200)}`)
  // a new board the person makes is no Undo step (an agent's is): Ctrl+Z leaves it there
  const names = async () => (await api('/api/board')).spaces.map(s => s.name)
  const before = await names()
  await page.keyboard.press('Escape')
  await page.locator('.space-switch').first().click()
  await page.getByRole('menuitem', { name: 'New board' }).click()
  let fresh
  assert.ok(await until(async () => (fresh = (await names()).find(n => !before.includes(n)))), 'a new board')
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  await clearSelection()
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(1200)
  assert.ok((await names()).includes(fresh), 'the new board is still there')
  await dropTestSpace(fresh, [])
  await dropTestSpace('Refused e2e', [])
})

test('full screen: Ctrl+F finds in the text (across bold and links, é for e), Enter steps, Esc closes only the find; the star makes a favourite', async () => {
  await clearSelection()
  const file = path.join(T, 'find-me.md')
  fs.writeFileSync(file, '# Find me\n\nA tomato here, a **tomato** in bold.\n\nA [tomato](https://example.com) link; the Café sells them.\n')
  const shown = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [file] }] })
  assert.notEqual(shown.output?.ok, false, JSON.stringify(shown).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'find-me.md' }).first()
  await card.waitFor()
  // (a full board by now: brought into view, where its buttons can be pressed)
  await agent('act', { steps: [{ ref: 'find-me.md', action: 'focus' }] })
  await page.waitForTimeout(500)
  await card.hover()
  await card.getByRole('button', { name: 'Open full screen' }).click()
  const reader = page.locator('.reader')
  await reader.locator('.reader-bar').waitFor()
  await reader.getByText('Café').waitFor()

  await page.keyboard.press('Control+KeyF')
  const box = page.getByRole('searchbox').or(page.locator('.reader-find input'))
  await box.first().waitFor()
  await box.first().fill('tomato')
  const count = page.locator('.reader-find-count')
  assert.equal(await until(async () => (await count.textContent()) === '1 of 3'), true, 'three, one in bold and one a link')
  await page.keyboard.press('Enter')
  assert.equal(await count.textContent(), '2 of 3')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Shift+Enter')
  assert.equal(await count.textContent(), '3 of 3', 'back round from the first')
  await box.first().fill('cafe')
  assert.equal(await until(async () => (await count.textContent()) === '1 of 1'), true, 'cafe finds Café')
  await page.keyboard.press('Escape')
  await page.locator('.reader-find').waitFor({ state: 'hidden' })
  assert.ok(await reader.isVisible(), 'Esc closed only the find')

  const id = (await api('/api/shown')).find(e => e.path === file)?.id
  assert.ok(id)
  await reader.getByRole('button', { name: 'Add to favourites' }).click()
  assert.ok(await until(async () => (await api('/api/shown')).find(e => e.id === id)?.starred), 'a favourite')
  await reader.getByRole('button', { name: /A favourite/ }).click()
  assert.ok(await until(async () => !(await api('/api/shown')).find(e => e.id === id)?.starred), 'and the star taken off')
  await page.keyboard.press('Escape')
  await reader.waitFor({ state: 'hidden' })
})

test('study cards: Claude makes a deck, the user flips and answers, Claude reads back what was missed', async () => {
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addStudy', args: ['Spanish test', [
    { q: 'hablar, yo (preterite)', a: 'hablé' },
    { q: 'ser, ayer', a: 'fue', choices: ['fue', 'era', 'fui'], why: 'Ayer is one finished moment, so the preterite.' },
    { q: 'ir, nosotros', a: 'fuimos' },
    { q: 'tener, yo', a: 'tuve', write: true },
    { q: 'poder, yo', a: 'pude', write: true },
  ]] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-study', { hasText: 'Spanish test' })
  await card.getByText('hablar, yo (preterite)').waitFor()
  assert.equal(await card.getByText('1 of 5').count(), 1, 'the first of five')
  // a flashcard: flip, then Missed it
  await card.getByRole('button', { name: /Click to see the answer/ }).click()
  await card.getByText('hablé').waitFor()
  await card.getByRole('button', { name: 'Missed it' }).click()
  // a quiz question: a wrong choice shows the answer, then Next
  await card.getByRole('button', { name: 'era' }).click()
  await card.getByText(/Not quite\. The answer: fue/).waitFor()
  await card.getByText('Ayer is one finished moment, so the preterite.').waitFor()
  await card.getByRole('button', { name: 'Next' }).click()
  // the last: flipped with Space (the card kept the keyboard), then Got it
  await card.getByText('ir, nosotros').waitFor()
  await page.keyboard.press('Space')
  await card.getByText('fuimos').waitFor()
  await card.getByRole('button', { name: 'Got it' }).click()
  // typed answers: one that matches (case and spaces aside) is right; another is shown beside the answer, the user says
  const answer = card.getByRole('textbox', { name: 'Your answer' })
  await answer.fill('  Tuve ')
  await answer.press('Enter')
  await card.getByText('Right', { exact: true }).waitFor()
  await card.getByRole('button', { name: 'Next' }).click()
  await card.getByText('poder, yo').waitFor()
  await answer.fill('podí')
  await card.getByRole('button', { name: 'Check' }).click()
  await card.getByText('pude', { exact: true }).waitFor()
  await card.getByRole('button', { name: 'Missed it' }).click()
  await card.getByRole('button', { name: 'See results' }).click()
  await card.getByText('Done: 2 of 5 right').waitFor()
  await card.getByRole('button', { name: 'Just the missed ones (3)' }).waitFor()
  // Claude reads what went wrong
  let results
  let said
  assert.ok(await until(async () => {
    const read = await agent('act', { steps: [{ ref: 'Spanish test', action: 'read' }] })
    said = JSON.stringify(read).slice(0, 600)
    results = read.output?.steps?.[0]?.result?.results
    return results?.length === 5
  }, 8000), `the results reach Claude: ${said}`)
  const by = Object.fromEntries(results.map(r => [r.q, r]))
  assert.deepEqual([by['hablar, yo (preterite)'].right, by['hablar, yo (preterite)'].missed], [0, 1])
  assert.deepEqual([by['ser, ayer'].right, by['ser, ayer'].missed, by['ser, ayer'].last.answer], [0, 1, 'era'])
  assert.deepEqual([by['ir, nosotros'].right, by['ir, nosotros'].missed], [1, 0])
  assert.deepEqual([by['tener, yo'].right, by['tener, yo'].last.answer], [1, 'Tuve'])
  assert.deepEqual([by['poder, yo'].missed, by['poder, yo'].last.answer], [1, 'podí'])
  // more cards, and the results cleared
  const more = await agent('act', { steps: [{ ref: 'Spanish test', action: 'addCards', args: [[{ q: 'comer, ella', a: 'comió' }]] }, { ref: 'Spanish test', action: 'resetResults' }] })
  assert.notEqual(more.output?.ok, false, JSON.stringify(more).slice(0, 300))
  let last
  assert.ok(await until(async () => {
    last = (await agent('act', { steps: [{ ref: 'Spanish test', action: 'read' }] })).output?.steps?.[0]?.result
    return last?.cards?.length === 6 && !last.results?.length
  }, 8000), `six cards, no results: ${JSON.stringify(last).slice(0, 300)}`)
  // a card that is wrong is refused with why
  const bad = await agent('act', { steps: [{ ref: 'Spanish test', action: 'addCards', args: [[{ q: 'x', a: 'y', choices: ['p', 'q'] }]] }] })
  assert.match(JSON.stringify(bad), /must include the answer/)
  assert.match(JSON.stringify(bad), /put the explanation in why/)
})

test('study cards: a run goes on after a reload, the numbers and Enter answer it, and a new run offers the ones missed last time', async () => {
  await clearSelection()
  await spaceForTest('Study keys')
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addStudy', args: ['Capitals', [
    { q: 'France', a: 'Paris', choices: ['Lyon', 'Paris', 'Nice'] },
    { q: 'Ghana', a: 'Accra' },
    { q: 'Kenya', a: 'Nairobi', write: true },
    { q: 'Peru', a: 'Lima' },
  ]] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-study', { hasText: 'Capitals' })
  await card.getByText('France', { exact: true }).waitFor()
  assert.equal(await card.getByText(/missed last time/).count(), 0, 'never tried: nothing to offer')
  await card.locator('.study').focus()
  // 1: the first choice, wrong. Enter: on
  await page.keyboard.press('1')
  await card.getByText(/Not quite\. The answer: Paris/).waitFor()
  await page.keyboard.press('Enter')
  await card.getByText('Ghana', { exact: true }).waitFor()
  // not flipped yet, a number does nothing
  await page.keyboard.press('2')
  await page.waitForTimeout(200)
  assert.equal(await card.getByText('Ghana', { exact: true }).count(), 1, 'the answer comes first')
  await page.keyboard.press('Space')
  await card.getByText('Accra').waitFor()
  await page.keyboard.press('2')
  await card.getByText('Kenya', { exact: true }).waitFor()
  const kept = async () => (await agent('act', { steps: [{ ref: 'Capitals', action: 'read' }] })).output?.steps?.[0]?.result?.results?.length
  assert.ok(await until(async () => (await kept()) === 2, 8000), 'two answers kept')
  // the page reloaded: the same question, and what was missed
  await page.reload()
  await card.getByText('Kenya', { exact: true }).waitFor()
  await card.getByText('3 of 4 · 1 missed').waitFor()
  // typed: the box has the keyboard when the card does; Enter checks, Enter goes on
  await card.locator('.study').focus()
  await page.keyboard.press('ArrowLeft')
  await card.getByText('Ghana', { exact: true }).waitFor()
  await page.keyboard.press('ArrowRight')
  await card.getByText('Kenya', { exact: true }).waitFor()
  await page.keyboard.type('nairobi')
  await page.keyboard.press('Enter')
  await card.getByText('Right', { exact: true }).waitFor()
  await page.keyboard.press('Enter')
  await card.getByText('Peru', { exact: true }).waitFor()
  await page.keyboard.press('Space')
  await page.keyboard.press('1')
  await card.getByText('Done: 2 of 4 right').waitFor()
  // again: the two missed are offered, and are the whole run
  await card.getByRole('button', { name: 'Again' }).click()
  await card.getByRole('button', { name: 'Just the 2 missed last time' }).click()
  await card.getByText('1 of 2').waitFor()
  await page.keyboard.press('2')
  await card.getByText('Right', { exact: true }).waitFor()
  await page.keyboard.press('Enter')
  await card.getByText('Peru', { exact: true }).waitFor()
  await dropTestSpace('Study keys', [{ ref: 'Capitals', action: 'remove' }])
})

test("jot: a line goes into today's journal, and Claude hears where: a page of the journal and not a card, or the journal's card when it is on the board", async () => {
  await spaceForTest('Jot e2e')
  const jot = async words => {
    const r = await agent('act', { steps: [{ ref: 'Board', action: 'jot', args: [words] }] })
    return String(r.output?.steps?.[0]?.result ?? JSON.stringify(r).slice(0, 400))
  }
  const first = await jot('Ask the vendor about rate limits (jot e2e)')
  assert.match(first, /^Added to today's journal \(journal\/\d{4}-\d{2}-\d{2}\.md\), a page of the journal and not a card: nothing new is on the board\. For a note the user sees on the board, use addSticky\.$/)
  const rel = /\((journal\/[^)]+)\)/.exec(first)[1]
  assert.match(fs.readFileSync(path.join(notesDir, ...rel.split('/')), 'utf8'), /Ask the vendor about rate limits \(jot e2e\)/, 'in the journal')
  // the user puts the journal on the board (J, once jot has turned the Journal extra on): the next jot names its card
  assert.ok(await until(async () => (await api('/api/config')).extras?.journal === true), 'the Journal extra is on')
  await clearSelection()
  await page.keyboard.press('j')
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.type === 'note' && c.ref === rel), 8000), 'the journal card is on the board')
  assert.equal(await jot('Book the security review room (jot e2e)'), `Added to today's journal (${rel}): the card "Journal ${rel.slice(8, 18)}" in the space shown.`)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('board_query finds a card by its words in any run; bringBack says when nothing was put away', async () => {
  await spaceForTest('Find e2e')
  const title = 'Budget 2: review and suggestions'
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: [title] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const found = async text => {
    const out = (await agent('query', { text })).output
    return Array.isArray(out) ? out.filter(c => c.component === 'card').map(c => c.label) : JSON.stringify(out).slice(0, 300)
  }
  assert.ok(await until(async () => (await found(title)).includes?.(title)), 'found as written')
  // 13 Dec: these words in another run found nothing
  assert.deepEqual(await found('Budget 2 review suggestions'), [title])
  assert.ok(!(await found('Budget 3 review suggestions')).includes(title), 'not with a word it does not hold')
  // words in what a sticky says, not its title, find it too, with the line they are in (15 Dec: "Julie" in a sticky's body)
  const body = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Partner call\n\nAsk Quillon about the renewal date'] }] })
  assert.notEqual(body.output?.ok, false, JSON.stringify(body).slice(0, 300))
  let hit
  assert.ok(await until(async () => { const out = (await agent('query', { text: 'Quillon renewal' })).output; hit = Array.isArray(out) && out.find(c => c.label === 'Partner call'); return !!hit }), 'found by its words')
  assert.match(String(hit.foundIn), /Quillon about the renewal/, `with the line: ${JSON.stringify(hit).slice(0, 300)}`)
  // on a card in sight, and with Focus off, nothing comes back, and Claude hears so (5 Dec: "done" after a removal)
  const none = await agent('act', { steps: [{ ref: title, action: 'bringBack' }, { ref: 'Board', action: 'bringBack' }] })
  assert.match(String(none.output?.steps?.[0]?.result), /^Nothing to bring back: it is on the board, not tucked away/, JSON.stringify(none).slice(0, 400))
  assert.match(String(none.output?.steps?.[1]?.result), /^Nothing to bring back: Focus isn't on\. .*bringBack\("<what it was called>"\) \(Recently removed/, JSON.stringify(none).slice(0, 600))
  // a card tucked away comes back as before
  const back = await agent('act', { steps: [{ ref: title, action: 'tuck' }, { ref: title, action: 'bringBack' }] })
  assert.equal(back.output?.ok, true, JSON.stringify(back).slice(0, 400))
  assert.ok(!/Nothing/.test(String(back.output.steps[1].result ?? '')), 'it came back')
  const card = (await agent('query', { text: title })).output.find(c => c.label === title)
  assert.ok(card && !card.value?.tucked, `on the board again: ${JSON.stringify(card).slice(0, 300)}`)
  await dropTestSpace('Find e2e', [{ ref: title, action: 'remove' }, { ref: 'Partner call', action: 'remove' }])
})

test("an answer says where each new card went (its board, its group, whether it's the board shown); show can name another board", async () => {
  // (13 Dec: a review table went into the board shown, about another topic, and the answer gave only its ref)
  await spaceForTest('Receipt other e2e')
  await spaceForTest('Receipt e2e')
  const made = await agent('act', { steps: [
    { ref: 'Board', action: 'addSticky', args: ['Receipt note'] },
    { ref: 'Board', action: 'addSection', args: ['Receipt group', ['Receipt note']] },
    { ref: 'Board', action: 'addSticky', args: ['Receipt elsewhere', 'Receipt other e2e'] },
  ] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 400))
  const of = t => made.output.appeared?.find(a => a.label === t)
  assert.deepEqual(of('Receipt note') && { space: of('Receipt note').space, section: of('Receipt note').section, spaceShown: of('Receipt note').spaceShown, kind: of('Receipt note').kind },
    { space: 'Receipt e2e', section: 'Receipt group', spaceShown: true, kind: 'sticky note' }, JSON.stringify(made.output.appeared).slice(0, 600))
  const away = of('Receipt elsewhere')
  assert.ok(away, 'a card made on another board is in the answer too')
  assert.deepEqual({ space: away.space, spaceShown: away.spaceShown }, { space: 'Receipt other e2e', spaceShown: false })
  // a chat's show naming the other board: the card goes there and the user stays on this one
  const doc = path.join(T, 'Receipt shown.md')
  fs.writeFileSync(doc, '# Receipt shown\n\nFor the other board.\n')
  const inbox = path.join(data, 'inbox')
  fs.mkdirSync(inbox, { recursive: true })
  fs.writeFileSync(path.join(inbox, 'shown-receipt.json'), JSON.stringify({ path: doc, from: 'Claude · e2e', space: 'Receipt other e2e' }))
  const b0 = await api('/api/board')
  const other = b0.spaces.find(s => s.name === 'Receipt other e2e').id
  const shownId = b0.space
  assert.ok(await until(async () => {
    const b = await api('/api/board')
    const entry = (await api('/api/shown')).find?.(e => e.path === doc) ?? null
    return !!entry && b.cards.some(c => c.type === 'item' && c.ref === entry.id && c.space === other)
  }, 15000), 'the shown card is on the other board')
  assert.equal((await api('/api/board')).space, shownId, 'the user stays on the board they were on')
  await agent('act', { steps: [{ ref: 'Board', action: 'removeSection', args: ['Receipt group', true] }] })
  await dropTestSpace('Receipt e2e', [])
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Receipt other e2e'] }] })
  await page.waitForTimeout(400)
  const left = (await agent('snapshot')).output.filter(c => c.component === 'card' && c.value?.space === 'Receipt other e2e').map(c => ({ ref: c.label, action: 'remove' }))
  await dropTestSpace('Receipt other e2e', left)
})

test('drafts: Claude puts an email on the board, the user edits it, Claude changes it in place on what it read (marked, Keep and Undo), Check it goes back to that chat', async () => {
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addDraft', args: [{ to: 'sarah.mills@example.com', subject: 'Security review next week', body: 'Hi Sarah,\n\nCan we move the security review to Thursday?\n\nThanks,\nTom' }] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-draft', { hasText: 'Security review next week' })
  assert.ok(await until(async () => (await card.count()) === 1, 8000), 'the draft is on the board')
  const body = card.getByRole('textbox', { name: 'Body' })
  assert.equal(await card.getByRole('textbox', { name: 'To' }).inputValue(), 'sarah.mills@example.com')
  assert.equal(await card.getByRole('textbox', { name: 'Subject' }).inputValue(), 'Security review next week')
  assert.match(await body.inputValue(), /move the security review to Thursday/)
  const file = (await api('/api/drafts/list')).find(d => d.title === 'Security review next week')
  assert.ok(file?.path?.startsWith('messages/'), 'kept in the notes folder')
  assert.equal(file.madeFor?.label, 'Claude · e2e', 'it knows the chat that made it')

  // the user types in it; Claude reads what is there now, typing included (saved or not)
  const type = async t => {
    await body.click()
    await page.keyboard.press(toEnd)
    await page.keyboard.type(t)
  }
  await type('\nP.S. The auditors arrive at 10.')
  const read = async (ref = 'Security review next week') => (await agent('act', { steps: [{ ref, action: 'read' }] })).output?.steps?.[0]?.result
  const r1 = await read()
  assert.match(r1?.body || '', /auditors arrive at 10/, `read() has the user's typing: ${JSON.stringify(r1).slice(0, 300)}`)
  assert.equal(r1.to, 'sarah.mills@example.com')

  // the user types more after Claude read it: Claude's change is turned back, nothing written over
  await type(' Bring the badge list.')
  const stale = await agent('act', { steps: [{ ref: 'Security review next week', action: 'setDraft', args: [{ body: 'Hi Sarah,\n\nCould we move it?\n\nTom' }] }] })
  assert.match(JSON.stringify(stale), /changed the draft since you read it/, JSON.stringify(stale).slice(0, 300))
  assert.match(await body.inputValue(), /Bring the badge list\./, "the user's words stay")
  assert.ok(await until(async () => /Bring the badge list/.test((await api(`/api/drafts?p=${encodeURIComponent(file.path)}`)).body)), 'saved')

  // read again, then the change goes in place: one card, the change marked
  const r2raw = await agent('act', { steps: [{ ref: 'Security review next week', action: 'read' }] })
  const r2 = r2raw.output?.steps?.[0]?.result
  assert.ok(r2, JSON.stringify(r2raw).slice(0, 600))
  assert.match(r2.body, /Bring the badge list/)
  const firstBody = r2.body
  const changed = await agent('act', { steps: [{ ref: 'Security review next week', action: 'setDraft', args: [{ subject: 'Security review: Thursday?', body: r2.body.replace('Can we move', 'Could we please move') }] }] })
  assert.notEqual(changed.output?.ok, false, JSON.stringify(changed).slice(0, 300))
  const card2 = page.locator('.react-flow__node-draft', { hasText: 'Security review: Thursday?' })
  assert.ok(await until(async () => (await card2.count()) === 1, 8000), 'renamed by its new subject')
  assert.equal(await page.locator('.react-flow__node-draft').count(), 1, 'still one draft')
  await card2.getByText('Claude changed this').waitFor()
  assert.deepEqual((await card2.locator('.draft-marks ins').allInnerTexts()).map(t => t.trim()), ['Could', 'please'], 'the words Claude put in are marked')
  assert.deepEqual((await card2.locator('.draft-marks del').allInnerTexts()).map(t => t.trim()), ['Can'], 'the words it took out are struck through')
  assert.equal(await card2.getByText('was: Security review next week').count(), 1, 'the old subject shown')
  await card2.getByRole('button', { name: 'Keep' }).click()
  await card2.getByText('Claude changed this').waitFor({ state: 'detached' })
  assert.match(await card2.getByRole('textbox', { name: 'Body' }).inputValue(), /Could we please move/)

  // another change, undone: back as it was
  const r3 = await read('Security review: Thursday?')
  const again = await agent('act', { steps: [{ ref: 'Security review: Thursday?', action: 'setDraft', args: [{ body: 'Hi Sarah, Thursday? Tom' }] }] })
  assert.notEqual(again.output?.ok, false, JSON.stringify(again).slice(0, 400))
  await card2.getByText('Claude changed this').waitFor()
  await card2.getByRole('button', { name: 'Undo' }).click()
  assert.ok(await until(async () => (await card2.getByRole('textbox', { name: 'Body' }).inputValue().catch(() => '')) === r3.body), 'undone')
  assert.notEqual(r3.body, firstBody, 'the kept change stayed')

  // Check it, with a word on what to look at: to the chat that made the draft, at once while it listens
  const listener = api('/api/agent/wait?label=' + encodeURIComponent('Claude · e2e'))
  await page.waitForTimeout(300)
  await card2.getByRole('button', { name: 'Check it' }).click()
  await card2.getByRole('textbox', { name: 'What should Claude look at?' }).fill('Make it shorter')
  await card2.getByRole('button', { name: 'Send', exact: true }).click()
  const heard = await listener
  assert.match(heard?.ping?.text || '', /pressed Check it on your draft "Security review: Thursday\?": "Make it shorter"[\s\S]*setDraft/)
  assert.ok(await until(async () => /Sent to Claude · e2e/.test(await card2.locator('.draft-say').innerText())), 'the card says it was sent')

  // not listening: it comes with that chat's next board call, once
  await card2.getByRole('button', { name: 'Check it' }).click()
  await card2.getByRole('button', { name: 'Send', exact: true }).click()
  assert.ok(await until(async () => /isn't listening/.test(await card2.locator('.draft-say').innerText())), 'the card says it waits')
  const next = await agent('snapshot', {})
  assert.match(JSON.stringify(next.output), /pressed Check it on a draft you made[\s\S]*Security review: Thursday\?/, 'in its next board call')
  const after = await agent('snapshot', {})
  assert.ok(!JSON.stringify(after.output).includes('pressed Check it'), 'only once')

  // changed elsewhere (another window) while it's typed in here: both kept, neither written over (28 Dec)
  await card2.getByRole('textbox', { name: 'Body' }).click()
  await page.keyboard.press(toEnd)
  await page.keyboard.type(' Typed here.')
  await api('/api/drafts', { method: 'PUT', body: JSON.stringify({ path: file.path, to: 'emma@example.com' }) })
  const both = async () => (d => d.to === 'emma@example.com' && /Typed here\.$/.test(d.body))(await api(`/api/drafts?p=${encodeURIComponent(file.path)}`))
  assert.ok(await until(both), JSON.stringify(await api(`/api/drafts?p=${encodeURIComponent(file.path)}`)))
  assert.ok(await until(async () => (await card2.getByRole('textbox', { name: 'To' }).inputValue()) === 'emma@example.com'), 'and shown')
})

test('a draft typed while the server gives no answer says so and is saved once it does, with nothing more typed', { skip: inWebKit && "Playwright's WebKit lets the save past page.route" }, async () => {
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addDraft', args: [{ to: 'james@example.com', subject: 'Retry e2e', body: 'Hello' }] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-draft', { hasText: 'Retry e2e' })
  const body = card.getByRole('textbox', { name: 'Body' })
  await body.waitFor()
  let refused = 0
  await page.route('**/api/drafts', route => (route.request().method() === 'PUT' && refused < 1 ? (refused++, route.abort()) : route.continue()))
  try {
    await body.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(' James')
    await card.getByText('Not saved yet. Trying again…').waitFor()
    const file = (await api('/api/drafts/list')).find(d => d.title === 'Retry e2e')
    assert.ok(await until(async () => (await api(`/api/drafts?p=${encodeURIComponent(file.path)}`)).body === 'Hello James', 8000), 'saved by itself')
    assert.ok(await until(async () => (await card.getByText(/Not saved yet|Saving…/).count()) === 0), 'and it no longer says otherwise')
  } finally {
    await page.unroute('**/api/drafts')
  }
  await clearSelection()
})

// A box with words (the evaluation of 5 Dec 2026): the six tasks done in every whiteboard
// tool, by hand. The Box tool makes the same shape card an agent makes; a drawn box with words written in it becomes one
test('a box with words: the Box tool makes a shape to type in, centred as typed, an outline until filled, bold, joined by an arrow, never cut off, the card an agent sees and fills; a drawn box with words becomes one', async () => {
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Shapes by hand'] }] })
  assert.equal(made.output.ok, true)
  // (drawn only once the new, empty space is the one shown: a box over cards would stay a drawing)
  assert.ok(await until(async () => /Shapes by hand/.test(await page.getByRole('button', { name: /Shapes by hand/ }).first().innerText().catch(() => ''))), 'the new space is shown')
  await page.waitForTimeout(400)
  const shapes = () => page.locator('.react-flow__node-shape')
  const words = () => page.getByRole('textbox', { name: "The shape's words" })
  // (typed once the box has the cursor, a frame or two after it shows: before that, a letter is the board's key)
  const ready = async () => {
    await words().waitFor()
    assert.ok(await until(() => words().evaluate(el => el === document.activeElement)), 'the words have the cursor')
  }
  const boxShape = async (text, [x, y]) => {
    await drawMode()
    await page.getByRole('button', { name: 'Box', exact: true }).click()
    await pen([x - 100, y - 50], [x + 100, y + 50])
    await ready()
    // the words are centred while typed too, not only once the shape is left
    assert.equal(await words().evaluate(el => getComputedStyle(el).textAlign), 'center', 'centred while typing')
    await page.keyboard.type(text)
    await page.keyboard.press('Control+Enter')
    await words().waitFor({ state: 'detached' })
    return shapes().filter({ hasText: text }).first()
  }

  // 1. a box that says X: the Box tool on empty board, ready to type; saved as a shape card, made by the user
  const s = await boxShape('Ship it', [450, 300])
  assert.equal(await page.getByTestId('draw-sheet').count(), 0, 'draw mode ends so the words can be typed')
  const saved = await until(async () => (await api('/api/board')).cards?.find(c => c.type === 'shape' && c.shape?.text === 'Ship it'))
  assert.ok(saved, 'a shape card with its words')
  assert.equal(saved.madeBy, undefined, 'made by the user')
  assert.equal(saved.shape.hollow, true, 'an outline only until it is filled')
  assert.equal(await s.locator('.shape-outline path').evaluate(el => getComputedStyle(el).fill), 'none', 'no fill')
  const b1 = await api('/api/board')
  const here = b1.spaces.find(x => x.name === 'Shapes by hand')?.id
  assert.ok(here && !(b1.drawings || []).some(d => d.space === here), 'no drawing left behind')

  // 2. centred both ways without doing anything
  const box = await s.boundingBox()
  const line = await s.locator('.shape-words p').first().evaluate(el => {
    const r = document.createRange()
    r.selectNodeContents(el)
    const b = r.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  })
  assert.ok(Math.abs(line.x - (box.x + box.width / 2)) < 6 && Math.abs(line.y - (box.y + box.height / 2)) < 6, 'in the middle')

  // 3. fill it green: right-click, Green
  await s.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Green' }).click()
  const green = await page.evaluate(() => {
    const d = document.createElement('div')
    d.style.color = 'var(--shape-green)'
    document.body.append(d)
    const c = getComputedStyle(d).color
    d.remove()
    return c
  })
  assert.equal(await s.locator('.shape-outline path').evaluate(el => getComputedStyle(el).fill), green)

  // 4. a bold line (a double-click opens the words and they stay open: the card taking the focus doesn't close them)
  await page.keyboard.press('Escape')
  await s.dblclick()
  await page.waitForTimeout(300)
  // (the cursor to the end: End doesn't move it on a Mac)
  await words().evaluate(el => el.setSelectionRange(el.value.length, el.value.length))
  await page.keyboard.type('\n**Bold line**')
  await page.keyboard.press('Control+Enter')
  assert.equal(await s.locator('.shape-words b').innerText(), 'Bold line')

  // 5. joined to another box: drag from its side dot
  const other = await boxShape('Another box with a good many more words in it than fit', [900, 300])
  await s.hover()
  const dot = await s.locator('.link-handle.link-right').boundingBox()
  const o = await other.boundingBox()
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2)
  await page.mouse.down()
  await page.mouse.move(o.x + o.width / 2, o.y + o.height / 2, { steps: 10 })
  await page.mouse.up()
  assert.ok(await until(async () => (await page.locator('.react-flow__edge').count()) >= 1), 'an arrow joins them')

  // 5b. an arrow let go on empty board makes the next shape, like this one (green, its size), ready to type
  const shapesBefore = await shapes().count()
  await s.hover()
  const down = await s.locator('.link-handle.link-bottom').boundingBox()
  const sb = await s.boundingBox()
  await page.mouse.move(down.x + down.width / 2, down.y + down.height / 2)
  await page.mouse.down()
  await page.mouse.move(down.x, down.y + 260, { steps: 10 })
  await page.mouse.up()
  await ready()
  await page.keyboard.type('Next step')
  await page.keyboard.press('Control+Enter')
  assert.equal(await shapes().count(), shapesBefore + 1, 'one new shape')
  const next = await until(async () => (await api('/api/board')).cards?.find(c => c.type === 'shape' && c.shape?.text === 'Next step'))
  assert.ok(next, 'saved with its words')
  assert.equal(next.shape.color, 'green', 'filled like the one it came from')
  assert.ok(!next.shape.hollow, 'not an outline')
  const nb = await shapes().filter({ hasText: 'Next step' }).first().boundingBox()
  assert.ok(Math.abs(nb.width - sb.width) < 4 && Math.abs(nb.height - sb.height) < 4, 'the same size')
  assert.ok((await api('/api/board')).links?.some(l => l.to === next.id), 'joined by the arrow')
  await page.keyboard.press('Control+z') // (the words)
  await page.keyboard.press('Control+z') // (the arrow)
  await page.keyboard.press('Control+z') // (the shape)
  assert.ok(await until(async () => (await shapes().count()) === shapesBefore), 'Undo takes it away')

  // 6. made narrower: the words wrap and the shape grows to hold them, nothing cut off
  await other.click()
  const corner = await page.locator('.react-flow__node-shape.selected .rz-handle.bottom.right').boundingBox()
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await page.mouse.down()
  await page.mouse.move(corner.x - 110, corner.y - 40, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  const cut = await other.locator('.shape-words').evaluate(el => el.scrollHeight - el.clientHeight)
  assert.ok(cut <= 1, `the words fit (${cut}px past the bottom)`)

  // 7. the agent sees it with its words (selected) and can fill it
  await s.click()
  // (found by its words: on a board as full as this file leaves it, the snapshot's list stops before the newest cards)
  const asked = (await agent('query', { text: 'Ship it' })).output
  const seen = Array.isArray(asked) && asked.find(c => c.component === 'card' && /Ship it/.test(c.label))
  assert.ok(seen, `found by its words: ${JSON.stringify(asked).slice(0, 300)}`)
  assert.equal(seen.value.shape, 'rounded')
  const filled = await agent('act', { steps: [{ ref: seen.label, action: 'setColor', args: ['blue'] }] })
  assert.equal(filled.output.ok, true, JSON.stringify(filled.output))
  assert.ok(await until(async () => (await api('/api/board')).cards?.some(c => c.shape?.text?.includes('Ship it') && c.shape.color === 'blue')), 'the agent filled it blue')

  // 8. a box drawn with Shift is an outline; with words written in it, its menu makes it one shape with those words
  await clearSelection()
  await drawMode()
  await page.getByRole('button', { name: 'Box', exact: true }).click()
  await outlineBox([400, 560], [700, 720])
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await page.mouse.click(430, 600)
  const written = page.getByRole('textbox', { name: 'Text on the board' })
  // (typed once the box has the cursor, as in the text test)
  await until(async () => await written.evaluate(el => el === document.activeElement).catch(() => false))
  await page.waitForTimeout(150)
  await page.keyboard.type('Drawn words')
  await page.keyboard.press('Escape')
  await page.getByRole('toolbar', { name: 'Draw' }).getByRole('button', { name: 'Done' }).click()
  await page.getByTestId('draw-sheet').waitFor({ state: 'detached' })
  assert.ok(await until(async () => (await api('/api/board')).drawings?.some(d => d.text === 'Drawn words')), 'an outline and a text')
  await page.mouse.click(400, 640, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Make it a shape' }).click()
  assert.ok(await until(async () => (await shapes().filter({ hasText: 'Drawn words' }).count()) === 1), 'one shape with the words')
  assert.ok(await until(async () => !(await api('/api/board')).drawings?.some(d => d.text === 'Drawn words')), 'the drawings went into it')
  await undo()
  assert.ok(await until(async () => (await shapes().filter({ hasText: 'Drawn words' }).count()) === 0), 'one Undo brings the drawings back')
  await page.keyboard.press('Escape')
})

test('the words on a shape read on every fill, in the dark theme and the light (4.5:1 or more)', async () => {
  const fills = ['white', 'yellow', 'peach', 'pink', 'green', 'blue', 'purple']
  for (const theme of ['dark', 'light']) {
    const ratios = await page.evaluate(
      ({ theme, fills }) => {
        const was = document.documentElement.dataset.theme
        document.documentElement.dataset.theme = theme
        const rgb = css => {
          const d = document.createElement('div')
          d.style.color = css
          document.body.append(d)
          const m = getComputedStyle(d).color.match(/[\d.]+/g).map(Number)
          d.remove()
          return m
        }
        const probe = document.createElement('div')
        probe.className = 'shape'
        document.body.append(probe)
        const ink = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number)
        probe.remove()
        const lum = c => c.slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
        const ratio = (a, b) => {
          const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
          return (x + 0.05) / (y + 0.05)
        }
        const out = Object.fromEntries(fills.map(f => [f, Math.round(ratio(ink, rgb(`var(--shape-${f})`)) * 10) / 10]))
        if (was) document.documentElement.dataset.theme = was
        else delete document.documentElement.dataset.theme
        return out
      },
      { theme, fills },
    )
    for (const [f, r] of Object.entries(ratios)) assert.ok(r >= 4.5, `${theme}: words on ${f} are ${r}:1`)
  }
})

test('Ctrl+K finds boards and groups by name: a board is shown, a group gone to on its own board, a folded one opened', async () => {
  await spaceForTest('Kitchen refit')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Tile samples'] }] })
  await note('Tile samples').waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Worktop quotes', ['Tile samples']] }] })
  const group = page.locator('.react-flow__node-section', { hasText: 'Worktop quotes' })
  await group.waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  const find = async (words, row) => {
    await clearSelection()
    await page.keyboard.press('Control+k')
    await page.locator('[cmdk-input]').fill(words)
    await page.locator('.pal-places [cmdk-item]', { hasText: row }).click()
  }
  await find('kitchen', 'Kitchen refit')
  await page.getByRole('button', { name: /^Board: Kitchen refit/ }).waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.getByRole('button', { name: /^Board: Main/ }).waitFor()
  await find('worktop', 'Group in Kitchen refit')
  await page.getByRole('button', { name: /^Board: Kitchen refit/ }).waitFor()
  assert.ok(await until(async () => /\bselected\b/.test((await group.getAttribute('class')) || '')), 'the group is picked')
  // nothing typed: no such rows
  await clearSelection()
  await page.keyboard.press('Control+k')
  await page.locator('[cmdk-input]').waitFor()
  assert.equal(await page.locator('.pal-places').count(), 0)
  await page.keyboard.press('Escape')
  await dropTestSpace('Kitchen refit', [{ ref: 'Worktop quotes', action: 'remove' }, { ref: 'Tile samples', action: 'remove' }])
})

test('small things: cells pasted from Excel make a table, a block of cells shows its sum, a chart writes its numbers and copies as a picture, so does a section, a space duplicates, an empty space offers starters', async () => {
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Small things'] }] })
  assert.equal(made.output.ok, true)
  assert.ok(await until(async () => /Small things/.test(await page.locator('.space-switch').first().innerText().catch(() => ''))), 'the new space is shown')
  // an empty space offers starter boards
  assert.ok(await until(async () => (await page.getByRole('group', { name: 'Start with' }).count()) === 1), 'starters on an empty space')

  // cells copied from a spreadsheet (tab-separated rows), pasted on the board: a table
  await clearSelection()
  await page.mouse.move(700, 450)
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'Team\tCost\r\nDesign\t120\r\nData\t1450\r\nDesign\t340\r\n')
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
  })
  const card = page.locator('.react-flow__node-table', { hasText: 'Pasted table' })
  await card.waitFor({ timeout: 8000 })
  assert.ok(await until(async () => (await card.locator('[data-cell="3:1"]').inputValue().catch(() => '')).includes('340')), 'its rows')
  assert.equal(await page.getByRole('group', { name: 'Start with' }).count(), 0, 'no starters once there is a card')

  // a block of cells: its sum, average and count under the table
  await card.locator('[data-cell="1:1"]').click()
  await card.locator('[data-cell="3:1"]').click({ modifiers: ['Shift'] })
  const stats = card.getByTestId('tbl-stats')
  assert.ok(await until(async () => /Sum\s*1,?910/.test(await stats.innerText().catch(() => ''))), `the sum (${await stats.innerText().catch(() => 'none')})`)
  assert.match(await stats.innerText(), /Count\s*3/)
  await page.keyboard.press('Escape')

  // a chart from it, its numbers written on the bars
  await card.locator('[data-cell="1:0"]').click({ button: 'right' })
  const menu = page.locator('[role=menu]').last()
  await menu.getByRole('menuitem', { name: 'Chart totals by Team' }).click()
  await page.locator('.react-flow__node-chart', { hasText: 'Cost by Team' }).waitFor()
  const chart = page.locator(`.react-flow__node[data-id="${await page.locator('.react-flow__node-chart', { hasText: 'Cost by Team' }).getAttribute('data-id')}"]`)
  const chartMenu = async name => {
    await chart.locator('.card-title, header').first().click({ button: 'right' })
    await menu.waitFor()
    await menu.getByRole('menuitem', { name }).click()
  }
  assert.equal(await chart.locator('.chart-value').count(), 0)
  await chartMenu('Show the numbers')
  assert.ok(await until(async () => (await chart.locator('.chart-value').count()) === 2), 'a number on each bar')
  assert.deepEqual(await chart.locator('.chart-value').allTextContents(), ['460', '1,450'])
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.type === 'chart' && /\|values$/.test(c.ref))), 'kept in its ref')

  // a chart and a section, each as a picture on the clipboard
  if (!inWebKit) {
    await allowClipboard()
    const png = () =>
      page.evaluate(async () => {
        const [item] = window.__copied || (await navigator.clipboard.read())
        window.__copied = null
        return item.types.includes('image/png') ? (await item.getType('image/png')).size : 0
      })
    await chartMenu('Copy as a picture')
    // (its own words: the table pasted above says "from what you copied", and the picture isn't there yet)
    assert.ok(await until(async () => (await page.locator('[data-sonner-toast], [role=status]').allInnerTexts()).join(' ').includes('Chart copied')), 'it says so')
    assert.ok((await png()) > 1000, 'the chart as a PNG')
    const s = await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Spend', 'Pasted table', 'Bar chart, totals by Team'] }] })
    assert.notEqual(s.output?.ok, false, JSON.stringify(s).slice(0, 300))
    const section = page.locator('.react-flow__node-section .section-title', { hasText: 'Spend' }).first()
    await section.waitFor()
    await section.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Copy as a picture' }).click()
    assert.ok(await until(async () => (await page.locator('[data-sonner-toast], [role=status]').allInnerTexts()).join(' ').includes('Group copied'), 20000), 'it says so')
    assert.ok((await png()) > 1000, 'the section as a PNG')
  }

  // the space duplicated: its table copied (a file of its own), the chart on the copy, in a space of its own
  await page.locator('.space-switch').first().click()
  await menu.getByRole('menuitem', { name: 'Duplicate this board' }).click()
  assert.ok(await until(async () => /Small things copy/.test(await page.locator('.space-switch').first().innerText().catch(() => '')), 8000), 'the copy is shown')
  let board
  assert.ok(await until(async () => {
    board = await api('/api/board')
    return board.cards.some(c => c.space === 'small-things-copy' && c.type === 'chart')
  }), 'the cards are in the copy')
  const [first, copy] = ['small-things', 'small-things-copy'].map(sp => board.cards.find(c => c.space === sp && c.type === 'table'))
  assert.ok(first && copy && first.ref !== copy.ref, 'a table of its own')
  assert.ok(board.cards.find(c => c.space === 'small-things-copy' && c.type === 'chart').ref.startsWith(copy.ref + '#'), 'the chart is on the copy')
  assert.deepEqual((await api(`/api/tables?p=${encodeURIComponent(copy.ref)}`)).rows, (await api(`/api/tables?p=${encodeURIComponent(first.ref)}`)).rows, 'the same rows')
  if (!inWebKit) assert.ok(board.cards.some(c => c.space === 'small-things-copy' && c.type === 'section'), 'the section too')

  // a starter on a new empty space: a budget table with its chart
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Starting'] }] })
  const starters = page.getByRole('group', { name: 'Start with' })
  await starters.waitFor()
  await starters.getByRole('button', { name: /Budget/ }).click()
  await page.locator('.react-flow__node-table', { hasText: 'Budget' }).first().waitFor({ timeout: 8000 })
  await page.locator('.react-flow__node-chart', { hasText: 'Cost by Category' }).first().waitFor({ timeout: 8000 })
  assert.equal(await starters.count(), 0, 'the starters go')

  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test("a diagram in layers stays whole: a table or note made after it doesn't land in its layers, and Bring together moves it as one", async () => {
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Layers'] }] })
  assert.equal(made.output.ok, true)
  assert.ok(await until(async () => /Layers/.test(await page.locator('.space-switch').first().innerText().catch(() => ''))), 'the new space is shown')
  const drawn = await agent('act', {
    steps: [
      {
        ref: 'Board',
        action: 'drawLayout',
        args: [
          {
            kind: 'lanes',
            title: 'Layered',
            groups: [
              { title: 'Top', items: [{ id: 'a', text: '**Alpha**' }, { id: 'b', text: '**Beta**' }] },
              { title: 'Middle', items: [{ id: 'c', text: '**Gamma**' }, { id: 'd', text: '**Delta**' }, { id: 'e', text: '**Epsilon**' }] },
              { title: 'Bottom', items: [{ id: 'f', text: '**Zeta**' }] },
            ],
            arrows: [{ from: 'a', to: 'c' }, { from: 'd', to: 'f' }],
          },
        ],
      },
    ],
  })
  assert.notEqual(drawn.output?.ok, false, JSON.stringify(drawn).slice(0, 300))
  // its layers belong to it, as its blocks do (so it moves, and is kept clear of, as one)
  assert.ok(await until(async () => {
    const cards = (await api('/api/board')).cards.filter(c => c.space === 'layers')
    const tags = new Set(cards.filter(c => c.type === 'section' || c.type === 'shape').map(c => c.diagram))
    return cards.filter(c => c.type === 'section').length === 3 && tags.size === 1 && !tags.has(undefined)
  }), 'the layers carry the diagram they belong to')
  const after = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Layer list', [['Layer', 'Done'], ['Top', ''], ['Middle', '']]] }, { ref: 'Board', action: 'addSticky', args: ['Layer notes\n- one\n- two'] }] })
  assert.notEqual(after.output?.ok, false, JSON.stringify(after).slice(0, 300))
  assert.ok(!after.output?.layout?.stickingOut, `nothing sticks out of a layer: ${JSON.stringify(after.output?.layout)}`)
  await agent('act', { steps: [{ ref: 'Board', action: 'bringTogether' }] })
  await page.waitForTimeout(900)
  let check
  assert.ok(
    await until(async () => {
      const cards = (await api('/api/board')).cards.filter(c => c.space === 'layers')
      const layers = cards.filter(c => c.type === 'section')
      const inside = (s, c) => c.x >= s.x - 1 && c.y >= s.y - 1 && c.x + c.w <= s.x + s.w + 1 && c.y + c.h <= s.y + s.h + 1
      const overlaps = (s, c) => c.x < s.x + s.w && c.x + c.w > s.x && c.y < s.y + s.h && c.y + c.h > s.y
      const blocks = cards.filter(c => c.type === 'shape' && /Alpha|Beta|Gamma|Delta|Epsilon|Zeta/.test(c.shape?.text ?? ''))
      const others = cards.filter(c => c.type === 'table' || c.type === 'note')
      check = { layers: layers.length, blocks: blocks.map(b => [b.shape.text, layers.some(s => inside(s, b))]), others: others.map(o => [o.type, layers.some(s => overlaps(s, o))]) }
      return layers.length === 3 && blocks.length === 6 && blocks.every(b => layers.some(s => inside(s, b))) && others.length === 2 && others.every(o => !layers.some(s => overlaps(s, o)))
    }),
    `every block still in its layer, the table and note outside them: ${JSON.stringify(check)}`,
  )
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test("Claude's own work: a diagram redrawn in place and its own group taken off with no Allow; names as saved and as just written work in the same call; a new group lands clear", async () => {
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Redraws'] }] })
  assert.equal(made.output.ok, true)
  await page.waitForTimeout(400)
  const lanes = middle => ({ kind: 'lanes', title: 'Shop systems', groups: [{ title: 'Front', items: [{ id: 'till', text: '**Till**' }] }, { title: 'Back', items: [{ id: 'mid', text: middle }] }], arrows: [{ from: 'till', to: 'mid' }] })
  const first = await agent('act', { steps: [{ ref: 'Board', action: 'drawLayout', args: [lanes('**Stock list**')] }] })
  assert.equal(first.output.ok, true, JSON.stringify(first.output))
  const was = first.output.steps[0].result.at
  // drawn again with replaces: the old one comes off, the new one goes where it was, and nobody is asked
  const again = await agent('act', { steps: [{ ref: 'Board', action: 'drawLayout', args: [{ ...lanes('**Stock sheet**'), replaces: 'Shop systems' }] }] })
  assert.equal(again.output.ok, true, JSON.stringify(again.output))
  const now = again.output.steps[0].result
  assert.ok(now.replaced >= 5, `the old one's cards came off: ${JSON.stringify(now)}`)
  assert.ok(Math.abs(now.at.x - was.x) < 60 && Math.abs(now.at.y - was.y) < 60, `where it was: ${JSON.stringify(now.at)} vs ${JSON.stringify(was)}`)
  assert.equal(await allow.count(), 0, 'no Allow')
  assert.ok(await until(async () => {
    const texts = (await api('/api/board')).cards.filter(c => c.space === 'redraws' && c.type === 'shape').map(c => c.shape?.text ?? '')
    return texts.some(t => /Stock sheet/.test(t)) && !texts.some(t => /Stock list/.test(t)) && texts.filter(t => /Shop systems/.test(t)).length === 1
  }), 'one diagram, the new one')
  // a group of its own (made by it, only its cards in it) it takes off with no Allow
  const gone = await agent('act', { steps: [{ ref: 'Board', action: 'removeSection', args: ['Back', true] }] })
  assert.equal(gone.output.ok, true, JSON.stringify(gone.output))
  assert.equal(await allow.count(), 0, 'no Allow for its own group')
  assert.ok(await until(async () => !(await api('/api/board')).cards.some(c => c.space === 'redraws' && /Stock sheet/.test(c.shape?.text ?? ''))), 'the group went with what was in it')

  // a title with ":" is saved without it; named as written, a later step still finds it. A sticky note is named by its
  // first line in the very call that wrote it, even when the notes list comes late (as on CI: held back here)
  const notesList = url => new URL(url).pathname === '/api/notes'
  const late = route => new Promise(r => setTimeout(r, 4000)).then(() => route.continue()).catch(() => {})
  await page.route(notesList, late)
  const named = await agent('act', { steps: [
    { ref: 'Board', action: 'addTable', args: ['Office names: examples for Julie', [['Office', 'City'], ['North', 'Leeds']]] },
    { ref: 'Office names: examples for Julie', action: 'read' },
    { ref: 'Board', action: 'addSticky', args: ['Opening hours\n- 9 to 5'] },
    { ref: 'Opening hours', action: 'setColor', args: ['green'] },
  ] })
  await page.unroute(notesList, late)
  assert.equal(named.output.ok, true, JSON.stringify(named.output).slice(0, 600))
  assert.ok(named.output.steps[1].ref, 'the table named with its ":" was found')

  // a group round two cards with another between them: once laid out it sits on that one, so it moves clear
  const three = await agent('act', { steps: [
    { ref: 'Board', action: 'addSticky', args: ['Left card\n- a'] },
    { ref: 'Board', action: 'addSticky', args: ['Middle card\n- b'] },
    { ref: 'Board', action: 'addSticky', args: ['Right card\n- c'] },
    { ref: 'Middle card', action: 'placeNextTo', args: ['Left card'] },
    { ref: 'Right card', action: 'placeNextTo', args: ['Middle card'] },
  ] })
  assert.equal(three.output.ok, true, JSON.stringify(three.output).slice(0, 600))
  const grouped = await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Ends', ['Left card', 'Right card']] }] })
  assert.equal(grouped.output.ok, true, JSON.stringify(grouped.output).slice(0, 600))
  let seen
  assert.ok(await until(async () => {
    const cards = (await api('/api/board')).cards.filter(c => c.space === 'redraws')
    const sec = cards.find(c => c.type === 'section' && c.title === 'Ends')
    const path = (await api('/api/notes')).notes.find(n => n.title === 'Middle card')?.path
    const mid = cards.find(c => c.type === 'note' && c.ref === path)
    seen = { sec, mid }
    return sec && mid && !(mid.x < sec.x + sec.w && mid.x + mid.w > sec.x && mid.y < sec.y + sec.h && mid.y + mid.h > sec.y)
  }), `the group is clear of the middle card: ${JSON.stringify(seen)}`)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test("Claude's Tidy moves only the cards it can see: a private one stays where the user put it", async () => {
  await clearSelection()
  // a board of its own: one card shared with agents, far off, and one kept private (Main's by now are in groups, which
  // Tidy leaves as they are)
  fs.writeFileSync(path.join(notesDir, 'stickies', 'tidy-seen.md'), 'Tidy seen e2e\n')
  fs.writeFileSync(path.join(notesDir, 'stickies', 'tidy-private.md'), 'Tidy private e2e\n')
  if ((await api('/api/board')).spaces.length >= 20) await dropSpacesForTest()
  const card = (id, ref, x, y, agents) => ({ id, type: 'note', ref, x, y, w: 300, h: 280, agents, space: 'tidy-e2e' })
  await rewriteBoard(b => ({
    ...b,
    spaces: [...b.spaces, { id: 'tidy-e2e', name: 'Tidy e2e' }],
    cards: [...b.cards, card('tidy-private', 'stickies/tidy-private.md', 0, 0, 'private'), card('tidy-seen', 'stickies/tidy-seen.md', 1400, 900, 'shared')],
    space: 'tidy-e2e',
  }))
  await page.getByRole('button', { name: /^Board: Tidy e2e/ }).waitFor()
  await page.waitForTimeout(600)
  const at = async id => {
    const c = (await api('/api/board')).cards.find(x => x.id === id)
    return c && { x: Math.round(c.x), y: Math.round(c.y) }
  }
  const priv = await at('tidy-private')
  const seen = await at('tidy-seen')
  const t = await agent('act', { steps: [{ ref: 'Board', action: 'tidy' }] })
  assert.notEqual(t.output?.ok, false, JSON.stringify(t.output).slice(0, 300))
  assert.ok(await until(async () => JSON.stringify(await at('tidy-seen')) !== JSON.stringify(seen)), 'the card Claude sees was tidied')
  assert.deepEqual(await at('tidy-private'), priv, 'the private card stayed put')
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await until(async () => (await api('/api/board')).space === 'main')
  await dropSpacesForTest(s => s.id === 'tidy-e2e')
})

test("a snapshot says each kind of card's actions once; a query still gives a card's own", async () => {
  await spaceForTest('Compact e2e')
  const made = await agent('act', { steps: [
    { ref: 'Board', action: 'addSticky', args: ['Compact one\n- a'] },
    { ref: 'Board', action: 'addSticky', args: ['Compact two\n- b'] },
  ] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  // (on a board as full as this file leaves it, the snapshot's list stops before the newest cards: what is in it is checked)
  const snap = (await agent('snapshot')).output
  const kinds = snap.find(c => c.component === 'actions')
  assert.ok(kinds && Object.values(kinds.value).every(a => Array.isArray(a) && a.includes('read')), `actions by kind: ${JSON.stringify(kinds).slice(0, 300)}`)
  assert.equal(snap.findIndex(c => c.component === 'actions'), snap.findIndex(c => c.component === 'board') + 1, 'right after the board')
  const cards = snap.filter(c => c.component === 'card')
  assert.ok(cards.some(c => !c.actions), 'cards of a kind carry no list of their own')
  for (const c of cards.filter(c => !c.actions)) assert.ok(kinds.value[c.value.kind], `${c.label}: its kind (${c.value.kind}) has its list`)
  const found = [(await agent('query', { text: 'Compact one' })).output].flat(2).find(c => c?.label === 'Compact one')
  assert.ok(found?.actions?.includes('setColor'), 'a query gives the full list')
  await dropTestSpace('Compact e2e', [{ ref: 'Compact one', action: 'remove' }, { ref: 'Compact two', action: 'remove' }])
})

test('cards out of view: a chip at the edge they are past, and with none in view a box that says where and goes there', async () => {
  await clearSelection()
  await spaceForTest('Out of view e2e')
  await page.waitForTimeout(400)
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Far card\n\nhere'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await page.waitForTimeout(600)
  assert.equal(await page.locator('.offview-empty').count(), 0, 'the card is in view: no box')
  // scrolled well down, past it (on empty board: over the card, the wheel scrolls the card)
  await page.mouse.move(120, 560)
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 400)
  const box = page.locator('.offview-empty')
  await box.waitFor({ timeout: 5000 })
  assert.match(await box.innerText(), /Nothing in view\. 1 card is further up\./)
  assert.equal(await page.locator('.offview-top').getAttribute('aria-label'), '1 card further up: go there')
  await box.getByRole('button', { name: 'Go there' }).click()
  // (the view glides there: the box and chip go as it starts, the card is in view once it ends)
  const vp = page.viewportSize()
  assert.ok(await until(async () => {
    const card = await page.locator('.react-flow__node-note', { hasText: 'Far card' }).boundingBox()
    return card && card.y < vp.height && card.y + card.height > 0
  }), 'the card is in view')
  await page.waitForTimeout(500)
  assert.equal(await page.locator('.offview-empty, .offview-chip').count(), 0, 'back in view: no box, no chip')
  await dropTestSpace('Out of view e2e', [{ ref: 'Far card', action: 'remove' }])
})

test("a tour: Claude takes the user through the board stop by stop, pointing at a cell and a line, Next and Esc; the card plays it again from a stop", async () => {
  // (words shown, not spoken: the test browser has no voice to wait on; quick, so a stop ends by itself soon)
  await page.evaluate(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1.5 })))
  await spaceForTest('Tour e2e')
  await page.waitForTimeout(400)
  const made = await agent('act', { steps: [
    { ref: 'Board', action: 'addSticky', args: ['Why we are here\n- Check the budget\n- Plan the next step'] },
    { ref: 'Board', action: 'addTable', args: ['Tour budget', [['Item', 'Planned', 'Spent'], ['Rent', '1200', '1200'], ['Training', '400', '650']]] },
  ] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await page.waitForTimeout(600)
  const stops = [
    { card: 'Why we are here', say: 'This board checks the budget.' },
    { card: 'Tour budget', say: 'Training ran over.', point: 'C3' },
    { card: 'Why we are here', say: 'Next, plan the next step.', point: 'Plan the next step' },
  ]
  // a stop that names no card here, or points where its card can't, is turned back with why
  const wrong = await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: ['Bad', [{ card: 'No such card', say: 'Hi.' }]] }] })
  assert.match(JSON.stringify(wrong), /Stop 1/)
  const offChart = await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: ['Bad', [{ card: 'Tour budget', say: 'Hi.', point: { at: 'Training' } }]] }] })
  assert.equal(offChart.output?.ok, false, JSON.stringify(offChart.output).slice(0, 300))
  assert.equal(await page.locator('.react-flow__node-tour').count(), 0, 'no tour card for a tour turned back')

  const toured = await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: ['The budget', stops] }] })
  assert.match(String(toured.output?.steps?.[0]?.result), /Made the tour "The budget" \(3 stops, about 1 min\) and offered it/, JSON.stringify(toured.output).slice(0, 400))
  const panel = page.locator('.tour-panel')
  // offered, not played (13 Dec): nothing moves until Start; Enter starts it
  const offer = page.locator('.tour-offer')
  await offer.waitFor()
  assert.match(await offer.innerText(), /Start the tour\? 3 stops, about 1 min/)
  assert.ok(!(await page.evaluate(() => document.body.classList.contains('tour-on'))), 'nothing dimmed or moved before Start')
  await page.keyboard.press('Enter')
  await offer.waitFor({ state: 'detached' })
  await panel.locator('.tour-count').waitFor()
  assert.equal(await panel.locator('.tour-title').innerText(), 'The budget')
  assert.match(await panel.locator('.tour-count').innerText(), /1 of 3/)
  assert.match(await panel.locator('.tour-say').innerText(), /This board checks the budget\./)
  assert.ok(await page.evaluate(() => document.body.classList.contains('tour-on')), 'the rest of the board steps back')
  // the first stop stays framed: the board's "show what Claude made" doesn't pull the view to the new tour card
  await page.keyboard.press('p')
  await page.waitForTimeout(1400)
  const inView = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.react-flow__node')].find(n => n.textContent?.includes('Why we are here'))
    const r = el?.getBoundingClientRect()
    return !!r && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight
  })
  assert.ok(inView, 'stop 1 is still on screen after the call is answered')
  await page.keyboard.press('p')
  // paused, it stays; Next goes on and rings the cell
  await page.keyboard.press('p')
  await panel.getByRole('button', { name: 'Play (P)' }).waitFor()
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => /2 of 3/.test(await panel.locator('.tour-count').innerText())), 'Next, with a card selected: the arrow is the tour\'s')
  assert.match(await panel.locator('.tour-where').innerText(), /Tour budget · cells C3/i)
  await page.locator('.tour-ring').waitFor({ timeout: 6000 })
  // the last stop lights its line in the sticky, with Done
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => page.evaluate(() => (CSS.highlights?.get('cockpit-tour')?.size ?? 0) > 0), 6000), 'the line is lit')
  await panel.getByRole('button', { name: /Done/ }).waitFor()
  // Esc ends it
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.ok(!(await page.evaluate(() => document.body.classList.contains('tour-on'))))

  // its card lists the stops; a click on one plays from there, and it goes on by itself
  const card = page.locator('.react-flow__node-tour', { hasText: 'The budget' })
  await card.waitFor()
  assert.match(await card.innerText(), /3 stops/)
  await card.locator('.tour-item').nth(1).click()
  assert.ok(await until(async () => /2 of 3/.test(await panel.locator('.tour-count').innerText())), 'from the stop clicked')
  assert.ok(await until(async () => /3 of 3/.test(await panel.locator('.tour-count').innerText()), 12000), 'a stop ends and the next comes')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  // played to its end: nothing to go on from. Left part way, its card goes on from there, after a reload too
  const goOn = card.getByRole('button', { name: /^Go on from stop/ })
  assert.equal(await goOn.count(), 0, 'it was at its last stop')
  await card.locator('.tour-item').nth(1).click()
  assert.ok(await until(async () => /2 of 3/.test(await panel.locator('.tour-count').innerText())), 'on stop 2')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await page.reload()
  await card.waitFor()
  assert.equal(await goOn.innerText(), 'Go on from stop 2')
  await goOn.click()
  assert.ok(await until(async () => (await panel.count()) > 0 && /2 of 3/.test(await panel.locator('.tour-count').innerText().catch(() => ''))), 'on from stop 2')
  assert.equal(await goOn.count(), 0, 'no way on while it plays')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  // Claude plays it again from a stop; the same title replaces it rather than making another
  const replay = await agent('act', { steps: [{ ref: 'The budget', action: 'play', args: [3] }] })
  assert.notEqual(replay.output?.ok, false, JSON.stringify(replay.output).slice(0, 300))
  // offered from stop 3; Not now (Esc) leaves it on its card, and Start plays it from there
  await offer.waitFor()
  assert.match(await offer.innerText(), /1 stop from stop 3/)
  await page.keyboard.press('Escape')
  await offer.waitFor({ state: 'detached' })
  await agent('act', { steps: [{ ref: 'The budget', action: 'play', args: [3] }] })
  await offer.getByRole('button', { name: 'Start' }).click()
  assert.ok(await until(async () => (await panel.count()) > 0 && /3 of 3/.test(await panel.locator('.tour-count').innerText().catch(() => ''))), 'played from stop 3')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  const again = await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: ['The budget', stops.slice(0, 2)] }] })
  assert.match(String(again.output?.steps?.[0]?.result), /Updated the tour "The budget" \(2 stops/)
  assert.equal(await page.locator('.react-flow__node-tour').count(), 1)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test('tours carry on into each other: Then play on the card (or Claude\'s thenPlay), a countdown at the end, Stay here, and the → key', async () => {
  await page.evaluate(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1.6 })))
  await spaceForTest('Tour chain e2e')
  await page.waitForTimeout(400)
  const made = await agent('act', { steps: [
    { ref: 'Board', action: 'addSticky', args: ['Chapter one card'] },
    { ref: 'Board', action: 'addSticky', args: ['Chapter two card'] },
  ] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await page.waitForTimeout(600)
  const offer = page.locator('.tour-offer')
  const panel = page.locator('.tour-panel')
  for (const [title, card, say] of [['Part 1', 'Chapter one card', 'One.'], ['Part 2', 'Chapter two card', 'Two.']]) {
    await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: [title, [{ card, say }]] }] })
    await offer.waitFor()
    await page.keyboard.press('Escape')
    await offer.waitFor({ state: 'detached' })
  }
  // Claude sets Part 1 to carry on into Part 2; the other way round would loop, so it is turned back
  const set = await agent('act', { steps: [{ ref: 'Part 1', action: 'thenPlay', args: ['Part 2'] }] })
  assert.match(String(set.output?.steps?.[0]?.result), /carries on into "Part 2"/, JSON.stringify(set.output).slice(0, 300))
  const loop = await agent('act', { steps: [{ ref: 'Part 2', action: 'thenPlay', args: ['Part 1'] }] })
  assert.match(JSON.stringify(loop), /loop/)
  const one = page.locator('.react-flow__node-tour', { hasText: 'Part 1' })
  assert.ok(await until(async () => /then Part 2/.test(await one.innerText())), 'its card says what plays after it')
  // the card's menu has it too, ticked
  await one.hover()
  await one.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Then play' }).hover()
  await page.getByRole('menuitem', { name: /Part 2/ }).waitFor()
  assert.equal(await page.getByRole('menuitem', { name: /Part 1/ }).count(), 0, 'not itself')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  // played by itself: at its end "Next: Part 2" counts down, then Part 2 plays
  await one.locator('.tour-play').click()
  await panel.locator('.tour-count').waitFor()
  assert.equal(await panel.locator('.tour-title').innerText(), 'Part 1')
  assert.ok(await until(async () => /Next: Part 2, in \d s/.test(await panel.locator('.tour-end').innerText().catch(() => '')), 10000), 'the countdown shows')
  await featureShot('tours-carry-on')
  assert.ok(await until(async () => (await panel.locator('.tour-title').innerText().catch(() => '')) === 'Part 2', 10000), 'Part 2 plays on')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })

  // Stay here stops the countdown; → carries on when the user wants
  await one.locator('.tour-play').click()
  await panel.getByRole('button', { name: 'Stay here' }).waitFor({ timeout: 10000 })
  await panel.getByRole('button', { name: 'Stay here' }).click()
  await page.waitForTimeout(6500)
  assert.equal(await panel.locator('.tour-title').innerText(), 'Part 1', 'stayed')
  assert.match(await panel.locator('.tour-end').innerText(), /Next: Part 2/)
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => (await panel.locator('.tour-title').innerText().catch(() => '')) === 'Part 2'), '→ plays the next tour')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  // none: it stops at its end
  const none = await agent('act', { steps: [{ ref: 'Part 1', action: 'thenPlay', args: [''] }] })
  assert.match(String(none.output?.steps?.[0]?.result), /stops at its end/)
  assert.ok(await until(async () => !/then Part 2/.test(await one.innerText())))
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test("a card's menu says, quietly at its end, when it came on the board, who put it there and when it last changed; Claude's read() says it too", async () => {
  await spaceForTest('Card times e2e')
  await page.waitForTimeout(400)
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Venue shortlist'] }] })
  const card = page.locator('.react-flow__node', { hasText: 'Venue shortlist' }).first()
  await card.waitFor()
  // (saved first: the board keeps the times)
  await page.waitForTimeout(1500)
  await card.hover()
  await card.getByRole('button', { name: 'More' }).click()
  const line = page.locator('[role=menu] .card-times')
  assert.ok(await until(async () => /^Added today at \d\d:\d\d by Claude$/.test((await line.innerText()).trim())), `the line: ${await line.innerText().catch(() => '')}`)
  await featureShot('card-times')
  await page.keyboard.press('Escape')
  // Claude changes its colour: changed, a moment later
  await agent('act', { steps: [{ ref: 'Venue shortlist', action: 'setColor', args: ['green'] }] })
  await page.waitForTimeout(1500)
  const read = await agent('act', { steps: [{ ref: 'Venue shortlist', action: 'read' }] })
  const onBoard = String(read.output?.steps?.[0]?.result?.onBoard ?? JSON.stringify(read.output))
  assert.match(onBoard, /^Added today at \d\d:\d\d by Claude/, onBoard)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.waitForTimeout(400)
})

test("a tour stop can be a document's walk-through: its words, then the walk-through with the tour's keys, then the next stop", async () => {
  await page.evaluate(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1.5 })))
  await spaceForTest('Walk tour e2e')
  const doc = path.join(T, 'Walk notes.md')
  fs.writeFileSync(doc, '# Walk notes\n\nFirst, the order is placed.\n\nThen the card is charged.\n\nLast, the parcel ships.\n')
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [doc] }, { ref: 'Board', action: 'addSticky', args: ['After the walk'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const docTitle = 'Walk notes'
  assert.ok(await until(async () => [(await agent('query', { text: docTitle })).output].flat().some(c => c?.component === 'card' && /^Walk notes/.test(c.label))), 'the document is on the board')
  const label = [(await agent('query', { text: docTitle })).output].flat().find(c => c?.component === 'card' && /^Walk notes/.test(c.label)).label
  // walk on a card with nothing marked is turned back
  const early = await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: ['Early', [{ card: label, say: 'Read it.', walk: true }]] }] })
  assert.match(JSON.stringify(early.output), /Stop 1: walk opens a document's walk-through.*markText/)
  const marked = await agent('act', { steps: [{ ref: label, action: 'markText', args: [[{ text: 'First, the order is placed.', note: 'One' }, { text: 'Then the card is charged.', note: 'Two' }, { text: 'Last, the parcel ships.', note: 'Three' }]] }] })
  assert.notEqual(marked.output?.ok, false, JSON.stringify(marked.output).slice(0, 300))
  const toured = await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: ['Order walk', [{ card: label, say: 'Read the three steps.', walk: true }, { card: 'After the walk', say: 'Done.' }]] }] })
  assert.notEqual(toured.output?.ok, false, JSON.stringify(toured.output).slice(0, 300))
  await page.locator('.tour-offer').getByRole('button', { name: 'Start' }).click()
  // its words said (read), the walk-through opens full screen with its bar
  const bar = page.locator('.doc-guide.is-bar')
  assert.ok(await until(async () => /1 of 3/.test(await bar.innerText().catch(() => '')), 15000), 'the walk-through opens after the stop')
  // the tour's keys: a number then Enter, Home, End
  await page.keyboard.press('3')
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => /3 of 3/.test(await bar.innerText().catch(() => ''))), 'a number then Enter')
  await page.keyboard.press('Home')
  assert.ok(await until(async () => /1 of 3/.test(await bar.innerText().catch(() => ''))), 'Home')
  await page.keyboard.press('End')
  assert.ok(await until(async () => /3 of 3/.test(await bar.innerText().catch(() => ''))), 'End')
  // past the last passage the walk-through ends, full screen closes and the tour goes on to its next stop
  await page.keyboard.press('PageDown')
  assert.ok(await until(async () => (await page.locator('.reader').count()) === 0), 'full screen closed')
  const panel = page.locator('.tour-panel:not(.is-aside)')
  assert.ok(await until(async () => /2 of 2/.test(await panel.locator('.tour-count').innerText().catch(() => '')), 8000), 'the next stop')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  // the walk-through as the last stop: when it ends the tour is at its end and still playing, so the next tour comes
  const offered = page.locator('.tour-offer')
  for (const [name, stops] of [['Walk last', [{ card: label, say: 'Read them.', walk: true }]], ['Walk next', [{ card: 'After the walk', say: 'Done.' }]]]) {
    assert.notEqual((await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: [name, stops] }] })).output?.ok, false)
    await offered.waitFor()
    await page.keyboard.press('Escape')
    await offered.waitFor({ state: 'detached' })
  }
  await agent('act', { steps: [{ ref: 'Walk last', action: 'thenPlay', args: ['Walk next'] }] })
  await page.locator('.react-flow__node-tour', { hasText: 'Walk last' }).locator('.tour-play').click()
  assert.ok(await until(async () => /1 of 3/.test(await bar.innerText().catch(() => '')), 15000), 'the walk-through opens')
  await page.keyboard.press('End')
  await page.keyboard.press('PageDown')
  assert.ok(await until(async () => /Next: Walk next, in \d s/.test(await panel.locator('.tour-end').innerText().catch(() => '')), 8000), `the countdown to the next tour: ${await panel.innerText().catch(() => '')}`)
  assert.equal(await page.locator('.reader').count(), 0, 'the walk-through is not opened again')
  assert.ok(await until(async () => (await panel.locator('.tour-title').innerText().catch(() => '')) === 'Walk next', 10000), 'and it plays')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  const left = (await agent('snapshot')).output.filter(c => c.component === 'card' && c.value?.space === 'Walk tour e2e').map(c => ({ ref: c.label, action: 'remove' }))
  await dropTestSpace('Walk tour e2e', left)
})

// A space of its own for a test near the end of the file, when the tests before have made the 20 there can be: an
// empty one goes first. (The test takes its space off again when it's done.)
// (empty spaces taken off by writing the board: Claude isn't shown a space with nothing shared in it, so can't name it)
async function dropEmptySpaces(which = () => true, most = 1) {
  const b = await api('/api/board')
  const empty = b.spaces.filter(s => s.id !== 'main' && which(s) && !b.cards.some(c => c.space === s.id))
  const drop = new Set(empty.slice(0, most).map(s => s.id))
  if (!drop.size) return
  await rewriteBoard(b => ({ ...b, spaces: b.spaces.filter(s => !drop.has(s.id)), space: drop.has(b.space) ? 'main' : b.space }))
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
  await page.waitForTimeout(600)
}
// Takes test spaces off with their cards by writing the board (removeSpace refuses a space with cards in it, and many
// tests leave theirs: at 20 spaces the next test couldn't make one). Spaces named "... e2e" go first, then the oldest.
async function dropSpacesForTest(which = () => true, most = 1) {
  const b = await api('/api/board')
  const can = b.spaces.filter(s => s.id !== 'main' && s.id !== b.space && which(s))
  const drop = new Set([...can.filter(s => / e2e$/.test(s.name)), ...can.filter(s => !/ e2e$/.test(s.name))].slice(0, most).map(s => s.id))
  if (!drop.size) return
  await rewriteBoard(b => ({ ...b, spaces: b.spaces.filter(s => !drop.has(s.id)), cards: b.cards.filter(c => !drop.has(c.space)) }))
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
  await page.waitForTimeout(600)
}
async function spaceForTest(name) {
  if ((await api('/api/board')).spaces.length >= 20) await dropEmptySpaces()
  if ((await api('/api/board')).spaces.length >= 20) await dropSpacesForTest()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: [name] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 400))
  await page.getByRole('button', { name: new RegExp(`^Board: ${name}`) }).waitFor()
}
async function dropTestSpace(name, steps) {
  await agent('act', { steps: [...steps, { ref: 'Board', action: 'removeSpace', args: [name] }, { ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  // (its removal is saved about 600 ms later)
  // still there (cards left in it): taken off with them
  if (!(await until(async () => !(await api('/api/board')).spaces.some(s => s.name === name), 2000))) {
    await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
    await dropSpacesForTest(s => s.name === name)
  }
}

test('at the 20 spaces there can be, an agent is told none was made, and the space shown is not shared by it', async () => {
  const start = await api('/api/board')
  const names = []
  for (let i = start.spaces.length; i < 20; i++) {
    names.push(`Filler ${i}`)
    await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: [`Filler ${i}`] }] })
  }
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  assert.ok(await until(async () => (await api('/api/board')).spaces.length === 20), `twenty spaces, not ${(await api('/api/board')).spaces.map(s => s.name).join(', ')}`)
  const over = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['One too many'] }] })
  assert.equal(over.output.ok, false)
  assert.match(JSON.stringify(over.output), /20 boards, the most there can be/)
  assert.equal((await api('/api/board')).spaces.some(s => s.name === 'One too many'), false)
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await dropEmptySpaces(s => s.name.startsWith('Filler '), 20)
  assert.equal((await api('/api/board')).spaces.some(s => s.name.startsWith('Filler')), false, 'the fillers gone again')
})

test("moving a card to another board: one side menu, 2 starred boards at its top (with none starred, the 2 gone to last), then the rest", async () => {
  // three boards of its own (room made first: on a board as full as this file leaves it, 20 is the most there can be)
  let b = await api('/api/board')
  if (b.spaces.length > 17) await dropEmptySpaces(() => true, b.spaces.length - 17)
  b = await api('/api/board')
  if (b.spaces.length > 17) await dropSpacesForTest(() => true, b.spaces.length - 17)
  const names = ['Stars A', 'Stars C', 'Stars D']
  await rewriteBoard(b => ({ ...b, spaces: [...b.spaces, ...names.map(n => ({ id: n.toLowerCase().replace(' ', '-'), name: n }))], space: 'main' }))
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
  await page.waitForTimeout(600)
  const have = (await api('/api/board')).spaces.map(s => s.name)
  assert.ok(names.every(n => have.includes(n)), `the three boards are there: ${have.join(', ')}`)
  // gone to C, then D, then back (from the board list, as the user does): those two are the last gone to
  for (const s of ['Stars C', 'Stars D', 'Main']) {
    await page.getByRole('button', { name: /^Board: / }).first().click()
    await page.getByRole('menuitem', { name: new RegExp(`^${s}`) }).click()
    await page.getByRole('button', { name: new RegExp(`^Board: ${s}`) }).waitFor()
  }
  assert.ok(await until(async () => {
    const sp = (await api('/api/board')).spaces
    const seen = n => sp.find(x => x.name === n)?.seen ?? 0
    return seen('Stars D') > seen('Stars C') && sp.filter(x => x.name !== 'Main' && x.name !== 'Stars D').every(x => (x.seen ?? 0) <= seen('Stars C'))
  }), 'C and D are the last gone to')
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Star test note\n- moves'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const card = page.locator('.react-flow__node', { hasText: 'Star test note' })
  await card.waitFor()
  const menuOf = async () => {
    await card.click({ button: 'right', position: { x: 60, y: 12 } })
    const menu = page.locator('[role=menu]').first()
    await menu.waitFor()
    return (await menu.locator(':scope > [role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0])
  }
  // the boards in the side menu, in order (A new board last, after a line)
  const sideOf = async () => {
    const l = await menuOf()
    assert.ok(l.includes('Move to another board') && !l.some(t => /^Move to Stars/.test(t)), `one side menu, no board in the menu itself: ${l}`)
    await page.getByRole('menuitem', { name: 'Move to another board' }).hover()
    const side = page.locator('[role=menu]').last()
    await side.getByRole('menuitem', { name: 'A new board' }).waitFor()
    return (await side.locator('[role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0]).filter(t => names.includes(t))
  }
  const close = async () => {
    for (let i = 0; i < 3 && (await page.locator('[role=menu]').count()); i++) await page.keyboard.press('Escape'), await page.waitForTimeout(150)
  }
  let side = await sideOf()
  assert.deepEqual(side.slice(0, 2), ['Stars D', 'Stars C'], `the 2 gone to last first: ${side}`)
  assert.ok(side.includes('Stars A'), `the rest after: ${side}`)
  await close()
  // star A in the board list: the list stays open, the star is on
  await page.getByRole('button', { name: /^Board: Main/ }).click()
  await page.getByRole('button', { name: 'Star Stars A' }).click()
  await page.getByRole('button', { name: 'Unstar Stars A' }).waitFor()
  // one Escape closes the list, though the star's tooltip is showing (the tooltip took it, and the list stayed open)
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('[role=menu]').count()) === 0), 'one Escape closes the board list')
  assert.ok(await until(async () => (await api('/api/board')).spaces.find(s => s.name === 'Stars A')?.starred === true), 'the star is kept')
  side = await sideOf()
  assert.equal(side[0], 'Stars A', `the starred board first: ${side}`)
  // a board from the side menu
  await page.getByRole('menuitem', { name: 'Stars D', exact: true }).click()
  assert.ok(await until(async () => (await api('/api/board')).cards.find(c => c.space === 'stars-d')), 'moved to Stars D')
  // tidy up: the note and the three boards go
  await rewriteBoard(b => ({ ...b, cards: b.cards.filter(c => c.space !== 'stars-d'), spaces: b.spaces.filter(s => !names.includes(s.name)), space: 'main' }))
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
  await page.waitForTimeout(600)
})

test('removing a board: its cards to Main, or taken off with it; Undo brings the board and its cards back', async () => {
  const cardsOn = async id => (await api('/api/board')).cards.filter(c => c.space === id)
  const idOf = async name => (await api('/api/board')).spaces.find(s => s.name === name)?.id
  const remove = async how => {
    await page.getByRole('button', { name: /^Board: Gone board/ }).click()
    await page.getByRole('menuitem', { name: 'Remove this board' }).hover()
    await page.getByRole('menuitem', { name: how }).click()
    await page.getByRole('button', { name: /^Board: Main/ }).waitFor()
  }
  const make = async () => {
    await spaceForTest('Gone board')
    const r = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Gone with its board'] }] })
    assert.notEqual(r.output?.ok, false, JSON.stringify(r.output).slice(0, 300))
    const id = await idOf('Gone board')
    assert.ok(await until(async () => (await cardsOn(id)).length === 1), 'the note is on the board')
    return { id, ref: (await cardsOn(id))[0].ref }
  }
  // with its cards: the board and the note go; Undo brings both back
  const { id, ref } = await make()
  await remove('Remove its cards too')
  assert.ok(await until(async () => !(await idOf('Gone board'))), 'the board is gone')
  assert.ok(!(await api('/api/board')).cards.some(c => c.ref === ref), 'its card went with it, not to Main')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  assert.ok(await until(async () => (await idOf('Gone board')) === id && (await cardsOn(id)).length === 1), 'Undo brings the board and its card back')
  // the other way: its cards go to Main
  await page.getByRole('button', { name: /^Board: / }).first().click()
  await page.getByRole('menuitem', { name: /^Gone board/ }).click()
  await remove('Move its cards to Main')
  assert.ok(await until(async () => !(await idOf('Gone board'))), 'the board is gone')
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.ref === ref && !c.space)), 'its card is in Main')
  // tidy up
  await rewriteBoard(b => ({ ...b, cards: b.cards.filter(c => c.ref !== ref), space: 'main' }))
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
  await page.waitForTimeout(600)
})

test("a group moved to a new board gives it its name; a board with nothing on it is removed in one step, with Undo", async () => {
  await spaceForTest('From here')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Book the van'] }] })
  await note('Book the van').waitFor()
  await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Moving day', ['Book the van']] }] })
  const group = page.locator('.react-flow__node-section', { hasText: 'Moving day' })
  await group.waitFor()
  await clearSelection()
  await group.getByText('Moving day').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to another board' }).hover()
  await page.getByRole('menuitem', { name: 'A new board' }).click()
  await page.getByRole('button', { name: /^Board: Moving day/ }).waitFor()
  await group.waitFor()
  // the board it came from is empty now: no choice to make
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['From here'] }] })
  const names = async () => (await api('/api/board')).spaces.map(s => s.name)
  await page.getByRole('button', { name: /^Board: From here/ }).click()
  await page.getByRole('menuitem', { name: 'Remove this board' }).click()
  assert.ok(await until(async () => !(await names()).includes('From here')), 'gone')
  await page.locator('.toast', { hasText: 'Removed From here' }).getByRole('button', { name: 'Undo' }).click()
  assert.ok(await until(async () => (await names()).includes('From here')), 'Undo brings it back')
  // one with cards still asks what to do with them
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Moving day'] }] })
  await page.getByRole('button', { name: /^Board: Moving day/ }).click()
  await page.getByRole('menuitem', { name: 'Remove this board' }).hover()
  await page.getByRole('menuitem', { name: 'Move its cards to Main' }).waitFor()
  await clearSelection()
  await dropSpacesForTest(s => ['From here', 'Moving day'].includes(s.name))
})

test('Always in view (an add-on): a card in the top right goes round thoughts and open tasks, shows a while and folds to a mark in the corner, resting on the mark brings it back (the top middle no longer does); Done ticks a task; the pencil lists the thoughts to add, change and remove; nothing at all when empty; Hide for an hour', async () => {
  const post = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b) })
  const long = 'A long thought e2e: the important thing is not to do everything, it is to do the next right thing and leave the rest for later.'
  await post('/api/config', { extras: { inView: true }, inView: { lines: ['Ship small, ship often.', long], tasks: true } })
  const task = await post('/api/tasks', { content: 'In view task e2e' })
  await page.reload()
  const card = page.getByRole('region', { name: 'Always in view' })
  await card.waitFor()
  const away = () => page.locator('.inview').evaluate(e => e.classList.contains('is-away'))
  const vp = page.viewportSize()
  // in the top right
  const box = await page.locator('.inview-card').boundingBox()
  assert.ok(box.x + box.width > vp.width - 40 && box.y < 80, `top right: ${JSON.stringify(box)}`)
  assert.equal(await away(), false, 'it shows when the board opens')
  // the pointer resting on it keeps it, while it goes round (8 s apart; other tests' tasks can be in the round too)
  const mark = page.getByRole('button', { name: "Show what's in view" })
  const bringBack = async () => {
    if (!(await away())) return void (await page.locator('.inview-card').hover())
    const m = await mark.boundingBox()
    await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2)
    await until(async () => !(await away()), 3000)
    await page.locator('.inview-card').hover()
  }
  // (keyboard focus in it keeps it out while it goes round; the pointer on it would hold it still)
  await page.keyboard.press('Shift')
  await card.getByRole('button', { name: 'Hide for an hour' }).focus()
  await page.mouse.move(40, 500)
  // wait for one to come round, then hold it under the pointer (one every 8 s or so: as long as the whole round takes,
  // other tests' open tasks being in it too)
  const inRound = 2 + (await api('/api/tasks')).filter(t => !t.doneOn).length
  const comesRound = want => until(async () => {
    if (!(await card.innerText()).includes(want)) return false
    await page.locator('.inview-card').hover()
    if ((await card.innerText()).includes(want)) return true
    await page.mouse.move(40, 500)
    return false
  }, Math.max(60000, inRound * 12000))
  assert.ok(await comesRound('A long thought e2e'), 'the long thought shows')
  const text = page.locator('.inview-text')
  assert.ok((await text.boundingBox()).height > 30, 'a long thought wraps onto more lines instead of being cut')
  await page.mouse.move(40, 500)
  assert.ok(await comesRound('In view task e2e'), 'the task shows')
  await card.getByRole('button', { name: 'Done: In view task e2e' }).click()
  await page.evaluate(() => document.activeElement?.blur?.())
  assert.ok(await until(async () => (await api('/api/tasks')).find(t => t.content === 'In view task e2e')?.doneOn), 'ticked off')
  // left alone, it folds to the mark, letting clicks through; the pointer near the top middle doesn't bring it back
  await page.mouse.move(40, 500)
  assert.ok(await until(async () => await away(), 15000), 'it folds after a while')
  await page.mouse.move(vp.width / 2, 52)
  await page.waitForTimeout(800)
  assert.equal(await away(), true, 'the top middle leaves it folded')
  // passing over the mark doesn't bring it back; resting on it does
  const m = await mark.boundingBox()
  await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2)
  await page.mouse.move(vp.width / 2, 300)
  await page.waitForTimeout(500)
  assert.equal(await away(), true, 'passing over the mark leaves it folded')
  await bringBack()
  assert.equal(await away(), false, 'resting on the mark brings it back')

  // the pencil: every thought as a list; change one, remove one, add one
  await card.getByRole('button', { name: "Change what's in view" }).click()
  const list = card.getByRole('list', { name: 'Thoughts to keep in view' })
  await list.waitFor()
  assert.match(await list.innerText(), /Ship small[\s\S]*A long thought e2e/)
  await list.getByRole('button', { name: 'Change: Ship small, ship often.' }).click()
  await card.getByLabel('Change this thought').fill('Talk less, build more')
  // (straight to another's ×, before the change has come back: it stays changed, 28 Dec)
  await list.getByRole('button', { name: `Remove: ${long}` }).click()
  assert.ok(await until(async () => JSON.stringify((await api('/api/config')).inView?.lines) === '["Talk less, build more"]'), `changed, and the other removed: ${JSON.stringify((await api('/api/config')).inView?.lines)}`)
  await card.getByLabel('Add a thought').fill('One more e2e')
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => JSON.stringify((await api('/api/config')).inView?.lines) === '["Talk less, build more","One more e2e"]'), 'added')
  // emptied in place: that thought goes
  await list.getByRole('button', { name: 'Change: One more e2e' }).click()
  await card.getByLabel('Change this thought').fill('')
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => JSON.stringify((await api('/api/config')).inView?.lines) === '["Talk less, build more"]'), 'emptied, it went')
  await card.getByLabel('Go round my open tasks too').uncheck()
  assert.ok(await until(async () => (await api('/api/config')).inView?.tasks === false), 'tasks off')
  await card.getByRole('button', { name: 'Done', exact: true }).click()
  assert.ok(await until(async () => (await card.innerText()).includes('Talk less, build more')), 'shown')

  // Settings > Add-ons has the same list
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.querySelector('.react-flow__pane')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await page.keyboard.press(',')
  await page.getByRole('button', { name: 'Add-ons', exact: true }).click()
  const settings = page.getByRole('dialog')
  await settings.getByRole('list', { name: 'Thoughts to keep in view' }).waitFor()
  await settings.getByRole('button', { name: 'Remove: Talk less, build more' }).click()
  assert.ok(await until(async () => (await api('/api/config')).inView?.lines?.length === 0), 'removed from Settings')
  await page.keyboard.press('Escape')
  // nothing to go round: no card at all (no empty line that reads like a thought)
  assert.ok(await until(async () => (await card.count()) === 0), 'nothing when empty')

  // Hide for an hour: gone, and Show it brings it back
  await post('/api/config', { inView: { lines: ['Back again e2e'], tasks: false } })
  await page.reload()
  await card.waitFor()
  await bringBack()
  await card.getByRole('button', { name: 'Hide for an hour' }).click()
  assert.ok(await until(async () => (await card.count()) === 0), 'hidden')
  await page.getByRole('button', { name: 'Show it', exact: true }).click()
  await card.waitFor()
  await post('/api/config', { extras: { inView: false }, inView: { lines: [], tasks: true } })
  if (task?.id) await post(`/api/tasks/${task.id}/remove`, {})
  await page.reload()
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
})

test("a group's menu: the other boards in one side menu, not one item a board; a board picked there takes the group and what's in it", async () => {
  await spaceForTest('Group move e2e')
  await spaceForTest('Group target e2e')
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Group move e2e'] }] })
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Grouped note e2e'] }, { ref: 'Board', action: 'addSection', args: ['Move me e2e', ['Grouped note e2e']] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const title = page.locator('.react-flow__node-section .section-title', { hasText: 'Move me e2e' })
  await title.waitFor()
  await title.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Group' })
  await menu.waitFor()
  const items = (await menu.locator(':scope > [role=menuitem]').allInnerTexts()).map(t => t.split('\n')[0])
  assert.ok(!items.some(t => /^Move to .+, with what's in it$/.test(t)), `no item a board: ${items}`)
  assert.ok(items.includes('Move to another board'), `one side menu: ${items}`)
  await page.getByRole('menuitem', { name: 'Move to another board' }).hover()
  await page.getByRole('menuitem', { name: 'A new board' }).waitFor()
  await page.getByRole('menuitem', { name: 'Group target e2e', exact: true }).click()
  const target = async () => (await api('/api/board')).spaces.find(s => s.name === 'Group target e2e')?.id
  assert.ok(await until(async () => {
    const t = await target()
    const cards = (await api('/api/board')).cards.filter(c => c.space === t)
    return cards.some(c => c.type === 'section' && c.title === 'Move me e2e') && cards.some(c => c.type === 'note' || c.type === 'sticky')
  }), 'the group and its note went to that board')
  await dropTestSpace('Group move e2e', [])
  await dropTestSpace('Group target e2e', [])
})

test('a tour stop on a row wider than its table shows: the ring stays inside the table, not out over the board', async () => {
  await page.evaluate(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1.5 })))
  await spaceForTest('Wide row e2e')
  const long = n => `A long value in column ${n}, wide enough to run past the edge`
  const head = Array.from({ length: 9 }, (_, i) => `Column ${i + 1}`)
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Wide row e2e', [head, head.map((_, i) => long(i + 1)), head.map((_, i) => long(i + 1))]] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const card = page.locator('.react-flow__node-table', { hasText: 'Wide row e2e' })
  await card.waitFor()
  // (the row runs past the edge: the table scrolls sideways)
  assert.ok(await card.evaluate(n => [...n.querySelectorAll('*')].some(e => e.scrollWidth > e.clientWidth + 40 && /auto|scroll/.test(getComputedStyle(e).overflowX))), 'the table scrolls sideways')
  const toured = await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: ['Wide row', [{ card: 'Wide row e2e', say: 'This whole row.', point: 'A2:I2' }]] }] })
  assert.notEqual(toured.output?.ok, false, JSON.stringify(toured.output).slice(0, 300))
  await page.locator('.tour-offer').waitFor()
  await page.keyboard.press('Enter')
  await page.locator('.tour-ring').waitFor({ timeout: 6000 })
  await page.keyboard.press('p')
  await page.waitForTimeout(1500)
  const [ring, box] = await Promise.all([page.locator('.tour-ring').boundingBox(), card.boundingBox()])
  assert.ok(ring.x >= box.x - 2 && ring.x + ring.width <= box.x + box.width + 2, `the ring is inside the table: ring ${JSON.stringify(ring)}, table ${JSON.stringify(box)}`)
  assert.ok(ring.width > 100, `and still rings the row: ${ring.width}`)
  await page.keyboard.press('Escape')
  await page.locator('.tour-panel').waitFor({ state: 'detached' })
  await dropTestSpace('Wide row e2e', [{ ref: 'Wide row', action: 'remove' }, { ref: 'Wide row e2e', action: 'remove' }])
})

test('on a narrow window a dialog opened during a tour is over the tour panel, all of it', async () => {
  await page.evaluate(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1 })))
  await spaceForTest('Narrow tour e2e')
  const act = steps => agent('act', { steps })
  assert.notEqual((await act([{ ref: 'Board', action: 'addSticky', args: ['Narrow A'] }])).output?.ok, false)
  const made = await act([{ ref: 'Board', action: 'tour', args: ['Narrow tour', [{ card: 'Narrow A', say: 'First.' }, { card: 'Narrow A', say: 'Again.' }]] }])
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await page.locator('.tour-offer').waitFor()
  const size = page.viewportSize()
  const over = {}
  try {
    for (const width of [700, 1000]) {
      await page.setViewportSize({ width, height: 700 })
      if (await page.locator('.tour-offer').count()) await page.keyboard.press('Enter')
      await page.locator('.tour-panel .tour-count').waitFor()
      for (const [name, key] of [['keys', '?'], ['palette', 'Control+k']]) {
        await page.keyboard.press(key)
        const dialog = page.getByRole('dialog').last()
        await dialog.waitFor()
        await page.waitForTimeout(500)
        // points down the dialog's right side and along its foot, where the panel would lie
        over[`${name} at ${width}`] = await dialog.evaluate(d => {
          // (what's under a modal is inert, and elementFromPoint passes inert things by though they are drawn on top:
          // made hittable for the look, then put back)
          const inert = [...document.querySelectorAll('[inert]')]
          inert.forEach(e => e.removeAttribute('inert'))
          const hit = document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '.tour-panel, .tour-panel * { pointer-events: auto !important }' }))
          const r = d.getBoundingClientRect()
          const points = [[r.right - 12, r.top + r.height / 2], [r.right - 12, r.bottom - 12], [r.left + r.width / 2, r.bottom - 12]]
          const n = points.filter(([x, y]) => !d.contains(document.elementFromPoint(x, y))).length
          hit.remove()
          inert.forEach(e => e.setAttribute('inert', ''))
          return n
        })
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
      }
    }
  } finally {
    await page.setViewportSize(size)
  }
  assert.deepEqual(Object.entries(over).filter(([, n]) => n), [], 'points of a dialog with the tour panel over them')
  await page.keyboard.press('Escape')
  await page.locator('.tour-panel').waitFor({ state: 'detached' })
  await dropTestSpace('Narrow tour e2e', [{ ref: 'Narrow tour', action: 'remove' }, { ref: 'Narrow A', action: 'remove' }])
})

test('a tour stop on a folded section opens it, and after the tour it is folded again with its cards back inside, none left loose', async () => {
  await page.evaluate(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1.5 })))
  await spaceForTest('Fold tour e2e')
  const act = steps => agent('act', { steps })
  for (const t of ['Fold A', 'Fold B', 'Fold first']) assert.notEqual((await act([{ ref: 'Board', action: 'addSticky', args: [t] }])).output?.ok, false)
  assert.equal((await act([{ ref: 'Board', action: 'addSection', args: ['Later bits', ['Fold A', 'Fold B']] }])).output.ok, true)
  assert.equal((await act([{ ref: 'Board', action: 'foldSection', args: ['Later bits'] }])).output.ok, true)
  const ids = async () => {
    const cs = (await api('/api/board')).cards
    const sec = cs.find(c => c.type === 'section' && c.title === 'Later bits')
    return { sec, held: cs.filter(c => c.inside === sec?.id).length }
  }
  assert.ok(await until(async () => { const r = await ids(); return r.sec?.folded && r.held === 2 }), 'folded, holding its two cards')
  const toured = await act([{ ref: 'Board', action: 'tour', args: ['Fold tour', [{ card: 'Fold first', say: 'First.' }, { card: 'Later bits', say: 'The folded part.' }]] }])
  assert.notEqual(toured.output?.ok, false, JSON.stringify(toured.output).slice(0, 300))
  await page.locator('.tour-offer').waitFor()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowRight')
  // at its stop the section is open, its cards showing
  assert.ok(await until(async () => (await page.locator('.react-flow__node', { hasText: 'Fold A' }).count()) === 1 && (await page.locator('.react-flow__node', { hasText: 'Fold A' }).isVisible())), 'opened for its stop')
  await page.keyboard.press('Escape')
  await page.locator('.tour-panel').waitFor({ state: 'detached' })
  assert.ok(await until(async () => { const r = await ids(); return r.sec?.folded && r.held === 2 }), 'folded again, holding the same two cards')
  assert.equal(await page.locator('.react-flow__node', { hasText: 'Fold A' }).filter({ visible: true }).count(), 0, 'none left loose on the board')
  await dropTestSpace('Fold tour e2e', [{ ref: 'Fold tour', action: 'remove' }, { ref: 'Fold first', action: 'remove' }])
})

test('a tour and drawing or Focus: Play leaves both, Draw pauses the tour and Esc leaves draw mode first, Focus ends the tour', async () => {
  await page.evaluate(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1 })))
  await spaceForTest('Tour clash e2e')
  const act = steps => agent('act', { steps })
  for (const t of ['Clash A', 'Clash B']) assert.notEqual((await act([{ ref: 'Board', action: 'addSticky', args: [t] }])).output?.ok, false)
  const made = await act([{ ref: 'Board', action: 'tour', args: ['Clash tour', [{ card: 'Clash A', say: 'First.' }, { card: 'Clash B', say: 'Second.' }]] }])
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await page.locator('.tour-offer').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.tour-panel').waitFor({ state: 'detached' })
  const b = page.locator('.react-flow__node-note', { hasText: 'Clash B' })
  const panel = page.locator('.tour-panel')
  const sheet = page.locator('.draw-sheet')
  const play = async () => {
    await page.locator('.react-flow__node-tour', { hasText: 'Clash tour' }).locator('.tour-play').dispatchEvent('click')
    await panel.locator('.tour-count').waitFor()
    await page.waitForTimeout(900)
  }
  const draw = () => page.getByRole('button', { name: /^Draw/ }).first().click()

  await page.keyboard.press('0')
  await page.waitForTimeout(700)
  // Focus on one card, then the tour: Focus ends, so the second stop has its card
  await page.locator('.react-flow__node-note', { hasText: 'Clash A' }).click({ position: { x: 14, y: 14 } })
  await page.keyboard.press('Shift+Z')
  await page.locator('.focus-bar', { hasText: 'Bring everything back' }).waitFor()
  await play()
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(() => b.isVisible()), 'Focus then tour: the second stop shows its card')

  // Draw while it plays: paused, and one Esc leaves draw mode, the tour still there
  await page.keyboard.press('p')
  await page.keyboard.press('p')
  await panel.getByRole('button', { name: 'Pause (P)' }).waitFor()
  await draw()
  await sheet.waitFor()
  assert.ok(await until(async () => (await panel.getByRole('button', { name: 'Play (P)' }).count()) === 1), 'drawing pauses the tour')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await sheet.count()) === 0), 'Esc leaves draw mode')
  assert.equal(await panel.count(), 1, 'and only that: the tour is still there')

  // Focus from a card while it plays: the tour ends
  await page.locator('.react-flow__node-note', { hasText: 'Clash B' }).click({ button: 'right', position: { x: 14, y: 14 } })
  await page.getByRole('menuitem', { name: 'Focus on this card' }).click()
  assert.ok(await until(async () => (await panel.count()) === 0), 'Focus ends the tour')
  await page.getByRole('button', { name: 'Bring everything back' }).click()
  await page.locator('.focus-bar', { hasText: 'Bring everything back' }).waitFor({ state: 'detached' })

  // draw mode on, then the tour: draw mode is left
  await draw()
  await sheet.waitFor()
  await play()
  assert.ok(await until(async () => (await sheet.count()) === 0), 'a tour leaves draw mode')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await dropTestSpace('Tour clash e2e', [{ ref: 'Clash tour', action: 'remove' }, { ref: 'Clash A', action: 'remove' }, { ref: 'Clash B', action: 'remove' }])
})

test("a card Claude adds keeps out of a folded section's ground, so opening the section covers nothing", async () => {
  await spaceForTest('Fold room e2e')
  const act = steps => agent('act', { steps })
  for (const t of ['Room A', 'Room B', 'Room C']) assert.notEqual((await act([{ ref: 'Board', action: 'addSticky', args: [t] }])).output?.ok, false)
  assert.equal((await act([{ ref: 'Board', action: 'addSection', args: ['Parked', ['Room A', 'Room B', 'Room C']] }])).output.ok, true)
  // the section in the middle of the view, then folded: the middle is where a new card would go
  await act([{ ref: 'Room B', action: 'focus' }])
  await page.keyboard.press('Escape')
  assert.equal((await act([{ ref: 'Board', action: 'foldSection', args: ['Parked'] }])).output.ok, true)
  const sec = async () => (await api('/api/board')).cards.find(c => c.type === 'section' && c.title === 'Parked')
  assert.ok(await until(async () => (await sec())?.folded), 'folded')
  assert.notEqual((await act([{ ref: 'Board', action: 'addSticky', args: ['Newcomer'] }])).output?.ok, false)
  await page.waitForTimeout(900)
  const cards = (await api('/api/board')).cards
  const s = cards.find(c => c.type === 'section' && c.title === 'Parked')
  const id = await page.locator('.react-flow__node', { hasText: 'Newcomer' }).first().getAttribute('data-id')
  const n = cards.find(c => c.id === id)
  assert.ok(n, 'the new card is saved')
  const overlaps = n.x < s.x + s.w && s.x < n.x + n.w && n.y < s.y + s.h && s.y < n.y + n.h
  assert.ok(!overlaps, `outside the folded section's open ground (card ${JSON.stringify([n.x, n.y, n.w, n.h])}, section ${JSON.stringify([s.x, s.y, s.w, s.h])})`)
  await dropTestSpace('Fold room e2e', [{ ref: 'Board', action: 'foldSection', args: ['Parked', false] }])
})

test('opening an empty folded section keeps it: Claude takes off only a section its own change emptied', async () => {
  await spaceForTest('Empty fold e2e')
  const act = steps => agent('act', { steps })
  assert.notEqual((await act([{ ref: 'Board', action: 'addSticky', args: ['Lone folded card'] }])).output?.ok, false)
  const grouped = await act([{ ref: 'Board', action: 'addSection', args: ['Kept group', ['Lone folded card']] }])
  assert.equal(grouped.output?.ok, true, JSON.stringify(grouped).slice(0, 400))
  const sec = async () => (await api('/api/board')).cards.find(c => c.type === 'section' && c.title === 'Kept group')
  // folded with nothing held (as a tour used to leave one): its card let go by hand, the section still folded
  let s0
  assert.ok(await until(async () => !!(s0 = await sec())), 'the section is saved')
  await rewriteBoard(b => ({ ...b, cards: b.cards.map(c => (c.id === s0.id ? { ...c, folded: true, h: 360 } : c.type === 'note' && c.space === s0.space ? { ...c, x: c.x + 2000 } : c)) }))
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
  assert.ok(await until(async () => (await sec())?.folded), 'folded, empty')
  const opened = await act([{ ref: 'Board', action: 'foldSection', args: ['Kept group', false] }])
  assert.equal(opened.output.ok, true)
  assert.ok(!JSON.stringify(opened.output).includes('taken off'), JSON.stringify(opened.output).slice(0, 300))
  await page.waitForTimeout(500)
  assert.ok(await sec(), 'the opened group is still on the board')
  await dropTestSpace('Empty fold e2e', [{ ref: 'Lone folded card', action: 'remove' }])
})

test("highlights: a risk lights up in its own colour and is named Heads-up; more can be added to those there; a tour stop on a highlighted note offers Walk through its highlights, and comes back after", async () => {
  await page.evaluate(() => localStorage.setItem('cockpit.tour.voice', JSON.stringify({ on: false, rate: 1.5 })))
  await spaceForTest('Highlights e2e')
  const act = steps => agent('act', { steps })
  assert.notEqual((await act([{ ref: 'Board', action: 'addSticky', args: ['Supply terms\n\nPay within thirty days of the invoice. Late payment costs five percent a month. Either side can end it with notice.'] }])).output?.ok, false)
  const marked = await act([{ ref: 'Supply terms', action: 'markText', args: [[{ text: 'Pay within thirty days of the invoice.', note: 'When the money is due.' }, { text: 'Late payment costs five percent a month.', note: 'This adds up fast.', kind: 'risk' }]] }])
  assert.notEqual(marked.output?.ok, false, JSON.stringify(marked.output).slice(0, 300))
  // two colours: the key point and the risk
  const sizes = () => page.evaluate(() => ({ mark: CSS.highlights.get('cockpit-mark')?.size ?? 0, risk: CSS.highlights.get('cockpit-mark-risk')?.size ?? 0 }))
  assert.ok(await until(async () => { const s = await sizes(); return s.mark >= 1 && s.risk >= 1 }), JSON.stringify(await sizes()))
  // a tour with a stop on it (not a walk stop): the panel offers its highlights
  const toured = await act([{ ref: 'Board', action: 'tour', args: ['Terms tour', [{ card: 'Supply terms', say: 'These are the terms.' }]] }])
  assert.notEqual(toured.output?.ok, false, JSON.stringify(toured.output).slice(0, 300))
  await page.locator('.tour-offer').waitFor()
  await page.keyboard.press('Enter')
  const offer = page.getByRole('button', { name: /Walk through its 2 highlights/ })
  await offer.waitFor()
  // W is the white screen here too, as in PowerPoint (it was on this button as well, and never reached it); T walks through
  await page.keyboard.press('w')
  assert.ok(await until(async () => (await page.locator('.tour-blank.is-white').count()) === 1), 'W: white')
  await page.keyboard.press('w')
  assert.ok(await until(async () => (await page.locator('.tour-blank').count()) === 0), 'back')
  assert.match(await offer.innerText(), /T$/, 'the button names its key')
  await page.keyboard.press('t')
  const guide = page.getByRole('group', { name: 'Walk-through' })
  await guide.waitFor()
  assert.match(await guide.innerText(), /When the money is due/)
  await page.keyboard.press('ArrowRight')
  assert.ok(await until(async () => /Heads-up/.test(await guide.innerText()) && /adds up fast/.test(await guide.innerText())), 'the second is named Heads-up')
  // ended: the tour is back at its stop
  await page.keyboard.press('Escape')
  await guide.waitFor({ state: 'detached' })
  assert.ok(await until(async () => (await page.locator('.tour-panel').count()) === 1 && (await page.locator('.tour-panel').isVisible())), 'the tour is back')
  await page.keyboard.press('Escape')
  await page.locator('.tour-panel').waitFor({ state: 'detached' })
  // one more added: the two there stay (18 Dec: a new markText wiped his seven)
  const added = await act([{ ref: 'Supply terms', action: 'markText', args: [[{ text: 'Either side can end it with notice.', note: 'How it ends.' }], false, true] }])
  assert.notEqual(added.output?.ok, false, JSON.stringify(added.output).slice(0, 300))
  assert.match(JSON.stringify(added.output), /3 in all/, JSON.stringify(added.output).slice(0, 300))
  assert.ok(await until(async () => { const s = await sizes(); return s.mark >= 2 && s.risk >= 1 }), `all lit: ${JSON.stringify(await sizes())}`)
  await featureShot('highlights-added')
  await dropTestSpace('Highlights e2e', [{ ref: 'Terms tour', action: 'remove' }, { ref: 'Supply terms', action: 'remove' }])
})

test('saving a link for later: the Later card is not put on the board; Saved to Later has Show, which brings it', async () => {
  await spaceForTest('Later save e2e')
  // (the board is saved a moment after it shows)
  let sp
  assert.ok(await until(async () => !!(sp = (await api('/api/board')).spaces.find(s => s.name === 'Later save e2e')?.id)), 'the board is saved')
  const laterHere = async () => (await api('/api/board')).cards.some(c => c.type === 'later' && c.space === sp)
  assert.equal(await laterHere(), false, 'no Later card on this board')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('https://example.com/later-save-e2e')
  await page.getByRole('option', { name: /Save for later/ }).click()
  const toast = page.getByRole('status').filter({ hasText: 'Saved to Later' }).first()
  await toast.waitFor()
  assert.ok(await until(async () => (await api('/api/shown')).some(e => /later-save-e2e$/.test(e.url || '') && e.later === 'todo')), 'saved')
  await page.waitForTimeout(400)
  assert.equal(await laterHere(), false, 'the save left the board as it was')
  assert.equal(await page.locator('.react-flow__node-later').count(), 0, 'no Later card came up')
  await toast.getByRole('button', { name: 'Show' }).click()
  await page.locator('.react-flow__node-later').waitFor()
  assert.ok(await until(laterHere), 'Show brought the Later card to this board')
  // back where the other tests keep it (Main), then this board goes
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await page.getByRole('button', { name: /^Later/ }).first().click()
  assert.ok(await until(async () => (await api('/api/board')).cards.some(c => c.type === 'later' && (!c.space || c.space === 'main'))), 'the Later card is back on Main')
  await dropTestSpace('Later save e2e', [])
})

test('a table cell with more words than it shows: a sideways scroll over it moves its words, not the board', async () => {
  await spaceForTest('Long cell e2e')
  const words = 'The quarterly review of every supplier contract, with the notes from legal and the renewal dates for each one, end'
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Long cell e2e', [['What', 'Who'], [words, 'Ama']]] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const cell = page.locator('[aria-label="What, row 1"]')
  await cell.waitFor()
  assert.ok(await cell.evaluate(el => el.scrollWidth > el.clientWidth + 20), 'more words than it shows')
  const b = await cell.boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  const vpBefore = await page.evaluate(() => document.querySelector('.react-flow__viewport')?.style.transform)
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(60, 0)
    await page.waitForTimeout(60)
  }
  assert.ok(await until(async () => (await cell.evaluate(el => el.scrollLeft)) > 40, 3000), `its words moved: ${await cell.evaluate(el => el.scrollLeft)}`)
  assert.equal(await page.evaluate(() => document.querySelector('.react-flow__viewport')?.style.transform), vpBefore, 'the board stayed')
  await dropTestSpace('Long cell e2e', [])
})

test("a caption: Claude writes what a card is on it, its first line on a tab and the rest a click away; pinned it stays open; the user's own waits for Allow before Claude rewrites it", async () => {
  await spaceForTest('Captions e2e')
  await page.waitForTimeout(400)
  const made = await agent('act', { steps: [
    { ref: 'Board', action: 'addTable', args: ['Caption budget', [['Item', 'Planned'], ['Rent', '1200'], ['Training', '400']]] },
    { ref: 'Board', action: 'addSticky', args: ['Caption note\n- a line'] },
  ] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  // (by name: on a board as full as this file leaves it, the snapshot's list stops before the newest cards)
  const card = async title => [(await agent('query', { text: title })).output].flat(2).find(c => c?.label === title)
  assert.ok(await until(async () => !!(await card('Caption note')) && !!(await card('Caption budget')), 15000), `both found: ${JSON.stringify((await agent('query', { text: 'Caption' })).output).slice(0, 600)}`)
  assert.equal((await card('Caption note')).actions.includes('setCaption'), false, 'a sticky note is a note itself: no caption')
  assert.ok((await card('Caption budget')).actions.includes('setCaption'))

  const words = '**Planned spend for Q3**\nFrom the finance export of 2 July.\n- Training is new this quarter.'
  const set = await agent('act', { steps: [{ ref: 'Caption budget', action: 'setCaption', args: [words] }, { ref: 'Caption budget', action: 'read' }] })
  assert.equal(set.output?.ok, true, JSON.stringify(set.output).slice(0, 300))
  assert.match(set.output.steps[0].result, /"Planned spend for Q3" shows on a tab above it/)
  assert.equal(set.output.steps[1].result.caption, words, 'read() gives all of it')
  assert.equal((await card('Caption budget')).value.caption, 'Planned spend for Q3', 'its value: the first line')
  assert.equal((await card('Caption budget')).value.captionBy, 'Claude')
  const tab = page.locator('.caption-tab').filter({ hasText: 'Planned spend for Q3' })
  const panel = page.locator('.caption-panel')
  assert.ok(await until(async () => (await tab.count()) === 1), 'the first line on a tab, without its marks')
  assert.equal(await tab.innerText(), 'Planned spend for Q3')

  // a click opens all of it; a click elsewhere folds it back
  await tab.click()
  assert.ok(await until(async () => (await panel.count()) === 1), 'open')
  assert.match(await panel.innerText(), /finance export of 2 July[\s\S]*Training is new this quarter/)
  await page.mouse.click(EMPTY.x, EMPTY.y)
  assert.ok(await until(async () => (await panel.count()) === 0 && (await tab.count()) === 1), 'folded back to its tab')

  // pinned, it stays open through a click elsewhere; its contents hidden (sharing the screen), it goes too
  await agent('act', { steps: [{ ref: 'Caption budget', action: 'setCaption', args: [words, true] }] })
  assert.ok(await until(async () => (await panel.count()) === 1), 'pinned: open')
  await page.mouse.click(EMPTY.x, EMPTY.y)
  await page.waitForTimeout(300)
  assert.equal(await panel.count(), 1, 'still open')
  assert.equal((await card('Caption budget')).value.captionPinned, true)
  await agent('act', { steps: [{ ref: 'Caption budget', action: 'hideContents' }] })
  assert.ok(await until(async () => (await panel.count()) === 0 && (await tab.count()) === 0), 'hidden with the contents')
  await agent('act', { steps: [{ ref: 'Caption budget', action: 'showContents' }] })
  assert.ok(await until(async () => (await panel.count()) === 1), 'back')
  await panel.getByRole('button', { name: 'Unpin: open it with a click' }).click()
  await page.mouse.click(EMPTY.x, EMPTY.y)
  assert.ok(await until(async () => (await panel.count()) === 0 && (await tab.count()) === 1), 'unpinned: a tab again')

  // the user rewrites it from the card's menu: the cursor in the box, and the caption is theirs now
  const node = page.locator('.react-flow__node').filter({ has: tab })
  await node.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'More', exact: true }).hover()
  await page.getByRole('menuitem', { name: 'Edit caption' }).click()
  const box = page.locator('.caption-input')
  await box.waitFor()
  assert.ok(await until(async () => await box.evaluate(el => document.activeElement === el)), 'the cursor in the box, not on the menu button')
  await page.waitForTimeout(400)
  assert.ok(await box.evaluate(el => document.activeElement === el), 'and it stays there once the menu has gone')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Rent is fixed until June\nThe rest moves.')
  await panel.getByRole('button', { name: 'Done' }).click()
  assert.ok(await until(async () => (await card('Caption budget')).value.caption === 'Rent is fixed until June'))
  assert.equal((await card('Caption budget')).value.captionBy, undefined, "the user's own now")
  const saved = async () => (await api('/api/board')).cards.find(c => c.caption?.text?.startsWith('Rent is fixed'))
  assert.ok(await until(async () => !!(await saved())), 'saved with the board')
  assert.equal((await saved()).caption.text, 'Rent is fixed until June\nThe rest moves.')

  // Claude rewriting the user's caption waits for their Allow
  const rewrite = agent('act', { steps: [{ ref: 'Caption budget', action: 'setCaption', args: ['Claude was here'] }] })
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  assert.ok(await until(async () => (await allow.count()) > 0), 'the Allow toast')
  assert.match(await page.locator('body').innerText(), /Claude wants to rewrite your caption on "Caption budget"/)
  await allow.click()
  assert.equal((await rewrite).output.ok, true)
  assert.equal((await card('Caption budget')).value.caption, 'Claude was here')
  // and taking its own off asks nobody
  const off = await agent('act', { steps: [{ ref: 'Caption budget', action: 'setCaption', args: [''] }] })
  assert.match(String(off.output?.steps?.[0]?.result), /Took the caption off/)
  assert.ok(await until(async () => (await tab.count()) === 0 && (await page.locator('.caption-tab').count()) === 0), 'gone')
  assert.equal((await card('Caption budget')).value.caption, undefined)
  await dropTestSpace('Captions e2e', [{ ref: 'Caption budget', action: 'remove' }, { ref: 'Caption note', action: 'remove' }])
})

test("a pinned caption takes room: Claude's overlap check counts it, placing a card beside it and tidying clear it, and its section holds it", async () => {
  await spaceForTest('Caption room e2e')
  await agent('act', { steps: [
    { ref: 'Board', action: 'addTable', args: ['Room top', [['Item', 'Cost'], ['Rent', '1200']]] },
    { ref: 'Board', action: 'addTable', args: ['Room low', [['Item', 'Cost'], ['Bus', '50']]] },
    { ref: 'Room low', action: 'placeNextTo', args: ['Room top', 'below'] },
  ] })
  const board = async () => (await agent('snapshot')).output.find(c => c.label === 'Board').value
  assert.ok(await until(async () => (await board()).overlapping === undefined, 15000), 'apart, before the caption')
  // pinned on the lower card, it would lie over the one above (the caption counts as part of its card): the card moves
  // clear, caption and all, and Claude is told (13 Dec: captions pinned on tables covered the diagram above them)
  const pinned = await agent('act', { steps: [{ ref: 'Room low', action: 'setCaption', args: ['**Monthly extras**\nFrom the March bank export.\n- Bus is a monthly pass.\n- More lines to make it tall.', true] }] })
  assert.match(JSON.stringify(pinned.output), /moves clear/, JSON.stringify(pinned.output).slice(0, 400))
  assert.equal(pinned.output?.layout, undefined, `nothing left on anything when the step ends: ${JSON.stringify(pinned.output?.layout)}`)
  assert.ok(await until(async () => (await board()).overlapping === undefined), 'clear of the card above')
  // placed below again, it stays clear of the card above, caption and all
  await agent('act', { steps: [{ ref: 'Room low', action: 'placeNextTo', args: ['Room top', 'below'] }] })
  assert.ok(await until(async () => (await board()).overlapping === undefined), 'placed clear')
  const gap = await page.evaluate(() => {
    const top = [...document.querySelectorAll('.react-flow__node')].find(n => n.textContent.includes('Room top')).getBoundingClientRect()
    const cap = [...document.querySelectorAll('.react-flow__node')].find(n => n.textContent.includes('Room low')).querySelector('.caption-panel').getBoundingClientRect()
    return cap.top - top.bottom
  })
  assert.ok(gap > 0, `the caption sits below the card above (gap ${gap})`)
  // in a section, tidied: inside it, nothing on anything
  await agent('act', { steps: [{ ref: 'Board', action: 'addSection', args: ['Room group', ['Room top', 'Room low']] }, { ref: 'Board', action: 'tidy', args: ['Room group'] }] })
  let after = {}
  assert.ok(await until(async () => {
    after = await board()
    return after.overlapping === undefined && after.stickingOut === undefined
  }, 15000), `the section holds the caption, nothing on anything: ${JSON.stringify(after)}`)
  const inside = await page.evaluate(() => {
    const sec = [...document.querySelectorAll('.react-flow__node')].find(n => n.textContent.startsWith('Room group')).getBoundingClientRect()
    const cap = [...document.querySelectorAll('.react-flow__node')].find(n => n.textContent.includes('Room low')).querySelector('.caption-panel').getBoundingClientRect()
    return cap.top >= sec.top && cap.left >= sec.left
  })
  assert.ok(inside, 'the caption is inside the section')
  await dropTestSpace('Caption room e2e', [{ ref: 'Board', action: 'removeSection', args: ['Room group', true] }])
})

/** Cards' boxes in board units (the board's pan and zoom taken out), each found by words in it. */
const flowBoxes = (labels, selector = '.react-flow__node') =>
  page.evaluate(
    ([labels, selector]) => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(document.querySelector('.react-flow__viewport')?.style.transform || '')
      const [tx, ty, z] = m ? [+m[1], +m[2], +m[3]] : [0, 0, 1]
      const pane = document.querySelector('.react-flow').getBoundingClientRect()
      const out = {}
      for (const l of labels) {
        // (by its first words; a sticky note's are after its own buttons' labels)
        const all = [...document.querySelectorAll(selector)]
        const el = all.find(n => n.textContent.trim().startsWith(l)) ?? all.find(n => n.textContent.includes(l))
        if (!el) continue
        const r = el.getBoundingClientRect()
        out[l] = { x: (r.left - pane.left - tx) / z, y: (r.top - pane.top - ty) / z, w: r.width / z, h: r.height / z }
      }
      return out
    },
    [labels, selector],
  )

test('a section made round cards: a diagram goes in whole, as drawn; a card it comes over stays out; the next step goes round it', async () => {
  await spaceForTest('Section pieces e2e')
  const board = async () => (await agent('snapshot')).output.find(c => c.label === 'Board').value
  // a column of four, made one by one, and a card right beside its top one: where a second column of them would go
  const step = async steps => {
    const r = await agent('act', { steps })
    assert.notEqual(r.output?.ok, false, JSON.stringify(r.output).slice(0, 300))
  }
  await step([{ ref: 'Board', action: 'addSticky', args: ['Col 1 e2e'] }])
  for (const [n, above] of [['Col 2 e2e', 'Col 1 e2e'], ['Col 3 e2e', 'Col 2 e2e'], ['Col 4 e2e', 'Col 3 e2e']]) await step([{ ref: 'Board', action: 'addSticky', args: [n] }, { ref: n, action: 'placeNextTo', args: [above, 'below'] }])
  await step([{ ref: 'Board', action: 'addSticky', args: ['Beside e2e'] }, { ref: 'Beside e2e', action: 'placeNextTo', args: ['Col 1 e2e', 'right'] }])
  await page.waitForTimeout(400)
  const column = await flowBoxes(['Col 1 e2e', 'Col 2 e2e', 'Col 3 e2e', 'Col 4 e2e', 'Beside e2e'])
  assert.ok(['Col 2 e2e', 'Col 3 e2e', 'Col 4 e2e'].every(l => Math.abs(column[l].x - column['Col 1 e2e'].x) < 3), `a column: ${JSON.stringify(column)}`)
  assert.ok(Math.abs(column['Beside e2e'].y - column['Col 1 e2e'].y) < 3, `the card beside the top one: ${JSON.stringify(column)}`)
  // a diagram, drawn in open ground
  const drawn = await agent('act', { steps: [{ ref: 'Board', action: 'drawLayout', args: [JSON.stringify({ kind: 'flow', title: 'Pipeline e2e', steps: ['Ingest e2e', 'Clean e2e', 'Store e2e'] })] }] })
  assert.equal(drawn.output?.ok, true, JSON.stringify(drawn.output).slice(0, 300))
  const blocks = ['Pipeline e2e', 'Ingest e2e', 'Clean e2e', 'Store e2e']
  assert.ok(await until(async () => Object.keys(await flowBoxes(blocks)).length === 4), 'the diagram is drawn')
  // each block's place beside the first step: what "as drawn" means
  const shape = async () => {
    const b = await flowBoxes(blocks)
    return blocks.map(l => [b[l].x - b['Ingest e2e'].x, b[l].y - b['Ingest e2e'].y])
  }
  const drawnAs = await shape()
  const besideAt = (await flowBoxes(['Beside e2e']))['Beside e2e']
  // two sections in one act: the diagram named by its title alone, then the column
  const grouped = await agent('act', { steps: [
    { ref: 'Board', action: 'addSection', args: ['Pipeline group e2e', ['Pipeline e2e']] },
    { ref: 'Board', action: 'addSection', args: ['Column e2e', ['Col 1 e2e', 'Col 2 e2e', 'Col 3 e2e', 'Col 4 e2e']] },
  ] })
  assert.notEqual(grouped.output?.ok, false, JSON.stringify(grouped.output).slice(0, 300))
  let after = {}
  assert.ok(await until(async () => {
    after = await board()
    return after.overlapping === undefined && after.stickingOut === undefined
  }, 15000), `nothing on anything: ${JSON.stringify({ overlapping: after.overlapping, stickingOut: after.stickingOut })}`)
  const now = await shape()
  assert.ok(now.every(([x, y], i) => Math.abs(x - drawnAs[i][0]) < 3 && Math.abs(y - drawnAs[i][1]) < 3), `the diagram as drawn: ${JSON.stringify(drawnAs)} then ${JSON.stringify(now)}`)
  const cards = await flowBoxes([...blocks, 'Beside e2e'])
  const secs = await flowBoxes(['Pipeline group e2e', 'Column e2e'], '.react-flow__node-section')
  const inBox = (b, s) => b.x + b.w / 2 > s.x && b.x + b.w / 2 < s.x + s.w && b.y + b.h / 2 > s.y && b.y + b.h / 2 < s.y + s.h
  for (const l of blocks) assert.ok(inBox(cards[l], secs['Pipeline group e2e']), `${l} is in its section`)
  assert.ok(!inBox(cards['Beside e2e'], secs['Column e2e']), 'the card beside the column is not taken into its section')
  assert.ok(Math.abs(cards['Beside e2e'].x - besideAt.x) < 3 && Math.abs(cards['Beside e2e'].y - besideAt.y) < 3, `and stays where it was: ${JSON.stringify(besideAt)} then ${JSON.stringify(cards['Beside e2e'])}`)
  await dropTestSpace('Section pieces e2e', [])
})

test("what a chat shows comes with what its card can do: Claude marks a document, and fills a page, it has just shown", async () => {
  // (a chat's show saves the entry and the board is told to bring it on: the card came before the board's list had the
  // entry, so it never took markText, nor a page's fill, until the window was reloaded: 13 Dec)
  await spaceForTest('Shown e2e')
  const doc = path.join(T, 'Shown plan.md')
  fs.writeFileSync(doc, '# Shown plan\n\nShip the beta on Friday.\n\nThen ask ten people what they think of it.\n')
  const html = path.join(T, 'Shown form.html')
  fs.writeFileSync(html, '<!doctype html><html><head><title>Shown form</title></head><body><h1>Shown form</h1><label>Name <input id="name"></label></body></html>')
  // as the show tool does it, from another program: saved, then announced to the window
  const inbox = path.join(data, 'inbox')
  fs.mkdirSync(inbox, { recursive: true })
  fs.writeFileSync(path.join(inbox, 'shown-doc.json'), JSON.stringify({ path: doc, from: 'Claude · e2e' }))
  fs.writeFileSync(path.join(inbox, 'shown-page.json'), JSON.stringify({ path: html, from: 'Claude · e2e' }))
  const card = async title => [(await agent('query', { text: title })).output].flat(2).find(c => c?.component === 'card' && String(c?.label || '').startsWith(title))
  assert.ok(await until(async () => !!(await card('Shown plan')) && !!(await card('Shown form')), 15000), `both on the board: ${JSON.stringify((await agent('query', { text: 'Shown' })).output).slice(0, 600)}`)
  // at once, with no reload: the document takes marks, the page has its boxes filled
  const docCard = await card('Shown plan')
  assert.ok(docCard.actions.includes('markText'), `the document's card can be marked: ${docCard.actions}`)
  const pageCard = await card('Shown form')
  assert.ok(pageCard.actions.includes('fill') && pageCard.actions.includes('setText'), `the page's card can be filled: ${pageCard.actions}`)
  const marked = await agent('act', { steps: [{ ref: docCard.label, action: 'markText', args: [[{ text: 'Ship the beta on Friday.', note: 'The date' }]] }] })
  assert.notEqual(marked.output?.ok, false, JSON.stringify(marked.output).slice(0, 400))
  await dropTestSpace('Shown e2e', [])
})

test('states give way: a CSV row takes a mark; a question closes an open comment thread; a diagram tucks as one group and comes back whole', async () => {
  await spaceForTest('States e2e')
  const csv = path.join(T, 'states.csv')
  fs.writeFileSync(csv, 'order_id,customer,quantity\n1001,Ama,2\n1006,,abc\n')
  const shown = await agent('act', { steps: [{ ref: 'Board', action: 'show', args: [csv] }] })
  assert.notEqual(shown.output?.ok, false, JSON.stringify(shown).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'states' }).first()
  await card.waitFor()
  assert.ok(await until(async () => (await card.innerText()).includes('1006')), 'the rows show')
  // a row of a CSV is marked as its line reads (commas and all)
  const marked = await agent('act', { steps: [{ ref: 'states.csv', action: 'markText', args: [[{ text: '1006,,abc', note: 'No customer, and abc is not a number' }]] }] })
  assert.notEqual(marked.output?.ok, false, JSON.stringify(marked.output).slice(0, 300))
  assert.ok(await until(async () => /1 marked/.test(await card.innerText())), 'the row is marked')

  // a comment thread open, then Claude asks: the thread closes and the question comes out
  await clearSelection()
  await card.hover()
  await card.locator('.comment-bubble').click()
  const box = page.getByRole('textbox', { name: 'New comment' })
  await box.waitFor()
  await agent('act', { steps: [{ ref: 'Questions list', action: 'ask', args: ['Drop the bad row?', 'Yes', 'states.csv'] }] })
  const panel = page.locator('.qpanel', { hasText: 'Drop the bad row?' })
  await panel.waitFor()
  assert.ok(await until(async () => (await box.count()) === 0), 'the comment thread gave way to the question')
  await page.keyboard.press('Escape')

  // a diagram tucked by one of its pieces goes as one group, one tab, and comes back whole
  const drawn = await agent('act', { steps: [{ ref: 'Board', action: 'drawLayout', args: [JSON.stringify({ kind: 'flow', steps: ['Extract e2e', 'Transform e2e', 'Load e2e'] })] }] })
  assert.equal(drawn.output?.ok, true, JSON.stringify(drawn.output).slice(0, 300))
  const piece = name => page.locator('.react-flow__node-shape', { hasText: name })
  await piece('Load e2e').waitFor()
  const tabsBefore = await page.locator('.tuck-tab').count()
  await agent('act', { steps: [{ ref: 'Transform e2e', action: 'tuck' }] })
  assert.ok(await until(async () => (await piece('Extract e2e').count()) + (await piece('Load e2e').count()) === 0), 'all its pieces went')
  assert.equal(await page.locator('.tuck-tab').count(), tabsBefore + 1, 'one tab for the whole diagram')
  await page.locator('.tuck-tab').last().click()
  assert.ok(await until(async () => (await piece('Extract e2e').count()) === 1 && (await piece('Transform e2e').count()) === 1 && (await piece('Load e2e').count()) === 1), 'back whole')
  await dropTestSpace('States e2e', [])
})

test('your own tour: Make a tour of the selected cards (a diagram is one stop), words or none, kept as made, shown with Next only', async () => {
  await spaceForTest('Own tour e2e')
  const made = await agent('act', { steps: [
    { ref: 'Board', action: 'addSticky', args: ['Why we are here\n- the plan'] },
    { ref: 'Board', action: 'drawLayout', args: [JSON.stringify({ kind: 'flow', steps: ['Ask e2e', 'Build e2e', 'Ship e2e'] })] },
  ] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await page.locator('.react-flow__node-shape', { hasText: 'Ship e2e' }).waitFor()
  await note('Why we are here').waitFor()
  await clearSelection()
  // Ctrl+A picks every card on the board (not the page's words); the bar's Tour makes the tour of them
  await page.keyboard.press('Control+a')
  assert.equal(await page.evaluate(() => getSelection()?.toString() ?? ''), '', 'no words of the page selected')
  await page.getByRole('button', { name: 'Tour', exact: true }).click()
  const card = page.locator('.react-flow__node-tour', { hasText: 'My tour' })
  await card.locator('.tour-edit').waitFor()
  const heads = await card.locator('.tour-edit-head').allInnerTexts()
  assert.equal(heads.length, 2, `the sticky, and the diagram as one stop: ${heads.join(' / ')}`)
  assert.ok(heads.some(h => h.includes('Why we are here')), `a note's stop is named by its first line: ${heads.join(' / ')}`)
  // words for one stop, none for the other; Done keeps them
  await card.locator('.tour-edit-say').nth(1).fill('Then we ship it.')
  await card.getByRole('button', { name: 'Done' }).click()
  assert.ok(await until(async () => {
    const t = (await api('/api/board')).cards.find(c => c.type === 'tour' && c.title === 'My tour')
    return t?.tour?.by === 'you' && t.tour.stops.length === 2 && t.tour.stops[0].say === '' && t.tour.stops[1].say === 'Then we ship it.'
  }), 'kept as made, the stop with no words too')
  // presented: no play button, no timer; it waits for Next
  await card.getByRole('button', { name: /Present/ }).first().click()
  const panel = page.locator('.tour-panel')
  await panel.waitFor()
  assert.match(await panel.innerText(), /Your tour/)
  const fullCheck = async n => {
    // the dock stays while touring (quiet till pointed at), and a stop's note opens full screen (F or the button), the
    // tour waiting aside; Esc closes it and the tour is back at the same stop
    const dock = page.locator('nav.dock')
    assert.ok(await dock.isVisible(), 'the dock is there')
    assert.notEqual(await dock.evaluate(el => getComputedStyle(el).pointerEvents), 'none', 'and can be used')
    await panel.getByRole('button', { name: /Open full screen/ }).waitFor()
    await page.keyboard.press('f')
    await page.locator('.reader').waitFor()
    assert.ok(await until(async () => (await page.locator('.tour-panel.is-aside').count()) === 1), 'the tour steps aside')
    await page.keyboard.press('Escape')
    await page.locator('.reader').waitFor({ state: 'detached' })
    assert.ok(await until(async () => (await page.locator('.tour-panel:not(.is-aside)').count()) === 1), 'the tour is back')
    assert.match(await panel.locator('.tour-count').innerText(), new RegExp(`${n} of 2`), 'at the same stop')
    await panel.getByRole('button', { name: /Open full screen/ }).click()
    await page.locator('.reader').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.reader').waitFor({ state: 'detached' })
    assert.match(await panel.locator('.tour-count').innerText(), new RegExp(`${n} of 2`), 'the button does the same')
  }
  // (the sticky's stop: the one a note opens full screen from)
  const noteStop = heads.findIndex(h => h.includes('Why we are here')) + 1
  assert.ok(noteStop === 1 || noteStop === 2)
  if (noteStop === 1) await fullCheck(1)
  assert.equal(await panel.getByRole('button', { name: /^(Play|Pause)/ }).count(), 0, 'nothing to play: it goes on with Next')
  await page.waitForTimeout(3500)
  assert.match(await panel.locator('.tour-count').innerText(), /1 of 2/, 'still on the first stop')
  await page.keyboard.press('Space')
  assert.ok(await until(async () => /2 of 2/.test(await panel.locator('.tour-count').innerText())), 'Space goes on')
  if (noteStop === 2) await fullCheck(2)
  // ? in a tour: the shortcuts open on Tours; Esc closes them, the tour stays
  await page.keyboard.press('?')
  const keysList = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await keysList.waitFor()
  assert.equal(await keysList.getByRole('tab', { name: 'Tours' }).getAttribute('aria-selected'), 'true', 'opens on Tours')
  await page.keyboard.press('Escape')
  await keysList.waitFor({ state: 'hidden' })
  assert.ok(await panel.isVisible(), 'the tour is still on')
  assert.match(await panel.locator('.tour-say').innerText(), /Then we ship it\./)
  // the presenter's keys: H hides the words and shows them again, L is the laser dot, D the pen; Esc ends all three
  await page.keyboard.press('h')
  assert.ok(await until(async () => !(await panel.isVisible())), 'H hides the words')
  await page.keyboard.press('h')
  assert.ok(await until(async () => await panel.isVisible()), 'H shows them again')
  await page.keyboard.press('l')
  await page.locator('.present-laser-dot').waitFor({ state: 'attached' })
  await page.keyboard.press('d')
  await page.locator('.present-pen').waitFor({ state: 'attached' })
  // and as buttons on the panel, on every tour: they show what's on and turn it off
  const laserBtn = panel.getByRole('button', { name: /^Laser pointer/ })
  const penBtn = panel.getByRole('button', { name: /^Pen/ })
  assert.equal(await laserBtn.getAttribute('aria-pressed'), 'true')
  assert.equal(await penBtn.getAttribute('aria-pressed'), 'true')
  await penBtn.click()
  await page.locator('.present-pen').waitFor({ state: 'detached' })
  await laserBtn.click()
  await page.locator('.present-laser-dot').waitFor({ state: 'detached' })
  await laserBtn.click()
  await page.locator('.present-laser-dot').waitFor({ state: 'attached' })
  await page.keyboard.press('d')
  await page.locator('.present-pen').waitFor({ state: 'attached' })
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.present-laser-dot, .present-pen').count(), 0, 'leaving the tour turns the laser and the pen off')
  await dropTestSpace('Own tour e2e', [])
})

test('Recently removed: a group taken off comes back whole from Ctrl+K after a reload, where it was, its arrow too; Claude brings one back by name; a group put away says where you left off', async () => {
  await spaceForTest('Removed e2e')
  const made = await agent('act', {
    steps: [
      { ref: 'Board', action: 'addSticky', args: ['Pack list\n\nsocks, charger'] },
      { ref: 'Board', action: 'addSticky', args: ['Tickets\n\ntrain at 9'] },
      { ref: 'Board', action: 'addSection', args: ['Trip kit', ['Pack list', 'Tickets']] },
      { ref: 'Pack list', action: 'connectTo', args: ['Tickets'] },
    ],
  })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 400))
  const cardsNow = async () => (await api('/api/board')).cards
  const kit = async () => (await cardsNow()).find(c => c.type === 'section' && c.title === 'Trip kit')
  assert.ok(await until(kit), 'the group is there')
  await note('Tickets').waitFor()
  const ids = async () => {
    const s = await kit()
    if (!s) return []
    const inIt = (await cardsNow()).filter(c => c.space === s.space && c.type === 'note' && c.x + c.w / 2 > s.x && c.x + c.w / 2 < s.x + s.w && c.y + c.h / 2 > s.y && c.y + c.h / 2 < s.y + s.h)
    return [s, ...inIt]
  }
  assert.ok(await until(async () => (await ids()).length === 3), 'both notes in the group')

  // put away and back: where you left off, the card last worked on one click away
  await note('Tickets').click({ position: { x: 60, y: 12 } })
  await agent('act', { steps: [{ ref: 'Board', action: 'tuckSection', args: ['Trip kit'] }] })
  assert.ok(await until(async () => (await kit()).tucked), 'tucked away')
  assert.ok(await until(async () => (await kit()).left?.card), 'it keeps which card was last worked on')
  await page.locator('.tuck-tab', { hasText: 'Trip kit' }).click()
  const said = page.getByText(/Back as you left it .*You were last on "Tickets"/)
  assert.ok(await until(async () => (await said.count()) > 0), `says where you left off: ${await page.locator('.toast').innerText()}`)
  assert.ok(await until(async () => !(await kit()).tucked && !(await kit()).left), 'back, and the left-off mark goes')

  const before = Object.fromEntries((await ids()).map(c => [c.id, { x: c.x, y: c.y }]))
  // taken off with what is in it (Claude, with the Allow)
  const off = agent('act', { steps: [{ ref: 'Board', action: 'removeSection', args: ['Trip kit', true] }] })
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  await Promise.race([off, allow.first().waitFor({ timeout: 10000 }).then(() => allow.last().click())]).catch(() => {})
  assert.notEqual((await off).output?.ok, false)
  assert.ok(await until(async () => !(await kit()) && (await note('Tickets').count()) === 0), 'taken off')
  assert.ok(await until(async () => (await api('/api/removed')).some(r => r.label === 'Trip kit and its 2 cards')), 'kept in Recently removed')

  // after a reload Undo is gone; Ctrl+K still has it
  await page.reload()
  await page.getByRole('button', { name: /^Board: Removed e2e/ }).waitFor()
  await page.keyboard.press('Control+k')
  const row = page.locator('[cmdk-item][data-value^="removed"]', { hasText: 'Trip kit and its 2 cards' })
  await row.waitFor()
  await row.click()
  assert.ok(await until(async () => (await ids()).length === 3), 'the group and its cards are back')
  const after = Object.fromEntries((await ids()).map(c => [c.id, { x: c.x, y: c.y }]))
  assert.deepEqual(after, before, 'each where it was')
  const b = await api('/api/board')
  assert.ok(b.links.some(l => Object.keys(before).includes(l.from) && Object.keys(before).includes(l.to)), 'the arrow came back')
  assert.equal((await api('/api/removed')).some(r => r.label === 'Trip kit and its 2 cards'), false, 'gone from the list once back')

  // Claude: one it could see, by its name
  const off2 = agent('act', { steps: [{ ref: 'Tickets', action: 'remove' }] })
  await Promise.race([off2, allow.first().waitFor({ timeout: 10000 }).then(() => allow.last().click())]).catch(() => {})
  assert.ok(await until(async () => (await note('Tickets').count()) === 0), 'Tickets taken off')
  assert.ok(await until(async () => (await api('/api/removed')).some(r => r.label === 'Tickets')))
  const back = await agent('act', { steps: [{ ref: 'Board', action: 'bringBack', args: ['Tickets'] }] })
  assert.notEqual(back.output?.ok, false, JSON.stringify(back.output).slice(0, 400))
  assert.ok(await until(async () => (await note('Tickets').count()) > 0), 'Claude brought it back')
  const none = await agent('act', { steps: [{ ref: 'Board', action: 'bringBack', args: ['No such thing'] }] })
  assert.match(none.output?.error?.message ?? "", /Nothing called "No such thing"/)
  // a few words that fit more than one removal: never a guess, the ones that fit, newest first with when they went
  for (const t of ['Tickets', 'Pack list']) {
    const gone = agent('act', { steps: [{ ref: t, action: 'remove' }] })
    await Promise.race([gone, allow.first().waitFor({ timeout: 10000 }).then(() => allow.last().click())]).catch(() => {})
    assert.ok(await until(async () => (await note(t).count()) === 0), `${t} taken off`)
  }
  const both = await agent('act', { steps: [{ ref: 'Board', action: 'bringBack', args: ['ck'] }] })
  const msg = both.output?.error?.message ?? ''
  // (other tests' removals may fit too: the two here are the newest)
  assert.match(msg, /More than one removal fits "ck": "Pack list" \(just now\), "Tickets" \(just now\)/, msg)
  assert.equal(await note('Tickets').count() + (await note('Pack list').count()), 0, 'neither brought back')
  const one = await agent('act', { steps: [{ ref: 'Board', action: 'bringBack', args: ['Pack list'] }] })
  assert.notEqual(one.output?.ok, false, JSON.stringify(one.output).slice(0, 400))
  assert.ok(await until(async () => (await note('Pack list').count()) > 0), 'named in full, it comes back')
  await page.keyboard.press('Escape')
  await dropTestSpace('Removed e2e', [])
})

test('a group goes as one package: its tour and a card linked only to it, outside it, go on the shelf and off the board with it, and come back with it', async () => {
  await spaceForTest('Package e2e')
  const made = await agent('act', {
    steps: [
      { ref: 'Board', action: 'addSticky', args: ['Budget lines\n\nthe lines'] },
      { ref: 'Board', action: 'addSticky', args: ['Office map\n\nthe offices'] },
      { ref: 'Board', action: 'addSection', args: ['Canada', ['Budget lines', 'Office map']] },
      { ref: 'Board', action: 'tour', args: ['Canada walk', [{ card: 'Budget lines', say: 'The lines.' }, { card: 'Office map', say: 'The offices.' }]] },
      { ref: 'Board', action: 'addSticky', args: ['Note to Ama\n\nabout the offices'] },
      { ref: 'Note to Ama', action: 'connectTo', args: ['Office map'] },
      { ref: 'Board', action: 'addSticky', args: ['Somewhere else\n\nnot about it'] },
    ],
  })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 400))
  const cardsNow = async () => (await api('/api/board')).cards
  const sec = async () => (await cardsNow()).find(c => c.type === 'section' && c.title === 'Canada')
  const tour = async () => (await cardsNow()).find(c => c.type === 'tour' && c.title === 'Canada walk')
  const noteCard = async words => (await cardsNow()).find(c => c.type === 'note' && (c.text || c.title || '').includes(words)) ?? (await cardsNow()).find(c => c.type === 'note' && c.ref && c.ref.includes(words.split(' ')[0]))
  assert.ok(await until(async () => (await sec()) && (await tour())), 'the group and its tour')
  const s0 = await sec()
  const t0 = await tour()
  const inBox = c => c.x + c.w / 2 > s0.x && c.x + c.w / 2 < s0.x + s0.w && c.y + c.h / 2 > s0.y && c.y + c.h / 2 < s0.y + s0.h
  assert.ok(!inBox(t0), 'the tour sits outside the group')
  await note('Note to Ama').waitFor()

  // on the shelf: the tour and the note linked to it go too, the other note stays
  const shelf = await agent('act', { steps: [{ ref: 'Board', action: 'putSectionOnShelf', args: ['Canada', 3] }] })
  assert.equal(shelf.output.ok, true, JSON.stringify(shelf).slice(0, 300))
  assert.ok(await until(async () => (await tour())?.inside === s0.id), 'the tour went with it')
  assert.ok(await until(async () => (await note('Note to Ama').count()) === 0), 'the linked note went with it')
  assert.equal(await note('Somewhere else').count(), 1, 'the other note stayed')
  assert.equal(await page.locator('.react-flow__node-tour', { hasText: 'Canada walk' }).count(), 0, 'no tour left on the board')
  // and back, all of it
  assert.equal((await agent('act', { steps: [{ ref: 'Board', action: 'tuckSection', args: ['Canada', false] }] })).output.ok, true)
  assert.ok(await until(async () => !(await tour())?.inside && (await note('Note to Ama').count()) === 1), 'back with it')

  // off the board with what is in it: one entry in Recently removed, the tour and the note in it
  const off = agent('act', { steps: [{ ref: 'Board', action: 'removeSection', args: ['Canada', true] }] })
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  await Promise.race([off, allow.first().waitFor({ timeout: 10000 }).then(() => allow.last().click())]).catch(() => {})
  assert.notEqual((await off).output?.ok, false)
  assert.ok(await until(async () => !(await sec()) && !(await tour()) && (await note('Note to Ama').count()) === 0), 'all of it taken off')
  assert.equal(await note('Somewhere else').count(), 1, 'the other note stayed')
  assert.ok(await until(async () => (await api('/api/removed')).some(r => r.label === 'Canada and its 4 cards')), `one entry: ${JSON.stringify((await api('/api/removed')).map(r => r.label))}`)
  await page.keyboard.press('Control+k')
  await page.locator('[cmdk-item][data-value^="removed"]', { hasText: 'Canada and its 4 cards' }).click()
  assert.ok(await until(async () => (await sec()) && (await tour()) && (await note('Note to Ama').count()) === 1), 'all of it back as one, from Ctrl+K')
  await dropTestSpace('Package e2e', [])
})

test('fewer steps: N and pasted text make a sticky at the pointer (the view stays), Ctrl+Enter makes the next in its colour, Focus steps aside for Undo, a new board opens its name, the selection reaches the chat hook, a missed Allow waits in Questions', async () => {
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Fewer e2e'] }, { ref: 'Board', action: 'switchSpace', args: ['Fewer e2e'] }] })
  await clearSelection()
  const notes = () => page.locator('.react-flow__node-note')
  const vp = () => page.evaluate(() => document.querySelector('.react-flow__viewport')?.getAttribute('style') || '')

  // N: under the mouse, the view where it was
  const box = await page.locator('.react-flow__pane').boundingBox()
  const pointer = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.4 }
  await page.mouse.move(pointer.x, pointer.y)
  const before = await vp()
  const n0 = await notes().count()
  await page.keyboard.press('n')
  assert.ok(await until(async () => (await notes().count()) === n0 + 1), 'a sticky')
  await page.waitForTimeout(400)
  assert.equal(await vp(), before, 'the view did not move')
  const made = await notes().last().boundingBox()
  assert.ok(Math.abs(made.x + made.width / 2 - pointer.x) < 40 && made.y < pointer.y && made.y + made.height > pointer.y, `under the mouse: ${JSON.stringify(made)} ${JSON.stringify(pointer)}`)
  await page.keyboard.press('Escape')
  await clearSelection()

  // pasted text: a sticky at once, Undo takes it back
  const paste = t =>
    page.evaluate(t => {
      const dt = new DataTransfer()
      dt.setData('text/plain', t)
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
    }, t)
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.3)
  await paste('Paste undo e2e')
  assert.ok(await until(async () => (await notes().filter({ hasText: 'Paste undo e2e' }).count()) === 1), 'a sticky with the words')
  assert.equal(await page.locator('[cmdk-input]').count(), 0, 'no + box to choose in')
  await page.getByText('Sticky note made').waitFor()
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click()
  assert.ok(await until(async () => (await notes().filter({ hasText: 'Paste undo e2e' }).count()) === 0), 'Undo: gone')

  // Ctrl+Enter in a sticky: the next one beside it, in its colour
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.65)
  await paste('Chain one e2e')
  assert.ok(await until(async () => (await notes().filter({ hasText: 'Chain one e2e' }).count()) === 1))
  const colored = await agent('act', { steps: [{ ref: 'Chain one e2e', action: 'setColor', args: ['green'] }] })
  assert.notEqual(colored.output?.ok, false, JSON.stringify(colored.output).slice(0, 300))
  // (found by its words: on a board as full as this file leaves it, the snapshot's list stops before the newest cards)
  const found = async label => {
    const out = (await agent('query', { text: label })).output
    return Array.isArray(out) ? out.find(c => c.component === 'card' && c.label === label) : undefined
  }
  assert.ok(await until(async () => (await found('Chain one e2e'))?.value?.color === 'green', 5000), 'the first is green')
  const one = notes().filter({ hasText: 'Chain one e2e' })
  await one.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+End')
  const k = await notes().count()
  await page.keyboard.press('Control+Enter')
  assert.ok(await until(async () => (await notes().count()) === k + 1), `the next sticky (${k}): ${await notes().allInnerTexts()}`)
  // (typed once the new one has the cursor, as a person sees)
  assert.ok(await until(() => page.evaluate(() => {
    const el = document.activeElement
    return !!el?.closest('.react-flow__node-note .cm-content') && !el.textContent.includes('Chain one')
  })), 'the cursor is in the new one')
  await page.keyboard.type('Chain two e2e')
  assert.ok(await until(async () => (await notes().filter({ hasText: 'Chain two e2e' }).count()) === 1), 'typed into the new one')
  const two = await until(() => found('Chain two e2e'), 8000)
  assert.equal(two?.value?.color, 'green', 'same colour')
  assert.ok((await notes().filter({ hasText: 'Chain two e2e' }).boundingBox()).x > (await one.boundingBox()).x, 'beside it, to the right')
  await page.keyboard.press('Escape')

  // the selection reaches the chat hook
  await clearSelection()
  await one.locator('.card-drag').first().click()
  const view = await until(async () => {
    const p = await api('/api/agent/pending?label=Claude%20%C2%B7%20view&chat=e2e-view')
    return p.view?.selected?.includes('Chain one e2e') && p.view
  }, 5000)
  assert.ok(view, 'selected, as the hook sees it')
  assert.equal(view.space, 'Fewer e2e')

  // Focus: Ctrl+Z ends it (no "bring everything back first")
  const strip = await one.locator('.card-drag').first().boundingBox()
  await page.mouse.click(strip.x + 20, strip.y + strip.height / 2, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Focus on this card' }).click()
  const bringBack = page.getByRole('button', { name: 'Bring everything back' })
  assert.ok(await until(async () => (await bringBack.count()) > 0), 'in Focus')
  // (outside a note: in one, Ctrl+Z is the note's own; Focus may put the cursor in the card a moment after it opens)
  await page.waitForTimeout(800)
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => (await bringBack.count()) === 0), `Undo ended Focus (${await page.evaluate(() => document.activeElement?.className)})`)
  assert.equal(await page.getByText('Bring everything back first').count(), 0)

  // a new board: its name box is open, typed and Enter names it
  await page.locator('.space-switch').first().click()
  await page.getByRole('menuitem', { name: 'New board' }).click()
  const name = page.getByRole('textbox', { name: 'Board name' })
  assert.ok(await until(async () => (await name.count()) === 1 && (await name.evaluate(el => el === document.activeElement))), 'the name box, with the cursor')
  await page.keyboard.type('Named e2e')
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => (await api('/api/board')).spaces.some(s => s.name === 'Named e2e')), 'named')
  await dropTestSpace('Named e2e', [])

  // an Allow nobody pressed: not lost, it waits in Questions as Claude's plan
  const late = (tool, input, chat = 'e2e-late') => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool, input, agent: 'claude-code', label: 'Claude · late', chat }) })
  // (a question is the chat's whose call asked it, even right after another chat's call to ask that never got that far)
  await agent('act', { steps: [{ ref: 'No such card e2e', action: 'focus' }, { ref: 'Questions list', action: 'ask', args: ['Never asked?', 'x'] }] })
  await late('act', { steps: [{ ref: 'Questions list', action: 'ask', args: ['Late e2e?', 'Yes'] }] })
  const mine = await until(async () => (await api('/api/questions')).find(q => q.question === 'Late e2e?'))
  assert.deepEqual([mine?.chat, mine?.label], ['e2e-late', 'Claude · late'], 'asked by the chat that asked it')
  await page.evaluate(() => {
    const real = (window.__realSetTimeout = window.setTimeout)
    window.setTimeout = (f, ms, ...a) => real(f, ms >= 20_000 && ms <= 70_000 ? 800 : ms, ...a)
  })
  // (another chat's question: its own it takes back at once)
  const missed = (await late('act', { steps: [{ ref: 'Questions list', action: 'remove', args: ['Late e2e?'] }] }, 'e2e-later')).output
  await page.evaluate(() => (window.setTimeout = window.__realSetTimeout))
  assert.equal(missed.ok, false, 'nothing done')
  assert.match(missed.error?.message || '', /waits in the user's Questions list as your plan/)
  const plan = await until(async () => (await api('/api/questions')).find(q => q.kind === 'proposal' && /Late e2e\?/.test(q.question)))
  assert.ok(plan, 'the plan, in Questions')
  assert.equal(plan.chat, 'e2e-later', "its answer goes to that chat")
  await api(`/api/questions/${plan.id}/remove`, { method: 'POST' })
  await page.keyboard.press('Escape')
  await dropTestSpace('Fewer e2e', [{ ref: 'Chain one e2e', action: 'remove' }, { ref: 'Chain two e2e', action: 'remove' }])
})

test("fewer steps, part two: Ctrl+K adds a task, finds words inside a note, Shift+Enter reads one full screen; Ctrl+D duplicates a sticky; dropped words make one; a table's numbers and TRUE/FALSE are guessed", async () => {
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Batch two e2e'] }, { ref: 'Board', action: 'switchSpace', args: ['Batch two e2e'] }] })
  await clearSelection()
  const notes = () => page.locator('.react-flow__node-note')
  const box = await page.locator('.react-flow__pane').boundingBox()
  const paste = t =>
    page.evaluate(t => {
      const dt = new DataTransfer()
      dt.setData('text/plain', t)
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
    }, t)
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.35)
  // (the words well past the start: a note's first lines are matched by Ctrl+K's own list already)
  await paste(`Pantry e2e\n\n${'flour, sugar, eggs and butter. '.repeat(12)}\n\nquokka marmalade zanzibar`)
  const pantry = notes().filter({ hasText: 'Pantry e2e' })
  assert.ok(await until(async () => (await pantry.count()) === 1), 'a sticky')
  await clearSelection()

  // Ctrl+K: a task straight into Today's tasks
  await page.keyboard.press('Control+k')
  await page.keyboard.type('Buy oat milk e2e')
  await page.locator('[cmdk-item][data-value^="__task"]').click()
  const listed = async () => {
    const l = await api('/api/tasks')
    return (Array.isArray(l) ? l : l.tasks || []).find(t => t.content === 'Buy oat milk e2e')
  }
  const task = await until(listed)
  assert.ok(task, "in Today's tasks")
  await api(`/api/tasks/${task.id}/remove`, { method: 'POST' })

  // Ctrl+K: words inside a note, not in its title
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('marmalade zanzibar')
  const inside = page.locator('[cmdk-item][data-value^="inside"]', { hasText: 'Pantry e2e' })
  await inside.waitFor({ timeout: 8000 })
  assert.match(await inside.innerText(), /quokka marmalade zanzibar/, 'with the words around them')
  await page.keyboard.press('Escape')

  // Shift+Enter: full screen, no card put down
  const cards = await page.locator('.react-flow__node').count()
  await page.keyboard.press('Control+k')
  await page.keyboard.type('Pantry e2e')
  const row = page.locator('[cmdk-item][data-value^="note "], [cmdk-item][data-value^="item "]', { hasText: 'Pantry e2e' }).first()
  await row.waitFor()
  await row.hover()
  assert.ok(await until(async () => (await row.getAttribute('data-selected')) === 'true'), 'the row is the chosen one')
  await page.locator('[cmdk-input]').press('Shift+Enter')
  await page.locator('.reader .reader-bar').waitFor()
  assert.equal(await page.locator('[cmdk-input]').count(), 0, 'Ctrl+K closed')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.reader').count()) === 0), 'full screen closed')
  assert.equal(await page.locator('.react-flow__node').count(), cards, 'no card added')

  // Ctrl+D: a copy to the right, Undo offered
  await clearSelection()
  await pantry.first().locator('.card-drag').first().click()
  await page.keyboard.press('Control+d')
  assert.ok(await until(async () => (await pantry.count()) === 2), 'a copy')
  const [a, b] = await Promise.all([pantry.nth(0).boundingBox(), pantry.nth(1).boundingBox()])
  assert.ok(Math.abs(a.x - b.x) > 100, 'beside it, not on top of it')
  await clearSelection()

  // words dropped on the board: a sticky where they fell
  await page.evaluate(([x, y]) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'Dropped words e2e')
    const pane = document.querySelector('.react-flow__pane')
    for (const type of ['dragover', 'drop']) pane.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }))
  }, [box.x + box.width * 0.7, box.y + box.height * 0.6])
  assert.ok(await until(async () => (await notes().filter({ hasText: 'Dropped words e2e' }).count()) === 1), 'a sticky from the dropped words')

  // a table: numbers to the right as written, TRUE/FALSE as boxes, nothing set by hand
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Guess e2e', [['Item', 'Cost', 'Paid', 'Code'], ['Tea', '12', 'TRUE', '007'], ['Rice', '7.50', 'FALSE', '010']]] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const cost = page.locator('[aria-label="Cost, row 2"]')
  await cost.waitFor()
  assert.match((await cost.getAttribute('class')) || '', /is-number/, 'a number, to the right')
  assert.match(await cost.evaluate(el => el.value ?? el.textContent), /7\.50/, 'as written')
  const paid = page.locator('[aria-label="Paid, row 1"]')
  assert.equal(await paid.getAttribute('type'), 'checkbox', 'a box to tick')
  assert.equal(await paid.isChecked(), true)
  assert.doesNotMatch((await page.locator('[aria-label="Code, row 1"]').getAttribute('class')) || '', /is-number/, 'leading zeros stay text')

  await page.keyboard.press('Escape')
  await dropTestSpace('Batch two e2e', [])
})

test("comments: the + waits while the pointer heads for it and stays on a selected card; C opens the thread to type; Claude's reply shows beside the card; resting on the bubble reads the thread. Ctrl+K leads with this board", async () => {
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Comments e2e'] }, { ref: 'Board', action: 'switchSpace', args: ['Comments e2e'] }] })
  await clearSelection()
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Rank here e2e\n\nthe one on this board'] }, { ref: 'Board', action: 'addSticky', args: ['Rank away e2e\n\nthe one on another board'] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  const card = note('Rank here e2e')
  await card.waitFor()
  const bubble = card.locator('.comment-bubble')
  const shown = () => bubble.evaluate(el => getComputedStyle(el).visibility === 'visible')

  // the pointer leaves the card for the + (outside its corner): the + is still there a moment later, then goes
  const b = await card.boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  assert.ok(await until(shown), 'the + shows on hover')
  await page.mouse.move(b.x + b.width + 30, b.y - 40)
  await page.waitForTimeout(200)
  assert.equal(await shown(), true, 'still there on the way')
  assert.ok(await until(async () => !(await shown()), 2000), 'gone once the pointer is clearly elsewhere')
  // selected: it stays without the pointer
  const { strip } = await where(card)
  await page.mouse.click(strip.x, strip.y)
  // (a click on a sticky puts the cursor in it: out of the text, the card stays selected)
  await page.waitForTimeout(300)
  await page.evaluate(() => document.activeElement?.blur?.())
  assert.ok(await until(async () => /\bselected\b/.test((await card.getAttribute('class')) || '')), 'selected')
  await page.mouse.move(b.x + b.width + 200, b.y + b.height + 100)
  await page.waitForTimeout(700)
  assert.equal(await shown(), true, 'on a selected card it stays')

  await page.keyboard.press('Escape')
  await clearSelection()

  // C on a selected card (a note takes what's typed, so a table here): the thread, cursor in the box
  const tabled = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Comment table e2e', [['A', 'B'], ['1', '2']]] }] })
  assert.notEqual(tabled.output?.ok, false, JSON.stringify(tabled.output).slice(0, 300))
  const table = page.locator('.react-flow__node-table', { hasText: 'Comment table e2e' })
  await table.waitFor()
  // (on the header, away from the title: a click on the title names it)
  await table.locator('.card-head').click({ position: { x: 6, y: 6 } })
  assert.ok(await until(async () => /\bselected\b/.test((await table.getAttribute('class')) || '')), 'the table is selected')
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.keyboard.press('c')
  const box = page.getByRole('textbox', { name: 'New comment' })
  assert.ok(await until(async () => (await box.count()) === 1 && (await box.evaluate(el => el === document.activeElement))), 'ready to type')
  assert.equal(await page.locator('.react-flow__node-snippets').count(), 0, 'not Snippets')
  await page.keyboard.type('a first comment e2e')
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => (await page.locator('.comment-text', { hasText: 'a first comment e2e' }).count()) === 1))
  await page.keyboard.press('Escape')
  await clearSelection()

  // Claude answers while the thread is closed: its words beside the card, no click needed
  await agent('act', { steps: [{ ref: 'Rank here e2e', action: 'comment', args: ['A reply from Claude e2e'] }] })
  const preview = card.locator('.comment-preview')
  await preview.waitFor()
  assert.match(await preview.innerText(), /A reply from Claude e2e/)
  await preview.click()
  assert.ok(await until(async () => (await page.locator('.comment-pop').count()) === 1), 'a click on it opens the thread')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await page.locator('.comment-pop').count()) === 0))

  // resting on the bubble: the thread to read; away again: it closes
  await bubble.hover()
  assert.ok(await until(async () => (await page.locator('.comment-pop .comment-text', { hasText: 'A reply from Claude e2e' }).count()) === 1, 3000), 'the thread, no click')
  await page.mouse.move(b.x - 200, b.y + b.height + 150)
  assert.ok(await until(async () => (await page.locator('.comment-pop').count()) === 0, 3000), 'and it closes')

  // Ctrl+K: the note on this board before the one on another
  const moved = await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Away e2e'] }, { ref: 'Rank away e2e', action: 'moveToSpace', args: ['Away e2e'] }, { ref: 'Board', action: 'switchSpace', args: ['Comments e2e'] }] })
  assert.notEqual(moved.output?.ok, false, JSON.stringify(moved.output).slice(0, 300))
  await clearSelection()
  await page.keyboard.press('Control+k')
  await page.keyboard.type('Rank e2e')
  const rows = page.locator('[cmdk-item][data-value^="note "]')
  assert.ok(await until(async () => (await rows.count()) >= 2), 'both notes found')
  const texts = await rows.allInnerTexts()
  assert.ok(texts.findIndex(t => /Rank here e2e/.test(t)) < texts.findIndex(t => /Rank away e2e/.test(t)), `this board's first: ${texts.join(' | ')}`)
  await page.keyboard.press('Escape')
  await dropTestSpace('Away e2e', [])
  await dropTestSpace('Comments e2e', [])
})

test("the taskbar count: a file waiting unopened on another board counts; once its board goes it doesn't", async () => {
  await page.evaluate(() => {
    const nav = navigator
    nav.setAppBadge = n => ((window.__badge = n), Promise.resolve())
    nav.clearAppBadge = () => ((window.__badge = 0), Promise.resolve())
  })
  await agent('act', { steps: [{ ref: 'Board', action: 'newSpace', args: ['Badge away e2e'] }] })
  // (the count is worked out again when what's on the board changes: a nudge, so the stub hears the count now)
  const badge = () => page.evaluate(() => window.__badge ?? 0)
  const before = await badge()
  const doc = path.join(T, 'Badge waiting.md')
  fs.writeFileSync(doc, '# Badge waiting\n\nNot opened yet.\n')
  const inbox = path.join(data, 'inbox')
  fs.mkdirSync(inbox, { recursive: true })
  fs.writeFileSync(path.join(inbox, 'shown-badge.json'), JSON.stringify({ path: doc, from: 'Claude · e2e', space: 'Badge away e2e' }))
  assert.ok(await until(async () => (await badge()) === before + 1, 15000), `one more waiting (${before} -> ${await badge()})`)
  // the board it was on goes, card and all: nothing waits for you any more
  await agent('act', { steps: [{ ref: 'Board', action: 'switchSpace', args: ['Main'] }] })
  await dropSpacesForTest(s => s.name === 'Badge away e2e')
  assert.ok(await until(async () => (await badge()) === before, 10000), `back to ${before} (${await badge()})`)
})

test('a page card is in a picture of the board (its drawing too), a page using localStorage works, and markText says a passage found more than once', async () => {
  await clearSelection()
  const errors = []
  const onError = e => errors.push(e.message)
  page.on('pageerror', onError)
  const html = `<div id="block" style="background:#00c800;width:260px;height:90px"></div>
    <canvas id="c" width="200" height="60"></canvas>
    <p>Visits: <b id="ls">?</b></p>
    <script>
      localStorage.setItem('visits', String(Number(localStorage.getItem('visits') || 0) + 7))
      document.getElementById('ls').textContent = localStorage.getItem('visits')
      const x = document.getElementById('c').getContext('2d'); x.fillStyle = '#e00000'; x.fillRect(0, 0, 200, 60)
    </script>`
  const r = await agent('act', { steps: [{ ref: 'Board', action: 'addPage', args: ['Picture page', html] }] })
  assert.notEqual(r.output?.ok, false, JSON.stringify(r).slice(0, 300))
  const card = page.locator('.react-flow__node-item', { hasText: 'Picture page' })
  assert.ok(await until(async () => (await card.count()) === 1, 10000), 'the page is on the board')
  await agent('act', { steps: [{ ref: 'Board', action: 'focusOn', args: [['Picture page']] }] })
  // localStorage: a stand-in in memory, so the page's script runs on instead of stopping with an error
  assert.ok(await until(async () => (await card.frameLocator('iframe').locator('#ls').textContent()) === '7', 8000), 'the page used localStorage')
  // the picture: the page's green block and its red drawing are in it (a sealed page used to come out blank)
  const seen = await agent('act', { steps: [{ ref: 'Board', action: 'look', args: [['Picture page']] }] })
  assert.equal(seen.output.ok, true, JSON.stringify(seen.output).slice(0, 300))
  const png = fs.readFileSync(seen.output.steps[0].result.file).toString('base64')
  const counted = await page.evaluate(async src => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + src
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const x = c.getContext('2d')
    x.drawImage(img, 0, 0)
    const d = x.getImageData(0, 0, c.width, c.height).data
    let green = 0
    let red = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 70 && d[i + 1] > 160 && d[i + 2] < 70) green++
      if (d[i] > 190 && d[i + 1] < 70 && d[i + 2] < 70) red++
    }
    return { green, red }
  }, png)
  assert.ok(counted.green > 500, `the page's block is in the picture (${counted.green} green pixels)`)
  assert.ok(counted.red > 300, `its canvas drawing is in the picture (${counted.red} red pixels)`)
  assert.equal(await page.locator('iframe[sandbox="allow-same-origin"]').count(), 0, 'the stand-in frames are gone after')
  assert.deepEqual(errors.filter(e => /localStorage|sandboxed/i.test(e)), [], 'no storage error')
  page.off('pageerror', onError)
  // a passage there twice: the first is lit, and Claude hears it
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Twice note\n\nPay on time. Other words here. Pay on time.'] }] })
  assert.ok(await until(async () => (await note('Twice note').count()) === 1, 8000))
  const marked = await agent('act', { steps: [{ ref: 'Twice note', action: 'markText', args: [[{ text: 'Pay on time.' }, { text: 'Other words here.' }]] }] })
  assert.equal(marked.output.ok, true, JSON.stringify(marked.output).slice(0, 300))
  assert.match(String(marked.output.steps[0].result), /Marked all 2\. Found more than once, the first lit: "Pay on time\." \(2 times\)/)
  await agent('act', { steps: [{ ref: 'Twice note', action: 'remove' }, { ref: 'Picture page', action: 'remove' }] }).catch(() => {})
})

test("a chat's card: the orb's chat changing the board gets a card that says what it's doing, Stop stops it, its answer shows; taken off, it stays off", async () => {
  await orbAside(false)
  await page.keyboard.press('Escape')
  await clearSelection()
  const orb = page.locator('button.orb')
  const box = page.getByRole('textbox', { name: /^Message to / })
  await orb.click()
  // (a new chat: the space's last one may be done)
  await box.fill('tidy my plan slowly')
  await box.press('Enter')
  let chat
  assert.ok(await until(async () => (chat = (await api('/api/chats')).find(c => c.state === 'working')), 10000), 'the chat is at work')
  const orbCall = input => api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool: 'act', input, agent: 'claude-code', label: 'Claude', chat: chat.id }) })
  // only reading: no card yet
  const cardOf = () => page.locator('.react-flow__node-chat')
  await orbCall({ steps: [{ ref: 'Board', action: 'addSticky', args: ['Plan for the week'] }] })
  const card = cardOf().first()
  assert.ok(await until(() => card.isVisible(), 8000), 'its card comes')
  assert.ok(await until(async () => /is working/.test(await card.innerText())), `it says it is working: ${await card.innerText().catch(e => e.message)}`)
  assert.match(await card.innerText(), /You asked\s+tidy my plan slowly/, 'what was asked')
  assert.ok(await until(async () => /board/i.test(await card.innerText())), `and the step it is on: ${JSON.stringify((await api(`/api/chats/${chat.id}`)).items?.slice(-3))} · ${await card.innerText()}`)
  await featureShot('chat-card-working')
  // a second change: still one card
  await orbCall({ steps: [{ ref: 'Board', action: 'addSticky', args: ['Second thing'] }] })
  await page.waitForTimeout(400)
  assert.equal(await cardOf().count(), 1, 'one card per chat')
  // Stop on the card stops the chat (pressed where it is: the view follows Claude's new cards, so it may be out of view)
  await card.getByRole('button', { name: 'Stop' }).evaluate(b => b.click())
  assert.ok(await until(async () => (await api('/api/chats')).find(c => c.id === chat.id)?.state === 'stopped'), 'stopped')
  assert.ok(await until(async () => /Stopped/.test(await card.innerText())), 'the card says so')
  // a follow-up in the same chat: done, its answer on the card
  await clearSelection()
  await orb.click()
  await box.fill('say hello')
  await box.press('Enter')
  assert.ok(await until(async () => /You said: say hello/.test(await card.innerText()), 10000), `its answer shows: ${await card.innerText().catch(e => e.message)}`)
  assert.match(await card.innerText(), /Done/, 'done')
  if (process.env.COCKPIT_FEATURE_SHOTS) {
    await page.keyboard.press('Escape')
    // (the view went to what the chat made: the board scrolled back down to the card, as a wheel does)
    const top = (await card.boundingBox()).y
    await page.mouse.move(1250, 700)
    for (let i = 0; i < 12 && top < 60; i++) {
      await page.mouse.wheel(0, -120)
      await page.waitForTimeout(60)
      if ((await card.boundingBox()).y >= 80) break
    }
    await page.waitForTimeout(300)
    await featureShot('chat-card-done')
  }
  // Open the chat opens it by the orb
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Open the chat' }).evaluate(b => b.click())
  assert.ok(await until(() => box.isVisible()), 'the conversation opens')
  await page.keyboard.press('Escape')
  // taken off, the next change doesn't bring it back
  // (picked by a click low on it, the view may have moved its header out of sight; then Delete)
  await viewStill()
  const cb = await card.boundingBox()
  await page.mouse.click(cb.x + cb.width - 30, cb.y + cb.height - 12)
  const pickedNow = () => page.locator('.react-flow__node.selected').evaluateAll(ns => ns.map(n => n.className.replace(/\s+/g, ' ')))
  assert.ok(await until(async () => (await pickedNow()).some(c => /node-chat/.test(c))), `the card is picked: ${JSON.stringify({ cb, picked: await pickedNow() })}`)
  await page.keyboard.press('Delete')
  assert.ok(await until(async () => (await cardOf().count()) === 0), 'off the board')
  await clearSelection()
  await orb.click()
  await box.fill('one more slowly')
  await box.press('Enter')
  assert.ok(await until(async () => (await api('/api/chats')).find(c => c.id === chat.id)?.state === 'working'), 'at work again')
  await orbCall({ steps: [{ ref: 'Board', action: 'addSticky', args: ['Third thing'] }] })
  await page.waitForTimeout(600)
  assert.equal(await cardOf().count(), 0, 'it stays off')
  // (only Cockpit's own window can stop a chat)
  await page.evaluate(id => fetch(`/api/chats/${id}/stop`, { method: 'POST', headers: { 'X-Cockpit': '1' } }), chat.id)
  assert.ok(await until(async () => (await api('/api/chats')).every(c => c.state !== 'working')), 'stopped')
  await page.keyboard.press('Escape')
  await orbAside(true)
})

// ---- the audit of 28 Dec ----------------------------------------------------------------------------------------------

/** Picks a card without going into it (its icon, at the left of its strip). */
const selectOnly = async card => {
  const b = await card.boundingBox()
  await page.mouse.click(b.x + 14, b.y + 14)
  assert.ok(await until(async () => /\bselected\b/.test(await card.getAttribute('class')), 3000), 'the card is picked')
  await page.waitForTimeout(200)
}

test('a table with a filter on: Delete empties only the rows that show; its total row is no bar in its chart (28 Dec)', async () => {
  await spaceForTest('Audit table')
  const made = await agent('act', { steps: [{ ref: 'Board', action: 'addTable', args: ['Filter wipe', [['Name', 'Amount'], ['banana', '1'], ['pear', '2'], ['bandana', '3'], ['Total', '=SUM(B2:B4)']]] }] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made).slice(0, 300))
  const card = page.locator('.react-flow__node-table', { hasText: 'Filter wipe' })
  await card.waitFor()
  const charted = await agent('act', { steps: [{ ref: 'Filter wipe', action: 'makeChart', args: ['A1:B5', 'bar'] }] })
  assert.notEqual(charted.output?.ok, false, JSON.stringify(charted).slice(0, 300))
  const chart = page.locator('.react-flow__node-chart').filter({ hasText: 'Filter wipe' })
  await chart.waitFor()
  assert.ok(await until(async () => JSON.stringify(await chart.locator('.chart-label').allTextContents()) === JSON.stringify(['banana', 'pear', 'bandana'])), `the total is left out: ${await chart.locator('.chart-label').allTextContents()}`)
  await card.locator('input[data-cell="1:0"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Filter rows' }).click()
  await card.getByLabel('Filter Name').fill('ban')
  await card.getByText(/Showing 2 of/).waitFor()
  await card.locator('input[data-cell="1:1"]').click()
  await card.locator('input[data-cell="3:1"]').click({ modifiers: ['Shift'] })
  await page.keyboard.press('Delete')
  const amounts = async () => (await agent('act', { steps: [{ ref: 'Filter wipe', action: 'read' }] })).output?.steps?.[0]?.result?.rows?.slice(1, 4).map(r => r[1])
  assert.ok(await until(async () => JSON.stringify(await amounts()) === JSON.stringify(['', '2', ''])), `the hidden row keeps its amount: ${JSON.stringify(await amounts())}`)
})

test("Undo of a change made before a new board leaves the board there, by its name; what agents may see of a board isn't undone (28 Dec)", async () => {
  await spaceForTest('Audit undo')
  const { c, card } = await stickyMade('Nudged by the audit')
  const placeOf = async () => (await api('/api/board')).cards.find(x => x.id === c.id)
  await page.keyboard.press('Escape')
  // (picked, not gone into: Ctrl+arrows move a picked card)
  await clearSelection()
  await selectOnly(card)
  const x0 = (await placeOf()).x
  await page.keyboard.press('Control+ArrowRight')
  assert.ok(await until(async () => (await placeOf()).x > x0), 'nudged')
  await page.waitForTimeout(800)
  // the person makes a board, names it, and makes this one private
  await page.locator('.space-switch').first().click()
  await page.getByRole('menuitem', { name: 'New board' }).click()
  await page.getByRole('textbox', { name: 'Board name' }).waitFor()
  await page.keyboard.type('Made after')
  await page.keyboard.press('Enter')
  const spaces = async () => (await api('/api/board')).spaces
  assert.ok(await until(async () => (await spaces()).some(s => s.name === 'Made after')), 'made and named')
  await page.waitForTimeout(400)
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.keyboard.press('Control+z')
  assert.ok(await until(async () => (await placeOf()).x === x0), 'the nudge is undone')
  assert.ok((await spaces()).some(s => s.name === 'Made after'), `the new board is still there: ${(await spaces()).map(s => s.name)}`)
  await dropSpacesForTest(s => s.name === 'Made after')
})

test('a note whose file could not be read takes no typing, says so, and Try again reads it (28 Dec)', async () => {
  await spaceForTest('Audit note')
  const { c } = await stickyMade('Never to be lost\n\nall of these words')
  await page.waitForTimeout(800)
  const wanted = url => url.pathname === '/api/notes/file' && url.searchParams.get('p') === c.ref
  await page.route(wanted, route => (route.request().method() === 'GET' ? route.fulfill({ status: 400, json: { error: 'The disk is asleep' } }) : route.continue()))
  try {
    await page.reload()
    const card = page.locator(`.react-flow__node[data-id="${c.id}"]`)
    await card.getByText('The disk is asleep').waitFor({ timeout: 15000 })
    assert.equal(await card.locator('.cm-content').count(), 0, 'nothing to type in')
    await card.locator('.card-title, header').first().click()
    await page.keyboard.type('zz')
    await page.waitForTimeout(1500)
    assert.match(fs.readFileSync(path.join(notesDir, c.ref), 'utf8'), /all of these words/, 'the file is as it was')
    await page.unroute(wanted)
    await card.getByRole('button', { name: 'Try again' }).evaluate(b => b.click())
    assert.ok(await until(async () => /all of these words/.test(await card.innerText())), 'read')
  } finally {
    await page.unroute(wanted).catch(() => {})
  }
  await clearSelection()
})

test("an answer that isn't JSON says something went wrong with a Details button, as a server error does (29 Dec)", async () => {
  await spaceForTest('Not JSON e2e')
  const { c } = await stickyMade('Read as a web page')
  await page.waitForTimeout(800)
  const wanted = url => url.pathname === '/api/notes/file' && url.searchParams.get('p') === c.ref
  await page.route(wanted, route => (route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'text/html', body: '<html>Sign in to the network</html>' }) : route.continue()))
  try {
    await page.reload()
    const toast = page.locator('.toast')
    await toast.getByRole('button', { name: 'Details' }).click({ timeout: 8000 })
    assert.ok(await until(async () => /isn't JSON: <html>Sign in to the network/.test(await toast.innerText())), 'the details say what came back')
  } finally {
    await page.unroute(wanted).catch(() => {})
  }
  await page.reload()
  await page.locator('.react-flow__node').first().waitFor()
  await dropTestSpace('Not JSON e2e', [])
})

test('words typed just before the page closes are kept (28 Dec)', async () => {
  await spaceForTest('Audit leave')
  const { c, card } = await stickyMade('Typed at the end')
  await card.locator('.note-body').click()
  // (the first note written in fetches the editor: a person types once the cursor is there)
  assert.ok(await until(() => card.locator('.cm-content').evaluateAll(els => els.some(el => el.contains(document.activeElement)))), 'the cursor is in it')
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' last words')
  await page.reload()
  assert.ok(await until(() => /last words/.test(fs.readFileSync(path.join(notesDir, c.ref), 'utf8'))), 'saved as the page went')
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
  await page.waitForTimeout(800)

  // the browser drops that last save (it does, now and then): the next start sends it, once, and only on the text it
  // was typed on
  const typeAndLeave = async words => {
    await clearSelection()
    await card.locator('.note-body').click()
    assert.ok(await until(() => card.locator('.cm-content').evaluateAll(els => els.some(el => el.contains(document.activeElement)))), 'the cursor is in it again')
    await page.keyboard.press('Control+End')
    await page.keyboard.type(words)
  }
  const file = path.join(notesDir, c.ref)
  const kept = () => page.evaluate(() => localStorage.getItem('cockpit.leaving'))
  const dropSaves = () =>
    page.evaluate(() => {
      const real = window.fetch
      window.fetch = (url, how) => (how?.method === 'PUT' && String(url).includes('/api/notes/file') ? new Promise(() => {}) : real(url, how))
    })
  await dropSaves()
  await typeAndLeave(', dropped')
  assert.ok(!/dropped/.test(fs.readFileSync(file, 'utf8')), 'not saved yet')
  await page.reload()
  assert.ok(await until(() => /last words, dropped/.test(fs.readFileSync(file, 'utf8'))), 'sent at the next start')
  assert.ok(await until(async () => (await card.innerText()).includes('last words, dropped')), 'and the card shows it')
  assert.equal(await kept(), null, 'nothing left to send')
  // changed by someone else before the next start: theirs stays
  await page.waitForTimeout(800)
  await dropSaves()
  await typeAndLeave(', too late')
  await page.goto('about:blank')
  fs.writeFileSync(file, 'Written by someone else')
  await page.goto(base)
  await page.getByRole('button', { name: /^Board: / }).first().waitFor()
  await page.waitForTimeout(800)
  assert.equal(fs.readFileSync(file, 'utf8'), 'Written by someone else')
  assert.equal(await kept(), null, 'refused, and not kept')
})

test("a card moved as the page closes is where it was put, even when the browser drops that last save; words typed while a note's editor is still coming are all in the note (28 Dec)", async () => {
  await spaceForTest('Audit last')
  const { c: { id }, card } = await stickyMade('Move me')
  const at = async () => (await api('/api/board')).cards.find(c => c.id === id)
  assert.ok(await until(async () => !!(await at())), 'saved')
  await page.waitForTimeout(900)
  const was = await at()
  await page.evaluate(() => {
    const real = window.fetch
    window.fetch = (url, how) => (how?.method === 'PUT' && String(url) === '/api/board' ? new Promise(() => {}) : real(url, how))
  })
  const b = await card.boundingBox()
  await page.mouse.move(b.x + 125, b.y + 10)
  await page.mouse.down()
  await page.mouse.move(b.x + 128, b.y + 10)
  await page.mouse.move(b.x + 129, b.y + 10)
  await page.mouse.move(b.x + 285, b.y + 90, { steps: 6 })
  await page.mouse.up()
  // the editor's file comes late, as on a slow start
  let letGo
  const held = new Promise(r => (letGo = r))
  const editorFile = url => /\/Editor-[^/]*\.js$/.test(url.pathname)
  await page.route(editorFile, async route => (await held, route.continue()))
  assert.ok((await card.boundingBox()).x > b.x + 60, 'dragged')
  await page.reload()
  await card.waitFor()
  assert.ok(await until(async () => (await at()).x > was.x + 60), `moved ${JSON.stringify([was.x, (await at()).x])}`)
  assert.equal(await page.evaluate(() => localStorage.getItem('cockpit.leaving')), null, 'nothing left to send')

  await card.locator('.note-body').click()
  const editor = card.locator('.editor:not(.is-lite) .cm-content')
  assert.equal(await editor.count(), 0, 'its editor is not here yet')
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' and me too')
  assert.equal(await page.locator('[role="dialog"]').count(), 0, 'Space did not open it full screen')
  letGo()
  await editor.waitFor()
  await page.keyboard.type('!')
  assert.ok(await until(async () => /and me too!/.test(await card.innerText())), await card.innerText())
  await page.unroute(editorFile)
  await page.keyboard.press('Escape')
})

test("digits typed in a note stay in it with Quick access open; what's typed for Later is kept when it can't be saved (28 Dec)", async () => {
  await spaceForTest('Audit typed')
  const { c, card } = await stickyMade('Room')
  const pin = await api('/api/pinned', { method: 'POST', body: JSON.stringify({ note: c.ref }) })
  await page.reload()
  await card.waitFor()
  await clearSelection()
  await page.keyboard.press('q')
  await page.getByRole('button', { name: 'Keep open beside the board' }).click()
  await card.locator('.note-body').click()
  const editor = card.locator('.editor:not(.is-lite) .cm-content')
  await editor.waitFor()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' 1213')
  assert.ok(await until(async () => /Room 1213/.test(await editor.innerText())), await editor.innerText())
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Kept open/ }).click()
  await page.keyboard.press('q')
  await api(`/api/pinned/${pin.id}/remove`, { method: 'POST' })

  await clearSelection()
  await page.keyboard.press('l')
  const box = page.getByPlaceholder('Add a link or a note…')
  await box.waitFor()
  await page.route('**/api/later', r => r.fulfill({ status: 400, json: { error: 'The disk is full' } }))
  await box.fill('Ask about the lease')
  await box.press('Enter')
  await page.getByText('The disk is full').first().waitFor()
  assert.equal(await box.inputValue(), 'Ask about the lease', 'still there to send again')
  await page.unroute('**/api/later')
  await box.press('Enter')
  assert.ok(await until(async () => (await box.inputValue()) === ''), 'saved now')
})

test("a private board stays unnamed: not in Claude's check-up, nor the names of its groups in a tour it can't make; an arrow between private cards isn't in its picture (28 Dec)", async () => {
  await spaceForTest('Audit private')
  const id = await until(async () => (await api('/api/board')).spaces.find(s => s.name === 'Audit private')?.id)
  assert.ok(id, 'saved')
  const shape = (cid, x, y, more = {}) => ({ id: cid, type: 'shape', ref: cid, x, y, w: 160, h: 80, space: id, sized: true, shape: { kind: 'rect', text: cid }, ...more })
  const put = async (spaceMark, cardMark) => {
    const now = await api('/api/board')
    await api('/api/board', {
      method: 'PUT',
      body: JSON.stringify({
        ...now,
        baseRev: now.rev,
        space: id,
        viewport: { x: 60, y: 120, zoom: 1 },
        spaces: now.spaces.map(s => (s.id === id ? { ...s, agents: spaceMark, viewport: { x: 60, y: 120, zoom: 1 } } : s)),
        cards: [
          ...now.cards.filter(c => c.space !== id),
          shape('au-open', 0, 0, { agents: 'shared' }),
          shape('au-one', 0, 260, cardMark),
          shape('au-two', 460, 260, cardMark),
          { id: 'au-group', type: 'section', ref: 'au-group', title: 'Salaries of the team', x: 700, y: 0, w: 400, h: 200, space: id },
        ],
        links: [...now.links.filter(l => !l.id.startsWith('au-')), { id: 'au-l', from: 'au-one', to: 'au-two', label: 'secretlabel' }],
      }),
    })
    await page.reload()
    await page.locator('.react-flow__node[data-id="au-two"]').waitFor()
    await page.waitForTimeout(1200)
  }
  // a shared board with two private cards joined by an arrow: the picture has neither them nor the arrow's words
  await put('shared', { agents: 'private' })
  await page.evaluate(() => {
    const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
    window.__drawn = []
    Object.defineProperty(HTMLImageElement.prototype, 'src', { ...d, set(v) { if (String(v).startsWith('data:image/svg')) window.__drawn.push(decodeURIComponent(v)); d.set.call(this, v) } })
  })
  const looked = await agent('act', { steps: [{ ref: 'Board', action: 'look' }] })
  assert.equal(looked.output.ok, true, JSON.stringify(looked.output).slice(0, 300))
  const drawn = await page.evaluate(() => window.__drawn.join('\n'))
  assert.match(drawn, /au-open/, 'the shared card is in the picture')
  const near = w => (drawn.includes(w) ? drawn.slice(Math.max(0, drawn.indexOf(w) - 160), drawn.indexOf(w) + 60) : '')
  assert.deepEqual([near('secretlabel'), near('au-one')], ['', ''], 'not the private cards, nor the words on their arrow')
  // the board made private: not named, its groups neither
  await put('private', {})
  const check = JSON.stringify((await agent('act', { steps: [{ ref: 'Board', action: 'checkUp' }] })).output)
  assert.match(check, /not shared with you/)
  assert.ok(!check.includes('Audit private'), check.slice(0, 600))
  const tour = JSON.stringify((await agent('act', { steps: [{ ref: 'Board', action: 'tour', args: ['T', [{ card: 'Nothing here', say: 'x' }]] }] })).output)
  assert.match(tour, /"ok":false/)
  assert.ok(!tour.includes('Salaries'), tour.slice(0, 600))
  await dropSpacesForTest(s => s.name === 'Audit private')
})

test("the orb's Undo takes back what the chat did and leaves what the person did meanwhile (28 Dec)", async () => {
  await spaceForTest('Audit orb')
  const { c, card } = await stickyMade('Moved by me')
  await orbAside(false)
  await page.keyboard.press('Escape')
  await clearSelection()
  const orb = page.locator('button.orb')
  const box = page.getByRole('textbox', { name: /^Message to / })
  await orb.click()
  await box.fill('take a moment e2e')
  await box.press('Enter')
  let chat
  assert.ok(await until(async () => (chat = (await api('/api/chats')).find(x => x.state === 'working')), 10000), 'at work')
  await api('/api/agent/call', { method: 'POST', body: JSON.stringify({ tool: 'act', input: { steps: [{ ref: 'Board', action: 'addSticky', args: ['Added by the chat'] }] }, agent: 'claude-code', label: 'Claude', chat: chat.id }) })
  const added = page.locator('.react-flow__node-note', { hasText: 'Added by the chat' })
  await added.waitFor()
  // meanwhile the person moves their own card
  const placeOf = async () => (await api('/api/board')).cards.find(x => x.id === c.id)
  const x0 = (await placeOf()).x
  await page.keyboard.press('Escape')
  // (picked, not gone into: Ctrl+arrows move a picked card)
  await clearSelection()
  await selectOnly(card)
  await page.keyboard.press('Control+ArrowRight')
  await page.keyboard.press('Control+ArrowRight')
  assert.ok(await until(async () => (await placeOf()).x > x0), 'moved')
  const x1 = (await placeOf()).x
  const undo = page.locator('.orb-ask-buttons').getByRole('button', { name: 'Undo', exact: true })
  await undo.waitFor({ timeout: 12000 }).catch(async e => assert.fail(`${e.message} · ${JSON.stringify(await api(`/api/chats/${chat.id}`))}`))
  await undo.evaluate(b => b.click())
  assert.ok(await until(async () => (await added.count()) === 0), "the chat's note is gone")
  assert.equal((await placeOf()).x, x1, "the person's own move stays")
  await page.keyboard.press('Escape')
  await orbAside(true)
})

test('select all: the cards and drawings but not the locked ones; moved, nudged, copied and taken off together, each one Undo, and back picked', async () => {
  await spaceForTest('Select all e2e')
  const made = await agent('act', { steps: [
    { ref: 'Board', action: 'addSticky', args: ['Pick one e2e'] },
    { ref: 'Board', action: 'addSticky', args: ['Pick two e2e'] },
    { ref: 'Board', action: 'addSticky', args: ['Pick locked e2e'] },
    { ref: 'Board', action: 'draw', args: [{ shape: 'box', around: ['Pick one e2e'], color: 'red' }] },
  ] })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 400))
  await note('Pick locked e2e').waitFor()
  const space = (await until(async () => (await api('/api/board')).spaces.find(s => s.name === 'Select all e2e'))).id
  const saved = async () => {
    const b = await api('/api/board')
    return { cards: b.cards.filter(c => c.space === space), drawings: (b.drawings || []).filter(d => d.space === space) }
  }
  assert.ok(await until(async () => (await saved()).drawings.length === 1), 'drawn')
  await page.keyboard.press('Escape')
  await page.keyboard.press('0')
  await page.waitForTimeout(500)
  const picked = () => page.locator('.react-flow__node.selected').count()
  const bar = page.getByRole('toolbar', { name: 'The selected cards' })
  const toast = page.locator('.toast')
  const all = () => page.keyboard.press('ControlOrMeta+a')
  // one locked in place (Shift+click picks it without putting the cursor in it)
  await note('Pick locked e2e').locator('.card-head').click({ position: { x: 14, y: 8 } })
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.keyboard.press('ControlOrMeta+Shift+l')
  assert.ok(await until(async () => (await saved()).cards.some(c => c.locked)), 'locked')
  // Delete on it alone: it stays, and says why
  await page.keyboard.press('Delete')
  assert.ok(await until(async () => /locked in place, so it stays/.test(await toast.innerText())), await toast.innerText())
  assert.equal((await saved()).cards.length, 3)

  await all()
  assert.ok(await until(async () => (await picked()) === 2 && (await outlines().count()) === 1), `two cards and the drawing: ${await picked()}, ${await outlines().count()}`)
  assert.equal(await note('Pick locked e2e').evaluate(n => n.classList.contains('selected')), false, 'not the locked one')
  assert.match(await bar.innerText(), /2 cards, 1 drawing/)

  // nudged: all of it, one Undo
  const spots = async () => {
    const { cards, drawings } = await saved()
    return { cards: cards.filter(c => !c.locked).map(c => c.x).sort((a, b) => a - b), still: cards.find(c => c.locked).x, drawing: drawings[0].rect.x }
  }
  const was = await spots()
  const movedBy = async (dx, name) => {
    let now
    assert.ok(await until(async () => {
      now = await spots()
      return now.cards.every((x, i) => Math.abs(x - was.cards[i] - dx) < 0.6) && Math.abs(now.drawing - was.drawing - dx) < 0.6 && now.still === was.still
    }), `${name}: ${JSON.stringify({ was, now })}`)
  }
  await page.keyboard.press('ControlOrMeta+ArrowRight')
  await movedBy(20, 'nudged together')
  await undo()
  await movedBy(0, 'one Undo for the nudge')

  // dragged by a card inside the ring (its press is the card's): the drawing goes along, one Undo
  await page.keyboard.press('Escape')
  await page.keyboard.press('0') // (all of it on screen, to be taken hold of)
  await page.waitForTimeout(700)
  await all()
  const zoom = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a)
  const head = await note('Pick one e2e').locator('.card-head').boundingBox()
  await pen([head.x + 20, head.y + head.height / 2], [head.x + 20 + 60 * zoom, head.y + head.height / 2], [head.x + 20 + 90 * zoom, head.y + head.height / 2])
  const far = await until(async () => { const n = await spots(); return n.cards[0] - was.cards[0] > 40 && n })
  assert.ok(far, 'dragged')
  await movedBy(far.cards[0] - was.cards[0], 'dragged together')
  await undo()
  await movedBy(0, 'one Undo for the drag')

  // dragged by the drawing: the cards go along
  await all()
  assert.ok(await until(async () => (await outlines().count()) === 1))
  const line = await page.locator('[data-drawing]').first().boundingBox()
  const grab = [line.x + 1, line.y + line.height - 12]
  await pen(grab, [grab[0] + 40 * zoom, grab[1]], [grab[0] + 80 * zoom, grab[1]])
  const by = await until(async () => { const n = await spots(); return n.drawing - was.drawing > 40 && n })
  assert.ok(by, 'dragged by the drawing')
  await movedBy(by.drawing - was.drawing, 'the cards went along')
  await undo()
  await movedBy(0, 'one Undo for that too')

  // duplicated: both notes and the drawing, the copies picked, one Undo
  await all()
  await page.keyboard.press('ControlOrMeta+d')
  assert.ok(await until(async () => { const s = await saved(); return s.cards.length === 5 && s.drawings.length === 2 }), 'copied together')
  assert.ok(await until(async () => (await picked()) === 2 && (await outlines().count()) === 1), 'the copies are picked')
  await undo()
  assert.ok(await until(async () => { const s = await saved(); return s.cards.length === 3 && s.drawings.length === 1 }), 'one Undo for the copies')

  // Delete: one Undo brings it all back, picked as it was
  await all()
  await page.keyboard.press('Delete')
  assert.ok(await until(async () => { const s = await saved(); return s.cards.length === 1 && s.drawings.length === 0 }), 'all but the locked one gone')
  assert.match(await toast.innerText(), /2 cards and a drawing taken off the board/)
  await undo()
  assert.ok(await until(async () => { const s = await saved(); return s.cards.length === 3 && s.drawings.length === 1 }), 'one Undo brings all of it back')
  assert.ok(await until(async () => (await picked()) === 2 && (await outlines().count()) === 1), `picked again: ${await picked()}, ${await outlines().count()}`)

  // a locked card picked too (Shift): it stays, and the note says so
  await page.keyboard.down('Shift')
  await note('Pick locked e2e').locator('.card-head').click({ position: { x: 14, y: 8 } })
  await page.keyboard.up('Shift')
  assert.ok(await until(async () => (await picked()) === 3 && (await outlines().count()) === 1), 'Shift adds a card to both')
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.keyboard.press('Delete')
  assert.ok(await until(async () => /A locked card stayed/.test(await toast.innerText())), await toast.innerText())
  await undo()
  assert.ok(await until(async () => (await saved()).cards.length === 3 && (await saved()).drawings.length === 1))

  // a new sticky note is what's picked now: the drawing is let go, so Delete can't take it
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await picked()) === 0 && (await outlines().count()) === 0), 'one Esc lets go of both')
  await all()
  await page.keyboard.press('n')
  assert.ok(await until(async () => (await picked()) === 1 && (await outlines().count()) === 0), 'only the new note is picked')
  await undo()

  // in Focus: only the cards shown, and none of the drawings
  await page.keyboard.press('Escape')
  await note('Pick two e2e').locator('.card-head').click({ position: { x: 14, y: 8 } })
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.keyboard.press('Shift+Z')
  await page.locator('.is-aside-gone').first().waitFor({ state: 'attached' })
  await all()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('.react-flow__node.selected.is-aside-gone').count(), 0, 'none of the cards put out of sight')
  assert.equal(await outlines().count(), 0)
  await page.keyboard.press('Shift+Z')
  await page.locator('.is-aside-gone').first().waitFor({ state: 'detached' })
  await dropTestSpace('Select all e2e', [])
})

test('a box dragged out to select leaves the board where it is, at the edge of the window too', async () => {
  await spaceForTest('Box edge e2e')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Boxed e2e'] }] })
  await note('Boxed e2e').waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('0')
  await page.waitForTimeout(500)
  const view = () => page.evaluate(() => document.querySelector('.react-flow__viewport').style.transform)
  const was = await view()
  const { width, height } = page.viewportSize()
  const card = await note('Boxed e2e').boundingBox()
  const from = [card.x - 30, card.y - 30]
  await page.mouse.move(...from)
  await page.mouse.down()
  for (const to of [[width - 5, card.y + 40], [width - 60, card.y + 40], [width - 5, height - 5]]) {
    await page.mouse.move(...to, { steps: 10 })
    await page.waitForTimeout(250)
    assert.equal(await view(), was, 'the board stays put')
  }
  assert.ok(await until(async () => (await page.locator('.react-flow__node.selected').count()) === 1), 'the card is picked')
  await page.mouse.up()
  assert.equal(await view(), was)
  await dropTestSpace('Box edge e2e', [])
})

test("select all in a note takes its words; Esc lets them go, with the Comment button", async () => {
  await spaceForTest('Words e2e')
  await agent('act', { steps: [{ ref: 'Board', action: 'addSticky', args: ['Words to pick e2e'] }] })
  await note('Words to pick e2e').waitFor()
  await page.keyboard.press('Escape')
  await note('Words to pick e2e').locator('.card-body').click()
  await page.locator('.cm-editor.cm-focused').waitFor()
  await page.keyboard.press('ControlOrMeta+a')
  await page.locator('.select-comment').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.select-comment').waitFor({ state: 'detached' })
  await page.waitForTimeout(600) // (it looks again a little after the key is let go)
  assert.equal(await page.locator('.select-comment').count(), 0, 'the button stays gone')
  assert.equal(await page.evaluate(() => String(getSelection())), '', 'no words picked')
  // typing on the picked note adds to it: the words that were picked aren't typed over
  await page.keyboard.type('!')
  assert.ok(await until(async () => /Words to pick e2e!/.test(await note('Words to pick e2e').innerText())), await note('Words to pick e2e').innerText())
  await page.keyboard.press('Escape')
  await dropTestSpace('Words e2e', [])
})

test('the selection bar: Side by side puts the two picked cards in Focus, Esc brings everything back', async () => {
  await spaceForTest('Side by side e2e')
  const made = await agent('act', { steps: ['Left pick', 'Right pick', 'Third one'].map(n => ({ ref: 'Board', action: 'addSticky', args: [n] })) })
  assert.notEqual(made.output?.ok, false, JSON.stringify(made.output).slice(0, 300))
  await note('Third one').waitFor()
  await clearSelection()
  await page.keyboard.down('Shift')
  for (const n of ['Left pick', 'Right pick']) await note(n).locator('.card-head').click({ position: { x: 14, y: 8 } })
  await page.keyboard.up('Shift')
  await page.getByRole('toolbar', { name: 'The selected cards' }).getByRole('button', { name: 'Side by side' }).click()
  const bar = page.locator('.focus-bar[role=status]')
  assert.ok(await until(async () => (await bar.count()) === 1), 'in Focus')
  assert.ok(await until(async () => (await note('Third one').count()) === 0 || !(await note('Third one').isVisible())), 'the third card is put aside')
  assert.ok((await note('Left pick').isVisible()) && (await note('Right pick').isVisible()), 'both picked cards show')
  await page.keyboard.press('Escape')
  assert.ok(await until(async () => (await bar.count()) === 0 && (await note('Third one').isVisible())), 'everything back')
  await dropTestSpace('Side by side e2e', [])
})

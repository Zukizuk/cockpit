// The website's build step that fetches the newest release: it writes release.json when GitHub answers, keeps the
// committed version and downloads when GitHub doesn't, takes the changes from the repository's CHANGELOG.md when
// there is one, and fails the build only when told to.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../site/scripts/fetch-release.mjs', import.meta.url))

// Loaded before the script: a fetch that answers like GitHub (or fails) and writes down every URL asked for.
const STUB = `
import { appendFileSync } from 'node:fs'
globalThis.fetch = async (url) => {
  appendFileSync(process.env.STUB_LOG, String(url) + '\\n')
  if (process.env.STUB_MODE === 'down') throw new TypeError('fetch failed')
  if (String(url).startsWith('https://api.github.com/')) {
    return new Response(JSON.stringify({
      tag_name: 'v0.2.64',
      published_at: '2026-12-09T16:17:37Z',
      html_url: 'https://github.com/Zukizuk/cockpit/releases/tag/v0.2.64',
      assets: [{ name: 'Cockpit-Setup-0.2.64.exe' }, { name: 'Cockpit-0.2.64-mac-arm64.zip' }],
    }), { status: 200 })
  }
  return new Response('## 9 December 2026 (version 0.2.64)\\n\\n**New**\\n- A change. More.\\n', { status: 200 })
}
`

const LOCAL = '# What\'s new\n\n## Coming next\n\n**Fixed**\n- Not out yet.\n\n## 13 December 2026 (version 0.2.76)\n\n**Fixed**\n- Updates install. Really.\n\n## 9 December 2026 (version 0.2.64)\n\n**New**\n- A change. More.\n'

// local: the CHANGELOG.md text the script finds beside it, or null for none (a build without the repository).
function run(mode, extraEnv = {}, local = null) {
  const dir = mkdtempSync(join(tmpdir(), 'cockpit-fetch-release-'))
  const out = join(dir, 'release.json')
  const log = join(dir, 'calls.txt')
  const changelog = join(dir, 'CHANGELOG.md')
  if (local !== null) writeFileSync(changelog, local)
  const env = { ...process.env, SITE_RELEASE_OUT: out, SITE_CHANGELOG: changelog, STUB_LOG: log, STUB_MODE: mode, SITE_STRICT: '', GITHUB_TOKEN: '', ...extraEnv }
  const res = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(STUB)}`, SCRIPT], { env, encoding: 'utf8' })
  const result = {
    status: res.status,
    stderr: res.stderr,
    written: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null,
    calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
  }
  rmSync(dir, { recursive: true, force: true })
  return result
}

test('GitHub answers, no repository: release.json gets the release and the changelog from that release tag', () => {
  const r = run('up')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.written.version, '0.2.64')
  assert.equal(r.written.downloads.win[0].label, 'Installer')
  assert.deepEqual(r.written.changes, [{ version: '0.2.64', date: '2026-12-09', text: 'A change.' }])
  assert.deepEqual(r.calls, [
    'https://api.github.com/repos/Zukizuk/cockpit/releases/latest',
    'https://raw.githubusercontent.com/Zukizuk/cockpit/v0.2.64/CHANGELOG.md',
  ])
})

test('GitHub unreachable: the build goes on and release.json is left alone', () => {
  const r = run('down')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.written, null)
  assert.match(r.stderr, /stay as in release.json/)
})

test('GitHub answers, in the repository: the changes are the repository CHANGELOG, released sections only', () => {
  const r = run('up', {}, LOCAL)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.written.version, '0.2.64')
  assert.deepEqual(r.written.changes.map((c) => c.version), ['0.2.76', '0.2.64'])
  assert.equal(r.written.changes[0].text, 'Updates install.')
  assert.deepEqual(r.calls, ['https://api.github.com/repos/Zukizuk/cockpit/releases/latest'])
})

test('GitHub unreachable, in the repository: version and downloads stay, the changes are still current', () => {
  const r = run('down', {}, LOCAL)
  assert.equal(r.status, 0, r.stderr)
  const committed = JSON.parse(readFileSync(fileURLToPath(new URL('../site/src/release.json', import.meta.url)), 'utf8'))
  assert.equal(r.written.version, committed.version)
  assert.deepEqual(r.written.downloads, committed.downloads)
  assert.deepEqual(r.written.changes.map((c) => c.version), ['0.2.76', '0.2.64'])
})

test('GitHub unreachable with SITE_STRICT=1: the build fails', () => {
  const r = run('down', { SITE_STRICT: '1' })
  assert.equal(r.status, 1)
  assert.equal(r.written, null)
})

// The website's build step that fetches the newest release: it writes release.json when GitHub answers,
// leaves the committed one alone when GitHub doesn't, and fails the build then only when told to.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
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

function run(mode, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cockpit-fetch-release-'))
  const out = join(dir, 'release.json')
  const log = join(dir, 'calls.txt')
  const env = { ...process.env, SITE_RELEASE_OUT: out, STUB_LOG: log, STUB_MODE: mode, SITE_STRICT: '', GITHUB_TOKEN: '', ...extraEnv }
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

test('GitHub answers: release.json gets the release and the changelog from that release tag', () => {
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
  assert.match(r.stderr, /building with the release.json already here/)
})

test('GitHub unreachable with SITE_STRICT=1: the build fails', () => {
  const r = run('down', { SITE_STRICT: '1' })
  assert.equal(r.status, 1)
  assert.equal(r.written, null)
})

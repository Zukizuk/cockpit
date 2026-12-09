// The website's release data: which file each platform's buttons point at, and the three newest changes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { downloadsFrom, recentChanges, releaseFromGitHub } from '../site/src/release.ts'

const NAMES = [
  'Cockpit-0.2.64-linux-arm64.tar.gz',
  'Cockpit-0.2.64-linux-x64.tar.gz',
  'Cockpit-0.2.64-mac-arm64.zip',
  'Cockpit-0.2.64-mac-x64.zip',
  'Cockpit-0.2.64-win-x64.zip',
  'Cockpit-Setup-0.2.64.exe',
]
const url = (name) => `https://github.com/Zukizuk/cockpit/releases/download/v0.2.64/${name}`
const ALL = { label: 'See all downloads', ext: '', url: 'https://github.com/Zukizuk/cockpit/releases/latest' }

const CHANGELOG = `# What's new in Cockpit

Newest first. Each change is listed under New, Improved or Fixed.

## 9 December 2026 (version 0.2.64)

**New**
- Drag a tucked tab from the top of the board onto the board: the card comes out where you let it go. A click still brings it back as before.

**Improved**
- A card back from the shelf on its day comes onto the board where you're looking.

## 8 December 2026 (version 0.2.63)

**Improved**
- Trackers are an **extra** now, off unless you turn them on in \`Settings > Extras\`. Their list moved.

## 7 December 2026 (version 0.2.62)

**Fixed**
- See [the docs](https://example.com/docs) for what changed! More text here.

## 6 December 2026 (version 0.2.61)

**New**
- Something older.
`

test('each platform gets its two files, named for people', () => {
  assert.deepEqual(downloadsFrom('v0.2.64', NAMES), {
    mac: [
      { label: 'Apple silicon', ext: '.zip', url: url('Cockpit-0.2.64-mac-arm64.zip') },
      { label: 'Intel', ext: '.zip', url: url('Cockpit-0.2.64-mac-x64.zip') },
    ],
    win: [
      { label: 'Installer', ext: '.exe', url: url('Cockpit-Setup-0.2.64.exe') },
      { label: 'Portable', ext: '.zip', url: url('Cockpit-0.2.64-win-x64.zip') },
    ],
    linux: [
      { label: 'x64', ext: '.tar.gz', url: url('Cockpit-0.2.64-linux-x64.tar.gz') },
      { label: 'arm64', ext: '.tar.gz', url: url('Cockpit-0.2.64-linux-arm64.tar.gz') },
    ],
  })
})

test('a platform with no file in the release points at all downloads, not a 404', () => {
  const d = downloadsFrom('v0.2.64', NAMES.filter((n) => !n.includes('-mac-')))
  assert.deepEqual(d.mac, [ALL])
  assert.equal(d.win.length, 2)
})

test('a platform missing one of its files keeps the one it has', () => {
  const d = downloadsFrom('v0.2.64', NAMES.filter((n) => n !== 'Cockpit-0.2.64-mac-x64.zip'))
  assert.deepEqual(d.mac, [{ label: 'Apple silicon', ext: '.zip', url: url('Cockpit-0.2.64-mac-arm64.zip') }])
})

test('recent changes: the first bullet of each version, its first sentence, without Markdown', () => {
  assert.deepEqual(recentChanges(CHANGELOG), [
    { version: '0.2.64', date: '2026-12-09', text: 'Drag a tucked tab from the top of the board onto the board: the card comes out where you let it go.' },
    { version: '0.2.63', date: '2026-12-08', text: 'Trackers are an extra now, off unless you turn them on in Settings > Extras.' },
    { version: '0.2.62', date: '2026-12-07', text: 'See the docs for what changed!' },
  ])
  assert.equal(recentChanges(CHANGELOG, 4).length, 4)
  assert.deepEqual(recentChanges('nothing here'), [])
})

test('releaseFromGitHub puts the version, date, notes link, files and changes together', () => {
  const r = releaseFromGitHub({
    tag_name: 'v0.2.64',
    published_at: '2026-12-09T16:17:37Z',
    html_url: 'https://github.com/Zukizuk/cockpit/releases/tag/v0.2.64',
    assets: NAMES.map((name) => ({ name })),
  }, CHANGELOG)
  assert.equal(r.version, '0.2.64')
  assert.equal(r.date, '2026-12-09')
  assert.equal(r.notesUrl, 'https://github.com/Zukizuk/cockpit/releases/tag/v0.2.64')
  assert.equal(r.downloads.win[0].url, url('Cockpit-Setup-0.2.64.exe'))
  assert.equal(r.changes.length, 3)
})

test('releaseFromGitHub refuses anything that is not a release', () => {
  for (const bad of [null, 'v1', 42, {}, { tag_name: '' }, { tag_name: 7 }, { tag_name: 'v1"><b>' }, { message: 'API rate limit exceeded' }]) {
    assert.throws(() => releaseFromGitHub(bad, CHANGELOG), { message: 'not a release' })
  }
})

test('a release with no assets list still gives every platform a working link', () => {
  const r = releaseFromGitHub({ tag_name: 'v0.2.65', published_at: '2026-12-10T00:00:00Z', html_url: 'x' }, '')
  assert.equal(r.notesUrl, 'https://github.com/Zukizuk/cockpit/releases/latest')
  for (const p of ['mac', 'win', 'linux']) assert.deepEqual(r.downloads[p], [ALL])
  assert.deepEqual(r.changes, [])
})

test('underscores in names survive', () => {
  const md = '## 1 December 2026 (version 0.2.50)\n\n**New**\n- Set GITHUB_TOKEN and snake_case_name to go.\n'
  assert.equal(recentChanges(md)[0].text, 'Set GITHUB_TOKEN and snake_case_name to go.')
})

test("a notes link anywhere but this repo's release page falls back to all releases", () => {
  for (const html_url of [
    'https://evil.example/Zukizuk/cockpit/releases/tag/v0.2.64',
    'https://github.com/Zukizuk/cockpit-evil/releases/tag/v0.2.64',
    'https://github.com/Zukizuk/cockpit/releases/../../x',
    'https://github.com/Zukizuk/cockpit/releases/tag/v0.2.64"><b>',
    'javascript:alert(1)',
  ]) {
    const r = releaseFromGitHub({ tag_name: 'v0.2.64', published_at: '2026-12-09T00:00:00Z', html_url, assets: [] }, '')
    assert.equal(r.notesUrl, 'https://github.com/Zukizuk/cockpit/releases/latest', html_url)
  }
})

// Before each build: the newest release from GitHub, and the newest changes from the repository's own CHANGELOG.md
// (its dated sections only, so "Coming next" never shows), into src/release.json. Without the repository around it,
// the changelog comes from GitHub as it was at that release's tag.
// If GitHub can't be reached (offline, or the 60-an-hour limit on shared build machines), the version and downloads
// stay as committed and the build goes on (the page checks for a newer release in the browser), but the changes are
// still the repository's: they never lag behind because GitHub didn't answer.
// SITE_STRICT=1 makes a failed fetch fail the build instead. SITE_RELEASE_OUT writes somewhere else (the tests).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { recentChanges, releaseFromGitHub } from '../src/release.ts'

const COMMITTED = fileURLToPath(new URL('../src/release.json', import.meta.url))
const OUT = process.env.SITE_RELEASE_OUT || COMMITTED
const API = 'https://api.github.com/repos/Zukizuk/cockpit/releases/latest'
const LOCAL_CHANGELOG = process.env.SITE_CHANGELOG || fileURLToPath(new URL('../../CHANGELOG.md', import.meta.url))
const changelogAt = (tag) => `https://raw.githubusercontent.com/Zukizuk/cockpit/${tag}/CHANGELOG.md`

async function get(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'cockpit-site-build', ...headers }, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return res
}

const local = existsSync(LOCAL_CHANGELOG) ? readFileSync(LOCAL_CHANGELOG, 'utf8') : null
let info
try {
  const auth = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}
  const release = await get(API, { Accept: 'application/vnd.github+json', ...auth }).then((r) => r.json())
  // (checks the release first: the tag goes into the changelog's URL only once it's known to be vX.Y.Z)
  info = releaseFromGitHub(release, '')
  info.changes = recentChanges(local ?? (await get(changelogAt(`v${info.version}`)).then((r) => r.text())))
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err)
  if (process.env.SITE_STRICT === '1') {
    console.error(`Couldn't fetch the release: ${msg}`)
    process.exit(1)
  }
  console.warn(`Couldn't fetch the release (${msg}); the version and downloads stay as in release.json.`)
  if (local) {
    info = JSON.parse(readFileSync(existsSync(OUT) ? OUT : COMMITTED, 'utf8'))
    info.changes = recentChanges(local)
  }
}
if (info) {
  writeFileSync(OUT, JSON.stringify(info, null, 2) + '\n')
  console.log(`release.json: ${info.version} (${info.date}), ${info.changes.length} changes${local ? ' from CHANGELOG.md' : ''}`)
}

// Before each build: the newest release from GitHub, and CHANGELOG.md as it was at that release's tag (so the page
// never lists a change that isn't released yet), into src/release.json.
// If GitHub can't be reached (offline, or the 60-an-hour limit on shared build machines), the committed
// release.json stays and the build goes on; the page also checks for a newer release in the browser.
// SITE_STRICT=1 makes a failed fetch fail the build instead. SITE_RELEASE_OUT writes somewhere else (the tests).
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { recentChanges, releaseFromGitHub } from '../src/release.ts'

const OUT = process.env.SITE_RELEASE_OUT || fileURLToPath(new URL('../src/release.json', import.meta.url))
const API = 'https://api.github.com/repos/Zukizuk/cockpit/releases/latest'
const changelogAt = (tag) => `https://raw.githubusercontent.com/Zukizuk/cockpit/${tag}/CHANGELOG.md`

async function get(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'cockpit-site-build', ...headers }, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return res
}

try {
  const auth = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}
  const release = await get(API, { Accept: 'application/vnd.github+json', ...auth }).then((r) => r.json())
  // (checks the release first: the tag goes into the changelog's URL only once it's known to be vX.Y.Z)
  const info = releaseFromGitHub(release, '')
  const changelog = await get(changelogAt(`v${info.version}`)).then((r) => r.text())
  info.changes = recentChanges(changelog)
  writeFileSync(OUT, JSON.stringify(info, null, 2) + '\n')
  console.log(`release.json: ${info.version} (${info.date}), ${info.changes.length} changes`)
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err)
  if (process.env.SITE_STRICT === '1') {
    console.error(`Couldn't fetch the release: ${msg}`)
    process.exit(1)
  }
  console.warn(`Couldn't fetch the release (${msg}); building with the release.json already here.`)
}

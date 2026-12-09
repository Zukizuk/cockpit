// Before each build: the newest release and changelog from GitHub, into src/release.json.
// If GitHub can't be reached (offline, or the 60-an-hour limit on shared build machines), the committed
// release.json stays and the build goes on; the page also checks for a newer release in the browser.
// SITE_STRICT=1 makes a failed fetch fail the build instead.
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { releaseFromGitHub } from '../src/release.ts'

const OUT = fileURLToPath(new URL('../src/release.json', import.meta.url))
const API = 'https://api.github.com/repos/Zukizuk/cockpit/releases/latest'
const CHANGELOG = 'https://raw.githubusercontent.com/Zukizuk/cockpit/main/CHANGELOG.md'

async function get(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'cockpit-site-build', ...headers }, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return res
}

try {
  const auth = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}
  const [release, changelog] = await Promise.all([
    get(API, { Accept: 'application/vnd.github+json', ...auth }).then((r) => r.json()),
    get(CHANGELOG).then((r) => r.text()),
  ])
  const info = releaseFromGitHub(release, changelog)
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

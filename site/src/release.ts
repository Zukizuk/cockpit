// The newest release, as the website shows it: version, date, the files for each platform, and the
// three newest changes from CHANGELOG.md. Pure functions, so the build script and the browser share them.

export type Platform = 'mac' | 'win' | 'linux'
export interface Download { label: string; ext: string; url: string }
export interface Change { version: string; date: string; text: string }
export interface ReleaseInfo {
  version: string
  date: string // YYYY-MM-DD
  notesUrl: string
  downloads: Record<Platform, Download[]>
  changes: Change[]
}

const REPO = 'https://github.com/Zukizuk/cockpit'
const ALL_DOWNLOADS: Download = { label: 'See all downloads', ext: '', url: `${REPO}/releases/latest` }
const TAG = /^v(\d+\.\d+\.\d+)$/
const NOTES = /^https:\/\/github\.com\/Zukizuk\/cockpit\/releases\/tag\/v\d+\.\d+\.\d+$/

// Each platform's files, in the order the page lists them.
const FILES: Record<Platform, { label: string; ext: string; name: (v: string) => string }[]> = {
  mac: [
    { label: 'Apple silicon', ext: '.zip', name: (v) => `Cockpit-${v}-mac-arm64.zip` },
    { label: 'Intel', ext: '.zip', name: (v) => `Cockpit-${v}-mac-x64.zip` },
  ],
  win: [
    { label: 'Installer', ext: '.exe', name: (v) => `Cockpit-Setup-${v}.exe` },
    { label: 'Portable', ext: '.zip', name: (v) => `Cockpit-${v}-win-x64.zip` },
  ],
  linux: [
    { label: 'x64', ext: '.tar.gz', name: (v) => `Cockpit-${v}-linux-x64.tar.gz` },
    { label: 'arm64', ext: '.tar.gz', name: (v) => `Cockpit-${v}-linux-arm64.tar.gz` },
  ],
}

// The files a release has for each platform. A platform with none (a build can lag behind) points
// at the releases page, so no button leads to a 404.
export function downloadsFrom(tag: string, assetNames: string[]): Record<Platform, Download[]> {
  const version = TAG.exec(tag)?.[1] ?? ''
  const have = new Set(assetNames)
  const out = {} as Record<Platform, Download[]>
  for (const platform of Object.keys(FILES) as Platform[]) {
    const found = FILES[platform]
      .filter((f) => version && have.has(f.name(version)))
      .map((f) => ({ label: f.label, ext: f.ext, url: `${REPO}/releases/download/${tag}/${f.name(version)}` }))
    out[platform] = found.length ? found : [{ ...ALL_DOWNLOADS }]
  }
  return out
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const HEADING = /^## (\d{1,2}) ([A-Z][a-z]+) (\d{4}) \(version (\d+\.\d+\.\d+)\)\s*$/

const plain = (md: string) =>
  md
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // [text](url) -> text
    .replace(/(\*\*|\*|`)(.+?)\1/g, '$2') // **bold**, *em*, `code` (not _, which names like GITHUB_TOKEN use)
    .trim()

const firstSentence = (text: string) => /^(.+?[.!?])(\s|$)/.exec(text)?.[1] ?? text

// One line per version, newest first: the first bullet under its heading, cut to its first sentence.
export function recentChanges(changelog: string, count = 3): Change[] {
  const changes: Change[] = []
  let current: { version: string; date: string } | null = null
  for (const line of changelog.split(/\r?\n/)) {
    const h = HEADING.exec(line)
    if (h) {
      const month = MONTHS.indexOf(h[2]) + 1
      current = month ? { version: h[4], date: `${h[3]}-${String(month).padStart(2, '0')}-${h[1].padStart(2, '0')}` } : null
      continue
    }
    if (current && line.startsWith('- ')) {
      changes.push({ ...current, text: firstSentence(plain(line.slice(2))) })
      current = null
      if (changes.length === count) break
    }
  }
  return changes
}

// GitHub's "latest release" JSON plus CHANGELOG.md, checked, as the page needs it.
export function releaseFromGitHub(json: unknown, changelog: string): ReleaseInfo {
  const r = json as { tag_name?: unknown; published_at?: unknown; html_url?: unknown; assets?: unknown } | null
  if (!r || typeof r !== 'object' || typeof r.tag_name !== 'string' || !TAG.test(r.tag_name)) throw new Error('not a release')
  const tag = r.tag_name
  const names = Array.isArray(r.assets)
    ? r.assets.map((a: { name?: unknown }) => a?.name).filter((n): n is string => typeof n === 'string')
    : []
  const published = typeof r.published_at === 'string' ? r.published_at.slice(0, 10) : ''
  const notesUrl = typeof r.html_url === 'string' && NOTES.test(r.html_url) ? r.html_url : `${REPO}/releases/latest`
  return {
    version: tag.slice(1),
    date: /^\d{4}-\d{2}-\d{2}$/.test(published) ? published : '',
    notesUrl,
    downloads: downloadsFrom(tag, names),
    changes: recentChanges(changelog),
  }
}

// Whether version a (like "0.2.65") is newer than b. Anything that isn't a version is never newer.
export function isNewer(a: unknown, b: unknown): boolean {
  const VERSION = /^\d+\.\d+\.\d+$/
  if (typeof a !== 'string' || typeof b !== 'string' || !VERSION.test(a) || !VERSION.test(b)) return false
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i]
  return false
}

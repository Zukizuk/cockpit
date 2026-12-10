// What's new: CHANGELOG.md as versions (newest first), each with its New / Improved / Fixed, for the What's new dialog.
//   - the installed version's own CHANGELOG.md gives every version up to it
//   - when an update is waiting, the CHANGELOG.md at that release's tag (on GitHub, kept once read) gives what it
//     brings, so you can see what an update does before you install it
import fs from 'node:fs'
import path from 'node:path'
import { CHANGELOG, DATA_DIR, VERSION, writeFileAtomic } from './config.js'
import { compareVersions, repoPath, status } from './updates.js'

const KINDS = { new: 'New', improved: 'Improved', fixed: 'Fixed' }

/** The changelog as releases: [{ title, version, date, groups: [{ kind, items }], notes }]. "Coming next" is left out. */
export function parseChangelog(md) {
  const out = []
  let rel = null
  let group = null
  for (const raw of String(md || '').split(/\r?\n/)) {
    const line = raw.trimEnd()
    const head = /^##\s+(.+)$/.exec(line)
    if (head) {
      const title = head[1].trim()
      group = null
      rel = /^coming next/i.test(title) ? null : { title, version: /\bversion\s+v?(\d+\.\d+\.\d+)/i.exec(title)?.[1] || '', date: title.replace(/\s*\(version[^)]*\)\s*$/i, '').trim(), groups: [], notes: [] }
      if (rel) out.push(rel)
      continue
    }
    if (!rel) continue
    const kind = /^\*\*(New|Improved|Fixed)\*\*:?$/i.exec(line.trim())?.[1]
    if (kind) {
      group = { kind: kind.toLowerCase(), items: [] }
      rel.groups.push(group)
      continue
    }
    const item = /^\s*[-*]\s+(.+)$/.exec(line)
    if (item) {
      if (group) group.items.push(item[1].trim())
      else rel.notes.push(item[1].trim())
      continue
    }
    // a line that carries on the item above (wrapped by hand)
    if (line.trim() && /^\s{2,}\S/.test(line)) {
      const last = group?.items.length ? group.items : rel.notes
      if (last.length) last[last.length - 1] += ` ${line.trim()}`
      continue
    }
    if (line.trim() && !group) rel.notes.push(line.trim())
  }
  return out.filter(r => r.groups.some(g => g.items.length) || r.notes.length)
}

const cacheFile = version => path.join(DATA_DIR, 'updates', `CHANGELOG-${version}.md`)

/** The CHANGELOG.md of a release not installed yet: read once from GitHub (at its tag), then kept. */
async function changelogOf(version, get = fetch) {
  const file = cacheFile(version)
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {}
  const repo = repoPath()
  if (!repo) return ''
  const r = await get(`https://raw.githubusercontent.com/${repo}/v${version}/CHANGELOG.md`, { headers: { 'User-Agent': 'Cockpit' }, signal: AbortSignal.timeout(10_000) })
  if (!r.ok) throw new Error(`GitHub said ${r.status}`)
  const md = await r.text()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeFileAtomic(file, md)
  return md
}

/** Every version, newest first; the ones an update would bring (not installed yet) marked ahead. */
export async function whatsNew(cfg, { get = fetch } = {}) {
  let local = []
  try {
    local = parseChangelog(fs.readFileSync(CHANGELOG, 'utf8'))
  } catch {}
  const st = status(cfg)
  const latest = st.available ? st.latest : null
  let ahead = []
  let aheadError = ''
  if (latest?.version) {
    try {
      ahead = parseChangelog(await changelogOf(latest.version, get))
        .filter(r => r.version && compareVersions(r.version, VERSION) > 0)
        .map(r => ({ ...r, ahead: true }))
    } catch (e) {
      aheadError = e.message
    }
  }
  return {
    current: VERSION,
    latest: latest ? { version: latest.version, page: latest.page } : null,
    ...(aheadError ? { aheadError } : {}),
    kinds: KINDS,
    versions: [...ahead, ...local],
  }
}

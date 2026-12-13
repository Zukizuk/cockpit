// The full changelog page: CHANGELOG.md's released versions as HTML. Pure functions, so the build and the tests
// share them. Only the Markdown CHANGELOG.md uses is understood: "## date (version x)" headings, **New** /
// **Improved** / **Fixed** labels, "- " items with "  - " items under them, and **bold**, `code` and [links](url).
import { MONTHS } from './release.ts'
import { esc } from './render.ts'

export interface Item { text: string; sub: string[] }
export interface Group { label: string; items: Item[] }
export interface Entry { date: string; version: string; note: string; groups: Group[] }

const HEADING = /^## (\d{1,2}) ([A-Z][a-z]+) (\d{4})(?: \((.+)\))?\s*$/
const LABEL = /^\*\*([A-Z][A-Za-z ]+)\*\*\s*$/

// Every dated section, newest first as the file has them. "Coming next" (not released) is left out.
export function parseChangelog(md: string): Entry[] {
  const entries: Entry[] = []
  let entry: Entry | null = null
  let group: Group | null = null
  for (const line of md.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      const h = HEADING.exec(line)
      const month = h ? MONTHS.indexOf(h[2]) + 1 : 0
      if (!h || !month) { entry = null; continue }
      const paren = h[4] ?? ''
      const v = /^version (\d+\.\d+\.\d+)$/.exec(paren)
      entry = { date: `${h[3]}-${String(month).padStart(2, '0')}-${h[1].padStart(2, '0')}`, version: v?.[1] ?? '', note: v ? '' : paren, groups: [] }
      entries.push(entry)
      group = null
      continue
    }
    if (!entry) continue
    const label = LABEL.exec(line)
    if (label) { group = { label: label[1], items: [] }; entry.groups.push(group); continue }
    const sub = /^ {2,}- (.+)$/.exec(line)
    const top = /^- (.+)$/.exec(line)
    if (!sub && !top) continue
    if (!group) { group = { label: '', items: [] }; entry.groups.push(group) }
    if (top) group.items.push({ text: top[1].trim(), sub: [] })
    else if (sub) {
      const last = group.items.at(-1)
      if (last) last.sub.push(sub[1].trim())
      else group.items.push({ text: sub[1].trim(), sub: [] })
    }
  }
  return entries.filter((e) => e.groups.some((g) => g.items.length))
}

// **bold**, `code` and [text](https://…), on text that is escaped first. A link that isn't http(s) stays text.
export function inline(md: string): string {
  const codes: string[] = []
  let s = md.replace(/`([^`]+)`/g, (_, c: string) => `\u0000${codes.push(c) - 1}\u0000`)
  s = esc(s)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, text: string, url: string) => `<a href="${url}">${text}</a>`)
  s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => `<code>${esc(codes[Number(i)])}</code>`)
}

const longDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

const itemHtml = (it: Item) =>
  `<li>${inline(it.text)}${it.sub.length ? `<ul>${it.sub.map((s) => `<li>${inline(s)}</li>`).join('')}</ul>` : ''}</li>`

export const entryId = (e: Entry) => (e.version ? `v${e.version}` : `d${e.date}${e.note ? `-${e.note.toLowerCase().replace(/[^a-z]+/g, '-')}` : ''}`)

export function changelogHtml(entries: Entry[]): string {
  return entries
    .map((e) => {
      const title = e.version ? `Version ${esc(e.version)}` : esc(longDate(e.date))
      const sub = e.version ? esc(longDate(e.date)) : esc(e.note)
      const groups = e.groups
        .filter((g) => g.items.length)
        .map((g) => `${g.label ? `<h3 class="cl-${esc(g.label.toLowerCase().replace(/\s+/g, '-'))}">${esc(g.label)}</h3>` : ''}<ul>${g.items.map(itemHtml).join('')}</ul>`)
        .join('')
      return `<article class="cl-entry" id="${esc(entryId(e))}"><header><h2><a href="#${esc(entryId(e))}">${title}</a></h2>${sub ? `<p>${sub}</p>` : ''}</header><div class="cl-body">${groups}</div></article>`
    })
    .join('\n')
}

const OPEN = '<!--changelog-->'
const CLOSE = '<!--/changelog-->'

// Fills changelog.html's marker. Throws when it is missing, so a broken page fails the build.
export function fillChangelog(html: string, md: string | null): string {
  const start = html.indexOf(OPEN)
  const end = html.indexOf(CLOSE, start)
  if (start < 0 || end < 0) throw new Error(`changelog.html: missing marker ${OPEN}…${CLOSE}`)
  const entries = md ? parseChangelog(md) : []
  const body = entries.length
    ? changelogHtml(entries)
    : '<p class="cl-none">The changelog is on <a href="https://github.com/Zukizuk/cockpit/blob/main/CHANGELOG.md">GitHub</a>.</p>'
  return html.slice(0, start + OPEN.length) + body + html.slice(end)
}

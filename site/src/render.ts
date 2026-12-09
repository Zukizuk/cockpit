// Markup for the release data. The build fills index.html's markers with it (so the page works without
// JavaScript), and the browser reuses it when GitHub has a newer release than the build.
import type { Change, Download, Platform, ReleaseInfo } from './release.ts'

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c])

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const parts = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return m ? { day: Number(m[3]), month: MONTHS[Number(m[2]) - 1] ?? '', year: m[1] } : null
}
const longDate = (iso: string) => { const p = parts(iso); return p?.month ? `${p.day} ${p.month} ${p.year}` : '' }
const shortDate = (iso: string) => { const p = parts(iso); return p?.month ? `${p.day} ${p.month.slice(0, 3)}` : '' }

export const filesHtml = (list: Download[]) =>
  list.map((d) => `<a href="${esc(d.url)}" data-label="${esc(d.label)}">${esc(d.label)}${d.ext ? ` <small>${esc(d.ext)}</small>` : ''}</a>`).join('')

export const changesHtml = (changes: Change[]) =>
  changes.map((c) => `<article><div class="v"><b>${esc(c.version)}</b><span>${esc(shortDate(c.date))}</span></div><p>${esc(c.text)}</p></article>`).join('\n')

export const heroMetaHtml = (r: ReleaseInfo) => {
  const date = longDate(r.date)
  return `Version ${esc(r.version)}${date ? `, ${date}` : ''}. <a href="${esc(r.notesUrl)}">Release notes</a>`
}

type Marker = { name: string; open: string; close: string; html: (r: ReleaseInfo) => string }
const marker = (name: string, html: (r: ReleaseInfo) => string): Marker => ({ name, open: `<!--release:${name}-->`, close: `<!--/release:${name}-->`, html })
const files = (p: Platform) => marker(`files-${p}`, (r) => filesHtml(r.downloads[p]))

export const MARKERS: Marker[] = [
  marker('hero-meta', heroMetaHtml),
  marker('version', (r) => esc(r.version)),
  files('mac'),
  files('win'),
  files('linux'),
  marker('changes', (r) => changesHtml(r.changes)),
]

// Replaces what's between each pair of markers, keeping the markers. Throws when one is missing.
export function fillPage(html: string, r: ReleaseInfo): string {
  let out = html
  for (const m of MARKERS) {
    const start = out.indexOf(m.open)
    const end = out.indexOf(m.close, start)
    if (start < 0 || end < 0) throw new Error(`index.html: missing marker ${m.open}…${m.close}`)
    out = out.slice(0, start + m.open.length) + m.html(r) + out.slice(end)
  }
  return out
}

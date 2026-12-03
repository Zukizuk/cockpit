// What a shown card says, as plain text, for an agent reading it on the board (board_act read): a Word file, a
// workbook, a deck, a saved article or a page, which an agent's own tools often can't open (Claude Code's Read refuses
// binary files). The eval of 2 Dec 2026: a contract on the board that Claude couldn't read, though Cockpit showed it.
import { readOffice } from './office.js'
import { readShown } from './shown.js'

export const MAX_CHARS = 20_000

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** HTML to readable text: blocks on their own lines, list items as "- ", table cells split by " | ", no tags. */
export function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/?(p|div|section|article|header|footer|h[1-6]|tr|table|ul|ol|blockquote|pre|figure|figcaption)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
        return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : m
      }
      return ENTITIES[e.toLowerCase()] ?? m
    })
    .replace(/[ \t]+\|\s*$/gm, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const clip = text => (text.length > MAX_CHARS ? { text: `${text.slice(0, MAX_CHARS)}…`, truncated: true } : { text, truncated: false })

/** { text, truncated } for a shown entry, or { text: '', note } when there's no text to give (and why). */
export async function shownText(id) {
  const r = readShown(id)
  const e = r.entry
  if (e.format === 'link') return { text: '', note: e.readError ? `The page couldn't be read (${e.readError}).` : 'Only the link is kept.' }
  if (!r.exists) return { text: '', note: 'The file is gone from disk.' }
  if (e.format === 'docx') {
    const o = await readOffice(e)
    if (o.previewError) return { text: '', note: o.previewError }
    return clip(htmlToText(o.html ?? ''))
  }
  if (e.format === 'sheet') {
    const first = await readOffice(e)
    if (first.previewError) return { text: '', note: first.previewError }
    const parts = []
    let size = 0
    for (let i = 0; i < first.sheets.length && size < MAX_CHARS; i++) {
      const o = i === 0 ? first : await readOffice(e, { sheet: i })
      const s = o.sheets[i]
      const rows = (s.rows || []).map(row => row.join('\t').replace(/\t+$/, '')).filter(Boolean)
      const more = s.total > rows.length ? ` (first ${rows.length} of ${s.total} rows)` : ''
      const part = `## Sheet "${s.name}"${more}\n${rows.join('\n')}`
      parts.push(part)
      size += part.length
    }
    return clip(parts.join('\n\n'))
  }
  if (e.format === 'slides') {
    const o = await readOffice(e)
    if (o.previewError) return { text: '', note: o.previewError }
    return clip((o.slides || []).map(s => `## Slide ${s.n}\n${s.lines.join('\n')}`).join('\n\n'))
  }
  if (e.format === 'html' || (e.format === 'article' && /<[a-z][\s\S]*>/i.test(r.text || ''))) {
    const fs = await import('node:fs')
    return clip(htmlToText(r.text ?? fs.readFileSync(e.path, 'utf8')))
  }
  if (typeof r.text === 'string') return clip(r.text)
  if (e.format === 'pdf') return { text: '', note: 'A PDF: read the file by its path with your own tools.' }
  if (e.format === 'image') return { text: '', note: 'A picture: read() on its card brings the picture itself.' }
  return { text: '', note: "There's no text to read in this kind of file." }
}

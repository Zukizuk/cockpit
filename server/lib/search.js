// Ctrl+K's "Inside": words found in the text of notes and of kept files and pages (not only their titles), each with
// the line it's in. Text is read once per change of a file and kept in memory; files over 2 MB, and kinds with no text
// of their own here (a PDF, a picture), are left out. Every word must be there, in any order.
import fs from 'node:fs'
import * as notes from './notes.js'
import * as shown from './shown.js'

const MAX = 2 * 1024 * 1024
const cache = new Map() // abs path -> { mtime, text }
const LIMIT = 20

const plain = html =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")

function textOf(abs, html) {
  let st
  try {
    st = fs.statSync(abs)
  } catch {
    return ''
  }
  if (st.size > MAX) return ''
  const k = cache.get(abs)
  if (k && k.mtime === st.mtimeMs) return k.text
  let text = ''
  try {
    text = fs.readFileSync(abs, 'utf8')
    if (html) text = plain(text)
  } catch {}
  text = text.replace(/\s+/g, ' ')
  cache.set(abs, { mtime: st.mtimeMs, text })
  if (cache.size > 3000) cache.delete(cache.keys().next().value)
  return text
}

/** The bit round the first word found: a short line to show under the title. */
export function snippetOf(text, words) {
  const low = text.toLowerCase()
  const at = Math.max(0, low.indexOf(words[0]))
  const from = Math.max(0, at - 50)
  const to = Math.min(text.length, at + words[0].length + 70)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).trim()}${to < text.length ? '…' : ''}`
}

const hasAll = (text, words) => {
  const low = text.toLowerCase()
  return words.every(w => low.includes(w))
}

/** Notes and kept things whose text holds every word of q (2 letters or more each), newest first, 20 at most. */
export function searchInside(cfg, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(w => w.length >= 2).slice(0, 6)
  if (!words.length || words.join('').length < 3) return []
  const out = []
  const root = notes.notesRoot(cfg)
  for (const n of notes.listNotes(cfg)) {
    if (out.length >= LIMIT) break
    const text = textOf(`${root}/${n.path}`, false)
    if (text && hasAll(text, words)) out.push({ type: 'note', ref: n.path, title: n.title, snippet: snippetOf(text, words), mtime: n.mtime })
  }
  for (const e of shown.listShown()) {
    if (out.length >= LIMIT * 2) break
    if (e.kind === 'link' && e.format === 'link') continue
    const html = e.format === 'article' || e.format === 'html'
    if (!html && !['markdown', 'code', 'text', 'csv', 'json', 'diff', 'mermaid'].includes(e.format)) continue
    const text = e.path ? textOf(e.path, html) : ''
    if (text && hasAll(text, words)) out.push({ type: 'item', ref: e.id, title: e.title, snippet: snippetOf(text, words), mtime: Date.parse(e.shownAt || e.createdAt) || 0 })
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, LIMIT)
}

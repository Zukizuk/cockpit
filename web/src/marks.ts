// Passages Claude marks in a document (a Word file, an article, markdown): found in the words as they are drawn and
// lit up with the browser's own highlights (CSS.highlights: nothing in the page is rewritten, so nothing it does breaks),
// and a walk-through that goes from one to the next with its note. The same document open twice (its card and full
// screen) is marked in both, and both follow one walk-through.
import { useSyncExternalStore } from 'react'

export type Mark = { text: string; note?: string }

/** Lower case, one space between words, plain quotes and dashes: what's compared, so a passage copied from read()
 * matches the drawn words whatever their spacing or typography. */
const plain = (c: string) =>
  /[‘’‚′]/.test(c) ? "'" : /[“”„″]/.test(c) ? '"' : /[‐-―−]/.test(c) ? '-' : c.toLowerCase()
const plainText = (s: string) => [...s.replace(/\s+/g, ' ').trim()].map(plain).join('')

/** Where each passage lies in `root`'s words (null: not there). Text inside [data-no-marks] is left out. */
export function findPassages(root: HTMLElement, passages: string[]): (Range | null)[] {
  let text = ''
  const at: [Text, number][] = []
  let space = true
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.parentElement?.closest('[data-no-marks], script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const s = n.data
    for (let i = 0; i < s.length; i++) {
      if (/\s/.test(s[i])) {
        if (space) continue
        space = true
        text += ' '
      } else {
        space = false
        text += plain(s[i])
      }
      at.push([n, i])
    }
    // (two blocks of words with nothing between them in the page still read as two words)
    if (!space && s.length) {
      space = true
      text += ' '
      at.push([n, s.length])
    }
  }
  const rangeOf = (s: number, e: number) => {
    const r = document.createRange()
    const [sn, so] = at[s]
    const [en, eo] = at[e - 1]
    r.setStart(sn, Math.min(so, sn.length))
    r.setEnd(en, Math.min(eo + 1, en.length))
    return r
  }
  return passages.map(p => {
    const want = plainText(p)
    if (!want) return null
    let s = text.indexOf(want)
    if (s >= 0) return rangeOf(s, s + want.length)
    // nearly the same (a word changed in the middle, a footnote mark): its start and its end, close together
    if (want.length < 60) return null
    const head = want.slice(0, 40)
    const tail = want.slice(-40)
    s = text.indexOf(head)
    if (s < 0) return null
    const e = text.indexOf(tail, s + head.length)
    return e >= 0 && e + tail.length - s < want.length * 1.5 ? rangeOf(s, e + tail.length) : null
  })
}

// ---- what's lit up, from every document open (each view keeps its own ranges) ------------------------------------
const lit = new Map<string, Range[]>()
const now = new Map<string, Range>()
const canHighlight = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'
const redraw = () => {
  if (!canHighlight()) return
  CSS.highlights.set('cockpit-mark', new Highlight(...[...lit.values()].flat()))
  CSS.highlights.set('cockpit-mark-now', new Highlight(...now.values()))
}
export function lightUp(view: string, ranges: Range[], current: Range | null) {
  if (ranges.length) lit.set(view, ranges)
  else lit.delete(view)
  if (current) now.set(view, current)
  else now.delete(view)
  redraw()
}

// ---- how many passages each document's open views found (for Claude: which it should copy again) -----------------
const found = new Map<string, { at: number; missing: string[]; count: number }>()
export const reportFound = (id: string, count: number, missing: string[]) => found.set(id, { at: Date.now(), count, missing })
export const foundIn = (id: string, since: number) => {
  const f = found.get(id)
  return f && f.at >= since ? f : undefined
}

// ---- the walk-through: which passage of which document is being shown ----------------------------------------------
const walks = new Map<string, number>()
const listeners = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  for (const l of listeners) l()
}
/** Starts (at 0), moves or (null) ends the walk-through of a document. */
export function walkTo(id: string, at: number | null) {
  if (at === null) walks.delete(id)
  else walks.set(id, at)
  changed()
}
export const walkOf = (id: string) => walks.get(id)
export function useWalk(id: string): number | undefined {
  useSyncExternalStore(
    l => (listeners.add(l), () => listeners.delete(l)),
    () => version,
  )
  return walks.get(id)
}

// Passages Claude marks in a document (a Word file, an article, markdown, a PDF, code, a note): found in the words as they are drawn and
// lit up with the browser's own highlights (CSS.highlights: nothing in the page is rewritten, so nothing it does breaks),
// and a walk-through that goes from one to the next with its note. The same document open twice (its card and full
// screen) is marked in both, and both follow one walk-through.
import { useSyncExternalStore } from 'react'

/** kind risk: a passage to watch out for (a clause that costs, a deadline, a catch), lit up in its own colour and
 *  named Risk in the walk-through; with none, a key point. */
export type Mark = { text: string; note?: string; kind?: 'risk'; label?: string }

/** Lower case, one space between words, plain quotes and dashes, and no * or ` (Markdown's bold and code, which a
 * note's or a markdown file's words drawn don't show): what's compared, so a passage copied from read() matches the
 * drawn words whatever their spacing or typography. */
const plain = (c: string) =>
  c === '*' || c === '`' ? '' : /[‘’‚′]/.test(c) ? "'" : /[“”„″]/.test(c) ? '"' : /[‐-―−]/.test(c) ? '-' : c.toLowerCase()
/** A passage as Markdown (from a note's or a markdown file's read()): its links' words, no heading or list marks. */
const unMarkdown = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(#{1,6}|[-+*]|\d+[.)]|>)[ \t]+/gm, '')
const plainText = (s: string) => [...s].map(plain).join('').replace(/\s+/g, ' ').trim()
/** Elements that sit within a line of words (a word in bold, a link, a piece of highlighted code). */
const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DATA', 'DEL', 'DFN', 'EM', 'FONT', 'I', 'INS', 'KBD', 'LABEL', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR'])
/** The block a piece of text is in (its paragraph, list item, cell, line of code…). */
const blockOf = (t: Text) => {
  let e = t.parentElement
  while (e && INLINE.has(e.tagName)) e = e.parentElement
  return e
}

/** Where each passage lies in `root`'s words (null: not there). Text inside [data-no-marks] is left out. */
/** Each passage's place in the words drawn (the first, if it's there more than once: `times` gets how many). */
export function findPassages(root: HTMLElement, passages: string[], times?: number[]): (Range | null)[] {
  let text = ''
  const at: [Text, number][] = []
  let space = true
  let last: Text | null = null
  let lastBlock: Element | null = null
  // (two blocks of words, or two lines either side of a <br>, with nothing between them in the page still read as two
  // words; pieces of one line, as highlighted code is drawn, read as they are: "0" and "; i" are "0; i")
  const gap = () => {
    if (space || !last) return
    space = true
    text += ' '
    at.push([last, last.length])
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: n =>
      n.nodeType === Node.TEXT_NODE
        ? NodeFilter.FILTER_ACCEPT
        : (n as Element).matches('[data-no-marks], script, style')
          ? NodeFilter.FILTER_REJECT
          : (n as Element).tagName === 'BR'
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_SKIP,
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType !== Node.TEXT_NODE) {
      gap()
      continue
    }
    const t = n as Text
    const block = blockOf(t)
    if (block !== lastBlock) gap()
    const s = t.data
    for (let i = 0; i < s.length; i++) {
      if (/\s/.test(s[i])) {
        if (space) continue
        space = true
        text += ' '
      } else {
        const c = plain(s[i])
        if (!c) continue
        space = false
        text += c
      }
      at.push([t, i])
    }
    if (s.length) {
      last = t
      lastBlock = block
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
  const find = (want: string) => {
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
  }
  // the words with no spaces at all: a PDF's line comes in pieces, with or without a space where they meet
  let dense = ''
  const denseAt: number[] = []
  for (let i = 0; i < text.length; i++)
    if (text[i] !== ' ') {
      dense += text[i]
      denseAt.push(i)
    }
  const findDense = (want: string) => {
    const w = want.replace(/ /g, '')
    if (w.length < 3) return null
    const s = dense.indexOf(w)
    return s >= 0 ? rangeOf(denseAt[s], denseAt[s + w.length - 1] + 1) : null
  }
  // as given; else as Markdown's words drawn (a passage copied from a note's read(), its list marks and links); else a
  // line of a CSV file as its cells are drawn (one cell after another, no commas)
  const asCells = (p: string) => (/[,;\t]/.test(p) ? find(plainText(p.replace(/\s*[,;\t]\s*/g, ' '))) : null)
  const count = (want: string) => {
    let n = 0
    for (let s = want ? text.indexOf(want) : -1; s >= 0; s = text.indexOf(want, s + want.length)) n++
    return n
  }
  return passages.map((p, i) => {
    const r = find(plainText(p)) ?? find(plainText(unMarkdown(p))) ?? asCells(p) ?? findDense(plainText(p))
    if (times) times[i] = r ? Math.max(1, count(plainText(p))) : 0
    return r
  })
}

// ---- what's lit up, from every document open (each view keeps its own ranges) ------------------------------------
const lit = new Map<string, Range[]>()
const risky = new Map<string, Range[]>()
const now = new Map<string, Range>()
const nowRisk = new Map<string, Range>()
const canHighlight = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'
const redraw = () => {
  if (!canHighlight()) return
  CSS.highlights.set('cockpit-mark', new Highlight(...[...lit.values()].flat()))
  CSS.highlights.set('cockpit-mark-risk', new Highlight(...[...risky.values()].flat()))
  CSS.highlights.set('cockpit-mark-now', new Highlight(...now.values()))
  CSS.highlights.set('cockpit-mark-risk-now', new Highlight(...nowRisk.values()))
}
/** What one view of a document lights up: its key points, its risks (in their own colour) and the one shown now. */
export function lightUp(view: string, ranges: Range[], current: Range | null, risks: Range[] = []) {
  if (ranges.length) lit.set(view, ranges)
  else lit.delete(view)
  if (risks.length) risky.set(view, risks)
  else risky.delete(view)
  now.delete(view)
  nowRisk.delete(view)
  if (current) (risks.includes(current) ? nowRisk : now).set(view, current)
  redraw()
}

// ---- how many passages each document's open views found (for Claude: which it should copy again) -----------------
// (by the passages looked for: a card still drawn with the marks before can report after the new ones were asked for)
// (repeats: passages there more than once, the first lit, with how many times)
const found = new Map<string, { at: number; missing: string[]; count: number; of: string; repeats: { text: string; times: number }[] }>()
const passagesKey = (texts: string[]) => texts.join('\u0000')
export const reportFound = (id: string, count: number, missing: string[], of: string[], repeats: { text: string; times: number }[] = []) => found.set(id, { at: Date.now(), count, missing, of: passagesKey(of), repeats })
export const foundIn = (id: string, since: number, of: string[]) => {
  const f = found.get(id)
  return f && f.at >= since && f.of === passagesKey(of) ? f : undefined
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
/** The documents a walk-through opened full screen: its Done closes full screen again (one opened by hand stays). */
export const openedForWalk = new Set<string>()
export function useWalk(id: string): number | undefined {
  useSyncExternalStore(
    l => (listeners.add(l), () => listeners.delete(l)),
    () => version,
  )
  return walks.get(id)
}

// ---- reading a walk-through aloud: each passage, then its note, in the tour's voice, and on to the next -------------
let reading = false
const readers = new Set<() => void>()
/** Read aloud on or off (for every walk-through this run; a tour's walk-through starts it when the tour speaks). */
export function setReadAloud(on: boolean) {
  if (reading === on) return
  reading = on
  for (const l of readers) l()
}
export const readAloudOn = () => reading
export function useReadAloud(): boolean {
  return useSyncExternalStore(
    l => (readers.add(l), () => readers.delete(l)),
    () => reading,
  )
}

// Find in what's shown full screen (Ctrl+F in the reader): the matches are lit in the text, the one you're on
// brighter and scrolled to. Enter goes to the next, Shift+Enter the one before, Esc closes it (the reader stays open).
// The text is searched as it reads, across links and bold within a sentence, case and accents not mattering.
// The browser's own find would search the whole window (the board behind too), and a page that loads later wasn't
// in it; this one looks again when the text changes.
import { useEffect, useRef, useState, type RefObject } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { IconButton } from '../cards/CardShell'

/** A letter as it's compared: lower case, no accent (é finds e). One character in, one out, so offsets stay put. */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const foldChar = (c: string) => {
  const f = fold(c)
  return f.length === 1 ? f : c.toLowerCase().length === 1 ? c.toLowerCase() : c
}

type Hl = { set: (name: string, h: unknown) => void; delete: (name: string) => void }
const highlights = (): Hl | null => (typeof CSS !== 'undefined' && 'highlights' in CSS ? ((CSS as any).highlights as Hl) : null)
const Highlight = (globalThis as any).Highlight as (new (...r: Range[]) => unknown) | undefined

/** Every place the words are found under root, as ranges (a match may run over several pieces of text). */
export function findRanges(root: HTMLElement, query: string, max = 2000): Range[] {
  const q = [...query.trim()].map(foldChar).join('')
  if (!q) return []
  const nodes: Text[] = []
  const starts: number[] = []
  let text = ''
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => {
      const p = n.parentElement
      if (!p || p.closest('script, style, noscript, .reader-find, [aria-hidden="true"]')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text
    nodes.push(t)
    starts.push(text.length)
    // (per character, so an offset in the folded text is the same offset in the node)
    for (const c of t.data) text += c.length === 1 ? foldChar(c) : c
  }
  // where in the nodes an offset in the joined text falls
  const at = (off: number, end: boolean) => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] < off || (!end && starts[mid] === off)) lo = mid
      else hi = mid - 1
    }
    return { node: nodes[lo], offset: off - starts[lo] }
  }
  const out: Range[] = []
  for (let i = text.indexOf(q); i >= 0 && out.length < max; i = text.indexOf(q, i + q.length)) {
    const a = at(i, false)
    const b = at(i + q.length, true)
    const r = document.createRange()
    r.setStart(a.node, Math.min(a.offset, a.node.length))
    r.setEnd(b.node, Math.min(b.offset, b.node.length))
    out.push(r)
  }
  return out
}

export function FindInPage({ root, onClose, wake, initial = '' }: { root: RefObject<HTMLElement | null>; onClose: () => void; wake: number; /** words to find straight away (opened from Ctrl+K's Inside) */ initial?: string }) {
  const [query, setQuery] = useState(initial)
  const [ranges, setRanges] = useState<Range[]>([])
  const [now, setNow] = useState(0)
  const box = useRef<HTMLInputElement>(null)

  // Ctrl+F again while it's open: back into the box, the words selected
  useEffect(() => {
    box.current?.focus()
    box.current?.select()
  }, [wake])

  // look (again when the text under it changes: a page still loading, a table being sorted)
  useEffect(() => {
    const el = root.current
    if (!el) return
    let timer = 0
    const look = () => {
      const r = findRanges(el, query)
      setRanges(r)
      setNow(n => (n < r.length ? n : 0))
    }
    look()
    const seen = new MutationObserver(muts => {
      if (muts.every(m => (m.target as Element).closest?.('.reader-find') || m.target.parentElement?.closest('.reader-find'))) return
      clearTimeout(timer)
      timer = window.setTimeout(look, 200)
    })
    seen.observe(el, { subtree: true, childList: true, characterData: true })
    return () => {
      clearTimeout(timer)
      seen.disconnect()
    }
  }, [root, query])

  // light them, and bring the current one into view
  useEffect(() => {
    const hl = highlights()
    const cur = ranges[now]
    if (hl && Highlight) {
      hl.set('reader-find', new Highlight(...ranges))
      if (cur) hl.set('reader-find-now', new Highlight(cur))
      else hl.delete('reader-find-now')
    }
    if (cur) {
      const el = cur.startContainer.parentElement
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [ranges, now])
  // ...and put them out on closing
  useEffect(
    () => () => {
      const hl = highlights()
      hl?.delete('reader-find')
      hl?.delete('reader-find-now')
    },
    [],
  )

  const step = (d: number) => ranges.length && setNow(n => (n + d + ranges.length) % ranges.length)
  return (
    <div className="reader-find glass" role="search" onMouseDown={e => e.stopPropagation()}>
      <input
        ref={box}
        autoFocus
        aria-label="Find in the page"
        placeholder="Find in the page"
        value={query}
        onChange={e => {
          setQuery(e.target.value)
          setNow(0)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
          }
        }}
      />
      <span className="reader-find-count" aria-live="polite">
        {query.trim() ? (ranges.length ? `${now + 1} of ${ranges.length}` : 'None') : ''}
      </span>
      <IconButton icon={ChevronUp} label="Previous (Shift+Enter)" onClick={() => step(-1)} />
      <IconButton icon={ChevronDown} label="Next (Enter)" onClick={() => step(1)} />
      <IconButton icon={X} label="Close (Esc)" onClick={onClose} />
    </div>
  )
}

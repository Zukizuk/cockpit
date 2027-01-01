// What an agent marked in a document: lit up in its words, and gone through one by one with its note.
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ChevronLeft, ChevronRight, Highlighter, TriangleAlert, X } from 'lucide-react'
import { findPassages, lightUp, type Mark } from '../src/marks'
import { cn } from '../src/lib/utils'
import { usePiece } from './store'

/** `marks`: the piece they're in; `scroller`: what scrolls the document; `here`: it's the card being looked at. */
export function Passages({ marks, scroller, here, children }: { marks?: string; scroller: RefObject<HTMLElement | null>; here: boolean; children: ReactNode }) {
  const { value: list } = usePiece<Mark[]>('json', marks)
  const box = useRef<HTMLDivElement>(null)
  const view = useId()
  const [ranges, setRanges] = useState<(Range | null)[]>([])
  const [at, setAt] = useState<number | null>(null)

  // found in the words as they're drawn, and again when more of them come (a PDF's pages)
  useEffect(() => {
    const el = box.current
    if (!el || !list?.length) return
    let timer = 0
    const look = () => setRanges(findPassages(el, list.map(m => m.text)))
    look()
    const seen = new MutationObserver(() => {
      clearTimeout(timer)
      timer = window.setTimeout(look, 150)
    })
    seen.observe(el, { childList: true, subtree: true, characterData: true })
    return () => {
      seen.disconnect()
      clearTimeout(timer)
      lightUp(view, [], null)
    }
  }, [list, view])

  useEffect(() => {
    if (!list?.length) return
    // (a card beside the one looked at isn't lit: an iPhone then lights words elsewhere on the page too)
    if (!here) return lightUp(view, [], null)
    const now = at === null ? null : (ranges[at] ?? null)
    const risk = (i: number) => list[i]?.kind === 'risk'
    lightUp(view, ranges.filter((r, i): r is Range => !!r && !risk(i)), now, ranges.filter((r, i): r is Range => !!r && risk(i)))
  }, [ranges, at, here, list, view])

  const go = (to: number) => {
    setAt(to)
    const r = ranges[to]?.getBoundingClientRect()
    // (a table scrolls inside the card)
    const el = box.current?.querySelector('.grid-scroll') ?? scroller.current
    const s = el?.getBoundingClientRect()
    // (a quarter of the way down: its note, at the bottom, never covers it)
    if (r && s) el!.scrollBy({ top: r.top - s.top - s.height / 4, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  /** A tap on a lit passage goes to its note. */
  const tap = (e: React.MouseEvent) => {
    if (e.defaultPrevented || getSelection()?.toString()) return
    const i = ranges.findIndex(r => !!r && [...r.getClientRects()].some(b => e.clientX >= b.left - 4 && e.clientX <= b.right + 4 && e.clientY >= b.top - 4 && e.clientY <= b.bottom + 4))
    if (i >= 0) setAt(i)
  }
  const n = list?.length ?? 0
  const mark = at === null ? undefined : list?.[at]
  return (
    <>
      <div ref={box} className="passages" onClick={n ? tap : undefined}>
        {children}
      </div>
      {n > 0 && at === null && (
        <button type="button" className="marks-pill" onClick={() => go(0)} data-no-marks>
          <Highlighter strokeWidth={1.75} />
          {n === 1 ? '1 marked passage' : `${n} marked passages`}
        </button>
      )}
      {mark && at !== null && (
        <div className={cn('marks-note', mark.kind === 'risk' && 'is-risk')} role="group" aria-label="Marked passages" data-no-marks>
          <div className="marks-note-top">
            <span>
              {at + 1} of {n}
            </span>
            {mark.kind === 'risk' && (
              <b>
                <TriangleAlert strokeWidth={2} /> {mark.label || 'Heads-up'}
              </b>
            )}
            <button type="button" className="round" aria-label="Close" onClick={() => setAt(null)}>
              <X strokeWidth={1.75} />
            </button>
          </div>
          <p>{mark.note || (ranges[at] ? 'Marked, with no note.' : 'This passage was not found in the text.')}</p>
          {n > 1 && (
            <div className="marks-note-nav">
              <button type="button" className="round" aria-label="The one before" disabled={at === 0} onClick={() => go(at - 1)}>
                <ChevronLeft strokeWidth={1.75} />
              </button>
              <button type="button" className="round" aria-label="The next one" disabled={at === n - 1} onClick={() => go(at + 1)}>
                <ChevronRight strokeWidth={1.75} />
              </button>
            </div>
          )}
        </div>
      )}
    </>
  )
}

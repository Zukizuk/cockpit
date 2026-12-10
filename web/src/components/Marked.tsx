// A document with passages Claude marked: lit up where they are, and a bar to go through them one by one with their
// notes (Claude can start it; the person can too). See marks.ts.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { findPassages, lightUp, reportFound, useWalk, walkTo, type Mark } from '../marks'

/** The nearest box round `el` that scrolls its contents (a card's body, full screen's page). */
const scrollerOf = (el: HTMLElement | null) => {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    if (p.classList.contains('react-flow__viewport')) return null
    const o = getComputedStyle(p).overflowY
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return null
}

export function Marked({ id, marks, children }: { id: string; marks?: Mark[]; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const view = useId()
  const at = useWalk(id)
  const [ranges, setRanges] = useState<(Range | null)[]>([])
  const list = marks ?? []
  const key = JSON.stringify(list)

  // found in the words as drawn, and again when they change (a Word file comes in after a moment)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const wanted = JSON.parse(key) as Mark[]
    let timer: number | undefined
    const look = () => {
      const rs = wanted.length ? findPassages(el, wanted.map(m => m.text)) : []
      setRanges(rs)
      if (wanted.length) reportFound(id, rs.filter(Boolean).length, wanted.filter((_, i) => !rs[i]).map(m => m.text))
    }
    look()
    const seen = new MutationObserver(() => {
      clearTimeout(timer)
      timer = window.setTimeout(look, 120)
    })
    seen.observe(el, { childList: true, subtree: true, characterData: true })
    return () => {
      seen.disconnect()
      clearTimeout(timer)
      lightUp(view, [], null)
    }
  }, [id, key, view])

  // lit up, the one being shown more strongly and brought into view
  const step = at === undefined ? undefined : Math.min(at, Math.max(0, list.length - 1))
  useEffect(() => {
    const current = step === undefined ? null : ranges[step] ?? null
    lightUp(view, ranges.filter((r): r is Range => !!r), current)
    if (!current) return
    const scroller = scrollerOf(box.current)
    if (!scroller) return
    const r = current.getBoundingClientRect()
    const s = scroller.getBoundingClientRect()
    // (the board may be zoomed: what's measured on screen is scaled, the scroll isn't)
    const scale = s.height ? scroller.clientHeight / s.height : 1
    scroller.scrollBy({ top: (r.top - s.top - s.height / 3) * scale, behavior: 'smooth' })
  }, [ranges, step, view])

  const n = list.length
  const mark = step === undefined ? undefined : list[step]
  return (
    <>
      <div ref={box}>{children}</div>
      {n > 0 && (
        <div className="doc-marks nokey nodrag" data-no-marks>
          {step === undefined ? (
            <button type="button" className="doc-marks-start" onClick={() => walkTo(id, 0)}>
              {n} passage{n === 1 ? '' : 's'} marked · Walk through
            </button>
          ) : (
            <>
              <span className="doc-marks-at">
                {step + 1} of {n}
              </span>
              <span className="doc-marks-note">{mark?.note || (ranges[step] ? '' : 'Not found in this copy of the text')}</span>
              <button type="button" aria-label="Back" title="Back" disabled={step === 0} onClick={() => walkTo(id, step - 1)}>
                <ChevronLeft size={15} />
              </button>
              {step < n - 1 ? (
                <button type="button" aria-label="Next" title="Next" onClick={() => walkTo(id, step + 1)}>
                  <ChevronRight size={15} />
                </button>
              ) : (
                <button type="button" className="doc-marks-done" onClick={() => walkTo(id, null)}>
                  Done
                </button>
              )}
              <button type="button" aria-label="End the walk-through" title="End the walk-through" onClick={() => walkTo(id, null)}>
                <X size={14} />
              </button>
            </>
          )}
        </div>
      )}
    </>
  )
}

// A document with passages Claude marked: lit up where they are, and a walk-through that goes from one to the next.
// The walk-through is full screen: it opens the document there (closed again at Done if it opened it), with the note
// of the passage being shown in one bar that stays put at the bottom (as a tour's panel does: it used to sit beside
// each passage and move at every step), Back and Next, and the tour's keys: → Space PageDown on, ← PageUp back, Home
// and End, a number then Enter to go to that passage, Esc to close. A click on a marked passage goes to its note. On the board the card only has
// its marks and a small "Walk through" to start. Claude can start it; the person can too. See marks.ts.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Highlighter, X } from 'lucide-react'
import { findPassages, lightUp, openedForWalk, reportFound, useWalk, walkOf, walkTo, type Mark } from '../marks'
import { useBoardActions, useBoardData, type Expanded, type Shown } from '../board'
import { cn } from '@/lib/utils'
import { hasKeys } from '../layers'
import { useSurface } from '../useSurface'

/** The nearest box round `el` that scrolls its contents (a card's body, full screen's page). */
const scrollerOf = (el: HTMLElement | null) => {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    if (p.classList.contains('react-flow__viewport')) return null
    const o = getComputedStyle(p).overflowY
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return null
}

type Opener = { expand: (e: Expanded) => void; expanded: Expanded }
/** Starts the walk-through of a document at a passage: full screen (opened for it, unless it's open already). */
export function startWalk(board: Opener, t: Shown, at = 0) {
  if (!(board.expanded && board.expanded.type === t.type && board.expanded.ref === t.ref && !board.expanded.beside)) {
    board.expand({ type: t.type, ref: t.ref })
    openedForWalk.add(t.ref)
  }
  // (nothing in it keeps the cursor: the arrow keys and Space go to the walk, not into a note)
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  walkTo(t.ref, at)
}
/** Ends it, closing full screen if the walk-through opened it. */
export function endWalk(board: Opener, ref: string) {
  walkTo(ref, null)
  if (openedForWalk.delete(ref) && board.expanded?.ref === ref) board.expand(null)
}

const editable = (el: EventTarget | null) => !!(el as HTMLElement | null)?.closest?.('input, textarea, select, button, [contenteditable="true"], .cm-editor, [role="menu"], [role="dialog"]:not(.reader)')
/** Which marked passage, if any, is under a point on screen. */
const hitAt = (ranges: (Range | null)[], x: number, y: number) =>
  ranges.findIndex(r => !!r && [...r.getClientRects()].some(b => x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2))


export function Marked({ id, kind = 'item', marks, compact, children }: { id: string; kind?: Shown['type']; marks?: Mark[]; compact?: boolean; children: ReactNode }) {
  const board = useBoardActions()
  const expanded = useBoardData(d => d.expanded)
  const opener = { expand: board.expand, expanded }
  const frame = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const view = useId()
  const at = useWalk(id)
  const [ranges, setRanges] = useState<(Range | null)[]>([])
  // a passage's number typed, then Enter: that passage
  const typed = useRef({ n: '', at: 0 })
  const list = marks ?? []
  const key = JSON.stringify(list)
  const n = list.length
  // the walk-through is shown full screen only: a card keeps its marks lit and the current one stronger
  const step = at === undefined || !n ? undefined : Math.min(at, n - 1)
  const guiding = !compact && step !== undefined
  // on the overlay stack, over full screen: it has the arrows, and Esc ends it (closing full screen if it opened it). A
  // layer above full screen's own: started together with full screen (a tour's walk-through stop), its effect runs
  // before full screen's, its parent, and on the same layer it went under it and lost the keys
  useSurface(`walk:${id}`, guiding, { layer: 'dialog', keys: true, esc: () => endWalk(opener, id), el: () => frame.current })

  // found in the words as drawn, and again when they change (a Word file comes in after a moment)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const wanted = JSON.parse(key) as Mark[]
    let timer: number | undefined
    const look = () => {
      const rs = wanted.length ? findPassages(el, wanted.map(m => m.text)) : []
      setRanges(rs)
      // (words still coming in, a PDF's pages: what's missing now may be on a page not laid out yet)
      if (el.querySelector('[data-loading]')) return
      if (wanted.length) reportFound(id, rs.filter(Boolean).length, wanted.filter((_, i) => !rs[i]).map(m => m.text), wanted.map(m => m.text))
    }
    look()
    const seen = new MutationObserver(() => {
      clearTimeout(timer)
      timer = window.setTimeout(look, 120)
    })
    seen.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-loading'] })
    return () => {
      seen.disconnect()
      clearTimeout(timer)
      lightUp(view, [], null)
    }
  }, [id, key, view])

  // lit up, the one being shown more strongly; full screen, brought into view
  useEffect(() => {
    const current = step === undefined ? null : ranges[step] ?? null
    lightUp(view, ranges.filter((r): r is Range => !!r), current)
    if (!current || compact) return
    const scroller = scrollerOf(box.current)
    if (!scroller) return
    const r = current.getBoundingClientRect()
    const s = scroller.getBoundingClientRect()
    // (a third of the way down: the bar at the bottom never covers it)
    scroller.scrollBy({ top: r.top - s.top - s.height / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [ranges, step, view, compact])

  // the keys, full screen while it's being walked through, as in a tour: → Space PageDown on, ← PageUp back, Home and
  // End, a number then Enter (Esc closes full screen)
  useEffect(() => {
    if (!guiding) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.ctrlKey || e.metaKey || e.altKey || t?.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor, [role="menu"]')) return
      // (Space on a button presses that button)
      if (e.key === ' ' && t?.closest?.('button')) return
      const now = walkOf(id)
      if (now === undefined || !hasKeys(`walk:${id}`)) return
      const k = e.key
      if (/^[0-9]$/.test(k)) {
        const t = typed.current
        t.n = (Date.now() - t.at < 1500 ? t.n : '') + k
        t.at = Date.now()
        return e.preventDefault()
      }
      if (k === 'Enter' && typed.current.n) {
        e.preventDefault()
        const to = Number(typed.current.n)
        typed.current.n = ''
        if (to >= 1 && to <= n) walkTo(id, to - 1)
        return
      }
      // (Enter on a button presses that button)
      if (k === 'Enter' && t?.closest?.('button')) return
      if (k === 'ArrowRight' || k === ' ' || k === 'PageDown' || k === 'Enter') {
        e.preventDefault()
        if (now + 1 < n) walkTo(id, now + 1)
        else endWalk(opener, id)
      } else if (k === 'ArrowLeft' || k === 'PageUp') {
        e.preventDefault()
        if (now > 0) walkTo(id, now - 1)
      } else if (k === 'Home') {
        e.preventDefault()
        walkTo(id, 0)
      } else if (k === 'End') {
        e.preventDefault()
        walkTo(id, n - 1)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guiding, id, n, expanded])

  // full screen closed (Esc, its X) in the middle of a walk-through: that ends it
  useEffect(() => {
    if (compact) return
    return () => {
      if (walkOf(id) !== undefined) walkTo(id, null)
      openedForWalk.delete(id)
    }
  }, [compact, id])

  // a click on a marked passage goes to its note (on the board: full screen at it); typing in a note isn't taken over
  const onClick = (e: React.MouseEvent) => {
    if (!n || e.defaultPrevented || (editable(e.target) && step === undefined)) return
    const i = hitAt(ranges, e.clientX, e.clientY)
    if (i < 0) return
    if (compact) startWalk(opener, { type: kind, ref: id }, i)
    else walkTo(id, i)
  }

  const mark = step === undefined ? undefined : list[step]
  return (
    <div ref={frame} className={cn('marked', guiding && 'is-walking')}>
      <div ref={box} onClick={onClick}>
        {children}
      </div>
      {n > 0 && step === undefined && (
        <div className={cn('doc-marks-start nokey nodrag', compact && 'is-card')} data-no-marks>
          <button type="button" onClick={() => (compact ? startWalk(opener, { type: kind, ref: id }) : walkTo(id, 0))} title="Go through what's marked, one passage at a time">
            <Highlighter size={14} strokeWidth={2} />
            <span>
              {n} marked · Walk through
            </span>
          </button>
        </div>
      )}
      {guiding && step !== undefined && createPortal(
        <div className="doc-guide is-bar nokey nodrag" role="group" aria-label="Walk-through" data-no-marks>
          <div className="doc-guide-top">
            <span>
              {step + 1} of {n}
            </span>
            <button type="button" aria-label="End the walk-through" title="End the walk-through (Esc closes full screen)" onClick={() => endWalk(opener, id)}>
              <X size={14} />
            </button>
          </div>
          <p className="doc-guide-note">{mark?.note || (ranges[step] ? 'Read this part.' : 'Not found in this copy of the text.')}</p>
          {n > 1 && n <= 14 && (
            <div className="doc-guide-dots" aria-hidden="true">
              {list.map((_, i) => (
                <button key={i} type="button" tabIndex={-1} className={cn(i === step && 'is-on')} onClick={() => walkTo(id, i)} />
              ))}
            </div>
          )}
          <div className="doc-guide-nav">
            <button type="button" disabled={step === 0} onClick={() => walkTo(id, step - 1)} aria-keyshortcuts="ArrowLeft">
              Back
            </button>
            {step < n - 1 ? (
              <button type="button" className="is-main" onClick={() => walkTo(id, step + 1)} aria-keyshortcuts="ArrowRight Space" autoFocus>
                Next
              </button>
            ) : (
              <button type="button" className="is-main" onClick={() => endWalk(opener, id)}>
                Done
              </button>
            )}
          </div>
          <p className="doc-guide-keys">← → or Space · a number, then Enter · Esc closes</p>
        </div>,
        document.body,
      )}
    </div>
  )
}

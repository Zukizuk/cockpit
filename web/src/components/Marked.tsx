// A document with passages Claude marked: lit up where they are, and a walk-through that goes from one to the next.
// The walk-through is full screen: it opens the document there (closed again at Done if it opened it), with the note
// of the passage being shown in one small panel that stays put (it used to sit beside each passage and move at every
// step): in the margin right of the page, level with where each passage is brought to, or at the bottom centre when
// there's no margin (a narrow window, side by side). Back and Next, and the tour's keys: → Space PageDown on, ← PageUp back, Home
// and End, a number then Enter to go to that passage, Esc to close. A click on a marked passage goes to its note. On the board the card only has
// its marks and a small "Walk through" to start. Claude can start it; the person can too. See marks.ts.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Check, ChevronLeft, Highlighter, TriangleAlert, Volume2, VolumeX, X } from 'lucide-react'
import { findPassages, lightUp, openedForWalk, readAloudOn, reportFound, setReadAloud, useReadAloud, useWalk, walkOf, walkTo, type Mark } from '../marks'
import { KOKORO, sentencesOf, speakerFor, spoken, useSpeaker, useVoicePrefs, useVoices } from '../tour'
import { keepsUp, makeAhead, useClipsReady } from '../kokoro'
import { useBoardActions, useBoardData, type Expanded, type Shown } from '../board'
import { cn } from '@/lib/utils'
import { emit } from '../lib'
import { hasKeys } from '../layers'
import { useSurface } from '../useSurface'
import { Tip } from './Tip'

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
  // where the walk-through's panel sits: in the margin right of the page when there's room, else at the bottom
  const [dock, setDock] = useState<{ right: number; top: number; width: number } | null>(null)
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
      const times: number[] = []
      const rs = wanted.length ? findPassages(el, wanted.map(m => m.text), times) : []
      setRanges(rs)
      // (words still coming in, a PDF's pages: what's missing now may be on a page not laid out yet)
      if (el.querySelector('[data-loading]')) return
      if (wanted.length)
        reportFound(
          id,
          rs.filter(Boolean).length,
          wanted.filter((_, i) => !rs[i]).map(m => m.text),
          wanted.map(m => m.text),
          wanted.flatMap((m, i) => (times[i] > 1 ? [{ text: m.text, times: times[i] }] : [])),
        )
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
    const risk = (i: number) => list[i]?.kind === 'risk'
    lightUp(view, ranges.filter((r, i): r is Range => !!r && !risk(i)), current, ranges.filter((r, i): r is Range => !!r && risk(i)))
    if (!current || compact) return
    const scroller = scrollerOf(box.current)
    if (!scroller) return
    const r = current.getBoundingClientRect()
    const s = scroller.getBoundingClientRect()
    // (a third of the way down: the bar at the bottom never covers it)
    scroller.scrollBy({ top: r.top - s.top - s.height / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [ranges, step, view, compact])

  // the panel in the margin, its top level with the passage (brought a third of the way down), when the page leaves
  // room on its right; one page full screen only (side by side, the margin is the other page)
  useEffect(() => {
    if (!guiding) return setDock(null)
    const place = () => {
      const el = frame.current
      const page = el?.closest('.reader-page')
      const scroller = scrollerOf(box.current)
      if (!el || !page || el.closest('.is-split')) return setDock(null)
      const room = innerWidth - page.getBoundingClientRect().right
      if (room < 260) return setDock(null)
      const s = scroller?.getBoundingClientRect() ?? { top: 0, height: innerHeight }
      setDock({ right: 20, width: Math.min(340, room - 40), top: Math.max(76, Math.round(s.top + s.height / 3 - 22)) })
    }
    place()
    addEventListener('resize', place)
    return () => removeEventListener('resize', place)
  }, [guiding])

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
      if (k === 'r' || k === 'R') {
        e.preventDefault()
        setReadAloud(!readAloudOn())
        return
      }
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

  // read aloud: the passage, then its note, in the tour's voice; then on to the next (the last stays, with Done). R, or
  // the speaker button, turns it on and off. A voice that fails turns it off.
  const reading = useReadAloud()
  const prefs = useVoicePrefs()
  const voices = useVoices()
  const chosen = useSpeaker()
  // (as in a tour: Kokoro reads when this document's passages are all made, or it keeps up; else the system's voice
  // reads the whole walk-through, while Kokoro's audio is made for next time)
  const linesOf = (m: Mark) => [...(m.kind === 'risk' ? [`${m.label || 'Heads-up'}.`] : []), ...sentencesOf(m.text), ...(m.note ? sentencesOf(m.note) : [])]
  const said = useMemo(() => list.flatMap(linesOf).map(spoken), [list])
  const kokoroVoice = guiding && reading && chosen?.kokoro ? chosen.id.slice(KOKORO.length) : ''
  const clips = useClipsReady(kokoroVoice, said)
  const saidKey = said.join('\u0001')
  useEffect(() => {
    if (kokoroVoice && said.length) void makeAhead(kokoroVoice, said)
  }, [kokoroVoice, saidKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const system = useMemo(() => speakerFor(prefs, voices, null), [prefs.voice, voices]) // eslint-disable-line react-hooks/exhaustive-deps
  const kokoroThisWalk = useRef<boolean | null>(null)
  if (!guiding) kokoroThisWalk.current = null
  else if (chosen?.kokoro && kokoroThisWalk.current === null && (clips || keepsUp())) kokoroThisWalk.current = keepsUp() || (!!clips && clips.ready === clips.total)
  const speaker = chosen?.kokoro && kokoroThisWalk.current === false ? system : chosen
  useEffect(() => {
    if (!guiding || !reading || step === undefined || !speaker) return
    const m = list[step]
    if (!m) return
    const sentences = linesOf(m)
    let next: number | undefined
    let heard = false
    // (one thing speaks: an explanation being listened to stops)
    emit('listen-play', { id: 'walk' })
    const stop = speaker.say(sentences, 0, prefs.rate, {
      sentence: () => void (heard = true),
      done: () => {
        // (ended without a word started: no voice is really speaking, so it doesn't race through the passages)
        if (!heard) return setReadAloud(false)
        if (step + 1 < n) next = window.setTimeout(() => walkTo(id, step + 1), 700)
      },
      failed: () => setReadAloud(false),
    })
    return () => {
      stop()
      clearTimeout(next)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guiding, reading, step, speaker, prefs.rate, id, key])
  const canRead = !!speaker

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
          <Tip label="Go through what's marked, one passage at a time"><button type="button" onClick={() => (compact ? startWalk(opener, { type: kind, ref: id }) : walkTo(id, 0))}>
            <Highlighter size={14} strokeWidth={2} />
            <span>
              {n} marked · Walk through
            </span>
          </button></Tip>
        </div>
      )}
      {guiding && step !== undefined && createPortal(
        <div className={cn('doc-guide is-bar nokey nodrag', dock && 'is-docked', mark?.kind === 'risk' && 'is-risk')} style={dock ?? undefined} role="group" aria-label="Walk-through" data-no-marks>
          <div className="doc-guide-top">
            <span className="doc-guide-count">
              <Highlighter size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>
                {step + 1} of {n}
              </span>
            </span>
            {n > 1 && (
              <div className="doc-guide-progress" aria-hidden="true">
                {n <= 14 ? (
                  list.map((_, i) => <button key={i} type="button" tabIndex={-1} className={cn(i < step && 'is-past', i === step && 'is-on', list[i]?.kind === 'risk' && 'is-risk')} onClick={() => walkTo(id, i)} />)
                ) : (
                  <span className="doc-guide-fill" style={{ width: `${((step + 1) / n) * 100}%` }} />
                )}
              </div>
            )}
            {canRead && (
              <Tip label={reading ? 'Stop reading aloud (R)' : 'Read each part and its note aloud, and go on by itself (R)'}><button type="button" className={cn('doc-guide-close doc-guide-read', reading && 'is-on')} aria-label="Read aloud" aria-pressed={reading} onClick={() => setReadAloud(!reading)}>
                {reading ? <Volume2 size={14} /> : <VolumeX size={14} />}
              </button></Tip>
            )}
            <Tip label="End the walk-through (Esc)"><button type="button" className="doc-guide-close" aria-label="End the walk-through" onClick={() => endWalk(opener, id)}>
              <X size={14} />
            </button></Tip>
          </div>
          <p className="doc-guide-note">
            {mark?.kind === 'risk' && (
              <span className="doc-guide-risk">
                <TriangleAlert size={12} strokeWidth={2.2} aria-hidden="true" /> {mark.label || 'Heads-up'}
              </span>
            )}
            {mark?.note || (ranges[step] ? 'Read this part.' : 'Not found in this copy of the text.')}
          </p>
          <div className="doc-guide-nav">
            <Tip label="Back (←)"><button type="button" className="is-back" aria-label="Back" disabled={step === 0} onClick={() => walkTo(id, step - 1)} aria-keyshortcuts="ArrowLeft">
              <ChevronLeft size={16} />
            </button></Tip>
            <span className="doc-guide-keys" aria-hidden="true">
              <kbd>←</kbd>
              <kbd>→</kbd>
              {canRead && <kbd>R</kbd>}
              <kbd>Esc</kbd>
            </span>
            {step < n - 1 ? (
              <Tip label="Next (→ or Space)"><button type="button" className="is-main" onClick={() => walkTo(id, step + 1)} aria-keyshortcuts="ArrowRight Space" autoFocus>
                Next
                <ArrowRight size={15} />
              </button></Tip>
            ) : (
              <button type="button" className="is-main" onClick={() => endWalk(opener, id)}>
                Done
                <Check size={15} />
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}

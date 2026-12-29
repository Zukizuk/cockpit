// A tour playing: a panel beside the board with the stop's words, said aloud and lit sentence by sentence, while the
// board moves to the stop's cards, dims the rest, and points inside the card at what the words are about: a passage,
// cells of a table, a bar of a chart, part of a picture. It goes on by itself after each stop (Pause stops that);
// Next and Back, the arrow keys and Space move by hand; Esc or Done ends it and the view goes back to where it was.
// A move or a click on the board pauses it, so the user can look round; Play brings the stop back. A tour Claude made
// is offered first (Start or Not now), in the same panel, and nothing moves or is said before Start. A stop that is a
// document's walk-through opens it once its words are said, and the tour goes on when the walk-through ends.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ViewportPortal, useReactFlow, useStore } from '@xyflow/react'
import { AudioLines, ChevronLeft, ChevronRight, Highlighter, Maximize2, MessageCircle, Pause, PenLine, Play, RotateCcw, Route, Volume2, VolumeX, X, Zap } from 'lucide-react'
import { boxOf, contentsOf, foldNode, isSection, settle, spaceOf, useBoardActions, useBoardData, type CardNode } from '../board'
import { startWalk } from '../components/Marked'
import type { TourData, TourPoint, TourStop } from '../api'
import { findPassages, setReadAloud } from '../marks'
import { findSpots, unionRect, type Spot } from '../spots'
import { emit } from '../lib'
import { hasKeys } from '../layers'
import { Laser, Pen } from './PresentTools'
import { useSurface } from '../useSurface'
import { cn } from '@/lib/utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { acceptTour, chainTour, drawPdf, endTour, hush, keepPlace, takeCarried, tourNow, type TourView, KOKORO, sentencesOf, setVoicePrefs, speakerFor, spoken, stopSeconds, tourPlay, tourStopEnded, tourWalked, tourTo, useSpeaker, useTourRun, useVoicePrefs, useVoices, voiceChoices, voiceMaker, voiceName, type Speaker, type TourRun } from '../tour'
import { aboutTime, keepsUp, makeAhead, useClipsReady, usePack } from '../kokoro'
import { Tip } from '../components/Tip'

type Rect = { x: number; y: number; w: number; h: number }
/** What a stop points at, found in its card: words lit (ranges), or a ring (in the board's own units). */
type Pointer = { ranges?: Range[]; ring?: Rect; kind: 'text' | 'cells' | 'chart' | 'area' }

const nodeEl = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
const screenRect = (r: DOMRect | Rect): Rect => ('width' in r ? { x: r.x, y: r.y, w: r.width, h: r.height } : r)
export const SPEEDS = [0.8, 0.9, 1, 1.15, 1.3, 1.5]

/** What a stop shows, named short: its card's title as the card shows it now (else as it was when the tour was made),
 *  and how many more cards when it shows several. */
export function stopLabel(stop: TourStop) {
  const el = nodeEl(stop.cards[0])
  const shown = el?.querySelector('.card-head .truncate, .bare-title, .section-title')?.textContent?.trim()
  const first = shown || stop.label?.split(' and ')[0] || ''
  const more = stop.cards.length - 1
  return more > 0 ? `${first} and ${more} more` : first || stop.label || ''
}

/** What a point is, said short: "cells B2:C4", "the bar Aug", "a passage". */
function pointName(p: TourPoint | undefined) {
  if (!p) return ''
  if ('cells' in p) return `cells ${p.cells}`
  if ('at' in p) return p.at
  if ('area' in p) return 'part of the picture'
  return ''
}

/** Scrolls whatever scrolls inside a card (its body, a table, a document) so `target` is in the middle of it, without
 *  moving the board (scrollIntoView would scroll the board's own frame too). */
function scrollWithin(card: HTMLElement, from: Element, target: Rect, zoom: number) {
  for (let el: Element | null = from; el && el !== card.parentElement; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue
    const st = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2) {
      const off = target.y + target.h / 2 - (box.y + box.height / 2)
      if (Math.abs(off) > box.height * 0.25 || target.y < box.y || target.y + target.h > box.bottom) el.scrollTop += off / zoom
    }
    if (/(auto|scroll)/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 2) {
      const off = target.x + target.w / 2 - (box.x + box.width / 2)
      if (target.x < box.x || target.x + target.w > box.right) el.scrollLeft += off / zoom
    }
    if (el === card) break
  }
}

/** A rect cut to what the boxes round `from` show (a table scrolled sideways, its card's edge): cells past the edge
 *  aren't ringed out over the board. Unchanged when nothing round it clips. */
function inView(card: HTMLElement, from: Element | null, r: Rect): Rect {
  let { x, y } = r
  let x1 = r.x + r.w
  let y1 = r.y + r.h
  for (let el = from?.parentElement ?? null; el; el = el.parentElement) {
    const st = getComputedStyle(el)
    if (st.overflowX !== 'visible' || st.overflowY !== 'visible') {
      const b = el.getBoundingClientRect()
      if (st.overflowX !== 'visible') (x = Math.max(x, b.left)), (x1 = Math.min(x1, b.right))
      if (st.overflowY !== 'visible') (y = Math.max(y, b.top)), (y1 = Math.min(y1, b.bottom))
    }
    if (el === card) break
  }
  return x1 > x && y1 > y ? { x, y, w: x1 - x, h: y1 - y } : r
}

/** Finds a stop's point in its card, as drawn now (null: not there, or not yet: a PDF still being drawn). */
function findPoint(card: HTMLElement, cardId: string, point: TourPoint, zoom: number): { ranges?: Range[]; rect?: Rect; kind: Pointer['kind'] } | null {
  if ('area' in point) {
    const img = card.querySelector<HTMLImageElement>('.image-view img, img')
    if (!img || !img.naturalWidth) return null
    // the picture as drawn inside its box (it keeps its shape: object-fit contain)
    const [x, y, aw, ah] = point.area
    const areaRect = (): Rect => {
      const b = img.getBoundingClientRect()
      const s = Math.min(b.width / img.naturalWidth, b.height / img.naturalHeight)
      const w = img.naturalWidth * s
      const h = img.naturalHeight * s
      return { x: b.x + (b.width - w) / 2 + x * w, y: b.y + (b.height - h) / 2 + y * h, w: aw * w, h: ah * h }
    }
    // (at actual size the picture scrolls in its card: the part is brought into view first)
    const zoomed = img.closest('.image-view:not(.fit)')
    if (zoomed) scrollWithin(card, zoomed, areaRect(), zoom)
    return { kind: 'area', rect: zoomed ? inView(card, img, areaRect()) : areaRect() }
  }
  const spotsRect = (spots: Spot[]) => {
    const first = card.querySelector(`td[data-at="${CSS.escape(spots[0].name)}"], [data-mark="${CSS.escape(spots[0].name)}"]`)
    if (first) scrollWithin(card, first, screenRect(spots[0].rect), zoom)
    return inView(card, first, unionRect(spots.map(s => screenRect((card.querySelector(`td[data-at="${CSS.escape(s.name)}"]`) ?? first ?? card).getBoundingClientRect()))))
  }
  const isTable = !!card.querySelector('td[data-at]')
  const isChart = !isTable && !!card.querySelector('[data-mark]')
  if ('cells' in point || (isTable && 'text' in point)) {
    try {
      if ('cells' in point) return { kind: 'cells', rect: spotsRect(findSpots(cardId, { cells: point.cells }).spots) }
      // words in a table: the cells that hold them
      const want = point.text.toLowerCase()
      const cells = [...card.querySelectorAll<HTMLElement>('td[data-at]')].filter(td => ((td.querySelector('input, textarea') as HTMLInputElement | null)?.value ?? td.textContent ?? '').toLowerCase().includes(want))
      if (!cells.length) return null
      scrollWithin(card, cells[0], screenRect(cells[0].getBoundingClientRect()), zoom)
      return { kind: 'cells', rect: inView(card, cells[0], screenRect(cells[0].getBoundingClientRect())) }
    } catch {
      return null
    }
  }
  if ('at' in point || (isChart && 'text' in point)) {
    try {
      const spots = findSpots(cardId, 'at' in point ? { at: point.at, series: point.series } : { at: point.text }).spots
      return { kind: 'chart', rect: unionRect(spots.map(s => s.rect)) }
    } catch {
      return null
    }
  }
  const range = findPassages(card.querySelector<HTMLElement>('.card-body') ?? card, [point.text])[0]
  if (!range) return null
  scrollWithin(card, range.startContainer.parentElement ?? card, screenRect(range.getBoundingClientRect()), zoom)
  return { kind: 'text', ranges: [range], rect: screenRect(range.getBoundingClientRect()) }
}

/** The part of the window the board shows the stop in: left of the panel (above it, on a narrow window), clear of the
 *  space's name at the top. */
function freeArea(): Rect {
  const pane = document.querySelector('.react-flow')?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight)
  const panel = document.querySelector('.tour-panel')?.getBoundingClientRect()
  const side = !!panel && panel.height > pane.height * 0.6
  const right = side ? panel.left - 20 : pane.right - 28
  const bottom = !side && panel ? panel.top - 16 : pane.bottom - 28
  const top = pane.top + 64
  const left = pane.left + 28
  return { x: left, y: top, w: Math.max(200, right - left), h: Math.max(160, bottom - top) }
}

/** With reduced motion asked for, the view jumps instead of gliding. */
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Seconds before a tour played by itself carries on into the next one. */
const NEXT_IN = 5

export function TourPlayer() {
  const run = useTourRun()
  return run ? run.offered ? <Offer key={`offer:${run.id}`} run={run} /> : <Playing key={run.id} run={run} /> : null
}

/** A tour offered: its title, how many stops and how long, Start and Not now (Enter and Esc). */
function Offer({ run }: { run: TourRun }) {
  const node = useStore(s => s.nodeLookup.get(run.id)?.internals.userNode as CardNode | undefined)
  const space = useBoardData(d => d.space)
  const prefs = useVoicePrefs()
  const stops = node?.type === 'tour' ? node.data.tour?.stops ?? [] : []
  const speaker = useSpeaker()
  const said = useMemo(() => stops.flatMap(x => sentencesOf(x.say).map(spoken)), [stops])
  const voice = prefs.on && speaker?.kokoro ? speaker.id.slice(KOKORO.length) : ''
  const clips = useClipsReady(voice, said)
  const making = !!clips && clips.ready < clips.total && !keepsUp()
  // Start when it's ready: its audio made before any other tour's, and the tour starts by itself once the last sentence is
  const [waiting, setWaiting] = useState(false)
  const waitForIt = () => (setWaiting(true), void makeAhead(voice, said, true))
  useEffect(() => {
    if (waiting && clips && clips.ready === clips.total) acceptTour()
  }, [waiting, clips])
  useSurface('tour', true, { layer: 'panel', keys: 'bare', esc: () => (waiting ? setWaiting(false) : endTour()), el: () => document.querySelector('.tour-panel') })
  // its card taken off, or its space left: the offer goes
  useEffect(() => {
    if (!node || !stops.length || spaceOf(node) !== space) endTour()
  }, [!node, stops.length, node && spaceOf(node), space])
  if (!node || !stops.length) return null
  const minutes = Math.max(1, Math.round(stops.slice(run.at).reduce((s, x) => s + stopSeconds(x.say, prefs.rate), 0) / 60))
  const n = stops.length - run.at
  return createPortal(
    <aside className="tour-panel tour-offer" role="dialog" aria-label={`Tour: ${node.data.title || 'Tour'}`} aria-describedby="tour-offer-what">
      <header className="tour-top">
        <span className="tour-eyebrow">
          <Route className="size-3.5" strokeWidth={1.75} />
          Tour{node.data.tour?.by ? ` · ${node.data.tour.by}` : ''}
        </span>
      </header>
      <h2 className="tour-title">{node.data.title || 'Tour'}</h2>
      <p id="tour-offer-what" className="tour-offer-what">
        Start the tour? {n} stop{n === 1 ? '' : 's'}{run.at ? ` from stop ${run.at + 1}` : ''}, about {minutes} min{prefs.on ? ', spoken' : ''}.
      </p>
      {/* the voice pack's voice: this tour's audio, made on this computer, before it plays in that voice */}
      {making && speaker && (
        <div className="tour-audio" aria-live="polite">
          <p>
            {waiting ? `Starts by itself when ${speaker.name.replace(/ \(.*\)$/, '')}'s audio is made: ` : `${speaker.name.replace(/ \(.*\)$/, '')}'s audio for this tour: `}
            {clips.queued || waiting ? `${clips.ready} of ${clips.total} sentences made, ${aboutTime(clips.left)} more.` : `not made yet (${aboutTime(clips.left)}).`}
            {!waiting && ' Start now and the system voice speaks it.'}
          </p>
          {(!!clips.queued || waiting) && (
            <div className="voice-progress" role="progressbar" aria-label="This tour's audio" aria-valuemin={0} aria-valuemax={clips.total} aria-valuenow={clips.ready}>
              <span style={{ width: `${(clips.ready / clips.total) * 100}%` }} />
            </div>
          )}
        </div>
      )}
      <div className="tour-offer-buttons">
        {waiting ? (
          <button type="button" autoFocus onClick={() => setWaiting(false)}>
            Don't wait
          </button>
        ) : (
          <>
            <button type="button" className="is-main" autoFocus onClick={acceptTour}>
              <Play className="size-4" strokeWidth={1.75} /> {making ? 'Start now' : 'Start'}
            </button>
            {making && (
              <button type="button" onClick={waitForIt}>
                Start when ready
              </button>
            )}
          </>
        )}
        <button type="button" onClick={endTour}>
          Not now
        </button>
      </div>
      <p className="tour-keys">{waiting ? 'Esc stops waiting · the audio goes on being made' : 'Enter starts · Esc not now · the tour stays on its card'}</p>
    </aside>,
    document.body,
  )
}

function Playing({ run }: { run: TourRun }) {
  const rf = useReactFlow<CardNode>()
  const space = useBoardData(d => d.space)
  const node = useStore(s => s.nodeLookup.get(run.id)?.internals.userNode as CardNode | undefined)
  const tour: TourData | undefined = node?.type === 'tour' ? node.data.tour : undefined
  const title = node?.data.title || 'Tour'
  const stops = tour?.stops ?? []
  // a tour the user made to present: nothing said aloud, nothing timed, each stop stays until Next
  const manual = tour?.by === 'you'
  const at = Math.min(run.at, Math.max(0, stops.length - 1))
  const stop: TourStop | undefined = stops[at]
  const last = at === stops.length - 1
  // left before its end, its card goes on from here (your own tour always presents from the start)
  useEffect(() => {
    if (!manual && stops.length) keepPlace(run.id, at, stops.map(s => s.say))
  }, [run.id, at, manual]) // eslint-disable-line react-hooks/exhaustive-deps
  const prefs = useVoicePrefs()
  const voices = useVoices()
  const pack = usePack()
  const speaker0 = useSpeaker()
  // Kokoro speaks this run when the tour's audio is all made (or this computer makes it faster than it's said);
  // otherwise the system's voice speaks all of it, and Kokoro's audio goes on being made for next time. Chosen once
  // a run: the voice never changes in the middle of a tour.
  const kokoroVoice = speaker0?.kokoro ? speaker0.id.slice(KOKORO.length) : ''
  const allSaid = useMemo(() => stops.flatMap(x => sentencesOf(x.say).map(spoken)), [stops])
  const clips = useClipsReady(kokoroVoice, manual ? [] : allSaid)
  const system = useMemo(() => speakerFor(prefs, voices, null), [prefs.voice, voices]) // eslint-disable-line react-hooks/exhaustive-deps
  const kokoroThisRun = useRef<boolean | null>(null)
  // (another voice picked in the middle: chosen again)
  const lastPick = useRef(speaker0?.id)
  if (lastPick.current !== speaker0?.id) {
    lastPick.current = speaker0?.id
    kokoroThisRun.current = null
  }
  if (speaker0?.kokoro && kokoroThisRun.current === null && (clips || keepsUp())) kokoroThisRun.current = keepsUp() || (!!clips && clips.ready === clips.total)
  // (undefined: not known yet whether this tour's audio is made, a moment; nothing is said until it is. It was Kokoro
  // meanwhile, making the first sentence then and there: on a laptop that took most of a minute, 18 Dec)
  const speaker: Speaker | null | undefined = !prefs.on ? null : speaker0?.kokoro && !manual && kokoroThisRun.current === null ? undefined : speaker0?.kokoro && kokoroThisRun.current === false ? system : speaker0
  const sentences = useMemo(() => (stop ? sentencesOf(stop.say) : []), [stop])
  const [sentence, setSentence] = useState(-1)
  const [pointer, setPointer] = useState<Pointer | null>(null)
  const [gone, setGone] = useState<string>('')
  const [voiceFailed, setVoiceFailed] = useState(false)
  const resumeAt = useRef(0)
  const shownAt = useRef(-1)
  // full screen opened meanwhile (a card's walk-through, a file opened from a stop): the tour pauses and steps aside,
  // its keys and panel left to full screen, and is back where it was, paused, when full screen closes
  const aside = useBoardData(d => !!d.expanded)
  // on the overlay stack: a panel that has the bare keys (the board keeps Ctrl+Z and the like) and ends on Esc; set
  // aside by full screen, it has neither until full screen closes
  // (while drawing on the board it hasn't the keys either: draw mode has Esc, and the board its T for text)
  const drawing = useBoardData(d => d.drawing)
  useSurface('tour', true, { layer: 'panel', keys: aside || drawing ? false : 'bare', esc: aside ? undefined : endTour, el: () => document.querySelector('.tour-panel') })
  // the screen blanked (B black, W white, as in PowerPoint and Keynote): any key or a click brings it back
  const [blank, setBlank] = useState<'black' | 'white' | null>(null)
  // the presenter's tools: H hides the words, L is a laser dot, D a pen whose strokes fade; all off when the tour ends
  const [hidden, setHidden] = useState(false)
  const [laser, setLaser] = useState(false)
  const [pen, setPen] = useState(false)
  const toured = !!tour
  useEffect(() => {
    if (toured) return
    setHidden(false)
    setLaser(false)
    setPen(false)
  }, [toured])
  // a stop's number typed, then Enter: that stop (as a slide's number in PowerPoint)
  const typed = useRef({ n: '', at: 0 })
  useEffect(() => {
    if (!aside || !run.playing) return
    hush()
    tourPlay(false)
  }, [aside]) // eslint-disable-line react-hooks/exhaustive-deps

  // the tour's card taken off, or its space left: the tour ends
  useEffect(() => {
    if (!node || !tour || spaceOf(node) !== space) endTour()
  }, [!node, !tour, node && spaceOf(node), space])

  // a tour needs the whole board: draw mode left, and Focus too (its cards put aside were stops with nothing to show).
  // Draw mode turned on while it plays pauses it, as a click on the board does.
  const focusing = useBoardData(d => d.focusing)
  const wasDrawing = useRef<boolean | null>(null)
  useEffect(() => {
    if (wasDrawing.current === null) {
      wasDrawing.current = false
      if (drawing) board.setDrawing(false)
      if (!focusing) return
      before.current.fit = true
      board.exitFocus()
      // (the stop shown again once the cards are back)
      requestAnimationFrame(() => requestAnimationFrame(() => tourTo(at)))
    } else if (drawing && run.playing) {
      hush()
      tourPlay(false)
    }
  }, [drawing]) // eslint-disable-line react-hooks/exhaustive-deps

  // where the view was, to go back there at the end (in the same space: a tour ended by leaving it stays left); the
  // board's own chrome made quiet meanwhile
  // (a tour carried on into from another: where the first began)
  const before = useRef<TourView>(null as unknown as TourView)
  if (!before.current) before.current = takeCarried() ?? { vp: rf.getViewport(), space }
  const spaceNow = useRef(space)
  spaceNow.current = space
  useEffect(() => {
    document.body.classList.add('tour-on')
    // the keys are the tour's: a card left with the caret in it (a note just made) lets go of it
    const held = document.activeElement
    if (held instanceof HTMLElement && held.closest('.react-flow')) held.blur()
    const was = before.current
    return () => {
      document.body.classList.remove('tour-on')
      hush()
      drawPdf('')
      CSS.highlights?.delete('cockpit-tour')
      // (another tour took over: it goes back there at its own end)
      const now = tourNow()
      if (now && now.id !== run.id) return
      if (spaceNow.current !== was.space) return
      if (was.fit) void rf.fitView({ duration: still() ? 0 : 650, maxZoom: 1, padding: 0.15 })
      else void rf.setViewport(was.vp, { duration: still() ? 0 : 650, interpolate: 'smooth' })
    }
  }, [rf])

  // ---- the stop: the cards lit, opened if folded, what it points at found, and the view moved there --------------
  // which of the stop's cards are on the board now: one put away (or brought back) while its stop shows counts at once
  const presence = useStore(s =>
    stop
      ? stop.cards
          .map(id => {
            const n = s.nodeLookup.get(id)?.internals.userNode as CardNode | undefined
            return n && spaceOf(n) === space && !n.data.tucked && !n.data.inside ? '1' : '0'
          })
          .join('')
      : '',
  )
  const cards = useMemo(() => (stop ? stop.cards.map(id => rf.getNode(id)).filter((n): n is CardNode => !!n && spaceOf(n) === space && !n.data.tucked && !n.data.inside) : []), [stop, run.beat, space, presence])
  useEffect(() => {
    if (!stop) return
    const here = [...presence].filter(c => c === '1').length
    setGone(!here ? "This stop's card isn't on the board now (taken off, put away, or in another board)." : here < stop.cards.length ? 'One of its cards is no longer here.' : '')
  }, [presence]) // eslint-disable-line react-hooks/exhaustive-deps
  const lit = useMemo(() => {
    const all = rf.getNodes()
    const ids = new Set(cards.map(n => n.id))
    for (const n of cards) if (isSection(n)) for (const c of contentsOf(n, all)) ids.add(c.id)
    return [...ids]
  }, [cards])

  const frame = useCallback(
    (r: Rect, maxZoom: number, duration = 850) => {
      const area = freeArea()
      const pane = document.querySelector('.react-flow')!.getBoundingClientRect()
      const pad = 36
      const zoom = Math.max(0.12, Math.min(maxZoom, (area.w - pad * 2) / r.w, (area.h - pad * 2) / r.h))
      const x = area.x - pane.left + area.w / 2 - (r.x + r.w / 2) * zoom
      const y = area.y - pane.top + area.h / 2 - (r.y + r.h / 2) * zoom
      return rf.setViewport({ x, y, zoom }, { duration: still() ? 0 : duration, interpolate: 'smooth' })
    },
    [rf],
  )

  useEffect(() => {
    if (!stop) return
    const fresh = shownAt.current !== at
    shownAt.current = at
    if (fresh) resumeAt.current = 0
    setPointer(null)
    CSS.highlights?.delete('cockpit-tour')
    const missing = stop.cards.length - cards.length
    setGone(!cards.length ? "This stop's card isn't on the board now (taken off, put away, or in another board)." : missing ? 'One of its cards is no longer here.' : '')
    if (!cards.length) return
    // a folded card opens for its stop, and folds again after it. A folded section holds its cards (hidden, "inside"
    // it) and lets them go when it opens: the same ones go back in when it folds again. (17 Dec: only the bar folded
    // again, so the section said Empty and its cards lay loose over the board after the tour.)
    const folded = cards.filter(n => n.data.folded).map(n => n.id)
    const held = new Map(folded.map(id => [id, rf.getNodes().filter(n => n.data.inside === id).map(n => n.id)]))
    if (folded.length) rf.setNodes(ns => settle(ns.map(n => (folded.includes(n.id) ? foldNode(n, false) : n)), space))
    // a PDF it points into is drawn by pdf.js for the stop (its words can then be found)
    drawPdf(stop.point && 'text' in stop.point && cards[0].type === 'item' ? cards[0].data.ref : '')
    const box = unionRect(cards.map(n => boxOf(rf.getNode(n.id) ?? n)))
    let cancelled = false
    let tries = 0
    let timer = 0
    const look = () => {
      if (cancelled) return
      const p = stop.point
      const card = cards.length === 1 || p ? nodeEl(cards[0].id) : null
      const found = p && card ? findPoint(card, cards[0].id, p, rf.getViewport().zoom) : null
      if (p && !found && tries++ < 30) {
        // not drawn yet (a PDF, a document still opening): the card meanwhile, then look again
        if (tries === 1) void frame(box, 1.25)
        timer = window.setTimeout(look, 160)
        return
      }
      if (!found?.rect) return void frame(box, 1.25)
      const a = rf.screenToFlowPosition({ x: found.rect.x, y: found.rect.y }, { snapToGrid: false })
      const b = rf.screenToFlowPosition({ x: found.rect.x + found.rect.w, y: found.rect.y + found.rect.h }, { snapToGrid: false })
      const at = { x: a.x, y: a.y, w: Math.max(4, b.x - a.x), h: Math.max(4, b.y - a.y) }
      setPointer({ kind: found.kind, ranges: found.ranges, ...(found.kind === 'text' ? {} : { ring: at }) })
      if (found.ranges && typeof Highlight !== 'undefined') CSS.highlights.set('cockpit-tour', new Highlight(...found.ranges))
      // a big card: closer in on the part it's about, the rest of the card round it. Words: the card's width, their
      // lines in the middle, read at a size that's easy (a page of a PDF is small on the board)
      const area = freeArea()
      const whole = Math.min((area.w - 72) / box.w, (area.h - 72) / box.h)
      const near =
        found.kind === 'text'
          ? { x: box.x, y: Math.max(box.y, at.y - 170), w: box.w, h: Math.min(at.h + 340, box.y + box.h - Math.max(box.y, at.y - 170)) }
          : { x: at.x - 140, y: at.y - 120, w: at.w + 280, h: at.h + 240 }
      const go = found.kind === 'text' ? frame(near, 1.3) : whole >= 0.8 ? frame(box, 1.25) : frame(near, 1.1)
      void go.then(() => !cancelled && remeasure())
    }
    // the ring measured again where the view came to rest (measured while it moved, it can be a frame behind)
    const remeasure = () => {
      const card = nodeEl(cards[0].id)
      const r = card && stop.point ? findPointNoScroll(card, cards[0].id, stop.point) : null
      if (!r) return
      const a = rf.screenToFlowPosition({ x: r.x, y: r.y }, { snapToGrid: false })
      const b = rf.screenToFlowPosition({ x: r.x + r.w, y: r.y + r.h }, { snapToGrid: false })
      setPointer(p => (p?.ring ? { ...p, ring: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y } } : p))
    }
    // (a card just unfolded is drawn first)
    const start = requestAnimationFrame(() => requestAnimationFrame(look))
    return () => {
      cancelled = true
      cancelAnimationFrame(start)
      clearTimeout(timer)
      if (!folded.length) return
      const again = new Set(folded.filter(id => !rf.getNode(id)?.data.folded))
      const back = new Map<string, string>()
      for (const id of again) for (const c of held.get(id) ?? []) back.set(c, id)
      rf.setNodes(ns =>
        ns.map(n => {
          if (again.has(n.id)) return foldNode(n, true)
          const s = back.get(n.id)
          // (one that was taken off or put away meanwhile stays as it is)
          return s && !n.data.inside && !n.data.tucked && spaceOf(n) === space ? { ...n, hidden: true, selected: false, data: { ...n.data, inside: s } } : n
        }),
      )
    }
  }, [run.beat])

  // the ring stays on what it rings when the card's own contents scroll
  useEffect(() => {
    if (!pointer?.ring || !cards.length || !stop?.point) return
    const card = nodeEl(cards[0].id)
    if (!card) return
    let frameId = 0
    const again = () => {
      cancelAnimationFrame(frameId)
      frameId = requestAnimationFrame(() => {
        const r = stop.point && findPointNoScroll(card, cards[0].id, stop.point)
        if (!r) return
        const a = rf.screenToFlowPosition({ x: r.x, y: r.y }, { snapToGrid: false })
        const b = rf.screenToFlowPosition({ x: r.x + r.w, y: r.y + r.h }, { snapToGrid: false })
        setPointer(p => (p ? { ...p, ring: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y } } : p))
      })
    }
    card.addEventListener('scroll', again, true)
    return () => {
      card.removeEventListener('scroll', again, true)
      cancelAnimationFrame(frameId)
    }
  }, [pointer?.kind, cards])

  // the rest of the board dimmed: everything but the stop's cards (and what's in a section that is one)
  const dim = useMemo(() => {
    if (!lit.length) return ''
    const keep = lit.map(id => `[data-id="${CSS.escape(id)}"]`).join(',')
    const ring = cards.map(n => `.tour-on .react-flow__node[data-id="${CSS.escape(n.id)}"]`).join(',')
    const edges = rf
      .getEdges()
      .filter(e => lit.includes(e.source) && lit.includes(e.target))
      .map(e => `.tour-on .react-flow__edge[data-id="${CSS.escape(e.id)}"]`)
    return `.tour-on .react-flow__node:not(${keep}) { opacity: .14; filter: grayscale(.5); }
${ring} { outline: 2.5px solid var(--tour-ring); outline-offset: 6px; border-radius: 14px; }
${edges.length ? `${edges.join(',')} { opacity: 1; }` : ''}`
  }, [lit, cards])

  // ---- the words: said (from the sentence it was on, after a pause), or read; then on to the next stop ------------
  useEffect(() => {
    setSentence(-1)
    if (!stop || !run.playing || manual || speaker === undefined) return
    const from = Math.min(resumeAt.current, sentences.length - 1)
    let stopSaying = () => {}
    let readTimer = 0
    // the voice's end can fail to come (Chromium drops an utterance now and then, and says nothing): a sentence that
    // runs well past its time counts as said, so the stop goes on (a walk-through opens, the next stop comes) instead
    // of waiting for a pause and play to say it again
    let guard = 0
    const watch = (text: string, grace = 0) => {
      clearTimeout(guard)
      guard = window.setTimeout(() => {
        stopSaying()
        tourStopEnded()
      }, (stopSeconds(text, prefs.rate) * 2 + 3 + grace) * 1000)
    }
    const read = () => {
      setSentence(-1)
      readTimer = window.setTimeout(tourStopEnded, stopSeconds(sentences.slice(from).join(' '), prefs.rate) * 1000)
    }
    // (once the view has moved there)
    const wait = window.setTimeout(() => {
      if (speaker && !voiceFailed) {
        // (Kokoro's first sentence may take a few seconds to make: more time before it counts as lost)
        watch(sentences[from] ?? '', speaker.grace)
        stopSaying = speaker.say(sentences, from, prefs.rate, {
          sentence: i => {
            resumeAt.current = i
            setSentence(i)
            watch(sentences[i])
          },
          done: () => {
            clearTimeout(guard)
            tourStopEnded()
          },
          failed: () => {
            clearTimeout(guard)
            setVoiceFailed(true)
            read()
          },
        })
      } else read()
    }, 700)
    return () => {
      clearTimeout(wait)
      clearTimeout(readTimer)
      clearTimeout(guard)
      stopSaying()
    }
  }, [run.beat, run.playing, speaker, prefs.rate, voiceFailed])
  // another voice took over (the voice pack came or went): it gets its own try
  useEffect(() => setVoiceFailed(false), [speaker0?.id])
  // a tour in Kokoro's voice: all its sentences made ahead, the first stops first, while it plays
  useEffect(() => {
    if (!kokoroVoice || manual) return
    void makeAhead(kokoroVoice, [...stops.slice(at), ...stops.slice(0, at)].flatMap(x => sentencesOf(x.say).map(spoken)), true)
  }, [run.id, kokoroVoice]) // eslint-disable-line react-hooks/exhaustive-deps

  // a stop that is a document's walk-through: its words said, the walk-through opens (full screen sets the tour aside),
  // and when it ends the tour goes on to the next stop. Next on the stop instead skips it.
  const board = useBoardActions()
  const expanded = useBoardData(d => d.expanded)
  const walking = useRef(-1)
  // (the showing of the last stop whose walk-through is over: it isn't opened again by itself)
  const walked = useRef(-1)
  useEffect(() => {
    if (!run.ended || !run.playing || !stop?.walk || !cards[0] || walking.current === at || walked.current === run.beat) return
    const t = window.setTimeout(() => {
      walking.current = at
      // (read aloud when the tour speaks: the passages and their notes in the same voice)
      setReadAloud(prefs.on && !!speaker0)
      startWalk({ expand: board.expand, expanded }, { type: cards[0].type === 'note' ? 'note' : 'item', ref: cards[0].data.ref }, 0)
    }, 600)
    return () => clearTimeout(t)
  }, [run.ended, run.playing, at]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (aside || walking.current !== at) return
    walking.current = -1
    if (last) {
      walked.current = run.beat
      tourWalked()
    }
    else tourTo(at + 1, true)
  }, [aside]) // eslint-disable-line react-hooks/exhaustive-deps

  // full screen for a closer look, from the stop (F, or its button; a card's own full screen works too): the tour pauses
  // and steps aside, and comes back at this stop when full screen closes. Files and pages and notes open; two side by side
  const roomy = cards.filter(n => n.type === 'item' || n.type === 'note')
  const openFull = () => {
    if (!roomy.length) return
    const of = (n: CardNode) => ({ type: n.type === 'note' ? ('note' as const) : ('item' as const), ref: n.data.ref as string })
    board.expand(roomy.length === 2 ? { ...of(roomy[0]), beside: of(roomy[1]) } : of(roomy[0]))
  }
  const openFullNow = useRef(openFull)
  openFullNow.current = openFull
  // a document at this stop that has highlights (Claude's, from before the tour): walked through from here on request
  // (T, or its button), read aloud when the tour speaks; the tour waits, and comes back to this stop when it ends
  const items = useBoardData(d => d.items)
  const noteList = useBoardData(d => d.notes?.notes)
  const marksOf = (n: CardNode) => (n.type === 'note' ? noteList?.find(x => x.path === n.data.ref)?.marks : items.find(x => x.id === n.data.ref)?.marks) ?? []
  const marked = stop?.walk ? undefined : roomy.find(n => marksOf(n).length > 0)
  const markCount = marked ? marksOf(marked).length : 0
  const walkMarks = () => {
    if (!marked) return
    setReadAloud(prefs.on && !!speaker0)
    startWalk({ expand: board.expand, expanded }, { type: marked.type === 'note' ? 'note' : 'item', ref: marked.data.ref }, 0)
  }
  const walkMarksNow = useRef(walkMarks)
  walkMarksNow.current = walkMarks

  // a stop done while playing: the next one, a breath later (the last stays, with Done and Start again)
  useEffect(() => {
    if (!run.ended || !run.playing || last || stop?.walk) return
    const t = window.setTimeout(() => tourTo(at + 1, true), 1100)
    return () => clearTimeout(t)
  }, [run.ended, run.playing, last, at])

  // the tour it carries on into at the end (its card's Then play), while that card is here in this space
  const nextId = tour?.next ?? ''
  const nextTitle = useStore(s => {
    const n = nextId ? (s.nodeLookup.get(nextId)?.internals.userNode as CardNode | undefined) : undefined
    return n?.type === 'tour' && (n.data.tour?.stops.length ?? 0) > 0 && spaceOf(n) === space && !n.data.tucked && !n.data.inside ? n.data.title || 'Tour' : ''
  })
  const carryOn = useCallback(() => chainTour(nextId, before.current), [nextId])
  // played by itself to the end: the next tour starts after a few seconds unless the user stays (or touches the board)
  const [stay, setStay] = useState(false)
  useEffect(() => setStay(false), [at])
  const counting = !!nextTitle && !manual && run.playing && !!run.ended && last && !stay
  const [left, setLeft] = useState(NEXT_IN)
  useEffect(() => {
    if (!counting) return
    setLeft(NEXT_IN)
    const t = window.setInterval(() => setLeft(n => n - 1), 1000)
    return () => clearInterval(t)
  }, [counting])
  useEffect(() => {
    if (counting && left <= 0) carryOn()
  }, [counting, left, carryOn])

  const go = useCallback((to: number) => (to < 0 ? undefined : to >= stops.length ? (nextTitle ? carryOn() : endTour()) : tourTo(to)), [stops.length, nextTitle, carryOn])
  const toggle = useCallback(() => {
    // (played again at the end: the last stop's words once more)
    if (run.ended && last) {
      resumeAt.current = 0
      return tourTo(at, true)
    }
    if (run.playing) hush()
    tourPlay(!run.playing)
  }, [run.playing, run.ended, last, at])

  // ---- keys, and a hand on the board pausing it ----------------------------------------------------------------
  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
    const key = (e: KeyboardEvent) => {
      // (the keys are the tour's only while nothing over it has them: a menu, a dialog, a comment box, full screen)
      if (!hasKeys('tour') || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return
      const k = e.key
      // blanked: any key brings the screen back, and does only that
      if (blank) {
        if (k === 'Shift') return
        setBlank(null)
        e.preventDefault()
        return e.stopPropagation()
      }
      // (on one of the panel's buttons, Enter and Space press that button)
      if ((k === 'Enter' || k === ' ') && e.target instanceof HTMLButtonElement && e.target.closest('.tour-panel') && !typed.current.n) return
      // a number, then Enter: that stop
      if (/^[0-9]$/.test(k)) {
        const t = typed.current
        t.n = (Date.now() - t.at < 1500 ? t.n : '') + k
        t.at = Date.now()
      } else if (k === 'Enter' && typed.current.n) {
        const n = Number(typed.current.n)
        typed.current.n = ''
        if (n >= 1 && n <= stops.length) go(n - 1)
      }
      // the keys a presentation clicker sends: → ↓ Space PageDown Enter on, ← ↑ PageUp Backspace back
      else if (k === 'ArrowRight' || k === 'ArrowDown' || k === ' ' || k === 'PageDown' || k === 'Enter') go(at + 1)
      else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace') go(at - 1)
      else if (k === 'Home') go(0)
      else if (k === 'End') go(stops.length - 1)
      else if (k === 'b' || k === 'B' || k === '.' || k === 'w' || k === 'W' || k === ',') {
        if (run.playing) {
          hush()
          tourPlay(false)
        }
        setBlank(k === 'w' || k === 'W' || k === ',' ? 'white' : 'black')
      }
      else if (k === 'h' || k === 'H') setHidden(v => !v)
      else if (k === 'l' || k === 'L') setLaser(v => !v)
      else if (k === 'd' || k === 'D') setPen(v => !v)
      else if (k === 'f' || k === 'F') openFullNow.current()
      else if (k === 't' || k === 'T') walkMarksNow.current()
      else if (!manual && (k === 'p' || k === 'P' || k === 'k' || k === 'K')) toggle()
      else if (!manual && (k === 'm' || k === 'M')) setVoicePrefs({ on: !prefs.on })
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    const hand = (e: Event) => {
      if (aside) return
      const t = e.target as HTMLElement | null
      if (blank && e.type === 'pointerdown') return setBlank(null)
      if (!t?.closest || t.closest('.tour-panel, [data-radix-popper-content-wrapper]')) return
      if (!t.closest('.react-flow')) return
      // (a click that only closes a menu, the voice menu say, is that: the tour plays on)
      if (e.type === 'pointerdown' && document.querySelector('[data-radix-popper-content-wrapper] [role=menu], [data-radix-popper-content-wrapper] [role=listbox]')) return
      if (run.playing) {
        hush()
        tourPlay(false)
      }
    }
    addEventListener('keydown', key, true)
    addEventListener('pointerdown', hand, true)
    addEventListener('wheel', hand, { capture: true, passive: true })
    return () => {
      removeEventListener('keydown', key, true)
      removeEventListener('pointerdown', hand, true)
      removeEventListener('wheel', hand, true)
    }
  }, [go, toggle, at, run.playing, prefs.on, aside, manual, blank, stops.length])

  const ask = () => {
    if (!cards.length) return
    hush()
    tourPlay(false)
    // the comment box opens beside the card: the board moves over first if the box would sit under the panel
    const el = document.querySelector(`.react-flow__node[data-id="${CSS.escape(cards[0].id)}"]`)?.getBoundingClientRect()
    const area = freeArea()
    const over = el ? el.right + 12 + 340 - (area.x + area.w) : 0
    const open = () => emit('comments-open', { id: cards[0].id, ask: true })
    if (el && over > 0) {
      // the card at the free area's left, smaller if the card and the box don't fit side by side
      const v = rf.getViewport()
      const pane = document.querySelector('.react-flow')!.getBoundingClientRect()
      const k = Math.min(1, (area.w - 24) / (el.width + 352))
      const from = rf.screenToFlowPosition({ x: el.left, y: el.top + el.height / 2 })
      const zoom = v.zoom * k
      rf.setViewport({ x: area.x + 12 - pane.left - from.x * zoom, y: el.top + el.height / 2 - pane.top - from.y * zoom, zoom }, { duration: 320, interpolate: 'smooth' })
      setTimeout(open, 360)
    } else open()
  }

  if (!tour || !stop) return null
  const choices = voiceChoices(voices)
  const reading = !speaker || voiceFailed
  // (the system's voice speaks while Kokoro's audio for this tour is still being made)
  const making = !!speaker0?.kokoro && !!clips && clips.ready < clips.total && speaker !== speaker0
  const kokoroVoices = pack?.state === 'ready' ? pack.voices : []
  const where = [stopLabel(stop), pointName(stop.point)].filter(Boolean).join(' · ')
  // (at the end there is nothing left to pause: the button plays the last stop again)
  const pausable = run.playing && !(run.ended && last)
  const minutes = Math.max(1, Math.round(stops.reduce((s, x) => s + stopSeconds(x.say, prefs.rate), 0) / 60))
  return (
    <>
      <style>{dim}</style>
      {pointer?.ring && (
        <ViewportPortal>
          <div
            className={cn('tour-ring', `is-${pointer.kind}`)}
            style={{ transform: `translate(${pointer.ring.x - 6}px, ${pointer.ring.y - 6}px)`, width: pointer.ring.w + 12, height: pointer.ring.h + 12 } as CSSProperties}
            aria-hidden
          />
        </ViewportPortal>
      )}
      {blank &&
        createPortal(
          <div className={cn('tour-blank', `is-${blank}`)} role="button" tabIndex={-1} aria-label="The screen is blank: press any key to bring it back" onClick={() => setBlank(null)} />,
          document.body,
        )}
      {laser && <Laser />}
      {pen && <Pen />}
      {createPortal(
        <aside className={cn('tour-panel', aside && 'is-aside', hidden && 'is-hidden')} aria-hidden={aside || undefined} role="region" aria-label={`Tour: ${title}`} aria-roledescription="tour">
          <header className="tour-top">
            <span className="tour-eyebrow">
              <Route className="size-3.5" strokeWidth={1.75} />
              {manual ? 'Your tour' : `Tour${tour.by ? ` · ${tour.by}` : ''}`}
            </span>
            <Tip label="End the tour (Esc)"><button type="button" className="tour-x" aria-label="End the tour (Esc)" onClick={endTour}>
              <X className="size-4" strokeWidth={1.75} />
            </button></Tip>
          </header>
          <h2 className="tour-title">{title}</h2>
          <div className="tour-progress" role="group" aria-label={`Stop ${at + 1} of ${stops.length}`}>
            <div className="tour-dots">
              {stops.map((s, i) => (
                <Tip label={`${i + 1}. ${s.label || ''}`} key={i}><button type="button" className={cn('tour-dot', i < at && 'is-done', i === at && 'is-now')} aria-label={`Stop ${i + 1}: ${s.label || ''}`} onClick={() => go(i)} /></Tip>
              ))}
            </div>
            <span className="tour-count">
              {at + 1} of {stops.length}
            </span>
          </div>
          <div className="tour-stop" aria-live="polite">
            {where && <p className="tour-where">{where}</p>}
            {gone && <p className="tour-gone">{gone}</p>}
            <p className="tour-say">
              {sentences.map((s, i) => (
                <span key={i} className={cn(!reading && sentence >= 0 && (i === sentence ? 'is-now' : i < sentence ? 'is-said' : 'is-next'))}>
                  {s}{' '}
                </span>
              ))}
            </p>
            {!manual && reading && speaker !== undefined && run.playing && !run.ended && !last && <div key={run.beat} className="tour-timer" style={{ animationDuration: `${stopSeconds(stop.say, prefs.rate)}s`, animationDelay: '0.7s' } as CSSProperties} />}
            {last && (run.ended || (manual && !!nextTitle)) && (
              <div className={cn('tour-end', nextTitle && 'has-next')}>
                {nextTitle ? (
                  <>
                    <p aria-live="polite">
                      Next: <b>{nextTitle}</b>
                      {counting && <span className="tour-next-in">, in {Math.max(0, left)} s</span>}
                    </p>
                    <div className="tour-end-buttons">
                      <button type="button" className="is-main" onClick={carryOn}>
                        <ChevronRight className="size-3.5" strokeWidth={1.75} /> {counting ? 'Play it now' : 'Play it'} <kbd className="tour-kbd">→</kbd>
                      </button>
                      {counting ? (
                        <button type="button" onClick={() => setStay(true)}>
                          Stay here
                        </button>
                      ) : (
                        run.ended && (
                          <button type="button" onClick={() => tourTo(0, true)}>
                            <RotateCcw className="size-3.5" strokeWidth={1.75} /> Start again
                          </button>
                        )
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <p>That's the tour.</p>
                    <button type="button" onClick={() => tourTo(0, true)}>
                      <RotateCcw className="size-3.5" strokeWidth={1.75} /> Start again
                    </button>
                  </>
                )}
              </div>
            )}
            {(roomy.length > 0 || cards.length > 0) && (
            <div className="tour-acts">
            {markCount > 0 && (
              <Tip label="Goes through what's highlighted in it, one part at a time, read aloud when the tour speaks. The tour waits, and comes back here after"><button type="button" className="tour-ask" onClick={walkMarks}>
                <Highlighter className="size-3.5" strokeWidth={1.75} /> Walk through its {markCount} highlight{markCount === 1 ? '' : 's'} <kbd className="tour-kbd">T</kbd>
              </button></Tip>
            )}
            {roomy.length > 0 && (
              <Tip label="Opens it full screen. The tour waits, and comes back here when you close it (Esc)"><button type="button" className="tour-ask" onClick={openFull}>
                <Maximize2 className="size-3.5" strokeWidth={1.75} /> Open full screen <kbd className="tour-kbd">F</kbd>
              </button></Tip>
            )}
            {!!cards.length && (
              <button type="button" className="tour-ask" onClick={ask}>
                <MessageCircle className="size-3.5" strokeWidth={1.75} /> Ask Claude about this
              </button>
            )}
            </div>
            )}
          </div>
          <footer className="tour-controls">
            <Tip label="Back (←)"><button type="button" className="tour-btn" aria-label="Back (←)" disabled={at === 0} onClick={() => go(at - 1)}>
              <ChevronLeft className="size-5" strokeWidth={1.75} />
            </button></Tip>
            {!manual && (
              <Tip label={pausable ? 'Pause (P)' : 'Play (P)'}><button type="button" className="tour-btn is-play" aria-label={pausable ? 'Pause (P)' : 'Play (P)'} onClick={toggle}>
                {pausable ? <Pause className="size-5" strokeWidth={1.75} /> : <Play className="size-5" strokeWidth={1.75} />}
              </button></Tip>
            )}
            <Tip label={last ? 'Done (Esc)' : 'Next (→ or Space)'}><button type="button" className={cn('tour-btn', last && 'is-done')} aria-label={last ? 'Done (Esc)' : 'Next (→ or Space)'} onClick={() => go(at + 1)}>
              {last ? <span className="px-1 text-[13px] font-medium">Done</span> : <ChevronRight className="size-5" strokeWidth={1.75} />}
            </button></Tip>
            <span className="flex-1" />
            {/* the presenter's tools, on every tour (also L and D): a laser dot, and a pen whose strokes fade */}
            <Tip label={laser ? 'Laser pointer on (L)' : 'Laser pointer (L)'}><button type="button" className={cn('tour-btn tour-tool', laser && 'is-on')} aria-pressed={laser} aria-label="Laser pointer (L)" onClick={() => setLaser(v => !v)}>
              <Zap className="size-[18px]" strokeWidth={1.75} />
            </button></Tip>
            <Tip label={pen ? 'Pen on: drag on the board to draw (D)' : 'Pen: draw on the board, the lines fade (D)'}><button type="button" className={cn('tour-btn tour-tool', pen && 'is-on')} aria-pressed={pen} aria-label="Pen: draw on the board, the lines fade (D)" onClick={() => setPen(v => !v)}>
              <PenLine className="size-[18px]" strokeWidth={1.75} />
            </button></Tip>
            {/* sound on or off, a button of its own (it was the first choice in the voice menu, where no one looked for it) */}
            {!manual && (
              <Tip label={prefs.on ? 'Sound on: the words are read aloud. Turn off (M)' : 'Sound off: the words show. Turn on (M)'}><button type="button" className={cn('tour-btn tour-tool tour-sound', !prefs.on && 'is-off')} aria-pressed={prefs.on} aria-label={prefs.on ? 'Sound off (M)' : 'Sound on (M)'} onClick={() => setVoicePrefs({ on: !prefs.on })}>
                {prefs.on ? <Volume2 className="size-[18px]" strokeWidth={1.75} /> : <VolumeX className="size-[18px]" strokeWidth={1.75} />}
              </button></Tip>
            )}
            {!manual && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Tip label={speaker ? `Voice: ${speaker.name}, speed ${prefs.rate}×${making && clips && speaker0 ? `. ${speaker0.name} speaks once this tour's audio is made (${clips.ready} of ${clips.total})` : ''}` : 'Voice and speed'}><button type="button" className="tour-btn tour-voice" aria-label="Voice and speed">
                  <AudioLines className="size-[18px]" strokeWidth={1.75} />
                  {prefs.rate !== 1 && <span className="tour-rate">{prefs.rate}×</span>}
                </button></Tip>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" className="tour-voice-menu">
                <DropdownMenuLabel>Speed</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={String(prefs.rate)} onValueChange={v => setVoicePrefs({ rate: Number(v) })}>
                  {SPEEDS.map(r => (
                    <DropdownMenuRadioItem key={r} value={String(r)} onSelect={e => e.preventDefault()}>
                      {r === 1 ? 'Normal' : `${r}×`}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                {!!(kokoroVoices.length || choices.here.length || choices.online.length) && <DropdownMenuSeparator />}
                <DropdownMenuRadioGroup value={speaker0?.id ?? ''} onValueChange={v => (setVoiceFailed(false), setVoicePrefs({ voice: v, on: true }))}>
                  {!!kokoroVoices.length && <DropdownMenuLabel>Natural voices</DropdownMenuLabel>}
                  {kokoroVoices.map(v => (
                    <DropdownMenuRadioItem key={v.id} value={KOKORO + v.id}>
                      {v.name} ({v.accent})
                    </DropdownMenuRadioItem>
                  ))}
                  {!!choices.here.length && <DropdownMenuLabel>{kokoroVoices.length ? 'System voices' : 'Voices on this computer'}</DropdownMenuLabel>}
                  {choices.here.map(v => (
                    <DropdownMenuRadioItem key={v.voiceURI} value={v.voiceURI}>
                      {voiceName(v)}
                    </DropdownMenuRadioItem>
                  ))}
                  {!!choices.online.length && (
                    <DropdownMenuLabel className="tour-online-label">
                      Online voices <span>(the words are sent to {voiceMaker(choices.online[0])} to be spoken)</span>
                    </DropdownMenuLabel>
                  )}
                  {choices.online.slice(0, 24).map(v => (
                    <DropdownMenuRadioItem key={v.voiceURI} value={v.voiceURI}>
                      {voiceName(v)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                {!kokoroVoices.length && !choices.here.length && !choices.online.length && <DropdownMenuLabel className="tour-online-label">No voices here: the words show instead.</DropdownMenuLabel>}
              </DropdownMenuContent>
            </DropdownMenu>
            )}
          </footer>
          <p className="tour-keys">{manual ? '← → move · Space next · F full screen · H words · L laser · D pen · Esc end' : `← → move · Space next · P pause · M sound · F full screen · L laser · D pen · Esc end · about ${minutes} min`}</p>
        </aside>,
        document.body,
      )}
    </>
  )
}

/** Where a point is now (screen), without scrolling anything: for a ring to follow a card's contents as they scroll. */
function findPointNoScroll(card: HTMLElement, cardId: string, point: TourPoint): Rect | null {
  try {
    if ('cells' in point) {
      const spots = findSpots(cardId, { cells: point.cells }).spots
      return inView(card, card.querySelector(`td[data-at="${CSS.escape(spots[0].name)}"]`), unionRect(spots.map(s => s.rect)))
    }
    if ('at' in point) return unionRect(findSpots(cardId, { at: point.at, series: point.series }).spots.map(s => s.rect))
  } catch {
    return null
  }
  if ('area' in point) return findPoint(card, cardId, point, 1)?.rect ?? null
  const td = [...card.querySelectorAll<HTMLElement>('td[data-at]')].find(td => ((td.querySelector('input, textarea') as HTMLInputElement | null)?.value ?? td.textContent ?? '').toLowerCase().includes(point.text.toLowerCase()))
  return td ? inView(card, td, screenRect(td.getBoundingClientRect())) : null
}

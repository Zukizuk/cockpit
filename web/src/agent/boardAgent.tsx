// The board as UI SDK components, so an agent (Claude Code, through Cockpit's board tools) can read it and use it.
// Nothing here draws anything: each is an invisible component whose value is the data and whose actions do what a
// click would.
// - "Board": the spaces, what the user has selected and has in view; make spaces, sticky notes, journal lines, cards.
// - One component per card, named by its title: so query({ text: "Post ideas" }) finds just that card. Its value says
//   what it is, where (space, selected, in view), a peek at its content and its comments; its actions are the card's.
// - "Later" and "Snippets": the lists themselves.
// Notes are files: a card gives the path, so an agent reads and edits the note where it is, and the board follows.
// Removing anything waits for the person (the bridge's allow). Experimental (spike/ui-sdk-today).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import { useThrottledStore } from '../flowMemo'
import { foundIn } from '../marks'
import { endWalk, startWalk } from '../components/Marked'
import { pdfText } from '../components/PdfView'
import { definePrimitive } from '@ui-sdk/core'
import { createParts } from '@ui-sdk/react/primitive'
import { CLEAR_OF_CONTROLS, boardSince, besideSpot, boxOf, canCaption, contentsOf, foldNode, freeSpot, fromFootprint, heldBy, inTheWay, withRoom, inSection, isSection, isSticky, sectionOf, spaceOf, useBoard, type CardNode, type LinkData, type PlaceOpts } from '../board'
import { betweenEdges, boundsOf, cardsInside, gapBetween, gapToBox, shapeOf, textBounds, unionOf, TEXT_MAX, type Box, type Rect } from '../drawGeo'
import type { BoardCard, BoardLink, CardType, DrawColor, Drawing, InkColor, ShapeColor, ShapeData, ShapeKind, Side as LinkSide, TextSize, TourData, TourPoint, TourStop, ListenData, ListenPart } from '../api'
import { nextChoices, offerTour, packVoiceOf, sentencesOf, spoken, stopSeconds, voicePrefs } from '../tour'
import { makeAhead, packReady } from '../kokoro'
import { CAPTION_MAX, SHAPE_COLORS, SHAPE_KINDS, type Caption } from '../api'
import { captionFirst } from '../cards/CardCaption'
import { get, post, put, recentFailures, type ApiError, type Question, type UpdateStatus, type ShownRead, type Snippet, type StickyColor, type TableData, type StudyDeck, type DraftData } from '../api'
import { newTable, rowsFromText, sortRows } from '../cards/TableCard'
import { newStudy, studySummary } from '../cards/StudyCard'
import { draftHold, draftNow, newDraft, type DraftFields } from '../cards/DraftCard'
import { chartsFollow, newChart } from '../cards/ChartCard'
import { parseChartRef, type ChartKind, type GroupBy } from '../lib/chart'
import { evaluate, hasFormulas, OPEN_END, removeRow, type TableMove } from '../lib/formula'
import { SHADES, colIndex, colLetters, parseRange, rangeName, ruleText, settingOf, stored, typeFrom, withSetting, type ColumnSetting, type Shade, type TableMeta, type When } from '../lib/tableFormat'
import { noteAsRead } from '../components/NotePane'
import { tableLive, tablesRead, useAllTableLive, type GuideStep } from '../lib/tableLive'
import { currentCaller, hasLabel, lookDone, onCardFacts, onCardShows, onOwnQuestion, onOwnSection, onShareAsk, resultLater, safeName } from './bridge'

/** What a page on the board keeps (server/lib/pages.js): its fields, what it keeps itself, its answers and its text as shown. */
type PageKept = { fields?: Record<string, unknown>; data?: Record<string, unknown>; answers?: { question: string; answer: string }[]; shown?: string }
import { ago, appVersion, cardTimesLine, emit, onEvent, useData, type CardTimes } from '../lib'
import { COLORS as INK, baseSize, exportPng, imageUrl, loadImage, type ColorName, type Mark, type Pt } from '../lib/markup'
import { summary } from '../cards/OutputsCard'
import { setVisible, useAgentView } from './view'
import { nobodyListening } from './nobody'
import { pageShows, saysMore } from '../lib/pageShows'
import { touchCard } from './presence'
import { agentSeen } from './seen'
import { layoutDiagram } from '../diagramLayout'
import { boardPicture } from '../lib/boardPicture'
import { cellsText, findSpots, ringAround, shownRect, spotsInside, unionRect } from '../spots'

const words = (s: unknown) => String(s ?? '').trim()
const PEEK = 2000

/** Something named by its id, or by words only it has (titles first). */
function pick<T>(list: T[], which: unknown, id: (t: T) => string, name: (t: T) => string, what: string): T {
  // (a name as given, or as saved: a file name can't hold : / ? and the like, so those are spaces in a saved title)
  const key = (s: string) => safeName(s).toLowerCase()
  const q = key(words(which))
  const all = () => list.map(t => `"${name(t)}"`).slice(0, 30).join(', ') || 'none'
  if (!q) throw new Error(`Name the ${what}. The ${what}s: ${all()}.`)
  const exact = list.find(t => id(t) === which || name(t).toLowerCase() === words(which).toLowerCase()) ?? list.find(t => key(name(t)) === q)
  if (exact) return exact
  const some = list.filter(t => key(name(t)).includes(q))
  if (some.length === 1) return some[0]
  if (some.length > 1) throw new Error(`"${words(which)}" matches ${some.length} ${what}s: ${some.map(t => `"${name(t)}"`).join(', ')}. Use more of the words.`)
  throw new Error(`No ${what} "${words(which)}". The ${what}s: ${all()}.`)
}

// ---- the board -----------------------------------------------------------------------------------------------

/** Whether a shape's words run past its edges, judged as ShapeCard draws them (no screen needed). */
export function wordsOverflow(text: string, w: number, h: number, kind: string): boolean {
  const inset = kind === 'diamond' ? 0.56 : kind === 'ellipse' || kind === 'cloud' ? 0.7 : kind === 'hexagon' || kind === 'parallelogram' ? 0.64 : 1
  const across = Math.max(20, w * inset - 28)
  const per = Math.max(4, Math.floor(across / 6.8))
  const lines = text.split('\n').reduce((n, l) => {
    const bullet = /^\s*([-*•]|\d+[.)])\s+/.test(l)
    const len = l.replace(/^\s*([-*•]|\d+[.)])\s+/, '').replace(/[*`]/g, '').length
    return n + Math.max(1, Math.ceil(len / (bullet ? per - 2 : per)))
  }, 0)
  const pad = kind === 'diamond' ? h * 0.36 : kind === 'database' ? 40 : kind === 'document' ? h * 0.18 + 10 : 24
  return lines * 17.5 + pad > h + 1
}

/** Whether a comment calls an agent: @Claude, @Codex or @agent anywhere in it. */
export const mentionsAgent = (text: string) => /(^|[^\w@])@(claude|codex|agent)\b/i.test(text)

/** What drawDiagram says back: what it drew and where, and anything to fix. */
type DiagramResult = { drawn: { sections: number; shapes: number; arrows: number }; at: { x: number; y: number; w: number; h: number }; replaced?: number; cutOff?: string[]; fixCutOff?: string; overlaps?: string[]; crosses?: string[]; fixCrosses?: string; skipped?: string[]; easier?: string }

/** A drawing on the board, as an agent reads it. */
type DrawingValue = {
  /** d1, d2, ...: stays the same for the drawing's life */
  ref: string
  kind: 'pen' | 'box' | 'text'
  color: string
  /** a loop is a closed pen stroke, a line an open one */
  shape: 'loop' | 'line' | 'box' | 'text'
  text?: string
  bounds: { x: number; y: number; w: number; h: number }
  /** the cards inside a loop or box (titles) */
  around?: string[]
  /** a line: the card nearest each end, when within 60 px of it */
  from?: string
  to?: string
  /** the card nearest it, when nothing above names one */
  near?: string
  /** a loop or box over part of a table or chart: that card, and the cells (with their values) or marks it holds */
  on?: string
  cells?: string
  values?: Record<string, string>
  marks?: { label: string; series?: string; value: string }[]
  madeBy?: string
  selected?: boolean
}

type BoardValue = {
  space: string
  spaces: { name: string; cards: number }[]
  /** the orb's chat: it sees the space shown only (what to do for another) */
  onlyThisSpace?: string
  sections?: string[]
  foldedSections?: string[]
  tuckedSections?: string[]
  /** sections put away on the shelf, with when they come back */
  shelvedSections?: string[]
  /** how many of the cards you can see are on the shelf (each says onShelf) */
  onShelf?: number
  /** cards on the space shown that lie on top of each other ("A" and "B") */
  overlapping?: string[]
  /** cards on the space shown that stick out of the section they're in */
  stickingOut?: string[]
  /** open sections on the space shown with nothing in them */
  emptySections?: string[]
  /** what is drawn on the space shown (pen strokes, boxes and text), in the order drawn */
  drawings?: DrawingValue[]
  selected: string[]
  inView: string[]
  focus?: string[]
  sharing?: string
}
type BoardOptions = {
  value?: BoardValue
  /** a space by its name as listed, or (not listed: nothing in it is shared yet) by its exact name; what to know, if anything */
  onSwitchSpace?: (space: string, listed: boolean) => void | string | Promise<string | void>
  onNewSpace?: (name: string) => void
  onRenameSpace?: (space: string, name: string) => void
  onRemoveSpace?: (space: string) => void
  onAddSticky?: (text: string, space?: string) => Promise<void>
  onJot?: (text: string) => Promise<string>
  onShow?: (target: string, space?: string) => Promise<void>
  onAddTable?: (title: string, rows: string[][], space?: string) => Promise<void>
  /** a study deck: flashcards and quiz questions (the cards are checked by the server) */
  onAddStudy?: (title: string, cards: unknown[], space?: string) => Promise<void>
  /** an email or message draft on the board, the user and Claude writing it together (by: the chat making it) */
  onAddDraft?: (draft: DraftGiven, space?: string, by?: { chat: string; label: string } | null) => Promise<void>
  onTidy?: (section?: string) => void
  onBringTogether?: () => void | Promise<void>
  /** shares the space shown with Claude, once the user has pressed Share (the bridge asks first); what came of it */
  onAskToShare?: () => string
  /** how Cockpit is doing here, in words: for working out what's wrong when the user is stuck */
  onCheckUp?: () => string
  /** a picture of the board as the user sees it, or of the cards and groups named; what it holds goes back through lookDone */
  onLook?: (what: string[]) => Promise<void>
  onLineUp?: (cards: string[]) => void
  /** an extra (Settings > Add-ons) turned on: what was done, in words */
  onTurnOn?: (extra: string) => Promise<string>
  onShelveSection?: (section: string, days?: number) => void
  onFocusOn?: (cards: string[]) => void
  /** Focus ended; or, named, a removal brought back from Recently removed: what came of it */
  onBringBack?: (name?: string) => string | void | Promise<string | void>
  onCompare?: (cards: string[]) => void
  onAddSection?: (title: string, cards: string[]) => void | Promise<void>
  onFitSection?: (section: string) => void
  /** a section moved whole, with what is in it, beside a card or another section */
  onMoveSection?: (section: string, other: string, side: Side) => string
  onRemoveSection?: (section: string, withCards: boolean) => void
  onFoldSection?: (section: string, fold: boolean) => void
  onTuckSection?: (section: string, tuck: boolean) => void
  onDraw?: (spec: Record<string, unknown>) => string
  /** a whole diagram in the Claude whiteboard's format: sections, shapes, words and the arrows between them */
  onDiagram?: (elements: unknown, at?: unknown, replaces?: unknown, space?: string) => DiagramResult
  onEraseDrawing?: (ref: string) => void
  onDrawingToSection?: (ref: string, title: string) => void
  /** a tour of the board: the stops checked (their cards found, what they point at there), made into a tour card and played */
  onTour?: (title: string, stops: StopGiven[], space?: string) => Promise<string>
  /** an explanation to listen to: its parts, made into a listen card */
  onExplain?: (title: string, parts: ListenPart[], space?: string) => Promise<string>
  /** the sections in the space shown (for fitSection) */
  sectionNames?: string[]
}

/** Rows an agent gives: an array of arrays (the first is the header), or text (tab-separated, Markdown or CSV). */
/** Rows to add: arrays of text, or objects by column heading ({ Feature: "…", Status: "…" }), matched to the
 *  table's header where they land (an object used to become one "[object Object]" cell). */
type RowGiven = string[] | Record<string, string>
/** The groups agents took off since the page opened, by name: one named again (it went with the group it was in) isn't a mistake. */
const groupsGone = new Set<string>()
function rowsToAdd(rows: unknown): RowGiven[] {
  if (Array.isArray(rows) && rows.length && rows.every(r => r && typeof r === 'object' && !Array.isArray(r)))
    return rows.map(r => Object.fromEntries(Object.entries(r as object).map(([k, v]) => [k, String(v ?? '')])))
  return rowsOf(rows)
}
/** A whole table's rows, the header first. Given as objects by heading, the headings are the header: those the table
 *  has keep their order, new ones come after. (1 Jan 2027: addTable and setRows refused what addRows takes.) */
function wholeRows(rows: unknown, head: string[] = []): string[][] {
  const given = rowsToAdd(rows)
  if (given.some(Array.isArray)) return given as string[][]
  const key = (h: string) => words(h).toLowerCase()
  const keys = [...new Map((given as Record<string, string>[]).flatMap(r => Object.keys(r)).map(k => [key(k), words(k)])).values()]
  const had = head.filter(h => keys.some(k => key(k) === key(h)))
  const all = [...had, ...keys.filter(k => !had.some(h => key(h) === key(k)))]
  return [all, ...(given as Record<string, string>[]).map(r => all.map(h => r[Object.keys(r).find(k => key(k) === key(h)) ?? ''] ?? ''))]
}
function rowsOf(rows: unknown): string[][] {
  const out = typeof rows === 'string' ? rowsFromText(rows) : Array.isArray(rows) ? rows.map(r => (Array.isArray(r) ? r.map(c => String(c ?? '')) : r && typeof r === 'object' ? null : [String(r ?? '')])) : []
  if (out.some(r => r === null)) throw new Error('Give each row as an array of text in column order, or every row as an object by column heading: not a mix.')
  if (!out.length || !out.some(r => r?.some(c => c.trim()))) throw new Error('Give the rows: an array of arrays of text, the first being the header (or tab-separated text).')
  return out as string[][]
}

/** Study cards as given: a list of { q, a, choices?, hint?, write?, why? } (the server checks each card and says what to fix). */
function cardsOf(cards: unknown): unknown[] {
  if (!Array.isArray(cards) || !cards.length) throw new Error('Give the cards: an array of { q, a, choices?, hint?, write?, why? }, where choices (2 to 6, including a) makes it a quiz question, and why is the explanation shown once they have answered.')
  return cards
}

/** An explanation's parts as given: [{ title?, say }] (or plain strings), checked. */
function partsOf(parts: unknown): ListenPart[] {
  let list = parts
  if (typeof list === 'string' && /^\s*\[/.test(list)) {
    try {
      list = JSON.parse(list)
    } catch {}
  }
  if (typeof list === 'string' && list.trim()) list = [list]
  if (!Array.isArray(list) || !list.length) throw new Error('Give the parts: an array of { title, say } in the order to tell them (say: what is said, plain spoken sentences).')
  if (list.length > 24) throw new Error(`${list.length} parts is too many (24 at most): 3 to 8 parts of a few sentences each, about 2 to 4 minutes in all.`)
  const out = list.map((p, i) => {
    const o = typeof p === 'string' ? { say: p } : p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : null
    const say = o ? words(o.say ?? o.text) : ''
    if (!say) throw new Error(`Part ${i + 1}: give { title, say } (say: what is said there).`)
    if (say.length > 4000) throw new Error(`Part ${i + 1} is ${say.length} characters (4000 at most): split it into two parts.`)
    if (/^\s*([-*•]|\d+[.)]|#{1,6})\s/m.test(say) || /\|.*\|/.test(say)) throw new Error(`Part ${i + 1}: it is heard, not read: say it in plain sentences, no lists, headings or tables.`)
    const title = o ? words(o.title).slice(0, 120) : ''
    return { say, ...(title ? { title } : {}) }
  })
  return out
}

/** A tour stop as given: its card (a title or ref; cards: several shown together; a section by its title), what is said
 *  there, and what it points at inside the card. */
type StopGiven = { cards: string[]; say: string; point?: unknown; walk?: boolean }
function stopsOf(stops: unknown): StopGiven[] {
  let list = stops
  // (some clients send an array as JSON text)
  if (typeof list === 'string' && /^\s*\[/.test(list)) {
    try {
      list = JSON.parse(list)
    } catch {}
  }
  if (!Array.isArray(list) || !list.length) throw new Error('Give the stops: an array of { card, say, point? } in the order to take the user through them (card: a title or ref; cards: several shown together).')
  if (list.length > 40) throw new Error(`${list.length} stops is too many for a tour (40 at most): as many as the content needs, in chapters of 3 to 5; split it into two tours.`)
  return list.map((s, i) => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error(`Stop ${i + 1}: give { card, say, point? }.`)
    const o = s as Record<string, unknown>
    const named = o.cards ?? o.card ?? o.section ?? o.ref
    const cards = (Array.isArray(named) ? named : [named]).map(words).filter(Boolean)
    if (!cards.length) throw new Error(`Stop ${i + 1}: name its card (card: its title or ref; cards: an array to show several together; a section by its title).`)
    const say = words(o.say ?? o.text ?? o.note)
    if (!say) throw new Error(`Stop ${i + 1}: give say, the one to three sentences said at this stop.`)
    if (say.length > 1200) throw new Error(`Stop ${i + 1}: say is ${say.length} characters: keep a stop to about three sentences (under 1,200), and make another stop for the rest.`)
    const point = o.point ?? o.at ?? o.cells ?? o.passage
    const walk = o.walk === true || words(o.walk).toLowerCase() === 'true'
    return { cards, say, ...(point !== undefined && point !== null && point !== '' ? { point } : {}), ...(walk ? { walk } : {}) }
  })
}

/** A draft as given: { to?, subject?, body, kind? } (kind 'email' or 'message'), or its body as text. */
type DraftGiven = Partial<DraftFields> & { kind?: 'email' | 'message' }
function draftOf(given: unknown, need: 'body' | 'any'): DraftGiven {
  // (some clients send an object as JSON text)
  let d = given
  if (typeof d === 'string' && /^\s*\{[^]*\}\s*$/.test(d)) {
    try {
      d = JSON.parse(d)
    } catch {}
  }
  const o = typeof d === 'string' ? { body: d } : d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : null
  if (!o) throw new Error('Give the draft as { to, subject, body } (kind: "message" for a Slack or Teams message), or its body as text.')
  const out: DraftGiven = {}
  for (const k of ['to', 'subject', 'body'] as const) if (o[k] !== undefined && o[k] !== null) out[k] = Array.isArray(o[k]) ? (o[k] as unknown[]).join(', ') : String(o[k])
  const kind = words(o.kind).toLowerCase()
  if (kind) out.kind = /^(message|slack|teams|chat|dm)/.test(kind) ? 'message' : 'email'
  if (need === 'body' && !out.body?.trim()) throw new Error('Give the draft its body: { to, subject, body }.')
  if (need === 'any' && out.to === undefined && out.subject === undefined && out.body === undefined) throw new Error('Give what changes: { to?, subject?, body? } (the whole new body, not just the change).')
  return out
}

const boardPrimitive = definePrimitive({
  name: 'board',
  options: { value: 'value', onSwitchSpace: 'action', onNewSpace: 'action', onRenameSpace: 'action', onRemoveSpace: 'action', onAddSticky: 'action', onJot: 'action', onShow: 'action', onAddTable: 'action', onAddStudy: 'action', onAddDraft: 'action', onTidy: 'action', onBringTogether: 'action', onAskToShare: 'action', onCheckUp: 'action', onLook: 'action', onLineUp: 'action', onTurnOn: 'action', onShelveSection: 'action', onFocusOn: 'action', onBringBack: 'action', onCompare: 'action', onAddSection: 'action', onFitSection: 'action', onMoveSection: 'action', onRemoveSection: 'action', onFoldSection: 'action', onTuckSection: 'action', onDraw: 'action', onDiagram: 'action', onEraseDrawing: 'action', onDrawingToSection: 'action', onTour: 'action', onExplain: 'action', sectionNames: 'value' },
  // pending and error: a card being made (addTable, addSticky, show, addPage) is waited for, so the next step of the
  // same call can use it (UI SDK's act waits while pending)
  state: (options: BoardOptions) => ({ value: options.value ?? { space: 'Main', spaces: [], selected: [], inView: [] }, pending: false, error: null as string | null }),
  sync: options => (options.value === undefined ? {} : { value: options.value }),
  api: context => {
    const v = () => context.store.get().value as BoardValue
    const call = <K extends keyof BoardOptions>(key: K) => {
      const fn = context.options()[key]
      if (typeof fn !== 'function') throw new Error('The board cannot do that here.')
      // (an error a step that took a moment left behind belongs to that step: it would fail the next one too)
      if (!context.store.get().pending && context.store.get().error != null) context.store.set({ error: null })
      return fn as NonNullable<BoardOptions[K]>
    }
    const space = (which: string) => pick(v().spaces, which, s => s.name, s => s.name, 'space').name
    // another space to put it in (the user stays where they are); none: the one shown
    const into = (which: unknown) => (words(which) ? space(words(which)) : undefined)
    const track = <T,>(p: Promise<T>) => {
      context.store.set({ pending: true, error: null })
      p.then(
        () => context.store.set({ pending: false }),
        (e: unknown) => context.store.set({ pending: false, error: e instanceof Error ? ((e as ApiError).details ? `${e.message} (${(e as ApiError).details})` : e.message) : String(e) }),
      )
      return p
    }
    const text = (t: unknown, what = 'text') => {
      const w = words(t)
      if (!w) throw new Error(`Give the ${what}.`)
      return w
    }
    return {
      // (a space it sees nothing in isn't listed, but the user can still want it shown: by its exact name)
      switchSpace: (s: string) => {
        let name: string
        try {
          name = space(s)
        } catch (e) {
          const said = words(s)
          if (!said) throw e
          return call('onSwitchSpace')(said, false) ?? undefined
        }
        return call('onSwitchSpace')(name, true) ?? undefined
      },
      newSpace: (name: string) => call('onNewSpace')(text(name, 'name')),
      renameSpace: (s: string, name: string) => call('onRenameSpace')(space(s), text(name, 'new name')),
      // an empty space taken off (its cards first: removed, or moved with moveToSpace); nothing to lose, so no Allow
      removeSpace: (s: string) => call('onRemoveSpace')(space(s)),
      // (each resolves once the new card is there for the next step of the same call to use)
      addSticky: (t: string, s?: string) => track(call('onAddSticky')(text(t, 'note'), into(s))),
      // a line added to today's journal, not a card: its result says where the text went (13 Dec 2026: a chat that
      // jotted to make a note on the board heard only "done", then looked for the note four calls running)
      jot: (t: string) => track(call('onJot')(text(t, 'thought')).then(r => (resultLater('jot', r), r))),
      // everything in the space, sections whole, packed close together and shown whole
      bringTogether: () => call('onBringTogether')(),
      // how Cockpit is doing (version, extras, cards out of sight and why, recent errors, update): read it first when
      // the user is stuck, then fix what it shows with the actions here
      checkUp: () => call('onCheckUp')(),
      // a picture of the board as the user sees it (nothing named), or of the cards and groups named, with only what
      // this agent may see in it; the picture comes with the answer
      look: (...what: unknown[]) => track(call('onLook')(what.flat().map(words).filter(Boolean))),
      // the user wants something done in a space Claude can't see (nothing shared): ask, with a Share button
      // (the bridge has asked already, with why: this runs only once they've pressed Share)
      askToShare: (_why?: unknown) => call('onAskToShare')(),
      // cards (titles) side by side in a row where the first one is, tops lined up; it stays (unlike focusOn)
      lineUp: (...cards: unknown[]) => {
        const list = cards.flat().map(words).filter(Boolean)
        if (list.length < 2) throw new Error('Name two or more cards to line up.')
        call('onLineUp')(list)
      },
      // an extra the user wants, or that what they asked for needs (the user sees it was turned on)
      turnOn: (extra: string) => call('onTurnOn')(String(extra ?? '').trim().toLowerCase()),
      show: (target: string, s?: string) => track(call('onShow')(text(target, 'path or link'), into(s))),
      // the loose cards packed round the sections; or, given a section, what's in it laid out in rows, the section
      // fitted round it
      tidy: (section?: unknown) => call('onTidy')(words(section) ? pick(context.options().sectionNames || [], section, x => x, x => x, 'section') : undefined),
      // a whole section put away on the shelf with what's in it, for `days` (none: until the user brings it back)
      putSectionOnShelf: (section: string, days?: unknown) => {
        const d = Math.round(Number(days))
        call('onShelveSection')(pick(context.options().sectionNames || [], section, x => x, x => x, 'section'), Number.isFinite(d) && d > 0 ? Math.min(d, 365) : undefined)
      },
      focusOn: (...cards: unknown[]) => {
        const list = cards.flat().map(words).filter(Boolean)
        if (!list.length) throw new Error('Name the card or cards to focus on.')
        call('onFocusOn')(list)
      },
      // (named: a removal from Recently removed, which takes a moment; its words come back as the step's result)
      bringBack: (name?: unknown) => (words(name) ? track(Promise.resolve(call('onBringBack')(words(name))).then(r => (resultLater('bringBack', r), r))) : call('onBringBack')()),
      compare: (a: unknown, b: unknown) => {
        const list = [a, b].flat().map(words).filter(Boolean)
        if (list.length !== 2) throw new Error('Name the two cards to compare.')
        call('onCompare')(list)
      },
      // a section (a titled area) around these cards, in the space shown
      addSection: (title: string, ...cards: unknown[]) => {
        const list = cards.flat().map(words).filter(Boolean)
        if (!list.length) throw new Error('Name the cards to put in the section (an array of titles).')
        const made = call('onAddSection')(words(title) || 'Section', list)
        // (its cards gathered first, into open ground: the section is made once they're there)
        if (made instanceof Promise) return track(made)
      },
      // a section moved whole, what is in it and all, beside a card or another section (right, left, below or above)
      moveSection: (section: string, nextTo: string, side?: string) => {
        const sd = words(side) ? SIDES[words(side).toLowerCase()] : 'right'
        if (!sd) throw new Error('A side is right, left, below or above.')
        if (!words(nextTo)) throw new Error('Say what to put it beside: moveSection(section, card or section, side?).')
        return call('onMoveSection')(pick(context.options().sectionNames || [], section, x => x, x => x, 'section'), words(nextTo), sd)
      },
      // a section made just big enough for what's in it
      fitSection: (section: string) => call('onFitSection')(pick(context.options().sectionNames || [], section, x => x, x => x, 'section')),
      // a section taken off the board: its cards stay, unless withCards is true (it waits for the user's Allow)
      // (one that went with the group it was in, or a moment ago: nothing left to do, and the steps after it still run)
      removeSection: (section: string, withCards?: unknown) => {
        const names = context.options().sectionNames || []
        if (!names.some(n => n.toLowerCase() === words(section).toLowerCase()) && groupsGone.has(words(section).toLowerCase())) return `"${words(section)}" is off the board already: nothing to remove.`
        return call('onRemoveSection')(pick(context.options().sectionNames || [], section, x => x, x => x, 'section'), withCards === true || words(withCards).toLowerCase() === 'true')
      },
      // a section folded to its bar (what's in it out of sight, where it was), or opened again (fold false)
      foldSection: (section: string, fold?: unknown) => call('onFoldSection')(pick(context.options().sectionNames || [], section, x => x, x => x, 'section'), !(fold === false || words(fold).toLowerCase() === 'false')),
      // a section tucked away at the top with what's in it, or brought back (tuck false)
      tuckSection: (section: string, tuck?: unknown) => call('onTuckSection')(pick(context.options().sectionNames || [], section, x => x, x => x, 'section'), !(tuck === false || words(tuck).toLowerCase() === 'false')),
      // a box round cards, a line between two, or some words beside one, drawn on the board; returns the drawing's ref
      draw: (spec: unknown) => {
        if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('Say what to draw: { shape: "box", around: [cards] }, { shape: "line", from: card, to: card }, { shape: "text", text, at: card, side? } or { shape: "circle", on: card, cells | at, label? }.')
        return call('onDraw')(spec as Record<string, unknown>)
      },
      // a diagram drawn as cards: the Claude whiteboard's elements (shape, container, text, arrow), placed in open
      // ground (or beside a card named in at), in one Undo; it says what overlaps, what's cut off and what an arrow crosses
      // (space: another board, where it goes out of sight; the user's view stays put)
      drawDiagram: (elements: unknown, at?: unknown, s?: string) => {
        if (!elements || typeof elements !== 'object') throw new Error('Give the elements: an array of { type: "shape" | "container" | "text" | "arrow", … } as on the Claude whiteboard.')
        const replaces = !Array.isArray(elements) ? (elements as { replaces?: unknown }).replaces : undefined
        return call('onDiagram')(elements, at, replaces, into(s))
      },
      // a diagram Cockpit lays out from its structure (a flow, a cycle, a tree, columns or lanes): every block sized to
      // its words and placed, then drawn as drawDiagram draws
      drawLayout: (spec: unknown, at?: unknown, s?: string) => {
        const { kind, elements } = layoutDiagram(spec)
        const replaces = spec && typeof spec === 'object' ? (spec as { replaces?: unknown }).replaces : undefined
        const { easier: _, ...drawn } = call('onDiagram')(elements, at, replaces, into(s)) as DiagramResult
        return { layout: kind, ...drawn }
      },
      // a drawing taken off (it waits for the user's Allow)
      eraseDrawing: (ref: string) => call('onEraseDrawing')(pick(v().drawings || [], ref, d => d.ref, d => d.ref, 'drawing').ref),
      // a section round the cards a loop or box holds, and the drawing gone
      drawingToSection: (ref: string, title?: string) => call('onDrawingToSection')(pick(v().drawings || [], ref, d => d.ref, d => d.ref, 'drawing').ref, words(title)),
      // a small page (HTML) as a card that keeps what's typed in it: a checklist, a calculator, a form to fill in
      addPage: (title: string, html: unknown, s?: string) => {
        const page = typeof html === 'string' ? html : ''
        if (!page.trim()) throw new Error('Give the page its HTML (a string): a whole page, or just what goes in its body.')
        const where = into(s)
        // (the chat making it: the page's Send goes back to that chat only)
        const by = currentCaller()
        return track(post<{ path: string }>('/api/pages', { title: words(title) || 'Page', html: page, ...(by ? { by } : {}) }).then(r => call('onShow')(r.path, where)))
      },
      addTable: (title: string, rows: unknown, s?: string) => {
        return track(call('onAddTable')(words(title) || 'Table', wholeRows(rows), into(s)))
      },
      // flashcards and quiz questions on a study card: [{ q, a, choices?, hint?, write?, why? }] (choices: 2 to 6, the answer among them; why: shown once answered)
      addStudy: (title: string, cards: unknown, s?: string) => track(call('onAddStudy')(words(title) || 'Flashcards', cardsOf(cards), into(s))),
      // a tour of the board: the user taken through it card by card, the view moving to each stop and its words said
      // aloud; stops [{ card, say, point? }] (point: words, cells, a chart's label, or { area } of a picture)
      tour: (title: unknown, stops: unknown, s?: unknown) => track(call('onTour')(words(title) || 'Tour of the board', stopsOf(stops), into(s)).then(r => (resultLater('tour', r), r))),
      // an explanation to listen to, told as a story in parts (what was done, then found, then decided): a listen card the
      // user plays in the voice tours use, or saves as one audio file; parts [{ title, say }]
      explainAloud: (title: unknown, parts: unknown, s?: unknown) => track(call('onExplain')(words(title) || 'Explanation', partsOf(parts), into(s)).then(r => (resultLater('explainAloud', r), r))),
      // an email or a message for someone, as a draft card the user and Claude both edit: { to, subject, body, kind? }
      addDraft: (draft: unknown, s?: string) => {
        const d = draftOf(draft, 'body')
        // (the chat making it: Check it on the card goes back to that chat)
        const by = currentCaller()
        return track(call('onAddDraft')(d, into(s), by))
      },
    }
  },
  slots: slot => ({ root: slot({ attrs: () => ({ role: 'group' }) }) }),
  agent: { actions: ['switchSpace', 'newSpace', 'renameSpace', 'removeSpace', 'addSticky', 'jot', 'show', 'addPage', 'addTable', 'addStudy', 'addDraft', 'tidy', 'bringTogether', 'askToShare', 'checkUp', 'look', 'lineUp', 'turnOn', 'focusOn', 'bringBack', 'compare', 'addSection', 'fitSection', 'moveSection', 'foldSection', 'tuckSection', 'putSectionOnShelf', 'removeSection', 'drawLayout', 'drawDiagram', 'draw', 'eraseDrawing', 'drawingToSection', 'tour', 'explainAloud'] },
})
const { Root: BoardRoot } = createParts(boardPrimitive, { root: 'div' })

// ---- a card --------------------------------------------------------------------------------------------------

export type CardValue = {
  kind: string
  /** a diagram shape: its outline (rounded, diamond, database…) and fill */
  shape?: string
  fill?: string
  space: string
  selected?: boolean
  inView?: boolean
  folded?: boolean
  /** tucked away at the top edge of the screen */
  tucked?: boolean
  /** its contents hidden (blurred) on the board */
  hidden?: boolean
  color?: string
  /** shared with agents by the user */
  shared?: boolean
  /** a table: how many rows it has under the header */
  rowCount?: number
  /** how many comments it has (read() gives them) */
  comments?: number
  /** its caption's first line (words about it for people, on a tab above it; read() gives all of it) */
  caption?: string
  /** its caption stays open above it */
  captionPinned?: boolean
  /** the agent that wrote its caption (left out: the user did) */
  captionBy?: string
  /** the section it's in (an area on the board with a title) */
  section?: string
  /** out of sight in a folded section (the section's foldSection(name, false) opens it; its bringBack does too) */
  inFoldedSection?: boolean
  /** put away on the shelf (on its own or with its section): when it comes back */
  onShelf?: string
  /** the cards it lies on top of (on the board, where the user sees them overlap) */
  overlaps?: string[]
  /** it sticks out of the section it's in */
  sticksOut?: boolean
  /** made by an agent ("Claude"): one of yours, from this chat or an earlier one */
  madeBy?: string
  /** a link whose page couldn't be read (why): the card offers the user Open in the browser and Try again */
  couldNotRead?: string
  /** a picture (markUp draws on it); drawnOn: it has been drawn on, and the original is kept */
  image?: boolean
  drawnOn?: boolean
  /** arrows to and from the other cards you can see: "→ Title" points to it, "← Title" from it, a label after a colon */
  arrows?: string[]
  /** a study card: how the user did, by each card's last answer ("9 of 12 right, 3 missed"); read() gives the results */
  studied?: string
  /** a table: the block of cells the user has selected in it ("B2:C4"); read() gives them */
  selection?: string
  /** a table: a walk-through of yours is showing, and the step the user is on */
  walkThrough?: string
  /** a document: how many passages you marked in it (markText) */
  marked?: number
  /** a draft: the user pressed Check it (what they want looked at, if they said) */
  checkAsked?: string
  /** a draft: your last change is still marked on it (the user hasn't kept or undone it) */
  yourChangeMarked?: boolean
}
/** What read() gives: a card's contents, asked for one card at a time. */
export type CardContent = {
  title: string
  kind: string
  /** when it came on the board, by whom, and when it last changed ("Added 12 Dec by Claude · changed 2 h ago") */
  onBoard?: string
  file?: string
  url?: string
  /** a note: all its text (up to 20,000 characters); a file or link: the start of what it shows */
  text?: string
  /** a page on the board: what's typed in it (its fields by id, name or place; data: what the page keeps itself) */
  typed?: Record<string, unknown>
  /** a page on the board: each answer with the question or label it sits under, as the user sees them */
  answers?: { question: string; answer: string }[]
  /** a table: its rows, the first being the header (up to 200) */
  rows?: string[][]
  /** a table past 200 rows: how many more there are */
  rowsNotShown?: string
  /** a table with formulas: what each cell shows (a formula's result), beside rows (what's written in it) */
  values?: string[][]
  /** a study card: its cards (a question, its answer, choices for a quiz question, why: the explanation shown once answered) */
  cards?: { q: string; a: string; choices?: string[]; hint?: string; why?: string }[]
  /** a study card: how each card went, by its question: times right, times missed, and the last answer (what was picked, if a quiz question) and when */
  results?: { q: string; right: number; missed: number; last?: { right: boolean; answer?: string; at: string } }[]
  /** a table: its columns' types and highlight rules, by heading */
  columns?: unknown[]
  /** a table: the cells the user has selected (what's written in them, and what they show) */
  selected?: { cells: string; rows: string[][]; values?: string[][] }
  /** a draft: who it's to, its subject (an email) and its body, as the user sees them now, their typing included */
  to?: string
  subject?: string
  body?: string
  comments?: { by: string; text: string; to?: string; quote?: string }[]
  /** its caption: words about it for people, the first line on a tab above it */
  caption?: string
}
type CardOptions = {
  value?: CardValue
  spaces?: string[]
  onComment?: (text: string) => void
  onFold?: (fold: boolean) => void
  onFocus?: () => void
  onMoveToSpace?: (space: string) => void
  onRename?: (title: string) => void | Promise<void>
  onColor?: (color: StickyColor) => void
  /** a diagram shape: its fill (white, yellow, peach, pink, green, blue, purple) */
  onFill?: (color: string) => void
  onRemove?: () => void
  onTuck?: (tuck: boolean) => void
  /** put away on the shelf, for that many days (none: until the user brings it back) */
  onShelf?: (days?: number) => void
  onVeil?: (veil: boolean) => void
  onTable?: (change: TableChange) => Promise<void>
  /** a study card: cards added, or the results cleared */
  onStudy?: (change: { add?: unknown[]; reset?: boolean }) => Promise<void>
  /** a draft: changed in place (only the fields given) */
  onDraft?: (change: DraftGiven) => Promise<void>
  onPlaceNextTo?: (other: string, side: Side) => void
  onWrite?: (change: { text: string; append: boolean }) => Promise<void>
  onRead?: () => CardContent
  onConnect?: (other: string, label: string) => void
  onMoveToSection?: (section: string) => void | string | Promise<void | string>
  /** a picture: marks drawn on it (as the user's Draw on it) */
  onMarkUp?: (marks: unknown) => Promise<void>
  /** a picture: a copy saved as a file (Downloads, or the folder given) */
  onSavePicture?: (folder: string) => Promise<string>
  onFillPage?: (fields: unknown) => Promise<void>
  /** a document (Word, article, markdown): passages lit up, with notes, and maybe walked through */
  onMarkText?: (passages: unknown, walk?: boolean, add?: boolean) => Promise<string>
  onClearMarks?: () => Promise<void>
  /** a tour card: played (from a stop, counted from 1) */
  onPlay?: (from: number) => string
  /** a tour card: the tour it carries on into at its end ('' for none) */
  onThenPlay?: (next: string) => string
  /** its caption written (none: taken off), pinned open or not (left out: as it was) */
  onCaption?: (text: string, pin?: boolean) => string | { said: string; after: Promise<unknown> }
  /** the sections it can go into (for moveToSection) */
  sections?: string[]
  onDisconnect?: (other: string) => void
  /** the other cards' titles (for placeNextTo) */
  others?: string[]
}
export type Side = 'right' | 'left' | 'below' | 'above'
const SIDES: Record<string, Side> = { right: 'right', left: 'left', below: 'below', under: 'below', beneath: 'below', above: 'above', over: 'above', top: 'above', bottom: 'below' }
export type TableChange = {
  setCell?: [row: unknown, column: unknown, text: string]
  addRows?: RowGiven[]
  setRows?: RowGiven[]
  removeRow?: unknown
  sortBy?: [column: unknown, desc: boolean]
  setType?: [column: unknown, type: unknown, options?: unknown]
  highlight?: [column: unknown, when: unknown, value?: unknown, color?: unknown, row?: unknown]
  clearHighlights?: [column?: unknown]
  guide?: unknown
  chart?: [range: unknown, kind?: unknown, by?: unknown, how?: unknown]
}
const COLORS: Record<string, StickyColor> = { yellow: 'yellow', green: 'green', pink: 'pink', orange: 'orange', charcoal: 'ink', ink: 'ink', dark: 'ink', black: 'ink' }

const cardPrimitive = definePrimitive({
  name: 'card',
  options: { value: 'value', spaces: 'value', onComment: 'action', onFold: 'action', onFocus: 'action', onMoveToSpace: 'action', onRename: 'action', onColor: 'action', onFill: 'action', onRemove: 'action', onTuck: 'action', onShelf: 'action', onVeil: 'action', onTable: 'action', onStudy: 'action', onDraft: 'action', onPlaceNextTo: 'action', onWrite: 'action', onRead: 'action', onConnect: 'action', onDisconnect: 'action', onMoveToSection: 'action', onMarkUp: 'action', onSavePicture: 'action', onFillPage: 'action', onMarkText: 'action', onClearMarks: 'action', onPlay: 'action', onThenPlay: 'action', onCaption: 'action', sections: 'value', others: 'value' },
  // pending and error: a change that takes a moment (a note, a table) reports how it went; UI SDK's act waits on them
  // (any error that isn't null counts as a failure, an empty one too)
  state: (options: CardOptions) => ({ value: options.value ?? { kind: 'card', space: 'Main' }, pending: false, error: null as string | null }),
  sync: options => (options.value === undefined ? {} : { value: options.value }),
  api: context => {
    const v = () => context.store.get().value as CardValue
    const call = <K extends keyof CardOptions>(key: K) => {
      const fn = context.options()[key]
      if (typeof fn !== 'function') throw new Error(`A ${v().kind} card can't do that.`)
      return fn as Extract<NonNullable<CardOptions[K]>, (...a: never[]) => unknown>
    }
    const track = <T,>(p: Promise<T>) => {
      context.store.set({ pending: true, error: null })
      p.then(
        () => context.store.set({ pending: false }),
        (e: unknown) => context.store.set({ pending: false, error: e instanceof Error ? ((e as ApiError).details ? `${e.message} (${(e as ApiError).details})` : e.message) : String(e) }),
      )
      return p
    }
    const api = {
      // its contents, for this one card (the overview has only titles and kinds)
      read: () => call('onRead')(),
      comment: (text: string) => {
        const t = words(text)
        if (!t) throw new Error('Give the comment.')
        call('onComment')(t)
      },
      fold: () => call('onFold')(true),
      unfold: () => call('onFold')(false),
      focus: () => call('onFocus')(),
      moveToSpace: (space: string) => call('onMoveToSpace')(pick(context.options().spaces || [], space, s => s, s => s, 'space')),
      rename: (title: string) => {
        const r = call('onRename')(words(title))
        if (r instanceof Promise) return track(r)
      },
      setColor: (color: string) => {
        if (context.options().onFill) {
          const f = words(color).toLowerCase()
          if (!(SHAPE_COLORS as string[]).includes(f)) throw new Error(`A shape's fill is ${SHAPE_COLORS.join(', ')}.`)
          return call('onFill')(f)
        }
        const c = COLORS[words(color).toLowerCase()]
        if (!c) throw new Error('A sticky note is yellow, green, pink, orange or charcoal.')
        call('onColor')(c)
      },
      remove: () => call('onRemove')(),
      tuck: () => call('onTuck')(true),
      // (a card in sight: nothing comes back, and it says so; a removed card is off the board, back only with the user's
      // Undo. 5 Dec 2026: bringBack after a removal said done)
      bringBack: () => {
        const c = v()
        if (!c.tucked && !c.onShelf && !c.inFoldedSection)
          return `Nothing to bring back: it is on the board${c.folded ? ", folded to its bar (unfold() opens it; in Focus, Board's bringBack() ends Focus)" : ', not tucked away, on the shelf or in a folded group'}.`
        return call('onTuck')(false)
      },
      // put away on the shelf (out of the tray at the top too): back in the tray after `days`, or when brought back
      putOnShelf: (days?: unknown) => {
        const d = Math.round(Number(days))
        call('onShelf')(Number.isFinite(d) && d > 0 ? Math.min(d, 365) : undefined)
      },
      hideContents: () => call('onVeil')(true),
      showContents: () => call('onVeil')(false),
      setCell: (row: unknown, column: unknown, text: string) => track(call('onTable')({ setCell: [row, column, String(text ?? '')] })),
      addRows: (rows: unknown) => track(call('onTable')({ addRows: rowsToAdd(rows) })),
      setRows: (rows: unknown) => track(call('onTable')({ setRows: rowsToAdd(rows) })),
      removeRow: (row: unknown) => track(call('onTable')({ removeRow: row })),
      // the rows under the header in order of one column: 'asc' (A to Z, small to big) or 'desc'
      sortBy: (column: unknown, order?: unknown) => track(call('onTable')({ sortBy: [column, /^(desc|z)/i.test(String(order ?? ''))] })),
      // a column's type: text, number, currency (options: the sign), date, choice (options: the choices), checkbox
      setColumnType: (column: unknown, type: unknown, options?: unknown) => track(call('onTable')({ setType: [column, type, options] })),
      // tint the cells of a column that meet a rule: above, below, equals, contains (with a value), empty, overdue, ticked
      highlight: (column: unknown, when: unknown, value?: unknown, color?: unknown, row?: unknown) => track(call('onTable')({ highlight: [column, when, value, color, row] })),
      clearHighlights: (column?: unknown) => track(call('onTable')({ clearHighlights: [column] })),
      // walk the user through cells, step by step: [{ cells: "B2" | ["B2", "C2"] | "B2:B7", say: "…" }]
      walkThrough: (steps: unknown) => track(call('onTable')({ guide: steps })),
      // a chart card beside the table, of a block ("A1:C6": labels in its first column), bar, line or pie
      makeChart: (range: unknown, kind?: unknown, by?: unknown, how?: unknown) => track(call('onTable')({ chart: [range, kind, by, how] })),
      // a study card: more cards at the end, or the results wiped (read() shows the results: what was got right and missed)
      addCards: (cards: unknown) => track(call('onStudy')({ add: cardsOf(cards) })),
      resetResults: () => track(call('onStudy')({ reset: true })),
      // a draft: changed in place, on what you last read (read() first: the user may have changed it)
      setDraft: (change: unknown) => track(call('onDraft')(draftOf(change, 'any'))),
      // a note: add to its end, or write all of it anew (that waits for the user's Allow)
      append: (text: string) => track(call('onWrite')({ text: String(text ?? ''), append: true })),
      setText: (text: string) => track(call('onWrite')({ text: String(text ?? ''), append: false })),
      placeNextTo: (other: string, side?: string) => {
        const s = words(side) ? SIDES[words(side).toLowerCase()] : 'right'
        if (!s) throw new Error('A side is right, left, below or above.')
        call('onPlaceNextTo')(pick(context.options().others || [], other, x => x, x => x, 'card'), s)
      },
      // an arrow from this card to another (with a label, or a new label on the one already there); disconnect takes
      // the arrows between the two away (that waits for the user's Allow)
      connectTo: (other: string, label?: string) => call('onConnect')(pick(context.options().others || [], other, x => x, x => x, 'card'), words(label)),
      // into a section (a titled area): beside what's in it, the section growing to hold it
      moveToSection: (section: string) => call('onMoveToSection')(pick(context.options().sections || [], section, x => x, x => x, 'section')),
      disconnect: (other: string) => call('onDisconnect')(pick(context.options().others || [], other, x => x, x => x, 'card')),
      // a picture: arrows, boxes, circles, labels and blurs drawn on it (places as fractions of its width and height)
      markUp: (marks: unknown) => track(call('onMarkUp')(marks)),
      // a picture: a copy saved as a file on the PC (Downloads, or the folder given: a full path); brings back where
      savePicture: (folder?: string) => track(call('onSavePicture')(words(folder)).then(r => (resultLater('savePicture', r), r))),
      // a working page (a form Claude made): fill in its boxes as it is, no second copy. { "#id": text, "#box": true },
      // keys as read() gives them under typed.fields
      fill: (fields: unknown) => track(call('onFillPage')(fields)),
      // a document: passages lit up where they are (words copied from read(), a sentence or a few each), each with an
      // optional note, in reading order; walk: true goes through them one by one with the person
      markText: (passages: unknown, walk?: unknown, add?: unknown) =>
        track(Promise.resolve(call('onMarkText')(passages, walk === true || words(walk).toLowerCase() === 'true', add === true || words(add).toLowerCase() === 'true')).then(r => (resultLater('markText', r), r))),
      clearMarks: () => track(call('onClearMarks')()),
      // a tour card: takes the user through it again, from the start or from a stop (1 is the first)
      play: (from?: unknown) => call('onPlay')(Math.max(1, Math.round(Number(from)) || 1)),
      // a tour card: another tour in its space that plays on from its end (its title or ref; "" for none)
      thenPlay: (next?: unknown) => call('onThenPlay')(words(next)),
      // words about the card for people: its first line on a tab above it, the rest a click away; pin keeps it open;
      // "" takes it off (the user's own caption waits for their Allow, agent/bridge.ts)
      setCaption: (text: unknown, pin?: unknown) => {
        if (typeof text !== 'string') throw new Error('Give the caption as text ("" takes it off).')
        const p = pin === true || pin === 'true' ? true : pin === false || pin === 'false' ? false : undefined
        const r = call('onCaption')(text, p)
        if (typeof r === 'string') return r
        // (pinned: the step waits while the card moves clear of what its open caption lies on, if it must. Its words
        // are said now: what a promise resolves to isn't passed on, UI SDK reports "done")
        track(r.after)
        return r.said
      },
    }
    // a change that failed leaves its error on the card for act to report; the next action starts clean (a read after a
    // refused setDraft was reported as that refusal again)
    const all: Record<string, (...a: unknown[]) => unknown> = {}
    for (const k of Object.keys(api) as (keyof typeof api)[]) {
      const fn = api[k] as (...a: unknown[]) => unknown
      all[k] = (...a: unknown[]) => {
        if (context.store.get().error) context.store.set({ error: null })
        return fn(...a)
      }
    }
    // only what this kind of card does: an agent sees a note's, a table's or a sticky note's own actions, not all of
    // them on every card (UI SDK lists each function the api has, as it is when asked)
    const only: [(o: CardOptions) => boolean, (keyof typeof api)[]][] = [
      [o => !!o.onTable, ['setCell', 'addRows', 'setRows', 'removeRow', 'sortBy', 'setColumnType', 'highlight', 'clearHighlights', 'walkThrough', 'makeChart']],
      [o => !!o.onStudy, ['addCards', 'resetResults']],
      [o => !!o.onDraft, ['setDraft']],
      [o => !!o.onWrite, ['append', 'setText']],
      [o => !!o.onColor || !!o.onFill, ['setColor']],
      [o => !!o.onRename, ['rename']],
      [o => !!o.onMarkUp, ['markUp']],
      [o => !!o.onSavePicture, ['savePicture']],
      [o => !!o.onFillPage, ['fill']],
      [o => !!o.onMarkText, ['markText', 'clearMarks']],
      [o => !!o.onPlay, ['play', 'thenPlay']],
      [o => !!o.onCaption, ['setCaption']],
    ]
    // fitted again as the card's options change, in this same object: a file's card can come before what it holds is
    // known (a document to mark, a page to fill, a picture to draw on), and a card made again for it would lose its
    // ref when its title changes with it (13 Dec: markText refused on cards show had just made)
    const live: Record<string, (...a: unknown[]) => unknown> = {}
    let was = ''
    const fit = (o: CardOptions) => {
      const on = only.map(([has]) => has(o))
      const now = on.map(Number).join('')
      if (now === was) return
      was = now
      const off = new Set(only.flatMap(([, names], i) => (on[i] ? [] : (names as string[]))))
      for (const k of Object.keys(live)) delete live[k]
      // (all of them again, in the same order: the list an agent sees doesn't reshuffle)
      for (const k of Object.keys(all)) if (!off.has(k)) live[k] = all[k]
    }
    fit(context.options())
    context.onOptions(o => {
      fit(o as CardOptions)
    })
    return live as Partial<typeof api> as typeof api
  },
  slots: slot => ({ root: slot({ attrs: () => ({ role: 'group' }) }) }),
  agent: { actions: ['read', 'comment', 'fold', 'unfold', 'focus', 'moveToSpace', 'rename', 'setColor', 'tuck', 'putOnShelf', 'bringBack', 'hideContents', 'showContents', 'setCell', 'addRows', 'setRows', 'removeRow', 'sortBy', 'setColumnType', 'highlight', 'clearHighlights', 'walkThrough', 'makeChart', 'addCards', 'resetResults', 'setDraft', 'append', 'setText', 'placeNextTo', 'connectTo', 'disconnect', 'moveToSection', 'markUp', 'savePicture', 'fill', 'markText', 'clearMarks', 'play', 'thenPlay', 'setCaption', 'remove'] },
})
const { Root: CardRoot } = createParts(cardPrimitive, { root: 'div' })

// ---- Later -------------------------------------------------------------------------------------------------

type LaterItem = { id: string; title: string; url?: string; state: string }
type LaterOptions = { value?: { title: string; state: string }[]; items?: LaterItem[]; onAdd?: (t: string) => void; onSetState?: (id: string, state: string) => void; onRemove?: (id: string) => void }
const STATES: Record<string, string> = { check: 'todo', 'to check': 'todo', todo: 'todo', reading: 'reading', done: 'done' }

const laterPrimitive = definePrimitive({
  name: 'later-list',
  options: { value: 'value', items: 'value', onAdd: 'action', onSetState: 'action', onRemove: 'action' },
  state: (options: LaterOptions) => ({ value: options.value ?? [] }),
  sync: options => (options.value === undefined ? {} : { value: options.value }),
  api: context => {
    const list = () => context.options().items ?? []
    const item = (which: string) => pick(list(), which, x => x.id, x => x.title, 'item').id
    const call = <K extends keyof LaterOptions>(key: K) => context.options()[key] as NonNullable<LaterOptions[K]>
    return {
      add: (linkOrNote: string) => {
        const t = words(linkOrNote)
        if (!t) throw new Error('Give a link or a note.')
        call('onAdd')(t)
      },
      setState: (which: string, state: string) => {
        const s = STATES[words(state).toLowerCase()]
        if (!s) throw new Error('A state is "to check", "reading" or "done".')
        call('onSetState')(item(which), s)
      },
      remove: (which: string) => call('onRemove')(item(which)),
      // the items with their links (the list itself shows titles and states only)
      read: () => list().map(({ title, url, state }) => ({ title, ...(url ? { url } : {}), state })),
    }
  },
  slots: slot => ({ root: slot({ attrs: () => ({ role: 'group' }) }) }),
  agent: { actions: ['read', 'add', 'setState', 'remove'] },
})
const { Root: LaterRoot } = createParts(laterPrimitive, { root: 'div' })

// ---- Questions ---------------------------------------------------------------------------------------------
// What an agent asks instead of stopping: the question with its best guess, which it carries on with; the person
// answers on the board when they like, and the agent reads the answers when it next looks.

type QuestionItem = { id: string; question: string; guess?: string; about?: string; choices?: string[]; answer?: string; kind?: 'plan'; state: 'open' | 'answered' }
type QuestionOptions = { value?: { question: string; state: string }[]; items?: QuestionItem[]; onAsk?: (question: string, guess: string, about: string, choices: string[]) => void; onPropose?: (plan: string, about: string) => void; onRemove?: (id: string) => void }

const questionPrimitive = definePrimitive({
  name: 'question-list',
  options: { value: 'value', items: 'value', onAsk: 'action', onPropose: 'action', onRemove: 'action' },
  state: (options: QuestionOptions) => ({ value: options.value ?? [] }),
  sync: options => (options.value === undefined ? {} : { value: options.value }),
  api: context => {
    const list = () => context.options().items ?? []
    const call = <K extends keyof QuestionOptions>(key: K) => context.options()[key] as NonNullable<QuestionOptions[K]>
    return {
      // choices: a few answers to pick from (2 to 8; the person can still write something else)
      ask: (question: string, guess?: string, about?: string, choices?: unknown) => {
        const q = words(question)
        if (!q) throw new Error('Give the question.')
        const options = Array.isArray(choices) ? choices.map(words).filter(Boolean) : []
        if (Array.isArray(choices) && options.length < 2) throw new Error('Give at least two choices, or none.')
        call('onAsk')(q, words(guess), words(about), options)
      },
      // Approve on the board: a change you'd make to the board, for the person to say Do it or Don't. Their click
      // wakes a chat that's listening (wait-ping); make the change only after "Do it"
      propose: (plan: string, about?: string) => {
        const p = words(plan)
        if (!p) throw new Error('Say what you would change on the board, in one line.')
        call('onPropose')(p, words(about))
      },
      // every question with your guess and the person's answer (an open one: your guess stands)
      read: () => list().map(({ id: _id, ...q }) => q),
      remove: (which: string) => call('onRemove')(pick(list(), which, x => x.id, x => x.question, 'question').id),
    }
  },
  slots: slot => ({ root: slot({ attrs: () => ({ role: 'group' }) }) }),
  agent: { actions: ['ask', 'propose', 'read', 'remove'] },
})
const { Root: QuestionRoot } = createParts(questionPrimitive, { root: 'div' })

// ---- Snippets ----------------------------------------------------------------------------------------------

type SnippetItem = { id: string; title: string; secret: boolean; text?: string }
type SnippetOptions = { value?: { title: string; secret: boolean }[]; items?: SnippetItem[]; onAdd?: (text: string, title: string) => void; onRemove?: (id: string) => void }

const snippetPrimitive = definePrimitive({
  name: 'snippet-list',
  options: { value: 'value', items: 'value', onAdd: 'action', onRemove: 'action' },
  state: (options: SnippetOptions) => ({ value: options.value ?? [] }),
  sync: options => (options.value === undefined ? {} : { value: options.value }),
  api: context => {
    const list = () => context.options().items ?? []
    const call = <K extends keyof SnippetOptions>(key: K) => context.options()[key] as NonNullable<SnippetOptions[K]>
    return {
      add: (text: string, title?: string) => {
        const t = String(text ?? '')
        if (!t.trim()) throw new Error('Give the text to keep.')
        call('onAdd')(t, words(title))
      },
      remove: (which: string) => call('onRemove')(pick(list(), which, x => x.id, x => x.title, 'snippet').id),
      // one snippet's text (a secret's is never given)
      read: (which: string) => {
        const sn = pick(list(), which, x => x.id, x => x.title, 'snippet')
        return sn.secret ? { title: sn.title, secret: true, text: '(a secret: its text is never shown)' } : { title: sn.title, text: sn.text ?? '' }
      },
    }
  },
  slots: slot => ({ root: slot({ attrs: () => ({ role: 'group' }) }) }),
  agent: { actions: ['read', 'add', 'remove'] },
})
const { Root: SnippetRoot } = createParts(snippetPrimitive, { root: 'div' })

// ---- on the page -------------------------------------------------------------------------------------------

/** What Claude last read of each draft (by its file): a change is made on that, never on something it hasn't seen. */
const draftReads = new Map<string, DraftFields>()
const KIND: Record<string, string> = { shape: 'shape', item: 'file or link', note: 'note', outputs: 'Claude outputs', tasks: 'today', tracker: 'tracker', command: 'command', later: 'later', snippets: 'snippets', folder: 'folder', table: 'table', study: 'study cards', draft: 'email draft', questions: 'questions', chart: 'chart', tour: 'tour', listen: 'audio explanation', chat: 'chat' }
/** What a tour stop points at, as read() says it: " (cells B2:C4)", " (at Aug)", ' (the words "…")'. */
const pointText = (p: TourPoint | undefined) =>
  !p ? '' : 'cells' in p ? ` (cells ${p.cells})` : 'at' in p ? ` (at ${p.at}${p.series ? `, ${p.series}` : ''})` : 'area' in p ? ` (area ${p.area.join(', ')})` : ` (the words "${p.text.length > 80 ? `${p.text.slice(0, 80)}…` : p.text}")`
/** The title of the section a card is in ("Section" for one with no title), or '' for none. */
const sectionTitle = (n: CardNode, all: CardNode[]) => {
  // held by a folded or tucked section: that one
  const s = n.data.inside ? all.find(x => x.id === n.data.inside) : sectionOf(n, all)
  return s ? s.data.title || 'Section' : ''
}
/** Held out of sight by a section: tucked away with it (if it, or one holding it, is tucked), or folded in it. */
const heldState = (n: CardNode, all: CardNode[]): '' | 'folded' | 'tucked' => {
  if (!n.data.inside) return ''
  for (let x: CardNode | undefined = n, i = 0; x?.data.inside && i < 6; i++) {
    x = all.find(y => y.id === x!.data.inside)
    if (x?.data.tucked) return 'tucked'
  }
  return 'folded'
}
/** On the shelf (itself, or a section holding it): when it comes back (0: when brought back), or -1 for not shelved. */
const shelfOf = (n: CardNode, all: CardNode[]): number => {
  for (let x: CardNode | undefined = n, i = 0; x && i < 7; i++) {
    if (x.data.shelf) return x.data.shelf.until ?? 0
    x = x.data.inside ? all.find(y => y.id === x!.data.inside) : undefined
  }
  return -1
}
/** When a shelved card comes back, in words. */
const backWhen = (until: number) =>
  until > 0 ? `until ${new Date(until).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}` : 'until the user brings it back'
type Row = [id: string, type: string, ref: string, space: string, folded: boolean, selected: boolean, inView: boolean, color: string, tucked: boolean, veiled: boolean, mark: string, section: string, held: '' | 'folded' | 'tucked', shelf: number, madeBy: string, shape: string, tour: string, caption: string]
type Built = { id: string; type: string; ref: string; title: string; value: CardValue; content: Omit<CardContent, 'text'> & { peek?: string }; mark: string; spaceId: string; stops?: TourStop[] }

/** A tour's stops in words, one a line; one with a card in `unseen` says only that. */
const stopsText = (stops: TourStop[], unseen?: Set<string>) =>
  stops.map((s, i) => `${i + 1}. ${unseen && s.cards.some(x => unseen.has(x)) ? '(a card not shared with you)' : `${s.label || s.cards.join(', ')}${pointText(s.point)}: ${s.say}`}`).join('\n')

export function BoardAgent() {
  const board = useBoard()
  const boardNow = useRef(board)
  boardNow.current = board
  /** whether the Focus that's on is one an agent turned on (focusOn, a moment before it came on), not the person */
  const focusByAgent = useRef(false)
  const agentFocusAt = useRef(0)
  useEffect(() => {
    focusByAgent.current = board.focusing && Date.now() - agentFocusAt.current < 2000
    if (board.focusing) agentFocusAt.current = 0
  }, [board.focusing])
  const rf = useReactFlow<CardNode>()
  // the cards, as a string, so this only redraws when one is added, taken off, folded or selected (looked at a few
  // times a second, and never on a pan: whether a card is in view is kept apart, just below)
  const cardsKey = useThrottledStore(s => {
    const all = s.nodes as CardNode[]
    return JSON.stringify(
      // a section isn't a card: each card says which section it's in
      all.filter(n => !isSection(n)).map(n => {
        const d = n.data as CardNode['data']
        return [n.id, n.type, d.ref, spaceOf(n as CardNode), !!d.folded, !!n.selected, false, d.color || '', !!d.tucked, !!d.veiled, d.agents || '', sectionTitle(n, all), heldState(n, all), shelfOf(n, all), d.madeBy || '', d.shape ? JSON.stringify(d.shape) : '', d.tour ? JSON.stringify({ title: d.title || '', stops: d.tour.stops }) : d.listen ? JSON.stringify({ title: d.title || '', parts: d.listen.parts }) : '', d.caption ? JSON.stringify(d.caption) : ''] as Row
      }),
    )
  })
  // the cards in view, by id: this moves with every pan, so it is a short list worked out a few times a second
  const seenKey = useThrottledStore(
    s => {
      const [tx, ty, z] = s.transform
      const x0 = -tx / z
      const y0 = -ty / z
      const x1 = (s.width - tx) / z
      const y1 = (s.height - ty) / z
      let out = ''
      for (const n of s.nodes as CardNode[]) {
        if (n.hidden || isSection(n)) continue
        const w = n.measured?.width ?? n.width ?? 0
        const h = n.measured?.height ?? n.height ?? 0
        if (n.position.x < x1 && n.position.x + w > x0 && n.position.y < y1 && n.position.y + h > y0) out += (out ? ',' : '') + n.id
      }
      return out
    },
    // (what's in view changes on every frame of a pan: looked at a few times a second, which is enough for an agent)
    { onlyCards: false, ms: 150 },
  )
  const inView = useMemo(() => new Set(seenKey ? seenKey.split(',') : []), [seenKey])
  const snippets = useData(() => get<Snippet[]>('/api/snippets'), [], { refreshOn: ['snippets'] })
  // the tables on the board, read so an agent sees their rows
  const tableRefs = useMemo(() => [...new Set((JSON.parse(cardsKey) as Row[]).filter(r => r[1] === 'table').map(r => r[2]))].sort(), [cardsKey])
  // what is selected in each table, and any walk-through showing
  const live = useAllTableLive()
  const tablesHad = useRef(new Set<string>()) // (from its card's own read the first time, from the file after that)
  const tables = useData(
    () => Promise.all(tableRefs.map(p => (!tablesHad.current.has(p) && tablesHad.current.add(p) && tablesRead.get(p)) || get<TableData>(`/api/tables?p=${encodeURIComponent(p)}`).catch(() => null))),
    [tableRefs.join('|')],
    { refreshOn: ['tables'] },
  )
  // the study decks on the board, read so an agent sees their cards and how the user did
  const studyRefs = useMemo(() => [...new Set((JSON.parse(cardsKey) as Row[]).filter(r => r[1] === 'study').map(r => r[2]))].sort(), [cardsKey])
  const decks = useData(
    () => Promise.all(studyRefs.map(p => get<StudyDeck>(`/api/study?p=${encodeURIComponent(p)}`).catch(() => null))),
    [studyRefs.join('|')],
    { refreshOn: ['study'] },
  )
  // the drafts on the board, read so an agent sees who they're to and what they say
  const draftRefs = useMemo(() => [...new Set((JSON.parse(cardsKey) as Row[]).filter(r => r[1] === 'draft').map(r => r[2]))].sort(), [cardsKey])
  const draftList = useData(
    () => Promise.all(draftRefs.map(p => get<DraftData>(`/api/drafts?p=${encodeURIComponent(p)}`).catch(() => null))),
    [draftRefs.join('|')],
    { refreshOn: ['drafts'] },
  )
  const notes = board.notes
  // the first lines of the notes Claude has just written, by path, until the notes list has them
  const madeTitles = useRef(new Map<string, string>())
  const [madeTick, setMadeTick] = useState(0)
  const notesRef = useRef(notes)
  notesRef.current = notes
  const sep = notes?.root.includes('\\') ? '\\' : '/'
  const spaceName = (id: string) => board.spaces.find(s => s.id === id)?.name ?? 'Main'
  const spaceId = (name: string) => board.spaces.find(s => s.name === name)?.id ?? 'main'
  const said = (t: string) => board.toast(t)
  /** What Claude did, said with Undo (a rewrite isn't asked first: acting at once with Undo replaced the Allow). */
  const undoable = (t: string, back: () => Promise<unknown>) =>
    board.toast(t, { label: 'Undo', ms: 10_000, run: () => void back().then(() => board.toast('Put back as it was'), (e: Error) => board.toast(e.message)) })
  // An extra (Settings > Add-ons) the user wants, or that what they asked for needs: Claude turns it on (it says so),
  // rather than sending them off to Settings. Not the cloud space: that needs their VPS connected.
  const turnOn = async (extra: string) => {
    const name = ({ tables: 'Tables', journal: 'Journal', dictionary: 'Dictionary' } as Record<string, string>)[extra]
    if (!name)
      throw new Error(extra === 'cloud' ? "The cloud space needs the user to connect their VPS (Settings > Add-ons > Cloud space): it can't be turned on from here." : `No extra "${extra}": it's tables, journal or dictionary.`)
    // (as saved, not as this page last heard: Settings may be open in another window)
    const saved = await get<{ extras?: Record<string, boolean> }>('/api/config').catch(() => null)
    if (saved ? saved.extras?.[extra] : board.prefs.extras[extra as 'tables']) return `${name} is on already.`
    await post('/api/config', { extras: { [extra]: true } })
    await Promise.resolve(board.reloadPrefs())
    said(`Claude turned on ${name} (Settings > Add-ons)`)
    return `Turned on ${name}.`
  }

  // A check-up of Cockpit on this computer, in words, for Claude to work out what's wrong when the user is stuck: what
  // is on and off, where cards out of sight are (and why), what failed lately, and the update. Never card contents.
  const updateNow = useData(() => get<UpdateStatus>('/api/update'), [], { refreshEvery: 3_600_000 })
  const checkUp = () => {
    const update = updateNow.data
    const cfg = { extras: board.prefs.extras as Record<string, boolean>, tips: board.prefs.tips, agentAccess: { 'claude-code': access } as Record<string, string> }
    // (only the spaces and cards it may see: a private space isn't named, nor its cards counted)
    const all = rf.getNodes().filter(n => visibleIds.has(n.id) || sectionList.some(s => s.id === n.id))
    const here = all.filter(n => spaceOf(n) === board.space)
    const open = openSpaces.some(s => s.id === board.space)
    const count = (f: (n: CardNode) => boolean) => here.filter(f).length
    const spaceName = (id: string) => board.spaces.find(s => s.id === id)?.name ?? 'Main'
    const elsewhere = openSpaces.filter(s => s.id !== board.space).map(s => `${s.name} ${all.filter(n => spaceOf(n) === s.id).length}`)
    const fails = recentFailures().map(f => `${new Date(f.at).toLocaleTimeString()} ${f.where}: ${f.error}`)
    const on = (x?: boolean) => (x ? 'on' : 'off')
    return [
      `Cockpit ${appVersion()} on ${navigator.platform}.`,
      `Extras: Tables ${on(cfg?.extras?.tables)}, Journal ${on(cfg?.extras?.journal)}, Dictionary ${on(cfg?.extras?.dictionary)}, cloud space ${on(cfg?.extras?.cloud)}. Tips ${on(cfg?.tips !== false)}.`,
      `What Claude may see: ${cfg?.agentAccess?.['claude-code'] ?? 'shared'} (private cards and spaces are never shown).`,
      `${open ? `Space "${spaceName(board.space)}"` : 'The space shown (not shared with you)'}: ${here.length} cards you may see${notSeenHere && open ? ` (${notSeenHere} more not shared with you)` : ''}; ${count(n => !!n.data.tucked)} tucked away (Tucked tray at the top), ${count(n => !!n.data.shelf)} on the shelf, ${count(n => !!n.data.inside)} inside folded sections, ${count(n => !n.hidden && !!n.data.folded)} folded to their bars, ${count(n => !!n.data.veiled)} with contents hidden (H), ${count(n => !!n.data.locked)} locked.`,
      elsewhere.length ? `Other spaces: ${elsewhere.join(', ')}.` : 'No other spaces you may see.',
      board.focusing ? 'Focus is on (other cards put aside out of sight): bringBack() ends it.' : '',
      update ? (update.error ? `Update: ${update.error}.` : update.available ? `Update ${update.latest?.version} is ready to install (Settings > Updates).` : `Up to date (${update.current}).`) : '',
      fails.length ? `Errors in this window lately (also in ~/.cockpit/server.log):\n${fails.join('\n')}` : 'No errors in this window lately.',
    ]
      .filter(Boolean)
      .join('\n')
  }

  const cards: Built[] = useMemo(() => {
    const spaceOfId = (id: string) => board.spaces.find(s => s.id === id)?.name ?? 'Main'
    const built = (JSON.parse(cardsKey) as Row[]).map(([id, type, ref, space, folded, selected, , color, tucked, veiled, mark, section, held, shelf, madeBy, shapeJson, tourJson, captionJson]) => {
      const shape = shapeJson ? (JSON.parse(shapeJson) as ShapeData) : null
      const caption = captionJson ? (JSON.parse(captionJson) as Caption) : null
      const tour = tourJson ? (JSON.parse(tourJson) as { title: string; stops: TourStop[]; parts?: ListenPart[] }) : null
      let title = KIND[type] ?? type
      let file: string | undefined
      let url: string | undefined
      let peek: string | undefined
      let picture: '' | 'image' | 'drawn' = ''
      let couldNotRead = ''
      let chartOf = ''
      if (type === 'item') {
        const e = board.items.find(x => x.id === ref)
        if (e?.format === 'image') picture = e.original ? 'drawn' : 'image'
        title = e?.title || 'File'
        if (e?.url) url = e.url
        if (e?.readError) couldNotRead = e.readError
        else if (e?.path && e.kind === 'file') file = e.path
        peek = e?.excerpt
      } else if (type === 'note') {
        const n = notes?.notes.find(x => x.path === ref)
        // a note with nothing in it and no title is named by its file (a time stamp): it's "Untitled" to an agent
        const stem = (ref.split('/').pop() || '').replace(/\.(md|markdown|txt)$/i, '')
        // (a note Claude has just written is called by its first line at once: the notes list has it a moment later)
        const own = (n?.title && n.title !== stem ? n.title : n?.excerpt?.split('\n').find(l => l.trim())?.trim()) || madeTitles.current.get(ref)
        title = /^journal\//.test(ref) ? `Journal ${ref.slice(8, 18)}` : own || (isSticky(type, ref) ? 'Untitled sticky note' : 'Untitled note')
        if (notes) file = notes.root + sep + ref.split('/').join(sep)
        peek = n?.excerpt
      } else if (type === 'folder') {
        title = ref.split(/[\\/]/).filter(Boolean).pop() || ref
        file = ref
      } else if (type === 'outputs') {
        const g = board.outputs.find(x => x.id === ref)
        title = g ? `Claude: ${summary(g)}` : 'Claude outputs'
        if (g) peek = g.items.map(i => `${i.kind}: ${i.label}`).join('\n')
      } else if (type === 'table') {
        const t = tables.data?.find(x => x?.path === ref)
        title = t?.title || ref.split('/').pop()?.replace(/\.csv$/i, '') || 'Table'
        if (notes) file = notes.root + sep + ref.split('/').join(sep)
      } else if (type === 'study') {
        const d = decks.data?.find(x => x?.path === ref)
        title = d?.title || ref.split('/').pop()?.replace(/\.json$/i, '') || 'Flashcards'
        if (notes) file = notes.root + sep + ref.split('/').join(sep)
      } else if (type === 'draft') {
        const d = draftList.data?.find(x => x?.path === ref)
        title = d?.title || ref.split('/').pop()?.replace(/\.json$/i, '') || 'Draft'
      } else if (type === 'chart') {
        const p = parseChartRef(ref)
        const t = tables.data?.find(x => x?.path === p.path)
        // named by its kind and cells, not its table's name: a name holding the table's would make the table's own
        // name hit both cards (the table it charts is in its value, ofTable)
        const byName = p.group ? t?.rows?.[0]?.[p.group.by]?.trim() || colLetters(p.group.by) : ''
        const whole = p.range?.r0 === 0 && p.range.r1 === OPEN_END
        const how = p.group ? { sum: 'totals', avg: 'averages', count: 'row counts' }[p.group.how] : ''
        title = p.group ? `${p.kind[0].toUpperCase()}${p.kind.slice(1)} chart, ${how} by ${byName}` : `${p.kind[0].toUpperCase()}${p.kind.slice(1)} chart, ${whole ? 'all rows' : p.range ? rangeName(p.range) : 'no cells'}`
        chartOf = t?.title || p.path.split('/').pop()?.replace(/\.csv$/i, '') || 'a table'
        peek = p.group
          ? `A ${p.kind} chart of the table "${chartOf}": its rows grouped by ${byName}, ${how} of each number column; it follows the table as it changes.`
          : `A ${p.kind} chart of ${whole ? 'all the rows' : `cells ${p.range ? rangeName(p.range) : '?'}`} of the table "${chartOf}"; it follows the table as it changes.`
      } else if (type === 'tour') {
        title = tour?.title || 'Tour'
        peek = tour ? stopsText(tour.stops) : ''
      } else if (type === 'listen') {
        title = tour?.title || 'Explanation'
        peek = (tour?.parts ?? []).map((p, i) => `${i + 1}. ${p.title ? `${p.title}: ` : ''}${p.say}`).join('\n\n')
      } else if (type === 'tracker') title = `Tracker: ${ref}`
      // the lists themselves are "Today's tasks", "Later" and "Snippets": their cards are named apart
      else if (type === 'tasks') title = 'Today card'
      else if (type === 'later') title = 'Later card'
      else if (type === 'snippets') title = 'Snippets card'
      else if (type === 'questions') title = 'Questions card'
      // (an orb chat's card: its progress and answer, for the person)
      else if (type === 'chat') title = 'Chat card'
      else if (type === 'shape' && shape) {
        // named by its first words (its bold title, if it has one)
        const first = shape.text.split('\n').map(l => l.replace(/^\s*([-*•]|\d+[.)])\s+/, '').replace(/[*`]/g, '').trim()).find(Boolean)
        title = first ? (first.length > 60 ? `${first.slice(0, 59)}…` : first) : `Empty ${shape.kind} shape`
        peek = shape.text
      }
      const thread = board.comments[id]
      const sticky = isSticky(type, ref)
      const value: CardValue = {
        kind: sticky ? 'sticky note' : KIND[type] ?? type,
        space: spaceOfId(space),
        ...(selected ? { selected: true } : {}),
        ...(couldNotRead ? { couldNotRead } : {}),
        ...(inView.has(id) ? { inView: true } : {}),
        ...(folded ? { folded: true } : {}),
        ...(tucked || held === 'tucked' ? { tucked: true } : {}),
        ...(held === 'folded' ? { inFoldedSection: true } : {}),
        ...(shelf >= 0 ? { onShelf: backWhen(shelf) } : {}),
        ...(madeBy ? { madeBy } : {}),
        ...(chartOf ? { ofTable: chartOf } : {}),
        ...(picture ? { image: true } : {}),
        ...(picture === 'drawn' ? { drawnOn: true } : {}),
        ...(type === 'item' && board.items.find(x => x.id === ref)?.marks?.length ? { marked: board.items.find(x => x.id === ref)!.marks!.length } : {}),
        ...(veiled ? { hidden: true } : {}),
        ...(sticky ? { color: color === 'ink' || !color ? 'charcoal' : color } : {}),
        ...(shape ? { shape: shape.kind, ...(shape.kind !== 'text' ? { fill: shape.hollow ? 'none' : (shape.color ?? 'white') } : {}) } : {}),
        ...(mark === 'shared' ? { shared: true } : {}),
        ...(section ? { section } : {}),
        ...(thread?.length ? { comments: thread.length } : {}),
        // its caption's first line (read() gives all of it), whether it stays open, and who wrote it when an agent did
        ...(caption ? { caption: (f => (f.length > 100 ? `${f.slice(0, 99)}…` : f))(captionFirst(caption.text)), ...(caption.pin ? { captionPinned: true } : {}), ...(caption.by ? { captionBy: caption.by } : {}) } : {}),
      }
      const content: Built['content'] = {
        title,
        kind: value.kind,
        ...(file ? { file } : {}),
        ...(url ? { url } : {}),
        ...(peek ? { peek: peek.length > PEEK ? `${peek.slice(0, PEEK)}…` : peek } : {}),
        ...(caption ? { caption: caption.text } : {}),
        ...(thread?.length ? { comments: thread.slice(-20).map(c => ({ by: c.by, text: c.text, ...(c.to ? { to: c.to } : {}), ...(c.quote ? { quote: c.quote } : {}) })) } : {}),
      }
      if (type === 'study') {
        const d = decks.data?.find(x => x?.path === ref)
        if (d) {
          value.studied = studySummary(d)
          content.cards = d.cards.filter(c => c.q && c.a).map(({ q, a, choices, hint, why }) => ({ q, a, ...(choices ? { choices } : {}), ...(hint ? { hint } : {}), ...(why ? { why } : {}) }))
          content.results = d.cards.filter(c => d.results[c.id]).map(c => ({ q: c.q, ...d.results[c.id] }))
        }
      }
      if (type === 'draft') {
        const d = draftList.data?.find(x => x?.path === ref)
        if (d) {
          value.kind = d.kind === 'message' ? 'message draft' : 'email draft'
          if (d.check && !d.check.told) value.checkAsked = d.check.note || 'look at it again'
          if (d.before && d.by === 'claude') value.yourChangeMarked = true
          content.to = d.to
          if (d.kind === 'email') content.subject = d.subject
          content.body = d.body
        }
      }
      if (type === 'table') {
        const t = tables.data?.find(x => x?.path === ref)
        if (t) {
          value.rowCount = Math.max(0, t.rows.length - 1)
          content.rows = t.rows.slice(0, 201)
          // (past 200 rows: said, so a long table isn't taken as ending there)
          if (t.rows.length > 201) content.rowsNotShown = `${t.rows.length - 201} more rows after these; setCell, removeRow and sortBy reach them by their first cell or number`
          // with formulas (=SUM(B2:B7)): rows are what's written in the cells; values are what the user sees
          const shown = hasFormulas(t.rows) ? evaluate(t.rows.slice(0, 201)).map(r => r.map(c => c.value)) : null
          if (shown) content.values = shown
          // the columns' types and highlight rules, by heading
          const set = (t.meta?.columns ?? []).map((s, i) => s && { column: t.rows[0]?.[i] || `column ${i + 1}`, ...(s.type ? { type: s.type === 'currency' ? `currency ${s.symbol ?? ''}`.trim() : s.type } : {}), ...(s.options ? { choices: s.options } : {}), ...(s.rules ? { highlights: s.rules.map(r => `${ruleText(r)}: ${r.color}`) } : {}) }).filter(Boolean)
          if (set.length) content.columns = set
          // what the user has selected in it, and where a walk-through is
          const now = live[ref]
          if (now?.selection) {
            const g = now.selection
            value.selection = rangeName(g)
            const cut = (rs: string[][]) => rs.slice(g.r0, g.r1 + 1).map(r => r.slice(g.c0, g.c1 + 1))
            content.selected = { cells: rangeName(g), rows: cut(t.rows), ...(shown ? { values: cut(shown) } : {}) }
          }
          if (now?.guide) value.walkThrough = `step ${now.guide.at + 1} of ${now.guide.steps.length}`
        }
      }
      return { id, type, ref, title, value, content, mark, spaceId: space, ...(type === 'tour' && tour ? { stops: tour.stops } : {}) }
    })
    // two cards with one name (two untitled notes, two copies of a file): each gets a number, "… (1)", "… (2)", so each
    // can be named (a bare name would match them all)
    const count = new Map<string, number>()
    for (const c of built) count.set(c.title, (count.get(c.title) ?? 0) + 1)
    const seen = new Map<string, number>()
    return built.map(c => {
      if ((count.get(c.title) ?? 0) < 2) return c
      const k = (seen.get(c.title) ?? 0) + 1
      seen.set(c.title, k)
      return { ...c, title: `${c.title} (${k})`, content: { ...c.content, title: `${c.title} (${k})` } }
    })
  }, [cardsKey, inView, board.spaces, board.space, board.items, board.outputs, board.comments, notes, sep, tables.data, decks.data, draftList.data, live, madeTick])

  // What the agent calling may see (Settings > Agents): with "what I share", the cards selected or shared, the cards in
  // a shared space, and those an agent made; with "everything", every card. A private card, or any card in a private
  // space, never. The rest are drawn inside data-agent-hidden: not listed, not found, not used.
  // The orb's chat (one Cockpit runs itself) sees the space shown only: it works where the user is looking, and never
  // takes things from a space they aren't in (to work on another, it switches the board there, in plain sight).
  /** Claude's Board.bringBack(name): a removal from Recently removed, only one of cards it could see when they went (one
   * with a private card in it is the user's, from Ctrl+K). */
  const bringBackRemoved = async (name: string) => {
    // (newest first, each with how long ago it went: "the one I just removed" is told apart from one of yesterday's)
    const list = (await get<{ id: string; label: string; titles: string[]; seen?: boolean; at?: number }[]>('/api/removed')).filter(r => r.seen).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    const named = (r: (typeof list)[number]) => `"${r.label}" (${ago(r.at)})`
    const want = name.toLowerCase()
    const exact = list.find(r => r.label.toLowerCase() === want) ?? list.find(r => r.titles.some(t => t.toLowerCase() === want))
    // a few words that fit more than one removal: never a guess (17 Dec: "Canada offices" brought back a draft removed
    // the day before, not the group just removed); one that fits alone is brought back
    const loose = exact ? [] : list.filter(r => `${r.label} ${r.titles.join(' ')}`.toLowerCase().includes(want))
    if (!exact && loose.length > 1) throw new Error(`More than one removal fits "${name}": ${loose.slice(0, 8).map(named).join(', ')}. Say which with its name in full (newest first here).`)
    const found = exact ?? loose[0]
    if (!found) throw new Error(`Nothing called "${name}" in Recently removed that you could see. ${list.length ? `There, newest first: ${list.slice(0, 8).map(named).join(', ')}.` : 'Nothing there you can bring back.'} The user can bring back anything removed in the last 30 days: Ctrl+K, Recently removed.`)
    const said = await board.restoreRemoved(found.id)
    if (!said.startsWith('Brought back') && !said.startsWith('Already')) throw new Error(said)
    return said
  }
  const { access, shownOnly } = useAgentView()
  const markOf = (spaceIdOf: string) => board.spaces.find(s => s.id === spaceIdOf)?.agents
  const mayEverSee = (c: Built) => {
    if (access === 'off' || c.mark === 'private' || markOf(c.spaceId) === 'private') return false
    return access === 'all' || c.mark === 'shared' || markOf(c.spaceId) === 'shared' || !!c.value.selected
  }
  const sees = (c: Built) => mayEverSee(c) && (!shownOnly || c.spaceId === board.space)
  const visible = useMemo(() => {
    const seen = cards.filter(sees)
    if (!seen.some(c => c.stops)) return seen
    // a tour shared with it may stop at a card that isn't: that stop's name and words are left out
    const ids = new Set(seen.map(c => c.id))
    const unseen = new Set(cards.filter(c => !ids.has(c.id) && !mayEverSee(c)).map(c => c.id))
    return seen.map(c => (c.stops?.some(s => s.cards.some(x => unseen.has(x))) ? { ...c, content: { ...c.content, peek: stopsText(c.stops, unseen).slice(0, PEEK) } } : c))
  }, [cards, access, shownOnly, board.space, board.spaces]) // eslint-disable-line react-hooks/exhaustive-deps
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const visibleIds = useMemo(() => new Set(visible.map(c => c.id)), [visible])
  // What the user is looking at, for the chat hook (server/claude/board-hook.js): it comes with each message they type
  // to a chat, so "this card" and "here" need no explaining. Only what agents may see: the board shown (not named when
  // it's private), the cards selected that are shared, the one open full screen if it is.
  const viewKey = useMemo(() => {
    if (access === 'off') return ''
    const sp = board.spaces.find(x => x.id === board.space)
    const shown = board.expanded
    return JSON.stringify({
      space: !sp ? 'Main' : sp.agents === 'private' ? '' : sp.name,
      selected: visible.filter(c => c.value.selected && c.spaceId === board.space).map(c => c.title).slice(0, 12),
      full: shown ? visible.find(c => c.ref === shown.ref)?.title || '' : '',
    })
  }, [access, board.spaces, board.space, board.expanded, visible])
  useEffect(() => {
    const t = setTimeout(() => post('/api/agent/view', viewKey ? JSON.parse(viewKey) : {}).catch(() => {}), 400)
    return () => clearTimeout(t)
  }, [viewKey])
  // cards in the space shown that aren't shared with agents: how many (never which), so Claude knows to ask
  // (a private card isn't counted: sharing the space wouldn't show it, so it's nothing to ask for)
  // (not the welcome notes a new board starts with: they're Cockpit's, nothing of the user's for Claude to ask about)
  const notSeenHere = useMemo(() => cards.filter(c => c.spaceId === board.space && !visibleIds.has(c.id) && c.mark !== 'private' && !c.id.startsWith('welcome-')).length, [cards, visibleIds, board.space])
  const shareFacts = useRef({ space: board.space, name: '', shared: false })
  shareFacts.current = { space: board.space, name: board.spaces.find(s => s.id === board.space)?.name ?? 'Main', shared: access === 'all' || markOf(board.space) === 'shared' }
  useEffect(
    () =>
      onShareAsk(why => {
        const f = shareFacts.current
        if (f.shared) return null
        return `Claude asks to see the board "${f.name}"${why ? ` to ${why.replace(/[.!]+$/, '')}` : ''}. Share it with Claude? Cards you made private stay private.`
      }),
    [],
  )
  useEffect(() => setVisible(visibleIds, visible.map(c => c.title)), [visibleIds, visible])
  // A comment that names Claude (@Claude, or @Codex, @agent) goes straight to a chat listening (as an answer does), with
  // the user's other comments on that card since Claude last spoke there: notes left as they go wait for the one that
  // calls it. A card it may not see keeps its comments to itself.
  const seenNow = useRef(visible)
  seenNow.current = visible
  const threads = useRef(board.comments)
  threads.current = board.comments
  const forComments = useRef({ board, access })
  forComments.current = { board, access }
  useEffect(
    () =>
      onEvent('comments', (d: { card?: string; by?: string; text?: string; to?: string; quote?: string }) => {
        if (d.by !== 'you' || !d.card || !d.text || !(d.to === 'Claude' || mentionsAgent(d.text))) return
        const c = seenNow.current.find(x => x.id === d.card)
        if (c) return send(c, d.card, d.text, d.quote)
        // a card Claude may not see: said, not dropped, with the way to let it see the card and send it there and then
        const { board: b, access: acc } = forComments.current
        if (acc === 'off') return b.toast("Claude can't see your board, so it didn't get that (Settings > Agents)")
        const card = d.card
        const text = d.text
        b.toast("Claude can't see this card, so it didn't get that", {
          label: 'Let Claude see it and send',
          ms: 12_000,
          run: async () => {
            b.setCardAgents([card], 'shared')
            for (let t = 0; t < 40; t++) {
              const now = seenNow.current.find(x => x.id === card)
              if (now) return (send(now, card, text, d.quote), b.toast('Sent to Claude'))
              await new Promise(r => setTimeout(r, 100))
            }
            b.toast("Claude still can't see it: its board is kept private from agents")
          },
        })
      }),
    [],
  )
  /** A comment to Claude goes to a chat listening, with the user's other comments on the card since Claude last spoke. */
  function send(c: { title: string; ref: string }, card: string, last: string, quote?: string) {
    const thread = threads.current[card] ?? []
    const lastAgent = thread.map(m => m.by).lastIndexOf('Claude')
    // (a comment on words of the card says which: "on the words …")
    const line = (m: { text: string; quote?: string }) => (m.quote ? `on the words "${m.quote}": ${m.text}` : m.text)
    const mine = thread.slice(lastAgent + 1).filter(m => m.by === 'you')
    const lastOne: { text: string; quote?: string } = { text: last, ...(quote ? { quote } : {}) }
    const since = mine.map(line)
    const said = since.length > 1 && mine[mine.length - 1]?.text === last ? since : [...mine.filter(m => m.text !== last).map(line), line(lastOne)]
    const text = said.length > 1 ? `On the board, the user wrote on the card "${c.title}":\n${said.map(t => `- ${t}`).join('\n')}` : `On the board, the user commented on the card "${c.title}" ${lastOne.quote ? `on the words "${lastOne.quote}"` : ''}: ${last}`.replace(' :', ':')
    void post<{ told: string[]; at: string }>('/api/agent/ping', { text, about: c.title, card: c.ref }).then(
      r => !r.told.length && nobodyListening(forComments.current.board.toast, { text: said.join('\n'), about: c.title, at: r.at }),
      () => {},
    )
  }
  // the spaces it may name: not private; with "what I share", a shared one or one with a card it can see
  const openSpaces = useMemo(
    // (cards it may see on any board: the orb's chat is shown this board's only, yet a board with a card shared on it is
    // not "not shared")
    () => board.spaces.filter(s => s.agents !== 'private' && (access === 'all' || s.agents === 'shared' || cards.some(c => c.spaceId === s.id && mayEverSee(c)))),
    [board.spaces, access, cards], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // the notes it can see, read whole: it reads and writes them through the board, not the files (Settings > Agents
  // can fence the notes folder off from Claude Code)
  const noteRefs = useMemo(() => [...new Set(visible.filter(c => c.type === 'note').map(c => c.ref))].sort(), [visible])
  // each read once and kept; read again only when it changed on disk, and a new card reads only its own note (18 Dec:
  // every change read every note again, twice: 2,472 reads for 8 new cards on a board of 150 sticky notes)
  const noteCache = useRef(new Map<string, string>())
  const [, setNotesRead] = useState(0)
  const readNotes = useRef(async (refs: string[]) => {
    if (!refs.length) return
    await Promise.all(
      refs.map(p =>
        get<{ path: string; text: string }>(`/api/notes/file?p=${encodeURIComponent(p)}`)
          .then(n => void noteCache.current.set(p, n.text))
          .catch(() => void noteCache.current.delete(p)),
      ),
    )
    setNotesRead(v => v + 1)
  }).current
  const noteRefsRef = useRef(noteRefs)
  noteRefsRef.current = noteRefs
  useEffect(() => {
    const missing = noteRefs.filter(r => !noteCache.current.has(r))
    // (one its card has read already isn't read again)
    for (const r of missing) {
      const text = noteAsRead(r)
      if (text !== undefined) noteCache.current.set(r, text)
    }
    const rest = missing.filter(r => !noteCache.current.has(r))
    if (rest.length < missing.length) setNotesRead(v => v + 1)
    void readNotes(rest)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteRefs.join('|')])
  // read again when one of them changed (a sync writing other notes leaves these alone); connected again, all of them
  useEffect(() => {
    const stopNotes = onEvent('notes', (d: { path?: string; paths?: string[] }) => {
      const named = (d.paths ?? (d.path ? [d.path] : [])).map(p => p.replace(/\\/g, '/'))
      void readNotes(named.length ? noteRefsRef.current.filter(r => named.includes(r)) : noteRefsRef.current)
    })
    const stopHello = onEvent('hello', () => void readNotes(noteRefsRef.current))
    return () => (stopNotes(), stopHello())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const textOf = (ref: string) => {
    const t = noteCache.current.get(ref)
    return t === undefined ? undefined : t.length > 20_000 ? `${t.slice(0, 20_000)}…` : t
  }
  // the files, pages and links it can see, as text, read ahead the same way (an action's answer has to be ready at
  // once): a Word file, a workbook or a deck too, which an agent's own tools often can't open. The space shown first.
  const itemRefs = useMemo(() => {
    const items = visible.filter(c => c.type === 'item' && !/^(image|pdf)$/.test(board.items.find(x => x.id === c.ref)?.format ?? ''))
    const here = items.filter(c => c.spaceId === board.space)
    return [...new Set([...here, ...items].map(c => c.ref))].slice(0, 40).sort()
  }, [visible, board.items, board.space])
  // one text per item, kept: a card added asks for its own text at once, instead of waiting for all the others again
  // (a Word file takes a second to read: with many on the board, a fresh card answered "still being read" again and again)
  type ItemText = { text: string; truncated?: boolean; note?: string }
  const itemTexts = useRef(new Map<string, ItemText>())
  const asking = useRef(new Set<string>())
  const fetchItemText = (id: string) => {
    if (asking.current.has(id)) return
    asking.current.add(id)
    // a PDF's words are read here, by pdf.js, as its card draws them (so a passage copied from them is found there)
    const item = board.items.find(x => x.id === id)
    const pdf = item?.format === 'pdf' && item.path ? `/api/shown/${encodeURIComponent(id)}/files/${encodeURIComponent(item.path.split(/[\\/]/).pop() || '')}?v=${encodeURIComponent(item.shownAt || '')}` : ''
    ;(pdf
      ? pdfText(pdf).then(r => (r.text ? r : { text: '', note: 'A PDF with no words in it (a scan, perhaps): nothing in it can be read or marked.' }))
      : get<ItemText>(`/api/shown/${encodeURIComponent(id)}/text`)
    )
      .then(
        r => itemTexts.current.set(id, r),
        () => itemTexts.current.set(id, { text: '' }),
      )
      .finally(() => asking.current.delete(id))
  }
  useEffect(() => {
    for (const id of itemRefs) if (!itemTexts.current.has(id)) fetchItemText(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemRefs.join('|')])
  const itemRefsRef = useRef(itemRefs)
  itemRefsRef.current = itemRefs
  // a file changed (or was shown again): its text is read again, the old one answering meanwhile
  useEffect(
    () =>
      onEvent('shown', (d: { id?: string }) => {
        for (const id of d?.id ? [d.id] : itemRefsRef.current) if (itemTexts.current.has(id) || itemRefsRef.current.includes(id)) fetchItemText(id)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  /** an item's text, or its note when it has none; undefined while it's still being read (asked for now if it wasn't) */
  const itemTextOf = (ref: string): string | undefined => {
    // (a picture has no words to wait for: it said "still being read" for ever)
    if (board.items.find(x => x.id === ref)?.format === 'image') return '(A picture: this read brings the picture itself.)'
    const r = itemTexts.current.get(ref)
    if (!r) {
      fetchItemText(ref)
      return undefined
    }
    return r.text ? r.text : r.note ? `(${r.note})` : ''
  }
  const writeNote = async (ref: string, title: string, { text, append }: { text: string; append: boolean }) => {
    const cur = await get<{ text: string; mtime: number }>(`/api/notes/file?p=${encodeURIComponent(ref)}`)
    const next = append ? `${cur.text.replace(/\s+$/, '')}${cur.text.trim() ? '\n\n' : ''}${text.trim()}\n` : text
    const r = await put<{ conflict?: boolean; mtime?: number }>('/api/notes/file', { path: ref, text: next, baseMtime: cur.mtime })
    if (r.conflict) throw new Error('The note changed while you were writing; read it again and retry.')
    if (append) return said(`Claude added to ${title}`)
    // a rewrite happens at once (it isn't asked first): Undo puts the words back as they were
    undoable(`Claude rewrote ${title}`, () => put('/api/notes/file', { path: ref, text: cur.text }))
  }
  // read(): one card's contents. A note's whole text (read ahead while it's visible, so this can answer at once); a file
  // or link: where it is and the start of what it shows; a table: its rows; and the card's comments.
  /** What read() says, with when the card came on the board and last changed (the user may ask how long it has been there). */
  const withTimes = (c: Built, content: CardContent): CardContent => {
    const d = rf.getNode(c.id)?.data
    if (!d) return content
    // (a card not saved yet has none: it is just made)
    const t: CardTimes = d.added || (boardSince && !d.born) ? { found: true, added: d.added, changed: d.changed, by: d.madeBy, since: boardSince } : { found: false }
    return { ...content, onBoard: cardTimesLine(t, d.madeBy) }
  }
  /** A table, or a page or file shown, called something else, as the user's own rename does it (a file's name on the disk stays). */
  const renameCard = async (c: Built, title: string) => {
    if (!title) throw new Error('Give the new title.')
    if (c.type === 'item') {
      await post(`/api/shown/${c.ref}`, { title })
      emit('shown', { id: c.ref })
      emit('shown-renamed', { id: c.ref })
    } else {
      // (what the user typed in it a moment ago is saved first, under the name it was typed in)
      const wait: Promise<unknown>[] = []
      emit('table-flush', { path: c.ref, wait })
      await Promise.all(wait)
      const r = await post<{ path: string }>('/api/tables/rename', { path: c.ref, title })
      tableLive.move(c.ref, r.path)
      for (const n of rf.getNodes() as CardNode[]) if (n.type === 'table' && n.data.ref === c.ref) board.retarget(n.id, r.path)
      await tables.reload()
    }
    await frame()
    said(`Claude renamed ${c.title} to "${title}"`)
  }
  const readCard = (c: Built): CardContent => {
    if (!visibleIds.has(c.id)) throw new Error("That card isn't shared with you.")
    const { peek, ...rest } = c.content
    if (c.type === 'shape') return { ...rest, text: c.content.peek ?? '' }
    // a tour: its stops in order (each: the cards it shows, what it points at, what is said)
    if (c.type === 'tour' || c.type === 'listen') return { ...rest, text: c.content.peek ?? '' }
    if (c.type === 'draft') {
      // as the user sees it now, typing included; what was read is what a change is made on (setDraft)
      const now = draftNow(c.ref)
      const d = now ?? (rest.body !== undefined ? { to: rest.to ?? '', subject: rest.subject ?? '', body: rest.body, kind: rest.kind === 'message draft' ? 'message' : 'email' } : null)
      if (!d) throw new Error('The draft is still loading: read it again in a moment.')
      draftReads.set(c.ref, { to: d.to, subject: d.subject, body: d.body })
      return { ...rest, to: d.to, ...(d.kind === 'email' ? { subject: d.subject } : {}), body: d.body }
    }
    if (c.type === 'note') {
      const text = textOf(c.ref)
      if (text === undefined) throw new Error('The note is still loading: read it again in a moment.')
      return { ...rest, text }
    }
    const kept = c.type === 'item' ? (board.items.find(x => x.id === c.ref)?.pageState as PageKept | undefined) : undefined
    // a page: what it shows as the user sees it (a page drawn by a script has little in its file), and each answer with
    // the words it sits under; the fields by id stay for fill()
    const { shown: onScreen, answers, ...typed } = kept || {}
    let text = peek
    if (c.type === 'item') {
      const whole = itemTextOf(c.ref)
      // (still being read, just after it was put on the board or the window reloaded: what there is, and a word)
      if (whole === undefined) text = `${peek ? `${peek}\n\n` : ''}(Its full text is still being read: read it again in a moment for all of it.)`
      else if (whole) text = whole
    }
    if (typeof onScreen === 'string' && onScreen.length > (text?.length ?? 0)) text = onScreen
    // what its scripts drew, as it stands on the user's screen: its file's words alone say "Loading" or nothing at all,
    // and an agent took that for scripts that don't run (the Mac, 31 Dec 2026)
    const live = c.type === 'item' ? pageShows(c.ref) : undefined
    const showsNow = live && saysMore(live, text ?? '') ? live : ''
    return {
      ...rest,
      ...(text ? { text } : {}),
      ...(showsNow ? { showsNow } : {}),
      ...(Array.isArray(answers) && answers.length ? { answers } : {}),
      ...(Object.keys(typed).length ? { typed } : {}),
    }
  }
  // a list (Today, Later, Snippets) is readable when its card is; with "everything", unless that card is private
  // (a list isn't of one space: the orb's chat may use it wherever its card lies)
  const listOpen = (type: string) => {
    const of = cards.filter(c => c.type === type)
    if (access === 'all') return !of.some(c => !mayEverSee(c))
    return of.some(c => mayEverSee(c))
  }

  // the sections in the spaces it may see, by title ("Section" for one with none; a second of one name "… (2)")
  const sectionsKey = useThrottledStore(s => {
    const all = s.nodes as CardNode[]
    return JSON.stringify(all.filter(isSection).map(n => [n.id, n.data.title || 'Section', spaceOf(n), n.data.folded ? 'folded' : n.data.tucked || n.data.inside ? 'tucked' : '', shelfOf(n, all)]))
  })
  const sectionList = useMemo(() => {
    const open = new Set(openSpaces.map(s => s.id))
    const seen = new Map<string, number>()
    return (JSON.parse(sectionsKey) as [string, string, string, string, number][])
      .filter(([, , sp]) => open.has(sp) && (!shownOnly || sp === board.space))
      .map(([id, t, sp, state, shelf]) => {
        const k = (seen.get(t) ?? 0) + 1
        seen.set(t, k)
        return { id, name: k === 1 ? t : `${t} (${k})`, spaceId: sp, state, shelf }
      })
  }, [sectionsKey, openSpaces, shownOnly, board.space])
  // (what Recently removed keeps notes, so Claude brings back only what it could see: the cards, and the groups on the
  // boards it may see. 18 Dec: a group taken off as empty could never be brought back by Claude, a group not being a card)
  agentSeen.ids = new Set([...visibleIds, ...sectionList.map(s => s.id)])
  // Where things lie on the space shown, so an agent can tell what the user sees: cards on top of each other, and cards
  // sticking out of their section. (Boxes rounded, so this only changes when something really moves.)
  const boxesKey = useThrottledStore(s =>
    JSON.stringify(
      (s.nodes as CardNode[])
        .filter(n => !n.hidden)
        .map(n => [n.id, Math.round(n.position.x), Math.round(n.position.y), Math.round(n.measured?.width ?? n.width ?? 0), Math.round(n.measured?.height ?? n.height ?? 0), isSection(n) ? 1 : 0, Math.round(n.data.captionRoom?.top ?? 0), Math.round(n.data.captionRoom?.left ?? 0)]),
    ),
  )
  const layout = useMemo(() => {
    // (a card's box takes in its pinned caption; whether it's in a section goes by the card's own middle, mx and my)
    type B = { id: string; x: number; y: number; w: number; h: number; section: boolean; mx: number; my: number }
    const boxes: B[] = (JSON.parse(boxesKey) as [string, number, number, number, number, number, number, number][]).map(([id, x, y, w, h, s, t, l]) => ({ id, x: x - l, y: y - t, w: w + l, h: h + t, section: !!s, mx: x + w / 2, my: y + h / 2 }))
    const plain = boxes.filter(b => !b.section && b.w > 0 && b.h > 0)
    const secs = boxes.filter(b => b.section)
    const overlaps = new Map<string, string[]>()
    // by more than a sliver (a shadow's width): that's what the user sees as on top of each other
    const MIN = 12
    for (let i = 0; i < plain.length; i++)
      for (let j = i + 1; j < plain.length; j++) {
        const a = plain[i]
        const b = plain[j]
        const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        if (w <= MIN || h <= MIN) continue
        overlaps.set(a.id, [...(overlaps.get(a.id) || []), b.id])
        overlaps.set(b.id, [...(overlaps.get(b.id) || []), a.id])
      }
    // in a section (its middle inside the smallest one round it) but not wholly inside
    const out = new Set<string>()
    for (const c of plain) {
      const { mx, my } = c
      const s = secs.filter(x => mx > x.x && mx < x.x + x.w && my > x.y && my < x.y + x.h).sort((p, q) => p.w * p.h - q.w * q.h)[0]
      if (s && (c.x < s.x - 2 || c.y < s.y - 2 || c.x + c.w > s.x + s.w + 2 || c.y + c.h > s.y + s.h + 2)) out.add(c.id)
    }
    // sections with nothing in them: no card's middle, nor a smaller section's, inside (a folded one's cards are hidden:
    // left out where it's listed)
    const empty = new Set(secs.filter(s => !boxes.some(b => b.id !== s.id && b.mx > s.x && b.mx < s.x + s.w && b.my > s.y && b.my < s.y + s.h && (!b.section || b.w * b.h < s.w * s.h))).map(s => s.id))
    return { overlaps, out, empty }
  }, [boxesKey])
  // What is drawn on the space shown, as the agent reads it. Only cards it may see are named (the rule for "in it" is
  // the board's: a card whose middle lies inside, not a section, not in one already).
  const drawingRefs = useRef(new Map<string, string>())
  // the last diagram drawn here (where, one of its cards, when): the next one soon after, while it is still in the
  // space shown (or in the same breath, its cards not yet on the board), goes under it, to read in order
  const lastDiagram = useRef<{ x: number; y: number; w: number; h: number; card: string; at: number } | null>(null)
  const refOfDrawing = (id: string) => {
    if (!drawingRefs.current.has(id)) drawingRefs.current.set(id, `d${drawingRefs.current.size + 1}`)
    return drawingRefs.current.get(id)!
  }
  // the drawings in the space shown an agent may see: a space it may name (shared, or one where it sees cards) shows all
  // its drawings; any other space, only the ones the user has picked and the ones an agent drew; a private space, none
  const seenDrawings = () => {
    if (access === 'off' || markOf(board.space) === 'private') return []
    const open = openSpaces.some(s => s.id === board.space)
    return board.drawings.filter(d => d.space === board.space && (open || d.madeBy === 'Claude' || board.pickedDrawings.includes(d.id)))
  }
  const drawingList = useMemo(() => {
    // a space it may name (shared, or one where it sees cards) shows all its drawings; any other space, only the ones
    // the user has picked and the ones an agent drew; a private space, none
    const here = seenDrawings()
    if (!here.length) return []
    type B = Box & { section: boolean }
    const boxes: B[] = (JSON.parse(boxesKey) as [string, number, number, number, number, number][]).map(([id, x, y, w, h, sec]) => ({ id, x, y, w, h, section: !!sec }))
    const secs = boxes.filter(b => b.section)
    const free = (b: B) => !secs.some(x => b.x + b.w / 2 > x.x && b.x + b.w / 2 < x.x + x.w && b.y + b.h / 2 > x.y && b.y + b.h / 2 < x.y + x.h)
    const titleOf = new Map(visible.map(c => [c.id, c.title]))
    // the cards it can see (here, not sections) with where they lie
    const seen = boxes.filter(b => !b.section && titleOf.has(b.id))
    const nearest = (gap: (b: B) => number, within: number) => {
      let best: { title: string; gap: number } | null = null
      for (const b of seen) {
        const g = gap(b)
        if (g <= within && (!best || g < best.gap)) best = { title: titleOf.get(b.id)!, gap: g }
      }
      return best?.title
    }
    // a closed shape over part of a table or chart (not round the whole card): the cells or marks it holds, found where
    // they are on the screen now, the shape turned into screen points too
    const pointedAt = (d: Drawing, b: { x: number; y: number; w: number; h: number }, around: string[]) => {
      const toScreen = (x: number, y: number) => rf.flowToScreenPosition({ x, y })
      const poly = d.kind === 'pen' ? (d.points ?? []).map(([x, y]) => { const p = toScreen(x, y); return [p.x, p.y] as [number, number] }) : undefined
      const rect = d.kind === 'box' && d.rect ? (() => { const a = toScreen(d.rect!.x, d.rect!.y), z = toScreen(d.rect!.x + d.rect!.w, d.rect!.y + d.rect!.h); return { x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y } })() : undefined
      for (const c of seen) {
        const title = titleOf.get(c.id)!
        if (around.includes(title) || c.x > b.x + b.w || c.x + c.w < b.x || c.y > b.y + b.h || c.y + c.h < b.y) continue
        const got = spotsInside(c.id, { poly, rect })
        if (!got) continue
        if (got.kind === 'table') {
          const names = got.spots.map(s => s.name)
          return { on: title, cells: cellsText(names), values: Object.fromEntries(got.spots.slice(0, 40).map(s => [s.name, s.value])) }
        }
        return { on: title, marks: got.spots.slice(0, 40).map(s => ({ label: s.name, ...(s.series ? { series: s.series } : {}), value: s.value })) }
      }
      return undefined
    }
    const picked = new Set(board.pickedDrawings)
    return here.slice(-200).map((d): DrawingValue => {
      const shape = shapeOf(d)
      const b = boundsOf(d)
      const inside = cardsInside(d, boxes.filter(x => !x.section && free(x)))
      const around = inside.filter(id => titleOf.has(id)).map(id => titleOf.get(id)!)
      const pts = d.points ?? []
      const from = shape === 'line' && pts.length ? nearest(x => gapToBox(pts[0], x), 60) : undefined
      const to = shape === 'line' && pts.length ? nearest(x => gapToBox(pts[pts.length - 1], x), 60) : undefined
      const near = around.length || from || to ? undefined : nearest(x => gapBetween(b, x), 300)
      const over = shape === 'loop' || shape === 'box' ? pointedAt(d, b, around) : undefined
      return {
        ref: refOfDrawing(d.id),
        kind: d.kind,
        color: d.color,
        shape,
        ...(d.kind === 'text' ? { text: d.text } : {}),
        bounds: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) },
        ...(around.length ? { around } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(near && !over ? { near } : {}),
        ...(over ?? {}),
        ...(d.madeBy ? { madeBy: d.madeBy } : {}),
        ...(picked.has(d.id) ? { selected: true } : {}),
      }
    })
  }, [board.drawings, board.space, board.spaces, board.pickedDrawings, boxesKey, visible, openSpaces, access]) // eslint-disable-line react-hooks/exhaustive-deps
  const sectionNames = useMemo(() => sectionList.map(s => s.name), [sectionList])
  const sectionListRef = useRef(sectionList)
  sectionListRef.current = sectionList
  /** What needs the board in view (opening, folding, tucking, tidying, fitting a group; lining up, comparing or focusing
   *  cards) on a board the user isn't looking at: said plainly. It used to do nothing there, or act on the board shown
   *  (18 Dec: a group on Personal came out of its tray at a spot in the view of Work). */
  const shownOr = (on: string, what: string) => {
    if (on !== board.space) throw new Error(`${what} is on the board "${spaceName(on)}", not the one the user is looking at ("${spaceName(board.space)}"): switchSpace("${spaceName(on)}") first, then try again.`)
  }
  // what the Allow checks and an answer's receipt need of a card (who made it, whose caption is on it, its space, kind and
  // section), from every card the agent
  // may see: the snapshot they used lists only the first 100, so on a full board the newest weren't in it
  useEffect(() =>
    onCardFacts(name => {
      const same = visibleRef.current.filter(c => c.title === name)
      if (same.length !== 1) return undefined
      const v = same[0].value
      return { madeBy: v.madeBy, caption: v.caption, captionBy: v.captionBy, space: v.space, kind: v.kind, section: v.section }
    }),
  )
  useEffect(() => onCardShows((title, ref) => visibleRef.current.some(c => c.title === title && c.ref === ref)))
  // a section Claude made with only its own cards in it is Claude's to take off without an Allow (a diagram redrawn): all
  // that would go with it, a card folded away in it or joined to it too
  useEffect(() =>
    onOwnSection(name => {
      let id = ''
      try {
        id = pick(sectionListRef.current, name, x => x.id, x => x.name, 'section').id
      } catch {
        return true // (no such group: nothing would be removed, so nothing to ask the user; the step says what it found)
      }
      try {
        const s = rf.getNode(id) as CardNode | undefined
        return !!s && s.data.madeBy === 'Claude' && board.groupPackage(s.id).every(n => n.data.madeBy === 'Claude')
      } catch {
        return false
      }
    }),
  )

  // Board's look(): a picture of the space shown as the user sees it, or of the cards and groups named, drawn from the
  // page itself. Only what this agent may see is in it: a card not shared, and its arrows, are left out (plain board
  // where it lies), as are drawings it couldn't list. Saved in Cockpit's looks folder; the board tools attach it.
  const look = async (what: string[]) => {
    const here = (rf.getNodes() as CardNode[]).filter(n => !n.hidden && spaceOf(n) === board.space)
    const may = new Set([...visible.filter(c => c.spaceId === board.space).map(c => c.id), ...sectionList.filter(x => x.spaceId === board.space && !x.state).map(x => x.id)])
    const sizeOf = (n: CardNode) => ({ w: n.measured?.width ?? n.width ?? 0, h: n.measured?.height ?? n.height ?? 0 })
    const meets = (n: CardNode, b: Rect) => {
      const { w, h } = sizeOf(n)
      return n.position.x < b.x + b.w && n.position.x + w > b.x && n.position.y < b.y + b.h && n.position.y + h > b.y
    }
    // (in Focus with the window out of sight the view never glides to the cards in focus: no frames are drawn. They're
    // what the user finds when they come back, so they're what is looked at)
    if (!what.length && board.focusing && document.hidden) what = visible.filter(c => c.value.selected && c.spaceId === board.space).map(c => c.title)
    let box: Rect
    let ids: Set<string>
    if (what.length) {
      const picked: CardNode[] = []
      for (const w of what) {
        const s = sectionList.find(x => x.name.toLowerCase() === w.toLowerCase())
        if (s) {
          if (s.spaceId !== board.space) throw new Error(`The group "${s.name}" is on another board, so switchSpace there first.`)
          if (s.state) throw new Error(`The group "${s.name}" is ${s.state === 'folded' ? 'folded' : 'tucked away'}: bring it back first (foldSection or tuckSection with false).`)
          const sec = rf.getNode(s.id) as CardNode | undefined
          if (sec) picked.push(sec, ...board.sectionCards(s.id).filter(n => !n.hidden && may.has(n.id)))
          continue
        }
        const c = pick(visible, w, c => c.id, c => c.title, 'card')
        if (c.spaceId !== board.space) throw new Error(`"${c.title}" is on another board, so switchSpace there first.`)
        const n = rf.getNode(c.id) as CardNode | undefined
        if (!n || n.hidden) throw new Error(`"${c.title}" isn't on the board just now (tucked away, on the shelf or put aside), so bring it back first.`)
        picked.push(n)
      }
      ids = new Set(picked.map(n => n.id))
      // (a card's pinned caption is in the picture)
      const x0 = Math.min(...picked.map(n => n.position.x - (n.data.captionRoom?.left ?? 0)))
      // (a group's title sits above its box)
      const y0 = Math.min(...picked.map(n => n.position.y - (n.data.captionRoom?.top ?? 0))) - (picked.some(isSection) ? 30 : 0)
      const x1 = Math.max(...picked.map(n => n.position.x + sizeOf(n).w))
      const y1 = Math.max(...picked.map(n => n.position.y + sizeOf(n).h))
      box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    } else {
      // the view may still be gliding to what was just made (the board shows Claude's work): wait for it to settle,
      // up to 2 s, so the picture is what the user ends up seeing
      let was = ''
      for (let still = 0, t = 0; still < 3 && t < 2000; t += 60) {
        await new Promise(r => setTimeout(r, 60))
        const now = JSON.stringify(rf.getViewport())
        still = now === was ? still + 1 : 0
        was = now
      }
      const pane = document.querySelector('.react-flow')?.getBoundingClientRect()
      if (!pane?.width) throw new Error('The board is not showing.')
      const { x, y, zoom } = rf.getViewport()
      box = { x: -x / zoom, y: -y / zoom, w: pane.width / zoom, h: pane.height / zoom }
      ids = new Set(here.filter(n => may.has(n.id) && meets(n, box)).map(n => n.id))
    }
    const inBox = (b: Rect) => b.x < box.x + box.w && b.x + b.w > box.x && b.y < box.y + box.h && b.y + b.h > box.y
    const drawings = new Set(seenDrawings().filter(d => inBox(boundsOf(d))).map(d => d.id))
    if (!ids.size && !drawings.size) throw new Error('Nothing you may see is in view. The user is looking at cards not shared with you, or at empty board. Name the cards or groups to look at.')
    const arrows = new Set(rf.getEdges().filter(e => ids.has(e.source) && ids.has(e.target)).map(e => e.id))
    const leftOut = here.filter(n => !ids.has(n.id) && !isSection(n) && !n.id.startsWith('welcome-') && meets(n, box)).length
    for (let f = 0; f < 2; f++) await frame()
    const blob = await boardPicture(ids, arrows, box, { drawings, maxSide: 1600, pad: what.length ? 24 : 0 })
    const data = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
      r.onerror = () => reject(new Error("Couldn't read the picture"))
      r.readAsDataURL(blob)
    })
    const { path: file } = await post<{ path: string }>('/api/looks', { data })
    const titles = visible.filter(c => ids.has(c.id)).map(c => c.title)
    const one = leftOut === 1
    lookDone({
      file,
      of: what.length ? what.join(', ') : 'what the user sees on the board just now',
      cards: titles.slice(0, 40),
      ...(titles.length > 40 ? { more: titles.length - 40 } : {}),
      ...(leftOut ? { notShared: `${leftOut} card${one ? '' : 's'} there ${one ? 'is' : 'are'} not shared with you: left out (plain board)` } : {}),
      note: 'The picture comes with this answer. Text too small to read: look again at fewer cards, or a group.',
    })
    said('Claude took a look at the board')
  }
  const boardValue: BoardValue = useMemo(
    () => ({
      space: openSpaces.some(s => s.id === board.space) ? spaceName(board.space) : '(not shared with you)',
      spaces: openSpaces.map(s => ({ name: s.name, cards: cards.filter(c => c.spaceId === s.id && mayEverSee(c)).length })),
      ...(shownOnly
        ? {
            onlyThisSpace:
              "You see only the space the user is looking at: the other spaces' cards, sections and drawings aren't listed, and you can't change them from here. When the user asks for something in another space, switchSpace(name) first (they see the board go there), then look again.",
          }
        : {}),
      // the sections in the space shown (a card's moveToSection puts it in one)
      ...(sectionList.some(s => s.spaceId === board.space) ? { sections: sectionList.filter(s => s.spaceId === board.space).map(s => s.name) } : {}),
      // folded to a bar, or tucked away at the top with what's in them
      ...(sectionList.some(s => s.spaceId === board.space && s.state === 'folded') ? { foldedSections: sectionList.filter(s => s.spaceId === board.space && s.state === 'folded').map(s => s.name) } : {}),
      ...(sectionList.some(s => s.spaceId === board.space && s.state === 'tucked') ? { tuckedSections: sectionList.filter(s => s.spaceId === board.space && s.state === 'tucked').map(s => s.name) } : {}),
      // on the shelf: out of sight, not gone (each comes back on its day, or when brought back)
      ...(sectionList.some(s => s.shelf >= 0) ? { shelvedSections: sectionList.filter(s => s.shelf >= 0).map(s => `${s.name} (${backWhen(s.shelf)})`) } : {}),
      ...(visible.some(c => c.value.onShelf) ? { onShelf: visible.filter(c => c.value.onShelf).length } : {}),
      ...(() => {
        const titleOf = new Map(visible.map(c => [c.id, c.title]))
        const pairs: string[] = []
        for (const [id, others] of layout.overlaps)
          for (const o of others) if (id < o && titleOf.has(id) && titleOf.has(o)) pairs.push(`"${titleOf.get(id)}" and "${titleOf.get(o)}"`)
        const out = [...layout.out].filter(id => titleOf.has(id)).map(id => `"${titleOf.get(id)}"`)
        const empty = sectionList.filter(s => s.spaceId === board.space && s.state !== 'folded' && s.state !== 'tucked' && s.shelf < 0 && layout.empty.has(s.id)).map(s => s.name)
        return { ...(pairs.length ? { overlapping: pairs.slice(0, 20) } : {}), ...(out.length ? { stickingOut: out.slice(0, 20) } : {}), ...(empty.length ? { emptySections: empty } : {}) }
      })(),
      ...(drawingList.length ? { drawings: drawingList } : {}),
      selected: visible.filter(c => c.value.selected).map(c => c.title),
      inView: visible.filter(c => c.value.inView).map(c => c.title),
      ...(board.focusing ? { focus: visible.filter(c => c.value.selected).map(c => c.title) } : {}),
      ...(access === 'shared'
        ? {
            sharing:
              'You see only what the user shares with agents: cards they select or share, shared spaces, and cards you made. When they ask for something on cards you cannot see (tidy the board, find a card), call askToShare(why) on the board: they get a Share button, and the space is shared with you if they press it. Ask once; if they say no, work with what you can see.',
            ...(notSeenHere ? { notSharedWithYou: notSeenHere } : {}),
          }
        : {}),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, cards, openSpaces, sectionList, board.space, board.focusing, drawingList, access, shownOnly, layout, notSeenHere],
  )
  // the arrows between the cards it can see, on each card's value: "→ Title" it points to, "← Title" from
  const edgesKey = useThrottledStore(s => s.edges.map(e => [e.id, e.source, e.target, (e.data as LinkData | undefined)?.label || ''].join('|')).join(';'))
  const values = useMemo(() => {
    const titleOf = new Map(visible.map(c => [c.id, c.title]))
    const arrows = new Map<string, string[]>()
    const add = (id: string, line: string) => arrows.set(id, [...(arrows.get(id) || []), line])
    for (const e of rf.getEdges()) {
      const from = titleOf.get(e.source)
      const to = titleOf.get(e.target)
      if (!from || !to) continue
      const label = (e.data as LinkData | undefined)?.label
      add(e.source, `→ "${to}"${label ? `: ${label}` : ''}`)
      add(e.target, `← "${from}"${label ? `: ${label}` : ''}`)
    }
    return new Map(
      cards.map(c => {
        const on = (layout.overlaps.get(c.id) || []).map(id => titleOf.get(id)).filter((t): t is string => !!t)
        const extra = {
          ...(arrows.has(c.id) ? { arrows: arrows.get(c.id) } : {}),
          ...(on.length ? { overlaps: on } : {}),
          ...(layout.out.has(c.id) ? { sticksOut: true } : {}),
        }
        return [c.id, Object.keys(extra).length ? { ...c.value, ...extra } : c.value]
      }),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, visible, edgesKey, layout])
  const between = (a: string, b: string) => rf.getEdges().filter(e => (e.source === a && e.target === b) || (e.source === b && e.target === a))
  const connect = (c: Built, otherTitle: string, label: string) => {
    const other = visible.find(x => x.title === otherTitle && x.id !== c.id)
    if (!other) throw new Error(`No card "${otherTitle}" on the board.`)
    const there = between(c.id, other.id)[0]
    if (there) {
      if (!label) return
      board.setLink(there.id, { label })
      return said(`Claude labelled the arrow between ${c.title} and ${other.title}`)
    }
    board.addLink(c.id, other.id, label ? { label } : {})
    said(`Claude drew an arrow from ${c.title} to ${other.title}`)
  }
  const disconnect = (c: Built, otherTitle: string) => {
    const other = visible.find(x => x.title === otherTitle && x.id !== c.id)
    const there = other ? between(c.id, other.id) : []
    if (!other || !there.length) throw new Error(`No arrow between "${c.title}" and "${otherTitle}".`)
    for (const e of there) board.removeLink(e.id)
  }
  // a card into a section: beside what's in it (to the right of the rightmost, level with the top one), or at its
  // top-left when it's empty; the section grows to hold it. In the section's space. Undo puts it back.
  const moveToSection = (c: Built, name: string, again = false): string | Promise<string> => {
    const sec = sectionListRef.current.find(s => s.name === name)
    const s = sec && rf.getNode(sec.id)
    const n = rf.getNode(c.id)
    if (!s || !n) throw new Error(`No section "${name}".`)
    const there = spaceOf(s)
    const closed = !!(s.data.tucked || s.data.inside || s.data.folded || s.data.shelf)
    // tucked away, on the shelf or folded, on the board shown: brought back and opened first (it's what was asked), then
    // the card goes in. On another board it stays as it is and the card goes in out of sight (18 Dec: opening it there
    // brought the group out at a spot in the view of the board shown, and the card never went in)
    if (closed && there === board.space) {
      if (again) throw new Error(`The section "${name}" didn't come back: tuckSection("${name}", false) or foldSection("${name}", false), then try again.`)
      if (s.data.tucked || s.data.inside) board.untuck(s.id)
      else board.foldSection(s.id, false)
      said(`Claude brought the group "${name}" back`)
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          try {
            resolve(moveToSection(c, name, true))
          } catch (e) {
            reject(e)
          }
        }, 250),
      )
    }
    const size = (x: CardNode) => ({ w: x.measured?.width ?? x.width ?? 300, h: x.measured?.height ?? x.height ?? 280 })
    const sb = { x: s.position.x, y: s.position.y, ...size(s) }
    // (a folded group's room is its open height)
    const openH = s.data.folded && s.data.openH ? s.data.openH : sb.h
    const all = rf.getNodes() as CardNode[]
    // what it holds: on the board shown, what lies in it; on another board (all out of sight there), what lies in it
    // there; a closed group, what it holds
    const inside = (there === board.space ? contentsOf(s, all) : all.filter(x => spaceOf(x) === there && (closed ? x.data.inside === s.id : !x.data.tucked && !x.data.inside && !x.data.shelf && inSection(s, { ...x, hidden: false })))).filter(
      x => x.id !== c.id && !isSection(x),
    )
    const PAD = 40
    const GAP = 28
    const pos = inside.length ? { x: Math.max(...inside.map(x => x.position.x + size(x).w)) + GAP, y: Math.min(...inside.map(x => x.position.y)) } : { x: sb.x + PAD, y: sb.y + PAD }
    const me = size(n)
    const w = Math.round(Math.max(sb.x + sb.w, pos.x + me.w + PAD) - sb.x)
    const h = Math.round(Math.max(sb.y + openH, pos.y + me.h + PAD) - sb.y)
    board.remember()
    rf.setNodes(ns =>
      ns.map(x => {
        if (x.id === c.id) {
          const { space: _s, tucked: _t, inside: _i, shelf: _sh, left: _l, ...data } = x.data
          const d = there === 'main' ? data : { ...data, space: there }
          return { ...x, position: pos, hidden: closed || there !== board.space, ...(closed || there !== board.space ? { selected: false } : {}), data: closed ? { ...d, inside: s.id } : d }
        }
        if (x.id === s.id) return s.data.folded ? { ...x, width: w, data: { ...x.data, openH: h } } : { ...x, width: w, height: h }
        return x
      }),
    )
    board.persist()
    // the view follows it, so the card doesn't vanish from where the person is looking (on the space they're on)
    if (there === board.space) setTimeout(() => rf.fitView({ nodes: [{ id: s.id }], duration: 320, padding: 0.15, maxZoom: 1 }), 60)
    const where = there !== board.space ? ` on the board "${spaceName(there)}"` : ''
    const shut = closed ? (s.data.folded ? ' (folded: it shows when the group is opened)' : ' (tucked away: it comes back with the group)') : ''
    said(`Claude put ${c.title} in the group "${name}"${where}`)
    return `In the group "${name}"${where}${shut}.`
  }
  // A change waiting for the person's Allow (agent/bridge.ts): the card it's on is framed while they decide; for a
  // list (Later, Snippets, Today, Questions), its card.
  const latest = useRef({ cards, visible })
  latest.current = { cards, visible }
  useEffect(
    () =>
      onEvent('agent-asking', (d: { component: string; action: string; label: string; arg?: string }) => {
        const { cards: all, visible: seen } = latest.current
        const LIST: Record<string, string> = { 'later-list': 'later', 'snippet-list': 'snippets', 'task-list': 'tasks', 'question-list': 'questions' }
        // a section being taken off: the section itself
        if (d.action === 'removeSection') return touchCard(sectionListRef.current.find(s => s.name === d.arg)?.id, 'removing')
        const card = d.component === 'card' ? seen.find(c => c.title === d.label) : all.find(c => c.type === LIST[d.component])
        if (card) touchCard(card.id, d.action === 'remove' ? 'removing' : d.action === 'disconnect' ? 'arranging' : 'rewriting')
      }),
    [],
  )
  const spaceNames = useMemo(() => openSpaces.map(s => s.name), [openSpaces])
  // every visible card's title, for "next to which card" (the same array while the cards stay the same)
  const allTitles = useMemo(() => visible.map(c => [c.id, c.title] as const), [visible])
  const titlesBut = (id: string) => allTitles.filter(([i]) => i !== id).map(([, t]) => t)

  const later: LaterItem[] = useMemo(
    () => board.items.filter(e => e.later).map(e => ({ id: e.id, title: e.title, ...(e.url ? { url: e.url } : {}), state: e.later === 'todo' ? 'to check' : e.later! })),
    [board.items],
  )
  // the questions it left (and the person's answers): readable when the Questions card is shared with it, or not on
  // the board at all
  const questions = useData(() => get<Question[]>('/api/questions'), [], { refreshOn: ['questions'] })
  const questionList: QuestionItem[] = useMemo(
    () =>
      (questions.data || []).map(q => ({
        id: q.id,
        question: q.question,
        ...(q.guess ? { guess: q.guess } : {}),
        ...(q.about ? { about: q.about } : {}),
        ...(q.choices?.length ? { choices: q.choices } : {}),
        ...(q.answer ? { answer: q.answer } : {}),
        ...(q.kind === 'proposal' ? { kind: 'plan' as const } : {}),
        state: q.answeredAt ? 'answered' : 'open',
      })),
    [questions.data],
  )
  // one it asked itself and nobody answered yet is its own to take back (a question answered in the chat meanwhile
  // stayed on the board for hours, waiting for an Allow)
  useEffect(() =>
    onOwnQuestion(which => {
      const by = currentCaller()
      if (!by) return false
      try {
        const q = pick(questions.data || [], which, x => x.id, x => x.question, 'question')
        return q.by !== 'you' && !q.answeredAt && (q.chat && by.chat ? q.chat === by.chat : !!q.label && q.label === by.label)
      } catch {
        return false
      }
    }),
  )
  const questionsOpen = !cards.some(c => c.type === 'questions') || listOpen('questions')
  const snippetList: SnippetItem[] = useMemo(
    () => (snippets.data || []).map(s => ({ id: s.id, title: s.title, secret: s.secret, ...(s.secret ? {} : { text: s.preview }) })),
    [snippets.data],
  )

  const fold = (id: string, f: boolean) => {
    board.remember()
    rf.setNodes(ns => ns.map(n => (n.id === id ? foldNode(n, f) : n)))
    board.persist()
  }
  // a change Claude makes to a draft, in place, on what it last read: what the user typed is saved first and their typing
  // held while it writes; changed since it read, nothing is written and Claude is told what is there now
  const changeDraft = async (ref: string, ch: DraftGiven) => {
    const read = draftReads.get(ref)
    if (!read) throw new Error('Read the draft first (read()), as the user may have changed it.')
    await draftHold(ref, true)
    try {
      const d = await post<DraftData>('/api/drafts/claude', { path: ref, change: ch, read })
      draftReads.set(ref, { to: d.to, subject: d.subject, body: d.body })
      said(`Claude changed the draft "${d.title}"`)
    } catch (e) {
      // (what's there now is what the next change is made on: the error gave it to Claude)
      const d = await get<DraftData>(`/api/drafts?p=${encodeURIComponent(ref)}`).catch(() => null)
      if (d) draftReads.set(ref, { to: d.to, subject: d.subject, body: d.body })
      throw e
    } finally {
      void draftHold(ref, false)
    }
  }
  // a change Claude makes to a study card: cards added, or the results cleared (the card reads it again)
  const changeStudy = async (ref: string, title: string, ch: { add?: unknown[]; reset?: boolean }) => {
    if (ch.reset) {
      await post('/api/study/reset', { path: ref })
      said(`Claude cleared the results of ${title}`)
    } else if (ch.add) {
      await post('/api/study/cards', { path: ref, cards: ch.add })
      said(`Claude added ${ch.add.length === 1 ? 'a card' : `${ch.add.length} cards`} to ${title}`)
    }
  }
  // a change Claude makes to a table: read it, change it, save it (the card reads it again)
  const changeTable = async (ref: string, title: string, ch: TableChange, cardId?: string) => {
    const t = await get<TableData>(`/api/tables?p=${encodeURIComponent(ref)}`)
    let rows = t.rows.map(r => [...r])
    const head = rows[0] || []
    let meta: TableMeta | undefined
    // a block named as in Excel ("B2:C4"), inside the table
    const blockOf = (v: unknown) => {
      const g = parseRange(words(v))
      const last = `${colLetters(Math.max(0, head.length - 1))}${rows.length}`
      if (!g) throw new Error(`"${words(v)}" isn't a cell or a block of cells. Name them as in Excel: B2, or B2:C4 (row 1 is the header; this table runs A1 to ${last}).`)
      if (g.r1 >= rows.length || g.c1 >= head.length) throw new Error(`${rangeName(g)} is outside the table, which runs A1 to ${last}.`)
      return g
    }
    // a walk-through, shown on the table at once (nothing written)
    if (ch.guide !== undefined) {
      const raw = Array.isArray(ch.guide) ? ch.guide : []
      if (!raw.length) throw new Error('Give the steps: [{ cells: "B2" | ["B2", "C2"] | "B2:B7", say: "what to notice" }, …].')
      const steps: GuideStep[] = raw.slice(0, 30).map((s: any, i: number) => {
        const names = (Array.isArray(s?.cells) ? s.cells : [s?.cells]).map(words).filter(Boolean)
        if (!names.length) throw new Error(`Step ${i + 1} names no cells.`)
        const say = words(s?.say ?? s?.text)
        if (!say) throw new Error(`Step ${i + 1} says nothing: give it a line in "say".`)
        return { cells: names.slice(0, 4).map(blockOf), names: names.slice(0, 4), say: say.slice(0, 400) }
      })
      tableLive.set(ref, { guide: { steps, at: 0, by: 'Claude' } })
      // once Focus has framed the table, frame it again with room below for the steps' box under it, the Focus bar,
      // the toolbar and this line, so Back and Next are never under them
      if (cardId) setTimeout(() => {
        const box = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${cardId}"] .tbl-guide`)
        const below = Math.round((box?.offsetHeight ?? 110) * rf.getZoom()) + 200
        rf.fitView({ nodes: [{ id: cardId }], duration: 320, padding: { ...CLEAR_OF_CONTROLS, bottom: `${below}px` }, maxZoom: 1 })
      }, 420)
      said(`Claude is walking you through ${title}: Next for each step`)
      return
    }
    if (ch.chart) {
      const [r, kk, byArg, howArg] = ch.chart
      const k = words(kk).toLowerCase()
      const kind: ChartKind = /pie/.test(k) ? 'pie' : /line/.test(k) ? 'line' : 'bar'
      if (!cardId) throw new Error('That table is not on the board.')
      // totals by a column: its heading (or letter, or number from 1); the block (all of the table if not given) holds
      // the numbers to add up
      let group: GroupBy | null = null
      if (words(byArg)) {
        const w = words(byArg)
        let by = head.findIndex(h => h.trim().toLowerCase() === w.toLowerCase())
        if (by < 0 && /^[A-Za-z]{1,3}$/.test(w)) by = colIndex(w)
        if (by < 0 && Number.isInteger(Number(w)) && Number(w) >= 1) by = Number(w) - 1
        if (by < 0 || by >= head.length) throw new Error(`No column "${w}" to group by. The columns: ${head.map(h => `"${h}"`).join(', ')}.`)
        const h = words(howArg).toLowerCase()
        group = { by, how: /av|mean/.test(h) ? 'avg' : /count|rows|how many/.test(h) ? 'count' : 'sum' }
      }
      const g = group && !words(r) ? { r0: 0, c0: 0, r1: OPEN_END, c1: Math.max(0, head.length - 1) } : blockOf(r)
      place(newChart(asAgent, cardId, ref, g, kind, group))
      said(group ? `Claude made a ${kind} chart of ${title} by ${head[group.by] || 'a column'}` : `Claude made a ${kind} chart of ${title}, ${rangeName(g)}`)
      return
    }
    const col = (c: unknown) => {
      const n = Number(c)
      if (Number.isInteger(n) && n >= 1) return n - 1
      const i = head.findIndex(h => h.trim().toLowerCase() === words(c).toLowerCase())
      if (i < 0) throw new Error(`No column "${words(c)}". The columns: ${head.map(h => `"${h}"`).join(', ')} (or a number from 1).`)
      return i
    }
    const row = (r: unknown) => {
      const n = Number(r)
      if (Number.isInteger(n) && n >= 1) {
        if (n > rows.length - 1) throw new Error(`The table has ${rows.length - 1} rows (row 1 is the first under the header).`)
        return n
      }
      const i = rows.findIndex((x, k) => k > 0 && (x[0] || '').trim().toLowerCase() === words(r).toLowerCase())
      if (i < 0) throw new Error(`No row starting "${words(r)}". Name a row by its first cell, or by its number (1 is the first under the header).`)
      return i
    }
    let done = ''
    let move: TableMove | null = null // (the charts of the table keep to their cells)
    if (ch.setCell) {
      const [r, c, text] = ch.setCell
      const ri = row(r)
      const ci = col(c)
      while (rows[ri].length <= ci) rows.forEach(x => x.push(''))
      rows[ri][ci] = text
      done = `Claude filled in ${title}`
    } else if (ch.addRows) {
      const head = (rows[0] ?? []).map(h => words(h).toLowerCase())
      const added = ch.addRows.map(r => {
        if (Array.isArray(r)) return r
        const odd = Object.keys(r).filter(k => !head.includes(words(k).toLowerCase()))
        if (odd.length) throw new Error(`No column ${odd.map(k => `"${k}"`).join(', ')} in ${title}: its columns are ${(rows[0] ?? []).map(h => `"${h}"`).join(', ')}.`)
        return head.map(h => r[Object.keys(r).find(k => words(k).toLowerCase() === h) ?? ''] ?? '')
      })
      move = { axis: 'row', at: rows.length, n: added.length }
      rows.push(...added)
      done = `Claude added ${ch.addRows.length === 1 ? 'a row' : `${ch.addRows.length} rows`} to ${title}`
    } else if (ch.setRows) {
      rows = wholeRows(ch.setRows, rows[0])
      if (rows.length > t.rows.length) move = { axis: 'row', at: t.rows.length, n: rows.length - t.rows.length }
      done = `Claude rewrote ${title}`
    } else if (ch.removeRow !== undefined) {
      const r = row(ch.removeRow)
      rows = removeRow(rows, r)
      move = { axis: 'row', at: r, n: -1 }
      done = `Claude took a row out of ${title}`
    } else if (ch.sortBy) {
      const c = col(ch.sortBy[0])
      rows = sortRows(rows, c, ch.sortBy[1], hasFormulas(rows) ? evaluate(rows).map(r => r.map(x => x.value)) : undefined)
      done = `Claude sorted ${title} by ${head[c]?.trim() || `column ${c + 1}`}`
    } else if (ch.setType) {
      const c = col(ch.setType[0])
      const type = typeFrom(words(ch.setType[1]))
      if (!type) throw new Error('A column type is text, number, currency, date, choice or checkbox.')
      const was = settingOf(t.meta, c) ?? {}
      const opt = ch.setType[2] as any
      const next: ColumnSetting = { ...(was.rules ? { rules: was.rules } : {}), ...(type === 'text' ? {} : { type }) }
      if (type === 'currency') next.symbol = words(typeof opt === 'string' ? opt : opt?.symbol) || was.symbol || '€'
      if (type === 'choice') {
        const given = Array.isArray(opt) ? opt : Array.isArray(opt?.options) ? opt.options : null
        next.options = (given ?? [...new Set(rows.slice(1).map(r => (r[c] ?? '').trim()).filter(Boolean))]).map(words).filter(Boolean).slice(0, 30)
      }
      meta = withSetting(t.meta, c, next)
      // dates typed any way are kept as Excel reads them
      if (type === 'date') rows = rows.map((r, i) => (i ? r.map((v, j) => (j === c ? stored(v, next) : v)) : r))
      done = `Claude made ${head[c]?.trim() || `column ${c + 1}`} a ${type} column`
    } else if (ch.highlight) {
      const given = ch.highlight
      if (given.slice(0, 2).some(x => x && typeof x === 'object')) throw new Error('highlight takes highlight(column, when, value?, color?, row?), for example highlight("Status", "equals", "Late", "red"). One row by its number can\'t be tinted: give the rule its cells meet.')
      const c = col(given[0])
      // a word the column holds and no rule, then a colour ("Status", "Good", "green"): the cells that say so
      const isCell = rows.slice(1).some(r => words(r[c]).toLowerCase() === words(given[1]).toLowerCase())
      const isShade = (SHADES as string[]).includes(words(given[2]).toLowerCase().replace(/\b(whole )?row\b/, '').trim())
      if (words(given[1]) && isCell && (isShade || given[2] === undefined) && !/^(empty|overdue|ticked)$/i.test(words(given[1]))) ch = { highlight: [given[0], 'equals', given[1], given[2], given[3]] }
      const hl = ch.highlight!
      const w = words(hl[1]).toLowerCase()
      // (overdue first: it starts with "over")
      const when: When | undefined = /^(overdue|past|late|before today)/.test(w) ? 'overdue' : /^(above|over|greater|more|>|after)/.test(w) ? 'above' : /^(below|under|less|<|before$)/.test(w) ? 'below' : /^(equals?|is|=|==)$/.test(w) ? 'equals' : /^contain/.test(w) ? 'contains' : /^(empty|blank|missing)/.test(w) ? 'empty' : /^(ticked|checked|done|true)/.test(w) ? 'ticked' : undefined
      if (!when) throw new Error('A rule is above, below, equals or contains (with a value), or empty, overdue (a date before today) or ticked.')
      const value = words(hl[2])
      if (['above', 'below', 'equals', 'contains'].includes(when) && !value) throw new Error(`"${when}" needs a value to compare with.`)
      // the colour, and whether the whole row takes it ("row", true, or "yellow row")
      const shadeWord = words(hl[3]).toLowerCase().replace(/\b(whole )?row\b/, '').trim()
      const color = (SHADES as string[]).includes(shadeWord) ? (shadeWord as Shade) : 'red'
      const wholeRow = hl[4] === true || /row/i.test(words(hl[4])) || /\brow\b/i.test(words(hl[3]))
      const was = settingOf(t.meta, c) ?? {}
      meta = withSetting(t.meta, c, { ...was, rules: [...(was.rules ?? []), { when, ...(['above', 'below', 'equals', 'contains'].includes(when) ? { value } : {}), color, ...(wholeRow ? { row: true } : {}) }] })
      done = `Claude highlighted ${wholeRow ? 'rows' : 'cells'} by ${head[c]?.trim() || `column ${c + 1}`}`
    } else if (ch.clearHighlights) {
      const given = ch.clearHighlights[0]
      const which = given === undefined || words(given) === '' ? head.map((_, i) => i) : [col(given)]
      meta = { columns: (t.meta?.columns ?? []).map((s, i) => (s && which.includes(i) ? (({ rules, ...rest }) => (Object.keys(rest).length ? rest : null))(s) : s)) }
      done = `Claude took the highlights off ${title}`
    }
    await put('/api/tables', { path: ref, rows, baseMtime: t.mtime, by: 'Claude', ...(meta ? { meta } : {}) })
    const chartsBack = move && chartsFollow(board, rf.getNodes() as CardNode[], ref, t.rows, move)
    // what Claude reads next is the table as it is now, not as it was before this change (read again, then drawn)
    await tables.reload()
    await frame()
    // replacing it or taking a row out happens at once (it isn't asked first): Undo puts the table back as it was
    if (ch.setRows || ch.removeRow !== undefined) undoable(done, () => put('/api/tables', { path: ref, rows: t.rows, by: 'you' }).then(() => (chartsBack?.(), tables.reload())))
    else said(done)
  }

  // a card just made is there for an agent once its part is drawn and open to agents: the next step of the same call
  // can use it (up to 3 s; after that the step says what it can't find, as before)
  /** The next frame drawn, or 50 ms, whichever comes first: a window that isn't drawing (covered, or in a pane out of
   * sight) never holds a step up. */
  const frame = () =>
    new Promise<void>(r => {
      const t = setTimeout(r, 50)
      requestAnimationFrame(() => (clearTimeout(t), r()))
    })
  const ready = async (id?: string) => {
    if (!id) return
    for (let i = 0; i < 60; i++) {
      const el = document.querySelector(`[data-card="${id}"]`)
      if (el && !el.hasAttribute('data-agent-hidden')) {
        // (a moment more: the agent layer lists a part after it's drawn and its effects have run)
        for (let f = 0; f < 3; f++) await frame()
        await new Promise(r => setTimeout(r, 60))
        return
      }
      await new Promise(r => setTimeout(r, 50))
    }
  }

  // a card Claude just made, once drawn at its real size (a table or page grows past the size it was placed with):
  // if it now lies on another card or a diagram, it moves to the nearest free spot (a table had landed on a diagram)
  const readyClear = async (id?: string) => {
    await ready(id)
    if (!id) return
    for (let f = 0; f < 4; f++) await frame()
    const me = rf.getNode(id)
    // (only one just made: a card already there, shown again, stays where the user put it)
    if (!me || me.hidden || !me.data.born || Date.now() - me.data.born > 30_000) return
    const size = { w: me.measured?.width ?? me.width ?? 400, h: me.measured?.height ?? me.height ?? 300 }
    // (a group counts as in the way too: what Claude shows or makes goes into a group only when it says so, with
    // moveToSection; it landed in, or half across, whatever group lay in the middle of the view, 16 Dec)
    const others = rf.getNodes().filter(n => n.id !== id && !n.hidden && spaceOf(n) === spaceOf(me) && !n.data.tucked && (inTheWay(n) || isSection(n)))
    const pos = freeSpot(me.position, size, others)
    if (pos.x === me.position.x && pos.y === me.position.y) return
    rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, position: pos } : n)))
    board.persist()
  }

  // a card just added, once React Flow has it: its setNodes is applied at the next draw, so straight after adding it
  // getNode doesn't know it yet (the 0.2.66 fix read no path there and did nothing; CI's 'Claude's own work' kept failing)
  const nodeSoon = async (id?: string) => {
    if (!id) return undefined
    for (let t = 0; t < 60; t++) {
      const n = rf.getNode(id)
      if (n) return n
      await new Promise(r => setTimeout(r, 50))
    }
  }

  // a note just made has its title once the notes list has it (until then it's "Untitled sticky note"): the step waits
  // for that, so a later step of the same call can name it by its first line
  const noteListed = async (id?: string) => {
    const path = (await nodeSoon(id))?.data.ref
    if (!id || !path) return
    const wait = () => new Promise(r => setTimeout(r, 50))
    for (let t = 0; t < 60 && !notesRef.current?.notes.some(x => x.path === path); t++) await wait()
    // (the card's own title, as an agent is given it, comes a moment after the notes list: only for one on the board shown)
    const now = rf.getNode(id) as CardNode | undefined
    if (!now || spaceOf(now) !== board.space) return
    // (and as the agent library has it: it registers the card's new name a moment after the board shows it; a card
    // Claude makes is shared with it, so it comes; 6 s at most on a busy PC)
    for (let t = 0; t < 120; t++) {
      const c = visibleRef.current.find(x => x.id === id)
      if (c && !/^Untitled (sticky )?note$/.test(c.title) && hasLabel(c.title)) break
      await wait()
    }
    for (let f = 0; f < 2; f++) await frame()
  }

  // the cards a new section goes round, when the box round them would hold others too (a group is what lies in its box):
  // put side by side in open ground near where the first is, so the section holds them and nothing else
  const putAway = (id: string) => {
    const n = rf.getNode(id)
    return !!n && !!(n.data.tucked || n.data.inside || n.data.shelf)
  }
  const gatherClear = (ids: string[]) => {
    const all = rf.getNodes() as CardNode[]
    const mine = ids.map(id => all.find(n => n.id === id)).filter((n): n is CardNode => !!n && !n.hidden)
    if (mine.length < 2) return false
    const PAD = 40
    const u = unionOf(mine.map(n => boxOf(n)))
    const box = { x: u.x - PAD, y: u.y - PAD, w: u.w + PAD * 2, h: u.h + PAD * 2 }
    const set = new Set(ids)
    const here = all.filter(n => !set.has(n.id) && !n.hidden && !n.data.tucked && spaceOf(n) === spaceOf(mine[0]))
    const inBox = (n: CardNode) => {
      const b = boxOf(n)
      const cx = b.x + b.w / 2
      const cy = b.y + b.h / 2
      return !isSection(n) && cx > box.x && cx < box.x + box.w && cy > box.y && cy < box.y + box.h
    }
    if (!here.some(inBox)) return false
    const GAP = 28
    // the pieces: a diagram's blocks together, as drawn (moved one by one they came apart); any other card by itself
    const groups = new Map<string, CardNode[]>()
    for (const n of mine) {
      const k = n.data.diagram ? `d:${n.data.diagram}` : n.id
      groups.set(k, [...(groups.get(k) || []), n])
    }
    const pieces = [...groups.values()].map(members => ({ members, box: unionOf(members.map(m => boxOf(m))) }))
    // in rows, about as many to a row as there are rows
    const cols = Math.max(1, Math.ceil(Math.sqrt(pieces.length)))
    const offset = new Map<(typeof pieces)[number], { x: number; y: number }>()
    let y = 0
    let W = 0
    for (let r = 0; r * cols < pieces.length; r++) {
      const row = pieces.slice(r * cols, r * cols + cols)
      let x = 0
      for (const p of row) {
        offset.set(p, { x, y })
        x += p.box.w + GAP
      }
      W = Math.max(W, x - GAP)
      y += Math.max(...row.map(p => p.box.h)) + GAP
    }
    const H = y - GAP
    // (room kept round it for the section's padding and its title)
    const spot = freeSpot({ x: u.x - PAD, y: u.y - PAD - 40 }, { w: W + PAD * 2, h: H + PAD * 2 + 40 }, here.filter(n => inTheWay(n) || !inBox(n)))
    const moveBy = new Map<string, { dx: number; dy: number }>()
    for (const p of pieces) {
      const o = offset.get(p)!
      const dx = Math.round(spot.x + PAD + o.x - p.box.x)
      const dy = Math.round(spot.y + PAD + 40 + o.y - p.box.y)
      for (const m of p.members) moveBy.set(m.id, { dx, dy })
    }
    rf.setNodes(ns => ns.map(n => (moveBy.has(n.id) ? { ...n, position: { x: n.position.x + moveBy.get(n.id)!.dx, y: n.position.y + moveBy.get(n.id)!.dy } } : n)))
    return true
  }

  // a section Claude just made round some cards, once laid out: if it lies on other cards, it moves (with what is in
  // it) to the nearest free spot, so nothing ends up under it (it had landed on a card, and the chat tidied the board)
  // (members: the cards it was made round. Laid out in rows it can come out wider, over a card that isn't one of them,
  // which then counted as in it and went along)
  const clearSection = async (id: string, members?: Set<string>) => {
    for (let f = 0; f < 6; f++) await frame()
    const s = rf.getNode(id) as CardNode | undefined
    if (!s || s.hidden) return
    const all = rf.getNodes() as CardNode[]
    const inside = members ?? new Set(board.sectionCards(id).map(n => n.id))
    const size = { w: s.measured?.width ?? s.width ?? 400, h: s.measured?.height ?? s.height ?? 300 }
    const me = boxOf(s)
    // (a section it sits in is no obstacle: the cards in that one are)
    const holds = (o: CardNode) => isSection(o) && boxOf(o).x <= me.x && boxOf(o).y <= me.y && boxOf(o).x + boxOf(o).w >= me.x + me.w && boxOf(o).y + boxOf(o).h >= me.y + me.h
    const others = all.filter(n => n.id !== id && !inside.has(n.id) && !n.hidden && spaceOf(n) === spaceOf(s) && !n.data.tucked && !holds(n))
    // (its title stands above it: room kept for that too)
    const pos = freeSpot({ x: s.position.x, y: s.position.y - 40 }, { w: size.w, h: size.h + 40 }, others)
    const dx = Math.round(pos.x - s.position.x)
    const dy = Math.round(pos.y + 40 - s.position.y)
    if (!dx && !dy) return
    rf.setNodes(ns => ns.map(n => (n.id === id || inside.has(n.id) ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)))
    board.persist()
  }

  // a card Claude just pinned a caption on: the caption takes room above it (and left of it, when wider), which can lie
  // on the cards there. If it does, the card moves, caption and all, to the nearest free spot, staying in its section
  // (13 Dec: two tables captioned after they were placed covered the diagram above them). True when it moved.
  const clearCard = async (id: string) => {
    // (the caption is drawn and measured first: its room is known a frame or two after it's set)
    for (let f = 0; f < 4; f++) await frame()
    const n = rf.getNode(id) as CardNode | undefined
    if (!n || n.hidden || n.data.locked || !n.data.captionRoom) return false
    const all = rf.getNodes() as CardNode[]
    const me = boxOf(n)
    const home = sectionOf(n, all)
    // as the overlap check counts it: by more than a sliver, on a card that isn't a section
    const MIN = 12
    const meets = (o: CardNode) => {
      const b = boxOf(o)
      return Math.min(me.x + me.w, b.x + b.w) - Math.max(me.x, b.x) > MIN && Math.min(me.y + me.h, b.y + b.h) - Math.max(me.y, b.y) > MIN
    }
    const others = all.filter(o => o.id !== id && !o.hidden && !o.data.tucked && spaceOf(o) === spaceOf(n))
    if (!others.some(o => !isSection(o) && meets(o))) return false
    // beside what it lay on, lined up with its edge, as a card dropped on others goes (a section it is in is no
    // obstacle: the cards in it are, and any other section)
    const pos = besideSpot({ x: me.x, y: me.y }, { w: me.w, h: me.h }, others.filter(o => !isSection(o) || !!o.data.diagram || !inSection(o, n)))
    if (!pos) return false
    rf.setNodes(ns => ns.map(x => (x.id === id ? { ...x, position: fromFootprint(pos, x) } : x)))
    // its section grows round it where it went
    if (home) {
      await frame()
      board.growAround([id], home.id)
    }
    board.persist()
    return true
  }

  // a question (or a plan) is seen where the person is: a Questions card open in this space shows it; otherwise the
  // Questions panel slides in at the side of the screen (no card is moved or brought onto the board)
  const showQuestion = () => {
    // (a comment thread left open, where the user asked, gives way: the question is what to answer now)
    emit('comments-close', {})
    const card = rf.getNodes().find(n => n.type === 'questions')
    if (card && !card.hidden && !card.data.tucked && !card.data.inside && spaceOf(card) === board.space) {
      if (card.data.folded) bringOut(card.id)
      touchCard(card.id, 'writing')
    } else emit('questions-panel', { open: true })
  }

  // made for another space: it goes there (the user's view stays where it is; the toast says where it went)
  // the board for what an agent makes: its cards aren't selected, and the person's own selection stays
  const asAgent = { ...board, addCard: (type: CardType, ref: string, opts?: PlaceOpts) => board.addCard(type, ref, { ...opts, byAgent: true }) }
  const place = (id: string | undefined, space?: string) => {
    // what an agent makes is shared with agents: it can go on working with it
    if (id) board.setCardAgents([id], 'shared')
    // and marked as made by Claude, so a later chat knows which cards are its own
    if (id) rf.setNodes(ns => ns.map(n => (n.id === id && !n.data.madeBy ? { ...n, data: { ...n.data, madeBy: 'Claude' } } : n)))
    if (id) touchCard(id, 'made')
    if (!id || !space || spaceId(space) === board.space) return
    // (in Focus it stays in the space shown: moving it would end the person's Focus)
    if (board.focusing) return
    board.moveToSpace([id], spaceId(space))
  }

  // a card beside another (a gap between them), in that card's space; if something is already there, the nearest free
  // spot. Two cards with an arrow between them get a wider gap, so the arrow (and its label) shows. It can be undone
  // (Ctrl+Z) like any move.
  /**
   * A group moved whole: it and everything in it (open or folded, groups in it too) beside a card or another group, on
   * the same board, clear of what else is there. Before, Claude moved cards one by one and tidied, and a tour ended up
   * over a group's heading after seven rounds (16 Dec review).
   */
  const moveSection = (name: string, otherName: string, side: Side): string => {
    const sec = sectionListRef.current.find(x => x.name === name)
    const s = sec && (rf.getNode(sec.id) as CardNode | undefined)
    if (!sec || !s) throw new Error(`No section "${name}".`)
    if (s.data.tucked || s.data.shelf || s.data.inside) throw new Error(`The group "${name}" is put away: bring it back first (tuckSection("${name}", false)).`)
    const there = spaceOf(s)
    const all = rf.getNodes() as CardNode[]
    const otherSec = sectionListRef.current.find(x => x.name.toLowerCase() === otherName.toLowerCase())
    const otherCard = otherSec ? undefined : visible.find(c => c.title.toLowerCase() === otherName.toLowerCase() || c.id === otherName)
    const o = (otherSec ? rf.getNode(otherSec.id) : otherCard ? rf.getNode(otherCard.id) : undefined) as CardNode | undefined
    if (!o) throw new Error(`No card or group "${otherName}" to put it beside.`)
    if (o.id === s.id) throw new Error('A group goes beside something else, not itself.')
    if (spaceOf(o) !== there) throw new Error(`"${otherName}" is on another board ("${spaceName(spaceOf(o))}"): moveToSpace the cards there, or put the group beside something on its own board.`)
    // what goes with it: what lies in it (as if shown, on a board out of sight), and what it holds folded
    const lies = (n: CardNode) => spaceOf(n) === there && !n.data.tucked && !n.data.inside && !n.data.shelf && inSection(s, { ...n, hidden: false })
    const moving = new Set<string>([s.id, ...all.filter(lies).map(n => n.id), ...heldBy(s.id, all).map(n => n.id)])
    for (const n of all) if (moving.has(n.id) && isSection(n)) for (const x of [...all.filter(y => y.id !== n.id && spaceOf(y) === there && !y.data.tucked && !y.data.inside && inSection(n, { ...y, hidden: false })), ...heldBy(n.id, all)]) moving.add(x.id)
    if (moving.has(o.id)) throw new Error(`"${otherName}" is inside the group "${name}": put it beside something outside it.`)
    const GAP = 60
    const box = (n: CardNode) => boxOf({ ...n, height: n.data.folded && n.data.openH ? Math.max(n.data.openH, n.height ?? 0) : n.height } as CardNode)
    const sb = box(s)
    // (a group's title stands above it: room kept for it, theirs and its own)
    const ob = box(o)
    const head = (n: CardNode) => (isSection(n) ? 40 : 0)
    const want =
      side === 'right' ? { x: ob.x + ob.w + GAP, y: ob.y - head(o) + head(s) }
      : side === 'left' ? { x: ob.x - sb.w - GAP, y: ob.y - head(o) + head(s) }
      : side === 'below' ? { x: ob.x, y: ob.y + ob.h + GAP + head(s) }
      : { x: ob.x, y: ob.y - head(o) - sb.h - GAP }
    // (everything else on its board is in the way, groups too: a group doesn't land in another)
    const others = all.filter(n => !moving.has(n.id) && spaceOf(n) === there && !n.data.tucked && !n.data.inside && !n.data.shelf)
    const spot = freeSpot({ x: want.x, y: want.y - head(s) }, { w: sb.w, h: sb.h + head(s) }, others)
    const dx = Math.round(spot.x - sb.x)
    const dy = Math.round(spot.y + head(s) - sb.y)
    if (!dx && !dy) return `The group "${name}" is there already.`
    board.remember()
    rf.setNodes(ns => ns.map(n => (moving.has(n.id) ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)))
    board.persist()
    touchCard(s.id, 'arranging')
    if (there === board.space) setTimeout(() => rf.fitView({ nodes: [{ id: s.id }, { id: o.id }], duration: 320, padding: 0.15, maxZoom: 1 }), 60)
    said(`Claude moved the group "${name}" ${side === 'right' || side === 'left' ? `to the ${side} of` : side} ${otherName}`)
    return `Moved the group "${name}" with the ${moving.size - 1} things in it ${side === 'right' || side === 'left' ? `to the ${side} of` : side} "${otherName}"${there !== board.space ? ` on the board "${spaceName(there)}"` : ''}.`
  }
  const placeNextTo = (id: string, title: string, otherTitle: string, side: Side) => {
    const other = visible.find(c => c.title === otherTitle && c.id !== id)
    const a = rf.getNode(id)
    const b = other && rf.getNode(other.id)
    if (!a || !b) throw new Error(`No card "${otherTitle}" on the board.`)
    const GAP = between(id, b.id).length ? 96 : 28
    // (each with its pinned caption, if it has one: the card goes beside the other's caption too, and its own clear of it)
    const foot = (n: CardNode) => withRoom({ ...n.position, w: n.measured?.width ?? n.width ?? 400, h: n.measured?.height ?? n.height ?? 300 }, n)
    const fa = foot(a)
    const fb = foot(b)
    const ra = { top: a.position.y - fa.y, left: a.position.x - fa.x }
    // where its box goes: lined up with the other card's own edge (left, or top), beside its box
    const want =
      side === 'right' ? { x: fb.x + fb.w + GAP, y: b.position.y - ra.top }
      : side === 'left' ? { x: fb.x - fa.w - GAP, y: b.position.y - ra.top }
      : side === 'below' ? { x: b.position.x - ra.left, y: fb.y + fb.h + GAP }
      : { x: b.position.x - ra.left, y: fb.y - fa.h - GAP }
    const there = spaceOf(b)
    // (a section isn't in the way, but a diagram's is: the card would sit among its blocks)
    const pos = fromFootprint(freeSpot(want, fa, rf.getNodes().filter(n => n.id !== id && spaceOf(n) === there && !n.data.tucked && inTheWay(n))), a)
    board.remember()
    rf.setNodes(ns =>
      ns.map(n => {
        if (n.id !== id) return n
        const { space: _s, tucked: _t, inside: _i, ...data } = n.data
        return { ...n, position: pos, hidden: there !== board.space, data: there === 'main' ? data : { ...data, space: there } }
      }),
    )
    board.persist()
    const plain = (t: string) => t.replace(/ card$/, '')
    said(`Claude put ${plain(title)} ${side === 'right' || side === 'left' ? `to the ${side} of` : side} ${plain(otherTitle)}`)
  }

  /**
   * What Claude draws on the board: { shape: 'box', around: [cards] } a box 16 px round them, { shape: 'line', from, to }
   * a straight stroke between the nearest edges of two cards, { shape: 'text', text, at: card, side? } words beside a
   * card (above unless a side is given); each may give color (ink, red, orange, green or blue). The drawing is marked as
   * Claude's. Returns its ref.
   */
  const draw = (spec: Record<string, unknown>): string => {
    const shape = words(spec.shape).toLowerCase()
    const names: Record<string, DrawColor> = { ink: 'ink', black: 'ink', white: 'ink', charcoal: 'ink', red: 'red', orange: 'orange', green: 'green', blue: 'blue' }
    const given = words(spec.color).toLowerCase()
    if (given && !names[given]) throw new Error(`A colour is ink, red, orange, green or blue, not "${given}".`)
    const color = names[given] ?? 'ink'
    const card = (which: unknown) => {
      const c = pick(visible, which, c => c.id, c => c.title, 'card')
      if (c.spaceId !== board.space) throw new Error(`"${c.title}" is in another space. switchSpace there first, or moveToSpace it here.`)
      const n = rf.getNode(c.id)
      if (!n) throw new Error(`No card "${c.title}" on the board.`)
      return { id: c.id, title: c.title, box: boxOf(n) }
    }
    let made: Omit<Drawing, 'id' | 'space'>
    let what: string
    let label: Omit<Drawing, 'id' | 'space'> | null = null
    if (shape === 'circle' || shape === 'ring' || shape === 'loop') {
      // round some cells of a table, or a bar, point or slice of a chart: found where they are on the screen, drawn on
      // the board in its own units, so the ring stays on them as the board moves
      const c = card(spec.on ?? spec.card)
      const found = findSpots(c.id, { cells: words(spec.cells), at: words(spec.at), series: words(spec.series) })
      const shown = shownRect(c.id)!
      const seen = found.spots.filter(s => s.rect.x + s.rect.w / 2 >= shown.x && s.rect.x + s.rect.w / 2 <= shown.x + shown.w && s.rect.y + s.rect.h / 2 >= shown.y && s.rect.y + s.rect.h / 2 <= shown.y + shown.h)
      if (!seen.length) throw new Error(`${found.kind === 'table' ? `Cells ${words(spec.cells)}` : `"${words(spec.at)}"`} of ${c.title} are out of sight in the card (scrolled away, or the card is too small): focus() it or make room first.`)
      const u = unionRect(seen.map(s => s.rect))
      const a = rf.screenToFlowPosition({ x: u.x, y: u.y })
      const b = rf.screenToFlowPosition({ x: u.x + u.w, y: u.y + u.h })
      const box = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }
      const points = ringAround(box, found.kind === 'table' ? 6 : 10)
      made = { kind: 'pen', color: given ? color : 'red', points }
      const named = found.kind === 'table' ? cellsText(seen.map(s => s.name)) : [...new Set(seen.map(s => (s.series && found.spots.some(x => x.series !== s.series) ? `${s.name} · ${s.series}` : s.name)))].join(', ')
      what = `a circle round ${named} on ${c.title}`
      const note = String(spec.label ?? spec.note ?? '').replace(/\s+$/, '').slice(0, 200)
      if (note.trim()) {
        const xs = points.map(p => p[0]), ys = points.map(p => p[1])
        const right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys)
        const t = textBounds(note, { x: 0, y: 0 })
        // just past the card's right edge, level with the ring: words drawn on the card would be hidden under it
        const edge = c.box ? c.box.x + c.box.w : right
        label = { kind: 'text', color: made.color, at: { x: Math.round(Math.max(right, edge) + 14), y:Math.round((top + bottom) / 2 - t.h / 2) }, text: note }
      }
    } else if (shape === 'box') {
      const list = [spec.around].flat().map(words).filter(Boolean)
      if (!list.length) throw new Error('Name the cards to draw the box round: around: [titles].')
      const cs = list.map(card)
      const u = unionOf(cs.map(c => c.box))
      const PAD = 16
      made = { kind: 'box', color, rect: { x: Math.round(u.x - PAD), y: Math.round(u.y - PAD), w: Math.round(u.w + PAD * 2), h: Math.round(u.h + PAD * 2) } }
      what = `a box round ${cs.length === 1 ? cs[0].title : `${cs.length} cards`}`
    } else if (shape === 'line') {
      const a = card(spec.from)
      const b = card(spec.to)
      if (a.title === b.title) throw new Error('A line goes from one card to another: name two cards (from, to).')
      made = { kind: 'pen', color, points: betweenEdges(a.box, b.box) }
      what = `a line from ${a.title} to ${b.title}`
    } else if (shape === 'text') {
      const text = String(spec.text ?? '').replace(/\s+$/, '').slice(0, TEXT_MAX)
      if (!text.trim()) throw new Error('Give the words to write: text.')
      const c = card(spec.at)
      const side = words(spec.side) ? SIDES[words(spec.side).toLowerCase()] : 'above'
      if (!side) throw new Error('A side is above, below, left or right.')
      const t = textBounds(text, { x: 0, y: 0 })
      const GAP = side === 'above' || side === 'below' ? 12 : 16
      const at =
        side === 'above' ? { x: c.box.x, y: c.box.y - t.h - GAP }
        : side === 'below' ? { x: c.box.x, y: c.box.y + c.box.h + GAP }
        : side === 'left' ? { x: c.box.x - t.w - GAP, y: c.box.y }
        : { x: c.box.x + c.box.w + GAP, y: c.box.y }
      made = { kind: 'text', color, at: { x: Math.round(at.x), y: Math.round(at.y) }, text }
      what = `"${text.length > 30 ? `${text.slice(0, 30)}…` : text}" ${side === 'above' || side === 'below' ? side : `to the ${side} of`} ${c.title}`
    } else throw new Error('A shape is "box" (around: [cards]), "line" (from, to), "text" (text, at, side?) or "circle" (on: a table or chart; cells: "B7:D7" or at: a chart label; label?).')
    const id = board.addDrawing({ ...made, madeBy: 'Claude' })
    const ref = refOfDrawing(id)
    if (label) board.addDrawing({ ...label, madeBy: 'Claude' })
    said(`Claude drew ${what}`)
    return ref
  }
  /**
   * A diagram as cards, from the Claude whiteboard's element format: a container becomes a section, a shape a shape
   * card, a text a shape of words only, an arrow one of the board's arrows (by element id; an end at a bare point is
   * left out). Coordinates are the elements' own, moved as one to open ground in the space shown (or to the right of
   * the card named in at). One Undo. Then the view goes to it, and it says what overlaps, what's cut off and what an
   * arrow runs through, for the agent to fix.
   */
  const diagram = (input: unknown, at?: unknown, replaces?: unknown, space?: string): DiagramResult => {
    type El = Record<string, unknown> & { id: string }
    // (as the whiteboard's own call takes them: { title?, elements: [ … ] }, the title words above it)
    const wrapped = input && typeof input === 'object' && !Array.isArray(input) && Array.isArray((input as { elements?: unknown }).elements)
      ? input as { title?: unknown; elements: unknown[] } : null
    if (wrapped) {
      const els = wrapped.elements
      const title = words(wrapped.title)
      const placed = els.filter(e => e && typeof e === 'object' && Number.isFinite(Number((e as { y?: unknown }).y))) as { x?: unknown; y?: unknown }[]
      const top = placed.length ? Math.min(...placed.map(e => Number(e.y))) : 0
      const left = placed.length ? Math.min(...placed.map(e => Number(e.x) || 0)) : 0
      input = title ? [{ type: 'text', id: 'title', text: title, size: 'title', x: left, y: top - 90 }, ...els] : els
    }
    const list: El[] = (Array.isArray(input) ? input : Object.entries(input as Record<string, unknown>).map(([id, e]) => ({ id, ...(e as object) })))
      .map((e, i) => {
        const raw = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>
        // (as read from a whiteboard's store: { id, data: { … } })
        const body = raw.data && typeof raw.data === 'object' && !raw.type ? { ...(raw.data as object), id: raw.id } : raw
        return { ...(body as Record<string, unknown>), id: String((body as Record<string, unknown>).id ?? `e${i + 1}`) } as El
      })
    const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
    const PX: Record<string, number> = { small: 14, body: 16, large: 28, title: 48, huge: 96 }
    const SIZE_OF: Record<string, TextSize> = { small: 'small', body: 'body', large: 'large', title: 'title', huge: 'huge' }
    const FILL: Record<string, ShapeColor> = { white: 'white', grey: 'white', gray: 'white', yellow: 'yellow', peach: 'peach', orange: 'peach', pink: 'pink', red: 'pink', green: 'green', blue: 'blue', purple: 'purple' }
    const INK: Record<string, InkColor> = { ink: 'ink', black: 'ink', terracotta: 'orange', orange: 'orange', blue: 'blue', green: 'green', purple: 'purple', red: 'red' }
    const KINDS = new Set<string>(SHAPE_KINDS)
    const skipped: string[] = []
    // each element's box in its own coordinates (a text has none: judged from its words, as the whiteboard says)
    const boxes = new Map<string, { x: number; y: number; w: number; h: number }>()
    for (const e of list) {
      const t = words(e.type)
      if (t === 'shape' || t === 'container') boxes.set(e.id, { x: num(e.x), y: num(e.y), w: Math.max(24, num(e.w, 240)), h: Math.max(20, num(e.h, 120)) })
      else if (t === 'text') {
        const px = PX[words(e.size)] ?? 16
        const lines = String(e.text ?? '').split('\n')
        const wrap = num(e.wrap, 0)
        const longest = Math.max(1, ...lines.map(l => l.length))
        const w = wrap || Math.ceil(longest * px * 0.55) + 8
        const rows = lines.reduce((n, l) => n + (wrap ? Math.max(1, Math.ceil((l.length * px * 0.55) / wrap)) : 1), 0)
        boxes.set(e.id, { x: num(e.x), y: num(e.y), w, h: Math.ceil(rows * px * 1.4) + 4 })
      } else if (t !== 'arrow') skipped.push(`${e.id} (${t || 'no type'}: only shape, container, text and arrow are drawn)`)
    }
    if (!boxes.size) throw new Error('Nothing to draw: give shape, container or text elements (arrows join them by id).')
    const all = [...boxes.values()]
    const x0 = Math.min(...all.map(b => b.x))
    const y0 = Math.min(...all.map(b => b.y))
    const W = Math.max(...all.map(b => b.x + b.w)) - x0
    const H = Math.max(...all.map(b => b.y + b.h)) - y0
    // a diagram of Claude's own drawn again (replaces names one of its cards, or true for the last): the old one's
    // cards, and only those, come off in the same go, no Allow (they're Claude's), and the new one goes where it was
    const old = replaces === undefined || replaces === null || replaces === false || replaces === '' ? null : oldDiagram(replaces)
    if (old) board.removeCards(old.ids)
    // where it goes: beside a card named in at, else the middle of the view; then the nearest open ground. On another
    // board (a chat's own, while the user reads this one): its open ground, round where it was last looked at
    const to = space ? spaceId(space) : board.space
    const away = to !== board.space
    const nodes = (rf.getNodes() as CardNode[]).filter(n => (away ? spaceOf(n) === to && !n.data.inside && !n.data.tucked : !n.hidden) && !old?.ids.includes(n.id))
    let want: { x: number; y: number }
    const near = words(at) && visible.find(c => c.title.toLowerCase() === words(at).toLowerCase() || c.id === words(at))
    const nearNode = near && rf.getNode(near.id) && spaceOf(rf.getNode(near.id) as CardNode) === to ? rf.getNode(near.id) : undefined
    if (old) want = { x: old.box.x, y: old.box.y }
    else if (nearNode) {
      const b = boxOf(nearNode as CardNode)
      want = { x: b.x + b.w + 144, y: b.y }
    } else if (lastDiagram.current && Date.now() - lastDiagram.current.at < 5 * 60_000 && ((!away && Date.now() - lastDiagram.current.at < 10_000) || nodes.some(n => n.id === lastDiagram.current?.card))) {
      const l = lastDiagram.current
      want = { x: l.x, y: l.y + l.h + 120 }
    } else if (away) {
      const vp = board.spaces.find(x => x.id === to)?.viewport ?? { x: innerWidth / 2, y: innerHeight / 2, zoom: 1 }
      want = { x: (innerWidth / 2 - vp.x) / vp.zoom - W / 2, y: (innerHeight / 2 - vp.y) / vp.zoom - H / 2 }
    } else {
      const c = rf.screenToFlowPosition({ x: innerWidth / 2, y: innerHeight / 2 })
      want = { x: c.x - W / 2, y: c.y - H / 2 }
    }
    // (sections' titles stand 34 above them: room kept for those too)
    const spot = freeSpot({ x: want.x, y: want.y - 40 }, { w: W, h: H + 40 }, nodes)
    const dx = Math.round(spot.x - x0)
    const dy = Math.round(spot.y + 40 - y0)
    const stamp = Date.now().toString(36)
    const ids = new Map<string, string>()
    const cards: BoardCard[] = []
    // sections first, so they lie under what they hold
    for (const e of [...list].sort((a, b) => Number(words(b.type) === 'container') - Number(words(a.type) === 'container'))) {
      const t = words(e.type)
      const b = boxes.get(e.id)
      if (!b) continue
      const id = `${t === 'container' ? 'section' : 'shape'}-${stamp}-${cards.length}`
      ids.set(e.id, id)
      const at = { x: b.x + dx, y: b.y + dy, w: Math.round(b.w), h: Math.round(b.h) }
      if (t === 'container') {
        // (a section's title is plain: marks would show as typed)
        const title = String(e.text ?? '').split('\n')[0].replace(/\*\*|__|[*`]/g, '').trim().slice(0, 120)
        cards.push({ id, type: 'section', ref: id, ...at, ...(title ? { title } : {}), madeBy: 'Claude', agents: 'shared', diagram: `diagram-${stamp}` } as BoardCard)
        continue
      }
      const kind = (t === 'text' ? 'text' : KINDS.has(words(e.kind)) ? words(e.kind) : 'rounded') as ShapeKind
      const fill = FILL[words(e.color).toLowerCase()]
      const ink = INK[words(t === 'text' ? e.color : e.stroke).toLowerCase()]
      const align = ['left', 'center', 'right'].includes(words(e.textAlign)) ? (words(e.textAlign) as 'left' | 'center' | 'right') : undefined
      const shape: ShapeData = {
        kind,
        text: String(e.text ?? '').slice(0, 4000),
        ...(kind !== 'text' ? { color: fill ?? (words(e.color) ? 'white' : 'green') } : {}),
        ...(e.hollow === true ? { hollow: true } : {}),
        ...(kind !== 'text' && ink ? { outline: ink } : {}),
        ...(kind === 'text' && ink && ink !== 'ink' ? { ink } : {}),
        ...(align ? { align } : {}),
        ...(SIZE_OF[words(e.size)] && words(e.size) !== 'body' ? { size: SIZE_OF[words(e.size)] } : {}),
      }
      cards.push({ id, type: 'shape', ref: id, ...at, sized: true, shape, madeBy: 'Claude', agents: 'shared', diagram: `diagram-${stamp}` } as BoardCard)
    }
    if (cards.length) lastDiagram.current = { x: spot.x, y: spot.y + 40, w: W, h: H, card: cards[cards.length - 1].id, at: Date.now() }
    const SIDE = new Set(['top', 'right', 'bottom', 'left'])
    const links: BoardLink[] = []
    for (const e of list) {
      if (words(e.type) !== 'arrow') continue
      const from = ids.get(words(e.from))
      const to = ids.get(words(e.to))
      if (!from || !to || from === to) {
        skipped.push(`${e.id} (an arrow joins two elements of this diagram by id; an end at a point isn't drawn)`)
        continue
      }
      const head = words(e.head)
      const heads = Array.isArray(e.heads) ? (e.heads.every(h => words(h) === 'none') ? 'none' : e.heads.every(h => words(h) !== 'none') ? 'both' : undefined) : head === 'both' ? 'both' : head === 'none' ? 'none' : undefined
      const color = INK[words(e.color).toLowerCase()]
      links.push({
        id: `a${stamp}${links.length}`,
        from,
        to,
        ...(SIDE.has(words(e.fromSide)) ? { fromSide: words(e.fromSide) as LinkSide } : {}),
        ...(SIDE.has(words(e.toSide)) ? { toSide: words(e.toSide) as LinkSide } : {}),
        ...(words(e.label) ? { label: words(e.label).slice(0, 200) } : {}),
        ...(e.dash === true ? { dash: true } : {}),
        ...(heads ? { heads } : {}),
        ...(color && color !== 'ink' ? { color } : {}),
      })
    }
    board.addDiagram(cards, links, away ? to : undefined)
    said(`Claude drew a diagram: ${cards.length} pieces, ${links.length} arrows`)
    // once it's drawn: into view, then measured
    // once it's drawn, into view (the agent library doesn't wait for a promise: what it says comes back now)
    const made = cards.map(c => c.id)
    const fit = () => void rf.fitView({ nodes: made.map(id => ({ id })), duration: 380, padding: 0.12, maxZoom: 1 })
    // (not on another board: the user stays where they are)
    if (!away) setTimeout(fit, 250)
    // (again once every card has its size: a fit before that misses some)
    if (!away) setTimeout(fit, 900)
    // what it touched, for the frames and the orb's Show me
    for (const id of made) touchCard(id, 'made')
    const name = (id: string) => {
      const c = cards.find(x => x.id === id)
      const first = c?.shape?.text.split('\n').map(l => l.replace(/[*`]/g, '').replace(/^\s*[-•]\s+/, '').trim()).find(Boolean)
      return c?.type === 'section' ? `section "${c.title ?? ''}"` : `"${first ?? c?.shape?.kind ?? id}"`
    }
    // words that won't fit, judged as the card draws them (13 px, about 6.8 px a letter, 17.5 a line, 12 x 14 padding)
    const cutOff = cards.filter(c => c.type === 'shape' && c.shape && c.shape.kind !== 'text' && wordsOverflow(c.shape.text, c.w, c.h, c.shape.kind)).map(c => c.id)
    const solid = cards.filter(c => c.type === 'shape')
    const overlaps: string[] = []
    for (let i = 0; i < solid.length; i++)
      for (let j = i + 1; j < solid.length; j++) {
        const a = solid[i]
        const b = solid[j]
        if (a.x < b.x + b.w - 2 && b.x < a.x + a.w - 2 && a.y < b.y + b.h - 2 && b.y < a.y + a.h - 2) overlaps.push(`${name(a.id)} and ${name(b.id)}`)
      }
    // an arrow's straight line from middle to middle, through a shape it doesn't join
    const crosses: string[] = []
    const centre = (c: BoardCard) => ({ x: c.x + c.w / 2, y: c.y + c.h / 2 })
    const hits = (p: { x: number; y: number }, q: { x: number; y: number }, r: BoardCard) => {
      const pad = 4
      for (let k = 1; k < 40; k++) {
        const x = p.x + ((q.x - p.x) * k) / 40
        const y = p.y + ((q.y - p.y) * k) / 40
        if (x > r.x + pad && x < r.x + r.w - pad && y > r.y + pad && y < r.y + r.h - pad) return true
      }
      return false
    }
    for (const l of links) {
      const a = cards.find(c => c.id === l.from)
      const b = cards.find(c => c.id === l.to)
      if (!a || !b || a.type === 'section' || b.type === 'section') continue
      const through = solid.filter(r => r.id !== a.id && r.id !== b.id && hits(centre(a), centre(b), r))
      if (through.length) crosses.push(`the arrow ${name(a.id)} to ${name(b.id)} runs through ${through.map(r => name(r.id)).join(', ')}`)
    }
    return {
      drawn: { sections: cards.filter(c => c.type === 'section').length, shapes: solid.length, arrows: links.length },
      ...(old ? { replaced: old.ids.length } : {}),
      at: { x: spot.x, y: spot.y + 40, w: Math.round(W), h: Math.round(H) },
      ...(cutOff.length ? { cutOff: cutOff.map(name), fixCutOff: 'Make those shapes bigger (or say less): their words run past the edge.' } : {}),
      ...(overlaps.length ? { overlaps } : {}),
      ...(crosses.length ? { crosses, fixCrosses: 'Move a shape out of the way, or join different sides (fromSide, toSide).' } : {}),
      ...(skipped.length ? { skipped } : {}),
      ...(cutOff.length || overlaps.length || crosses.length ? { easier: 'If it is a flow, a cycle, a tree, columns or lanes, remove its cards (in one board_act) and give drawLayout the structure instead: it sizes and places every block, nothing overlapping.' } : {}),
    }
  }
  /** The cards of a diagram Claude drew, named by one of its cards or sections (true: the last it drew), and where it lay. */
  const oldDiagram = (which: unknown) => {
    const all = rf.getNodes() as CardNode[]
    const tagOf = (n?: CardNode) => (n && n.data.madeBy === 'Claude' && typeof n.data.diagram === 'string' ? n.data.diagram : '')
    let tag = ''
    if (which === true || words(which).toLowerCase() === 'true') tag = tagOf(all.find(n => n.id === lastDiagram.current?.card))
    else {
      const named = [...visible.map(c => ({ id: c.id, title: c.title })), ...sectionListRef.current.map(x => ({ id: x.id, title: x.name }))].filter(c => tagOf(all.find(n => n.id === c.id)))
      if (!named.length) throw new Error('There is no diagram of yours here to replace: leave replaces out to draw a new one.')
      tag = tagOf(all.find(n => n.id === pick(named, which, c => c.id, c => c.title, 'card of a diagram you drew').id))
    }
    if (!tag) throw new Error('No diagram of yours to replace: name one of its cards in replaces (its title, or a section of it).')
    const mine = all.filter(n => tagOf(n) === tag)
    const box = unionOf(mine.map(n => boxOf(n)))
    return { ids: mine.map(n => n.id), box }
  }
  const drawingId = (ref: string) => {
    const id = [...drawingRefs.current].find(([, r]) => r === ref)?.[0]
    if (!id || !board.drawings.some(d => d.id === id)) throw new Error(`No drawing "${ref}".`)
    return id
  }

  /**
   * Claude's marks on a picture, drawn as the user's "Draw on it" draws them, then saved the same way (the original
   * kept). Places are fractions of the picture's width and height (0 to 1), so Claude needn't know its size:
   * { shape: 'arrow', from: [x, y], to: [x, y] }, { shape: 'box' | 'circle' | 'blur', x, y, w, h },
   * { shape: 'text', x, y, text }; each may give color (red, yellow, green, blue, white, black; red if not).
   */
  // a working page's boxes filled in where they are: kept with the card (as if typed), and put in the page when it's open
  const fillPage = async (c: Built, raw: unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.keys(raw).length)
      throw new Error('Give the boxes to fill as { "#id": "text" } (for a tick box, true or false): the keys read() shows under typed.fields.')
    const fields = Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).map(([k, v]) => [/^(#|n:)|:\d+$/.test(k) ? k : `#${k}`, typeof v === 'boolean' ? v : String(v ?? '')]),
    )
    // (merged by the server into what it keeps now: the board's copy of it can be a beat behind what was typed)
    await post(`/api/shown/${encodeURIComponent(c.ref)}`, { pageFields: fields })
    dispatchEvent(new CustomEvent('cockpit:page-fill', { detail: { id: c.ref, fields } }))
    said(`Claude filled in ${c.title}`)
  }
  /** A card whose words can be marked: a Word file, a PDF, a saved article, markdown, code or text, a diff; a note (sticky or not). */
  // ---- a tour: the user taken through the board card by card (the view moving to each stop, its words said) ----
  /** Where a stop points inside its card, checked against what the card holds; what to fix, said by the stop. */
  const tourPoint = (given: unknown, c: Built | null, n: number): TourPoint | undefined => {
    if (given === undefined) return undefined
    const at = `Stop ${n}`
    if (!c) throw new Error(`${at}: a section is shown whole, so it takes no point (point at something in one of its cards with a stop on that card).`)
    const item = c.type === 'item' ? board.items.find(x => x.id === c.ref) : undefined
    const picture = item?.format === 'image'
    // a string is read as the card's kind wants: cells of a table, a label of a chart, words anywhere else
    let p: Record<string, unknown> =
      typeof given === 'string'
        ? c.type === 'table' && parseRange(given) ? { cells: given } : c.type === 'chart' ? { at: given } : { text: given }
        : Array.isArray(given) && given.length === 4 ? { area: given } : given && typeof given === 'object' ? (given as Record<string, unknown>) : {}
    if (p.words !== undefined || p.passage !== undefined) p = { text: p.words ?? p.passage }
    if (p.area !== undefined) {
      const a = Array.isArray(p.area) ? p.area.map(Number) : []
      if (!picture) throw new Error(`${at}: area points at part of a picture, and "${c.title}" isn't one.`)
      if (a.length !== 4 || !a.every(x => Number.isFinite(x) && x >= 0 && x <= 1) || a[2] <= 0 || a[3] <= 0)
        throw new Error(`${at}: give area as [x, y, w, h], fractions from 0 to 1 of the picture's width and height (0, 0 its top-left), as markUp takes.`)
      return { area: a as [number, number, number, number] }
    }
    if (p.cells !== undefined) {
      if (c.type !== 'table') throw new Error(`${at}: cells point into a table, and "${c.title}" is a ${c.value.kind}.`)
      const g = parseRange(words(p.cells))
      if (!g) throw new Error(`${at}: name the cells as "B2" or "B2:D7" (row 1 is the header).`)
      const rows = tables.data?.find(t => t?.path === c.ref)?.rows
      const cols = rows ? Math.max(0, ...rows.map(r => r.length)) : 0
      if (rows && (g.r1 >= rows.length || g.c1 >= cols)) throw new Error(`${at}: "${c.title}" has cells A1 to ${colLetters(Math.max(0, cols - 1))}${rows.length}, so ${words(p.cells)} isn't in it.`)
      return { cells: words(p.cells).toUpperCase().replace(/\s+/g, '') }
    }
    if (p.at !== undefined) {
      if (c.type !== 'chart') throw new Error(`${at}: at names a bar, point or slice of a chart, and "${c.title}" is a ${c.value.kind}.`)
      // (the chart as drawn says what its labels are: a wrong one comes back with them)
      findSpots(c.id, { at: words(p.at), series: words(p.series) || undefined })
      return { at: words(p.at), ...(words(p.series) ? { series: words(p.series) } : {}) }
    }
    const text = words(p.text).replace(/\s+/g, ' ').slice(0, 1500)
    if (!text) throw new Error(`${at}: give the point as words copied from the card ({ text }), cells of a table ({ cells: "B2:C4" }), a label of a chart ({ at: "Aug" }) or part of a picture ({ area: [x, y, w, h] }).`)
    if (picture) throw new Error(`${at}: a picture has no words to point at: give { area: [x, y, w, h] } instead.`)
    // the words must be in the card: what read() gives (a document not read yet can't be checked: it's looked for as it plays)
    const flat = (t: string) => t.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[*`_#>|]/g, '').replace(/\s+/g, ' ').trim()
    const held =
      c.type === 'note' ? textOf(c.ref)
      : c.type === 'item' ? itemTextOf(c.ref)
      : c.type === 'shape' ? c.content.peek
      : c.type === 'table' ? tables.data?.find(t => t?.path === c.ref)?.rows.map(r => r.join(' ')).join('\n')
      : undefined
    if (held) {
      const want = flat(text)
      const has = flat(held)
      if (!has.includes(want) && !has.replace(/ /g, '').includes(want.replace(/ /g, '')))
        throw new Error(`${at}: the words "${text.length > 70 ? `${text.slice(0, 70)}…` : text}" aren't in "${c.title}". Copy a sentence or a few words exactly as read() gives them.`)
    }
    return { text }
  }

  /** Makes the tour card (or, with the same title in that space, gives it the new stops) and plays it. */
  const makeTour = async (title: string, given: StopGiven[], space?: string) => {
    const to = space ? spaceId(space) : board.space
    const pool = visible.filter(c => c.spaceId === to)
    // (the groups it may see, by the names it knows them by)
    const sections = sectionList.filter(s => s.spaceId === to && s.state !== 'tucked' && s.shelf < 0)
    const stops: TourStop[] = given.map((st, i) => {
      const ids: string[] = []
      const names: string[] = []
      let first: Built | null = null
      for (const t of st.cards) {
        const sec = sections.find(s => s.id === t || s.name.toLowerCase() === t.toLowerCase())
        if (sec) {
          ids.push(sec.id)
          names.push(sec.name)
          continue
        }
        let c: Built
        try {
          c = pick(pool, t, x => x.id, x => x.title, 'card')
        } catch (e) {
          throw new Error(`Stop ${i + 1}: ${(e as Error).message}${sections.length ? ` Its groups (sections): ${sections.map(s => `"${s.name}"`).join(', ')}.` : ''}`)
        }
        if (c.value.tucked || c.value.onShelf || c.value.inFoldedSection) throw new Error(`Stop ${i + 1}: "${c.title}" is put away (${c.value.onShelf ? 'on the shelf' : c.value.tucked ? 'tucked away' : 'in a folded group'}), so bring it back first (bringBack(), or the group's foldSection(name, false)).`)
        if (!ids.includes(c.id)) {
          ids.push(c.id)
          names.push(c.title)
          first ??= c
        }
      }
      // (a point is looked for in the stop's first card)
      const point = tourPoint(st.point, ids.length && first && ids[0] === first.id ? first : null, i + 1)
      // a stop that is a document's walk-through: the document, with what to read in it marked
      if (st.walk && !(first && ids.length === 1 && isDocument(first) && marksOf(first)))
        throw new Error(`Stop ${i + 1}: walk opens a document's walk-through, so the stop is one document with passages marked: its markText(passages) first.`)
      return { cards: ids, say: st.say, label: names.join(' and '), ...(point ? { point } : {}), ...(st.walk ? { walk: true } : {}) }
    })
    const data: TourData = { stops, by: 'Claude' }
    // (its own tour of that title takes the new stops; one the user made is theirs: a new card stands beside it)
    const same = rf.getNodes().find(n => n.type === 'tour' && spaceOf(n) === to && n.data.tour?.by === 'Claude' && visibleIds.has(n.id) && (n.data.title || '').toLowerCase() === title.toLowerCase())
    let id: string | undefined
    if (same) {
      board.remember()
      rf.setNodes(ns => ns.map(n => (n.id === same.id ? { ...n, data: { ...n.data, title, tour: data, pulse: Date.now() } } : n)))
      id = same.id
      board.persist()
    } else {
      id = board.addCard('tour', `tour:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, { quiet: true, byAgent: true })
      rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, data: { ...n.data, title, tour: data } } : n)))
      place(id, space)
      board.persist()
      await readyClear(id)
    }
    const minutes = Math.max(1, Math.round(stops.reduce((n, s) => n + stopSeconds(s.say), 0) / 60))
    const what = `the tour "${title}" (${stops.length} stop${stops.length === 1 ? '' : 's'}, about ${minutes} min)`
    if (to !== board.space) {
      said(`Claude made ${what} in ${spaceOfId(to)}`)
      return `Made ${what} in the space "${spaceOfId(to)}". It plays when the user presses Take the tour on its card there (or call the card's play() once they are in that space).`
    }
    await nodeSoon(id)
    offerTour(id!, 0)
    said(same ? `Claude updated ${what}` : `Claude made ${what}`)
    return `${same ? 'Updated' : 'Made'} ${what} and offered it: the user sees "Start the tour?" with Start and Not now, and nothing moves or is said until they press Start. Then the board moves to each stop and the words are shown, and spoken if their voice is on; they move on with Next or the arrow keys, and can ask about a stop with Ask Claude, which comments on that card. Tell them in a line that it is there.`
  }
  const spaceOfId = (id: string) => board.spaces.find(x => x.id === id)?.name ?? 'Main'

  /** A tour's Then play: another tour in its space that plays on from its end (none: it stops there). */
  const thenPlay = (c: Built, next: string) => {
    const node = rf.getNode(c.id)
    if (!node?.data.tour) throw new Error('That card is not a tour.')
    let to: string | undefined
    let name = ''
    if (next) {
      const tours = visible.filter(x => x.type === 'tour' && x.spaceId === c.spaceId && x.id !== c.id)
      if (!tours.length) throw new Error(`There is no other tour in the space "${c.value.space}" to carry on into: make it there with Board's tour() first.`)
      const t = pick(tours, next, x => x.id, x => x.title, 'tour')
      const ok = nextChoices(c.id, rf.getNodes().filter(n => n.type === 'tour').map(n => ({ id: n.id, next: n.data.tour?.next })))
      if (!ok.some(x => x.id === t.id)) throw new Error(`"${t.title}" already leads back round to "${c.title}": that would play in a loop.`)
      to = t.id
      name = t.title
    }
    touchCard(c.id, 'arranging')
    board.remember()
    rf.updateNodeData(c.id, { tour: { ...node.data.tour, next: to } })
    board.persist()
    said(to ? `Claude set "${c.title}" to carry on into "${name}"` : `"${c.title}" stops at its end`)
    return to
      ? `At the end of "${c.title}" the tour carries on into "${name}": played by itself, after a ${5}-second countdown the user can stop (Stay here); presented, with Play it or the → key. Its card says "then ${name}".`
      : `"${c.title}" stops at its end now.`
  }

  /** Makes the listen card (or, with the same title in that space, gives it the new parts) and has its audio made. */
  const makeExplain = async (title: string, parts: ListenPart[], space?: string) => {
    const to = space ? spaceId(space) : board.space
    const data: ListenData = { parts, by: 'Claude' }
    const same = rf.getNodes().find(n => n.type === 'listen' && spaceOf(n) === to && n.data.listen?.by === 'Claude' && visibleIds.has(n.id) && (n.data.title || '').toLowerCase() === title.toLowerCase())
    let id: string | undefined
    if (same) {
      board.remember()
      rf.setNodes(ns => ns.map(n => (n.id === same.id ? { ...n, data: { ...n.data, title, listen: data, pulse: Date.now() } } : n)))
      id = same.id
      board.persist()
    } else {
      id = board.addCard('listen', `listen:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, { quiet: true, byAgent: true })
      rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, data: { ...n.data, title, listen: data } } : n)))
      place(id, space)
      board.persist()
      await readyClear(id)
    }
    // made to be listened to: its audio is made now, in the voice the user hears tours in (when that's a natural voice)
    const voice = packVoiceOf(voicePrefs())
    const natural = !!voice && packReady()
    if (natural) void makeAhead(voice, parts.flatMap(p => sentencesOf(p.say).map(spoken)), true)
    const minutes = Math.max(1, Math.round(parts.reduce((n, p) => n + stopSeconds(p.say), 0) / 60))
    const what = `the explanation "${title}" (${parts.length} part${parts.length === 1 ? '' : 's'}, about ${minutes} min)`
    const where = to !== board.space ? ` in the space "${spaceOfId(to)}"` : ''
    said(`Claude ${same ? 'updated' : 'made'} ${what}${where}`)
    return `${same ? 'Updated' : 'Made'} ${what}${where}: a listen card. Nothing plays until the user presses Listen on it; ${natural ? "Cockpit is making its audio in the natural voice now (the card says how far), then it plays at once; " : ''}its words show on the card with the sentence being said lit, and Save as audio file in its menu gives one file to listen to away from the board. Tell them in a line that it is there.`
  }

  // (a note's marks live with the note: it is taken at its word, and walks nothing if it has none)
  const marksOf = (c: Built) => c.type === 'note' || !!board.items.find(x => x.id === c.ref)?.marks?.length
  const isDocument = (c: Built) => c.type === 'note' || (c.type === 'item' && ['docx', 'article', 'markdown', 'code', 'text', 'diff', 'pdf', 'csv'].includes(board.items.find(x => x.id === c.ref)?.format || ''))
  /** Where a card's marks are kept: a note's beside the notes, anything else's with what it shows. */
  const saveMarks = (c: Built, marks: unknown, add = false) =>
    c.type === 'note' ? post('/api/notes/marks', { path: c.ref, marks, add }) : post(`/api/shown/${encodeURIComponent(c.ref)}`, add ? { addMarks: marks } : { marks })
  // passages in a document lit up where they are, with notes; then, if asked, walked through one by one
  const markText = async (c: Built, raw: unknown, walk?: boolean, add?: boolean) => {
    const list = (Array.isArray(raw) ? raw : [raw])
      .map(m => (typeof m === 'string' ? { text: m } : m && typeof m === 'object' ? (m as { text?: unknown; note?: unknown; kind?: unknown; label?: unknown }) : null))
      .filter((m): m is { text?: unknown; note?: unknown; kind?: unknown; label?: unknown } => !!m && typeof m.text === 'string' && m.text.trim().length >= 3)
      // (cleaned as the server keeps them, so what the card reports finding matches what was asked for)
      .map(m => ({ text: String(m.text).replace(/\s+/g, ' ').trim().slice(0, 1500), ...(typeof m.note === 'string' && m.note.trim() ? { note: m.note.trim() } : {}), ...(m.kind === 'risk' ? { kind: 'risk' as const } : {}), ...(m.kind === 'risk' && typeof m.label === 'string' && m.label.trim() ? { label: m.label.trim().slice(0, 24) } : {}) }))
      .slice(0, 60)
    if (!list.length)
      throw new Error('Give the passages as [{ text: "words exactly as read() gives them", note: "why it matters", kind?: "risk", label?: "Caution" }, ...], in reading order: a sentence or a few each.')
    const since = Date.now()
    const saved = (await saveMarks(c, list, !!add)) as { marks?: unknown[]; entry?: { marks?: unknown[] } } | undefined
    const all = (add ? (saved?.marks ?? saved?.entry?.marks ?? []) : list) as { text?: string }[]
    const total = all.length
    // (what the open card reports finding is the whole list it has: the ones there before too, when adding)
    const texts = all.map(m => String(m.text ?? ''))
    // walked through: full screen, at the first passage
    if (walk) startWalk(board, { type: c.type === 'note' ? 'note' : 'item', ref: c.ref }, 0)
    said(`Claude marked ${list.length} passage${list.length === 1 ? '' : 's'} in ${c.title}`)
    // what the open card found (it says which passages aren't in its words, to be copied again from read())
    // (a PDF is opened and its words laid out first: longer)
    const pdf = c.type === 'item' && board.items.find(x => x.id === c.ref)?.format === 'pdf'
    for (let i = 0; i < (pdf ? 200 : 40); i++) {
      const f = foundIn(c.ref, since, texts)
      // (a passage not found is said as the step failing; the rest stay marked)
      // (a passage there more than once: the first place is lit, and Claude is told, to give more words if it meant another)
      const twice = f?.repeats.length ? ` Found more than once, the first lit: ${f.repeats.map(r => `${JSON.stringify(r.text.slice(0, 60))} (${r.times} times)`).join('; ')}. To light another, give more of its words.` : ''
      if (f?.missing.length)
        throw new Error(`Marked ${f.count} of ${list.length}. Not found in the document's words (copy them again exactly from read(), or shorter): ${f.missing.map(m => JSON.stringify(m.slice(0, 80))).join('; ')}.${twice}`)
      if (f) return `Marked all ${list.length}${add ? `, kept with the others: ${total} in all` : ''}.${twice}`
      await new Promise(r => setTimeout(r, 100))
    }
    return `Kept ${list.length} passages with the card${add ? `, with the others: ${total} in all` : ''}; they light up when it is open (it is folded or out of sight now).`
  }
  const markUp = async (ref: string, title: string, raw: unknown) => {
    const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : []
    if (!list.length) throw new Error('Give the marks: an array like [{ shape: "arrow", from: [0.2, 0.3], to: [0.5, 0.5] }, { shape: "box", x: 0.1, y: 0.1, w: 0.3, h: 0.2 }].')
    const r = await get<ShownRead>(`/api/shown/${ref}`)
    if (r.entry.format !== 'image') throw new Error('Only a picture can be drawn on.')
    const img = await loadImage(imageUrl(r.entry.id, r.entry.path, r.mtime))
    const W = img.naturalWidth
    const H = img.naturalHeight
    const size = baseSize(W, H)
    const frac = (v: unknown, what: string) => {
      const n = Number(v)
      if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error(`${what} must be a fraction from 0 to 1 of the picture's size.`)
      return n
    }
    const pt = (p: unknown, what: string): Pt => {
      if (!Array.isArray(p) || p.length < 2) throw new Error(`${what} is [x, y], each from 0 to 1.`)
      return [frac(p[0], what) * W, frac(p[1], what) * H]
    }
    const marks: Mark[] = list.map((m: any, i) => {
      const color = INK[String(m?.color || 'red').toLowerCase() as ColorName] ?? INK.red
      const shape = String(m?.shape || '').toLowerCase()
      const at = `Mark ${i + 1}`
      if (shape === 'arrow') return { tool: 'arrow', color, size, from: pt(m.from, `${at}'s from`), to: pt(m.to, `${at}'s to`) }
      if (shape === 'box' || shape === 'circle' || shape === 'blur')
        return { tool: shape, color, size, x: frac(m.x, `${at}'s x`) * W, y: frac(m.y, `${at}'s y`) * H, w: frac(m.w, `${at}'s w`) * W, h: frac(m.h, `${at}'s h`) * H }
      if (shape === 'text') {
        const text = words(m.text)
        if (!text) throw new Error(`${at} needs its text.`)
        return { tool: 'text', color, size, x: frac(m.x, `${at}'s x`) * W, y: frac(m.y, `${at}'s y`) * H, text: text.slice(0, 200) }
      }
      throw new Error(`${at}: a shape is arrow, box, circle, text or blur.`)
    })
    await post(`/api/shown/${ref}/edit`, { data: exportPng(img, marks, null) })
    emit('image-edited', { id: ref })
    said(`Claude drew on ${title}`)
  }

  /**
   * Something that needs the whole board, with Focus on: the person's own Focus is theirs, and it's refused; one the
   * agent turned on itself (focusOn) ends first, by itself (tidy was refused in it twice over, 31 Dec 2026).
   */
  const offFocus = <T,>(run: (b: typeof board) => T | Promise<T>): T | Promise<T> => {
    if (!board.focusing) return run(board)
    if (!focusByAgent.current) throw new Error('Cockpit is in Focus, which the user turned on (the other cards put aside): bringBack() first, then try again.')
    board.exitFocus()
    return (async () => {
      for (let f = 0; f < 3; f++) await frame()
      await new Promise(r => setTimeout(r, 400))
      return run(boardNow.current)
    })()
  }

  // into view: tucked away, on the shelf or in a folded or tucked section, it comes back first (with its section)
  const focus = (id: string) => {
    const n = rf.getNode(id)
    if (!n) return
    if (spaceOf(n) !== board.space && (board.focusing || !board.switchSpace(spaceOf(n)))) throw new Error(`"${String(n.data.title || 'That card')}" is in another space, and Cockpit is in Focus (the other cards put aside): bringBack() first, then try again.`)
    const away = n.data.tucked || n.data.inside
    if (away) board.untuck(id)
    setTimeout(() => rf.fitView({ nodes: [{ id }], duration: 320, padding: 0.25, maxZoom: 1 }), away ? 240 : 80)
  }
  /**
   * A card the user must see now (the Questions card, when Claude asks): out of wherever it was put away (tucked, on the
   * shelf, in a folded or tucked section, another space), on its own, where the user is looking. Its section stays put.
   */
  const bringOut = (id: string) => {
    const n = rf.getNode(id)
    if (!n) return false
    // on the board but folded: opened, so what's new in it shows
    if (!n.hidden && !n.data.tucked && !n.data.inside && spaceOf(n) === board.space) {
      if (n.data.folded) fold(id, false)
      return !!n.data.folded
    }
    const size = { w: n.measured?.width ?? n.width ?? 360, h: n.measured?.height ?? n.height ?? 300 }
    const want = rf.screenToFlowPosition({ x: innerWidth / 2 - 180, y: innerHeight / 4 })
    const pos = freeSpot(want, size, rf.getNodes().filter(x => x.id !== id && !x.hidden && inTheWay(x)))
    board.remember()
    rf.setNodes(ns =>
      ns.map(x => {
        if (x.id !== id) return x
        const open = foldNode(x, false)
        const { tucked: _t, inside: _i, shelf: _s, space: _sp, ...data } = open.data
        return { ...open, position: pos, hidden: false, data: board.space === 'main' ? data : { ...data, space: board.space } }
      }),
    )
    board.persist()
    return true
  }

  return (
    <>
      <BoardRoot
        aria-label="Board"
        className="sr-only"
        value={boardValue}
        onSwitchSpace={(s, listed) => {
          const to = listed ? board.spaces.find(x => x.name === s) : board.spaces.find(x => x.agents !== 'private' && x.name.trim().toLowerCase() === s.trim().toLowerCase())
          if (!to) throw new Error(`No space "${s}" you can open. The spaces: ${openSpaces.map(x => `"${x.name}"`).join(', ') || 'none shared yet'}.`)
          return offFocus(board => {
            if (!board.switchSpace(to.id)) throw new Error(`No space "${s}".`)
            if (!listed) return `Showing "${to.name}". Nothing in it is shared with you yet: if the user wants you to work on it, askToShare(why).`
          })
        }}
        onNewSpace={name =>
          offFocus(board => {
            // "use the Work space" made a second space "Work space": a name like one already there means that space
            const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '').replace(/(work)?space$/, m => (m === 'workspace' ? 'work' : '')) || s
            const same = board.spaces.find(x => key(x.name) === key(name))
            if (same)
              throw new Error(
                same.agents === 'private'
                  ? `A space by that name is already there (not shared with you): put it in the space shown, or askToShare.`
                  : `The space "${same.name}" is already there: switchSpace("${same.name}") (or give it as space), no new one.`,
              )
            // (at the most there can be, none is made and the space shown stays: said, and nothing shared by mistake)
            if (board.spaces.length >= 20) throw new Error(`There are 20 boards, the most there can be: put it in the space shown, or ask the user which board to remove or use.`)
            const id = board.newSpace(name)
            if (id === board.space || !id) throw new Error('No new space was made: put it in the space shown, or ask the user.')
            // a space an agent makes is one it can see (a new space is private to agents otherwise)
            board.setSpaceAgents(id, 'shared')
            said(`Claude made the board "${name}"`)
          })
        }
        onRenameSpace={(s, name) => board.renameSpace(spaceId(s), name)}
        onRemoveSpace={s =>
          offFocus(board => {
            const id = board.spaces.find(x => x.name === s)?.id
            if (!id || id === 'main') throw new Error(`"${s}" can't be removed: Main always stays.`)
            // only an empty space: its cards would otherwise land in Main, some of them perhaps ones Claude can't see
            const left = rf.getNodes().filter(n => spaceOf(n) === id).length
            if (left) throw new Error(`"${s}" still holds ${left} card${left > 1 ? 's or sections' : ' or section'} (some may not be shared with you): remove them, or move them with moveToSpace, then remove the space.`)
            const drawn = board.drawings.filter(d => d.space === id && d.madeBy !== 'Claude').length
            if (drawn) throw new Error(`"${s}" still holds ${drawn === 1 ? 'a drawing' : `${drawn} drawings`} the user made, which would go with it: ask them to remove the space, or to clear the drawings first.`)
            board.deleteSpace(id)
          })
        }
        // what Claude makes doesn't take the person's view to it (agent/presence.tsx glides there if it's out of sight)
        onAddSticky={(t, s) =>
          board.newSticky(t, { quiet: true, byAgent: true }).then(async id => {
            const path = (await nodeSoon(id))?.data.ref
            const first = t.split('\n').map(l => l.replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim()).find(Boolean)
            if (path && first) {
              madeTitles.current.set(path, first)
              setMadeTick(x => x + 1)
            }
            place(id, s)
            await noteListed(id)
            return readyClear(id)
          })
        }
        onJot={async t => {
          await turnOn('journal')
          const { path } = await post<{ path: string }>('/api/notes/thought', { text: t })
          said("Claude added to today's journal")
          const card = (rf.getNodes() as CardNode[]).find(n => n.type === 'note' && n.data.ref === path)
          if (card) return `Added to today's journal (${path}): the card "Journal ${path.slice(8, 18)}" ${spaceOf(card) === board.space ? 'in the space shown' : `in the space "${spaceName(spaceOf(card))}"`}.`
          return `Added to today's journal (${path}), a page of the journal and not a card: nothing new is on the board. For a note the user sees on the board, use addSticky.`
        }}
        // (a beat first: cards just shown by a switchSpace in the same call aren't measured yet, and packed at a guessed
        // size they overlapped once drawn: a table lay on a diagram)
        onBringTogether={() =>
          offFocus(async board => {
            for (let f = 0; f < 3; f++) await frame()
            await new Promise(r => setTimeout(r, 120))
            board.bringTogether()
          })
        }
        onTurnOn={turnOn}
        onAskToShare={() => {
          const id = board.space
          const name = spaceName(id)
          if (access === 'all' || markOf(id) === 'shared') return `"${name}" is shared with you already: look at the board again.`
          board.setSpaceAgents(id, 'shared')
          said(`"${name}" is shared with Claude (right-click the board's name to make it private again)`)
          return `The user pressed Share: you can see "${name}" now. Look at the board again, then carry on.`
        }}
        onCheckUp={checkUp}
        onLook={look}
        onTidy={name =>
          offFocus(board => {
            // (the person's Focus is theirs: tidy, line up and move would end it)
            if (!name) return board.tidy({ only: new Set(visible.map(c => c.id)) })
            const s = sectionList.find(x => x.name === name)
            if (s) shownOr(s.spaceId, `The group "${name}"`)
            if (!s || s.state) throw new Error(s ? `The section "${name}" is ${s.state === 'folded' ? 'folded' : 'tucked away'}: bring it back first.` : `No section "${name}".`)
            if (!board.tidySection(s.id)) throw new Error(`The section "${name}" has nothing in it to tidy.`)
            touchCard(s.id, 'arranging')
            said(`Claude tidied the group "${name}"`)
          })
        }
        onShelveSection={(name, days) => {
          const s = sectionList.find(x => x.name === name)
          if (!s || !rf.getNode(s.id)) throw new Error(`No section "${name}".`)
          if (s.shelf >= 0) return
          if (s.state !== 'tucked') shownOr(s.spaceId, `The group "${name}"`)
          // a tucked one goes from the tray to the shelf; one on the board goes there with what's in it
          const back = new Date()
          back.setHours(8, 0, 0, 0)
          const until = days ? back.getTime() + days * 86_400_000 : undefined
          if (s.state === 'tucked') {
            board.remember()
            rf.setNodes(ns => ns.map(n => (n.id === s.id ? { ...n, data: { ...n.data, shelf: { at: Date.now(), ...(until ? { until } : {}) } } } : n)))
            board.persist()
          } else board.tuck([s.id], { until })
          said(`Claude put the group "${name}" on the shelf${days ? ` for ${days} day${days === 1 ? '' : 's'}` : ''}`)
        }}
        onLineUp={titles =>
          offFocus(board => {
            const cs = titles.map(t => pick(visible, t, c => c.id, c => c.title, 'card'))
            for (const c of cs) shownOr(c.spaceId, `"${c.title}"`)
            board.lineUp(cs.map(c => c.id))
          })
        }
        onFocusOn={titles => {
          // in the order named, side by side; a focus already on is put back first
          // a group named puts its cards in focus (18 Dec: Claude named a group twice and got "No card")
          const ids = titles.flatMap(t => {
            const sec = sectionList.find(x => x.spaceId === board.space && x.name.toLowerCase() === t.toLowerCase())
            const node = sec && rf.getNode(sec.id)
            if (!node) {
              const c = pick(visible, t, c => c.id, c => c.title, 'card')
              shownOr(c.spaceId, `"${c.title}"`)
              return [c.id]
            }
            const inside = contentsOf(node, rf.getNodes()).filter(n => !isSection(n) && !n.hidden && visibleIds.has(n.id))
            if (!inside.length) throw new Error(`The group "${sec.name}" has no card you can see in it to focus on.`)
            return inside.sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x).map(n => n.id)
          })
          // (put back first and after, never a toggle: whatever happened meanwhile, it ends in focus on these)
          if (board.focusing) {
            board.exitFocus()
            setTimeout(() => {
              agentFocusAt.current = Date.now()
              boardNow.current.enterFocus(ids)
            }, 400)
          } else {
            agentFocusAt.current = Date.now()
            board.enterFocus(ids)
          }
          said(ids.length > 1 ? `Claude put ${ids.length} cards in focus` : 'Claude put a card in focus')
        }}
        // (with Focus off nothing comes back, and it says so: 5 Dec 2026, bringBack after a removal said done)
        onBringBack={name => (name ? bringBackRemoved(name) : board.focusing ? board.exitFocus() : "Nothing to bring back: Focus isn't on. A card put away comes back with that card's bringBack(); a removed one with bringBack(\"<what it was called>\") (Recently removed, 30 days).")}
        onCompare={titles => {
          // full screen, side by side, in the order named (the first on the left)
          const cs = titles.map(t => pick(visible, t, c => c.id, c => c.title, 'card'))
          for (const c of cs) shownOr(c.spaceId, `"${c.title}"`)
          const [a, b] = cs.map(c => c.id)
          board.compareCards([a, b], true)
          said('Claude put two cards side by side')
        }}
        onAddSection={(title, titles) => {
          const named = titles.map(t => pick(visible, t, c => c.id, c => c.title, 'card'))
          const away = named.filter(c => c.spaceId !== board.space)
          // all on one other board (a chat's own, while the user reads this one): the group is made there, out of sight
          const elsewhere = new Set(named.map(c => c.spaceId))
          if (away.length === named.length && elsewhere.size === 1) {
            const hid = named.filter(c => putAway(c.id))
            if (hid.length) throw new Error(`${hid.map(c => `"${c.title}"`).join(', ')} ${hid.length === 1 ? 'is' : 'are'} put away on the board "${spaceName(away[0].spaceId)}", so the group would miss ${hid.length === 1 ? 'it' : 'them'}: switchSpace there first, then try again.`)
            const id = board.addSectionAway(away[0].spaceId, named.map(c => c.id), title)
            if (!id) throw new Error(`Could not make the group "${title}" on the other board.`)
            touchCard(id, 'made')
            setTimeout(() => rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, data: { ...n.data, madeBy: 'Claude' } } : n))), 30)
            said(`Claude put ${named.length === 1 ? 'a card' : `${named.length} cards`} in the group "${title}" on another board`)
            return
          }
          if (away.length) throw new Error(`${away.map(c => `"${c.title}"`).join(', ')} ${away.length === 1 ? 'is' : 'are'} in another space. switchSpace there first, or moveToSpace them here.`)
          // a diagram goes in whole, however many of its blocks are named (its title alone puts all of it in)
          const ids = new Set(named.map(c => c.id))
          const drawnIn = new Set(named.map(c => rf.getNode(c.id)?.data.diagram).filter(Boolean))
          if (drawnIn.size) for (const n of rf.getNodes() as CardNode[]) if (!n.hidden && n.data.diagram && drawnIn.has(n.data.diagram) && spaceOf(n) === board.space) ids.add(n.id)
          const make = async () => {
            const id = board.addSection({ around: [...ids], title, byAgent: true })
            touchCard(id, 'made')
            if (id) setTimeout(() => rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, data: { ...n.data, madeBy: 'Claude' } } : n))), 30)
            said(`Claude put ${ids.size === 1 ? 'a card' : `${ids.size} cards`} in the group "${title}"`)
            if (!id) return
            // the cards it was put round may lie anywhere, on top of each other too: laid out in rows inside it (once
            // React Flow has it, a moment later), then the section moved clear of other cards. The step ends when that
            // is done, so what comes next in the same act goes round where it ended up (13 Dec: two sections made in
            // one act landed on each other)
            await new Promise(r => setTimeout(r, 60))
            await new Promise<boolean>(r => {
              if (!board.tidySection(id, r)) r(false)
            })
            await clearSection(id, ids)
          }
          // tucked away, on the shelf or in a folded group: brought back first, as moveToSection does (1 Jan 2027: the group
          // was made round none of them, empty, and the answer said done)
          const back = named.filter(c => putAway(c.id))
          if (back.length)
            return (async () => {
              for (const c of back) {
                if (putAway(c.id)) board.untuck(c.id)
                await new Promise(r => setTimeout(r, 250))
              }
              const still = back.filter(c => putAway(c.id))
              if (still.length) throw new Error(`${still.map(c => `"${c.title}"`).join(', ')} didn't come back: bringBack() on ${still.length === 1 ? 'it' : 'them'}, then try again.`)
              gatherClear([...ids])
              for (let f = 0; f < 3; f++) await frame()
              await make()
            })()
          if (!gatherClear([...ids])) return make()
          return (async () => {
            for (let f = 0; f < 3; f++) await frame()
            await make()
          })()
        }}
        sectionNames={sectionNames}
        onDraw={draw}
        onDiagram={diagram}
        onEraseDrawing={ref => {
          board.eraseDrawings([drawingId(ref)])
          said(`Claude erased the drawing ${ref}`)
        }}
        onDrawingToSection={(ref, title) => {
          const id = drawingId(ref)
          const d = drawingList.find(x => x.ref === ref)
          if (!d?.around?.length) throw new Error(`The drawing ${ref} isn't a closed shape (a loop or a box) with cards in it.`)
          // just the cards it can see
          const names = new Set(d.around)
          const section = board.drawingToSection(id, { title: title || undefined, only: visible.filter(c => names.has(c.title)).map(c => c.id) })
          if (!section) throw new Error(`The drawing ${ref} has no cards in it to make a section of.`)
          touchCard(section, 'made')
          setTimeout(() => rf.setNodes(ns => ns.map(n => (n.id === section ? { ...n, data: { ...n.data, madeBy: 'Claude' } } : n))), 30)
          said(`Claude made a group of the cards in the drawing ${ref}`)
        }}
        onRemoveSection={(name, withCards) => {
          const id = sectionList.find(s => s.name === name)?.id
          const s = id && rf.getNode(id)
          if (!s) throw new Error(`No section "${name}".`)
          const inside = withCards ? board.groupPackage(s.id).map(n => n.id) : []
          for (const g of [s.id, ...inside]) {
            const gone = sectionList.find(x => x.id === g)?.name
            if (gone) groupsGone.add(gone.toLowerCase())
          }
          board.removeCards([s.id, ...inside])
          said(withCards ? `Claude took the group "${name}" off, with what was in it` : `Claude took the group "${name}" off (its cards stay)`)
        }}
        onFoldSection={(name, fold) => {
          const sec = sectionList.find(s => s.name === name)
          const s = sec && rf.getNode(sec.id)
          if (!sec || !s) throw new Error(`No section "${name}".`)
          shownOr(sec.spaceId, `The group "${name}"`)
          if (s.data.tucked || s.data.inside) throw new Error(`The section "${name}" is tucked away. tuckSection("${name}", false) brings it back first.`)
          board.foldSection(s.id, fold)
          touchCard(s.id, 'arranging')
          said(fold ? `Claude folded the group "${name}"` : `Claude opened the group "${name}"`)
        }}
        onTuckSection={(name, tuck) => {
          const sec = sectionList.find(s => s.name === name)
          const s = sec && rf.getNode(sec.id)
          if (!sec || !s) throw new Error(`No section "${name}".`)
          shownOr(sec.spaceId, `The group "${name}"`)
          if (tuck) board.tuck([s.id])
          else board.untuck(s.id)
          said(tuck ? `Claude tucked the group "${name}" away, with what's in it` : `Claude brought the group "${name}" back`)
        }}
        onMoveSection={(name, other, side) => moveSection(name, other, side)}
        onFitSection={name => {
          const sec = sectionList.find(s => s.name === name)
          if (sec) shownOr(sec.spaceId, `The group "${name}"`)
          const id = sec?.id
          if (!id || !board.fitSection(id)) throw new Error(`The section "${name}" has nothing in it to fit to.`)
          said(`Claude fitted the group "${name}" to what's in it`)
        }}
        onShow={(t, s) => (/^https?:\/\//i.test(t) ? board.showItem({ url: t }, { quiet: true, byAgent: true }) : board.showItem({ path: t }, { quiet: true, byAgent: true })).then(id => (place(id, s), readyClear(id)))}
        onAddStudy={(title, cards, s) =>
          newStudy(asAgent, { title, cards }).then(id => {
            if (id && !s) said(`Claude made the study cards "${title}"`)
            place(id, s)
            return readyClear(id)
          })
        }
        onTour={(title, stops, s) => makeTour(title, stops, s)}
        onExplain={(title, parts, s) => makeExplain(title, parts, s)}
        onAddDraft={(draft, s, by) =>
          newDraft(asAgent, { ...draft, by: 'claude', ...(by ? { madeFor: by } : {}) }).then(({ id, draft: made }) => {
            draftReads.set(made.path, { to: made.to, subject: made.subject, body: made.body })
            if (id && !s) said(`Claude put the draft "${made.title}" on the board`)
            place(id, s)
            return readyClear(id)
          })
        }
        onAddTable={(title, rows, s) => {
          let turned = false
          return turnOn('tables')
            .then(r => ((turned = r.startsWith('Turned')), newTable(asAgent, { title, rows })))
            .then(id => {
              if (id && (!s || turned)) said(turned ? `Claude turned on Tables (Settings > Add-ons) and made the table "${title}"` : `Claude made the table "${title}"`)
              place(id, s)
              return readyClear(id)
            })
        }}
      />
      {cards.map(c => (
        <div key={c.id} data-card={c.id} {...(visibleIds.has(c.id) ? {} : { 'data-agent-hidden': '' })}>
          <CardRoot
            // (what it can do follows these options as they change: a picture's markUp, a document's markText, a page's
            // fill, once its item has loaded)
            aria-label={c.title}
            className="sr-only"
            value={values.get(c.id) ?? c.value}
            onRead={() => (touchCard(c.id, 'reading'), withTimes(c, readCard(c)))}
            onConnect={(other, label) => (touchCard(c.id, 'arranging'), connect(c, other, label))}
            onDisconnect={other => (touchCard(c.id, 'arranging'), disconnect(c, other))}
            sections={sectionNames}
            onMoveToSection={name => (touchCard(c.id, 'arranging'), moveToSection(c, name))}
            spaces={spaceNames}
            onComment={t => {
              touchCard(c.id, 'commenting')
              board.addComment(c.id, t, 'Claude').catch(() => {})
              said(`Claude commented on ${c.title}`)
            }}
            onFold={f => (touchCard(c.id, 'arranging'), fold(c.id, f))}
            onFocus={() => (touchCard(c.id, 'reading'), focus(c.id))}
            onMoveToSpace={s =>
              offFocus(board => {
                board.moveToSpace([c.id], spaceId(s))
              })
            }
            onRename={
              c.type === 'note'
                ? t =>
                    (touchCard(c.id, 'writing'), post('/api/notes/title', { path: c.ref, title: t })).then(
                      () => said(t ? `Claude named the note "${t}"` : "Claude took the note's title off"),
                      (e: Error) => said(e.message),
                    )
                : c.type === 'table' || c.type === 'item'
                  ? t => (touchCard(c.id, 'writing'), renameCard(c, t))
                  : undefined
            }
            onColor={c.value.kind === 'sticky note' ? color => (touchCard(c.id, 'arranging'), board.setColor(c.id, color)) : undefined}
            onRemove={() => board.removeCard(c.id)}
            onTuck={t => (t ? board.tuck([c.id]) : board.untuck(c.id))}
            onShelf={days => {
              const back = new Date()
              back.setHours(8, 0, 0, 0)
              board.tuck([c.id], { until: days ? back.getTime() + days * 86_400_000 : undefined })
              said(`Claude put ${c.title} on the shelf${days ? ` for ${days} day${days === 1 ? '' : 's'}` : ''}`)
            }}
            onVeil={v => board.setVeiled([c.id], v)}
            onTable={c.type === 'table' ? ch => (touchCard(c.id, 'writing'), changeTable(c.ref, c.title, ch, c.id)) : undefined}
            onStudy={c.type === 'study' ? ch => (touchCard(c.id, 'writing'), changeStudy(c.ref, c.title, ch)) : undefined}
            onDraft={c.type === 'draft' ? ch => (touchCard(c.id, 'writing'), changeDraft(c.ref, ch)) : undefined}
            onWrite={
              c.type === 'note'
                ? ch => (touchCard(c.id, 'writing'), writeNote(c.ref, c.title, ch))
                : c.type === 'draft'
                  ? // (a draft's setText is its body; append adds to its end)
                    ({ text, append }) => {
                      touchCard(c.id, 'writing')
                      const was = draftReads.get(c.ref)?.body ?? ''
                      return changeDraft(c.ref, { body: append ? `${was}${was && !was.endsWith('\n') ? '\n' : ''}${text}` : text })
                    }
                : c.type === 'shape'
                  ? async ({ text, append }) => {
                      touchCard(c.id, 'writing')
                      const now = rf.getNode(c.id)?.data.shape?.text ?? ''
                      board.setShape(c.id, { text: append ? `${now}${now && !now.endsWith('\n') ? '\n' : ''}${text}` : text })
                      if (append) said(`Claude wrote in the shape "${c.title}"`)
                      else undoable(`Claude rewrote the shape "${c.title}"`, async () => board.setShape(c.id, { text: now }))
                    }
                  : c.type === 'item' && /\.html?$/i.test(board.items.find(x => x.id === c.ref)?.path || '')
                    ? // a page Claude made, written anew in place (or added to): same card, place and comments
                      async ({ text, append }) => {
                        touchCard(c.id, 'writing')
                        const path = board.items.find(x => x.id === c.ref)?.path || ''
                        const r = await put<{ was?: string }>('/api/pages', { path, html: text, append })
                        const before = r.was
                        if (before) undoable(`Claude rewrote the page "${c.title}"`, () => put('/api/pages', { path, html: before, whole: true }))
                        else said(append ? `Claude added to the page "${c.title}"` : `Claude rewrote the page "${c.title}"`)
                      }
                    : undefined
            }
            onFill={c.type === 'shape' ? f => (touchCard(c.id, 'arranging'), board.setShape(c.id, { color: f as ShapeColor, hollow: undefined })) : undefined}
            others={titlesBut(c.id)}
            onPlaceNextTo={(other, side) => (touchCard(c.id, 'arranging'), placeNextTo(c.id, c.title, other, side))}
            onMarkText={isDocument(c) ? (p, walk, add) => (touchCard(c.id, 'reading'), markText(c, p, walk, add)) : undefined}
            onPlay={
              c.type === 'tour'
                ? from => {
                    if (c.spaceId !== board.space) throw new Error(`The tour is in the space "${c.value.space}". switchSpace there first (the user sees it play).`)
                    const n = rf.getNode(c.id)?.data.tour?.stops.length ?? 0
                    if (from > n) throw new Error(`The tour has ${n} stops.`)
                    offerTour(c.id, from - 1)
                    return `Offered "${c.title}" from stop ${from} of ${n}: it plays when the user presses Start.`
                  }
                : undefined
            }
            onThenPlay={c.type === 'tour' ? next => thenPlay(c, next) : undefined}
            onCaption={
              canCaption(c.type, c.ref)
                ? (text, pin) => {
                    const t = text.replace(/\r\n?/g, '\n').trim()
                    if (t.length > CAPTION_MAX)
                      throw new Error(`A caption is a few lines about the card: at most ${CAPTION_MAX.toLocaleString('en')} characters (this is ${t.length.toLocaleString('en')}). Put the rest in a note or a page beside it.`)
                    touchCard(c.id, 'writing')
                    const pinned = pin ?? !!rf.getNode(c.id)?.data.caption?.pin
                    board.setCaption(c.id, t ? { text: t, ...(pinned ? { pin: true } : {}), by: 'Claude' } : null)
                    said(t ? `Claude captioned ${c.title}` : `Claude took the caption off ${c.title}`)
                    if (!t) return `Took the caption off "${c.title}".`
                    const done = `Captioned "${c.title}": "${captionFirst(t)}" shows on a tab above it${pinned ? ', and all of it stays open (pinned)' : captionFirst(t) === t ? '' : '; a click opens the rest'}.`
                    if (!pinned) return done
                    // pinned open, it takes room above the card: where that lies on other cards, the card moves clear
                    // (the step waits for it)
                    return { said: `${done} Where the open caption lies on other cards, the card moves clear of them.`, after: clearCard(c.id) }
                  }
                : undefined
            }
            onClearMarks={
              isDocument(c)
                ? async () => {
                    endWalk(board, c.ref)
                    await saveMarks(c, null)
                    said(`Claude took its marks off ${c.title}`)
                  }
                : undefined
            }
            onFillPage={c.type === 'item' && /\.html?$/i.test(board.items.find(x => x.id === c.ref)?.path || '') ? f => (touchCard(c.id, 'writing'), fillPage(c, f)) : undefined}
            onMarkUp={c.value.image ? marks => (touchCard(c.id, 'writing'), markUp(c.ref, c.title, marks)) : undefined}
            onSavePicture={
              c.value.image
                ? async folder => {
                    const r = await post<{ path: string }>(`/api/shown/${c.ref}/save`, folder ? { to: folder } : {})
                    said(`Claude saved ${c.title} as a file`)
                    return `Saved a copy of "${c.title}" as ${r.path}.`
                  }
                : undefined
            }
          />
        </div>
      ))}
      <LaterRoot
        aria-label={listOpen('later') ? 'Later list' : 'Later list (not shared with you: you can add to it, not read it)'}
        className="sr-only"
        value={listOpen('later') ? later.map(({ title, state }) => ({ title, state })) : []}
        items={listOpen('later') ? later : []}
        onAdd={t => board.saveLater(/^https?:\/\//i.test(t) ? { url: t } : { text: t })}
        onSetState={(id, s) => board.setLater(id, s as 'todo' | 'reading' | 'done')}
        onRemove={id => board.setLater(id, null)}
      />
      <QuestionRoot
        aria-label={questionsOpen ? 'Questions list' : 'Questions list (not shared with you: you can ask, not read the answers)'}
        className="sr-only"
        value={questionsOpen ? questionList.map(({ question, state }) => ({ question, state })) : []}
        items={questionsOpen ? questionList : []}
        onAsk={(question, guess, about, choices) =>
          void post<{ id: string }>('/api/questions', { question, guess, about, choices, by: 'Claude', space: board.space, ...currentCaller() }).then(
            () => {
              questions.reload()
              showQuestion()
              said('Claude left you a question')
            },
            (e: Error) => said(e.message),
          )
        }
        onPropose={(plan, about) =>
          void post<{ id: string }>('/api/questions', { question: plan, about, kind: 'proposal', by: 'Claude', space: board.space, ...currentCaller() }).then(
            () => {
              questions.reload()
              showQuestion()
              said("Claude wants to change the board: Do it or Don't, in Questions")
            },
            (e: Error) => said(e.message),
          )
        }
        onRemove={id => post(`/api/questions/${id}/remove`).then(() => questions.reload(), (e: Error) => said(e.message))}
      />
      <SnippetRoot
        aria-label={listOpen('snippets') ? 'Snippets list' : 'Snippets list (not shared with you: you can leave one, not read them)'}
        className="sr-only"
        value={listOpen('snippets') ? snippetList.map(({ title, secret }) => ({ title, secret })) : []}
        items={listOpen('snippets') ? snippetList : []}
        onAdd={(text, title) =>
          post('/api/snippets', { text, ...(title ? { title } : {}) }).then(() => (snippets.reload(), said('Claude left a snippet')), (e: Error) => said(e.message))
        }
        onRemove={id => post(`/api/snippets/${id}/remove`).then(() => snippets.reload(), (e: Error) => said(e.message))}
      />
    </>
  )
}

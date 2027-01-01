// The board's state and the actions every part of Cockpit uses: put something on the board (or bring it into view
// if it's already there), expand it full screen, open it in its own program, and a few things everything reads
// (Claude's outputs, the library, notes, trackers). React Flow owns the cards' positions and sizes; they are
// saved to the server a moment after they stop changing. Every change to the layout (a move, a resize, Tidy, a
// card added or taken off) can be undone with Ctrl+Z.
import { memoNodes } from './flowMemo'
import { agentActing, startAgentBridge } from './agent/bridge'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useReactFlow, useStore, type Edge, type Node, type XYPosition } from '@xyflow/react'
import { useTheme, type Theme } from './theme'
import { TEXT_MAX, cardsInside, movedBy } from './drawGeo'
import { noteRecent } from './recent'
import { pendingCard } from './views/PendingCards'
import { readHere } from './lib/usualWay'
import { did } from './lib/did'
import { agentSeen } from './agent/seen'
import { ApiError, get, keepLeaving, post, put, track, type InkColor, type ShapeData, type TourData, type ListenData, type Board, type BoardCard, type CaptionColor, type BoardLink, type CardType, type Drawing, type Config, type DrawColor, type Editor, type Extras, type InView, type NotesList, type OutputGroup, type Often, type Pin, type PinInput, type PinnedList, type CardComment, type ShownEntry, type Shelf, type LeftOff, type Space, type StickyColor, type Tracker, type AgentMark, type Caption } from './api'
import { freeSpotAmong, pack } from './layout'
import { mergeBoards, rebaseStep, type UndoStep } from './boardMerge'

/** Keys sorted, so two boards with the same contents read the same whatever order their fields came in. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x))
/** What every window shares (cards, arrows, drawings, boards) and what is this window's own (where its views are). */
const sharedPart = (b: Board) => canon({ cards: b.cards, links: b.links ?? [], drawings: b.drawings ?? [], spaces: (b.spaces ?? []).map(({ viewport: _v, ...x }) => x) })
const ownPart = (b: Board) => canon({ viewport: b.viewport, space: b.space, views: (b.spaces ?? []).map(x => [x.id, x.viewport ?? null]) })

/** Room round what a view is fitted to, so no card ends up under the controls: the space's name and Claude's face at
 * the top left, the dock at the bottom, the zoom at the bottom right (found by the eval of 2 Dec 2026). */
/** This page, for the board's saves (server/lib/board.js: which window made the last one) */
const WINDOW_ID = Math.random().toString(36).slice(2)
export const CLEAR_OF_CONTROLS = { top: '92px', right: '56px', bottom: '112px', left: '56px' } as const

export { STRAY, gatherStrays, strayIds } from './layout'
import { fileManager, linux, mac } from './platform'
import { ago, emit, onEvent, useData, useEvent } from './lib'
import { noteFirstLine } from './components/NotePane'
import { endTour, tourNow } from './tour'

export const SIZES: Record<CardType, { w: number; h: number }> = {
  item: { w: 620, h: 700 },
  /** a journal page or a draft (a sticky note is smaller: STICKY) */
  note: { w: 460, h: 480 },
  outputs: { w: 460, h: 340 },
  tasks: { w: 420, h: 480 },
  tracker: { w: 480, h: 600 },
  command: { w: 600, h: 460 },
  later: { w: 440, h: 560 },
  snippets: { w: 400, h: 140 },
  folder: { w: 420, h: 520 },
  table: { w: 520, h: 320 },
  study: { w: 460, h: 400 },
  draft: { w: 500, h: 470 },
  section: { w: 640, h: 420 },
  questions: { w: 440, h: 460 },
  chart: { w: 470, h: 360 },
  shape: { w: 240, h: 120 },
  tour: { w: 400, h: 440 },
  listen: { w: 420, h: 480 },
  chat: { w: 400, h: 340 },
}

/** A sticky note: any note that isn't a journal page or a draft (new ones live in notes/stickies). */
export const isSticky = (type: string | undefined, ref: string) => type === 'note' && !/^(journal|drafts)\//.test(ref)
/** Cards that can have a caption (words about them for people): all but a sticky note (a note already), the lists,
 *  a section (its title says it) and a diagram's shape (it is words). */
export const canCaption = (type: string | undefined, ref: string) =>
  !!type && !['tasks', 'later', 'snippets', 'questions', 'tracker', 'section', 'shape'].includes(type) && !isSticky(type, ref)
export const STICKY = { w: 300, h: 280 }
export const sizeFor = (type: CardType, ref = '') => (isSticky(type, ref) ? STICKY : SIZES[type])

/** The smallest a card can be made: what it needs to stay usable (Later's tabs and row buttons, say). */
export function minSize(type: CardType, ref = '') {
  if (isSticky(type, ref)) return { w: 200, h: 140 }
  if (type === 'later') return { w: 380, h: 260 }
  if (type === 'snippets') return { w: 320, h: SNIPPETS_MIN_H }
  if (type === 'section') return { w: 240, h: 160 }
  if (type === 'chart') return { w: 300, h: 220 }
  return { w: 260, h: 150 }
}

/** Snippets is never made shorter than its header and the box to paste into. */
export const SNIPPETS_MIN_H = 160

/** A folded card is just its header: the title line and what it's about. */
export const FOLDED_H = 46
/** A sticky note rolls up into its strip (30px) with the roll showing under it. */
export const STICKY_FOLDED_H = 36
/** How tall a card is folded: its title line; a sticky note, its strip. */
/** A folded section is a bar under its title. */
export const SECTION_FOLDED_H = 44
// ---- Focus: the rest put aside ---------------------------------------------------------------------------------
// In Focus the cards in focus sit side by side and every other card is out of sight where it is (nothing moves): a
// "Put aside" list names them, a group's cards under its name and a diagram as one line, and a click there brings one
// beside the cards in focus. (18 Dec: a side column of every card folded, then framed by group, was still busy on a
// big board; he asked to not show them at all, only to be able to bring one over.)
const ASIDE = 'is-aside-gone'
const drawnAs = new WeakMap<CardNode, CardNode>()
/** The cards as they are drawn: the ones Focus put aside out of sight, no other. Worked out from Focus itself each time,
 * so a reload, another window's change or an Undo, which make the cards afresh, can't bring them back into view. */
export const withAside = (nodes: CardNode[], putAside: ReadonlySet<string> | null): CardNode[] =>
  nodes.map(n => {
    const gone = !!putAside?.has(n.id)
    if (gone === !!n.className?.includes(ASIDE)) return n
    let drawn = drawnAs.get(n)
    if (!drawn) drawnAs.set(n, (drawn = { ...n, className: gone ? ASIDE : undefined }))
    return drawn
  })
export type AsideEntry = { id: string; ids: string[]; name: string; group: string; diagram: boolean; beside: boolean }
/** What Focus put aside, in reading order: each card (a diagram as one, by its first piece) with the group it is in. */
export function asideEntries(nodes: CardNode[], beside: string[], nameOf: (n: CardNode) => string, was: Record<string, { x: number; y: number }> = {}): AsideEntry[] {
  // (by where each card was before Focus: one brought beside stays in its own group and place in the list)
  const shown = nodes.filter(n => !n.hidden).map(n => (was[n.id] ? { ...n, position: { x: was[n.id].x, y: was[n.id].y } } : n))
  const aside = shown.filter(n => !isSection(n) && (n.className?.includes(ASIDE) || beside.includes(n.id)))
  const reading = (a: CardNode, b: CardNode) => a.position.y - b.position.y || a.position.x - b.position.x
  const out: AsideEntry[] = []
  const diagrams = new Map<string, AsideEntry>()
  for (const n of aside.sort(reading)) {
    const d = n.data.diagram
    if (d && diagrams.has(d)) {
      diagrams.get(d)!.ids.push(n.id)
      continue
    }
    const g = sectionOf(n, shown)
    const e: AsideEntry = { id: n.id, ids: [n.id], name: nameOf(n), group: g ? String(g.data.title || 'A group') : '', diagram: !!d, beside: beside.includes(n.id) }
    if (d) diagrams.set(d, e)
    out.push(e)
  }
  // cards in no group first, then each group's, groups in the order they come
  const order = [...new Set(['', ...out.map(e => e.group)])]
  return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
}

export const foldedH = (type: string | undefined, ref: string) => (type === 'section' ? SECTION_FOLDED_H : isSticky(type, ref) ? STICKY_FOLDED_H : FOLDED_H)

/** openH: the height a folded card goes back to when it's unfolded. */
export type CardData = { ref: string; pulse?: number; born?: number; folded?: boolean; openH?: number; locked?: boolean; color?: StickyColor; sized?: boolean; space?: string; tucked?: boolean; shelf?: Shelf; left?: LeftOff; veiled?: boolean; back?: number; agents?: AgentMark; madeBy?: string; title?: string; inside?: string; shape?: ShapeData; diagram?: string; tour?: TourData; listen?: ListenData; caption?: Caption; /** when it came on the board and last changed (ms), as the board keeps them */ added?: number; changed?: number; /** the room a pinned caption takes above the card (and left of it, when wider), as drawn: not saved */ captionRoom?: CaptionRoom }
export type CardNode = Node<CardData, CardType>

/** Cards as tall as what's in them (up to a limit, then they scroll), until a height is dragged by hand (sized). */
export const AUTO_HEIGHT = new Set<CardType>(['snippets'])
/** Cards exactly the size of what's in them, both ways, always (a table is its grid): no size of their own. */
export const HUGS = new Set<CardType>(['table'])
/** True while a card that fits its content is being resized by hand (so its height isn't put back meanwhile). */
export const resizingRef = { current: false }
/** Whether a card sizes itself to its content right now. */
export const fitsContent = (n: { type?: string; data: CardData }) => AUTO_HEIGHT.has(n.type as CardType) && !n.data.sized

const keepsSize = (c: BoardCard) => !!c.sized && !(c.type === 'snippets' && c.h < SNIPPETS_MIN_H)

/** When the board began keeping cards' times (a card without one was there before): told by the board as it loads and saves. */
export let boardSince = 0
export const setBoardSince = (t?: number) => void (t && (boardSince = t))

export const toNode = (c: BoardCard): CardNode => ({
  id: c.id,
  type: c.type,
  position: { x: c.x, y: c.y },
  data: { ref: c.ref, ...(c.folded ? { folded: true, openH: c.h } : {}), ...(c.locked ? { locked: true } : {}), ...(c.color ? { color: c.color } : {}), ...(keepsSize(c) ? { sized: true } : {}), ...(c.space && c.space !== 'main' ? { space: c.space } : {}), ...(c.tucked ? { tucked: true } : {}), ...(c.tucked && c.shelf ? { shelf: c.shelf } : {}), ...(c.veiled ? { veiled: true } : {}), ...(c.back ? { back: c.back } : {}), ...(c.tucked && c.left ? { left: c.left } : {}), ...(c.agents ? { agents: c.agents } : {}), ...(c.madeBy ? { madeBy: c.madeBy } : {}), ...(c.title ? { title: c.title } : {}), ...(c.inside ? { inside: c.inside } : {}), ...(c.shape ? { shape: c.shape } : {}), ...(c.diagram ? { diagram: c.diagram } : {}), ...(c.tour ? { tour: c.tour } : {}), ...(c.listen ? { listen: c.listen } : {}), ...(c.caption ? { caption: c.caption } : {}), ...(c.added ? { added: c.added } : {}), ...(c.changed ? { changed: c.changed } : {}) },
  width: HUGS.has(c.type) ? undefined : c.w,
  height: c.folded ? foldedH(c.type, c.ref) : HUGS.has(c.type) || (AUTO_HEIGHT.has(c.type) && !keepsSize(c)) ? undefined : c.h,
  dragHandle: '.card-drag',
  ...(c.locked ? { draggable: false, deletable: false } : {}),
  ...(c.type === 'section' ? { zIndex: SECTION_Z } : {}),
})

export const fromNode = (n: CardNode): BoardCard => ({
  id: n.id,
  type: n.type as CardType,
  ref: n.data.ref,
  x: Math.round(n.position.x),
  y: Math.round(n.position.y),
  w: Math.round(n.width ?? n.measured?.width ?? SIZES[n.type as CardType].w),
  h: Math.round(n.data.folded ? (n.data.openH ?? SIZES[n.type as CardType].h) : (n.height ?? n.measured?.height ?? SIZES[n.type as CardType].h)),
  ...(n.data.folded ? { folded: true } : {}),
  ...(n.data.locked ? { locked: true } : {}),
  ...(n.data.color ? { color: n.data.color } : {}),
  ...(n.data.sized ? { sized: true } : {}),
  ...(n.data.space && n.data.space !== 'main' ? { space: n.data.space } : {}),
  ...(n.data.tucked ? { tucked: true } : {}),
  ...(n.data.tucked && n.data.shelf ? { shelf: n.data.shelf } : {}),
  ...(n.data.veiled ? { veiled: true } : {}),
  ...(n.data.back ? { back: n.data.back } : {}),
  ...(n.data.tucked && n.data.left ? { left: n.data.left } : {}),
  ...(n.data.agents ? { agents: n.data.agents } : {}),
  ...(n.data.madeBy ? { madeBy: n.data.madeBy } : {}),
  ...((n.type === 'section' || n.type === 'tour' || n.type === 'listen' || n.type === 'chat') && n.data.title ? { title: n.data.title } : {}),
  ...(n.data.inside ? { inside: n.data.inside } : {}),
  ...(n.data.diagram ? { diagram: n.data.diagram } : {}),
  ...(n.data.shape ? { shape: n.data.shape } : {}),
  ...(n.type === 'tour' && n.data.tour ? { tour: n.data.tour } : {}),
  ...(n.type === 'listen' && n.data.listen ? { listen: n.data.listen } : {}),
  ...(n.data.caption ? { caption: n.data.caption } : {}),
  ...(n.data.added ? { added: n.data.added } : {}),
  ...(n.data.changed ? { changed: n.data.changed } : {}),
})

// ---- arrows ---------------------------------------------------------------------------------------------------
// An arrow from one card to another is a React Flow edge. React Flow leaves out an edge whose card is hidden, so an
// arrow shows only while both its cards are on the board.
export type LinkData = { label?: string; dash?: boolean; heads?: 'both' | 'none'; fromSide?: BoardLink['fromSide']; toSide?: BoardLink['toSide']; color?: InkColor }
export type LinkEdge = Edge<LinkData, 'arrow'>

export const toEdge = (l: BoardLink): LinkEdge => ({
  id: l.id,
  type: 'arrow',
  source: l.from,
  target: l.to,
  data: { ...(l.label ? { label: l.label } : {}), ...(l.dash ? { dash: true } : {}), ...(l.heads ? { heads: l.heads } : {}), ...(l.fromSide ? { fromSide: l.fromSide } : {}), ...(l.toSide ? { toSide: l.toSide } : {}), ...(l.color ? { color: l.color } : {}) },
})

export const fromEdge = (e: Edge): BoardLink => {
  const d = (e.data || {}) as LinkData
  return {
    id: e.id,
    from: e.source,
    to: e.target,
    ...(d.fromSide ? { fromSide: d.fromSide } : {}),
    ...(d.toSide ? { toSide: d.toSide } : {}),
    ...(d.label?.trim() ? { label: d.label.trim() } : {}),
    ...(d.dash ? { dash: true } : {}),
    ...(d.heads ? { heads: d.heads } : {}),
    ...(d.color ? { color: d.color } : {}),
  }
}

// ---- sections -------------------------------------------------------------------------------------------------
// A section is an area on the board with a title, drawn behind the cards. Nothing ties a card to it: the cards whose
// middle is inside it are in it, so dropping a card in puts it there and dragging it out takes it out. Dragging the
// section by its title takes what's in it along.
/** Below every card, selected or not (React Flow lifts a selected node by 1000). */
export const SECTION_Z = -5000
export const isSection = (n: { type?: string }) => n.type === 'section'
/** The card itself, without its pinned caption. */
export const cardBoxOf = (n: CardNode) => ({ x: n.position.x, y: n.position.y, w: n.width ?? n.measured?.width ?? SIZES[n.type as CardType]?.w ?? 0, h: n.height ?? n.measured?.height ?? SIZES[n.type as CardType]?.h ?? 0 })
export type CaptionRoom = { top: number; left: number }
/** A card's box grown by the room its pinned caption takes (above it, and left of it when the caption is wider). */
export const withRoom = <B extends { x: number; y: number; w: number; h: number }>(b: B, n: { data: CardData }): B => {
  const r = n.data.captionRoom
  return r ? { ...b, x: b.x - r.left, y: b.y - r.top, w: b.w + r.left, h: b.h + r.top } : b
}
/** Where a card's position goes for its footprint (caption and all) to start at spot. */
export const fromFootprint = (spot: { x: number; y: number }, n: { data: CardData }) => {
  const r = n.data.captionRoom
  return r ? { x: spot.x + r.left, y: spot.y + r.top } : spot
}
/** What a card takes on the board: itself and its pinned caption. Tidy, placing cards, sections and Claude's overlap check go by this. */
export const boxOf = (n: CardNode) => withRoom(cardBoxOf(n), n)
/** Whether a card (or a smaller section) is in a section: its middle is inside it. */
export function inSection(section: CardNode, n: CardNode) {
  if (n.id === section.id || n.hidden) return false
  const s = boxOf(section)
  // (by the card's own middle: pinning a caption doesn't take it out of its section)
  const b = cardBoxOf(n)
  const cx = b.x + b.w / 2
  const cy = b.y + b.h / 2
  // a section isn't in one smaller than itself
  if (isSection(n) && b.w * b.h >= s.w * s.h) return false
  return cx > s.x && cx < s.x + s.w && cy > s.y && cy < s.y + s.h
}
/** What a section holds now: the cards (and smaller sections) whose middle is in it. */
export const contentsOf = (section: CardNode, nodes: CardNode[]) => nodes.filter(n => inSection(section, n))
/** What belongs with these groups though it sits outside them, so it goes and comes back with them (put away, on the
 *  shelf, removed): a tour whose stops are all in them, and a card whose arrows all lead into them. (17 Dec: a group
 *  went on the shelf and its tour stayed behind, apart, so the two couldn't be brought back as one.) */
export const alongWith = (sections: CardNode[], nodes: CardNode[], links: { source: string; target: string }[]) => {
  const inside = new Set<string>(sections.map(s => s.id))
  for (const s of sections) for (const n of contentsOf(s, nodes)) inside.add(n.id)
  const space = sections[0] && spaceOf(sections[0])
  return nodes.filter(n => {
    if (inside.has(n.id) || isSection(n) || n.hidden || spaceOf(n) !== space || sectionOf(n, nodes)) return false
    const stops = n.type === 'tour' ? (n.data.tour?.stops ?? []) : []
    if (stops.length && stops.every(st => st.cards.length && st.cards.every(c => inside.has(c)))) return true
    const mine = links.filter(l => l.source === n.id || l.target === n.id)
    return mine.length > 0 && mine.every(l => inside.has(l.source === n.id ? l.target : l.source))
  })
}
/** The section a card is in: the smallest one holding it. */
export function sectionOf(n: CardNode, nodes: CardNode[]) {
  const holding = nodes.filter(s => isSection(s) && !s.hidden && inSection(s, n))
  return holding.sort((a, b) => boxOf(a).w * boxOf(a).h - boxOf(b).w * boxOf(b).h)[0]
}

/** Off the board right now: in another space, tucked away at the top edge, or inside a folded or tucked section. */
export const offBoard = (c: { space?: string; tucked?: boolean; inside?: string }, space: string) => (c.space || 'main') !== space || !!c.tucked || !!c.inside

// A section folded (just its bar) or tucked away holds what was in it: each of those cards says which section
// ("inside"), hidden, where it was. They come back when the section opens or comes back. A section in a section that
// goes is held the same way, and its own cards stay with it.
/** The cards a section holds while it's folded or tucked, and the ones they hold in turn. */
export function heldBy(id: string, nodes: CardNode[]): CardNode[] {
  const out: CardNode[] = []
  let ids = new Set([id])
  for (let i = 0; i < 6 && ids.size; i++) {
    const next = nodes.filter(n => n.data.inside && ids.has(n.data.inside))
    out.push(...next)
    ids = new Set(next.map(n => n.id))
  }
  return out
}
/** Lets go of cards whose section is gone, open again or back: they're on the board again (if in this space). */
export function settle(ns: CardNode[], space: string): CardNode[] {
  let out = ns
  for (let i = 0; i < 6; i++) {
    const byId = new Map(out.map(n => [n.id, n]))
    let changed = false
    out = out.map(n => {
      if (!n.data.inside) return n
      const s = byId.get(n.data.inside)
      if (s && (s.data.folded || s.data.tucked || s.data.inside)) return n
      changed = true
      const { inside: _i, ...data } = n.data
      return { ...n, data, hidden: offBoard({ space: data.space, tucked: data.tucked }, space) }
    })
    if (!changed) break
  }
  return out
}
/** Whether some card is held by a section that no longer holds it (settle would change something). */
export const unsettled = (ns: CardNode[]) => {
  const byId = new Map(ns.map(n => [n.id, n]))
  return ns.some(n => {
    if (!n.data.inside) return false
    const s = byId.get(n.data.inside)
    return !s || !(s.data.folded || s.data.tucked || s.data.inside)
  })
}

const unsettledNow = memoNodes<null, boolean>(ns => unsettled(ns))

/** The space a card is in. */
export const spaceOf = (n: { data: CardData }) => n.data.space || 'main'
/** A note in the notes list by its path, found at once: one map per list (cards look theirs up on every board change) */
const notesByPath = new WeakMap<NotesList, Map<string, NotesList['notes'][number]>>()
export function listedNote(list: NotesList | null | undefined, path: string) {
  if (!list) return undefined
  let m = notesByPath.get(list)
  if (!m) notesByPath.set(list, (m = new Map(list.notes.map(n => [n.path, n]))))
  return m.get(path)
}

/** When each card was last worked on (a click, a key, typing in it), this run: what "where you left off" names. */
export const touchedAt = new Map<string, number>()
/** Of these, the card last worked on, if any was. */
export const lastTouched = (ids: string[]) => ids.reduce<string | undefined>((best, id) => ((touchedAt.get(id) ?? 0) > (touchedAt.get(best ?? '') ?? 0) ? id : best), undefined)

/** The same card folded to its header, or opened back to its height. */
export function foldNode(n: CardNode, fold: boolean): CardNode {
  if (!!n.data.folded === fold) return n
  if (fold) return { ...n, height: foldedH(n.type, n.data.ref), data: { ...n.data, folded: true, openH: n.height ?? n.measured?.height ?? SIZES[n.type as CardType].h } }
  const { folded, openH, ...data } = n.data
  return { ...n, height: fitsContent({ type: n.type, data }) || HUGS.has(n.type as CardType) ? undefined : (openH ?? SIZES[n.type as CardType].h), data }
}

/** A section folded (what it holds put away with it) or opened again, among these cards. */
export function foldSectionIn(ns: CardNode[], id: string, fold: boolean, space: string): CardNode[] {
  const s = ns.find(n => n.id === id)
  if (!s) return ns
  const inS = fold ? new Set(contentsOf(s, ns).map(n => n.id)) : new Set<string>()
  // (opening: what was put under its bar moves out of its way first, so it isn't taken in)
  return settle((fold ? ns : roomToOpen(ns, id)).map(n => (n.id === id ? foldNode(n, fold) : inS.has(n.id) ? { ...n, hidden: true, selected: false, data: { ...n.data, inside: id } } : n)), space)
}

/** The same card locked in place (no moving by hand or by Tidy, no resizing, no Delete key), or free again. */
export function lockNode(n: CardNode, locked: boolean): CardNode {
  const { locked: _was, ...data } = n.data
  return { ...n, draggable: !locked, deletable: !locked, data: locked ? { ...data, locked: true } : data }
}

type Box = { x: number; y: number; w: number; h: number }
/** The ground a card holds when it is open: a folded card (a folded section above all) keeps the room its cards take
 *  when it opens, so nothing is put there to be covered once it does. */
const openBox = (n: CardNode): Box =>
  withRoom({ x: n.position.x, y: n.position.y, w: n.width ?? n.measured?.width ?? 400, h: n.data.folded && n.data.openH ? Math.max(n.data.openH, n.height ?? 0) : (n.height ?? n.measured?.height ?? 300) }, n)
/** In the way of a new card: any card but a section (a card can go in one), except a diagram's (it would sit among the
 *  blocks) and a folded one (its cards come back over whatever was put there). */
export const inTheWay = (n: CardNode) => !isSection(n) || !!n.data.diagram || !!n.data.folded
/** The nearest spot to pos where a card of this size touches none of these cards, in rings around it. */
export function freeSpot(pos: { x: number; y: number }, size: { w: number; h: number }, nodes: CardNode[]) {
  return freeSpotAmong(pos, size, nodes.map(openBox))
}

/**
 * Room for a folded section to open: what it would cover once open, at its own level (cards, and groups with what is in
 * them), moves down below it, with everything under its bar in that column, so the gaps stay as they were. Without it
 * the opened section took in what was under its bar: a group put under a folded one became part of it when that opened,
 * and couldn't be dragged apart again (his Master Data board, 18 Dec). A section it is in grows to keep what moved.
 */
export function roomToOpen(ns: CardNode[], id: string): CardNode[] {
  const s = ns.find(n => n.id === id)
  if (!s || !isSection(s) || !s.data.folded) return ns
  const GAP = 28
  const space = spaceOf(s)
  const open = openBox(s)
  const bar = boxOf(s)
  const shown = ns.filter(n => n.id !== id && !n.hidden && spaceOf(n) === space)
  // (the smallest group holding a card, the folded one aside: what level of the board it is on)
  const levelOf = (n: CardNode) => sectionOf(n, shown)?.id
  const parent = sectionOf(s, shown)
  const units = shown.filter(n => levelOf(n) === parent?.id && !(isSection(n) && inSection(n, s)))
  const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  // (what it would cover, starting at or under its bar: something beside it and higher up isn't pushed)
  const below = (b: Box) => b.y >= bar.y - 1 && b.x < open.x + open.w + GAP && open.x - GAP < b.x + b.w
  const covered = units.map(u => boxOf(u)).filter(b => below(b) && hits(b, open))
  if (!covered.length) return ns
  const by = Math.max(...covered.map(b => open.y + open.h + GAP - b.y))
  if (by <= 0) return ns
  const moving = new Set<string>()
  for (const u of units) {
    if (!below(boxOf(u))) continue
    moving.add(u.id)
    if (isSection(u)) for (const c of [...contentsOf(u, shown), ...heldBy(u.id, ns)]) moving.add(c.id)
  }
  let out = ns.map(n => (moving.has(n.id) ? { ...n, position: { x: n.position.x, y: n.position.y + by } } : n))
  if (parent) {
    const moved = out.filter(n => moving.has(n.id) && !n.hidden).map(boxOf)
    const bottom = Math.max(open.y + open.h, ...moved.map(b => b.y + b.h)) + GAP
    const p = boxOf(parent)
    if (bottom > p.y + p.h) out = out.map(n => (n.id === parent.id ? { ...n, height: Math.round(bottom - n.position.y) } : n))
  }
  return out
}

/**
 * Where a card goes when it's dropped on top of others: beside one of them (right, below, left or above, lined up with
 * its edge), the free spot nearest to where it was let go. Null when it's on nothing.
 */
export function besideSpot(pos: { x: number; y: number }, size: { w: number; h: number }, nodes: CardNode[]) {
  const GAP = 28
  const boxes: Box[] = nodes.map(openBox)
  const clear = (p: { x: number; y: number }, gap: number) =>
    boxes.every(b => p.x + size.w + gap <= b.x || b.x + b.w + gap <= p.x || p.y + size.h + gap <= b.y || b.y + b.h + gap <= p.y)
  // on nothing (a touch is fine): it stays where it was let go
  if (clear(pos, 0)) return null
  const spots = boxes.flatMap(b => [
    { x: b.x + b.w + GAP, y: b.y },
    { x: b.x, y: b.y + b.h + GAP },
    { x: b.x - size.w - GAP, y: b.y },
    { x: b.x, y: b.y - size.h - GAP },
  ])
  const free = spots.filter(p => clear(p, GAP - 1)).sort((a, b) => Math.hypot(a.x - pos.x, a.y - pos.y) - Math.hypot(b.x - pos.x, b.y - pos.y))
  return free[0] ?? freeSpot(pos, size, nodes)
}

/** Something that opens full screen: a kept file or page, or a note. */
export type Shown = { type: 'item' | 'note'; ref: string }
/** Whether a card opens full screen: a file, link, page or note, and not one whose contents are hidden. */
export const opensFull = (n: CardNode) => (n.type === 'item' || n.type === 'note') && !n.data.veiled
/** Full screen: one thing, or two side by side (beside, on the right) to compare. */
export type Expanded = (Shown & { beside?: Shown }) | null
/** Where a new card goes: beside another card (near), at a point on the board (at, where something was dropped), or else the middle. */
/** quiet: made by an agent, so the view stays where the person is (it glides to the card only if that's out of sight). */
export type PlaceOpts = { near?: string; /** a sticky note's colour (the next one in a chain keeps the last one's) */ color?: StickyColor; at?: { x: number; y: number }; size?: { w: number; h: number }; quiet?: boolean; /** came in by itself (the cloud space's sync): not selected, no cursor in it, so a key pressed meanwhile can't type into it */ background?: boolean; /** made or shown by an agent: not selected, and what the person has selected stays so */ byAgent?: boolean }
/** Something from Quick access: a pin or an often-opened thing. */
export type QuickThing = { kind: Pin['kind'] | 'item' | 'text'; target: string; title: string }
/** A button in the toast: Undo, mostly. */
/** ms: how long it stays (default 5 s with a button) */
/** A toast's button (and, rarely, a second one beside it). */
/** An agent's change waiting for the person's Allow, offered to the chat's orb first (it sets claimed to show it itself). */
export type AgentAsk = { text: string; button: string; /** the chat whose call asks ('' when it didn't say) */ chat: string; claimed: boolean; allow: () => void; /** yes, and this chat stops asking */ goAhead: () => void; deny: () => void; /** its chat's turn is over: it goes, unanswered (the user didn't say no) */ drop: () => void; /** only its own button says yes (no Go ahead) */ strict?: boolean }
export type ToastAction ={ label: string; run: () => void; ms?: number; second?: { label: string; run: () => void } }
/** How the board behaves (Settings). */
/** The theme the page was last drawn in (until the settings arrive). */
function savedTheme(): Theme {
  try {
    const t = localStorage.getItem('cockpit.theme')
    return t === 'dark' || t === 'light' || t === 'system' ? t : 'system'
  } catch {
    return 'system'
  }
}

export type Prefs = { stickyColor: StickyColor; captionColor: CaptionColor; singleKeys: boolean; tips: boolean; tidyGap: number; changelog: string; editor: Editor; theme: Theme; extras: Extras; inView: InView }
const DEFAULT_PREFS: Prefs = { stickyColor: 'ink', captionColor: 'auto', singleKeys: true, tips: true, tidyGap: 24, changelog: '', editor: 'notepad', theme: savedTheme(), extras: { dictionary: false, tables: true, journal: false, cloud: false, trackers: false, outputs: false, inView: false }, inView: { lines: [], tasks: true } }

interface Ctx {
  addCard: (type: CardType, ref: string, opts?: PlaceOpts) => string
  /** A tour of your own: one stop a card (or group), in reading order, each card's caption as its words; none given,
   * the whole board shown (its groups and the cards outside them). Returns the tour card's id. */
  makeTour: (ids?: string[]) => string | undefined
  /** Takes a card off the board (Undo in the toast brings it back). quiet: no toast, for when the card's thing is gone anyway. */
  removeCard: (id: string, opts?: { quiet?: boolean; undo?: boolean }) => void
  /** Cards React Flow is about to take off (the Delete key): kept for Undo first. `drawings`: how many drawings go with
   * them, `locked`: how many locked cards were picked too and stay (both said). */
  removing: (nodes: CardNode[], also?: { drawings?: number; locked?: number }) => void
  /** Points a card at something else (with show, brings it into view and selects it). */
  retarget: (id: string, ref: string, show?: boolean) => void
  /** Puts a file, link, folder or written content on the board; resolves to the card's id (none if it failed). */
  showItem: (body: Record<string, unknown>, opts?: PlaceOpts) => Promise<string | undefined>
  /** A pasted or dropped image (the browser has its bytes, not a path): kept as a file, shown as a card. */
  showImage: (file: File, opts?: PlaceOpts) => Promise<string | undefined>
  /** Keeps a link or a short note on the Later list (and puts the list on the board if it isn't there). */
  /** (this, setLaterText and pin say whether it was saved: if not, what was typed is kept in its box) */
  saveLater: (body: { url?: string; path?: string; text?: string; title?: string }) => Promise<boolean>
  /** Moves a kept thing on the Later list: to check, reading, done, or off the list (null). */
  setLater: (id: string, later: ShownEntry['later'] | null) => Promise<void>
  /** Changes the words of a note kept on Later. */
  setLaterText: (id: string, text: string) => Promise<boolean>
  /** Star it or take the star off: a favourite is on the Later card's Favourites tab. */
  setStarred: (id: string, starred: boolean) => Promise<void>
  /** Names a kept thing by hand (a form whose page has no useful title, say). */
  renameItem: (id: string, title: string) => Promise<void>
  /** A new sticky note on the board, ready to type in (with some words already, if given). */
  /** Resolves to the new card's id (none if it failed). */
  newSticky: (text?: string, opts?: PlaceOpts) => Promise<string | undefined>
  setColor: (id: string, color: StickyColor) => void
  /** Locks cards in place, or frees them. */
  setLocked: (ids: string[], locked: boolean) => void
  /** Keeps the layout as it is now, so the next change to it can be undone. */
  remember: () => void
  undo: () => void
  redo: () => void
  /** Whether there is anything to undo or redo now (asked when a menu opens, so Undo and Redo can be greyed). */
  canUndo: () => boolean
  canRedo: () => boolean
  /** Where the Undo history is now; undoAgent(depth) takes back what agents did since then (a whole turn, in one go). */
  undoDepth: () => number
  undoAgent: (depth: number) => boolean
  /** Focus: the cards in focus side by side, every other card out of sight (Put aside lists them). Again: all back as it was. */
  focusing: boolean
  /** The cards Focus put out of sight (null: Focus is off). */
  putAside: ReadonlySet<string> | null
  /** Focus on a card, or several side by side (the selected ones if none are named); again: everything back. */
  toggleFocus: (id?: string | string[]) => void
  /** Focus on these (nothing if it's on already) / off (nothing if it's off). */
  enterFocus: (id?: string | string[]) => void
  exitFocus: () => void
  /** In Focus: what is put aside, a group's cards under its name, a diagram as one (nodes: from a store selector). */
  focusAside: (nodes?: CardNode[]) => AsideEntry[]
  /** In Focus: bring a card put aside (a diagram whole) beside the cards in focus; again, put it back aside. */
  bringBeside: (id: string) => void
  /** a group taken out of the group it was dropped in: it and what is in it, just right of that group */
  takeOutOf: (id: string, outer: string) => void
  /** Two cards full screen side by side, the one further left on the left. Only files, pages and notes open full screen. */
  compareCards: (ids: string[], inOrder?: boolean) => void
  /** Packs every card (but locked ones) from the top-left of the screen, sizes and order kept. */
  /** only: the cards that may move (an agent's: the ones it can see); the rest stay where they are. */
  tidy: (opts?: { only?: Set<string> }) => void
  /** Everything in the space (sections as one piece with their cards) packed close together, then shown whole. */
  bringTogether: () => void
  /** The cards named (or the selected ones) side by side in a row, tops lined up, from where the first is; it stays. */
  lineUp: (ids?: string[]) => void
  /** The keyboard shortcuts list. */
  keysOpen: boolean
  setKeysOpen: (open: boolean) => void
  /** `passing`: gone past with the arrows in full screen, so it counts as read (Recent, Quick access) only if it's stayed on. */
  expand: (e: Expanded, o?: { passing?: boolean }) => void
  expanded: Expanded
  toast: (text: string, action?: ToastAction) => void
  toastText: string
  toastAction: ToastAction | null
  copy: (text: string, what?: string) => Promise<void>
  /** Opens a web link through Windows, so the default browser (or a browser picker) chooses where it goes. */
  openLink: (url: string) => void
  palette: boolean
  setPalette: (open: boolean, seed?: string) => void
  paletteSeed: string
  outputsOpen: boolean
  setOutputsOpen: (open: boolean) => void
  /** Pinned: what is opened often, in a panel from the left. */
  pinnedOpen: boolean
  setPinnedOpen: (open: boolean, auto?: boolean) => void
  /** Quick access stays open beside the board until closed by hand. */
  quickKept: boolean
  setQuickKept: (on: boolean) => void
  pinned: PinnedList
  pin: (body: PinInput) => Promise<boolean>
  openPin: (p: Pin, how?: 'default' | 'reveal') => Promise<void>
  /** Opens something from Often opened the way it is usually opened (in Cockpit or outside). */
  openOften: (o: Often, how?: 'usual' | 'outside') => Promise<void>
  /** Reads a pin full screen in Cockpit instead of its own program. */
  readPin: (p: QuickThing) => Promise<void>
  /** A card for a pin (or an often-opened thing), where it was dropped or in a free spot. */
  putOnBoard: (p: QuickThing, at?: { x: number; y: number }) => Promise<unknown>
  settingsOpen: boolean
  setSettingsOpen: (open: boolean) => void
  prefs: Prefs
  reloadPrefs: () => void
  /** What's new: the dialog of every version's New / Improved / Fixed. */
  openChangelog: () => Promise<void>
  /** Send feedback: a new GitHub issue with the version and Windows build (macOS's Darwin version on a Mac) filled in. */
  sendFeedback: () => void
  outputs: OutputGroup[]
  unseenOutputs: number
  reloadOutputs: () => void
  items: ShownEntry[]
  notes: NotesList | null
  trackers: Tracker[]
  versions: Record<string, number>
  persist: () => void
  /** Spaces: boards of their own; the one shown now. */
  spaces: Space[]
  space: string
  /** False when it can't (in Focus, or no such space). */
  switchSpace: (id: string) => boolean
  /** Back to a card by type and ref: shown where it is, or put back on the board if it was taken off. */
  openCard: (type: CardType, ref: string) => void
  /** To a card or group that is on some board, by its id: its board shown, out of a folded group or the tray if it's in one. */
  goToCard: (id: string) => void
  /** Makes a space (named, or "Space 2") and goes to it; returns its id. */
  newSpace: (name?: string, opts?: { cloud?: boolean }) => string
  renameSpace: (id: string, name: string) => void
  /** A copy of a space and what is in it (its stickies, tables and decks copied too), and goes to it; returns its id. */
  duplicateSpace: (id: string) => Promise<string | undefined>
  /** Removes a space; its cards go to Main. */
  /** withCards: its cards are taken off the board too (their files stay); else they go to Main. Undo brings all back. */
  deleteSpace: (id: string, opts?: { withCards?: boolean }) => void
  /** Sends cards to another space (out of view here); Undo brings them back. */
  moveToSpace: (ids: string[], space: string) => void
  /** Pen strokes and boxes drawn on the board (every space; each shows in its own). */
  drawings: Drawing[]
  /** Draw mode: cards stay put and the mouse draws. */
  drawing: boolean
  setDrawing: (on: boolean) => void
  /** Adds a drawing to the space shown (Undo takes it off); returns its id. */
  addDrawing: (d: Omit<Drawing, 'id' | 'space'> & { space?: string }) => string
  /** Rubs out drawings (one Undo brings back what one rub took). `again`: the same rub carries on. */
  eraseDrawings: (ids: string[], again?: boolean) => void
  /** Puts a space's drawings as given (what the cloud space brings down); not in Undo. */
  setSpaceDrawings: (space: string, list: Drawing[]) => void
  /** The drawings picked (a click on one outside draw mode), in the space shown. */
  pickedDrawings: string[]
  /** Picks these drawings (none: lets go); picking some lets go of the cards picked, unless they're picked together with
   * these cards (Ctrl+A, Shift). */
  pickDrawings: (ids: string[], withCards?: string[]) => void
  /** Lets go of the drawings picked once the cards they were picked with aren't the ones picked any more (a new card
   * made, Tab to another), or in Focus, so Delete never takes drawings picked some time ago. */
  checkPickedDrawings: () => void
  /** Moves drawings by a distance. `again`: the same drag carries on (one Undo for it all). */
  moveDrawings: (ids: string[], dx: number, dy: number, again?: boolean) => void
  /** Draws these drawings in another colour (one Undo). */
  recolorDrawings: (ids: string[], color: DrawColor) => void
  /** Writes a text again; no words left rubs it out. */
  setDrawingText: (id: string, text: string) => void
  /** Copies drawings 24 px down and right, picks the copies; returns their ids (one Undo). `withCards`: the
   * copies of cards just made along with them (the same Undo, and those stay picked). */
  duplicateDrawings: (ids: string[], withCards?: string[]) => string[]
  /** Copies of these cards (a sticky note, table, flashcards, shape: their contents copied too) beside them, or, with
   * inPlace, where they are (Alt+drag: the copy stays behind). Files and pages show once: not copied. */
  duplicateCards: (ids: string[], opts?: { inPlace?: boolean }) => Promise<string[]>
  /** The cards a closed shape holds: the visible cards of this space whose middle is in it, not sections and not cards
   * already in one. `zoom`: how a loop is judged closed (24 screen pixels). */
  cardsIn: (d: Pick<Drawing, 'kind' | 'points' | 'rect'>, zoom?: number) => string[]
  /** A section round the cards a closed drawing holds (`only`: just these of them), and the drawing gone: one Undo.
   * Returns the section's id, or undefined when there's nothing to put in it. */
  drawingToSection: (id: string, opts?: { title?: string; only?: string[] }) => string | undefined
  /** Rubs out every drawing in the space shown. */
  clearDrawings: () => void
  /** Comments on cards, by card id. */
  comments: Record<string, CardComment[]>
  addComment: (card: string, text: string, by?: 'you' | 'Claude', opts?: { toClaude?: boolean; quote?: string }) => Promise<void>
  editComment: (id: string, text: string) => Promise<void>
  removeComment: (id: string) => Promise<void>
  /** Tucks cards away: tabs at the top edge of the screen, off the board, until brought back. */
  /** Tucks cards away at the top; with `shelf`, puts them away on the shelf instead (until a day, if given). */
  tuck: (ids: string[], shelf?: { until?: number; /** put away at once: the toast offers "Pick a day…", which calls this with what went on the shelf (it stays there) */ pick?: (ids: string[]) => void }) => void
  /** Takes cards off the shelf into the tray at the top (their day came, or asked for). */
  unshelf: (ids: string[], why?: 'due') => void
  /** Brings a tucked card back to where it was. */
  /** quiet: back from the shelf on its day: no Undo step, the selection left alone, tagged until touched */
  untuck: (id: string, opts?: { quiet?: boolean; at?: XYPosition }) => void
  /** the "Back from the shelf" tag off (the user touched the card) */
  clearBack: (id: string) => void
  /** Hides (blurs) cards' contents, or shows them again: for sharing the screen. */
  setVeiled: (ids: string[], veiled: boolean) => void
  /** Shares cards with agents, makes them private, or puts them back to their space's say (null). */
  setCardAgents: (ids: string[], mark: AgentMark | null) => void
  /** The same for a whole space. */
  setSpaceAgents: (id: string, mark: AgentMark | null) => void
  /** Star a board (offered first when moving a card), or take its star off. */
  starSpace: (id: string, on: boolean) => void
  /** Show a board on the phone, kept up to date there, or stop that (the copy there stays as it was: dropPhoneCopy deletes it). */
  setSpacePhone: (id: string, on: boolean) => void
  /** Draws an arrow from one card to another (not a second one between the same two); returns its id. */
  addLink: (from: string, to: string, data?: LinkData) => string | undefined
  /** Changes a shape's words, outline or fill (one Undo). */
  setShape: (id: string, change: Partial<ShapeData>) => void
  /** A card's caption (words about it for people), or none (null); one Undo. */
  setCaption: (id: string, caption: Caption | null) => void
  /** A whole diagram at once (sections, shapes and the arrows between them), in the space shown (or the space given, out
   * of sight there), as one Undo. */
  addDiagram: (cards: BoardCard[], links: BoardLink[], space?: string) => void
  /** A section round cards in a space not shown (a chat working on its own board while the user reads another): they're
   * laid out in rows inside it (a diagram kept as drawn), in open ground there, out of sight. Its id, or undefined. */
  addSectionAway: (space: string, ids: string[], title?: string) => string | undefined
  /** A shape card made by hand, at a box on the board (or 200×100 round a spot), the same object an
   * agent makes. Opens ready to type when it has no words. `erase`: drawings it replaces, in the same Undo. */
  addShape: (box?: { x: number; y: number; w: number; h: number } | { at: { x: number; y: number } }, shape?: Partial<ShapeData>, erase?: string[]) => string
  /** Changes an arrow: its label, dashes, heads, or which way it points (reverse). */
  setLink: (id: string, change: Partial<LinkData> | 'reverse') => void
  removeLink: (id: string) => void
  /** Takes several cards off the board at once (locked ones stay); one Undo brings them back. */
  removeCards: (ids: string[]) => void
  /** Puts a removal from Recently removed back as it was (its id there); says what happened. */
  restoreRemoved: (id: string) => Promise<string>
  /** A new section around these cards, or at a spot, or in the middle of the screen; returns its id. */
  addSection: (opts?: { around?: string[]; at?: { x: number; y: number }; title?: string; byAgent?: boolean }) => string
  setSectionTitle: (id: string, title: string) => void
  /** Makes a section just big enough for what's in it; false when it holds nothing. */
  fitSection: (id: string) => boolean
  /** what's in a section laid out in rows (a diagram, or a section in it, as one piece), the section fitted round it;
   * false when it holds nothing. done is told once it's laid out (cards just made are drawn first). */
  tidySection: (id: string, done?: (laidOut: boolean) => void) => boolean
  /** Folds a section to its bar (what's in it hidden, where it was) or opens it again. */
  foldSection: (id: string, fold: boolean) => void
  /** The sections these cards are in grow to hold them, with room round them (never shrink); true if one did. */
  growAround: (ids: string[], into?: string, at?: Record<string, XYPosition>, own?: boolean) => boolean
  /** What's in a section: the cards on the board in it, and the ones it holds while folded. */
  sectionCards: (id: string) => CardNode[]
  /** What's in a group and what goes with it outside it (its tour, a card linked to it only): removed with it. */
  groupPackage: (id: string) => CardNode[]
}

/** What changes while the board is used: read through useBoardData with a selector, so a card hears only of its own. */
type DataKey =
  | 'keysOpen' | 'focusing' | 'putAside' | 'expanded' | 'toastText' | 'toastAction' | 'palette' | 'paletteSeed' | 'outputsOpen' | 'settingsOpen' | 'prefs'
  | 'pinnedOpen' | 'quickKept' | 'pinned' | 'outputs' | 'unseenOutputs' | 'items' | 'notes' | 'trackers' | 'versions' | 'spaces' | 'space'
  | 'drawings' | 'drawing' | 'pickedDrawings' | 'comments'
export type BoardData = Pick<Ctx, DataKey>
/** Everything that can be done: the same functions for the life of the board, so using them never re-renders a card. */
export type BoardActions = Omit<Ctx, DataKey>

// one empty value each, so "nothing yet" is the same thing every time (a selector must give the same answer twice)
const NO_LIST: never[] = []
const NO_PINNED: PinnedList = { items: [], groups: [], often: [] }
const NO_COMMENTS: Record<string, CardComment[]> = {}

type DataStore = { get: () => BoardData; set: (d: BoardData) => void; subscribe: (f: () => void) => () => void }
function makeStore(first: BoardData): DataStore {
  let state = first
  const subs = new Set<() => void>()
  return {
    get: () => state,
    set: d => {
      if (d === state) return
      state = d
      subs.forEach(f => f())
    },
    subscribe: f => (subs.add(f), () => void subs.delete(f)),
  }
}

const BoardCtx = createContext<Ctx | null>(null)
const ActionsCtx = createContext<BoardActions | null>(null)
const StoreCtx = createContext<DataStore | null>(null)

/** The whole board state: it re-renders on every change, so only for views that show much of it (not cards). */
export function useBoard() {
  const c = useContext(BoardCtx)
  if (!c) throw new Error('useBoard outside BoardProvider')
  return c
}

/** The board's actions; never changes, so a component using only these is not drawn again for the board's changes. */
export function useBoardActions() {
  const c = useContext(ActionsCtx)
  if (!c) throw new Error('useBoardActions outside BoardProvider')
  return c
}

/** One piece of the board's data: the component is drawn again only when what the selector gives changes. */
export function useBoardData<T>(select: (d: BoardData) => T): T {
  const s = useContext(StoreCtx)
  if (!s) throw new Error('useBoardData outside BoardProvider')
  return useSyncExternalStore(s.subscribe, () => select(s.get()))
}

export function BoardProvider({ children, initial }: { children: ReactNode; initial: Board }) {
  const rf = useReactFlow<CardNode>()
  const [spaces, setSpacesState] = useState<Space[]>(initial.spaces?.length ? initial.spaces : [{ id: 'main', name: 'Main' }])
  const [space, setSpaceState] = useState(initial.space || 'main')
  const spacesRef = useRef(spaces)
  const spaceRef = useRef(space)
  // pen strokes and boxes, all spaces together (a ref too, so a save and Undo see the latest)
  const [drawings, setDrawingsState] = useState<Drawing[]>(initial.drawings ?? [])
  const drawingsRef = useRef(drawings)
  const setDrawings = useCallback((next: Drawing[]) => {
    drawingsRef.current = next
    setDrawingsState(next)
  }, [])
  const [drawing, setDrawingMode] = useState(false)
  // the drawings picked (a click on one outside draw mode, or Ctrl+A)
  const [picked, setPicked] = useState<string[]>([])
  const pickedRef = useRef(picked)
  pickedRef.current = picked
  // the cards picked together with them (Ctrl+A, Shift): none when only drawings are
  const pickedWith = useRef(new Set<string>())
  // the cards and drawings that were picked when they were taken off: Undo brings them back picked
  const wasPicked = useRef(new Set<string>())
  const setSpaces = (next: Space[]) => {
    spacesRef.current = next
    setSpacesState(next)
  }
  const setSpace = (id: string) => {
    spaceRef.current = id
    setSpaceState(id)
  }
  // what was open full screen comes back after a reload in the same window (an update or a restart reloads the page)
  const [expanded, setExpanded] = useState<Expanded>(() => {
    try {
      return JSON.parse(sessionStorage.getItem('cockpit.expanded') || 'null')
    } catch {
      return null
    }
  })
  useEffect(() => {
    try {
      if (expanded) sessionStorage.setItem('cockpit.expanded', JSON.stringify(expanded))
      else sessionStorage.removeItem('cockpit.expanded')
    } catch {
      // only for as long as the page is open
    }
  }, [expanded])
  const [toastState, setToastState] = useState<{ text: string; action: ToastAction | null }>({ text: '', action: null })
  const [palette, setPaletteOpen] = useState(false)
  const [paletteSeed, setPaletteSeed] = useState('')
  const [outputsOpen, setOutputsOpen] = useState(false)
  const [pinnedOpen, setPinnedOpenState] = useState(false)
  // Quick access kept open: it stays beside the board until closed by hand (remembered on this PC)
  const [quickKept, setQuickKeptState] = useState(() => {
    try {
      return localStorage.getItem('cockpit.quickKept') === '1'
    } catch {
      return false
    }
  })
  const quickKeptRef = useRef(quickKept)
  quickKeptRef.current = quickKept
  const setQuickKept = useCallback((on: boolean) => {
    setQuickKeptState(on)
    try {
      localStorage.setItem('cockpit.quickKept', on ? '1' : '0')
    } catch {
      // private window: for this visit only
    }
  }, [])
  /** Opens or closes Quick access; something opened from it (auto) leaves it open when it's kept open. */
  const setPinnedOpen = useCallback((open: boolean, auto?: boolean) => {
    if (!open && auto && quickKeptRef.current) return
    setPinnedOpenState(open)
  }, [])
  useEffect(() => {
    if (quickKept) setPinnedOpenState(true)
  }, [quickKept])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  useEffect(() => void (settingsOpen && track('settings.open')), [settingsOpen])
  useEffect(() => void (keysOpen && track('keys.open')), [keysOpen])
  useEffect(() => void (outputsOpen && track('outputs.open')), [outputsOpen])
  const [versions, setVersions] = useState<Record<string, number>>({})
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The cards and arrows as saved (set below, with undo). */
  const layoutRef = useRef<() => { cards: BoardCard[]; links: BoardLink[]; drawings: Drawing[] }>(() => ({ cards: [], links: [], drawings: [] }))
  const glideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // (the server says when it changes: the check every five minutes is only a safety net)
  const outputs = useData(() => get<OutputGroup[]>('/api/outputs'), [], { refreshEvery: 300_000 })
  const items = useData(() => get<ShownEntry[]>('/api/shown'), [], { refreshOn: ['shown'] })
  const itemsRef = useRef<ShownEntry[]>(NO_LIST)
  itemsRef.current = items.data || NO_LIST
  const notes = useData(() => get<NotesList>('/api/notes'), [], { refreshOn: ['notes'] })
  const notesRef = useRef(notes.data)
  notesRef.current = notes.data
  const trackers = useData(() => get<Tracker[]>('/api/trackers'), [], { refreshEvery: 300_000, refreshOn: ['trackers'] })
  const pinned = useData(() => get<PinnedList>('/api/pinned'), [], { refreshOn: ['pinned'] })
  const config = useData(() => get<Config>('/api/config'), [])
  const prefs = useMemo<Prefs>(
    () => (config.data ? { stickyColor: config.data.stickyColor, captionColor: config.data.captionColor || 'auto', singleKeys: config.data.singleKeys, tips: config.data.tips !== false, tidyGap: config.data.tidyGap, changelog: config.data.changelog, editor: config.data.editor || 'notepad', theme: config.data.theme || 'system', extras: { dictionary: !!config.data.extras?.dictionary, tables: !!config.data.extras?.tables, journal: !!config.data.extras?.journal, cloud: !!config.data.extras?.cloud, trackers: !!config.data.extras?.trackers, outputs: !!config.data.extras?.outputs, inView: !!config.data.extras?.inView }, inView: { lines: config.data.inView?.lines ?? [], tasks: config.data.inView?.tasks !== false } } : DEFAULT_PREFS),
    [config.data],
  )
  const prefsRef = useRef(prefs)
  useTheme(prefs.theme)
  // (captions take their paper from :root[data-caption], styles.css)
  useEffect(() => {
    document.documentElement.dataset.caption = prefs.captionColor
  }, [prefs.captionColor])
  prefsRef.current = prefs
  useEvent('outputs', () => outputs.reload())

  // An agent's Allow waiting for an answer: anything else said meanwhile (a toast, an Undo, an item opened) shows for its
  // moment, then the Allow is back, until it's answered or its time is up. It is never lost under another toast.
  const asking = useRef<{ text: string; action: ToastAction; until: number } | null>(null)
  const askBack = useCallback(() => {
    const a = asking.current
    if (a && Date.now() < a.until) {
      setToastState({ text: a.text, action: a.action })
      if (toastTimer.current) clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(askBack, a.until - Date.now())
    } else setToastState({ text: '', action: null })
  }, [])
  const toast = useCallback(
    (text: string, action?: ToastAction, ask?: { until: number }) => {
      // its button closes it, then does its thing (which may say something new): pressed, a toast never lingers
      const pressed = action && {
        ...action,
        run: () => {
          askBack()
          action.run()
        },
        ...(action.second
          ? {
              second: {
                label: action.second.label,
                run: () => {
                  askBack()
                  action.second!.run()
                },
              },
            }
          : {}),
      }
      if (ask && pressed) asking.current = { text, action: pressed, until: ask.until }
      setToastState({ text, action: pressed ?? null })
      if (toastTimer.current) clearTimeout(toastTimer.current)
      // with a button in it, it stays long enough to reach
      toastTimer.current = setTimeout(askBack, action ? (action.ms ?? 5000) : 2600)
    },
    [askBack],
  )
  const clearToast = askBack

  // Cockpit's board tools (experimental): an agent's call is run here; a removal waits for the person's Allow
  // Go ahead in this chat: the person let one chat do what it would ask about without asking (an agent tidying up asks
  // once, not six times), till the window reloads or they say Ask again. Each thing it then does says so, with Undo where
  // Undo takes it back. Sharing is asked every time all the same: going ahead never lets a chat see more.
  // (kept in this window's storage for 8 hours, so a reload or an update doesn't make the chat ask again)
  const goingAhead = useRef(
    (() => {
      const KEY = 'cockpit.goAhead'
      const FOR = 8 * 3600_000
      const read = (): Record<string, { agent: string; until: number }> => {
        try {
          const all = JSON.parse(localStorage.getItem(KEY) || '{}')
          return Object.fromEntries(Object.entries(all).filter(([, v]) => (v as { until?: number })?.until! > Date.now())) as Record<string, { agent: string; until: number }>
        } catch {
          return {}
        }
      }
      const write = (all: Record<string, { agent: string; until: number }>) => {
        try {
          localStorage.setItem(KEY, JSON.stringify(all))
        } catch {
          // only for as long as the page is open, then
        }
      }
      const mem = read()
      return {
        has: (chat: string) => (mem[chat]?.until ?? 0) > Date.now(),
        set: (chat: string, agent: string) => write(Object.assign(read(), { [chat]: (mem[chat] = { agent, until: Date.now() + FOR }) })),
        delete: (chat: string) => {
          delete mem[chat]
          const all = read()
          delete all[chat]
          write(all)
        },
      }
    })(),
  )
  // (the toast's Undo for it: the board's undoThis, made further down)
  const undoThisRef = useRef<() => () => void>(() => () => {})
  useEffect(() => {
    // a removal, a section or a drawing taken away, an arrow: the board's Undo takes those back (not words rewritten)
    const UNDOABLE = new Set(['remove', 'removeSection', 'eraseDrawing', 'disconnect'])
    startAgentBridge(
      (text, button = 'Allow', opts) =>
        new Promise<boolean | 'no' | 'later'>(resolve => {
          const chat = opts?.chat || ''
          if (chat && goingAhead.current.has(chat) && !opts?.strict) {
            const what = text.replace(/^Claude wants to /, '').split('\n')[0].replace(/:$/, '')
            const stop = { label: 'Ask again', run: () => (goingAhead.current.delete(chat), toast('This chat asks again before taking things away')) }
            resolve(true)
            // said once it's done (a beat later), so Undo takes back that change and nothing before it
            setTimeout(() => {
              toast(
                `Claude went ahead: ${what}`,
                opts?.action && UNDOABLE.has(opts.action) ? { label: 'Undo', run: undoThisRef.current(), ms: 8000, second: stop } : { ...stop, ms: 6000 },
              )
            }, 500)
            return
          }
          let answered = false
          // minimised or behind other windows: the person can't see the toast, so the taskbar button flashes and the
          // window's title says what's waiting, and it waits longer (till they come back, up to a minute)
          const away = document.hidden
          // a list of several things takes longer to read: 2 s more for each line past the first
          const lines = text.split('\n').length
          const ms = (away ? 60_000 : 20_000) + Math.max(0, lines - 2) * 2000
          const title = document.title
          if (away) {
            document.title = 'Claude is waiting for you · Cockpit'
            post('/api/agent/attention').catch(() => {})
          }
          const done = (ok: boolean | 'no' | 'later') => {
            if (answered) return
            answered = true
            removeEventListener('cockpit:agent-ask-cancel', taken)
            // its toast goes (whatever else is showing stays)
            if (asking.current?.text === text) {
              asking.current = null
              setToastState(s => (s.text === text ? { text: '', action: null } : s))
            }
            if (away) document.title = title
            dispatchEvent(new CustomEvent('cockpit:agent-ask-done', { detail: claim }))
            resolve(ok)
          }
          // the agent gave up on the call (its chat was stopped, or it timed out): the question goes, unanswered
          const taken = () => done(false)
          addEventListener('cockpit:agent-ask-cancel', taken)
          // the chat's orb takes it while its agent is working (it's what the person is watching): the question and its
          // buttons show beside the orb instead of a toast at the bottom, and wait a minute
          const claim: AgentAsk = {
            text,
            button,
            chat,
            claimed: false,
            allow: () => done(true),
            goAhead: () => {
              if (chat) goingAhead.current.set(chat, opts?.agent || '')
              done(true)
            },
            deny: () => done('no'),
            drop: taken,
            strict: !!opts?.strict,
          }
          dispatchEvent(new CustomEvent('cockpit:agent-ask', { detail: claim }))
          // nobody answered in time: not lost, it waits in Questions as Claude's plan (Do it / Don't), and the answer goes
          // to that chat (the server sends a proposal's answer to whoever proposed it). Sharing is still asked live.
          const timedOut = () => {
            if (answered) return
            if (!chat || opts?.strict) return done(false)
            const plan = text.replace(/^Claude wants to /, '').replace(/:\n/, ': ').replace(/\n/g, '; ')
            void post('/api/questions', { question: plan.charAt(0).toUpperCase() + plan.slice(1), kind: 'proposal', by: 'Claude', space: spaceRef.current, label: opts?.agent || 'Claude', chat }).then(
              () => toast("Claude's request waits in Questions: Do it or Don't, when you like", { label: 'Show', run: () => latestRef.current.openCard('questions', 'questions'), ms: 8000 }),
              () => {},
            )
            done('later')
          }
          if (claim.claimed) {
            setTimeout(timedOut, Math.max(ms, 60_000))
            return
          }
          // (once pressed, the toast goes and says so, even where what's allowed isn't in view)
          toast(
            text,
            {
            label: button,
            ms,
            run: () => {
              done(true)
              toast(opts?.strict ? 'Done' : button === 'Allow all' ? 'Allowed. Claude goes ahead with all of them' : 'Allowed. Claude goes ahead')
            },
            second: opts?.strict || !chat ? { label: 'Not now', run: () => done('no') } : {
              label: 'Go ahead in this chat',
              run: () => {
                goingAhead.current.set(chat, opts?.agent || '')
                done(true)
                toast('Allowed. This chat goes ahead without asking now; each change says so, with Undo')
              },
            },
            },
            { until: Date.now() + ms },
          )
          setTimeout(timedOut, ms)
        }),
    )
  }, [toast])

  // ---- saving -----------------------------------------------------------------------------------------------------
  // The board is saved whole, 600 ms after a change, one save at a time. Each save names the version it started from;
  // when another window saved since, the server refuses it with the board as it is, and this window merges its own
  // changes into that (boardMerge.ts) and saves again: never written over. A failed save is tried again; a change
  // still waiting when the page goes (closed, reloaded for an update) is sent as it goes.
  const savedRev = useRef(initial.rev ?? 0)
  const savedBoard = useRef<Board>(initial) // the board as the server has it, as far as this window knows
  const saving = useRef(false)
  const saveAgain = useRef(false)
  const saveFailed = useRef(false)
  const adoptRef = useRef<(b: Board, quiet?: boolean) => void>(() => {})
  const rebaseRef = useRef<(base: Board, now: Board) => void>(() => {})
  const lastOwn = useRef('')
  const bodyNow = useCallback((): Board => {
    const viewport = rf.getViewport()
    // each space keeps where its view was
    const spacesNow = spacesRef.current.map(x => (x.id === spaceRef.current ? { ...x, viewport } : x))
    const { cards, links, drawings } = layoutRef.current()
    return { cards, viewport, spaces: spacesNow, space: spaceRef.current, links, drawings }
  }, [rf])
  // (what saving is doing, for a test that finds a change missing after a reload: window.__cockpitSave())
  const saveLog = useRef({ startedAt: 0, okAt: 0, sent: 0, ok: 0, error: '' })
  useEffect(() => {
    ;(window as unknown as { __cockpitSave?: () => unknown }).__cockpitSave = () => ({
      ...saveLog.current,
      saving: saving.current,
      waiting: saveAgain.current || !!saveTimer.current,
      rev: savedRev.current,
      visible: document.visibilityState,
    })
  }, [])
  const save = useCallback(async () => {
    if (saving.current) {
      saveAgain.current = true
      return
    }
    const body = bodyNow()
    // nothing changed since the board was last read or saved, and this window's views are where they were: nothing to
    // send (a board taken up from another window is measured again, which would save it back, and that window would
    // read it again: the two would go on saving to each other)
    if (savedBoard.current && sharedPart(body) === sharedPart(savedBoard.current) && ownPart(body) === lastOwn.current) return
    saving.current = true
    saveLog.current.startedAt = Date.now()
    saveLog.current.sent++
    try {
      // A save that hears nothing back for 15 s is given up and tried again: one stuck request must never stop every
      // save after it (the page would look fine and lose what changed at its next reload)
      let timer: ReturnType<typeof setTimeout> | undefined
      const r = await Promise.race([
        put<{ rev: number; stamped?: [string, number, number][]; since?: number }>('/api/board', { ...body, baseRev: savedRev.current, win: WINDOW_ID }),
        new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('The save got no answer')), 15_000))),
      ]).finally(() => clearTimeout(timer))
      savedRev.current = r.rev
      // (with the times the server gave its cards: they are part of what it has)
      const by = new Map((r.stamped ?? []).map(([id, added, changed]) => [id, { added, changed }]))
      savedBoard.current = by.size
        ? {
            ...body,
            cards: body.cards.map(c => {
              const t = by.get(c.id)
              if (!t) return c
              const { added: _a, changed: _c, ...rest } = c
              return { ...rest, ...(t.added ? { added: t.added } : {}), ...(t.changed ? { changed: t.changed } : {}) }
            }),
          }
        : body
      // when its new cards came on the board, and when cards changed: the board keeps those, and says them back
      setBoardSince(r.since)
      if (by.size) {
        rf.setNodes(ns =>
          ns.map(n => {
            const t = by.get(n.id)
            if (!t) return n
            const { added: _a, changed: _c, ...rest } = n.data
            return { ...n, data: { ...rest, ...(t.added ? { added: t.added } : {}), ...(t.changed ? { changed: t.changed } : {}) } }
          }),
        )
      }
      lastOwn.current = ownPart(body)
      saveLog.current.okAt = Date.now()
      saveLog.current.ok++
      if (saveFailed.current) toast('The board is saved again')
      saveFailed.current = false
    } catch (e) {
      saveLog.current.error = e instanceof Error ? e.message : String(e)
      const theirs = e instanceof ApiError && e.status === 409 ? (e.data?.board as Board | undefined) : undefined
      if (theirs) {
        // (what's on the board now, including anything changed while that save was out)
        const merged = mergeBoards(savedBoard.current, bodyNow(), theirs)
        savedRev.current = theirs.rev ?? 0
        rebaseRef.current(savedBoard.current, theirs)
        savedBoard.current = theirs
        adoptRef.current(merged)
        toast('Another Cockpit window changed the board too. Both kept')
        // (the merged board is saved by the save that showing it sets going, a moment on. Not at once: the nodes aren't
        // the merged ones yet, and a save now, on their version, would leave out the cards they added)
        saveAgain.current = false
      } else {
        // (refused for what is in it, too many cards say: the server says why)
        if (!saveFailed.current) toast(e instanceof ApiError && e.status === 400 ? e.message : "Couldn't save the board's layout. Trying again")
        saveFailed.current = true
        if (saveTimer.current) clearTimeout(saveTimer.current)
        saveTimer.current = setTimeout(() => {
          saveTimer.current = null
          void saveRef.current()
        }, 5000)
      }
    } finally {
      saving.current = false
      if (saveAgain.current) {
        saveAgain.current = false
        void saveRef.current()
      }
    }
  }, [bodyNow, toast])
  const saveRef = useRef(save)
  saveRef.current = save
  // Another Cockpit window saved the board: this one takes it up straight away (the server says so) and again when
  // you come back to it, merged with anything changed here, instead of showing the old board until the next edit.
  // Not while a save of this window's is out or waiting: that save meets theirs and merges then.
  useEffect(() => {
    let busy = false
    const look = async () => {
      // (nor in the middle of a drag here: what's let go saves, and merges then)
      if (busy || saving.current || saveTimer.current || !savedBoard.current || rf.getNodes().some(n => n.dragging)) return
      busy = true
      try {
        const theirs = await get<Board>('/api/board?sync=1')
        if (!theirs.rev || theirs.rev <= savedRev.current || saving.current || saveTimer.current || rf.getNodes().some(n => n.dragging)) return
        const merged = mergeBoards(savedBoard.current, bodyNow(), theirs)
        savedRev.current = theirs.rev
        rebaseRef.current(savedBoard.current, theirs)
        savedBoard.current = theirs
        adoptRef.current(merged, true)
      } catch {
        // offline for a moment: the next look, or this window's next save, catches up
      } finally {
        busy = false
      }
    }
    const visible = () => document.visibilityState === 'visible' && void look()
    const off = onEvent('board', (d: { rev?: number }) => (d?.rev ?? 0) > savedRev.current && void look())
    addEventListener('focus', look)
    document.addEventListener('visibilitychange', visible)
    return () => {
      off()
      removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [bodyNow, rf])
  const persist = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null
      void saveRef.current()
    }, 600)
  }, [])
  // the page going (closed, or reloaded for an update) with a change still waiting: sent as it goes. That includes a
  // change made while a save was out (it waits for that one to come back): the page won't be there when it does
  useEffect(() => {
    const flush = () => {
      if (!saveTimer.current && !saveAgain.current) return
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = null
      saveAgain.current = false
      // (with a save still out, the board is at the version before it or the one after)
      const body = { ...bodyNow(), baseRev: savedRev.current, ...(saving.current ? { orRev: savedRev.current + 1 } : {}), win: WINDOW_ID }
      const text = JSON.stringify(body)
      // (the browser drops such a request now and then: kept too, and sent at the next start, as notes are)
      keepLeaving('/api/board', body)
      try {
        // (keepalive carries it past the page's end, up to 64 KB)
        void fetch('/api/board', { method: 'PUT', headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json' }, body: text, keepalive: text.length < 60_000 }).catch(() => {})
      } catch {
        // the page is going either way
      }
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [bodyNow])

  /** Cards glide to where they're put (Tidy, Undo) instead of jumping; dragging stays instant. */
  const glide = useCallback(() => {
    const el = document.querySelector('.board')
    el?.classList.add('is-arranging')
    if (glideTimer.current) clearTimeout(glideTimer.current)
    glideTimer.current = setTimeout(() => el?.classList.remove('is-arranging'), 460)
  }, [])

  /** A sticky note or a table taken off the board while still empty is just a blank file: it goes (the server checks
   * it's empty). A table waits out the toast's Undo first. */
  const discardIfEmpty = useCallback(
    (ref: string, type: CardType = 'note') => {
      setTimeout(
        () => {
          if (rf.getNodes().some(n => n.type === type && n.data.ref === ref)) return // brought back meanwhile
          post(type === 'table' ? '/api/tables/discard' : '/api/notes/discard', { path: ref }).catch(() => {}) // refused when it has writing in it: kept
        },
        // (after the toast's Undo is gone: a note brought back by it still has its file)
        6000,
      )
    },
    [rf],
  )
  const discardable = (n: CardNode) => isSticky(n.type, n.data.ref) || n.type === 'table'

  // ---- undo -----------------------------------------------------------------------------------------------------
  // The whole layout (every card with its place, size, fold and lock, the arrows between them and the drawings)
  // before each change; Ctrl+Z puts it back.
  // (the spaces too, without where each one's view was: a space taken off comes back with Undo, its cards with it)
  type Layout = { cards: BoardCard[]; links: BoardLink[]; drawings: Drawing[]; spaces?: Space[] }
  // Each step kept has a number that's never used again (the 60 kept drop the oldest, which never renumbers the rest):
  // what the orb's "Undo what Claude did" and a toast's Undo name, so they take back their own change, or say they
  // can't.
  // (by: the step is an agent's change, for "Undo what Claude did", which leaves the person's own alone)
  type Step = Layout & { n: number; by?: 'agent' }
  const past = useRef<Step[]>([])
  const future = useRef<Layout[]>([])
  const stepNo = useRef(0)
  const withoutViews = (list: Space[]) => list.map(({ viewport: _v, ...x }) => x)
  const layoutNow = useCallback((): Layout => {
    const cards = rf.getNodes().map(fromNode)
    const ids = new Set(cards.map(c => c.id))
    // an arrow whose card was taken off goes with it (Undo brings both back)
    return { cards, links: rf.getEdges().filter(e => ids.has(e.source) && ids.has(e.target)).map(fromEdge), drawings: drawingsRef.current, spaces: withoutViews(spacesRef.current) }
  }, [rf])
  layoutRef.current = () => {
    const { cards, links, drawings } = layoutNow()
    return { cards, links, drawings }
  }
  /** Whether two layouts are the same board (whatever order a card's fields come in). */
  const sameLayout = (a: Layout, b: Layout) => {
    const flat = (l: Layout) => JSON.stringify([l.cards.map(c => Object.entries(c).sort(([x], [y]) => (x < y ? -1 : 1))), l.links, l.drawings, l.spaces])
    return flat(a) === flat(b)
  }
  const keep = (l: Layout, by?: 'agent') => {
    past.current.push({ ...l, n: ++stepNo.current, by })
    if (past.current.length > 60) past.current.shift()
  }
  /** The board changed in a way that isn't an Undo step (another window's change, a new space): every step kept takes
   * it in, so Undo takes back this window's own change and nothing else. */
  const rebaseSteps = (base: Partial<UndoStep>, now: Partial<UndoStep>) => {
    past.current = past.current.map(s => rebaseStep(s, base, now))
    future.current = future.current.map(s => rebaseStep(s, base, now))
  }
  rebaseRef.current = (base, now) => {
    const lists = (b: Board) => ({ cards: b.cards, links: b.links ?? [], drawings: b.drawings ?? [], spaces: withoutViews(b.spaces ?? []) })
    rebaseSteps(lists(base), lists(now))
  }
  const remember = useCallback(() => {
    const now = layoutNow()
    const last = past.current[past.current.length - 1]
    const by = agentActing() ? 'agent' : undefined
    if (last && JSON.stringify({ ...last, n: 0, by: undefined }) === JSON.stringify({ ...now, n: 0 })) return void (last.by = by)
    keep(now, by)
    future.current = []
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutNow])
  /** The number of the last step kept (0: none). */
  const lastStep = () => past.current[past.current.length - 1]?.n ?? 0
  const apply = useCallback(
    // (quiet: what's shown is what was just read from the server, so nothing to save back: saving it would wake the
    // other window to read it again, and the two would go on saving to each other)
    // (back: an Undo or Redo. What was picked when it was taken off comes back picked)
    (layout: Layout, quiet = false, back = false) => {
      // a space taken off (or copied) since comes back (or goes). One that's here stays as it is now: its name, its star,
      // its view, and above all what agents may see of it
      if (layout.spaces && layout.spaces.map(x => x.id).join() !== spacesRef.current.map(x => x.id).join()) {
        const here = new Map(spacesRef.current.map(x => [x.id, x]))
        const next = layout.spaces.map(x => here.get(x.id) ?? x)
        setSpaces(next)
        if (!next.some(x => x.id === spaceRef.current)) setSpace('main')
      }
      const nodes = rf.getNodes()
      const picked = new Set(nodes.filter(n => n.selected).map(n => n.id))
      const kept = new Set(layout.cards.map(c => c.id))
      for (const n of nodes) if (!kept.has(n.id) && discardable(n)) discardIfEmpty(n.data.ref, n.type as CardType)
      // what's hidden on screen and what agents may see stay as they are now: an Undo of something else never shows a
      // card's contents or shares it again
      const byId = new Map(nodes.map(n => [n.id, n]))
      const keepPrivate = (c: BoardCard): BoardCard => {
        const n = byId.get(c.id)
        if (!n) return c
        const { veiled: _v, agents: _a, ...rest } = c
        return { ...rest, ...(n.data.veiled ? { veiled: true } : {}), ...(n.data.agents ? { agents: n.data.agents } : {}) }
      }
      if (back) {
        const cards = layout.cards.filter(c => !byId.has(c.id) && wasPicked.current.has(c.id) && !offBoard(c, spaceRef.current))
        const there = new Set(drawingsRef.current.map(d => d.id))
        const drawn = layout.drawings.filter(d => !there.has(d.id) && wasPicked.current.has(d.id) && d.space === spaceRef.current)
        if (cards.length || drawn.length) {
          picked.clear()
          for (const c of cards) picked.add(c.id)
          pickedWith.current = new Set(picked)
          setPicked(drawn.map(d => d.id))
        }
      }
      glide()
      rf.setNodes(layout.cards.map(keepPrivate).map(c => ({ ...toNode(c), hidden: offBoard(c, spaceRef.current), selected: picked.has(c.id) })))
      rf.setEdges(layout.links.map(toEdge))
      setDrawings(layout.drawings)
      if (!quiet) persist()
    },
    [rf, glide, persist, discardIfEmpty, setDrawings],
  )
  // a board merged after a refused save (see saving): shown, spaces and all
  adoptRef.current = (b: Board, quiet = false) => {
    if (b.spaces?.length && JSON.stringify(b.spaces) !== JSON.stringify(spacesRef.current)) setSpaces(b.spaces)
    apply({ cards: b.cards, links: b.links ?? [], drawings: b.drawings ?? [] }, quiet)
  }
  const focusSavedRef = useRef<{ focus: string | string[] } | null>(null)
  /** The cards in focus (one, or several side by side). */
  const inFocus = (id: string) => [focusSavedRef.current?.focus ?? []].flat().includes(id)
  /** A card being dragged: Undo waits till it's let go (it would pull the board from under it). */
  const midGesture = () => rf.getNodes().some(n => n.dragging)
  /** Undo or Redo changed only another board: which one it was, with a way there (here nothing seemed to happen). */
  const sayElsewhere = (was: Layout, is: Layout, did: string) => {
    const here = spaceRef.current
    if (was.spaces?.map(x => x.id).join() !== is.spaces?.map(x => x.id).join()) return
    const changed = new Set<string>()
    const flat = (x: object) => JSON.stringify(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
    const compare = <T extends { id: string }>(a: T[], b: T[], spaces: (x: T) => string[]) => {
      const before = new Map(a.map(x => [x.id, x]))
      const after = new Map(b.map(x => [x.id, x]))
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        const [p, q] = [before.get(id), after.get(id)]
        if (p && q && flat(p) === flat(q)) continue
        for (const x of [p, q]) if (x) spaces(x).forEach(s => changed.add(s))
      }
    }
    compare(was.cards, is.cards, c => [c.space || 'main'])
    compare(was.drawings, is.drawings, d => [d.space])
    const home = new Map([...was.cards, ...is.cards].map(c => [c.id, c.space || 'main']))
    compare(was.links, is.links, l => [home.get(l.from) ?? here, home.get(l.to) ?? here])
    if (!changed.size || changed.has(here)) return
    const [first] = changed
    const name = spacesRef.current.find(x => x.id === first)?.name
    if (name) toast(`${did} on ${name}`, { label: 'Show', run: () => void latestRef.current.switchSpace(first) })
  }
  const undo = useCallback(() => {
    track('board.undo')
    // in Focus the last thing done is Focus itself: Undo ends it, everything back where it was
    if (focusSavedRef.current) return latestRef.current.exitFocus()
    if (midGesture()) return
    const now = layoutNow()
    let prev = past.current.pop()
    // (a step that only moved cards about in Focus is the board as it is, now they are back: the one before it)
    while (prev && sameLayout(prev, now)) prev = past.current.pop()
    if (!prev) return toast('Nothing to undo')
    future.current.push(now)
    apply(prev, false, true)
    clearToast()
    sayElsewhere(now, prev, 'Undone')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply, layoutNow, toast, clearToast])
  const redo = useCallback(() => {
    if (focusSavedRef.current) return latestRef.current.exitFocus()
    if (midGesture()) return
    const next = future.current.pop()
    if (!next) return toast('Nothing to redo')
    const now = layoutNow()
    keep(now)
    apply(next, false, true)
    sayElsewhere(now, next, 'Redone')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply, layoutNow, toast])
  const canUndo = useCallback(() => past.current.length > 0, [])
  /** Where the history is now (the last step's number), for undoAgent. */
  const undoDepth = useCallback(() => lastStep(), [])
  /** Takes back the agent's changes since that point (an undoDepth from then), the last first, and leaves what the person
   * did in between. One Undo brings it all back. False when it can't: in Focus, nothing of an agent's since, or the
   * first change since is no longer kept (60 are). */
  const undoAgent = useCallback(
    (depth: number) => {
      if (focusSavedRef.current || lastStep() <= depth) return false
      const i = past.current.findIndex(s => s.n > depth)
      if (i < 0 || (i === 0 && past.current[0].n > depth + 1)) return false
      const steps = past.current
      if (!steps.slice(i).some(s => s.by === 'agent')) return false
      const now = layoutNow()
      let next = now
      // each step is the board before a change; the step after it (or the board now) is the board after
      for (let k = steps.length - 1; k >= i; k--) if (steps[k].by === 'agent') next = rebaseStep(next, steps[k + 1] ?? now, steps[k])
      remember()
      apply(next)
      clearToast()
      return true
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [apply, layoutNow, remember, clearToast],
  )
  const canRedo = useCallback(() => future.current.length > 0, [])
  // for buttons made before the latest undo existed (a toast's Undo)
  const undoRef = useRef(undo)
  undoRef.current = undo
  /** A toast's Undo: takes back the change it's about, only while that is still the last one (else it says so). */
  const undoThis = () => {
    const n = lastStep()
    const run = () => (lastStep() === n && n > 0 ? undoRef.current() : toast('More has changed since. Ctrl+Z takes back one change at a time'))
    // (in Focus, Undo only ends Focus: this button is for the change it names)
    return () => void (leaveFocusFirst(run) || run())
  }
  undoThisRef.current = undoThis

  const focus = useCallback(
    (id: string) => {
      // asked for by name (the dock, the + box): a folded card opens up again
      rf.setNodes(ns => ns.map(n => (n.id === id ? { ...foldNode(n, false), selected: true, data: { ...foldNode(n, false).data, pulse: Date.now() } } : { ...n, selected: false })))
      requestAnimationFrame(() => rf.fitView({ nodes: [{ id }], duration: 320, padding: 0.25, maxZoom: 1, minZoom: Math.min(rf.getZoom(), 1) }))
    },
    [rf],
  )

  // ---- tucked away, contents hidden ---------------------------------------------------------------------------
  const tuck = useCallback(
    (ids: string[], shelf?: { until?: number; pick?: (ids: string[]) => void }) => {
      const set = new Set(ids)
      if (!set.size) return
      // already on the shelf (a day picked from the toast): only when it comes back changes; it stays put away (16 Dec:
      // "Pick a day…" brought it back onto the board until a day was picked)
      const onShelf = ids.map(id => rf.getNode(id)).filter((n): n is CardNode => !!n?.hidden && !!n.data.shelf)
      if (shelf && onShelf.length === ids.length) {
        remember()
        rf.setNodes(ns => ns.map(n => (set.has(n.id) ? { ...n, data: { ...n.data, shelf: { ...n.data.shelf!, until: shelf.until } } } : n)))
        persist()
        const day = shelf.until ? new Date(shelf.until).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : ''
        toast(day ? `On the shelf until ${day}` : 'On the shelf until you bring it back')
        return
      }
      // a card in Focus going away would leave Focus on with nothing in it: everything comes back first
      // (a section tucked takes what's in it: one holding a card in focus counts too)
      const now = rf.getNodes().filter(n => !n.hidden)
      const holdsFocus = (sid: string) => {
        const s = now.find(n => n.id === sid)
        return !!s && isSection(s) && contentsOf(s, now).some(n => inFocus(n.id))
      }
      if (focusSavedRef.current && ids.some(i => inFocus(i) || holdsFocus(i))) toggleFocusRef.current()
      const here = rf.getNodes().filter(n => !n.hidden)
      const shelved = shelf ? { at: Date.now(), ...(shelf.until ? { until: shelf.until } : {}) } : undefined
      // (one already put away, a piece of a diagram tucked a moment ago with the rest: nothing more to do)
      for (const id of [...set]) if (!here.some(n => n.id === id)) set.delete(id)
      if (!set.size) return
      // a section tucked takes what's in it along: one tab, and they come back with it
      const held = new Map<string, string>()
      // a piece of a diagram drawn at once: the whole diagram goes, as one group (a section round it, titled as it is),
      // not block by block; a section holding all of it already is the one that goes
      const made: CardNode[] = []
      for (const d of new Set([...set].map(id => here.find(n => n.id === id)?.data.diagram).filter((x): x is string => !!x))) {
        const pieces = here.filter(n => n.data.diagram === d)
        const holder = here.find(s => isSection(s) && s.data.diagram !== d && pieces.every(p => contentsOf(s, here).includes(p)))
        for (const p of pieces) set.delete(p.id)
        if (holder) {
          set.add(holder.id)
          continue
        }
        const bs = pieces.map(boxOf)
        const PAD = 40
        const x0 = Math.min(...bs.map(b => b.x)) - PAD
        const y0 = Math.min(...bs.map(b => b.y)) - PAD
        const w = Math.max(...bs.map(b => b.x + b.w)) - x0 + PAD
        const h = Math.max(...bs.map(b => b.y + b.h)) - y0 + PAD
        const words = (n?: CardNode) => n?.data.shape?.text.split('\n').map(l => l.replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim()).find(Boolean)
        const named = pieces.find(n => n.data.shape?.kind === 'text' && (n.data.shape.size === 'title' || n.data.shape.size === 'large'))
        const title = (words(named) || pieces.find(isSection)?.data.title || 'Diagram').slice(0, 80)
        const id = `section-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        const first = pieces[0].data
        made.push({
          id,
          type: 'section',
          position: { x: x0, y: y0 },
          width: Math.round(w),
          height: Math.round(h),
          zIndex: SECTION_Z,
          dragHandle: '.card-drag',
          hidden: true,
          data: { ref: id, born: Date.now(), title, ...(first.space ? { space: first.space } : {}), ...(first.madeBy ? { madeBy: first.madeBy } : {}), ...(first.agents ? { agents: first.agents } : {}), tucked: true, ...(shelved ? { shelf: shelved } : {}) },
        } as CardNode)
        for (const p of pieces) held.set(p.id, id)
      }
      const bySize = here.filter(isSection).sort((a, b) => boxOf(a).w * boxOf(a).h - boxOf(b).w * boxOf(b).h)
      for (const s of bySize.filter(s => set.has(s.id)))
        for (const n of [...contentsOf(s, here), ...alongWith([s], here, rf.getEdges())])
          if (!held.has(n.id)) {
            held.set(n.id, s.id)
            set.delete(n.id)
          }
      // the last cards out of a section take it with them (no empty box left behind)
      let along = 0
      for (const s of bySize.filter(s => !set.has(s.id) && !held.has(s.id))) {
        const inS = contentsOf(s, here)
        if (!inS.length || !inS.every(n => set.has(n.id) || held.has(n.id))) continue
        set.add(s.id)
        along++
        for (const n of inS)
          if (set.has(n.id)) {
            set.delete(n.id)
            held.set(n.id, s.id)
          }
      }
      if (!set.size && !made.length) return
      // a group put away: when, and which of its cards was last worked on, to say so when it comes back
      const leftOff = (sec: CardNode): LeftOff => {
        const card = lastTouched(contentsOf(sec, here).filter(c => !isSection(c)).map(c => c.id))
        return { at: Date.now(), ...(card ? { card } : {}) }
      }
      remember()
      rf.setNodes(ns =>
        [...made, ...ns].map(n =>
          made.includes(n)
            ? n
            : set.has(n.id)
            ? { ...n, hidden: true, selected: false, data: { ...n.data, tucked: true, ...(shelved ? { shelf: shelved } : {}), ...(isSection(n) ? { left: leftOff(n) } : {}) } }
            : held.has(n.id)
            ? { ...n, hidden: true, selected: false, data: { ...n.data, inside: held.get(n.id) } }
            : n,
        ),
      )
      persist()
      for (const m of made) set.add(m.id)
      const sections = [...set].filter(id => made.some(m => m.id === id) || isSection(rf.getNode(id) ?? {}))
      const words =
        made.length && set.size === 1
          ? 'The diagram is tucked away at the top, as one group'
          : set.size === 1 && sections.length === 1
          ? along
            ? 'Tucked away at the top, with its group'
            : 'Group tucked away at the top, with what was in it'
          : set.size === 1
          ? 'Tucked away at the top'
          : `${set.size} tucked away at the top`
      const until = shelved?.until ? new Date(shelved.until).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : ''
      const shelfWords = set.size === 1 ? `Put away on the shelf${until ? ` until ${until}` : ''}` : `${set.size} put away on the shelf${until ? ` until ${until}` : ''}`
      const back = undoThis()
      const pick = shelf?.pick
      toast(shelved ? shelfWords : words, { label: 'Undo', run: back, ...(pick ? { ms: 10_000, second: { label: 'Pick a day…', run: () => pick([...set].filter(id => rf.getNode(id)?.data.shelf)) } } : {}) })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, remember, persist, toast],
  )
  const unshelf = useCallback(
    (ids: string[], why?: 'due') => {
      const set = new Set(ids.filter(id => rf.getNode(id)?.data.shelf))
      if (!set.size) return
      if (why !== 'due') remember()
      rf.setNodes(ns =>
        ns.map(n => {
          if (!set.has(n.id)) return n
          const { shelf: _s, ...data } = n.data
          // its day came: it comes out onto the board, tagged (ShelfClock untucks it when its space is shown)
          return { ...n, data: why === 'due' ? { ...data, back: Date.now() } : data }
        }),
      )
      persist()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, remember, persist],
  )
  // which card was last worked on (a click, a key, typing in it): what "where you left off" names
  useEffect(() => {
    const mark = (e: Event) => {
      const id = (e.target as HTMLElement | null)?.closest?.('.react-flow__node')?.getAttribute('data-id')
      if (id) touchedAt.set(id, Date.now())
    }
    addEventListener('pointerdown', mark, true)
    addEventListener('input', mark, true)
    return () => {
      removeEventListener('pointerdown', mark, true)
      removeEventListener('input', mark, true)
    }
  }, [])
  /** A group back from the top or the shelf: when it was put away, and the card in it last worked on, one click away. */
  const sayLeftOff = (left: LeftOff) => {
    const card = left.card ? rf.getNode(left.card) : undefined
    const when = `Back as you left it ${ago(left.at)}`
    if (!card) return toast(when)
    toast(`${when}. You were last on "${cardName(card).slice(0, 60)}"`, { label: 'Go there', run: () => setTimeout(() => focus(card.id), 50) })
  }
  const untuck = useCallback(
    (id: string, opts: { quiet?: boolean; at?: XYPosition } = {}) => {
      const n = rf.getNode(id)
      if (!n) return
      const quiet = !!opts.quiet
      if (!quiet) remember()
      // a card held by a section (folded or tucked) comes out with the section, opened
      const out = new Set<string>()
      for (let x: CardNode | undefined = n; x?.data.inside; ) {
        x = rf.getNode(x.data.inside)
        if (x) out.add(x.id)
      }
      const { tucked: _t, shelf: _sh, left: _lf, ...data } = n.data
      // what comes back onto the board: the card, or the outermost section holding it, with all that section holds
      const all = rf.getNodes()
      const lead = [...out].map(o => all.find(x => x.id === o)).filter((x): x is CardNode => !!x).pop() ?? n
      const coming = new Set([lead.id, id, ...out, ...heldBy(lead.id, all).map(x => x.id)])
      // It comes back where it was if that's in sight and clear. Otherwise it comes to a free spot in the middle of
      // what the user is looking at: the view stays put and no other card moves (the view used to go off to where it
      // had been, so the cards they were looking at seemed thrown away)
      let shift: { dx: number; dy: number } | null = null
      if (lead.hidden) {
        const size = { w: lead.width ?? lead.measured?.width ?? 400, h: lead.height ?? lead.measured?.height ?? 300 }
        const tl = rf.screenToFlowPosition({ x: 0, y: 0 })
        const br = rf.screenToFlowPosition({ x: innerWidth, y: innerHeight })
        const inView = (p: XYPosition) => p.x + size.w / 2 > tl.x && p.x + size.w / 2 < br.x && p.y + size.h / 2 > tl.y && p.y + size.h / 2 < br.y
        const others = all.filter(x => !x.hidden && !coming.has(x.id))
        let to = lead.position
        // dragged out of the tray and let go here (a point on the board): its top middle there, or beside the card
        // it was let go on
        if (opts.at) {
          const want = { x: opts.at.x - size.w / 2, y: opts.at.y - 20 }
          to = besideSpot(want, size, others.filter(inTheWay)) ?? want
        }
        // covered: some card now lies on its spot (one close beside it is fine)
        const covered = others.some(o => {
          if (isSection(o) && !o.data.diagram && !isSection(lead)) return false
          const b = { x: o.position.x, y: o.position.y, w: o.width ?? o.measured?.width ?? 400, h: o.height ?? o.measured?.height ?? 300 }
          return to.x < b.x + b.w - 4 && b.x < to.x + size.w - 4 && to.y < b.y + b.h - 4 && b.y < to.y + size.h - 4
        })
        if (!opts.at && (!inView(to) || covered)) {
          const mid = { x: (tl.x + br.x) / 2 - size.w / 2, y: (tl.y + br.y) / 2 - size.h / 2 }
          to = freeSpot(mid, size, others)
          // a big section across the middle: then beside it is fine, or into it as a new card would go
          if (!inView(to)) to = freeSpot(mid, size, others.filter(inTheWay))
        }
        if (to !== lead.position) shift = { dx: to.x - lead.position.x, dy: to.y - lead.position.y }
      }
      const moved = (x: CardNode) => (shift && coming.has(x.id) ? { position: { x: x.position.x + shift.dx, y: x.position.y + shift.dy } } : {})
      rf.setNodes(ns =>
        settle(
          ns.map(x => {
            if (x.id === id) return { ...x, ...moved(x), hidden: false, selected: !quiet, data: quiet ? { ...data, pulse: Date.now() } : (({ back: _b, ...d }) => ({ ...d, pulse: Date.now() }))(data) }
            if (!out.has(x.id)) return quiet ? { ...x, ...moved(x) } : { ...x, ...moved(x), selected: false }
            const { tucked: _xt, left: _xl, ...d } = foldNode(x, false).data
            return { ...foldNode(x, false), ...moved(x), hidden: offBoard({ ...d }, spaceRef.current), selected: quiet ? x.selected : false, data: d }
          }),
          spaceRef.current,
        ),
      )
      persist()
      if (!quiet && isSection(lead) && lead.data.left) sayLeftOff(lead.data.left)
      if (lead.hidden) {
        // no room in view (zoomed in on a full board): it went to the nearest free spot, and the view moves only as far
        // as it takes to show it, no further
        if (!shift) return
        requestAnimationFrame(() => {
          const m = rf.getNode(lead.id)
          if (!m) return
          const z = rf.getZoom()
          const a = rf.flowToScreenPosition(m.position)
          const w = (m.measured?.width ?? m.width ?? 400) * z
          const h = (m.measured?.height ?? m.height ?? 300) * z
          const pad = 40
          const dx = a.x < pad ? pad - a.x : a.x + w > innerWidth - pad ? Math.max(innerWidth - pad - w - a.x, pad - a.x) : 0
          const dy = a.y < 70 ? 70 - a.y : a.y + h > innerHeight - 90 ? Math.max(innerHeight - 90 - h - a.y, 70 - a.y) : 0
          if (!dx && !dy) return
          const vp = rf.getViewport()
          void rf.setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: z }, { duration: 320 })
        })
        return
      }
      // a card in a section on the board somewhere: the view goes to it only if that's out of sight
      requestAnimationFrame(() => {
        const m = rf.getNode(id)
        if (!m) return
        const w = m.measured?.width ?? m.width ?? 400
        const h = m.measured?.height ?? m.height ?? 300
        const a = rf.flowToScreenPosition(m.position)
        const z = rf.getZoom()
        const seen = a.x < innerWidth && a.y < innerHeight && a.x + w * z > 0 && a.y + h * z > 0
        if (!seen) rf.setCenter(m.position.x + w / 2, m.position.y + h / 2, { zoom: z, duration: 320 })
      })
    },
    [rf, remember, persist],
  )
  const clearBack = useCallback(
    (id: string) => {
      if (!rf.getNode(id)?.data.back) return
      rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, data: (({ back: _b, ...d }) => d)(n.data) } : n)))
      persist()
    },
    [rf, persist],
  )
  const setCardAgents = useCallback(
    (ids: string[], mark: AgentMark | null) => {
      const set = new Set(ids)
      rf.setNodes(ns =>
        ns.map(n => {
          if (!set.has(n.id)) return n
          const { agents: _a, ...data } = n.data
          return { ...n, data: mark ? { ...data, agents: mark } : data }
        }),
      )
      persist()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf],
  )
  const setSpaceAgents = useCallback(
    (id: string, mark: AgentMark | null) => {
      setSpaces(
        spacesRef.current.map(x => {
          if (x.id !== id) return x
          const { agents: _a, ...rest } = x
          return mark ? { ...rest, agents: mark } : rest
        }),
      )
      persist()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const starSpace = useCallback(
    (id: string, on: boolean) => {
      setSpaces(
        spacesRef.current.map(x => {
          if (x.id !== id) return x
          const { starred: _s, ...rest } = x
          return on ? { ...rest, starred: true } : rest
        }),
      )
      persist()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const setSpacePhone = useCallback(
    (id: string, on: boolean) => {
      setSpaces(
        spacesRef.current.map(x => {
          if (x.id !== id) return x
          const { phone: _p, ...rest } = x
          return on ? { ...rest, phone: true } : rest
        }),
      )
      persist()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const setVeiled = useCallback(
    (ids: string[], veiled: boolean) => {
      const set = new Set(ids)
      rf.setNodes(ns =>
        ns.map(n => {
          if (!set.has(n.id)) return n
          const { veiled: _v, ...data } = n.data
          return { ...n, data: veiled ? { ...data, veiled: true } : data }
        }),
      )
      persist()
    },
    [rf, persist],
  )

  const addCard = useCallback(
    (type: CardType, ref: string, opts: PlaceOpts = {}) => {
      track(`card.${type}`)
      noteRecent(type, ref, false, spaceRef.current)
      const existing = rf.getNodes().find(n => n.type === type && n.data.ref === ref)
      // already here: shown; in another space: it comes to this one, to a free spot
      const moving = existing && spaceOf(existing) !== spaceRef.current ? existing : null
      if (existing && !moving) {
        // tucked away: it comes back out
        if (existing.data.tucked || existing.data.inside) untuck(existing.id)
        else focus(existing.id)
        return existing.id
      }
      remember()
      const size = moving
        ? { w: moving.width ?? moving.measured?.width ?? sizeFor(type, ref).w, h: moving.height ?? moving.measured?.height ?? sizeFor(type, ref).h }
        : (opts.size ?? sizeFor(type, ref))
      const near = opts.near ? rf.getNode(opts.near) : undefined
      let pos = opts.at
        ? { x: opts.at.x - size.w / 2, y: opts.at.y - 20 }
        : near
        ? { x: near.position.x + (near.width ?? near.measured?.width ?? 400) + 28, y: near.position.y }
        : (() => {
            const c = rf.screenToFlowPosition({ x: innerWidth / 2, y: innerHeight / 2 })
            return { x: c.x - size.w / 2, y: c.y - size.h / 2 }
          })()
      // a new card goes where nothing else is: the nearest free spot to where it was meant to go, in rings
      // around it, so it never lands on top of a card already there
      // (a section isn't in the way: a card can go in one; but not into a diagram's, where it would sit among the blocks)
      pos = freeSpot(pos, size, rf.getNodes().filter(n => !n.hidden && n.id !== moving?.id && inTheWay(n)))
      const here = spaceRef.current === 'main' ? {} : { space: spaceRef.current }
      // (a card an agent makes isn't selected, and what the person has selected stays so: their next message to the orb
      // was said to be about the agent's card)
      const pick = !opts.background && !opts.byAgent
      const id = moving ? moving.id : `${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      if (moving) {
        const { space: _from, tucked: _t, ...data } = moving.data
        rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, position: pos, hidden: false, selected: pick, data: { ...data, ...here, pulse: Date.now() } } : pick ? { ...n, selected: false } : n)))
      } else
        rf.setNodes(ns => [
          ...(pick ? ns.map(n => ({ ...n, selected: false })) : ns),
          { id, type, position: pos, data: { ref, pulse: Date.now(), ...(opts.background ? {} : { born: Date.now() }), ...(opts.color ? { color: opts.color } : {}), ...here }, width: HUGS.has(type) ? undefined : size.w, height: AUTO_HEIGHT.has(type) || HUGS.has(type) ? undefined : size.h, selected: pick, dragHandle: '.card-drag' },
        ])
      // In Focus, a new card (a paste, a drop, one an agent makes) doesn't land on the cards in focus: it is put aside
      // with the others (in the Put aside list), and shows where it was meant to go when everything comes back
      const inFocus = focusSaved.current
      if (inFocus && !moving) {
        setFocus({ ...inFocus, cards: { ...inFocus.cards, [id]: { x: pos.x, y: pos.y, w: size.w, h: size.h, folded: false } } })
        rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, selected: false } : n)))
        persist()
        if (!opts.quiet) toast('Put aside while Focus is on: it shows when everything comes back, or bring it beside from Put aside')
        return id
      }
      // dropped somewhere on purpose, or made by an agent: stay where the user is looking
      if (!opts.at && !opts.quiet) requestAnimationFrame(() => rf.fitView({ nodes: [{ id }], duration: 320, padding: 0.25, maxZoom: 1, minZoom: Math.min(rf.getZoom(), 1) }))
      persist()
      return id
    },
    [rf, focus, persist, remember, untuck],
  )

  const toggleFocusRef = useRef<(id?: string) => void>(() => {})

  /** Keeps what is taken off in Recently removed (30 days, after a reload too): the cards as they were, where they
   * were, with their arrows (to each other, and to cards that stay), named as a person would name it. */
  const keepRemoved = (nodes: CardNode[], spaceName?: string) => {
    if (!nodes.length) return
    const ids = new Set(nodes.map(n => n.id))
    const sections = nodes.filter(isSection)
    // the outermost groups name it: a group taken with what is in it is "Budget and its 4 cards"
    const outer = sections.filter(s => !sections.some(o => o.id !== s.id && contentsOf(o, nodes).some(c => c.id === s.id)))
    const cards = nodes.filter(n => !isSection(n))
    const named = (n: CardNode) => (isSection(n) ? String(n.data.title || 'A group') : cardName(n)).slice(0, 80)
    const label =
      outer.length === 1
        ? `${named(outer[0])}${cards.length ? ` and its ${cards.length === 1 ? 'card' : `${cards.length} cards`}` : ' (the group only)'}`
        : nodes.length === 1
          ? named(nodes[0])
          : `${named(outer[0] ?? cards[0])} and ${nodes.length - 1} more`
    const space = spaceOf(nodes[0])
    post('/api/removed', {
      cards: nodes.map(fromNode),
      links: rf.getEdges().filter(e => ids.has(e.source) || ids.has(e.target)).map(fromEdge),
      space,
      spaceName: spaceName ?? spacesRef.current.find(x => x.id === space)?.name ?? 'Main',
      label,
      titles: nodes.map(named),
      seen: nodes.every(n => agentSeen.ids.has(n.id)),
    }).catch(() => {})
  }

  const removing = useCallback(
    (nodes: CardNode[], { drawings = 0, locked = 0 }: { drawings?: number; locked?: number } = {}) => {
      if (!nodes.length) return
      remember()
      for (const n of nodes) wasPicked.current[n.selected ? 'add' : 'delete'](n.id)
      if (focusSavedRef.current && nodes.some(n => inFocus(n.id))) toggleFocusRef.current()
      for (const n of nodes) if (discardable(n)) discardIfEmpty(n.data.ref, n.type as CardType)
      for (const n of nodes) noteRecent(String(n.type), n.data.ref, true, spaceOf(n))
      keepRemoved(nodes)
      const cards = nodes.length === 1 ? 'A card' : `${nodes.length} cards`
      const what = drawings ? `${cards} and ${drawings === 1 ? 'a drawing' : `${drawings} drawings`} taken off the board` : nodes.length === 1 ? 'Taken off the board' : `${cards} taken off the board`
      toast(`${what}${locked ? `. ${locked === 1 ? 'A locked card' : `${locked} locked cards`} stayed` : ''}`, { label: 'Undo', run: undoThis() })
    },
    [remember, discardIfEmpty, toast],
  )

  const removeCard = useCallback(
    (id: string, opts: { quiet?: boolean; undo?: boolean } = {}) => {
      const n = rf.getNode(id)
      if (!n) return
      if (opts.quiet) {
        // (one taken off elsewhere, the VPS: not in this board's Undo, which would bring back what's gone there)
        if (opts.undo !== false) remember()
        if (inFocus(id)) toggleFocusRef.current()
      } else removing([n])
      rf.setNodes(ns => ns.filter(x => x.id !== id))
      persist()
    },
    [rf, persist, remember, removing],
  )

  /** A new section: around these cards (with room round them), or at a spot (where the board was right-clicked), or
   * in the middle of the screen. Returns its id. */
  const addSection = useCallback(
    (opts: { around?: string[]; at?: { x: number; y: number }; title?: string; byAgent?: boolean } = {}) => {
      track('board.section')
      const around = (opts.around || []).map(id => rf.getNode(id)).filter((n): n is CardNode => !!n && !n.hidden)
      const PAD = 40
      let box: { x: number; y: number; w: number; h: number }
      if (around.length) {
        const bs = around.map(boxOf)
        const x0 = Math.min(...bs.map(b => b.x))
        const y0 = Math.min(...bs.map(b => b.y))
        const x1 = Math.max(...bs.map(b => b.x + b.w))
        const y1 = Math.max(...bs.map(b => b.y + b.h))
        box = { x: x0 - PAD, y: y0 - PAD, w: x1 - x0 + PAD * 2, h: y1 - y0 + PAD * 2 }
      } else {
        const { w, h } = SIZES.section
        const c = opts.at ?? rf.screenToFlowPosition({ x: innerWidth / 2, y: innerHeight / 2 })
        box = { x: c.x - w / 2, y: c.y - 40, w, h }
      }
      remember()
      const id = `section-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const here = spaceRef.current === 'main' ? {} : { space: spaceRef.current }
      const title = opts.title?.trim()
      rf.setNodes(ns => [
        { id, type: 'section', position: { x: box.x, y: box.y }, width: Math.round(box.w), height: Math.round(box.h), zIndex: SECTION_Z, dragHandle: '.card-drag', selected: !opts.byAgent, data: { ref: id, born: Date.now(), ...(title ? { title } : {}), ...here } },
        ...(opts.byAgent ? ns : ns.map(n => (n.selected ? { ...n, selected: false } : n))),
      ])
      persist()
      return id
    },
    [rf, remember, persist],
  )

  /** A section made just big enough for what's in it, with room round it. False when it holds nothing. */
  const fitSection = useCallback(
    (id: string) => {
      const s = rf.getNode(id)
      if (!s) return false
      const cs = contentsOf(s, rf.getNodes())
      if (!cs.length) return false
      const PAD = 40
      const b = cs.map(boxOf)
      const x0 = Math.min(...b.map(r => r.x)) - PAD
      const y0 = Math.min(...b.map(r => r.y)) - PAD
      const x1 = Math.max(...b.map(r => r.x + r.w)) + PAD
      const y1 = Math.max(...b.map(r => r.y + r.h)) + PAD
      remember()
      rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, position: { x: x0, y: y0 }, width: Math.round(x1 - x0), height: Math.round(y1 - y0) } : n)))
      persist()
      return true
    },
    [rf, remember, persist],
  )

  /**
   * What's in a section laid out in rows, in the order it's read (top to bottom, left to right), with a gap between
   * cards, then the section fitted round it. Nothing is resized; a locked card stays where it is. Undo puts it back.
   * False when it holds nothing.
   */
  const tidyTry = useRef<(id: string, tries: number, done?: (laidOut: boolean) => void) => boolean>(() => false)
  /** done, if given, is told once it's laid out: it waits for cards just made to be drawn (a second at most). */
  const tidySection = useCallback((id: string, done?: (laidOut: boolean) => void) => tidyTry.current(id, 0, done), [])
  tidyTry.current = (id, tries, done) => {
    const no = () => (done?.(false), false)
    const s = rf.getNode(id)
    if (!s) return no()
    const all = rf.getNodes()
    const inside = contentsOf(s, all)
    // What it lays out are pieces: a section in it with all it holds, a diagram drawn at once with its blocks where
    // they were drawn, any other card by itself (13 Dec: a diagram put in a section came out as loose blocks in rows)
    const pieces: CardNode[][] = []
    const taken = new Set<string>()
    for (const inner of inside.filter(n => isSection(n) && !inside.some(o => o !== n && isSection(o) && inSection(o, n)))) {
      const members = [...new Map([inner, ...contentsOf(inner, all), ...heldBy(inner.id, all)].map(m => [m.id, m])).values()]
      for (const m of members) taken.add(m.id)
      pieces.push(members)
    }
    const drawn = new Map<string, CardNode[]>()
    for (const n of inside) {
      if (taken.has(n.id)) continue
      if (n.data.diagram) drawn.set(n.data.diagram, [...(drawn.get(n.data.diagram) || []), n])
      else pieces.push([n])
    }
    pieces.push(...drawn.values())
    // (a diagram's own sections and its loose blocks, a title above its lanes, are one piece too)
    for (let i = 0; i < pieces.length; i++) {
      const ds = new Set(pieces[i].map(m => m.data.diagram).filter(Boolean))
      if (!ds.size) continue
      for (let j = pieces.length - 1; j > i; j--)
        if (pieces[j].some(m => !!m.data.diagram && ds.has(m.data.diagram))) {
          pieces[i] = [...pieces[i], ...pieces[j]]
          pieces.splice(j, 1)
        }
    }
    // a piece with something locked in it stays where it is
    const fixed = pieces.filter(p => p.some(m => m.data.locked))
    const free = pieces.filter(p => !fixed.includes(p))
    if (!free.length) return no()
    // a card just made isn't drawn yet, so its height isn't known: laid out at a guess, it would stick out of the
    // section once drawn. Wait for it (a second at most), then lay out
    if (tries < 20 && free.some(p => p.some(n => !n.hidden && !n.measured?.height))) {
      setTimeout(() => tidyTry.current(id, tries + 1, done), 50)
      return true
    }
    const PAD = 40
    const GAP = 28
    // (round what's shown of it: the cards a folded section in it holds are hidden, where they were)
    const around = (p: CardNode[]) => {
      const bs = p.filter(m => !m.hidden).map(boxOf)
      const x = Math.min(...bs.map(r => r.x))
      const y = Math.min(...bs.map(r => r.y))
      return { x, y, w: Math.max(...bs.map(r => r.x + r.w)) - x, h: Math.max(...bs.map(r => r.y + r.h)) - y }
    }
    // reading order: rows (pieces whose tops are within half a piece of each other), then left to right
    const b = new Map(free.map(p => [p, around(p)]))
    const order = [...free].sort((p, q) => {
      const a = b.get(p)!
      const c = b.get(q)!
      return Math.abs(a.y - c.y) > Math.min(a.h, c.h) / 2 ? a.y - c.y : a.x - c.x
    })
    // as many to a row as makes it about square: the widest row is that many pieces' widths
    const cols = Math.max(1, Math.ceil(Math.sqrt(order.length)))
    const widths = order.map(p => b.get(p)!.w)
    const rowW = Math.max(...widths, ...Array.from({ length: Math.ceil(order.length / cols) }, (_, r) => widths.slice(r * cols, r * cols + cols).reduce((t, w) => t + w + GAP, -GAP)))
    const x0 = s.position.x + PAD
    let x = x0
    let y = s.position.y + PAD
    let rowH = 0
    const spots = new Map<CardNode[], { x: number; y: number }>()
    for (const p of order) {
      const { w, h } = b.get(p)!
      if (x > x0 && x + w > x0 + rowW + 1) {
        x = x0
        y += rowH + GAP
        rowH = 0
      }
      spots.set(p, { x, y })
      x += w + GAP
      rowH = Math.max(rowH, h)
    }
    // every card of a piece moves by the same amount (its pinned caption with it)
    const moveBy = new Map<string, { dx: number; dy: number }>()
    for (const [p, at] of spots) for (const m of p) moveBy.set(m.id, { dx: at.x - b.get(p)!.x, dy: at.y - b.get(p)!.y })
    const every = [...[...spots].map(([p, at]) => ({ ...b.get(p)!, ...at })), ...fixed.map(around)]
    const sx0 = Math.min(...every.map(r => r.x)) - PAD
    const sy0 = Math.min(...every.map(r => r.y)) - PAD
    const sx1 = Math.max(...every.map(r => r.x + r.w)) + PAD
    const sy1 = Math.max(...every.map(r => r.y + r.h)) + PAD
    remember()
    glide()
    rf.setNodes(ns =>
      ns.map(n =>
        moveBy.has(n.id)
          ? { ...n, position: { x: n.position.x + moveBy.get(n.id)!.dx, y: n.position.y + moveBy.get(n.id)!.dy } }
          : n.id === id
          ? { ...n, position: { x: sx0, y: sy0 }, width: Math.round(sx1 - sx0), height: Math.round(sy1 - sy0) }
          : n,
      ),
    )
    persist()
    done?.(true)
    return true
  }

  /**
   * The sections these cards are in grow, if need be, so each card sits inside with room round it: a card dropped in
   * half out, or one that got bigger (a table's new rows, a resize). A section never shrinks by itself (Fit does
   * that), and a locked one stays as it is. A section that grows may make the one it's in grow too.
   */
  const growAround = useCallback(
    (ids: string[], into?: string, at?: Record<string, XYPosition>, own?: boolean) => {
      const PAD = 40
      const all = rf.getNodes()
      // (at: where cards were just moved, which the nodes may not show yet: they change on the next render. own: the
      // cards' own boxes, not their pinned captions, for a card drawn bigger as it loads: drawn small a moment before,
      // its caption measured wider than it, and a section never shrinks)
      const box = own ? cardBoxOf : boxOf
      const boxes = new Map(all.map(n => [n.id, box(at?.[n.id] ? { ...n, position: at[n.id] } : n)]))
      const grown = new Set<string>()
      let todo = all.filter(n => ids.includes(n.id) && !n.hidden)
      for (let round = 0; round < 4 && todo.length; round++) {
        const next: CardNode[] = []
        for (const n of todo) {
          // (dropped into one: that one, even if moving it beside a card there put its middle just outside)
          const s = (round === 0 && into ? all.find(x => x.id === into) : undefined) ?? sectionOf(n, all)
          if (!s || s.data.locked || s.data.folded) continue
          const b = boxes.get(n.id)!
          const sb = boxes.get(s.id)!
          const x0 = Math.min(sb.x, b.x - PAD)
          const y0 = Math.min(sb.y, b.y - PAD)
          const x1 = Math.max(sb.x + sb.w, b.x + b.w + PAD)
          const y1 = Math.max(sb.y + sb.h, b.y + b.h + PAD)
          if (x0 === sb.x && y0 === sb.y && x1 === sb.x + sb.w && y1 === sb.y + sb.h) continue
          boxes.set(s.id, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
          grown.add(s.id)
          next.push(s)
        }
        todo = next
      }
      if (!grown.size) return false
      rf.setNodes(ns =>
        ns.map(n => {
          if (!grown.has(n.id)) return n
          const b = boxes.get(n.id)!
          return { ...n, position: { x: b.x, y: b.y }, width: Math.round(b.w), height: Math.round(b.h) }
        }),
      )
      persist()
      return true
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist],
  )

  const sectionCards = useCallback(
    (id: string) => {
      const s = rf.getNode(id)
      if (!s) return []
      const all = rf.getNodes()
      return [...contentsOf(s, all), ...heldBy(id, all)]
    },
    [rf],
  )

  /** A group with what goes with it: what's in it, and a tour or a linked card outside it that is about it only. */
  const groupPackage = useCallback(
    (id: string) => {
      const s = rf.getNode(id)
      if (!s) return []
      const all = rf.getNodes()
      return [...contentsOf(s, all), ...heldBy(id, all), ...alongWith([s], all, rf.getEdges())]
    },
    [rf],
  )

  /** A section folded to its bar: what's in it is held, hidden where it was, until it opens again. */
  const foldSection = useCallback(
    (id: string, fold: boolean) => {
      const s = rf.getNode(id)
      if (!s || !isSection(s) || !!s.data.folded === fold) return
      track(fold ? 'section.fold' : 'section.unfold')
      remember()
      rf.setNodes(ns => foldSectionIn(ns, id, fold, spaceRef.current))
      persist()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, remember, persist],
  )
  // a section taken off (Delete, Undo, a removal) lets go of what it held
  const isUnsettled = useStore(st => unsettledNow(st.nodes, null))
  useEffect(() => {
    if (isUnsettled) rf.setNodes(ns => settle(ns, spaceRef.current))
  }, [isUnsettled, rf])

  const setSectionTitle = useCallback(
    (id: string, title: string) => {
      remember()
      rf.setNodes(ns =>
        ns.map(n => {
          if (n.id !== id) return n
          const { title: _was, ...data } = n.data
          return { ...n, data: title.trim() ? { ...data, title: title.trim().slice(0, 80) } : data }
        }),
      )
      persist()
    },
    [rf, remember, persist],
  )

  /** What a card is called, as a person would name it (a tour's stop, a removal in Recently removed). */
  const cardName = (n: CardNode): string =>
    n.data.title ||
    (n.type === 'item' ? itemsRef.current.find(e => e.id === n.data.ref)?.title : undefined) ||
    (n.type === 'note' ? (noteFirstLine(String(n.data.ref)) || notesRef.current?.notes.find(x => x.path === n.data.ref)?.title)?.slice(0, 80) : undefined) ||
    n.data.shape?.text.split('\n').map(l => l.replace(/^#+\s*/, '').replace(/[*_`]/g, '').replace(/^\s*[-•]\s+/, '').trim()).find(Boolean) ||
    // (a file named by when it was made, like a new note's, says nothing: what kind of card it is, then)
    String(n.data.ref).split(/[\\/]/).pop()!.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/^\d{4}-\d{2}-\d{2}[-\d]*$/, '') ||
    (n.type === 'note' ? (isSticky('note', String(n.data.ref)) ? 'A sticky note' : 'A note') : 'A card')
  const makeTour = useCallback(
    (ids?: string[]) => {
      const here = rf.getNodes().filter(n => !n.hidden && spaceOf(n) === spaceRef.current && n.type !== 'tour')
      const sections = here.filter(isSection)
      const inSome = (n: CardNode, among: CardNode[]) => among.some(s => s.id !== n.id && contentsOf(s, here).some(c => c.id === n.id))
      let picked = ids ? here.filter(n => ids.includes(n.id)) : here
      // a group taken is one stop, with what is in it; what is in a group taken isn't a stop of its own
      const groups = picked.filter(isSection)
      picked = picked.filter(n => !inSome(n, groups))
      // (the whole board: its outermost groups, and the cards in none)
      if (!ids) picked = picked.filter(n => !inSome(n, sections))
      if (!picked.length) {
        toast(ids ? 'Pick the cards to show first' : 'Nothing on this board to show yet')
        return undefined
      }
      // reading order: rows top to bottom (cards whose tops are close count as one row), left to right in a row
      const box = (n: CardNode) => boxOf(n)
      picked.sort((a, b) => (Math.abs(box(a).y - box(b).y) < 80 ? box(a).x - box(b).x : box(a).y - box(b).y))
      const nameOf = cardName
      // a diagram's pieces (not in a group taken) are one stop together, named as its first piece (its title, at the top)
      const units: CardNode[][] = []
      const diagrams = new Map<string, CardNode[]>()
      for (const n of picked) {
        const d = !isSection(n) && n.data.diagram
        const unit = d ? diagrams.get(d) : undefined
        if (unit) unit.push(n)
        else {
          units.push([n])
          if (d) diagrams.set(d, units[units.length - 1])
        }
      }
      const stops = units.map(u => ({ cards: u.map(n => n.id), say: u[0].data.caption?.text.trim() ?? '', label: nameOf(u[0]).slice(0, 80) }))
      const name = ids ? 'My tour' : `Tour of ${spacesRef.current.find(s => s.id === spaceRef.current)?.name ?? 'Main'}`
      // room kept for it as it opens to be edited (a stop is about 86px there), and the board goes to it
      const size = { w: sizeFor('tour', '').w, h: Math.min(640, 150 + stops.length * 86) }
      const id = addCard('tour', `tour:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, { quiet: true, size })
      rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, data: { ...n.data, title: name, tour: { stops, by: 'you' } } } : n.selected ? { ...n, selected: false } : n)))
      persist()
      // it opens to be put in order and given words (TourCard)
      setTimeout(() => emit('tour-edit', { id }), 150)
      setTimeout(() => rf.fitView({ nodes: [{ id }], duration: 320, padding: 0.2, maxZoom: 1, minZoom: Math.min(rf.getZoom(), 1) }), 450)
      return id
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, toast, addCard],
  )

  /** Takes several cards off at once: one Undo brings them all back. */
  const removeCards = useCallback(
    (ids: string[]) => {
      const set = new Set(ids)
      const nodes = rf.getNodes().filter(n => set.has(n.id) && !n.data.locked)
      if (!nodes.length) return
      removing(nodes)
      const gone = new Set(nodes.map(n => n.id))
      rf.setNodes(ns => ns.filter(x => !gone.has(x.id)))
      persist()
    },
    [rf, persist, removing],
  )

  const retarget = useCallback(
    (id: string, ref: string, show?: boolean) => {
      rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, data: { ...n.data, ref } } : n)))
      if (show) focus(id)
      persist()
    },
    [rf, persist, focus],
  )

  const setLocked = useCallback(
    (ids: string[], locked: boolean) => {
      if (!ids.length) return
      if (locked) track('board.lock')
      remember()
      rf.setNodes(ns => ns.map(n => (ids.includes(n.id) ? lockNode(n, locked) : n)))
      persist()
      toast(locked ? (ids.length === 1 ? 'Locked in place. Tidy leaves it where it is' : `${ids.length} cards locked in place`) : 'Unlocked')
    },
    [rf, persist, remember, toast],
  )

  const setColor = useCallback(
    (id: string, color: StickyColor) => {
      remember()
      rf.setNodes(ns => ns.map(n => (n.id === id ? { ...n, data: { ...n.data, color } } : n)))
      persist()
    },
    [rf, persist],
  )

  // ---- drawings ---------------------------------------------------------------------------------------------------
  const setDrawing = useCallback(
    (on: boolean) => {
      // Delete must not take a card, or a drawing picked before, meanwhile
      if (on) {
        rf.setNodes(ns => ns.map(n => (n.selected ? { ...n, selected: false } : n)))
        setPicked([])
      }
      setDrawingMode(on)
    },
    [rf],
  )
  const addDrawing = useCallback(
    (d: Omit<Drawing, 'id' | 'space'> & { space?: string }) => {
      remember()
      const id = `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      setDrawings([...drawingsRef.current, { ...d, id, space: d.space ?? spaceRef.current }])
      persist()
      return id
    },
    [remember, persist, setDrawings],
  )
  const setSpaceDrawings = useCallback(
    (space: string, list: Drawing[]) => {
      setDrawings([...drawingsRef.current.filter(d => d.space !== space), ...list])
      persist()
    },
    [setDrawings, persist],
  )
  const eraseDrawings = useCallback(
    (ids: string[], again = false) => {
      const gone = new Set(ids)
      if (!drawingsRef.current.some(d => gone.has(d.id))) return
      // the first rub of a drag is remembered; the rest of the drag is the same Undo
      if (!again) remember()
      for (const id of ids) wasPicked.current[pickedRef.current.includes(id) ? 'add' : 'delete'](id)
      setDrawings(drawingsRef.current.filter(d => !gone.has(d.id)))
      persist()
    },
    [remember, persist, setDrawings],
  )
  // (those still there, in the space shown)
  const pickedDrawings = useMemo(() => picked.filter(id => drawings.some(d => d.id === id && d.space === space)), [picked, drawings, space])
  const pickDrawings = useCallback(
    (ids: string[], withCards?: string[]) => {
      setPicked(ids)
      pickedWith.current = new Set(withCards)
      // drawings picked on their own let go of the cards (Ctrl+A and Shift pick both)
      if (ids.length && !withCards) rf.setNodes(ns => (ns.some(n => n.selected) ? ns.map(n => (n.selected ? { ...n, selected: false } : n)) : ns))
    },
    [rf],
  )
  const checkPickedDrawings = useCallback(() => {
    if (!pickedRef.current.length) return
    const cards = rf.getNodes().filter(n => n.selected)
    const together = pickedWith.current
    if (focusSavedRef.current || cards.some(n => !together.has(n.id)) || (together.size && !cards.length)) setPicked([])
  }, [rf])
  const moveDrawings = useCallback(
    (ids: string[], dx: number, dy: number, again = false) => {
      const set = new Set(ids)
      if (!drawingsRef.current.some(d => set.has(d.id))) return
      if (!again) remember()
      setDrawings(drawingsRef.current.map(d => (set.has(d.id) ? movedBy(d, dx, dy) : d)))
      persist()
    },
    [remember, persist, setDrawings],
  )
  const recolorDrawings = useCallback(
    (ids: string[], color: DrawColor) => {
      const set = new Set(ids)
      if (!drawingsRef.current.some(d => set.has(d.id) && d.color !== color)) return
      remember()
      setDrawings(drawingsRef.current.map(d => (set.has(d.id) ? { ...d, color } : d)))
      persist()
    },
    [remember, persist, setDrawings],
  )
  const setDrawingText = useCallback(
    (id: string, text: string) => {
      const was = drawingsRef.current.find(d => d.id === id)
      if (!was) return
      remember()
      setDrawings(text.trim() ? drawingsRef.current.map(d => (d.id === id ? { ...d, text: text.slice(0, TEXT_MAX) } : d)) : drawingsRef.current.filter(d => d.id !== id))
      persist()
    },
    [remember, persist, setDrawings],
  )
  const duplicateDrawings = useCallback(
    (ids: string[], withCards: string[] = []) => {
      const set = new Set(ids)
      const from = drawingsRef.current.filter(d => set.has(d.id))
      if (!from.length) return []
      if (!withCards.length) remember()
      const stamp = Date.now().toString(36)
      const copies = from.map((d, i) => ({ ...movedBy(d, 24, 24), id: `w${stamp}${i}${Math.random().toString(36).slice(2, 6)}` }))
      setDrawings([...drawingsRef.current, ...copies])
      persist()
      const made = copies.map(d => d.id)
      pickDrawings(made, withCards.length ? withCards : undefined)
      return made
    },
    [remember, persist, setDrawings, pickDrawings],
  )
  const cardsIn = useCallback(
    (d: Pick<Drawing, 'kind' | 'points' | 'rect'>, zoom = 1) => {
      const all = rf.getNodes()
      // the cards you can see here (not sections, not tucked or in another space), and not already in a section
      const free = all.filter(n => !n.hidden && !isSection(n) && !sectionOf(n, all)).map(n => ({ id: n.id, ...boxOf(n) }))
      return cardsInside(d, free, zoom)
    },
    [rf],
  )
  const drawingToSection = useCallback(
    (id: string, opts: { title?: string; only?: string[] } = {}) => {
      const d = drawingsRef.current.find(x => x.id === id)
      if (!d) return undefined
      const only = opts.only ? new Set(opts.only) : null
      const cards = cardsIn(d).filter(c => !only || only.has(c))
      if (!cards.length) return undefined
      // the section is made (remembered) first; the drawing's going is the same Undo
      const section = addSection({ around: cards, title: opts.title })
      eraseDrawings([id], true)
      return section
    },
    [cardsIn, addSection, eraseDrawings],
  )
  const clearDrawings = useCallback(() => {
    const here = drawingsRef.current.filter(d => d.space === spaceRef.current)
    if (!here.length) return
    remember()
    setDrawings(drawingsRef.current.filter(d => d.space !== spaceRef.current))
    persist()
    toast(`Cleared ${here.length === 1 ? 'the drawing' : `${here.length} drawings`} on this board`, { label: 'Undo', run: undoThis() })
  }, [remember, persist, setDrawings, toast])

  const addLink = useCallback(
    (from: string, to: string, data: LinkData = {}) => {
      // (a card added a moment ago may not be in React Flow's store yet; an arrow to a card that never arrives is
      // dropped when the board is saved)
      if (from === to) return undefined
      const same = rf.getEdges().find(e => (e.source === from && e.target === to) || (e.source === to && e.target === from))
      if (same) return same.id
      track('board.arrow')
      remember()
      const id = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      rf.setEdges(es => [...es, toEdge({ id, from, to, ...data })])
      persist()
      return id
    },
    [rf, remember, persist],
  )

  const setCaption = useCallback(
    (id: string, caption: Caption | null) => {
      const n = rf.getNode(id)
      if (!n) return
      const text = caption?.text.trim() ?? ''
      // the same words and pin as now: nothing to undo
      if ((n.data.caption?.text ?? '') === text && !!n.data.caption?.pin === !!caption?.pin && (n.data.caption?.by ?? '') === (caption?.by ?? '')) return
      remember()
      rf.setNodes(ns =>
        ns.map(x => {
          if (x.id !== id) return x
          const { caption: _was, ...data } = x.data
          return { ...x, data: caption && text ? { ...data, caption: { text, ...(caption.pin ? { pin: true } : {}), ...(caption.by ? { by: caption.by } : {}) } } : data }
        }),
      )
      persist()
    },
    [rf, remember, persist],
  )
  const setShape = useCallback(
    (id: string, change: Partial<ShapeData>) => {
      const n = rf.getNode(id)
      if (!n?.data.shape) return
      remember()
      rf.setNodes(ns => ns.map(x => (x.id === id && x.data.shape ? { ...x, data: { ...x.data, shape: { ...x.data.shape, ...change } } } : x)))
      persist()
    },
    [rf, remember, persist],
  )
  const addDiagram = useCallback(
    (cards: BoardCard[], links: BoardLink[], space?: string) => {
      if (!cards.length) return
      remember()
      const to = space ?? spaceRef.current
      const here = to === 'main' ? {} : { space: to }
      const away = to !== spaceRef.current
      const made = cards.map(c => ({ ...toNode({ ...c, ...here }), selected: false, ...(away ? { hidden: true } : {}), data: { ...toNode({ ...c, ...here }).data, born: Date.now() } }))
      rf.setNodes(ns => [...ns.map(n => (n.selected ? { ...n, selected: false } : n)), ...made])
      rf.setEdges(es => [...es, ...links.map(toEdge)])
      persist()
    },
    [rf, remember, persist],
  )
  const addSectionAway = useCallback(
    (to: string, ids: string[], title?: string) => {
      if (to === spaceRef.current) return undefined
      const all = rf.getNodes() as CardNode[]
      const there = (n: CardNode) => spaceOf(n) === to && !n.data.inside && !n.data.tucked
      const named = all.filter(n => ids.includes(n.id) && there(n))
      if (!named.length) return undefined
      // the pieces: a diagram drawn at once goes whole, as drawn; any other card by itself
      const tags = new Set(named.map(n => n.data.diagram).filter(Boolean))
      const members = [...new Map([...named, ...all.filter(n => there(n) && n.data.diagram && tags.has(n.data.diagram))].map(n => [n.id, n])).values()]
      const pieces: CardNode[][] = []
      const byTag = new Map<string, CardNode[]>()
      for (const n of members) {
        const t = typeof n.data.diagram === 'string' ? n.data.diagram : ''
        if (!t) pieces.push([n])
        else if (byTag.has(t)) byTag.get(t)!.push(n)
        else {
          byTag.set(t, [n])
          pieces.push(byTag.get(t)!)
        }
      }
      const around = (p: CardNode[]) => {
        const bs = p.map(boxOf)
        const x = Math.min(...bs.map(r => r.x))
        const y = Math.min(...bs.map(r => r.y))
        return { x, y, w: Math.max(...bs.map(r => r.x + r.w)) - x, h: Math.max(...bs.map(r => r.y + r.h)) - y }
      }
      const box = new Map(pieces.map(p => [p, around(p)]))
      // in the order they're read (rows, then left to right), packed in rows
      pieces.sort((a, b) => {
        const A = box.get(a)!
        const B = box.get(b)!
        return Math.abs(A.y - B.y) > Math.min(A.h, B.h) / 2 ? A.y - B.y : A.x - B.x
      })
      const PAD = 40
      const GAP = 28
      const rowW = Math.max(1400, ...pieces.map(p => box.get(p)!.w))
      const at = new Map<CardNode[], { x: number; y: number }>()
      let x = 0
      let y = 0
      let rowH = 0
      let W = 0
      for (const p of pieces) {
        const b = box.get(p)!
        if (x > 0 && x + b.w > rowW) {
          x = 0
          y += rowH + GAP
          rowH = 0
        }
        at.set(p, { x, y })
        W = Math.max(W, x + b.w)
        x += b.w + GAP
        rowH = Math.max(rowH, b.h)
      }
      const size = { w: W + PAD * 2, h: y + rowH + PAD * 2 }
      const first = around(members)
      const mine = new Set(members.map(n => n.id))
      // (its title stands above it: room kept for that too)
      const spot = freeSpot({ x: first.x - PAD, y: first.y - PAD - 40 }, { w: size.w, h: size.h + 40 }, all.filter(n => there(n) && !mine.has(n.id)))
      const sx = Math.round(spot.x)
      const sy = Math.round(spot.y + 40)
      const moved = new Map<string, { x: number; y: number }>()
      for (const p of pieces) {
        const b = box.get(p)!
        const o = at.get(p)!
        for (const n of p) moved.set(n.id, { x: Math.round(sx + PAD + o.x + n.position.x - b.x), y: Math.round(sy + PAD + o.y + n.position.y - b.y) })
      }
      remember()
      const id = `section-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const here = to === 'main' ? {} : { space: to }
      const t = title?.trim()
      rf.setNodes(ns => [
        { id, type: 'section', position: { x: sx, y: sy }, width: Math.round(size.w), height: Math.round(size.h), zIndex: SECTION_Z, dragHandle: '.card-drag', hidden: true, data: { ref: id, born: Date.now(), ...(t ? { title: t } : {}), ...here } },
        ...ns.map(n => (moved.has(n.id) ? { ...n, position: moved.get(n.id)! } : n)),
      ])
      persist()
      return id
    },
    [rf, remember, persist],
  )
  const addShape = useCallback(
    (where?: { x: number; y: number; w: number; h: number } | { at: { x: number; y: number } }, shape: Partial<ShapeData> = {}, erase: string[] = []) => {
      track('board.shape')
      remember()
      const spot = !where ? { at: rf.screenToFlowPosition({ x: innerWidth / 2, y: innerHeight / 2 }) } : where
      const box = 'at' in spot ? { x: spot.at.x - 100, y: spot.at.y - 50, w: 200, h: 100 } : spot
      const id = `shape-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const here = spaceRef.current === 'main' ? {} : { space: spaceRef.current }
      const data: CardData = { ref: id, born: Date.now(), sized: true, shape: { kind: 'rounded', text: '', ...shape }, ...here }
      rf.setNodes(ns => [
        ...ns.map(n => (n.selected ? { ...n, selected: false } : n)),
        { id, type: 'shape', position: { x: Math.round(box.x), y: Math.round(box.y) }, width: Math.max(24, Math.round(box.w)), height: Math.max(20, Math.round(box.h)), selected: true, dragHandle: '.card-drag', data },
      ])
      if (erase.length) setDrawings(drawingsRef.current.filter(d => !erase.includes(d.id)))
      persist()
      return id
    },
    [rf, remember, persist, setDrawings],
  )
  const setLink = useCallback(
    (id: string, change: Partial<LinkData> | 'reverse') => {
      remember()
      rf.setEdges(es =>
        es.map(e => {
          if (e.id !== id) return e
          if (change === 'reverse') {
            const { fromSide, toSide, ...d } = (e.data || {}) as LinkData
            return { ...e, source: e.target, target: e.source, data: { ...d, ...(toSide ? { fromSide: toSide } : {}), ...(fromSide ? { toSide: fromSide } : {}) } }
          }
          const data: LinkData = { ...(e.data as LinkData), ...change }
          for (const k of Object.keys(data) as (keyof LinkData)[]) if (data[k] === undefined || data[k] === '' || data[k] === false) delete data[k]
          return { ...e, data }
        }),
      )
      persist()
    },
    [rf, remember, persist],
  )

  const removeLink = useCallback(
    (id: string) => {
      remember()
      rf.setEdges(es => es.filter(e => e.id !== id))
      persist()
      toast('Arrow removed', { label: 'Undo', run: undoThis() })
    },
    [rf, remember, persist, toast],
  )

  /** Where a card put at `at` will go (its top-left, as addCard places it), for a placeholder shown meanwhile. */
  const pendingAt = (opts: PlaceOpts, kind: 'link' | 'picture', label = '') => {
    const at = opts.at ?? (opts.near ? undefined : rf.screenToFlowPosition({ x: innerWidth / 2, y: innerHeight / 2 }))
    if (!at) return () => {}
    const w = SIZES.item.w
    return pendingCard({ x: at.x - w / 2, y: at.y - 20, w, label, kind })
  }

  const showItem = useCallback(
    async (body: Record<string, unknown>, opts: PlaceOpts = {}) => {
      did('paste')
      // a link takes a moment to read: a card that's still filling in shows where it lands meanwhile
      const done = body.url ? pendingAt(opts, 'link', String(body.url).replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)) : () => {}
      try {
        const e = await post<ShownEntry & { folder?: string }>('/api/shown', body).finally(done)
        if (e.folder) return addCard('folder', e.folder, opts)
        // the list first, so the card has its name from the start (an agent naming it in its next step, a working
        // page's title, isn't told "File")
        await items.reload()
        const id = addCard('item', e.id, opts)
        if (e.readError) toast("Couldn't read that page here. It opens in the browser from its card")
        return id
      } catch (err: any) {
        toast(err.message)
        return undefined
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addCard, items, toast, clearToast],
  )

  const showImage = useCallback(
    async (file: File, opts: PlaceOpts = {}) => {
      did('paste')
      try {
        const data = await new Promise<string>((resolve, reject) => {
          const r = new FileReader()
          r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
          r.onerror = () => reject(new Error("Couldn't read that image"))
          r.readAsDataURL(file)
        })
        const name = file.name && !/^image\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name) ? file.name.replace(/\.[a-z0-9]+$/i, '') : undefined
        const done = pendingAt(opts, 'picture')
        const e = await post<ShownEntry>('/api/shown/image', { data, type: file.type, name }).finally(done)
        const id = addCard('item', e.id, opts)
        items.reload()
        return id
      } catch (err: any) {
        toast(err.message)
        return undefined
      }
    },
    [addCard, items, toast],
  )

  const newSticky = useCallback(
    async (text = '', opts: PlaceOpts = {}) => {
      try {
        const r = await post<{ path: string }>('/api/notes/new', { kind: 'sticky', text })
        did(text ? 'paste' : 'sticky')
        // (one made with words, a paste, is known by them at once: Claude can name it straight away)
        if (text) void notes.reload()
        return addCard('note', r.path, opts)
      } catch (err: any) {
        toast(err.message)
      }
    },
    [addCard, toast, notes.reload],
  )

  const saveLater = useCallback(
    async (body: { url?: string; path?: string; text?: string; title?: string }) => {
      try {
        await post<ShownEntry>('/api/later', body)
        items.reload()
        // the Later card isn't put on the board for a save (it came up over what you were doing): Show brings it, as
        // L and the dock's Later do
        const shown = rf.getNodes().some(n => n.type === 'later' && !n.hidden && spaceOf(n) === spaceRef.current)
        toast('Saved to Later', shown ? undefined : { label: 'Show', run: () => latestRef.current.addCard('later', 'later') })
        return true
      } catch (err: any) {
        toast(err.message)
        return false
      }
    },
    [addCard, items, rf, toast],
  )

  const setLater = useCallback(
    async (id: string, later: ShownEntry['later'] | null) => {
      if (later === 'done') track('later.done')
      try {
        await post(`/api/shown/${id}`, { later })
        items.reload()
      } catch (err: any) {
        toast(err.message)
      }
    },
    [items, toast],
  )

  const setStarred = useCallback(
    async (id: string, starred: boolean) => {
      if (starred) track('later.star')
      try {
        await post(`/api/shown/${id}`, { starred })
        items.reload()
      } catch (err: any) {
        toast(err.message)
      }
    },
    [items, toast],
  )

  const setLaterText = useCallback(
    async (id: string, text: string) => {
      try {
        await post(`/api/shown/${id}`, { text })
        items.reload()
        return true
      } catch (err: any) {
        toast(err.message)
        return false
      }
    },
    [items, toast],
  )

  // ---- focus and tidy ----------------------------------------------------------------------------------------
  // The layout before Focus is kept in memory and in this browser's storage, so a reload mid-focus can still put
  // everything back.
  type Snap = Record<string, { x: number; y: number; w: number; h: number; folded: boolean; openH?: number }>
  const FOCUS_KEY = 'cockpit.focus'
  type FocusState = { focus: string | string[]; cards: Snap; beside?: string[] }
  const focusSaved = useRef<FocusState | null>(
    (() => {
      try {
        return JSON.parse(localStorage.getItem(FOCUS_KEY) || 'null')
      } catch {
        return null
      }
    })(),
  )
  focusSavedRef.current = focusSaved.current
  const [focusOn, setFocusOn] = useState(focusSaved.current)
  const focusing = !!focusOn
  const putAside = useMemo(() => (focusOn ? new Set(Object.keys(focusOn.cards).filter(id => ![focusOn.focus, focusOn.beside ?? []].flat().includes(id))) : null), [focusOn])
  // Focus is off, or on with what it put away (saved here, in this browser, so a reload keeps it): one writer for all of
  // it. What was changed in Focus stays in the Undo history when it ends, with every card where it was before Focus (an
  // Undo afterwards takes back that change, and never puts cards where Focus had them).
  const stepAtFocus = useRef<number | null>(focusSaved.current ? 0 : null)
  const setFocus = (next: FocusState | null) => {
    const was = focusSaved.current
    focusSaved.current = next
    focusSavedRef.current = next
    try {
      if (next) localStorage.setItem(FOCUS_KEY, JSON.stringify(next))
      else localStorage.removeItem(FOCUS_KEY)
    } catch {
      // only in memory
    }
    if (next) stepAtFocus.current ??= stepNo.current
    else {
      const from = stepAtFocus.current
      if (was && from !== null) past.current = past.current.map(s => (s.n > from ? { ...s, cards: s.cards.map(c => asBeforeFocus(c, was)) } : s))
      stepAtFocus.current = null
      future.current = []
    }
    setFocusOn(next)
  }
  /** A card of a step kept in Focus, where and as it was before Focus (what exitFocus does to the board's own cards). */
  const asBeforeFocus = (c: BoardCard, saved: FocusState): BoardCard => {
    const s = saved.cards[c.id]
    if (!s) return c
    const at = { ...c, x: Math.round(s.x), y: Math.round(s.y) }
    if ([saved.focus].flat().includes(c.id)) return at
    const { folded: _f, ...open } = at
    return { ...open, w: Math.round(s.w), h: Math.round(s.folded ? (s.openH ?? c.h) : s.h), ...(s.folded ? { folded: true } : {}) }
  }
  /** A change that would move what Focus put away, asked for in Focus: Focus ends first (everything back where it
   * was), and the change runs once the board has settled (two frames: the cards' places, then Focus's fit). True when
   * it was put off that way. (Claude's acts check board.focusing themselves and ask it to bringBack() first.) */
  const leaveFocusFirst = (run: (b: BoardActions) => unknown) => {
    if (!focusSaved.current) return false
    latestRef.current.exitFocus()
    requestAnimationFrame(() => requestAnimationFrame(() => void run(latestRef.current)))
    return true
  }
  const sizeOf = (n: CardNode) => ({ w: n.width ?? n.measured?.width ?? SIZES[n.type as CardType].w, h: n.height ?? n.measured?.height ?? SIZES[n.type as CardType].h })

  /** Focus off: everything back where it was. Nothing happens when it's already off. */
  const exitFocus = useCallback(
    () => {
      const saved = focusSaved.current
      if (saved) {
        const focused = [saved.focus].flat()
        rf.setNodes(ns =>
          ns.map(n => {
            const s = saved.cards[n.id]
            if (!s) return n
            const { folded, openH, ...data } = n.data
            const moved = { ...n, position: { x: s.x, y: s.y } }
            if (focused.includes(n.id)) return moved // a focused card keeps any resizing done while focused
            if (s.folded) return { ...moved, width: s.w, height: foldedH(n.type, n.data.ref), data: { ...data, folded: true, openH: s.openH } }
            // a card as tall as its content stays that way (a fixed height would cut it off)
            return { ...moved, width: s.w, height: fitsContent({ type: n.type, data }) ? undefined : s.h, data }
          }),
        )
        setFocus(null)
        glide()
        persist()
        requestAnimationFrame(() => rf.fitView({ duration: 320, padding: CLEAR_OF_CONTROLS, maxZoom: 1 }))
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, glide],
  )
  /** Focus on: the cards named (or the selection) side by side, every other card put aside out of sight where it is.
   * Nothing happens when it's already on (exitFocus first to change what's in focus). */
  const enterFocus = useCallback(
    (id?: string | string[]) => {
      if (focusSaved.current) return
      // which cards: the ones named; or, from a card's menu with several selected, all of those; or the selection
      const picked = rf.getNodes().filter(n => n.selected && !n.hidden)
      const ids = Array.isArray(id) ? id : id ? (picked.length > 1 && picked.some(n => n.id === id) ? picked.map(n => n.id) : [id]) : picked.map(n => n.id)
      const targets = ids.map(i => rf.getNode(i)).filter((n): n is CardNode => !!n && !n.hidden)
      if (!targets.length) return toast('Select a card first')
      // a tour playing ends (its other stops would be cards put aside); its card keeps the place
      if (tourNow() && !tourNow()!.offered) endTour()
      // side by side, left to right as they are on the board (or in the order named), from the first one's place
      if (!Array.isArray(id)) targets.sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y)
      const target = targets[0]
      const nodes = rf.getNodes().filter(n => !n.hidden)
      const cards: Snap = Object.fromEntries(
        nodes.map(n => [n.id, { x: n.position.x, y: n.position.y, ...sizeOf(n), folded: !!n.data.folded, ...(n.data.openH ? { openH: n.data.openH } : {}) }]),
      )
      setFocus({ focus: targets.length > 1 ? targets.map(n => n.id) : target.id, cards })
      // the focused cards in a row, tops lined up, a gap between them
      const row = new Map<string, { x: number; y: number }>()
      let x = target.position.x
      for (const n of targets) {
        row.set(n.id, { x, y: target.position.y })
        x += sizeOf(n).w + 32
      }
      glide()
      rf.setNodes(ns =>
        ns.map(n =>
          row.has(n.id) ? { ...foldNode(n, false), position: row.get(n.id)!, selected: true } : n.hidden ? n : { ...n, selected: false },
        ),
      )
      persist()
      requestAnimationFrame(() => rf.fitView({ nodes: targets.map(n => ({ id: n.id })), duration: 320, padding: CLEAR_OF_CONTROLS, maxZoom: 1 }))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, toast, glide],
  )
  /** What Focus put aside (for its Put aside list). */
  const focusAside = useCallback(
    (nodes?: CardNode[]) => (focusSaved.current ? asideEntries(nodes ?? rf.getNodes(), focusSaved.current.beside ?? [], cardName, focusSaved.current.cards) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf],
  )
  /** In Focus: a card put aside (a diagram whole) comes beside the cards in focus, open; again, it goes back aside. */
  const takeOutOf = useCallback(
    (id: string, outerId: string) => {
      const all = rf.getNodes() as CardNode[]
      const g = all.find(n => n.id === id)
      const outer = all.find(n => n.id === outerId)
      if (!g || !outer) return
      const moving = new Set([g.id, ...contentsOf(g, all).map(n => n.id), ...heldBy(g.id, all).map(n => n.id)])
      const gb = boxOf(g)
      const ob = boxOf(outer)
      const others = all.filter(n => !n.hidden && !moving.has(n.id) && spaceOf(n) === spaceOf(g))
      // (its title stands 40 above it: room kept)
      const spot = freeSpot({ x: ob.x + ob.w + 60, y: gb.y - 40 }, { w: gb.w, h: gb.h + 40 }, others)
      const dx = spot.x - gb.x
      const dy = spot.y + 40 - gb.y
      remember()
      rf.setNodes(ns => ns.map(n => (moving.has(n.id) ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)))
      persist()
      requestAnimationFrame(() => rf.fitView({ nodes: [{ id: outerId }, { id }], duration: 320, padding: 0.15, maxZoom: 1 }))
    },
    [rf, remember, persist],
  )
  const bringBeside = useCallback(
    (id: string) => {
      const saved = focusSaved.current
      if (!saved) return
      const entry = asideEntries(rf.getNodes(), saved.beside ?? [], cardName, saved.cards).find(e => e.ids.includes(id))
      if (!entry) return
      const ids = new Set(entry.ids)
      const beside = saved.beside ?? []
      if (entry.beside) {
        // back aside: as it was when Focus began, out of sight
        rf.setNodes(ns =>
          ns.map(n => {
            const s = saved.cards[n.id]
            if (!ids.has(n.id) || !s) return n
            const { folded, openH, ...data } = n.data
            const was = { ...n, position: { x: s.x, y: s.y }, selected: false }
            if (s.folded) return { ...was, width: s.w, height: foldedH(n.type, n.data.ref), data: { ...data, folded: true, openH: s.openH } }
            return { ...was, width: s.w, height: fitsContent({ type: n.type, data }) ? undefined : s.h, data }
          }),
        )
        setFocus({ ...saved, beside: beside.filter(b => !ids.has(b)) })
      } else {
        // to the right of the cards in focus and any already brought, tops lined up with the first in focus
        const lead = rf.getNode([saved.focus].flat()[0])
        if (!lead) return
        const showing = [...[saved.focus].flat(), ...beside].map(i => rf.getNode(i)).filter((n): n is CardNode => !!n)
        const right = Math.max(...showing.map(n => n.position.x + sizeOf(n).w)) + 32
        const pieces = rf.getNodes().filter(n => ids.has(n.id))
        const left = Math.min(...pieces.map(n => n.position.x))
        const top = Math.min(...pieces.map(n => n.position.y))
        const one = pieces.length === 1
        glide()
        rf.setNodes(ns =>
          ns.map(n => {
            if (!ids.has(n.id)) return n.selected ? { ...n, selected: false } : n
            const moved = { ...n, position: { x: right + n.position.x - left, y: lead.position.y + n.position.y - top }, selected: one }
            return one ? foldNode(moved, false) : moved
          }),
        )
        setFocus({ ...saved, beside: [...beside, ...entry.ids] })
        requestAnimationFrame(() => rf.fitView({ nodes: [...showing, ...pieces].map(n => ({ id: n.id })), duration: 320, padding: CLEAR_OF_CONTROLS, maxZoom: 1 }))
      }
      persist()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, glide],
  )
  const toggleFocus = useCallback((id?: string | string[]) => (focusSaved.current ? exitFocus() : enterFocus(id)), [exitFocus, enterFocus])
  toggleFocusRef.current = toggleFocus

  // the box round some cards
  const boundsOf = (ns: CardNode[]) => {
    const bs = ns.map(boxOf)
    const x = Math.min(...bs.map(b => b.x))
    const y = Math.min(...bs.map(b => b.y))
    return { x, y, w: Math.max(...bs.map(b => b.x + b.w)) - x, h: Math.max(...bs.map(b => b.y + b.h)) - y }
  }
  // cards as the pieces Tidy packs: one each, but the blocks of a diagram drawn at once together
  const piecesOf = (ns: CardNode[]) => {
    const groups = new Map<string, CardNode[]>()
    for (const n of ns) {
      const key = n.data.diagram ? `d:${n.data.diagram}` : n.id
      groups.set(key, [...(groups.get(key) || []), n])
    }
    return [...groups.values()].map(members => ({ members, box: { ...boundsOf(members), id: members[0].id } }))
  }

  // Tidy, the way design tools do it (Figma's Tidy up): nothing is resized and nothing zooms. Cards are packed from
  // the top-left of the screen as it is now, in the order they're read on the board, each at the highest spot it
  // fits; locked cards stay put and the rest flow around them. Undo puts everything back.
  const tidy = useCallback((opts: { only?: Set<string> } = {}) => {
    track('board.tidy')
    if (leaveFocusFirst(b => b.tidy(opts))) return
    const nodes = rf.getNodes().filter(n => !n.hidden)
    // sections, and the cards in them, stay as they are (someone arranged them); the rest flow around them
    const sections = nodes.filter(isSection)
    // (an agent tidying moves only the cards it can see: one the user keeps private stays where they put it, as an
    // obstacle the rest flow around. Moving it unseen left it alone far off once the agent took away its own cards)
    const kept = (n: CardNode) => !!n.data.locked || isSection(n) || sections.some(s => inSection(s, n)) || (!!opts.only && !opts.only.has(n.id))
    const free = nodes.filter(n => !kept(n))
    if (!free.length) return toast(nodes.length ? 'Every card is locked in place' : 'Nothing on the board yet')
    remember()
    const box = (n: CardNode) => ({ id: n.id, ...boxOf(n) })
    // a diagram drawn at once moves as one piece, its blocks keeping their places
    const pieces = piecesOf(free)
    const { zoom } = rf.getViewport()
    const margin = 28
    const topLeft = rf.screenToFlowPosition({ x: margin, y: margin })
    const spots = pack(pieces.map(p => p.box), nodes.filter(kept).map(box), { x: topLeft.x, y: topLeft.y, w: (innerWidth - margin * 2) / zoom }, prefsRef.current.tidyGap)
    const moveBy = new Map<string, { dx: number; dy: number }>()
    for (const p of pieces) {
      const to = spots.get(p.box.id)
      if (to) for (const m of p.members) moveBy.set(m.id, { dx: to.x - p.box.x, dy: to.y - p.box.y })
    }
    glide()
    rf.setNodes(ns => ns.map(n => (moveBy.has(n.id) ? { ...n, position: { x: n.position.x + moveBy.get(n.id)!.dx, y: n.position.y + moveBy.get(n.id)!.dy } } : n)))
    persist()
    toast('Tidied', { label: 'Undo', run: undoThis() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rf, persist, toast, remember, glide])

  // Bring together: everything in this space, however far apart, packed close (a gap between each) into a block shaped
  // like the screen, then shown whole. Unlike Tidy, a section moves too, as one piece with what's in it (a folded one
  // with the cards it holds); a card or section with something locked stays where it is. Undo puts everything back.
  const bringTogether = useCallback(() => {
    track('board.together')
    if (leaveFocusFirst(b => b.bringTogether())) return
    const all = rf.getNodes()
    const nodes = all.filter(n => !n.hidden)
    if (!nodes.length) return toast('Nothing on the board yet')
    // the pieces: each outermost section with all it holds, and each card in no section
    const pieces: { id: string; members: CardNode[] }[] = []
    const drawn = new Map<string, { id: string; members: CardNode[] }>()
    for (const n of nodes) {
      if (sectionOf(n, nodes)) continue
      // (a diagram drawn at once is one piece, its sections and all)
      const d = n.data.diagram
      const members = isSection(n) ? [n, ...contentsOf(n, nodes), ...heldBy(n.id, all)] : [n]
      if (d && drawn.has(d)) {
        const piece = drawn.get(d)!
        piece.members = [...new Map([...piece.members, ...members].map(m => [m.id, m])).values()]
        continue
      }
      const piece = { id: n.id, members: [...new Map(members.map(m => [m.id, m])).values()] }
      if (d) drawn.set(d, piece)
      pieces.push(piece)
    }
    // (a section's box is its own, what it holds lies inside it; a diagram's is round all its blocks)
    const box = (p: { id: string; members: CardNode[] }) => {
      const head = p.members[0]
      return isSection(head) && !head.data.diagram ? { id: p.id, ...boxOf(head) } : { ...boundsOf(p.members), id: p.id }
    }
    const fixed = pieces.filter(p => p.members.some(m => m.data.locked))
    const free = pieces.filter(p => !fixed.includes(p))
    if (!free.length) return toast('Every card is locked in place')
    const gap = prefsRef.current.tidyGap
    const boxes = free.map(box)
    // a block about the screen's shape: as wide as the cards' total area would make it, never narrower than the widest
    const area = boxes.reduce((a, b) => a + (b.w + gap) * (b.h + gap), 0)
    const width = Math.max(...boxes.map(b => b.w), Math.sqrt(area * (innerWidth / Math.max(1, innerHeight))))
    const all0 = [...boxes, ...fixed.map(box)]
    const spots = pack(boxes, fixed.map(box), { x: Math.min(...all0.map(b => b.x)), y: Math.min(...all0.map(b => b.y)), w: width }, gap)
    const moveBy = new Map<string, { dx: number; dy: number }>()
    for (const p of free) {
      const to = spots.get(p.id)
      if (!to) continue
      const dx = to.x - box(p).x
      const dy = to.y - box(p).y
      if (dx || dy) for (const m of p.members) moveBy.set(m.id, { dx, dy })
    }
    if (!moveBy.size) {
      rf.fitView({ duration: 320, padding: CLEAR_OF_CONTROLS, maxZoom: 1 })
      return toast('Already together')
    }
    remember()
    glide()
    rf.setNodes(ns => ns.map(n => (moveBy.has(n.id) ? { ...n, position: { x: n.position.x + moveBy.get(n.id)!.dx, y: n.position.y + moveBy.get(n.id)!.dy } } : n)))
    persist()
    setTimeout(() => rf.fitView({ nodes: rf.getNodes().filter(n => !n.hidden).map(n => ({ id: n.id })), duration: 360, padding: CLEAR_OF_CONTROLS, maxZoom: 1 }), 480)
    toast('Brought together', { label: 'Undo', run: undoThis() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rf, persist, toast, remember, glide])

  // Line up: the chosen cards side by side, tops in a row (rows about the screen's width when there are many), in the
  // order they're read on the board, from where the first of them is. Unlike Side by side (focus) it stays, and
  // nothing else is folded away: the other cards stay put and the row goes round them. Undo puts them back.
  const lineUp = useCallback(
    (ids?: string[]) => {
      track('board.lineup')
      if (leaveFocusFirst(b => b.lineUp(ids))) return
      const visible = rf.getNodes().filter(n => !n.hidden)
      const chosen = (ids ? visible.filter(n => ids.includes(n.id)) : visible.filter(n => n.selected)).filter(n => !isSection(n) && !n.data.locked)
      if (chosen.length < 2) return toast('Select two or more cards first: Shift+click them, or drag a box round them')
      // read as on a page: rows top to bottom (cards within 120 of each other's top are one row), left to right in each
      chosen.sort((a, b) => (Math.abs(a.position.y - b.position.y) < 120 ? a.position.x - b.position.x : a.position.y - b.position.y))
      const mine = new Set(chosen.map(n => n.id))
      const box = (n: CardNode) => ({ id: n.id, ...boxOf(n) })
      const boxes = chosen.map(box)
      // in the way: every other card, and a section none of them is in (they may be lined up inside their own)
      const fixed = visible.filter(n => !mine.has(n.id) && (!isSection(n) || !chosen.some(c => inSection(n, c)))).map(box)
      const gap = prefsRef.current.tidyGap
      const { zoom } = rf.getViewport()
      const width = Math.max(...boxes.map(b => b.w), (innerWidth - 120) / zoom)
      const spots = pack(boxes, fixed, { x: Math.min(...boxes.map(b => b.x)), y: Math.min(...boxes.map(b => b.y)), w: width }, gap)
      remember()
      glide()
      rf.setNodes(ns => ns.map(n => (spots.has(n.id) ? { ...n, position: fromFootprint(spots.get(n.id)!, n) } : n)))
      persist()
      setTimeout(() => rf.fitView({ nodes: chosen.map(n => ({ id: n.id })), duration: 360, padding: CLEAR_OF_CONTROLS, maxZoom: 1 }), 420)
      toast(`Lined up ${chosen.length} cards`, { label: 'Undo', run: undoThis() })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, toast, remember, glide],
  )

  // ---- comments -------------------------------------------------------------------------------------------------
  const commentsData = useData(() => get<{ cards: Record<string, CardComment[]> }>('/api/comments'), [], { refreshOn: ['comments'] })
  const addComment = useCallback(
    async (card: string, text: string, by: 'you' | 'Claude' = 'you', opts: { toClaude?: boolean; quote?: string } = {}) => {
      try {
        await post('/api/comments', { card, text, by, ...(opts.toClaude ? { toClaude: true } : {}), ...(opts.quote ? { quote: opts.quote } : {}) })
        commentsData.reload()
      } catch (err: any) {
        toast(err.message)
        throw err
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toast],
  )
  const editComment = useCallback(
    async (id: string, text: string) => {
      try {
        await post(`/api/comments/${id}/edit`, { text })
        commentsData.reload()
      } catch (err: any) {
        toast(err.message)
        throw err
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toast],
  )
  const removeComment = useCallback(
    async (id: string) => {
      try {
        await post(`/api/comments/${id}/remove`)
        const back = () =>
          void post(`/api/comments/${id}/restore`).then(
            () => commentsData.reload(),
            (err: any) => toast(err.message),
          )
        toast('Comment deleted', { label: 'Undo', run: back, ms: 10_000 })
      } catch (err: any) {
        toast(err.message)
      }
      commentsData.reload()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toast],
  )

  // ---- spaces ---------------------------------------------------------------------------------------------------
  const viewFrame = useRef(0)
  // Boards of their own. Cards of other spaces stay on the board, hidden; each space keeps where its view was.
  const switchSpace = useCallback(
    (id: string) => {
      if (id === spaceRef.current) return true
      const target = spacesRef.current.find(x => x.id === id)
      if (!target) return false
      if (leaveFocusFirst(b => b.switchSpace(id))) return true
      const viewport = rf.getViewport()
      const seen = Date.now()
      setSpaces(spacesRef.current.map(x => (x.id === spaceRef.current ? { ...x, viewport, seen } : x.id === id ? { ...x, seen } : x)))
      setSpace(id)
      setPicked([])
      rf.setNodes(ns => ns.map(n => ({ ...n, hidden: offBoard({ space: spaceOf(n), tucked: n.data.tucked, inside: n.data.inside }, id), selected: false })))
      // (two switches in a row: only the last one's view is put back)
      cancelAnimationFrame(viewFrame.current)
      // the view is set now, not at the next frame: in a window in the background Edge draws no frames, so a card an
      // agent made just after (placed in the middle of the view) went by the old board's view, then the frame came
      // when the user looked and put the new board's view far from it. Only fitting the cards in waits for them to show.
      if (target.viewport) rf.setViewport(target.viewport)
      else if (!rf.getNodes().some(n => spaceOf(n) === id)) rf.setViewport({ x: 0, y: 0, zoom: 1 })
      else viewFrame.current = requestAnimationFrame(() => rf.fitView({ padding: CLEAR_OF_CONTROLS, maxZoom: 1 }))
      persist()
      toast(target.name)
      return true
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, toast],
  )

  /** Puts a removal back from Recently removed: on its board where it was (beside what is there now if its place has
   * been taken), as it was. One Undo takes it off again. Says what happened (for Claude's bringBack too). */
  const restoreRemoved = useCallback(
    async (id: string): Promise<string> => {
      if (focusSaved.current) return new Promise<string>(done => leaveFocusFirst(b => b.restoreRemoved(id).then(done)))
      let e: { label: string; at: number; space: string; cards: BoardCard[]; links: BoardLink[] }
      try {
        e = await get(`/api/removed/${encodeURIComponent(id)}`)
      } catch (err) {
        toast((err as Error).message)
        return (err as Error).message
      }
      const there = new Set(rf.getNodes().map(n => n.id))
      let cards = e.cards.filter(c => !there.has(c.id))
      if (!cards.length) {
        post(`/api/removed/${encodeURIComponent(id)}/drop`, {}).catch(() => {})
        toast('Already back on the board')
        return 'Already back on the board.'
      }
      // its board, if that is still there; else the one shown
      const to = spacesRef.current.some(x => x.id === e.space) ? e.space : spaceRef.current
      if (to !== spaceRef.current && !switchSpace(to)) return 'Could not open its board.'
      // (a card held by a folded or put-away group coming back with it stays held; held by one that isn't, let go)
      const coming = new Set(cards.map(c => c.id))
      cards = cards.map(c => {
        const { space: _s, inside, ...rest } = c
        return { ...rest, ...(to !== 'main' ? { space: to } : {}), ...(inside && coming.has(inside) ? { inside } : {}) }
      })
      // where it was, unless that place has been taken since: then beside what is there now, the same shape
      const box = (c: { x: number; y: number; w: number; h: number }) => ({ x: c.x, y: c.y, w: c.w, h: c.h })
      const span = (list: { x: number; y: number; w: number; h: number }[]) => {
        const x = Math.min(...list.map(b => b.x))
        const y = Math.min(...list.map(b => b.y))
        return { x, y, w: Math.max(...list.map(b => b.x + b.w)) - x, h: Math.max(...list.map(b => b.y + b.h)) - y }
      }
      const mine = span(cards.map(box))
      const others = rf.getNodes().filter(n => spaceOf(n) === to && !n.hidden).map(n => ({ x: n.position.x, ...sizeOf(n), y: n.position.y }))
      const hits = (a: typeof mine, b: typeof mine) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
      let dx = 0
      let dy = 0
      if (e.space !== to) {
        // (its board is gone: into the middle of the one shown)
        const v = rf.getViewport()
        const el = document.querySelector('.react-flow')
        const mid = { x: ((el?.clientWidth ?? 1200) / 2 - v.x) / v.zoom, y: ((el?.clientHeight ?? 800) / 2 - v.y) / v.zoom }
        dx = Math.round(mid.x - (mine.x + mine.w / 2))
        dy = Math.round(mid.y - (mine.y + mine.h / 2))
      }
      const moved = { ...mine, x: mine.x + dx, y: mine.y + dy }
      if (others.some(o => hits(moved, o))) {
        const all = span(others)
        dx = Math.round(all.x + all.w + 80 - mine.x)
        dy = Math.round(all.y - mine.y)
      }
      cards = cards.map(c => ({ ...c, x: c.x + dx, y: c.y + dy }))
      remember()
      const back = new Set([...there, ...cards.map(c => c.id)])
      const edgeIds = new Set(rf.getEdges().map(x => x.id))
      const links = e.links.filter(l => back.has(l.from) && back.has(l.to) && !edgeIds.has(l.id))
      rf.setNodes(ns => [...ns.map(n => (n.selected ? { ...n, selected: false } : n)), ...cards.map(c => ({ ...toNode(c), hidden: offBoard(c, to) }))])
      if (links.length) rf.setEdges(es => [...es, ...links.map(toEdge)])
      persist()
      post(`/api/removed/${encodeURIComponent(id)}/drop`, {}).catch(() => {})
      const shown = cards.filter(c => !offBoard(c, to)).map(c => ({ id: c.id }))
      if (shown.length) setTimeout(() => rf.fitView({ nodes: shown, duration: 320, padding: 0.2, maxZoom: 1, minZoom: Math.min(rf.getZoom(), 1) }), 60)
      const when = ago(e.at)
      toast(`Back as it was: ${e.label} (removed ${when})`, { label: 'Undo', run: undoThis() })
      return `Brought back ${e.label}, as it was (removed ${when}).`
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, remember, toast, switchSpace],
  )

  const newSpace = useCallback(
    (name?: string, opts: { cloud?: boolean } = {}) => {
      const list = spacesRef.current
      if (list.length >= 20) {
        toast('20 boards is the most')
        return spaceRef.current
      }
      const label = (name || '').trim().slice(0, 40) || `Board ${list.length + 1}`
      const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'space'
      let id = base
      for (let i = 2; list.some(x => x.id === id) || id === 'main'; i++) id = `${base}-${i}`
      // (in Focus: Focus ends, then the board is made; it gets the same name and id, as nothing else changed)
      if (leaveFocusFirst(b => b.newSpace(name, opts))) return id
      const made: Space = { id, name: label, ...(opts.cloud ? { cloud: true } : {}) }
      // (made by the person it isn't an Undo step: Undo of something before it leaves it there. An agent's is, so "Undo
      // what Claude did" takes it away)
      if (agentActing()) remember()
      else rebaseSteps({ spaces: withoutViews(list) }, { spaces: withoutViews([...list, made]) })
      setSpaces([...list, made])
      switchSpace(id)
      return id
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [switchSpace, toast],
  )

  /** Back to a card by what it shows (the + box's Recent): on the board, it's shown, in its own space; taken off, it
   * comes back here. */
  const openCard = useCallback(
    (type: CardType, ref: string) => {
      const n = rf.getNodes().find(x => x.type === type && x.data.ref === ref)
      if (n && spaceOf(n) !== spaceRef.current && !switchSpace(spaceOf(n))) return
      addCard(type, ref)
    },
    [rf, switchSpace, addCard],
  )

  const goToCard = useCallback(
    (id: string) => {
      const n = rf.getNode(id)
      if (!n || (spaceOf(n) !== spaceRef.current && !switchSpace(spaceOf(n)))) return
      if (n.data.tucked || n.data.inside) untuck(id)
      else focus(id)
    },
    [rf, switchSpace, untuck, focus],
  )

  const renameSpace = useCallback(
    (id: string, name: string) => {
      const label = name.trim().slice(0, 40)
      if (!label) return
      setSpaces(spacesRef.current.map(x => (x.id === id ? { ...x, name: label } : x)))
      persist()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [persist],
  )

  // A copy of a space, to start the next one from: its stickies, tables, study decks and charts are copied (files of
  // their own, so changing the copy leaves the first as it was), with its sections, shapes, arrows and drawings, in
  // the same places. A card showing a file, a note, a folder or a link stays where it is: a thing shows once on the board.
  const duplicateCards = useCallback(
    async (ids: string[], opts: { inPlace?: boolean } = {}) => {
      const cards = ids.map(id => rf.getNode(id) as CardNode | undefined).filter((n): n is CardNode => !!n && !n.hidden && !isSection(n))
      const stamp = Date.now().toString(36)
      const made: CardNode[] = []
      let skipped = 0
      try {
        const titles = cards.some(n => n.type === 'note') ? new Map((await get<NotesList>('/api/notes')).notes.map(x => [x.path, x.given] as const)) : new Map<string, string>()
        for (const [i, n] of cards.entries()) {
          const id = `${n.type}-${stamp}-${i}${Math.random().toString(36).slice(2, 5)}`
          let ref = ''
          if (n.data.ref === n.id) ref = id // a shape: the card is all there is
          else if (n.type === 'note' && n.data.ref.startsWith('stickies/')) {
            const { text } = await get<{ text: string }>(`/api/notes/file?p=${encodeURIComponent(n.data.ref)}`)
            ref = (await post<{ path: string }>('/api/notes/new', { kind: 'sticky', text })).path
            if (titles.get(n.data.ref)) await post('/api/notes/title', { path: ref, title: `${titles.get(n.data.ref)} copy` })
          } else if (n.type === 'table') {
            const t = await get<{ title: string; rows: string[][]; meta?: unknown }>(`/api/tables?p=${encodeURIComponent(n.data.ref)}`)
            ref = (await post<{ path: string }>('/api/tables/new', { title: `${t.title} copy`, rows: t.rows })).path
            if (t.meta) await put('/api/tables', { path: ref, rows: t.rows, meta: t.meta })
          } else if (n.type === 'study') {
            const d = await get<{ title: string; cards: unknown[] }>(`/api/study?p=${encodeURIComponent(n.data.ref)}`)
            ref = (await post<{ path: string }>('/api/study/new', { title: `${d.title} copy`, cards: d.cards })).path
          } else {
            skipped++
            continue
          }
          const w = n.measured?.width ?? n.width ?? SIZES.item.w
          const { pulse: _p, born: _b, inside: _i, madeBy: _m, agents: _a, tour: _t, diagram: _d, ...data } = n.data
          made.push({ ...n, id, selected: !opts.inPlace, dragging: false, position: opts.inPlace ? n.position : { x: n.position.x + w + 24, y: n.position.y }, data: { ...data, ref, born: Date.now() } })
        }
      } catch (err: any) {
        toast(err?.message || "Couldn't copy it")
        return []
      }
      if (!made.length) {
        toast(skipped ? 'A file, page or note shows once on the board: nothing to copy' : 'Select a card to copy')
        return []
      }
      remember()
      rf.setNodes(ns => [...(opts.inPlace ? ns : ns.map(n => (n.selected ? { ...n, selected: false } : n))), ...made])
      persist()
      if (!opts.inPlace) toast(made.length === 1 ? 'Copied beside it' : `${made.length} copied beside them`, { label: 'Undo', run: undoThis() })
      if (skipped) toast(`${made.length} copied; a file, page or note shows once, so ${skipped === 1 ? "it wasn't" : "those weren't"}`)
      return made.map(n => n.id)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, remember, persist, toast],
  )

  const duplicateSpace = useCallback(
    async (id: string) => {
      const from = spacesRef.current.find(x => x.id === id)
      if (!from) return undefined
      if (focusSaved.current) return new Promise<string | undefined>(done => leaveFocusFirst(b => b.duplicateSpace(id).then(done)))
      if (spacesRef.current.length >= 20) return void toast('20 boards is the most')
      const cards = rf.getNodes().filter(n => spaceOf(n) === id)
      const stamp = Date.now().toString(36)
      const ids = new Map<string, string>()
      const refs = new Map<string, string>()
      let left = 0
      try {
        const titles = cards.some(n => n.type === 'note') ? new Map((await get<NotesList>('/api/notes')).notes.map(x => [x.path, x.given] as const)) : new Map<string, string>()
        for (const [i, n] of cards.entries()) {
          const newId = `${n.type}-${stamp}-${i}${Math.random().toString(36).slice(2, 5)}`
          const ref = n.data.ref
          if (ref === n.id) refs.set(ref, newId) // sections and shapes: the card is all there is
          else if (n.type === 'tour' || n.type === 'listen') refs.set(ref, `${n.type}:${newId}`) // a tour too (its stops follow the copies below)
          else if (n.type === 'note' && ref.startsWith('stickies/')) {
            const { text } = await get<{ text: string }>(`/api/notes/file?p=${encodeURIComponent(ref)}`)
            const made = await post<{ path: string }>('/api/notes/new', { kind: 'sticky', text })
            if (titles.get(ref)) await post('/api/notes/title', { path: made.path, title: titles.get(ref) })
            refs.set(ref, made.path)
          } else if (n.type === 'table') {
            const t = await get<{ title: string; rows: string[][]; meta?: unknown }>(`/api/tables?p=${encodeURIComponent(ref)}`)
            const made = await post<{ path: string }>('/api/tables/new', { title: t.title, rows: t.rows })
            if (t.meta) await put('/api/tables', { path: made.path, rows: t.rows, meta: t.meta })
            refs.set(ref, made.path)
          } else if (n.type === 'study') {
            const d = await get<{ title: string; cards: unknown[] }>(`/api/study?p=${encodeURIComponent(ref)}`)
            refs.set(ref, (await post<{ path: string }>('/api/study/new', { title: d.title, cards: d.cards })).path)
          } else if (n.type !== 'chart') {
            left++
            continue
          }
          ids.set(n.id, newId)
        }
      } catch (err: any) {
        return void toast(err?.message || "Couldn't copy the board")
      }
      // a chart follows the copy of its table; one on a table that wasn't copied stays behind
      for (const n of cards.filter(n => n.type === 'chart')) {
        const [path, rest] = [n.data.ref.slice(0, n.data.ref.indexOf('#')), n.data.ref.slice(n.data.ref.indexOf('#'))]
        if (refs.has(path)) refs.set(n.data.ref, refs.get(path)! + rest)
        else {
          ids.delete(n.id)
          left++
        }
      }
      const list = spacesRef.current
      const label = `${from.name} copy`.slice(0, 40)
      const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'space'
      let to = base
      for (let i = 2; list.some(x => x.id === to) || to === 'main'; i++) to = `${base}-${i}`
      remember() // (one Undo takes the copy away again)
      const viewport = from.id === spaceRef.current ? rf.getViewport() : from.viewport
      setSpaces([...list, { id: to, name: label, ...(viewport ? { viewport } : {}), ...(from.agents ? { agents: from.agents } : {}) }])
      const copies = cards
        .filter(n => ids.has(n.id))
        .map(n => {
          const inside = n.data.inside && ids.has(n.data.inside) ? ids.get(n.data.inside) : undefined
          const { pulse: _p, born: _b, inside: _i, ...data } = n.data
          // a tour's stops show the copies of its cards (a stop whose cards all stayed behind goes)
          const tour = data.tour && { ...data.tour, stops: data.tour.stops.map(s => ({ ...s, cards: s.cards.filter(c => ids.has(c)).map(c => ids.get(c)!) })).filter(s => s.cards.length) }
          return { ...n, id: ids.get(n.id)!, selected: false, hidden: true, data: { ...data, ref: refs.get(n.data.ref) ?? n.data.ref, space: to, ...(inside ? { inside } : {}), ...(tour ? { tour } : {}) } }
        })
      rf.setNodes(ns => [...ns, ...copies])
      rf.setEdges(es => [
        ...es,
        ...es.filter(e => ids.has(e.source) && ids.has(e.target)).map((e, i) => ({ ...e, id: `a${stamp}${i}${Math.random().toString(36).slice(2, 5)}`, source: ids.get(e.source)!, target: ids.get(e.target)!, selected: false })),
      ])
      setDrawings([
        ...drawingsRef.current,
        ...drawingsRef.current.filter(d => (d.space ?? 'main') === id).map((d, i) => ({ ...d, id: `w${stamp}${i}${Math.random().toString(36).slice(2, 6)}`, space: to })),
      ])
      switchSpace(to)
      toast(left ? `${label}: ${left === 1 ? 'one card stays' : `${left} cards stay`} in ${from.name} (a file, a note or a link shows once on the board)` : label)
      return to
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, toast, switchSpace, setDrawings],
  )

  const deleteSpace = useCallback(
    (id: string, opts: { withCards?: boolean } = {}) => {
      if (id === 'main') return toast("Main can't be removed")
      const gone = spacesRef.current.find(x => x.id === id)
      if (!gone || leaveFocusFirst(b => b.deleteSpace(id, opts))) return
      if (spaceRef.current === id) switchSpace('main')
      remember() // before it goes: Undo brings the space back, its cards and drawings with it
      setSpaces(spacesRef.current.filter(x => x.id !== id))
      setDrawings(drawingsRef.current.filter(d => d.space !== id)) // drawings aren't cards: they go with the space
      if (opts.withCards) {
        // taken off as "Remove from board" does (locked ones too: the board they were locked on is going); files stay
        const cards = rf.getNodes().filter(n => spaceOf(n) === id)
        for (const n of cards) if (discardable(n)) discardIfEmpty(n.data.ref, n.type as CardType)
        for (const n of cards) noteRecent(String(n.type), n.data.ref, true, spaceOf(n))
        keepRemoved(cards, gone.name)
        const out = new Set(cards.map(n => n.id))
        rf.setNodes(ns => ns.filter(n => !out.has(n.id)))
        persist()
        const k = cards.filter(n => !isSection(n)).length
        return toast(k ? `Removed ${gone.name} and its ${k === 1 ? 'card' : `${k} cards`}` : `Removed ${gone.name}`, { label: 'Undo', run: undoThis() })
      }
      let moved = 0
      rf.setNodes(ns =>
        ns.map(n => {
          if (spaceOf(n) !== id) return n
          moved++
          const { space: _gone, ...data } = n.data
          return { ...n, data, hidden: offBoard({ tucked: data.tucked, inside: data.inside }, spaceRef.current) }
        }),
      )
      persist()
      toast(moved ? `Removed ${gone.name}; its cards are in Main` : `Removed ${gone.name}`, { label: 'Undo', run: undoThis() })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, toast, switchSpace, setDrawings, discardIfEmpty],
  )

  const moveToSpace = useCallback(
    (ids: string[], to: string) => {
      const target = spacesRef.current.find(x => x.id === to)
      if (!target || !ids.length || leaveFocusFirst(b => b.moveToSpace(ids, to))) return
      const set = new Set(ids)
      remember()
      // they land in view there: around the middle of where that space was last looked at, in free spots
      const vp = to === spaceRef.current ? rf.getViewport() : (target.viewport ?? { x: innerWidth / 2, y: innerHeight / 2, zoom: 1 })
      const middle = { x: (innerWidth / 2 - vp.x) / vp.zoom, y: (innerHeight / 2 - vp.y) / vp.zoom }
      const there = rf.getNodes().filter(n => spaceOf(n) === to && !set.has(n.id))
      const spots = new Map<string, { x: number; y: number }>()
      for (const n of rf.getNodes().filter(n => set.has(n.id))) {
        const size = { w: n.width ?? n.measured?.width ?? 400, h: n.height ?? n.measured?.height ?? 300 }
        const pos = freeSpot({ x: middle.x - size.w / 2, y: middle.y - size.h / 2 }, size, there)
        spots.set(n.id, pos)
        there.push({ ...n, position: pos })
      }
      // what a folded or tucked section holds goes with it, as it was in it
      const all = rf.getNodes()
      const shift = new Map<string, { dx: number; dy: number }>()
      for (const id of set) {
        const n = all.find(x => x.id === id)
        const at = spots.get(id)
        if (!n || !at || !isSection(n)) continue
        for (const h of heldBy(id, all)) if (!set.has(h.id)) shift.set(h.id, { dx: at.x - n.position.x, dy: at.y - n.position.y })
      }
      rf.setNodes(ns =>
        settle(
          ns.map(n => {
            const by = shift.get(n.id)
            if (by) {
              const { space: _from, ...data } = n.data
              return { ...n, position: { x: n.position.x + by.dx, y: n.position.y + by.dy }, data: to === 'main' ? data : { ...data, space: to } }
            }
            if (!set.has(n.id)) return n
            const { space: _from, tucked: _t, ...data } = n.data
            return { ...n, position: spots.get(n.id) ?? n.position, data: to === 'main' ? data : { ...data, space: to }, hidden: to !== spaceRef.current || !!data.inside, selected: false }
          }),
          spaceRef.current,
        ),
      )
      persist()
      toast(ids.length === 1 ? `Moved to ${target.name}` : `${ids.length} cards moved to ${target.name}`, { label: 'Undo', run: undoThis() })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf, persist, toast, remember],
  )

  const renameItem = useCallback(
    async (id: string, title: string) => {
      if (!title.trim()) return
      try {
        await post(`/api/shown/${id}`, { title })
        items.reload()
      } catch (err: any) {
        toast(err.message)
      }
    },
    [items, toast],
  )

  const copy = useCallback(
    async (text: string, what = 'Copied') => {
      try {
        await navigator.clipboard.writeText(text)
        toast(what)
      } catch {
        toast('The browser blocked copying')
      }
    },
    [toast],
  )

  const openLink = useCallback((url: string) => {
    post('/api/open-url', { url }).catch(() => window.open(url, '_blank', 'noopener'))
  }, [])

  const setPalette = useCallback((open: boolean, seed = '') => {
    if (open) (track('palette.open'), did('find'))
    setPaletteSeed(seed)
    setPaletteOpen(open)
  }, [])

  // Something a chat showed (or the tray's Cockpit button sent) comes onto the board by itself.
  // A folder sent from Explorer (Send to > Cockpit) comes as a folder card.
  useEvent('opened', async (d: { id?: string; folder?: string; from?: string; space?: string }) => {
    if (d.folder) return void addCard('folder', d.folder)
    if (!d.id) return
    // the list first, as showItem does: the card has its name and kind from the start (an agent marking a document
    // it has just shown isn't told the card takes no markText, nor that it is called "File")
    await Promise.resolve(items.reload()).catch(() => {})
    // an agent's show (from "Claude · <folder>", "Codex · …"): shared with agents and marked as its own, like the cards it
    // makes on the board, so it doesn't drop out of its sight once another card is selected
    const agent = d.from && d.from !== 'you' && d.from !== 'Send to' ? d.from.split(' · ')[0].trim() : ''
    const id = addCard('item', d.id, { byAgent: !!agent })
    if (id && agent) {
      setCardAgents([id], 'shared')
      rf.setNodes(ns => ns.map(n => (n.id === id && !n.data.madeBy ? { ...n, data: { ...n.data, madeBy: agent } } : n)))
    }
    // a chat's show that named another board (its topic is that board's): the card goes there, the user stays put
    const into = d.space ? spacesRef.current.find(s => s.name.trim().toLowerCase() === d.space!.trim().toLowerCase()) : undefined
    if (id && into && into.id !== spaceRef.current) moveToSpace([id], into.id)
  })
  useEvent('notice', (d: { text: string }) => toast(d.text))
  // Claude left something to copy: its card comes up
  useEvent('snippets', (d: { added?: { title: string; from: string }[] }) => {
    if (!d.added?.length) return
    addCard('snippets', 'snippets')
    toast(d.added.length === 1 ? `Claude left "${d.added[0].title}" in Snippets` : `Claude left ${d.added.length} things in Snippets`)
  })

  // Files on the board refresh as they change on disk: one check for all of them. Only while the window is shown and
  // has the focus (when it comes back, a check at once); every 2.5 s, and every 10 s once nothing has changed for a
  // minute. (The server has no watcher for these files yet.)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastChange = Date.now()
    let lastSeen = ''
    let gone = false
    const active = () => document.visibilityState === 'visible' && document.hasFocus()
    const check = async () => {
      const ids = [...new Set(rf.getNodes().filter(n => n.type === 'item').map(n => n.data.ref))]
      if (!ids.length) return
      try {
        const m = await get<Record<string, number>>(`/api/shown/meta?ids=${ids.join(',')}`)
        const seen = JSON.stringify(m)
        if (seen !== lastSeen) {
          lastSeen = seen
          lastChange = Date.now()
        }
        setVersions(v => {
          const changed = Object.entries(m).some(([k, t]) => v[k] !== undefined && v[k] !== t) || Object.keys(m).some(k => v[k] === undefined)
          return changed ? { ...v, ...m } : v
        })
      } catch {
        // server away
      }
    }
    const next = () => {
      if (gone) return
      clearTimeout(timer)
      timer = setTimeout(async () => {
        if (active()) await check()
        next()
      }, Date.now() - lastChange > 60_000 ? 10_000 : 2500)
    }
    const wake = () => {
      if (!active()) return
      lastChange = Date.now()
      clearTimeout(timer)
      check().finally(next)
    }
    next()
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      gone = true
      clearTimeout(timer)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [rf])

  const pin = useCallback(
    async (body: PinInput) => {
      try {
        const p = await post<Pin & { already?: boolean }>('/api/pinned', body)
        pinned.reload()
        toast(p.already ? `${p.title} is already pinned` : `Pinned ${p.title}`)
        return true
      } catch (e: any) {
        toast(e.message)
        return false
      }
    },
    [toast, pinned],
  )

  const openPin = useCallback(
    async (p: Pin, how: 'default' | 'reveal' = 'default') => {
      try {
        const r = await post<Pin & { note?: string }>(`/api/pinned/${p.id}/open`, { how })
        if (r.note) {
          setPinnedOpen(false, true)
          setExpanded({ type: 'note', ref: r.note })
        } else toast(how === 'reveal' ? `Showing ${p.title} in ${fileManager}` : `Opening ${p.title}`)
      } catch (e: any) {
        toast(e.message)
      }
    },
    [toast],
  )

  // Full screen, counted: what is kept being read in Cockpit shows up in Quick access by itself
  const stayed = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const expand = useCallback((e: Expanded, { passing = false }: { passing?: boolean } = {}) => {
    setExpanded(e)
    clearTimeout(stayed.current)
    if (!e) return
    const count = () => {
      // read full screen counts as Recent too (Ctrl+K then Enter goes back to it), not only putting a card on the board
      for (const x of [e, e.beside]) if (x) noteRecent(x.type, x.ref, false, spaceRef.current)
      track(e.beside ? 'item.compare' : 'item.fullscreen')
      did('read')
      post('/api/usage', e.type === 'note' ? { note: e.ref } : { id: e.ref }).catch(() => {})
    }
    // (going through a board's pictures would otherwise fill Recent with every one passed)
    if (passing) stayed.current = setTimeout(count, 3000)
    else count()
  }, [])

  const compareCards = useCallback(
    (ids: string[], inOrder?: boolean) => {
      const cards = ids.map(id => rf.getNode(id) as CardNode | undefined).filter((n): n is CardNode => !!n)
      if (cards.length !== 2) return toast('Pick two cards to compare')
      const odd = cards.find(n => n.type !== 'item' && n.type !== 'note')
      if (odd) return toast('Only files, pages and notes open side by side')
      const [a, b] = inOrder ? cards : [...cards].sort((x, y) => x.position.x - y.position.x)
      if (a.type === b.type && a.data.ref === b.data.ref) return toast('Those two cards show the same thing')
      expand({ type: a.type as Shown['type'], ref: a.data.ref, beside: { type: b.type as Shown['type'], ref: b.data.ref } })
    },
    [rf, toast, expand],
  )

  /** Reads a pin full screen in Cockpit (a file Cockpit can show, a page, a note) instead of its own program. */
  const readPin = useCallback(
    async (p: QuickThing) => {
      setPinnedOpen(false, true)
      if (p.kind === 'note') return expand({ type: 'note', ref: p.target })
      readHere('pins')
      if (p.kind === 'link') toast('Reading the page…')
      try {
        const e = await post<ShownEntry>('/api/shown', p.kind === 'link' ? { url: p.target, title: p.title } : { path: p.target, title: p.title })
        items.reload()
        clearToast()
        expand({ type: 'item', ref: e.id })
      } catch (err: any) {
        toast(err.message)
      }
    },
    [expand, items, toast, clearToast],
  )

  /** A card for something from Quick access, put where it was dropped on the board (or in a free spot). */
  const putOnBoard = useCallback(
    async (p: QuickThing, at?: { x: number; y: number }) => {
      if (p.kind === 'folder') return void addCard('folder', p.target, { at })
      if (p.kind === 'item') return void addCard('item', p.target, { at })
      if (p.kind === 'text') return showItem({ content: p.target, format: 'markdown', title: p.title }, { at })
      if (p.kind === 'note') return void addCard('note', p.target, { at })
      await showItem(p.kind === 'link' ? { url: p.target, title: p.title } : { path: p.target, title: p.title }, { at })
    },
    [addCard, showItem, toast],
  )

  const openOften = useCallback(
    async (o: Often, how: 'usual' | 'outside' = 'usual') => {
      try {
        const r = await post<{ expand?: Expanded; opened?: boolean }>('/api/usage/open', { key: o.key, how })
        if (r.expand) {
          setPinnedOpen(false, true)
          setExpanded(r.expand)
          post('/api/usage', r.expand.type === 'note' ? { note: r.expand.ref } : { id: r.expand.ref }).catch(() => {})
        } else toast(`Opening ${o.title}`)
      } catch (e: any) {
        toast(e.message)
      }
    },
    [toast],
  )

  // What's new: a dialog of every version, newest first (views/WhatsNew.tsx listens for this)
  const openChangelog = useCallback(async () => {
    track('whatsnew.open')
    // (a moment later: the menu, Ctrl+K box or Settings it's opened from closes first, and would take it with it)
    setTimeout(() => dispatchEvent(new Event('cockpit:whats-new')), 60)
  }, [])

  const sendFeedback = useCallback(() => {
    const c = config.data
    if (!c?.repository) return toast('No project address to send feedback to')
    track('feedback.open')
    const q = new URLSearchParams({ template: 'feedback.yml', version: c.version, windows: mac ? `macOS (Darwin ${c.windows})` : linux ? `Linux ${c.windows}` : c.windows })
    openLink(`${c.repository}/issues/new?${q}`)
  }, [config.data, toast, openLink])

  // The board's shared state is split so a card re-renders only for what it reads. The actions never change identity
  // (each forwards to the latest function, so it sees the latest state); the data lives in a small store that cards
  // read with a selector (useBoardData); useBoard() is the whole of it for the views that aren't on the hot path.
  const latest: BoardActions = {
    addCard, makeTour, removeCard, removeCards, restoreRemoved, addSection, fitSection, tidySection, foldSection, growAround, sectionCards, groupPackage, setSectionTitle, removing, retarget, showItem, saveLater, setLater, setLaterText, setStarred, renameItem, newSticky, setColor, setLocked, remember, undo, redo, canUndo, canRedo, undoDepth, undoAgent,
    setKeysOpen, toggleFocus, enterFocus, exitFocus, focusAside, bringBeside, takeOutOf, compareCards, tidy, bringTogether, lineUp, expand, toast, copy, openLink, setPalette,
    setOutputsOpen, setSettingsOpen, reloadPrefs: config.reload, openChangelog, sendFeedback,
    setPinnedOpen, setQuickKept, pin, openPin, openOften, readPin, putOnBoard,
    reloadOutputs: outputs.reload,
    showImage, persist,
    switchSpace, openCard, goToCard, newSpace, renameSpace, duplicateSpace, deleteSpace, moveToSpace, setDrawing, addDrawing, eraseDrawings, setSpaceDrawings, pickDrawings, checkPickedDrawings, moveDrawings, recolorDrawings, setDrawingText, duplicateDrawings, duplicateCards, cardsIn, drawingToSection, clearDrawings,
    addComment, editComment, removeComment, tuck, unshelf, untuck, clearBack, setVeiled, setCardAgents, setSpaceAgents, starSpace, setSpacePhone, addLink, setLink, removeLink, setShape, setCaption, addDiagram, addSectionAway, addShape,
  }
  const latestRef = useRef(latest)
  latestRef.current = latest
  const stable = useRef<BoardActions | null>(null)
  if (!stable.current)
    stable.current = Object.fromEntries(
      Object.keys(latest).map(k => [k, (...a: unknown[]) => (latestRef.current as any)[k](...a)]),
    ) as unknown as BoardActions
  const actions = stable.current

  const data = useMemo<BoardData>(
    () => ({
      keysOpen, focusing, putAside, expanded, toastText: toastState.text, toastAction: toastState.action, palette, paletteSeed,
      outputsOpen, settingsOpen, prefs, pinnedOpen, quickKept, pinned: pinned.data || NO_PINNED,
      outputs: outputs.data || NO_LIST, unseenOutputs: (outputs.data || NO_LIST).filter(g => !g.seen).length,
      items: items.data || NO_LIST, notes: notes.data, trackers: trackers.data || NO_LIST, versions,
      spaces, space, drawings, drawing, pickedDrawings, comments: commentsData.data?.cards || NO_COMMENTS,
    }),
    [keysOpen, focusing, putAside, expanded, toastState, palette, paletteSeed, outputsOpen, settingsOpen, prefs, pinnedOpen, quickKept, pinned.data, outputs.data, items.data, notes.data, trackers.data, versions, spaces, space, drawings, drawing, pickedDrawings, commentsData.data],
  )
  const value = useMemo<Ctx>(() => ({ ...actions, ...data }), [actions, data])

  // cards that read through a selector hear of a change once it is committed
  const store = useRef<DataStore | null>(null)
  if (!store.current) store.current = makeStore(data)
  useLayoutEffect(() => store.current!.set(data), [data])

  return (
    <ActionsCtx.Provider value={actions}>
      <StoreCtx.Provider value={store.current}>
        <BoardCtx.Provider value={value}>{children}</BoardCtx.Provider>
      </StoreCtx.Provider>
    </ActionsCtx.Provider>
  )
}

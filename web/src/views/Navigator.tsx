// Getting around a board without hunting for it. Inside <ReactFlow>:
// - Z zooms to the selected cards; Z, Esc or Backspace glides back to where you were. Shift+Z: Focus (others folded aside).
// - Alt+← and Alt+→ go back and forward through where you've looked (every jump remembers the view before it).
// - Tab and Shift+Tab: the next or previous card in reading order; arrows: the nearest card that way; Ctrl+arrows
//   nudge the selected cards (Shift: further), one Undo for a run of presses.
// - G: go to a card or section on this space by a few letters of its name. Home: everything.
// - Page Down and Page Up: part to part (parts.ts: the board's numbered parts in their order, else its groups), with a
//   step bar at the bottom: ‹ ›, the list of parts, a part's number to jump to it, Esc back to where you were.
// - Alt+drag anywhere on a card moves it, even over a table's cells. M shows or hides a map of the space.
import { useEffect, useMemo, useRef, useState } from 'react'
import { MiniMap, getViewportForBounds, useReactFlow, useStoreApi, type MiniMapNodeProps, type Viewport } from '@xyflow/react'
import { useBoard, isSection, sectionOf, spaceOf, type CardNode } from '../board'
import { readingOrder } from '../layout'
import { numberOf, partsOf, type Part } from '../parts'
import { fitEverything } from '../draw'
import { emit, onEvent } from '../lib'
import { useThrottledStore } from '../flowMemo'
import { cn } from '@/lib/utils'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { boardHasKeys, escFree } from '../layers'
import { useSurface } from '../useSurface'
import { Tip } from '../components/Tip'
import { tuckedTitle } from './TuckedTray'

const KEY = 'cockpit.nav'
const read = (): { map?: boolean; hinted?: boolean } => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}')
  } catch {
    return {}
  }
}
const keep = (patch: Record<string, unknown>) => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), ...patch }))
  } catch {
    // only for now
  }
}

/** Before a move of the view that someone may want to undo (a search hit, Show me, 0): remember where it was. */
export const viewJump = () => emit('view-jump')

type Box = { id: string; x: number; y: number; w: number; h: number }
const boxOfNode = (n: CardNode): Box => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.measured?.width ?? n.width ?? 300, h: n.measured?.height ?? n.height ?? 200 })

/** A card's name: the one agents know it by (its title, a note's first line, a shape's words), else its header's. Its
 * own words when they start with a part's number: the agents' name leaves out a "1. " it reads as a list's. */
const nodeName = (n: CardNode) => {
  if (isSection(n)) return String(n.data.title || 'Group')
  const agentName = document.querySelector(`[data-card="${CSS.escape(n.id)}"] > [aria-label]`)?.getAttribute('aria-label')
  const head = document.querySelector(`.react-flow__node[data-id="${CSS.escape(n.id)}"] .card-head .truncate, .react-flow__node[data-id="${CSS.escape(n.id)}"] .note-title`)?.textContent
  const words = n.data.shape?.text?.split('\n').map(l => l.replace(/^\s*(#+|[-*•])\s+/, '').replace(/[*`]/g, '').trim()).find(Boolean)
  const own = [words, head?.trim()].find(w => w && numberOf(w))
  return (own || agentName || head || n.type || 'Card').trim()
}

/** The board's parts now (parts.ts), from what is at its top level: groups in no group, cards in none. */
const partsNow = (nodes: CardNode[]): Part[] => {
  const shown = nodes.filter(n => !n.hidden)
  const top = shown.filter(n => !sectionOf(n, shown))
  return partsOf(readingOrder(top.map(n => ({ ...boxOfNode(n), name: nodeName(n), section: isSection(n) }))))
}

/** The parts' labels on the map: every part its number (or the start of its name) first, then as many words as fit
 * before the next label, so two never sit on top of each other and none is crowded out by a long one. */
type MapPart = { id: string; x: number; y: number; title: string; number?: string }
type Rect = { x: number; y: number; w: number; h: number }
function mapLabels(parts: MapPart[], font: number) {
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
  const boxFor = (p: MapPart, words: string): Rect => ({ x: p.x, y: p.y - font * 1.25, w: words.length * font * 0.6 + font * 0.4, h: font * 1.25 })
  const apart = (a: Rect, b: Rect) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h
  const placed = new Map<string, { words: string; box: Rect }>()
  const order = [...parts].sort((a, b) => a.y - b.y || a.x - b.x)
  for (const p of order) {
    const words = p.number ?? cut(p.title, 8)
    const box = boxFor(p, words)
    if ([...placed.values()].every(o => apart(box, o.box))) placed.set(p.id, { words, box })
  }
  for (const p of order) {
    if (!placed.has(p.id)) continue
    for (const n of [24, 16, 10]) {
      const words = cut(p.title, n)
      const box = boxFor(p, words)
      if ([...placed].every(([id, o]) => id === p.id || apart(box, o.box))) {
        placed.set(p.id, { words, box })
        break
      }
    }
  }
  return new Map([...placed].map(([id, o]) => [id, o.words]))
}

/** The card nearest `from` in a direction: ahead of it that way, the straightest and closest first. */
export function nearestThatWay(from: Box, others: Box[], dir: 'left' | 'right' | 'up' | 'down'): Box | undefined {
  const c = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
  const o = c(from)
  let best: { b: Box; score: number } | undefined
  for (const b of others) {
    if (b.id === from.id) continue
    const p = c(b)
    const ahead = dir === 'right' ? p.x - o.x : dir === 'left' ? o.x - p.x : dir === 'down' ? p.y - o.y : o.y - p.y
    const side = dir === 'right' || dir === 'left' ? Math.abs(p.y - o.y) : Math.abs(p.x - o.x)
    // ahead of it, within 60° of straight on
    if (ahead <= 8 || side > ahead * 1.75) continue
    const score = ahead + side * 2
    if (!best || score < best.score) best = { b, score }
  }
  return best?.b
}

export function Navigator() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const past = useRef<Viewport[]>([])
  const future = useRef<Viewport[]>([])
  // where Z (or a section walk) came from: Z, Esc or Backspace goes back there
  const zoomedFrom = useRef<Viewport | null>(null)
  // where Z went, and for which cards: Z goes back only from there; with other cards picked, or the board moved since,
  // Z zooms to what's picked now (before, it went back first, and a second Z was needed)
  const zoomedTo = useRef<{ key: string; v: Viewport } | null>(null)
  // the step bar: the parts as they were when it moved, and which one it's on; its list of parts open or not
  const [steps, setSteps] = useState<{ parts: Part[]; at: number } | null>(null)
  const [outline, setOutline] = useState(false)
  const nudging = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [goTo, setGoTo] = useState(false)
  const [map, setMap] = useState(() => !!read().map)
  // (kept across reloads; M, Esc or its × closes it)
  const showMap = (on: boolean) => {
    keep({ map: on })
    setMap(on)
  }
  // another space: the way back (Z, Esc, Alt+arrows) was about the space left, never glided to in this one
  useEffect(() => {
    zoomedFrom.current = null
    past.current = []
    future.current = []
    setSteps(null)
  }, [board.space])

  const glide = (v: Viewport) => void rf.setViewport(v, { duration: 320 })
  const remember = () => {
    past.current.push(rf.getViewport())
    if (past.current.length > 50) past.current.shift()
    future.current = []
  }
  // the first time someone jumps, how to get back
  const hint = () => {
    if (read().hinted) return
    keep({ hinted: true })
    board.toast('Z, Esc or Alt+← takes you back')
  }
  useEffect(() => onEvent('view-jump', remember), []) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = () => (rf.getNodes() as CardNode[]).filter(n => !n.hidden)
  const zoomTo = (ids: string[]) => {
    if (!zoomedFrom.current) zoomedFrom.current = rf.getViewport()
    remember()
    // (worked out here and set: React Flow's own fit for a few nodes can answer done and not move)
    const bs = ids.map(id => rf.getNode(id) as CardNode | undefined).filter((n): n is CardNode => !!n).map(boxOfNode)
    const el = document.querySelector<HTMLElement>('.react-flow')
    if (!bs.length || !el) return
    const x0 = Math.min(...bs.map(b => b.x))
    const y0 = Math.min(...bs.map(b => b.y))
    const bounds = { x: x0, y: y0, width: Math.max(...bs.map(b => b.x + b.w)) - x0, height: Math.max(...bs.map(b => b.y + b.h)) - y0 }
    const v = getViewportForBounds(bounds, el.clientWidth, el.clientHeight, 0.15, 1.6, 0.08)
    zoomedTo.current = { key: [...ids].sort().join('|'), v }
    void rf.setViewport(v, { duration: 360 })
    hint()
  }
  const back = () => {
    const to = zoomedFrom.current
    zoomedFrom.current = null
    setSteps(null)
    if (to) {
      future.current = []
      glide(to)
    }
  }
  const select = (id: string) => {
    rf.setNodes(ns => ns.map(n => (n.id === id ? (n.selected ? n : { ...n, selected: true }) : n.selected ? { ...n, selected: false } : n)))
    // into view only when it's mostly out of it (the zoom stays)
    const n = rf.getNode(id) as CardNode | undefined
    if (!n) return
    const b = boxOfNode(n)
    const { x, y, zoom } = rf.getViewport()
    const sx0 = b.x * zoom + x
    const sy0 = b.y * zoom + y
    const sx1 = sx0 + b.w * zoom
    const sy1 = sy0 + b.h * zoom
    const seen = Math.max(0, Math.min(sx1, innerWidth) - Math.max(sx0, 0)) * Math.max(0, Math.min(sy1, innerHeight) - Math.max(sy0, 0))
    if (seen < 0.6 * Math.max(1, (sx1 - sx0) * (sy1 - sy0))) void rf.setCenter(b.x + b.w / 2, b.y + Math.min(b.h / 2, innerHeight / zoom / 2 - 60), { zoom, duration: 300 })
  }
  // full screen closed after going from card to card in it: the board is on the last one
  useEffect(() => onEvent('card-select', (d: { id?: string }) => d.id && select(d.id)), []) // eslint-disable-line react-hooks/exhaustive-deps
  // to a part, the step bar on it (from where you were: Esc goes back there)
  const stepTo = (i: number, parts = partsNow(rf.getNodes() as CardNode[])) => {
    if (!parts.length) return board.toast('No groups on this board')
    const at = Math.max(0, Math.min(parts.length - 1, i))
    setSteps({ parts, at })
    setOutline(false)
    zoomTo(parts[at].ids)
  }
  const middleCard = (cards: CardNode[]) => {
    const m = rf.screenToFlowPosition({ x: innerWidth / 2, y: innerHeight / 2 })
    return [...cards].sort((a, b) => {
      const A = boxOfNode(a)
      const B = boxOfNode(b)
      return Math.hypot(A.x + A.w / 2 - m.x, A.y + A.h / 2 - m.y) - Math.hypot(B.x + B.w / 2 - m.x, B.y + B.h / 2 - m.y)
    })[0]
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el?.closest('input, textarea, select, [contenteditable="true"], .cm-editor, .orb-panel, .card-body, .goto')) return
      // (what's over the board has the keys: full screen, a dialog, a menu, a tour's arrows going stop to stop)
      if (board.drawing || !boardHasKeys()) return
      // Esc closes what's open first (a panel, a comment), one thing per press; only then is it the board's
      if (e.key === 'Escape' && !escFree()) return
      if (e.getModifierState('AltGraph')) return
      // the chat line is open: Tab is its (the next agent), even when focus has slipped off its box onto the page
      if (e.key === 'Tab' && document.querySelector('.orb-panel')) return
      const ctrl = e.ctrlKey || e.metaKey
      const picked = (rf.getNodes() as CardNode[]).filter(n => n.selected)
      const cards = shown().filter(n => !isSection(n))
      const key = e.key
      const done = () => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }

      // back and forward through where you've looked
      if (e.altKey && !ctrl && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        done()
        const from = key === 'ArrowLeft' ? past : future
        const to = key === 'ArrowLeft' ? future : past
        const v = from.current.pop()
        if (!v) return board.toast(key === 'ArrowLeft' ? 'Nowhere to go back to' : 'Nowhere to go forward to')
        to.current.push(rf.getViewport())
        zoomedFrom.current = null
        glide(v)
        return
      }
      // nudge: Ctrl+arrows (Shift: further), one Undo for a run of presses
      if (ctrl && !e.altKey && key.startsWith('Arrow')) {
        const moving = picked.filter(n => !n.data.locked)
        if (!moving.length) return
        done()
        if (!nudging.current) board.remember()
        clearTimeout(nudging.current)
        nudging.current = setTimeout(() => {
          nudging.current = undefined
          board.persist()
        }, 700)
        const d = e.shiftKey ? 100 : 20
        const dx = key === 'ArrowLeft' ? -d : key === 'ArrowRight' ? d : 0
        const dy = key === 'ArrowUp' ? -d : key === 'ArrowDown' ? d : 0
        const ids = new Set(moving.map(n => n.id))
        rf.setNodes(ns => ns.map(n => (ids.has(n.id) ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)))
        // (the drawings picked with them, Ctrl+A, too)
        if (board.pickedDrawings.length) board.moveDrawings(board.pickedDrawings, dx, dy, true)
        return
      }
      if (ctrl || e.altKey) return

      // Z: zoom to the selected cards, and back. Shift+Z: Focus. Esc or Backspace: back
      if (key === 'z' || key === 'Z') {
        done()
        if (e.shiftKey) return board.toggleFocus(board.focusing ? undefined : picked.length ? picked.map(n => n.id) : undefined)
        const ids = picked.map(n => n.id)
        const was = zoomedTo.current
        const now = rf.getViewport()
        const still = !!was && Math.abs(now.x - was.v.x) < 4 && Math.abs(now.y - was.v.y) < 4 && Math.abs(now.zoom - was.v.zoom) < 0.01
        if (zoomedFrom.current && (!ids.length || (still && was!.key === [...ids].sort().join('|')))) return back()
        if (!ids.length) return board.toast('Select a card first, then Z zooms to it')
        // the board was moved since the last Z: the way back starts from here
        if (!still) zoomedFrom.current = null
        return zoomTo(ids)
      }
      if ((key === 'Escape' || (key === 'Backspace' && !board.pickedDrawings.length)) && zoomedFrom.current) {
        done()
        return back()
      }
      // Esc closes the map when nothing else is waiting on it (opened by M by mistake, it's not stuck there)
      if (e.key === 'Escape' && map && !board.focusing && !picked.length) {
        done()
        return showMap(false)
      }
      if (e.key === 'Escape' && board.focusing) {
        done()
        return board.toggleFocus()
      }
      // Tab: card to card in reading order; arrows: the nearest card that way
      if (key === 'Tab') {
        if (!cards.length) return
        done()
        const order = readingOrder(cards.map(boxOfNode))
        const at = picked.length ? order.findIndex(b => b.id === picked[picked.length - 1].id) : -1
        const next = at < 0 ? middleCard(cards)?.id : order[(at + (e.shiftKey ? order.length - 1 : 1)) % order.length].id
        if (next) select(next)
        return
      }
      if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
        if (!cards.length) return
        done()
        const from = picked.length ? picked[picked.length - 1] : undefined
        if (!from) {
          const m = middleCard(cards)
          if (m) select(m.id)
          return
        }
        const dir = key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : key === 'ArrowUp' ? 'up' : 'down'
        const to = nearestThatWay(boxOfNode(from), cards.map(boxOfNode), dir)
        if (to) select(to.id)
        return
      }
      // G: go to a card or section by name
      if ((key === 'g' || key === 'G') && !e.shiftKey && board.prefs.singleKeys) {
        done()
        setGoTo(true)
        return
      }
      // part to part, like slides; Home: everything
      if (key === 'PageDown' || key === 'PageUp') {
        const parts = partsNow(rf.getNodes() as CardNode[])
        if (!parts.length) return board.toast('No groups on this board')
        done()
        // from the part the bar is on, else the one a picked card is in
        const now = steps?.parts[steps.at]?.ids[0]
        let i = now ? parts.findIndex(p => p.ids[0] === now) : -1
        if (i < 0 && picked.length) i = parts.findIndex(p => p.ids.includes(picked[0].id))
        return stepTo(key === 'PageDown' ? i + 1 : i < 0 ? 0 : i - 1, parts)
      }
      // with the bar up, a part's number goes to it (5 again: 5a, then 5b); on a board with no numbers, the nth part
      if (steps && /^[1-9]$/.test(key) && !e.shiftKey) {
        done()
        const d = Number(key)
        const { parts, at } = steps
        if (!parts.some(p => p.number)) return d <= parts.length ? stepTo(d - 1, parts) : undefined
        const same = parts.map((p, i) => (p.number && parseInt(p.number) === d ? i : -1)).filter(i => i >= 0)
        if (!same.length) return board.toast(`No part ${d} on this board`)
        return stepTo(same.find(i => i > at && parseInt(parts[at].number || '') === d) ?? same[0], parts)
      }
      if (key === 'Home') {
        done()
        remember()
        zoomedFrom.current = null
        setSteps(null)
        fitEverything(rf, board.drawings, board.space)
        return
      }
      // M: a map of the space
      if ((key === 'm' || key === 'M') && !e.shiftKey && board.prefs.singleKeys) {
        done()
        showMap(!map)
      }
    }
    // (before the board's own keys, so Esc goes back before it lets the selection go)
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  })

  // Alt+drag anywhere on a card: it moves, even over a table's cells or a page
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!e.altKey || e.button !== 0 || board.drawing) return
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('.react-flow__node')
      const id = el?.dataset.id
      const n = id ? (rf.getNode(id) as CardNode | undefined) : undefined
      if (!n || n.data.locked) return
      e.preventDefault()
      e.stopPropagation()
      const moving = (n.selected ? (rf.getNodes() as CardNode[]).filter(x => x.selected && !x.data.locked) : [n]).map(x => ({ id: x.id, x: x.position.x, y: x.position.y }))
      const start = { x: e.clientX, y: e.clientY }
      let moved = false
      const move = (m: PointerEvent) => {
        const z = rf.getZoom()
        const dx = (m.clientX - start.x) / z
        const dy = (m.clientY - start.y) / z
        if (!moved && Math.hypot(dx, dy) < 3) return
        if (!moved) board.remember()
        moved = true
        const at = new Map(moving.map(c => [c.id, c]))
        rf.setNodes(ns => ns.map(x => (at.has(x.id) ? { ...x, position: { x: at.get(x.id)!.x + dx, y: at.get(x.id)!.y + dy } } : x)))
      }
      const up = () => {
        removeEventListener('pointermove', move, true)
        removeEventListener('pointerup', up, true)
        if (moved) board.persist()
      }
      addEventListener('pointermove', move, true)
      addEventListener('pointerup', up, true)
    }
    addEventListener('pointerdown', down, true)
    return () => removeEventListener('pointerdown', down, true)
  })

  // The map names each section, so you can tell what you're dragging over, and a click on one goes there. Its words
  // are sized to the map: the map is about 200 px across whatever the space's width, so 11 px on it is this many units.
  const mapFont = useThrottledStore(s => {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const n of s.nodes as CardNode[]) {
      if (n.hidden) continue
      const w = n.measured?.width ?? n.width ?? 0
      const h = n.measured?.height ?? n.height ?? 0
      x0 = Math.min(x0, n.position.x)
      y0 = Math.min(y0, n.position.y)
      x1 = Math.max(x1, n.position.x + w)
      y1 = Math.max(y1, n.position.y + h)
    }
    // (the map takes in what's on screen too)
    const [tx, ty, z] = s.transform
    x0 = Math.min(x0, -tx / z)
    y0 = Math.min(y0, -ty / z)
    x1 = Math.max(x1, (s.width - tx) / z)
    y1 = Math.max(y1, (s.height - ty) / z)
    if (!Number.isFinite(x0)) return 11
    // (the map is 200 by 150, and fits the wider way)
    return Math.round((Math.max(x1 - x0, ((y1 - y0) * 200) / 150) / 200) * 11)
    // (the screen moves on a pan: looked at a few times a second)
  }, { onlyCards: false, ms: 200 })
  // The map names the board's parts only (not every lane and month inside them), each once, never over another, and
  // shows which part the step bar is on (14 Dec 2026: every group's name, piled up, couldn't be read).
  const store = useStoreApi()
  const [mapParts, setMapParts] = useState<{ parts: Part[]; at: MapPart[] }>({ parts: [], at: [] })
  useEffect(() => {
    if (!map) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      timer = undefined
      const nodes = rf.getNodes() as CardNode[]
      const parts = partsNow(nodes)
      const at = parts.flatMap(p => {
        const n = nodes.find(x => x.id === p.ids[0])
        return n ? [{ id: n.id, x: n.position.x, y: n.position.y, title: p.title, number: p.number }] : []
      })
      setMapParts(was => (JSON.stringify(was.at) === JSON.stringify(at) ? was : { parts, at }))
    }
    look()
    let seen = store.getState().nodes
    const unsub = store.subscribe(s => {
      if (s.nodes === seen || timer) return
      seen = s.nodes
      timer = setTimeout(look, 400)
    })
    return () => (unsub(), clearTimeout(timer))
  }, [map, rf, store])
  const labels = useMemo(() => mapLabels(mapParts.at, mapFont), [mapParts, mapFont])
  const nowId = steps?.parts[steps.at]?.ids[0]
  const MapNode = useMemo(
    () =>
      function MapNode({ id, x, y, width, height, color, strokeColor, strokeWidth, borderRadius, className, shapeRendering, style, onClick }: MiniMapNodeProps) {
        const words = labels.get(id)
        // (above the part, as a group's title stands on the board: a part is small on the map, its name isn't cut to it)
        return (
          <g>
            <rect className={className} x={x} y={y} rx={borderRadius} ry={borderRadius} width={width} height={height} fill={color} stroke={strokeColor} strokeWidth={strokeWidth} shapeRendering={shapeRendering} style={style} />
            {!!words && (
              <text className={cn('board-map-label', id === nowId && 'is-now')} x={x} y={y - mapFont * 0.35} fontSize={mapFont} onClick={e => onClick?.(e, id)}>
                {words}
              </text>
            )}
          </g>
        )
      },
    [labels, mapFont, nowId],
  )
  // a click on the map: the part it's in, with the step bar; a card in no part, that card
  const goFromMap = (id: string) => {
    const parts = partsNow(rf.getNodes() as CardNode[])
    const i = parts.findIndex(p => p.ids.includes(id))
    if (i >= 0) return stepTo(i, parts)
    const n = rf.getNode(id) as CardNode | undefined
    zoomTo([id])
    if (n && !isSection(n)) select(id)
  }
  const part = steps?.parts[steps.at]

  return (
    <>
      {map && (
        <div className="board-map-bar nokey">
          <Tip label="Go part by part (Page Down); click a part on the map to go to it; G finds a card by name"><button type="button" className="board-map-step" onClick={() => stepTo(steps ? steps.at : 0)}>
            Step through
            <ChevronRight size={13} strokeWidth={2} />
          </button></Tip>
          <Tip label="Close the map (M or Esc)"><button type="button" className="board-map-x" aria-label="Close the map" onClick={() => showMap(false)}>
            <X size={14} strokeWidth={2} />
          </button></Tip>
        </div>
      )}
      {/* (offsetScale: room round the edge, so a section at the very top keeps its name on the map) */}
      {map && <MiniMap className="board-map" pannable zoomable offsetScale={16} ariaLabel="Map of this board" nodeComponent={MapNode} onNodeClick={(_, n) => goFromMap(n.id)} nodeColor={n => (isSection(n as CardNode) ? 'transparent' : 'oklch(0.7 0 0 / 0.55)')} nodeStrokeColor={n => (isSection(n as CardNode) ? 'oklch(0.7 0 0 / 0.5)' : 'transparent')} maskColor="oklch(0 0 0 / 0.55)" />}
      {steps && part && (
        <div className="step-bar nokey" role="toolbar" aria-label="Step through this board">
          <Tip label="The part before (Page Up)"><button type="button" className={cn('step-btn', steps.at === 0 && 'is-end')} aria-label="The part before (Page Up)" onClick={() => stepTo(steps.at - 1, steps.parts)}>
            <ChevronLeft size={16} strokeWidth={2} />
          </button></Tip>
          <Tip label="All the parts"><button type="button" className="step-now" aria-haspopup="listbox" aria-expanded={outline} onClick={() => setOutline(o => !o)}>
            <span className="step-count">
              {steps.at + 1} of {steps.parts.length}
            </span>
            <span className="step-title">{part.title}</span>
          </button></Tip>
          <Tip label="The next part (Page Down)"><button type="button" className={cn('step-btn', steps.at === steps.parts.length - 1 && 'is-end')} aria-label="The next part (Page Down)" onClick={() => stepTo(steps.at + 1, steps.parts)}>
            <ChevronRight size={16} strokeWidth={2} />
          </button></Tip>
          <Tip label="Close (Esc takes you back to where you were)"><button type="button" className="step-btn step-x" aria-label="Close the step bar" onClick={() => setSteps(null)}>
            <X size={14} strokeWidth={2} />
          </button></Tip>
          {outline && (
            <div className="step-list" role="listbox" aria-label="Parts of this board">
              {steps.parts.map((p, i) => (
                <button key={p.ids[0]} type="button" role="option" aria-selected={i === steps.at} className={cn('step-item', i === steps.at && 'is-now')} onClick={() => stepTo(i, steps.parts)}>
                  {!steps.parts.some(q => q.number) && <span className="step-item-n">{i < 9 ? i + 1 : ''}</span>}
                  <span className="truncate">{p.title}</span>
                </button>
              ))}
              <p className="step-keys">Page Down next · {steps.parts.some(q => q.number) ? "a part's number" : '1 to 9'} jumps · Esc back</p>
            </div>
          )}
        </div>
      )}
      {goTo && <GoTo onClose={() => setGoTo(false)} onPick={id => (setGoTo(false), rf.getNode(id)?.hidden ? (remember(), board.untuck(id)) : (zoomTo([id]), select(id)))} />}
    </>
  )
}

/** G: a box listing the cards and sections on this space; a few letters narrow it, Enter goes there. The ones out of
 * sight (tucked away, on the shelf, in a folded group) come after the rest, saying where they are; Enter brings one out. */
function GoTo({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const rf = useReactFlow<CardNode>()
  const board = useBoard()
  // on the overlay stack: a dialog with the keys; Esc closes it
  useSurface('goto', true, { layer: 'dialog', keys: true, esc: onClose, el: () => document.querySelector('.goto') })
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const all = useMemo(() => {
    const nodes = rf.getNodes() as CardNode[]
    const shown = readingOrder(nodes.filter(n => !n.hidden).map(n => ({ ...boxOfNode(n), name: nodeName(n), kind: isSection(n) ? 'group' : '' })))
    // (nothing of these is drawn, so their names come from what they hold)
    const away = nodes
      .filter(n => n.hidden && spaceOf(n) === board.space && (n.data.tucked || n.data.inside))
      .map(n => {
        const shape = n.data.shape?.text?.split('\n').map(l => l.replace(/^\s*(#+|[-*•])\s+/, '').replace(/[*`]/g, '').trim()).find(Boolean)
        const holder = n.data.inside ? nodes.find(x => x.id === n.data.inside) : undefined
        return {
          ...boxOfNode(n),
          name: String(n.data.title || shape || (isSection(n) ? 'Group' : tuckedTitle(board, String(n.type), String(n.data.ref ?? '')))),
          kind: holder ? `in ${holder.data.title || 'a group'}` : n.data.shelf ? 'on the shelf' : 'tucked away',
        }
      })
    return [...shown, ...away]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rf])
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const list = all.filter(c => words.every(w => c.name.toLowerCase().includes(w))).slice(0, 12)
  const pick = (i: number) => list[i] && onPick(list[i].id)
  return (
    <div className="goto" role="dialog" aria-label="Go to a card" onPointerDown={e => e.target === e.currentTarget && onClose()}>
      <div className="goto-box">
        <input
          autoFocus
          className="goto-input"
          placeholder="Go to a card or group"
          aria-label="Go to"
          value={q}
          onChange={e => {
            setQ(e.target.value)
            setAt(0)
          }}
          onKeyDown={e => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'Enter') pick(at)
            else if (e.key === 'ArrowDown' || e.key === 'Tab') {
              e.preventDefault()
              setAt(a => Math.min(list.length - 1, a + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setAt(a => Math.max(0, a - 1))
            }
          }}
        />
        <div className="goto-list" role="listbox" aria-label="Cards and groups">
          {list.length === 0 && <p className="goto-none">Nothing on this board by that name</p>}
          {list.map((c, i) => (
            <button key={c.id} type="button" role="option" aria-selected={i === at} className={cn('goto-item', i === at && 'is-at')} onMouseEnter={() => setAt(i)} onClick={() => pick(i)}>
              <span className="truncate">{c.name}</span>
              {c.kind && <span className="goto-kind">{c.kind}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// Drawing on the board itself: freehand lines, boxes and words around and between the cards (pictures have their own
// editor, views/ImageEditor). The drawings live in flow coordinates, so they pan and zoom with the board, and each shows
// only in the space it was drawn in. Behind the cards (ViewportPortal, under the nodes); while draw mode is on, a clear
// sheet over the board takes the mouse, so a drag draws instead of moving a card. Outside draw mode a drawing is picked
// by a click on it (DrawPick), moved by a drag, and written again by a double-click (a text).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ViewportPortal, getViewportForBounds, useReactFlow, useStore, type ReactFlowInstance } from '@xyflow/react'
import { Check, Eraser, Pencil, Square, Type, X } from 'lucide-react'
import { contentsOf, heldBy, isSection, strayIds, useBoard, type CardNode } from './board'
import type { DrawColor, Drawing } from './api'
import { onEvent, useLocal } from './lib'
import { copyPng } from './lib/markup'
import { TEXT_LINE, TEXT_MAX, TEXT_SIZE, WIDTH, boundsOf, touches, unionOf, type Pt, type Rect } from './drawGeo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useSurface } from './useSurface'

export { touches } from './drawGeo'
type Tool = 'pen' | 'box' | 'text' | 'eraser'

export const DRAW_COLORS: DrawColor[] = ['ink', 'red', 'orange', 'green', 'blue']
export const DRAW_NAMES: Record<DrawColor, string> = { ink: 'Ink', red: 'Red', orange: 'Orange', green: 'Green', blue: 'Blue' }
const THIN = 2 // a stroke point closer than this to the last one adds nothing
const REACH = 6 // screen pixels a click or the eraser reaches round the line
const SECTION_OFFER_MS = 8000 // how long "Make a section of these cards" waits by a finished loop

/** Show everything (0, the dock, the board menu): the cards showing and this space's drawings, all in view. React
 *  Flow's own fitView knows only the cards: a drawing on its own was left off screen. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fitEverything(rf: ReactFlowInstance<any, any>, drawings: Drawing[], space: string) {
  const rects: Rect[] = drawings.filter(d => d.space === space).map(boundsOf)
  // (a card stranded far away isn't fitted: it would zoom the view out until nothing can be seen)
  const all = rf.getNodes().filter(n => !n.hidden)
  const lost = strayIds(all.map(n => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.measured?.width ?? n.width ?? 300, h: n.measured?.height ?? n.height ?? 300 })))
  const shown = all.filter(n => !lost.has(n.id))
  if (shown.length) {
    const b = rf.getNodesBounds(shown)
    rects.push({ x: b.x, y: b.y, w: b.width, h: b.height })
  }
  const el = document.querySelector<HTMLElement>('.react-flow')
  if (!rects.length || !el) return
  const u = unionOf(rects)
  rf.setViewport(getViewportForBounds({ x: u.x, y: u.y, width: u.w, height: u.h }, el.clientWidth, el.clientHeight, 0.15, 1, 0.15), { duration: 320 })
}

/** The colour as the theme has it (styles.css), so it reads on the dark board and the light one. */
export const inkOf = (c: DrawColor) => `var(--draw-${c})`

/** The path of a stroke; one point is a dot (a zero-length line with round caps). */
const pathOf = (pts: Pt[]) => (pts.length === 1 ? `M${pts[0][0]} ${pts[0][1]}l0 0` : pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(''))

/** The baseline of a text's first line, below its top: a line is 1.3 times the size tall, the letters sit in it. */
const BASE = 0.95 * TEXT_SIZE

function Words({ d }: { d: Pick<Drawing, 'color' | 'at' | 'text'> }) {
  if (!d.at) return null
  const lines = (d.text ?? '').split('\n')
  return (
    <text xmlSpace="preserve" style={{ fill: inkOf(d.color), stroke: 'none', fontSize: TEXT_SIZE, fontFamily: 'var(--font-sans)', whiteSpace: 'pre' }}>
      {lines.map((l, i) => (
        <tspan key={i} x={d.at!.x} y={d.at!.y + BASE + i * TEXT_LINE * TEXT_SIZE}>
          {l || ' '}
        </tspan>
      ))}
    </text>
  )
}

function Shape({ d }: { d: Pick<Drawing, 'kind' | 'color' | 'points' | 'rect' | 'at' | 'text'> }) {
  const style = { stroke: inkOf(d.color) }
  if (d.kind === 'text') return <Words d={d} />
  if (d.kind === 'box' && d.rect) return <rect x={d.rect.x} y={d.rect.y} width={d.rect.w} height={d.rect.h} rx={8} style={style} />
  return d.points ? <path d={pathOf(d.points)} style={style} /> : null
}

const SHAPES = { fill: 'none', strokeWidth: WIDTH, strokeLinecap: 'round', strokeLinejoin: 'round', overflow: 'visible' } as const

// ---- the text being written (kept outside React so a click that starts another can finish this one first) --------
type Edit = { id?: string; at: { x: number; y: number }; color: DrawColor; text: string; stamp: number }
let editing: Edit | null = null
let finishEditing: (() => void) | null = null
const editWatchers = new Set<() => void>()
const setEditing = (e: Edit | null) => {
  editing = e
  editWatchers.forEach(f => f())
}
/** Opens the text box at a spot on the board (a new text), or on a text that is there already. */
export function openTextEdit(e: Omit<Edit, 'stamp'>) {
  finishEditing?.() // what was being written is kept first
  setEditing({ ...e, stamp: Date.now() + Math.random() })
}
const useEditing = () => useSyncExternalStore(cb => (editWatchers.add(cb), () => void editWatchers.delete(cb)), () => editing)

/** Where the cards are (not sections), as "x,y,w,h;…": a drawing that lies on one of them is drawn over the cards. */
const cardBoxes = (nodes: { id: string; type?: string; hidden?: boolean; position: { x: number; y: number }; width?: number; height?: number; measured?: { width?: number; height?: number } }[]) =>
  nodes
    .filter(n => !n.hidden && n.type !== 'section')
    .map(n => [n.position.x, n.position.y, n.width ?? n.measured?.width ?? 0, n.height ?? n.measured?.height ?? 0].map(Math.round).join(','))
    .join(';')

/** A drawing on a card: all of it inside one card (a little past its edge allowed), as a ring round some cells or a
 * bar is, or words that run onto one (a ring's label beside a bar). Those are drawn over the cards, so they show; the
 * rest stay behind them. */
export function onACard(d: Drawing, boxes: Rect[]) {
  const b = boundsOf(d)
  const m = 28
  if (d.kind === 'text') return boxes.some(c => c.w > 0 && b.x < c.x + c.w && b.x + b.w > c.x && b.y < c.y + c.h && b.y + b.h > c.y)
  return boxes.some(c => c.w > 0 && b.x >= c.x - m && b.y >= c.y - m && b.x + b.w <= c.x + c.w + m && b.y + b.h <= c.y + c.h + m)
}

/** The drawings of the space shown, under the cards (those on a card over it), and a dashed line round the ones
 * picked. Inside <ReactFlow>. */
export function Drawings() {
  const board = useBoard()
  const writing = useEditing()
  const boxesKey = useStore(s => cardBoxes(s.nodes))
  const here = board.drawings.filter(d => d.space === board.space)
  if (!here.length) return null
  const picked = new Set(board.pickedDrawings)
  const boxes: Rect[] = boxesKey ? boxesKey.split(';').map(k => { const [x, y, w, h] = k.split(',').map(Number); return { x, y, w, h } }) : []
  const over = new Set(here.filter(d => onACard(d, boxes)).map(d => d.id))
  // in Focus the other cards are folded aside and their drawings would be left floating where they were: only those on
  // a card shown stay
  const shown = board.focusing ? here.filter(d => over.has(d.id) || d.id === writing?.id) : here
  return (
    <ViewportPortal>
      {/* over the cards: rings and boxes drawn on a card (pointing at its cells or bars); the pointer goes through */}
      {over.size > 0 && (
        <svg width={1} height={1} className="pointer-events-none absolute top-0 left-0" style={{ ...SHAPES, zIndex: 2000 }} aria-hidden data-testid="drawings-over">
          {here.map(d => (over.has(d.id) && d.id !== writing?.id ? <g key={d.id} data-drawing={d.id}><Shape d={d} /></g> : null))}
        </svg>
      )}
      {/* z-index -1: behind the arrows and the cards, inside the board's own layer */}
      <svg width={1} height={1} className="pointer-events-none absolute top-0 left-0" style={{ ...SHAPES, zIndex: -1 }} aria-hidden data-testid="drawings">
        {shown.map(d => (d.id === writing?.id || over.has(d.id) ? null : <g key={d.id} data-drawing={d.id}><Shape d={d} /></g>))}
        <g data-testid="draw-outlines">
          {here
            .filter(d => picked.has(d.id))
            .map(d => {
              const b = boundsOf(d)
              const pad = 6
              return <rect key={d.id} className="draw-outline" data-draw={d.id} x={b.x - pad} y={b.y - pad} width={b.w + pad * 2} height={b.h + pad * 2} rx={6} />
            })}
        </g>
      </svg>
    </ViewportPortal>
  )
}

/** The drawing under a spot on the board (the one on top of any others), if one is there. */
export function drawingAt(drawings: Drawing[], space: string, p: Pt, zoom: number) {
  return [...drawings].reverse().find(d => d.space === space && touches(d, p, REACH / zoom))
}

/**
 * Outside draw mode: a click on a drawing's line (on empty board: a card on top wins) picks it, Shift or Ctrl adds or
 * takes it off the pick, a drag moves what's picked, a double-click on a text writes it again. The pointer is caught on
 * the way down to the board, before React Flow's own (which would start a selection box or deselect), only when it is
 * on a drawing. Right-click and the keys are in App.
 */
export function DrawPick() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const live = useRef(board)
  live.current = board
  useEffect(() => {
    const el = document.querySelector('.board')
    if (!el) return
    let swallow = false // this gesture is on a drawing: its mouse events and click are ours
    let drag: { ids: string[]; /** the cards picked with them (Ctrl+A), which move along */ cards: Set<string>; at: Pt; from: { x: number; y: number }; moved: boolean; solo: string } | null = null
    const flow = (e: MouseEvent) => {
      const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
      return [p.x, p.y] as Pt
    }
    const onPane = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.('.react-flow__pane')
    const hit = (e: MouseEvent) => (onPane(e) ? drawingAt(live.current.drawings, live.current.space, flow(e), rf.getZoom()) : undefined)
    // (React Flow has the cards inside its pane)
    const onCard = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.('.react-flow__node')
    // a picked drawing can be taken anywhere inside its dashed outline, not only on its thin line (a loop is mostly empty)
    const inPicked = (e: MouseEvent) => {
      if (!onPane(e)) return undefined
      // (cards picked with it, Ctrl+A: a press on a card inside a ring is the card's)
      if (onCard(e) && rf.getNodes().some(n => n.selected)) return undefined
      const b = live.current
      const [px, py] = flow(e)
      const pad = 6
      return b.drawings.find(d => b.pickedDrawings.includes(d.id) && d.space === b.space && (r => px >= r.x - pad && px <= r.x + r.w + pad && py >= r.y - pad && py <= r.y + r.h + pad)(boundsOf(d)))
    }
    /** The cards picked (a group with what is in it), but locked ones. */
    const pickedCards = () => {
      const all = rf.getNodes()
      const out = new Set<string>()
      for (const n of all) if (n.selected && !n.hidden) for (const m of isSection(n) ? [n, ...contentsOf(n, all), ...heldBy(n.id, all)] : [n]) if (!m.data.locked) out.add(m.id)
      return out
    }
    const down = (e: PointerEvent) => {
      swallow = false
      const b = live.current
      if (e.button !== 0 || b.drawing) return
      const d = hit(e) ?? (e.shiftKey || e.ctrlKey || e.metaKey ? undefined : inPicked(e))
      if (!d) {
        // empty board: nothing is picked any more (Shift keeps the pick, as it does for cards). A press on a card picks
        // the card, which lets the drawings go, unless it's one of those picked with them: that may be a drag of it all
        if (b.pickedDrawings.length && onPane(e) && !onCard(e) && !(e.shiftKey || e.ctrlKey || e.metaKey)) b.pickDrawings([])
        return
      }
      swallow = true
      e.stopPropagation()
      ;(document.activeElement as HTMLElement | null)?.blur() // typing in a note stops: the keys are for the drawing now
      const add = e.shiftKey || e.ctrlKey || e.metaKey
      let ids = b.pickedDrawings
      let alone = false
      if (add) {
        ids = ids.includes(d.id) ? ids.filter(i => i !== d.id) : [...ids, d.id]
        b.pickDrawings(ids, rf.getNodes().filter(n => n.selected).map(n => n.id))
        if (!ids.includes(d.id)) return // taken off the pick: no drag
      } else if (!ids.includes(d.id)) {
        ids = [d.id]
        b.pickDrawings(ids)
        alone = true
      }
      drag = { ids, cards: alone ? new Set() : pickedCards(), at: flow(e), from: { x: e.clientX, y: e.clientY }, moved: false, solo: add ? '' : d.id }
      addEventListener('pointermove', move)
      addEventListener('pointerup', up)
      addEventListener('pointercancel', up)
    }
    const move = (e: PointerEvent) => {
      if (!drag) return
      if (!drag.moved && Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y) < 3) return
      const p = flow(e)
      // one Undo for the whole drag: the first step is remembered, the rest are the same
      const [dx, dy] = [p[0] - drag.at[0], p[1] - drag.at[1]]
      const { cards } = drag
      live.current.moveDrawings(drag.ids, dx, dy, drag.moved)
      if (cards.size) {
        rf.setNodes(ns => ns.map(n => (cards.has(n.id) ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)))
        live.current.persist()
      }
      drag.at = p
      drag.moved = true
    }
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      // a click on one of several picked narrows it to that one
      if (drag && !drag.moved && drag.solo && (drag.ids.length > 1 || drag.cards.size)) live.current.pickDrawings([drag.solo])
      drag = null
    }
    // (the mouse events that follow a pointer on a drawing, and the click, don't reach the board either)
    const mouse = (e: Event) => {
      if (swallow) e.stopPropagation()
    }
    const click = (e: Event) => {
      if (!swallow) return
      swallow = false
      e.stopPropagation()
    }
    const dbl = (e: Event) => {
      const d = hit(e as MouseEvent)
      if (!d || d.kind !== 'text' || !d.at) return
      e.stopPropagation() // (React Flow zooms in on a double-click on the board)
      openTextEdit({ id: d.id, at: d.at, color: d.color, text: d.text ?? '' })
    }
    // the pointer says what a press would do: move what's picked, or pick the drawing under it
    const hover = (e: PointerEvent) => {
      if (drag || live.current.drawing || e.buttons) return
      const c = inPicked(e) ? 'move' : hit(e) ? 'pointer' : ''
      if ((el as HTMLElement).style.cursor !== c) (el as HTMLElement).style.cursor = c
    }
    // the press is caught on the window, before React's own listener at the root: caught on the board, React Flow has
    // already started its selection box by then (it showed while a drawing was dragged)
    const press = (e: PointerEvent) => {
      if (el.contains(e.target as Node)) down(e)
    }
    el.addEventListener('pointermove', hover as EventListener)
    addEventListener('pointerdown', press, true)
    el.addEventListener('mousedown', mouse, true)
    el.addEventListener('mouseup', mouse, true)
    el.addEventListener('click', click, true)
    el.addEventListener('dblclick', dbl, true)
    return () => {
      el.removeEventListener('pointermove', hover as EventListener)
      ;(el as HTMLElement).style.cursor = ''
      removeEventListener('pointerdown', press, true)
      el.removeEventListener('mousedown', mouse, true)
      el.removeEventListener('mouseup', mouse, true)
      el.removeEventListener('click', click, true)
      el.removeEventListener('dblclick', dbl, true)
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
    }
  }, [rf])
  return null
}

/** The box where a text is written: over the board, where the words will be, as big as they will be. */
export function DrawText() {
  const board = useBoard()
  const edit = useEditing()
  const [x, y, zoom] = useStore(s => s.transform)
  const box = useRef<HTMLTextAreaElement>(null)
  // the board it was begun on: Claude may show another before it's finished
  const begun = useRef({ stamp: 0, space: board.space })
  if (edit && begun.current.stamp !== edit.stamp) begun.current = { stamp: edit.stamp, space: board.space }
  // what's written is kept when the box is left (a click elsewhere, Esc, or another text started); once
  const finish = () => {
    if (!edit || editing?.stamp !== edit.stamp) return
    const text = (box.current?.value ?? edit.text).replace(/\s+$/, '').slice(0, TEXT_MAX)
    setEditing(null)
    finishEditing = null
    if (edit.id) {
      if (text !== edit.text) board.setDrawingText(edit.id, text)
    } else if (text.trim()) board.addDrawing({ kind: 'text', color: edit.color, at: edit.at, text, space: begun.current.space })
  }
  useEffect(() => {
    finishEditing = edit ? finish : null
    return () => {
      finishEditing = null
    }
  })
  useEffect(() => {
    if (!edit) return
    const t = setTimeout(() => {
      box.current?.focus()
      box.current?.setSelectionRange(box.current.value.length, box.current.value.length)
    }, 40)
    return () => clearTimeout(t)
  }, [edit?.stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!edit) return null
  return (
    <textarea
      key={edit.stamp}
      ref={box}
      data-testid="draw-text"
      aria-label="Text on the board"
      className="draw-text"
      defaultValue={edit.text}
      rows={Math.max(1, edit.text.split('\n').length)}
      spellCheck={false}
      maxLength={TEXT_MAX}
      style={{ left: edit.at.x * zoom + x, top: edit.at.y * zoom + y, color: inkOf(edit.color), fontSize: TEXT_SIZE * zoom, lineHeight: TEXT_LINE }}
      onBlur={finish}
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          finish()
        }
      }}
      onPointerDown={e => e.stopPropagation()}
    />
  )
}

// ---- a picture of drawings, for the clipboard -------------------------------------------------------------------
const xml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)

/** Any CSS colour (the theme's oklch ones) as the plain rgb a picture file can have. */
function rgbOf(css: string) {
  const c = document.createElement('canvas')
  c.width = c.height = 1
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = css
  g.fillRect(0, 0, 1, 1)
  const [r, gr, b] = g.getImageData(0, 0, 1, 1).data
  return `rgb(${r},${gr},${b})`
}

/** The drawings as a PNG: 2x, on the board's background colour, 16 px of margin round. */
async function pictureOf(list: Drawing[]): Promise<Blob> {
  const root = getComputedStyle(document.documentElement)
  const ink = (c: DrawColor) => rgbOf(root.getPropertyValue(`--draw-${c}`).trim() || '#888')
  const bg = rgbOf(root.getPropertyValue('--background').trim() || '#000')
  const font = xml(getComputedStyle(document.body).fontFamily || 'sans-serif')
  const MARGIN = 16
  const edge = unionOf(list.map(boundsOf))
  const b = { x: edge.x - WIDTH / 2, y: edge.y - WIDTH / 2, w: edge.w + WIDTH, h: edge.h + WIDTH }
  const w = Math.ceil(b.w) + MARGIN * 2
  const h = Math.ceil(b.h) + MARGIN * 2
  const scale = Math.min(2, 8000 / Math.max(w, h))
  const parts = list.map(d => {
    const c = ink(d.color)
    if (d.kind === 'text' && d.at) {
      const lines = (d.text ?? '').split('\n')
      const tspans = lines.map((l, i) => `<tspan x="${d.at!.x}" y="${d.at!.y + BASE + i * TEXT_LINE * TEXT_SIZE}">${xml(l) || ' '}</tspan>`).join('')
      return `<text xml:space="preserve" fill="${c}" font-size="${TEXT_SIZE}" font-family="${font}">${tspans}</text>`
    }
    const line = `fill="none" stroke="${c}" stroke-width="${WIDTH}" stroke-linecap="round" stroke-linejoin="round"`
    if (d.kind === 'box' && d.rect) return `<rect x="${d.rect.x}" y="${d.rect.y}" width="${d.rect.w}" height="${d.rect.h}" rx="8" ${line}/>`
    return `<path d="${pathOf(d.points ?? [])}" ${line}/>`
  })
  const vb = `${b.x - MARGIN} ${b.y - MARGIN} ${w} ${h}`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}" viewBox="${vb}"><rect x="${b.x - MARGIN}" y="${b.y - MARGIN}" width="${w}" height="${h}" fill="${bg}"/>${parts.join('')}</svg>`
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => reject(new Error("Couldn't copy the drawing"))
    i.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Couldn't copy the drawing"))), 'image/png'))
}

/** The drawings on the clipboard as a picture, to paste into a chat or a document. Start it from the click itself. */
export const copyDrawings = (list: Drawing[]) => copyPng(pictureOf(list))

/** A box from the corner where the drag began to where it is now, whichever way it went. */
const boxOf = (a: Pt, b: Pt) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) })

type Draft = { kind: 'pen'; points: Pt[] } | { kind: 'box'; from: Pt; to: Pt }

/** The sheet over the board while drawing, and the strip of tools. The tool and colour used last are kept, through a
 *  reload too (the eraser isn't: the next drawing starts with the tool before it). */
export function DrawTools() {
  const board = useBoard()
  const rf = useReactFlow()
  const [lastTool, setLastTool] = useLocal<Tool>('draw.tool', 'pen')
  const [lastColor, setColor] = useLocal<DrawColor>('draw.color', 'ink')
  const color = DRAW_COLORS.includes(lastColor) ? lastColor : 'ink'
  const [tool, pickTool] = useState<Tool>(['pen', 'box', 'text'].includes(lastTool) ? lastTool : 'pen')
  const setTool = useCallback(
    (t: Tool) => {
      pickTool(t)
      if (t !== 'eraser') setLastTool(t)
    },
    [setLastTool],
  )
  const [draft, setDraft] = useState<Draft | null>(null)
  // a loop or box just finished round cards: the offer to make a section of them, by its end
  const [offer, setOffer] = useState<{ id: string; cards: number; at: Pt; edge: Rect } | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const rubbing = useRef(false)
  const [x, y, zoom] = useStore(s => s.transform)
  // T picks the text tool (App passes the key on while drawing)
  useEffect(() => onEvent('draw-tool', (t: Tool) => setTool(t)), [setTool])
  // the offer goes after a few seconds, with Done or Esc (draw mode ending), and when another stroke starts
  useEffect(() => {
    if (!offer) return
    const t = setTimeout(() => setOffer(null), SECTION_OFFER_MS)
    return () => clearTimeout(t)
  }, [offer])
  useEffect(() => {
    if (board.drawing) return
    setOffer(null)
    // (left mid-stroke, by Esc or Done: the half-drawn stroke goes, never left to show up the next time)
    draftRef.current = null
    setDraft(null)
    rubbing.current = false
  }, [board.drawing])
  // on the overlay stack, so Esc leaves draw mode before anything opened earlier (a tour it was started over)
  useSurface('draw', board.drawing, { layer: 'panel', esc: () => board.setDrawing(false), el: () => document.querySelector('.draw-sheet') })
  if (!board.drawing) return null

  const at = (e: React.PointerEvent): Pt => {
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    return [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]
  }
  const keep = (d: Draft | null) => {
    draftRef.current = d
    setDraft(d)
  }
  // the eraser takes every drawing under the pointer; one drag is one Undo
  const rub = (p: Pt) => {
    const hit = board.drawings.filter(d => d.space === board.space && touches(d, p, REACH / zoom)).map(d => d.id)
    if (!hit.length) return
    board.eraseDrawings(hit, rubbing.current)
    rubbing.current = true
  }

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    setOffer(null)
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = at(e)
    if (tool === 'eraser') {
      rubbing.current = false
      rub(p)
    } else if (tool === 'text') openTextEdit({ at: { x: p[0], y: p[1] }, color, text: '' })
    else keep(tool === 'pen' ? { kind: 'pen', points: [p] } : { kind: 'box', from: p, to: p })
  }
  const move = (e: React.PointerEvent) => {
    const p = at(e)
    if (tool === 'eraser') {
      if (e.buttons & 1) rub(p)
      return
    }
    const d = draftRef.current
    if (!d) return
    if (d.kind === 'box') return keep({ ...d, to: p })
    // a point barely moved from the last one adds nothing
    const last = d.points[d.points.length - 1]
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= THIN) keep({ kind: 'pen', points: [...d.points, p] })
  }
  // whether a box touches a card of this space (not a section: a shape can be drawn in one)
  const overCards = (r: Rect) =>
    rf.getNodes().some(n => {
      if (n.hidden || n.type === 'section') return false
      const w = n.measured?.width ?? n.width ?? 0
      const h = n.measured?.height ?? n.height ?? 0
      return n.position.x < r.x + r.w && n.position.x + w > r.x && n.position.y < r.y + r.h && n.position.y + h > r.y
    })
  const up = (e: React.PointerEvent) => {
    const d = draftRef.current
    keep(null)
    if (!d) return
    let made: Omit<Drawing, 'id' | 'space'> | null = null
    let end = at(e)
    if (d.kind === 'pen') {
      // the end of the stroke is where the mouse was let go
      const last = d.points[d.points.length - 1]
      made = { kind: 'pen', color, points: end[0] === last[0] && end[1] === last[1] ? d.points : [...d.points, end] }
    } else {
      const rect = boxOf(d.from, d.to)
      // a click with no drag isn't a box
      if (rect.w >= 3 || rect.h >= 3) made = { kind: 'box', color, rect }
      end = d.to
    }
    if (!made) return
    // a box on empty board is a shape card, ready to type: the same card an agent makes, one text in it, an outline until
    // you fill it (right-click), joined by arrows. A box over or round cards stays a drawing (a mark on them; round
    // them, it offers a section), and so does one drawn with Shift held (an outline only)
    if (made.kind === 'box' && made.rect && !e.shiftKey && made.rect.w >= 24 && made.rect.h >= 20 && !overCards(made.rect)) {
      board.setDrawing(false)
      board.addShape(made.rect, { hollow: true })
      return
    }
    const id = board.addDrawing(made)
    // a closed shape with cards in it: offer to make them a section
    const cards = board.cardsIn(made, zoom)
    if (cards.length) setOffer({ id, cards: cards.length, at: end, edge: boundsOf(made) })
  }
  // the wheel still moves around the board (the sheet is over it, so it's passed on)
  const wheel = (e: React.WheelEvent) => rf.setViewport({ x: x - e.deltaX, y: y - e.deltaY, zoom })

  const tools: { id: Tool; label: string; icon: typeof Pencil }[] = [
    { id: 'pen', label: 'Pen', icon: Pencil },
    { id: 'box', label: 'Box', icon: Square },
    { id: 'text', label: 'Text', icon: Type },
    { id: 'eraser', label: 'Eraser', icon: Eraser },
  ]
  // the offer sits to the right of the shape, level with its middle (to its left when there's no room), and always
  // on screen: a shape that runs off the edge still shows it, clear of the draw strip at the bottom
  const pill = offer && (() => {
    const W = 260
    const H = 36
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
    const right = (offer.edge.x + offer.edge.w) * zoom + x + 12
    const left = right + W <= innerWidth - 8 ? right : offer.edge.x * zoom + x - W - 12
    return { left: clamp(left, 8, innerWidth - W - 8), top: clamp((offer.edge.y + offer.edge.h / 2) * zoom + y - H / 2, 64, innerHeight - H - 140) }
  })()
  return (
    <>
      <div
        data-testid="draw-sheet"
        className="draw-sheet"
        style={{ cursor: tool === 'eraser' ? 'cell' : tool === 'text' ? 'text' : 'crosshair' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => keep(null)}
        onWheel={wheel}
      >
        {draft && (
          <svg className="size-full" aria-hidden>
            <g transform={`translate(${x} ${y}) scale(${zoom})`} style={SHAPES}>
              <Shape d={draft.kind === 'pen' ? { kind: 'pen', color, points: draft.points } : { kind: 'box', color, rect: boxOf(draft.from, draft.to) }} />
            </g>
          </svg>
        )}
      </div>
      {offer && pill && (
        <div className="draw-offer glass" style={pill} data-testid="draw-offer">
          <button
            type="button"
            className="draw-offer-go"
            onClick={() => {
              setOffer(null)
              board.drawingToSection(offer.id)
              board.setDrawing(false)
            }}
          >
            Make a group of {offer.cards === 1 ? 'this card' : `these ${offer.cards} cards`}
          </button>
          <button type="button" aria-label="Dismiss" className="draw-offer-x" onClick={() => setOffer(null)}>
            <X className="size-[13px]" strokeWidth={2} />
          </button>
        </div>
      )}
      <div className="draw-strip glass" role="toolbar" aria-label="Draw">
        {tools.map(t => (
          <Tooltip key={t.id}>
            <TooltipTrigger asChild>
              <button type="button" aria-label={t.label} aria-pressed={tool === t.id} onClick={() => setTool(t.id)} className={cn('corner-btn', tool === t.id && 'is-on')}>
                <t.icon className="size-[16px]" strokeWidth={1.75} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={8}>
              {t.label}
              {t.id === 'text' && <span className="ml-2 opacity-60">T</span>}
              {t.id === 'box' && <span className="ml-2 opacity-60">a shape to type in · Shift: outline only</span>}
            </TooltipContent>
          </Tooltip>
        ))}
        <span className="corner-sep" />
        {DRAW_COLORS.map(c => (
          <Tooltip key={c}>
            <TooltipTrigger asChild>
              <button type="button" aria-label={`Colour: ${c}`} aria-pressed={color === c} onClick={() => setColor(c)} className={cn('draw-swatch', color === c && 'is-on')} style={{ background: inkOf(c) }} />
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={8}>{DRAW_NAMES[c]}</TooltipContent>
          </Tooltip>
        ))}
        <span className="corner-sep" />
        <button type="button" onClick={() => board.setDrawing(false)} className="draw-done">
          <Check className="size-[15px]" strokeWidth={2} />
          Done
        </button>
      </div>
    </>
  )
}

/** A drawn box (from before the Box tool made shapes) becomes a shape card where it is, with the words of the texts written inside it (top to
 * bottom), and those drawings go: one Undo. */
export function toShape(board: { drawings: Drawing[]; space: string; addShape: (box: { x: number; y: number; w: number; h: number }, shape?: { text?: string; hollow?: boolean }, erase?: string[]) => string }, id: string) {
  const box = board.drawings.find(d => d.id === id)
  if (!box?.rect) return
  const r = box.rect
  const inside = board.drawings
    .filter(d => d.kind === 'text' && d.space === box.space && d.at && d.at.x >= r.x - 4 && d.at.x <= r.x + r.w && d.at.y >= r.y - 4 && d.at.y <= r.y + r.h)
    .sort((a, b) => a.at!.y - b.at!.y || a.at!.x - b.at!.x)
  return board.addShape(r, { hollow: true, text: inside.map(d => (d.text ?? '').trim()).filter(Boolean).join('\n\n') }, [id, ...inside.map(d => d.id)])
}

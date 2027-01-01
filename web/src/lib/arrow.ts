// Where an arrow between two cards goes, with nothing of the board in it: the board's arrows (cards/Arrow.tsx) and the
// phone's page (web/phone) draw the same lines.
import { getSmoothStepPath, Position } from '@xyflow/react'
import type { Side } from '../api'

const POS: Record<Side, Position> = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left }

export const boxOf = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, cx: x + w / 2, cy: y + h / 2 })
export type Box = ReturnType<typeof boxOf>

/** The side of a that faces b: left or right when they sit more side by side than one above the other. */
function facing(a: Box, b: Box): Side {
  const dx = b.cx - a.cx
  const dy = b.cy - a.cy
  const across = Math.abs(dx) / Math.max(1, a.w / 2 + b.w / 2)
  const down = Math.abs(dy) / Math.max(1, a.h / 2 + b.h / 2)
  if (across >= down) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'bottom' : 'top'
}

/** Where an arrow meets a side: its middle, or, with several arrows on that side, spread along it (`at` of `of`),
 * around the middle (`mid`: the place that sits at the middle, which is the arrow to a card in line, if there is one). */
function point(b: Box, side: Side, at = 0, of = 1, mid = (of - 1) / 2) {
  const along = side === 'top' || side === 'bottom' ? b.w : b.h
  const step = Math.min(28, along / (of + 1))
  const d = (at - mid) * step
  if (side === 'top') return { x: b.cx + d, y: b.y }
  if (side === 'bottom') return { x: b.cx + d, y: b.y + b.h }
  if (side === 'left') return { x: b.x, y: b.cy + d }
  return { x: b.x + b.w, y: b.cy + d }
}

type Linked = { id: string; source: string; target: string; data?: { fromSide?: Side; toSide?: Side } }
type End = { id: string; key: number }
/** The place of an arrow with no other on its sides. */
export const ALONE = '0,1,0,0,1,0'

/** Where every arrow sits on its sides, worked out once for all of them (not once by each arrow: that is every arrow
 * looking at every arrow, on every frame of a pan). The arrows that meet a card on one side are ordered along it by
 * where their other card is, and each one's place among them: so two arrows on one side don't start from the same
 * point and run on top of each other. The place that sits at the middle is the arrow to a card in line with this one
 * (their middles level), so that arrow runs straight; with none, the middle of them all. The answer for an arrow is
 * "from-place,of,mid,to-place,of,mid". `boxFor`: a card's box, or null when it isn't shown. */
export function placesOf(links: Linked[], boxFor: (id: string) => Box | null) {
  const groups = new Map<string, { mine: number; on: End[] }>()
  const ends = new Map<string, [string, string]>()
  const add = (e: Linked, card: string, other: string, pinned: Side | undefined, which: 0 | 1) => {
    const H = boxFor(card)
    const O = boxFor(other)
    if (!H || !O) return
    const side = pinned ?? facing(H, O)
    const across = side === 'top' || side === 'bottom'
    const k = `${card}|${side}`
    let g = groups.get(k)
    if (!g) groups.set(k, (g = { mine: across ? H.cx : H.cy, on: [] }))
    g.on.push({ id: e.id, key: across ? O.cx : O.cy })
    const was = ends.get(e.id) || ['', '']
    was[which] = k
    ends.set(e.id, was)
  }
  for (const e of links) {
    add(e, e.source, e.target, e.data?.fromSide, 0)
    add(e, e.target, e.source, e.data?.toSide, 1)
  }
  for (const g of groups.values()) g.on.sort((a, b) => a.key - b.key || a.id.localeCompare(b.id))
  const at = (k: string, id: string) => {
    const g = k && groups.get(k)
    const i = g ? g.on.findIndex(x => x.id === id) : -1
    if (!g || i < 0) return '0,1,0'
    const level = g.on.findIndex(x => Math.abs(x.key - g.mine) < 1.5)
    return `${i},${g.on.length},${level >= 0 ? level : (g.on.length - 1) / 2}`
  }
  const places = new Map<string, string>()
  for (const e of links) {
    const [f = '', t = ''] = ends.get(e.id) || []
    places.set(e.id, `${at(f, e.id)},${at(t, e.id)}`)
  }
  return places
}

/** An arrowhead whose tip is at p, pointing into a card through its side. */
function head(p: { x: number; y: number }, side: Side) {
  const L = 11
  const W = 5.5
  const [dx, dy] = side === 'top' ? [0, 1] : side === 'bottom' ? [0, -1] : side === 'left' ? [1, 0] : [-1, 0]
  const bx = p.x - dx * L
  const by = p.y - dy * L
  return `M ${p.x} ${p.y} L ${bx - dy * W} ${by + dx * W} L ${bx + dy * W} ${by - dx * W} Z`
}

/** An arrow from A to B: its line, where its label sits, and a head for each end. An arrow always leaves and reaches the
 * middle of a side, or spreads around it with others there (`place`, see placesOf); it runs straight when the two cards
 * are in line, which dragging one near level with the other snaps them into: see snapToLinked. */
export function arrowBetween(A: Box, B: Box, sides: { fromSide?: Side; toSide?: Side } | undefined, place: string) {
  const fromSide = sides?.fromSide ?? facing(A, B)
  const toSide = sides?.toSide ?? facing(B, A)
  const [fi, fn, fm, ti, tn, tm] = place.split(',').map(Number)
  const s = point(A, fromSide, fi, fn, fm)
  const t = point(B, toSide, ti, tn, tm)
  // the first and last legs stand 22 off each card, less when the cards are close (so it doesn't double back)
  const gap = Math.max(Math.abs(t.x - s.x), Math.abs(t.y - s.y))
  const offset = Math.max(4, Math.min(22, gap / 2 - 2))
  const [path, lx, ly] = getSmoothStepPath({ sourceX: s.x, sourceY: s.y, sourcePosition: POS[fromSide], targetX: t.x, targetY: t.y, targetPosition: POS[toSide], borderRadius: 14, offset })
  return { path, lx, ly, start: head(s, fromSide), end: head(t, toSide) }
}

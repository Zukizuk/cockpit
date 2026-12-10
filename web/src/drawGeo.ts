// The geometry of the drawings, apart from React so it can be tested on its own (test/drawings.test.js): where each
// one lies, whether a point is on it, whether a stroke is closed, and which cards a closed shape holds.
import type { Drawing } from './api'

export type Pt = [number, number]
export type Rect = { x: number; y: number; w: number; h: number }
/** A card as these functions see it: where it lies on the board. */
export type Box = Rect & { id: string }

export const WIDTH = 3 // flow pixels: 3 on screen at 100%, bigger or smaller with the board
export const TEXT_SIZE = 18 // flow pixels: a text grows and shrinks with the board
export const TEXT_LINE = 1.3 // line height, times the size
export const TEXT_CHAR = 0.55 // the width of an average letter, times the size
export const TEXT_MAX = 2000 // characters

/** What a text takes up: its longest line by the number of lines (an estimate: the letters differ in width). */
export function textBounds(text: string, at: { x: number; y: number }): Rect {
  const lines = text.split('\n')
  const longest = Math.max(1, ...lines.map(l => l.length))
  return { x: at.x, y: at.y, w: Math.round(longest * TEXT_CHAR * TEXT_SIZE * 10) / 10, h: Math.round(lines.length * TEXT_LINE * TEXT_SIZE * 10) / 10 }
}

/** The box round a drawing (a stroke's line included: half its width out). */
export function boundsOf(d: Pick<Drawing, 'kind' | 'points' | 'rect' | 'at' | 'text'>): Rect {
  if (d.kind === 'text' && d.at) return textBounds(d.text ?? '', d.at)
  if (d.kind === 'box' && d.rect) return { ...d.rect }
  const pts = d.points ?? []
  if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 }
  const xs = pts.map(p => p[0])
  const ys = pts.map(p => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/** The box round several drawings. */
export function unionOf(rects: Rect[]): Rect {
  const x0 = Math.min(...rects.map(r => r.x))
  const y0 = Math.min(...rects.map(r => r.y))
  const x1 = Math.max(...rects.map(r => r.x + r.w))
  const y1 = Math.max(...rects.map(r => r.y + r.h))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** How far a point is from a segment. */
export function nearSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

/** Is the point on the drawing, give or take `reach` (flow pixels)? A box is its outline, not its inside; a text is
 * the box its words take up. */
export function touches(d: Drawing, p: Pt, reach: number) {
  const slack = reach + WIDTH / 2
  if (d.kind === 'text' && d.at) {
    const { x, y, w, h } = textBounds(d.text ?? '', d.at)
    return p[0] >= x - slack && p[0] <= x + w + slack && p[1] >= y - slack && p[1] <= y + h + slack
  }
  if (d.kind === 'box' && d.rect) {
    const { x, y, w, h } = d.rect
    const inOuter = p[0] >= x - slack && p[0] <= x + w + slack && p[1] >= y - slack && p[1] <= y + h + slack
    const inInner = p[0] > x + slack && p[0] < x + w - slack && p[1] > y + slack && p[1] < y + h - slack
    return inOuter && !inInner
  }
  const pts = d.points ?? []
  if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) <= slack
  return pts.some((a, i) => i > 0 && nearSegment(p, pts[i - 1], a) <= slack)
}

/** Is the point inside the polygon (its last point joined to its first)? */
export function pointInPolygon(p: Pt, poly: Pt[]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** How close a stroke's end must be to its start for it to count as a loop: 24 screen pixels, or a tenth of the
 * stroke's larger side if that is more. */
export const closeGap = (b: Rect, zoom = 1) => Math.max(24 / zoom, Math.max(b.w, b.h) / 10)

/** A pen stroke that comes back to where it began. (Tiny scribbles and dots aren't loops: the larger side must be at
 * least 30 screen pixels.) */
export function isLoop(pts: Pt[], zoom = 1) {
  if (pts.length < 3) return false
  const b = boundsOf({ kind: 'pen', points: pts })
  if (Math.max(b.w, b.h) < 30 / zoom) return false
  const a = pts[0]
  const z = pts[pts.length - 1]
  return Math.hypot(z[0] - a[0], z[1] - a[1]) <= closeGap(b, zoom)
}

/** What a drawing is: a loop (a closed stroke), a line (open), a box or a text. */
export const shapeOf = (d: Pick<Drawing, 'kind' | 'points'>, zoom = 1): 'loop' | 'line' | 'box' | 'text' =>
  d.kind === 'box' ? 'box' : d.kind === 'text' ? 'text' : isLoop(d.points ?? [], zoom) ? 'loop' : 'line'

/** The cards a closed shape holds: those whose middle lies inside it (a box: inside the rectangle; a loop: inside the
 * stroke, point in polygon), and that it is about as big as: a small ring on part of a card (round a row of a table,
 * a bar of a chart) points into that card, it doesn't hold it. Nothing for an open line or a text. Pass only the cards
 * that count (not sections, not those already in one). */
export function cardsInside(d: Pick<Drawing, 'kind' | 'points' | 'rect'>, cards: Box[], zoom = 1): string[] {
  const mid = (c: Box): Pt => [c.x + c.w / 2, c.y + c.h / 2]
  const b = boundsOf({ kind: d.kind, points: d.points, rect: d.rect })
  const bigEnough = (c: Box) => b.w >= c.w * 0.7 && b.h >= c.h * 0.7
  if (d.kind === 'box' && d.rect) {
    const { x, y, w, h } = d.rect
    return cards.filter(c => bigEnough(c) && mid(c)[0] >= x && mid(c)[0] <= x + w && mid(c)[1] >= y && mid(c)[1] <= y + h).map(c => c.id)
  }
  if (d.kind === 'pen' && isLoop(d.points ?? [], zoom)) return cards.filter(c => bigEnough(c) && pointInPolygon(mid(c), d.points!)).map(c => c.id)
  return []
}

/** How far a point is from a box (0 on or in it). */
export const gapToBox = (p: Pt, b: Rect) => Math.hypot(Math.max(b.x - p[0], 0, p[0] - (b.x + b.w)), Math.max(b.y - p[1], 0, p[1] - (b.y + b.h)))

/** The gap between two boxes (0 when they touch or overlap). */
export const gapBetween = (a: Rect, b: Rect) => Math.hypot(Math.max(b.x - (a.x + a.w), 0, a.x - (b.x + b.w)), Math.max(b.y - (a.y + a.h), 0, a.y - (b.y + b.h)))

/** The drawing shifted by (dx, dy). */
export function movedBy(d: Drawing, dx: number, dy: number): Drawing {
  const r = (n: number) => Math.round(n * 10) / 10
  if (d.kind === 'text' && d.at) return { ...d, at: { x: r(d.at.x + dx), y: r(d.at.y + dy) } }
  if (d.kind === 'box' && d.rect) return { ...d, rect: { ...d.rect, x: r(d.rect.x + dx), y: r(d.rect.y + dy) } }
  return { ...d, points: (d.points ?? []).map(([x, y]) => [r(x + dx), r(y + dy)] as Pt) }
}

/** Where the straight line between two boxes leaves one and reaches the other: along the line between their middles,
 * from the edge of the first to the edge of the second. */
export function betweenEdges(a: Rect, b: Rect): [Pt, Pt] {
  const ca: Pt = [a.x + a.w / 2, a.y + a.h / 2]
  const cb: Pt = [b.x + b.w / 2, b.y + b.h / 2]
  const dx = cb[0] - ca[0]
  const dy = cb[1] - ca[1]
  // how far along the line (from the middle, 0 to 1 = the other middle) its edge is
  const edge = (r: Rect, sx: number, sy: number) => {
    const tx = sx ? r.w / 2 / Math.abs(sx) : Infinity
    const ty = sy ? r.h / 2 / Math.abs(sy) : Infinity
    return Math.min(tx, ty)
  }
  const ta = Math.min(1, edge(a, dx, dy))
  const tb = Math.min(1, edge(b, dx, dy))
  const r1 = (n: number) => Math.round(n * 10) / 10
  return [
    [r1(ca[0] + dx * ta), r1(ca[1] + dy * ta)],
    [r1(cb[0] - dx * tb), r1(cb[1] - dy * tb)],
  ]
}

/**
 * A ring round a box as a hand would draw it: a slightly uneven oval that runs a little past where it began. The
 * same box always gives the same ring (no randomness). Points are in whatever units the box is in.
 */
export function ringAround(r: Rect, pad = 10): Pt[] {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2
  const ry = r.h / 2 + pad + Math.min(12, r.h * 0.12)
  // never a thin sliver round a tall bar: at least half as wide as it is tall
  const rx = Math.max(r.w / 2 + pad + Math.min(18, r.w * 0.06), ry * 0.5)
  const pts: Pt[] = []
  const N = 56
  const start = -Math.PI * 0.62
  const sweep = Math.PI * 2 * 1.025
  for (let i = 0; i <= N; i++) {
    const f = i / N
    const a = start + sweep * f
    // a little wider on one side, and drifting out as the hand comes round
    const wob = 1 + 0.035 * Math.sin(a * 3 + 0.7) + 0.03 * f
    pts.push([Math.round((cx + rx * wob * Math.cos(a)) * 10) / 10, Math.round((cy + ry * wob * Math.sin(a)) * 10) / 10])
  }
  return pts
}

// A drawing on the board as it's painted (a pen stroke, a box, words), with nothing of the board in it: the board
// (draw.tsx) and the phone's page (web/phone) draw the same lines.
import type { DrawColor, Drawing } from '../api'
import { TEXT_LINE, TEXT_SIZE, WIDTH, boundsOf, type Pt, type Rect } from '../drawGeo'

/** The colour as the theme has it (styles.css), so it reads on the dark board and the light one. */
export const inkOf = (c: DrawColor) => `var(--draw-${c})`

/** The path of a stroke; one point is a dot (a zero-length line with round caps). */
export const pathOf = (pts: Pt[]) => (pts.length === 1 ? `M${pts[0][0]} ${pts[0][1]}l0 0` : pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(''))

/** The baseline of a text's first line, below its top: a line is 1.3 times the size tall, the letters sit in it. */
export const BASE = 0.95 * TEXT_SIZE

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

/** One drawing, inside an <svg> with STROKE's style. */
export function DrawingShape({ d }: { d: Pick<Drawing, 'kind' | 'color' | 'points' | 'rect' | 'at' | 'text'> }) {
  const style = { stroke: inkOf(d.color) }
  if (d.kind === 'text') return <Words d={d} />
  if (d.kind === 'box' && d.rect) return <rect x={d.rect.x} y={d.rect.y} width={d.rect.w} height={d.rect.h} rx={8} style={style} />
  return d.points ? <path d={pathOf(d.points)} style={style} /> : null
}

export const STROKE = { fill: 'none', strokeWidth: WIDTH, strokeLinecap: 'round', strokeLinejoin: 'round', overflow: 'visible' } as const

/** A drawing on a card: all of it inside one card (a little past its edge allowed), as a ring round some cells or a
 * bar is, or words that run onto one (a ring's label beside a bar). Those are drawn over the cards, so they show; the
 * rest stay behind them. */
export function onACard(d: Pick<Drawing, 'kind' | 'points' | 'rect' | 'at' | 'text'>, boxes: Rect[]) {
  const b = boundsOf(d)
  const m = 28
  if (d.kind === 'text') return boxes.some(c => c.w > 0 && b.x < c.x + c.w && b.x + b.w > c.x && b.y < c.y + c.h && b.y + b.h > c.y)
  return boxes.some(c => c.w > 0 && b.x >= c.x - m && b.y >= c.y - m && b.x + b.w <= c.x + c.w + m && b.y + b.h <= c.y + c.h + m)
}

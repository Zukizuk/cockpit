// A diagram's shape as drawn, with nothing of the board in it: its outline and its words. Its card (cards/ShapeCard.tsx)
// and the phone's page (web/phone) both show it.
import { Fragment, type ReactNode } from 'react'
import type { ShapeData, ShapeKind } from '../api'

/** The outline of a kind, as an SVG path in a w × h box (1 in from the edge, so the line isn't cut). */
export function outlineOf(kind: ShapeKind, w: number, h: number): string {
  const a = 1
  const W = w - a
  const H = h - a
  const r = (rad: number) => `M${a + rad},${a} H${W - rad} Q${W},${a} ${W},${a + rad} V${H - rad} Q${W},${H} ${W - rad},${H} H${a + rad} Q${a},${H} ${a},${H - rad} V${a + rad} Q${a},${a} ${a + rad},${a} Z`
  switch (kind) {
    case 'rect':
      return r(3)
    case 'pill':
      return r(Math.min(h, w) / 2 - a)
    case 'ellipse':
      return `M${w / 2},${a} A${w / 2 - a},${h / 2 - a} 0 1 1 ${w / 2 - 0.01},${a} Z`
    case 'diamond':
      return `M${w / 2},${a} L${W},${h / 2} L${w / 2},${H} L${a},${h / 2} Z`
    case 'hexagon': {
      const d = Math.min(h / 2, w * 0.2)
      return `M${a + d},${a} H${W - d} L${W},${h / 2} L${W - d},${H} H${a + d} L${a},${h / 2} Z`
    }
    case 'parallelogram': {
      const d = Math.min(w * 0.18, h * 0.6)
      return `M${a + d},${a} H${W} L${W - d},${H} H${a} Z`
    }
    case 'database': {
      const e = Math.min(h * 0.14, 18)
      return `M${a},${a + e} A${w / 2 - a},${e} 0 0 1 ${W},${a + e} V${H - e} A${w / 2 - a},${e} 0 0 1 ${a},${H - e} Z M${a},${a + e} A${w / 2 - a},${e} 0 0 0 ${W},${a + e}`
    }
    case 'document': {
      const e = Math.min(h * 0.12, 16)
      return `M${a},${a} H${W} V${H - e} C${w * 0.75},${H - e * 2.6} ${w * 0.5},${H + e * 0.6} ${a},${H - e * 0.4} Z`
    }
    case 'cloud': {
      // bumps round an inner box, scaled to it
      const p = (x: number, y: number) => `${(x / 100) * w},${(y / 100) * h}`
      return `M${p(22, 88)} C${p(6, 88)} ${p(1, 70)} ${p(10, 58)} C${p(2, 40)} ${p(16, 22)} ${p(32, 28)} C${p(36, 8)} ${p(62, 4)} ${p(70, 20)} C${p(86, 10)} ${p(100, 28)} ${p(92, 46)} C${p(100, 60)} ${p(96, 86)} ${p(78, 88)} Z`
    }
    case 'person':
      return ''
    case 'text':
      return ''
    default:
      return r(Math.min(14, h / 3, w / 3))
  }
}

/** One line's marks: ***both***, **bold**, *italic*, `code`, [label](link) (shown as its label). */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`|\[([^\]]+)\]\([^)]*\))/g
  let at = 0
  let m: RegExpExecArray | null
  let k = 0
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(text.slice(at, m.index))
    if (m[2]) out.push(<b key={k++}><i>{m[2]}</i></b>)
    else if (m[3]) out.push(<b key={k++}>{m[3]}</b>)
    else if (m[4]) out.push(<i key={k++}>{m[4]}</i>)
    else if (m[5]) out.push(<code key={k++}>{m[5]}</code>)
    else if (m[6]) out.push(<u key={k++}>{m[6]}</u>)
    at = m.index + m[0].length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

/** A shape's words: lines, with "- " and "1. " lines as lists. */
export function ShapeWords({ text }: { text: string }) {
  const blocks: { list?: 'ul' | 'ol'; lines: string[]; start?: number }[] = []
  for (const line of text.split('\n')) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)
    const num = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    const list = bullet ? 'ul' : num ? 'ol' : undefined
    const words = bullet ? bullet[1] : num ? num[2] : line
    const last = blocks[blocks.length - 1]
    if (list && last?.list === list) last.lines.push(words)
    // (a list keeps the number it starts with: a block saying "2. Triage" reads 2, not 1)
    else blocks.push({ list, lines: [words], ...(num ? { start: Number(num[1]) } : {}) })
  }
  return (
    <>
      {blocks.map((b, i) =>
        b.list === 'ul' ? (
          <ul key={i}>{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</ul>
        ) : b.list === 'ol' ? (
          <ol key={i} start={b.start}>{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</ol>
        ) : (
          <Fragment key={i}>{b.lines.map((l, j) => (l.trim() ? <p key={j}>{inline(l)}</p> : <p key={j} className="shape-gap" />))}</Fragment>
        ),
      )}
    </>
  )
}

/** A shape's outline and fill, in its w × h box (words only have none). */
export function ShapeOutline({ shape, w, h }: { shape: ShapeData; w: number; h: number }) {
  const fill = shape.hollow ? 'none' : `var(--shape-${shape.color ?? 'white'})`
  if (shape.kind === 'text') return null
  const s = Math.min(h, w)
  return (
    <svg className="shape-outline" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      {shape.kind === 'person' ? (
        <>
          <circle cx={w / 2} cy={s * 0.2} r={s * 0.14} style={{ fill }} />
          <path d={`M${w / 2 - s * 0.28},${s * 0.62} Q${w / 2},${s * 0.28} ${w / 2 + s * 0.28},${s * 0.62} Z`} style={{ fill }} />
        </>
      ) : (
        <path d={outlineOf(shape.kind, w, h)} style={{ fill, stroke: shape.outline ? `var(--ink-${shape.outline})` : undefined }} />
      )}
    </svg>
  )
}

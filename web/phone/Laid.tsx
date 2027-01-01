// Cards as they lie on the board: a diagram on its own, or the whole board. Each is drawn as it looks there, from its
// first words and its small picture; its contents are fetched once it's in view and big enough to read.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Captions, EyeOff } from 'lucide-react'
import { createTwoFilesPatch } from 'diff'
import { Markdown, mermaidSvg } from '../src/components/Markdown'
import { ALONE, arrowBetween, boxOf as arrowBox, placesOf } from '../src/lib/arrow'
import { ChartFace } from '../src/lib/chart'
import { DrawingShape, STROKE, onACard } from '../src/lib/drawing'
import { ShapeOutline, ShapeWords } from '../src/lib/shape'
import { cn } from '../src/lib/utils'
import { boundsOf } from '../src/drawGeo'
import type { BoardLink } from '../src/api'
import { boxOf, roundAll } from './rows'
import { Pic, iconOf, kindOf, useChart, type TableBody } from './Faces'
import { Grid } from './Grid'
import { useAssets, usePiece, type PhoneCard, type PhoneIndex } from './store'
import './clean'

/** What's laid out, its size, and how far it's moved so that it starts at 0, 0. */
export function laidOut(cards: PhoneCard[], drawings: PhoneIndex['drawings'] = [], edge = 28) {
  const folded = new Set(cards.filter(c => c.t === 'section' && c.folded).map(c => c.id))
  // (a folded group's cards are in it, out of sight, as on the board)
  const shown = cards.filter(c => c.x !== undefined && !folded.has(c.inside ?? ''))
  const boxes = shown.map(c => {
    const b = boxOf(c)
    // (a group's name is above it)
    return c.t === 'section' ? { ...b, y: b.y - 34, h: b.h + 34 } : b
  })
  const round = boxes.length || drawings.length ? roundAll([...boxes, ...drawings.map(boundsOf)]) : { x: 0, y: 0, w: 1, h: 1 }
  return { shown, x: round.x - edge, y: round.y - edge, w: round.w + edge * 2, h: round.h + edge * 2 }
}
export type Layout = ReturnType<typeof laidOut>

/** The cards, arrows and drawings of a layout, to go inside a Zoom of its size. */
export const Laid = memo(function Laid({ layout, links, drawings = [] }: { layout: Layout; links: BoardLink[]; drawings?: PhoneIndex['drawings'] }) {
  const { shown, x, y } = layout
  const arrows = useMemo(() => {
    const at = new Map(shown.map(c => [c.id, arrowBox(c.x!, c.y!, c.w ?? 0, c.h ?? 0)]))
    const all = links.filter(l => at.has(l.from) && at.has(l.to))
    const places = placesOf(all.map(l => ({ id: l.id, source: l.from, target: l.to, data: l })), id => at.get(id) ?? null)
    return all.map(l => ({ l, ...arrowBetween(at.get(l.from)!, at.get(l.to)!, l, places.get(l.id) ?? ALONE) }))
  }, [shown, links])
  const on = useMemo(() => {
    const boxes = shown.filter(c => c.t !== 'section').map(boxOf)
    return new Set(drawings.filter(d => onACard(d, boxes)).map(d => d.id))
  }, [shown, drawings])
  const sections = shown.filter(c => c.t === 'section').sort((a, b) => (b.w ?? 0) * (b.h ?? 0) - (a.w ?? 0) * (a.h ?? 0))
  const ink = (l: BoardLink) => l.color && `ink-${l.color}`
  return (
    <div className="laid" style={{ transform: `translate(${-x}px, ${-y}px)` }}>
      {sections.map(c => (
        <Face key={c.id} c={c} />
      ))}
      <svg className="laid-over" style={STROKE} aria-hidden>
        {drawings.filter(d => !on.has(d.id)).map(d => <DrawingShape key={d.id} d={d} />)}
      </svg>
      <svg className="laid-over" aria-hidden>
        {arrows.map(({ l, path, start, end }) => (
          <g key={l.id}>
            <path d={path} className={cn('arrow-line', l.dash && 'is-dashed', ink(l))} fill="none" />
            {l.heads !== 'none' && <path d={end} className={cn('arrow-head', ink(l))} />}
            {l.heads === 'both' && <path d={start} className={cn('arrow-head', ink(l))} />}
          </g>
        ))}
      </svg>
      {shown.filter(c => c.t !== 'section').map(c => (
        <Face key={c.id} c={c} />
      ))}
      {arrows.map(({ l, lx, ly }) => l.label && (
        <div key={l.id} className={cn('arrow-label', ink(l))} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}>
          {l.label}
        </div>
      ))}
      <svg className="laid-over" style={STROKE} aria-hidden>
        {drawings.filter(d => on.has(d.id)).map(d => <DrawingShape key={d.id} d={d} />)}
      </svg>
    </div>
  )
})

/** One card where it lies. */
const Face = memo(function Face({ c }: { c: PhoneCard }) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  // (an observer sees it as it's drawn, zoomed out or in: only what's on the screen is filled in)
  useEffect(() => {
    const el = box.current
    if (!el || near || c.t === 'shape' || c.t === 'section') return
    const io = new IntersectionObserver(seen => seen.some(s => s.isIntersecting) && setNear(true), { rootMargin: '120px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near, c.t])
  return (
    <div ref={box} className={cn('face', `is-${c.t}`)} style={{ transform: `translate(${c.x}px, ${c.y}px)`, width: c.w, height: c.small ? undefined : c.h }} data-card={c.id}>
      {c.cap && (
        <div className="caption-tab">
          <Captions className="size-3 shrink-0" strokeWidth={1.75} />
          <span>{c.cap.split('\n')[0].replace(/[*_`#]/g, '')}</span>
        </div>
      )}
      <FaceOf c={c} near={near} />
    </div>
  )
})

/** In place of what's hidden on the board. */
const Veil = () => (
  <div className="face-hidden">
    <EyeOff className="size-4" strokeWidth={1.75} aria-label="Hidden" />
  </div>
)

function FaceOf({ c, near }: { c: PhoneCard; near: boolean }) {
  if (c.t === 'section') {
    return (
      <div className={cn('section', c.color && `section-tint paper-${c.color}`, c.folded && 'is-folded')}>
        {c.title && (
          <div className="section-title">
            <span className="truncate">{c.title}</span>
          </div>
        )}
      </div>
    )
  }
  if (c.t === 'shape' && c.shape) {
    const s = c.shape
    const words = s.kind === 'text'
    return (
      <div className={cn('shape', `shape-k-${s.kind}`, words && 'is-words', s.hollow && 'is-hollow', `shape-size-${s.size ?? 'body'}`, s.ink && `shape-ink-${s.ink}`)} style={{ textAlign: s.align ?? (words ? 'left' : 'center') }}>
        <ShapeOutline shape={s} w={c.w ?? 240} h={c.h ?? 120} />
        {c.veiled ? (
          <Veil />
        ) : (
          <div className={cn('shape-words', `shape-pad-${s.kind}`)}>
            <ShapeWords text={s.text} />
          </div>
        )}
      </div>
    )
  }
  const Icon = iconOf(c)
  const inside = c.veiled ? (
    <Veil />
  ) : c.gone || c.cant || c.big ? (
    <p className="face-quiet">{c.gone ? 'Its file is gone.' : (c.cant ?? 'Too big to send: open it on your computer.')}</p>
  ) : (
    <Inside c={c} near={near} />
  )
  if (c.t === 'note' && c.kind === 'sticky') {
    return (
      <div className={cn('card is-sticky', `paper-${c.color ?? 'ink'}`, c.small && 'is-rolled')}>
        <div className="card-head sticky-strip">
          <span className="sticky-strip-text">{c.title}</span>
        </div>
        {!c.small && <div className="card-body sticky-body">{inside}</div>}
      </div>
    )
  }
  // a picture or a table has no frame on the board: a small name above, then the thing itself
  const bare = c.fmt === 'image' || c.t === 'table'
  return (
    <div className={cn('card', bare && 'is-bare', c.small && 'is-folded')}>
      <div className={cn('card-head', bare && 'bare-label')}>
        <Icon className={cn('shrink-0', bare ? 'size-3.5' : 'size-4 text-muted-foreground')} strokeWidth={bare ? 1.75 : 1.5} />
        {bare ? (
          <div className="bare-title truncate">{c.title}</div>
        ) : (
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[13.5px] font-medium">{c.title}</div>
            <div className="truncate text-[11.5px] text-muted-foreground">{c.site || kindOf(c)}</div>
          </div>
        )}
      </div>
      {!c.small && <div className={cn('card-body', c.t === 'chart' && 'chart-body', (c.pic || c.t === 'table') && 'is-flat')}>{inside}</div>}
    </div>
  )
}

/** What's in a card, as far as the board shows it. */
function Inside({ c, near }: { c: PhoneCard; near: boolean }) {
  if (c.pic) return near ? <Pic name={c.pic} mime={c.pic === c.blob ? c.mime : undefined} className={cn('face-pic', c.fmt === 'image' && 'is-picture')} /> : null
  if (c.t === 'table') return near ? <FaceTable c={c} /> : null
  if (c.t === 'chart') return near ? <FaceChart c={c} /> : null
  if (c.fmt === 'mermaid') return near ? <FaceMermaid c={c} /> : null
  if (c.fmt === 'compare') return near ? <FaceCompare c={c} /> : null
  if (c.grid) return <Grid rows={c.grid} small />
  if (!c.say) return c.stops ? <ol className="face-stops">{c.stops.map((s, i) => <li key={i}>{s.label || s.say.replace(/[*_`#]/g, '').slice(0, 80)}</li>)}</ol> : null
  if (c.t === 'note' || c.fmt === 'markdown') return <FaceText c={c} near={near} />
  if (['code', 'json', 'diff', 'text', 'csv'].includes(c.fmt ?? '')) return <pre className="face-code">{c.say}</pre>
  return <p className="face-say">{c.say}</p>
}
function FaceText({ c, near }: { c: PhoneCard; near: boolean }) {
  const find = useAssets(near ? c.assets : undefined)
  const asset = useCallback((href: string) => find?.(href) ?? null, [find])
  return <Markdown text={c.say!} breaks={c.kind === 'sticky'} resolveAsset={asset} onBoard />
}
function FaceMermaid({ c }: { c: PhoneCard }) {
  const { value: text } = usePiece<string>('text', c.body)
  const [svg, setSvg] = useState('')
  useEffect(() => {
    if (text === undefined) return
    let here = true
    mermaidSvg(text).then(s => here && setSvg(s), () => {})
    return () => void (here = false)
  }, [text])
  return svg ? <div className="face-mermaid" dangerouslySetInnerHTML={{ __html: svg }} /> : null
}
/** What changed between the two, as far as it fits. */
function FaceCompare({ c }: { c: PhoneCard }) {
  const { value } = usePiece<{ left: string; right: string }>('json', c.body)
  const lines = useMemo(() => value && createTwoFilesPatch('', '', value.left, value.right, '', '', { context: 2 }).split('\n').slice(4).filter(l => !/^(@@|\\)/.test(l)).slice(0, 40), [value])
  return lines ? (
    <pre className="face-code is-diff">
      {lines.map((l, i) => (
        <span key={i} className={l[0] === '+' ? 'is-in' : l[0] === '-' ? 'is-out' : undefined}>
          {l || ' '}
        </span>
      ))}
    </pre>
  ) : null
}
function FaceTable({ c }: { c: PhoneCard }) {
  const { value } = usePiece<TableBody>('json', c.body)
  return value ? <Grid rows={value.rows.slice(0, 60)} meta={value.meta} all={value.rows} small /> : null
}
function FaceChart({ c }: { c: PhoneCard }) {
  const plot = useRef<HTMLDivElement>(null)
  const { chart, kind } = useChart(c)
  if (chart === null) return <p className="face-quiet">Nothing to draw yet.</p>
  return (
    <div className="chart-card">
      <ChartFace chart={chart ?? null} kind={kind} values={!!c.values} title={c.title} plot={plot} />
    </div>
  )
}

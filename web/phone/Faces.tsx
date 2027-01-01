// What a card is called on the phone, and how it looks small: the picture at the start of its line in the list.
import { useMemo, type ReactNode } from 'react'
import { CalendarDays, ChartColumn, ChartLine, ChartPie, CircleSlash, EyeOff, GraduationCap, Headphones, Link as LinkIcon, Mail, MessageSquare, NotebookPen, Route, StickyNote, Table2, Workflow, type LucideIcon } from 'lucide-react'
import type { ShownEntry } from '../src/api'
import { arrowBetween, ALONE, boxOf as arrowBox } from '../src/lib/arrow'
import { isEmpty, type ChartData, type ChartKind } from '../src/lib/chart'
import { valuesOf } from '../src/lib/formula'
import { iconFor, kindLabel } from '../src/lib/kinds'
import { outlineOf } from '../src/lib/shape'
import { display, guessColumns, isTicked, settingOf, type TableMeta } from '../src/lib/tableFormat'
import { cn } from '../src/lib/utils'
import { boxOf, roundAll, type Row } from './rows'
import { usePiece, type PhoneCard } from './store'

export type TableBody = { title: string; rows: string[][]; meta?: TableMeta | null }

const asEntry = (c: PhoneCard) => ({ format: c.fmt, kind: c.src }) as Pick<ShownEntry, 'format' | 'kind'>

/** What it is, in a word: Page, Picture, Write-up, Table… */
export function kindOf(c: PhoneCard, diagram = false): string {
  if (diagram || c.fmt === 'mermaid') return 'Diagram'
  switch (c.t) {
    case 'item':
      return c.fmt === 'html' ? 'Page' : c.fmt === 'image' ? 'Picture' : c.fmt === 'link' ? 'Link' : kindLabel(asEntry(c))
    case 'note':
      return c.kind === 'sticky' ? 'Sticky note' : c.kind === 'journal' ? 'Journal' : 'Note'
    case 'draft':
      return c.kind === 'email' ? 'Email' : 'Message'
    case 'listen':
      return 'To listen to'
    default:
      return { table: 'Table', chart: 'Chart', study: 'Flashcards', tour: 'Tour', shape: 'Shape', section: 'Group' }[c.t]
  }
}

const chartKind = (c: PhoneCard): ChartKind => (c.kind === 'line' || c.kind === 'pie' ? c.kind : 'bar')

export function iconOf(c: PhoneCard, diagram = false): LucideIcon {
  if (diagram || c.fmt === 'mermaid') return Workflow
  switch (c.t) {
    case 'item':
      return c.fmt === 'link' ? LinkIcon : iconFor(asEntry(c))
    case 'note':
      return c.kind === 'sticky' ? StickyNote : c.kind === 'journal' ? CalendarDays : NotebookPen
    case 'draft':
      return c.kind === 'email' ? Mail : MessageSquare
    case 'chart':
      return { bar: ChartColumn, line: ChartLine, pie: ChartPie }[chartKind(c)]
    default:
      return { table: Table2, study: GraduationCap, listen: Headphones, tour: Route, shape: Workflow, section: Workflow }[c.t]
  }
}

/** What a chart draws (the computer worked it out from its table): nothing until it's here, null when there's nothing in it. */
export function useChart(c: PhoneCard) {
  const { value, error } = usePiece<ChartData>('json', c.body)
  return { chart: value && (isEmpty(value) ? null : value), kind: chartKind(c), error }
}

// ---- the small pictures ---------------------------------------------------------------------------------------------

/** A picture that comes as a piece; its room is kept until it's here. */
export function Pic({ name, mime, alt = '', className }: { name: string; mime?: string; alt?: string; className?: string }) {
  const { value: src } = usePiece<string>('url', name, mime)
  return src ? <img src={src} alt={alt} className={className} draggable={false} decoding="async" /> : <span className={cn('pic-wait', className)} />
}

/** A few words of a text with its Markdown marks off, as they'd look on a page seen from afar. */
export const plainWords = (s: string) =>
  s
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-*+]\s+\[( |x)\]\s+/gim, (_m, x) => (x === ' ' ? '☐ ' : '☑ '))
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/^\s*#{1,6}\s+|[*_`~]{1,3}|^\s*>\s?/gm, '')
    .trim()

function MiniTable({ rows, meta }: { rows: string[][]; meta?: TableMeta | null }) {
  const shown = useMemo(() => valuesOf(rows.slice(0, 7)), [rows])
  const guessed = useMemo(() => guessColumns(rows), [rows])
  return (
    <span className="thumb is-table">
      {shown.slice(0, 5).map((r, i) => (
        <span key={i}>
          {r.slice(0, 3).map((v, j) => {
            const set = settingOf(meta, j) ?? guessed[j]
            return <i key={j}>{i > 0 && set?.type === 'checkbox' ? (isTicked(v) ? '☑' : '☐') : i > 0 ? display(v, set).text : v}</i>
          })}
        </span>
      ))}
    </span>
  )
}
function TableThumb({ c }: { c: PhoneCard }) {
  const { value } = usePiece<TableBody>('json', c.body)
  return value ? <MiniTable rows={value.rows} meta={value.meta} /> : <span className="thumb is-table" />
}

function ChartThumb({ c }: { c: PhoneCard }) {
  const { chart, kind } = useChart(c)
  const values = (chart?.series[0]?.values ?? []).map(v => v ?? 0)
  let draw: ReactNode = null
  const top = Math.max(...values.map(Math.abs), 1e-9)
  if (kind === 'pie') {
    const parts = values.filter(v => v > 0).sort((a, b) => b - a)
    const all = parts.reduce((a, v) => a + v, 0) || 1
    let at = 0
    // (each slice a stretch of one thick ring: the stroke's dashes)
    draw = parts.slice(0, 8).map((v, i) => {
      const share = (v / all) * 100
      const slice = <circle key={i} r={10} cx={32} cy={32} pathLength={100} strokeWidth={20} strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-at} transform="rotate(-90 32 32)" style={{ fill: 'none', stroke: `var(--series-${i < 6 ? i + 1 : 'other'})` }} />
      at += share
      return slice
    })
  } else if (kind === 'line') {
    const step = 48 / Math.max(1, values.length - 1)
    draw = <polyline points={values.map((v, i) => `${8 + i * step},${52 - (Math.max(0, v) / top) * 38}`).join(' ')} style={{ fill: 'none', stroke: 'var(--series-1)', strokeWidth: 2.5, strokeLinejoin: 'round', strokeLinecap: 'round' }} />
  } else {
    const some = values.slice(0, 8)
    const w = 48 / Math.max(1, some.length)
    draw = some.map((v, i) => <rect key={i} x={8 + i * w + w * 0.14} width={w * 0.72} y={52 - (Math.abs(v) / top) * 40} height={(Math.abs(v) / top) * 40} rx={1.5} style={{ fill: 'var(--series-1)' }} />)
  }
  return (
    <span className="thumb is-chart">
      <svg viewBox="0 0 64 64" aria-hidden>
        {draw}
      </svg>
    </span>
  )
}

/** A diagram from afar: its blocks and arrows, no words. */
function DiagramThumb({ row }: { row: Row }) {
  const all = row.all!
  const round = roundAll(all.map(boxOf))
  const at = new Map(all.map(c => [c.id, arrowBox(c.x ?? 0, c.y ?? 0, c.w ?? 0, c.h ?? 0)]))
  // (lines as thick as they look on the thumb, however big the diagram)
  const px = Math.max(round.w, round.h) / 56
  return (
    <span className="thumb is-diagram">
      <svg viewBox={`${round.x} ${round.y} ${round.w} ${round.h}`} aria-hidden>
        {(row.links ?? []).map(l => {
          const a = at.get(l.from)
          const b = at.get(l.to)
          return a && b ? <path key={l.id} d={arrowBetween(a, b, l, ALONE).path} style={{ fill: 'none', stroke: 'oklch(var(--contrast) / 0.45)', strokeWidth: 1.2 * px }} /> : null
        })}
        {all.map(c =>
          c.shape && c.shape.kind !== 'text' ? (
            <g key={c.id} transform={`translate(${c.x} ${c.y})`}>
              {c.shape.kind === 'person' ? <circle cx={(c.w ?? 0) / 2} cy={(c.h ?? 0) / 2} r={Math.min(c.w ?? 0, c.h ?? 0) * 0.34} style={{ fill: `var(--shape-${c.shape.color ?? 'white'})` }} /> : <path d={outlineOf(c.shape.kind, c.w ?? 0, c.h ?? 0)} style={{ fill: c.shape.hollow ? 'none' : `var(--shape-${c.shape.color ?? 'white'})`, stroke: c.shape.hollow ? 'oklch(var(--contrast) / 0.6)' : 'none', strokeWidth: px }} />}
            </g>
          ) : null,
        )}
      </svg>
    </span>
  )
}

const CODE = new Set(['code', 'json', 'diff', 'text'])
/** The small picture of a card in the list: what it really looks like, as far as 64 pixels go. */
export const Thumb = ({ row }: { row: Row }) => (
  <span className="thumb-room" aria-hidden>
    <Small row={row} />
  </span>
)
function Small({ row }: { row: Row }) {
  const c = row.card
  const Icon = iconOf(c, !!row.all)
  if (row.all) return <DiagramThumb row={row} />
  if (c.veiled || c.gone || c.cant) return <span className="thumb is-icon">{c.veiled ? <EyeOff strokeWidth={1.5} /> : <CircleSlash strokeWidth={1.5} />}</span>
  if (c.pic) {
    return (
      <span className={cn('thumb is-pic', c.fmt === 'image' ? 'is-picture' : 'is-page')}>
        <Pic name={c.pic} mime={c.pic === c.blob ? c.mime : undefined} />
        {c.fmt === 'video' && <b className="thumb-play" aria-hidden />}
      </span>
    )
  }
  if (c.t === 'table') return <TableThumb c={c} />
  if (c.t === 'chart') return <ChartThumb c={c} />
  if (c.grid) return <MiniTable rows={c.grid} />
  if (c.fmt === 'csv' && c.say) return <MiniTable rows={c.say.split('\n').map(l => l.split(/[,;\t]/))} />
  if (c.t === 'note' && c.say) return <span className={cn('thumb is-words', c.kind === 'sticky' && `is-paper paper-${c.color ?? 'ink'}`)}>{plainWords(c.say)}</span>
  if (c.say && c.fmt !== 'link') return <span className={cn('thumb is-words', CODE.has(c.fmt ?? '') && 'is-code')}>{CODE.has(c.fmt ?? '') ? c.say : plainWords(c.say)}</span>
  return (
    <span className="thumb is-icon">
      <Icon strokeWidth={1.5} />
    </span>
  )
}

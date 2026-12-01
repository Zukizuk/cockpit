// A chart of a block of a table's cells: bar, line or pie. Labels come from the block's first column, one series from
// each other column (named by its heading); it follows the table as it changes. The card's ref says it all,
// "<table path>#<block>|<kind>", so it is kept like any card. Colours: the reference categorical palette (styles.css
// --series-1 … 8), in fixed order; a legend for two series or more; a hover tooltip on every mark.
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { ChartColumn, ChartLine, ChartPie, Table2, X } from 'lucide-react'
import { get, type TableData } from '../api'
import { useBoardActions, type BoardActions, type CardNode } from '../board'
import { onEvent } from '../lib'
import { CardShell, type CardAction } from './CardShell'
import { evaluate, hasFormulas } from '../lib/formula'
import { numberIn, parseRange, rangeName, type Range } from '../lib/tableFormat'
import { cn } from '@/lib/utils'

export type ChartKind = 'bar' | 'line' | 'pie'
const KINDS: ChartKind[] = ['bar', 'line', 'pie']
const MAX_SERIES = 8
const MAX_SLICES = 6 // a pie of more is hard to read: the rest are "Other"

export const chartRef = (path: string, g: Range, kind: ChartKind) => `${path}#${rangeName(g)}|${kind}`
export function parseChartRef(ref: string): { path: string; range: Range | null; kind: ChartKind } {
  const m = /^(.*)#([^|]*)\|?(\w*)$/.exec(ref)
  if (!m) return { path: ref, range: null, kind: 'bar' }
  return { path: m[1], range: parseRange(m[2]), kind: KINDS.includes(m[3] as ChartKind) ? (m[3] as ChartKind) : 'bar' }
}

/** A chart card beside the table, of the block given. */
export function newChart(board: Pick<BoardActions, 'addCard'>, nearId: string, path: string, g: Range, kind: ChartKind = 'bar') {
  return board.addCard('chart', chartRef(path, g, kind), { near: nearId })
}

type Series = { name: string; values: (number | null)[] }
type Data = { labels: string[]; series: Series[] }

/** The labels and series in a block: the first column labels the rows; a first row of words (not numbers) names the
 *  series, or else the table's headings do. */
export function chartData(shown: string[][], g: Range): Data {
  const head = shown[0] ?? []
  const firstIsNames = g.r0 === 0 || (g.c1 > g.c0 && shown[g.r0].slice(g.c0 + 1, g.c1 + 1).every(v => v.trim() && numberIn(v) === null))
  const r0 = firstIsNames ? g.r0 + 1 : g.r0
  const one = g.c0 === g.c1
  const labels: string[] = []
  for (let r = r0; r <= g.r1; r++) labels.push(one ? (g.c0 > 0 ? shown[r][0] : `Row ${r}`) || `Row ${r}` : shown[r][g.c0] || `Row ${r}`)
  const series: Series[] = []
  for (let c = one ? g.c0 : g.c0 + 1; c <= g.c1 && series.length < MAX_SERIES; c++) {
    const name = (firstIsNames ? shown[g.r0][c] : head[c]) || `Column ${c + 1}`
    const values: (number | null)[] = []
    for (let r = r0; r <= g.r1; r++) values.push(numberIn(shown[r]?.[c] ?? ''))
    // a column of words (names, notes) is no series
    if (values.some(v => v !== null)) series.push({ name, values })
  }
  return { labels, series }
}

const W = 440
const H = 250
const PAD = { l: 44, r: 12, t: 12, b: 34 }
const nice = (max: number) => {
  if (max <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(max))
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(v => v >= max) ?? max
}
const short = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : n.toLocaleString('en-US', { maximumFractionDigits: 2 }))
const clip = (s: string, n = 10) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

type Tip = { x: number; y: number; lines: string[] } | null

function Axes({ max, min }: { max: number; min: number }) {
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => min + (max - min) * f)
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - (v - min) / (max - min || 1))
  return (
    <g className="chart-axis">
      {ticks.map(v => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className={cn(v === 0 && 'is-zero')} />
          <text x={PAD.l - 6} y={y(v)} dy="0.32em" textAnchor="end">
            {short(v)}
          </text>
        </g>
      ))}
    </g>
  )
}

function BarOrLine({ data, kind, tip }: { data: Data; kind: 'bar' | 'line'; tip: (t: Tip) => void }) {
  const all = data.series.flatMap(s => s.values).filter((v): v is number => v !== null)
  const max = nice(Math.max(0, ...all))
  const min = Math.min(0, ...all) < 0 ? -nice(-Math.min(...all)) : 0
  const plotW = W - PAD.l - PAD.r
  const plotH = H - PAD.t - PAD.b
  const y = (v: number) => PAD.t + plotH * (1 - (v - min) / (max - min || 1))
  const n = data.labels.length || 1
  const band = plotW / n
  const say = (i: number) => [data.labels[i], ...data.series.map(s => `${s.name}: ${s.values[i] === null ? '–' : s.values[i]!.toLocaleString('en-US')}`)]
  const everyLabel = Math.ceil(n / Math.max(1, Math.floor(plotW / 54)))
  return (
    <>
      <Axes max={max} min={min} />
      {data.labels.map((l, i) =>
        i % everyLabel ? null : (
          <text key={i} className="chart-label" x={PAD.l + band * (i + 0.5)} y={H - PAD.b + 16} textAnchor="middle">
            {clip(l)}
          </text>
        ),
      )}
      {kind === 'bar'
        ? data.labels.map((_, i) => {
            const k = data.series.length
            const gap = 2
            const bw = Math.max(2, Math.min(36, (band * 0.72 - gap * (k - 1)) / k))
            const x0 = PAD.l + band * (i + 0.5) - (bw * k + gap * (k - 1)) / 2
            return data.series.map((s, j) => {
              const v = s.values[i]
              if (v === null) return null
              const top = y(Math.max(v, 0))
              const h = Math.max(1, Math.abs(y(v) - y(0)))
              const r = Math.min(4, bw / 2, h)
              const x = x0 + j * (bw + gap)
              // rounded at the data end only, square on the baseline
              const d = v >= 0 ? `M${x} ${top + h}V${top + r}q0 -${r} ${r} -${r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${top + h}Z` : `M${x} ${top}V${top + h - r}q0 ${r} ${r} ${r}h${bw - 2 * r}q${r} 0 ${r} -${r}V${top}Z`
              return <path key={`${i}-${j}`} d={d} className={`chart-fill series-${j + 1}`} />
            })
          })
        : data.series.map((s, j) => {
            const pts = s.values.map((v, i) => (v === null ? null : [PAD.l + band * (i + 0.5), y(v)] as const))
            const d = pts.reduce((acc, p, i) => (p ? `${acc}${acc && pts[i - 1] ? 'L' : 'M'}${p[0]} ${p[1]}` : acc), '')
            return (
              <g key={j}>
                <path d={d} className={`chart-line series-${j + 1}`} />
                {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r={4} className={`chart-dot series-${j + 1}`} />)}
              </g>
            )
          })}
      {/* hover: the whole band of each label, bigger than its marks */}
      {data.labels.map((_, i) => (
        <rect
          key={i}
          className="chart-hit"
          x={PAD.l + band * i}
          y={PAD.t}
          width={band}
          height={plotH}
          onMouseEnter={() => tip({ x: PAD.l + band * (i + 0.5), y: PAD.t, lines: say(i) })}
          onMouseLeave={() => tip(null)}
        />
      ))}
    </>
  )
}

function Pie({ data, tip }: { data: Data; tip: (t: Tip) => void }) {
  const s = data.series[0]
  const parts = data.labels.map((l, i) => ({ l, v: Math.max(0, s?.values[i] ?? 0) })).filter(p => p.v > 0)
  parts.sort((a, b) => b.v - a.v)
  const top = parts.slice(0, MAX_SLICES)
  const rest = parts.slice(MAX_SLICES).reduce((a, p) => a + p.v, 0)
  if (rest) top.push({ l: 'Other', v: rest })
  const total = top.reduce((a, p) => a + p.v, 0) || 1
  const cx = 130
  const cy = H / 2
  const R = 100
  let a0 = -Math.PI / 2
  return (
    <>
      {top.map((p, i) => {
        const a1 = a0 + (p.v / total) * Math.PI * 2
        const big = a1 - a0 > Math.PI ? 1 : 0
        const d = top.length === 1 ? `M${cx} ${cy - R}A${R} ${R} 0 1 1 ${cx - 0.01} ${cy - R}Z` : `M${cx} ${cy}L${cx + R * Math.cos(a0)} ${cy + R * Math.sin(a0)}A${R} ${R} 0 ${big} 1 ${cx + R * Math.cos(a1)} ${cy + R * Math.sin(a1)}Z`
        const mid = (a0 + a1) / 2
        a0 = a1
        const pct = Math.round((p.v / total) * 100)
        return (
          <path
            key={i}
            d={d}
            className={`chart-fill chart-slice series-${p.l === 'Other' ? 'other' : i + 1}`}
            onMouseEnter={() => tip({ x: cx + R * 0.6 * Math.cos(mid), y: cy + R * 0.6 * Math.sin(mid), lines: [p.l, `${p.v.toLocaleString('en-US')} (${pct}%)`] })}
            onMouseLeave={() => tip(null)}
          />
        )
      })}
      {/* the legend: each slice named, with its share */}
      {top.map((p, i) => (
        <g key={i} className="chart-legend-row" transform={`translate(260 ${cy - (top.length * 22) / 2 + i * 22})`}>
          <rect width={10} height={10} rx={2} y={-5} className={`chart-fill series-${p.l === 'Other' ? 'other' : i + 1}`} />
          <text x={16} dy="0.32em">
            {clip(p.l, 16)} <tspan className="chart-muted">{Math.round((p.v / total) * 100)}%</tspan>
          </text>
        </g>
      ))}
    </>
  )
}

export function ChartCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const { path, range, kind } = parseChartRef(data.ref)
  const [t, setT] = useState<TableData | null>(null)
  const [err, setErr] = useState('')
  const [tip, setTip] = useState<Tip>(null)
  const load = useCallback(() => {
    get<TableData>(`/api/tables?p=${encodeURIComponent(path)}`).then(
      r => (setT(r), setErr('')),
      e => setErr(e.message),
    )
  }, [path])
  useEffect(() => load(), [load])
  // the table changed (typed in, Claude, renamed): the chart follows
  useEffect(
    () =>
      onEvent('tables', (d: { path?: string; to?: string }) => {
        if (d.path !== path) return
        if (d.to && range) return board.retarget(id, chartRef(d.to, range, kind))
        load()
      }),
    [path, range, kind, id, board, load],
  )
  const shown = useMemo(() => (t ? (hasFormulas(t.rows) ? evaluate(t.rows).map(r => r.map(c => c.value)) : t.rows) : []), [t])
  const chart = useMemo(() => (t && range && range.r1 < shown.length ? chartData(shown, range) : null), [t, range, shown])
  const title = `${t?.title ?? path.split('/').pop()?.replace(/\.csv$/i, '') ?? 'Table'}${range ? `, ${rangeName(range)}` : ''}`
  const empty = !chart || !chart.series.some(s => s.values.some(v => v !== null))
  const toKind = (k: ChartKind) => range && board.retarget(id, chartRef(path, range, k))
  const actions: CardAction[] = [
    { label: 'Bars', icon: ChartColumn, run: () => toKind('bar'), hidden: kind === 'bar' },
    { label: 'A line', icon: ChartLine, run: () => toKind('line'), hidden: kind === 'line' },
    { label: 'A pie', icon: ChartPie, run: () => toKind('pie'), hidden: kind === 'pie' },
    {
      label: 'Show the table',
      icon: Table2,
      gap: true,
      run: () => board.addCard('table', path, { near: id }),
    },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del', gap: true },
  ]
  const Icon = kind === 'pie' ? ChartPie : kind === 'line' ? ChartLine : ChartColumn
  return (
    <CardShell selected={!!selected} pulse={data.pulse} born={data.born} icon={Icon} title={err || title} actions={actions} hug>
      <div className="chart-card">
        {err || !range ? (
          <p className="chart-empty">{err || 'This chart has lost its cells.'}</p>
        ) : empty ? (
          <p className="chart-empty">No numbers in {rangeName(range)} to draw.</p>
        ) : (
          <>
            {/* one series: named in words (no legend box); two or more: a legend */}
            {kind !== 'pie' && chart!.series.length === 1 && <div className="chart-legend">{chart!.series[0].name}</div>}
            {kind !== 'pie' && chart!.series.length > 1 && (
              <div className="chart-legend">
                {chart!.series.map((s, j) => (
                  <span key={j}>
                    <i className={`series-${j + 1}`} />
                    {s.name}
                  </span>
                ))}
              </div>
            )}
            <div className="chart-plot">
              <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${kind} chart of ${title}`}>
                {kind === 'pie' ? <Pie data={chart!} tip={setTip} /> : <BarOrLine data={chart!} kind={kind} tip={setTip} />}
              </svg>
              {tip && (
                <div className="chart-tip" style={{ left: tip.x, top: tip.y }}>
                  {tip.lines.map((l, i) => (
                    <div key={i} className={cn(i === 0 && 'chart-tip-head')}>
                      {l}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </CardShell>
  )
}

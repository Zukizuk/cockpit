// A chart as it's drawn, with nothing of the board in it: what its card (cards/ChartCard.tsx) and the phone's page
// (web/phone) both show. What it draws, its labels and numbers, is worked out in server/lib/chart-data.js. The card's
// ref says it all, "<table path>#<block>|<kind>" (and "|by=<column>:<sum|avg|count>" when grouped). Numbers show as
// their column shows them (GH₵, €, dates). Colours: the reference categorical palette (styles.css --series-1 … 8), in
// fixed order; a legend for two series or more.
import { useEffect, useState, type RefObject } from 'react'
import type { Agg, ChartData, ChartKind, GroupBy } from '../../../server/lib/chart-data.js'
import { colLetters, dateIn, display, rangeName, type ColumnSetting, type Range } from './tableFormat'
import { cn } from '@/lib/utils'

export { chartFrom, chartTitle, isEmpty, parseChartRef, valueColumns, type Agg, type ChartData, type ChartKind, type GroupBy } from '../../../server/lib/chart-data.js'

const MAX_SLICES = 6 // a pie of more is hard to read: the rest are "Other"

export const chartRef = (path: string, g: Range, kind: ChartKind, group?: GroupBy | null, values?: boolean) =>
  `${path}#${rangeName(g)}|${kind}${group ? `|by=${colLetters(group.by)}:${group.how}` : ''}${values ? '|values' : ''}`

const PAD = { l: 52, r: 12, t: 12, b: 34 }
const nice = (max: number) => {
  if (max <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(max))
  return [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10].map(m => m * p).find(v => v >= max) ?? max
}
const short = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : n.toLocaleString('en-US', { maximumFractionDigits: 2 }))
const clip = (s: string, n = 10) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** A value as its column shows it (GH₵ 1,200.00); a short one for an axis (GH₵ 1.2k). */
const full = (n: number, set: ColumnSetting | null) => (set?.type === 'currency' ? display(String(n), set).text : n.toLocaleString('en-US', { maximumFractionDigits: 2 }))
const money = (set: ColumnSetting | null) => (set?.type === 'currency' ? set.symbol || '€' : '')
const shortWith = (n: number, sym: string) => (sym ? `${n < 0 ? '-' : ''}${sym}${sym.length > 1 ? ' ' : ''}${short(Math.abs(n))}` : short(n))

/** Labels as their column shows them: dates as 29 Nov (the year too when they span more than one). */
function labelsShown(d: ChartData) {
  // (a column typed as dates; or, untyped, dates written as 2026-11-29)
  const typed = d.labelSet?.type === 'date'
  const iso = d.labels.map(l => (typed || (!d.labelSet?.type && /^\d{4}-\d{2}-\d{2}$/.test(l.trim())) ? dateIn(l) : null))
  if (!iso.every(Boolean) || !d.labels.length) return { axis: d.labels, tip: d.labels }
  const years = new Set(iso.map(s => s!.slice(0, 4)))
  const tip = d.labels.map(l => display(l, { type: 'date' }).text)
  return { axis: years.size > 1 ? tip : tip.map(t => t.replace(/ \d{4}$/, '')), tip }
}

type Tip = { x: number; y: number; lines: string[] } | null
type Size = { w: number; h: number }

function Axes({ max, min, sym, w, h }: { max: number; min: number; sym: string } & { w: number; h: number }) {
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => min + (max - min) * f)
  const y = (v: number) => PAD.t + (h - PAD.t - PAD.b) * (1 - (v - min) / (max - min || 1))
  return (
    <g className="chart-axis">
      {ticks.map(v => (
        <g key={v}>
          <line x1={PAD.l} x2={w - PAD.r} y1={y(v)} y2={y(v)} className={cn(v === 0 && 'is-zero')} />
          <text x={PAD.l - 6} y={y(v)} dy="0.32em" textAnchor="end">
            {shortWith(v, sym)}
          </text>
        </g>
      ))}
    </g>
  )
}

function BarOrLine({ data, kind, tip, size: { w: W, h: H }, values }: { data: ChartData; kind: 'bar' | 'line'; tip: (t: Tip) => void; size: Size; values?: boolean }) {
  const all = data.series.flatMap(s => s.values).filter((v): v is number => v !== null)
  const max = nice(Math.max(0, ...all))
  const min = Math.min(0, ...all) < 0 ? -nice(-Math.min(...all)) : 0
  // the axis says the money when every series is in the same one
  const syms = new Set(data.series.map(s => money(s.set)))
  const sym = syms.size === 1 ? [...syms][0] : ''
  const plotW = W - PAD.l - PAD.r
  const plotH = H - PAD.t - PAD.b
  const y = (v: number) => PAD.t + plotH * (1 - (v - min) / (max - min || 1))
  const n = data.labels.length || 1
  const band = plotW / n
  const names = labelsShown(data)
  const say = (i: number) => [names.tip[i], ...data.series.map(s => `${s.name}: ${s.values[i] === null ? '–' : full(s.values[i]!, s.set)}`)]
  const everyLabel = Math.ceil(n / Math.max(1, Math.floor(plotW / 54)))
  const room = Math.max(4, Math.floor((band * everyLabel) / 6.6))
  return (
    <>
      <Axes max={max} min={min} sym={sym} w={W} h={H} />
      {names.axis.map((l, i) =>
        i % everyLabel ? null : (
          <text key={i} className="chart-label" x={PAD.l + band * (i + 0.5)} y={H - PAD.b + 16} textAnchor="middle">
            {clip(l, room)}
          </text>
        ),
      )}
      {kind === 'bar'
        ? data.labels.map((_, i) => {
            const k = data.series.length
            const gap = 2
            const bw = Math.max(2, Math.min(48, (band * 0.72 - gap * (k - 1)) / k))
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
              return <path key={`${i}-${j}`} d={d} className={`chart-fill series-${j + 1}`} data-mark={names.tip[i]} data-series={s.name} data-value={full(v, s.set)} />
            })
          })
        : data.series.map((s, j) => {
            const pts = s.values.map((v, i) => (v === null ? null : ([PAD.l + band * (i + 0.5), y(v)] as const)))
            const d = pts.reduce((acc, p, i) => (p ? `${acc}${acc && pts[i - 1] ? 'L' : 'M'}${p[0]} ${p[1]}` : acc), '')
            return (
              <g key={j}>
                <path d={d} className={`chart-line series-${j + 1}`} />
                {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r={4} className={`chart-dot series-${j + 1}`} data-mark={names.tip[i]} data-series={s.name} data-value={full(s.values[i]!, s.set)} />)}
              </g>
            )
          })}
      {/* its numbers written on it, when asked for: over each bar or point (left out where there's no room) */}
      {values &&
        data.series.map((s, j) => {
          const k = data.series.length
          const bw = Math.max(2, Math.min(48, (band * 0.72 - 2 * (k - 1)) / k))
          if (kind === 'bar' && bw < 22) return null
          if (kind === 'line' && band < 30) return null
          const sym = money(s.set)
          return s.values.map((v, i) => {
            if (v === null) return null
            const x = kind === 'bar' ? PAD.l + band * (i + 0.5) - (bw * k + 2 * (k - 1)) / 2 + j * (bw + 2) + bw / 2 : PAD.l + band * (i + 0.5)
            const yy = v >= 0 ? y(v) - 6 : y(v) + 13
            return (
              <text key={`v${i}-${j}`} className="chart-value" x={x} y={yy} textAnchor="middle">
                {shortWith(v, sym)}
              </text>
            )
          })
        })}
      {/* hover: the whole band of each label, bigger than its marks; its tip in the middle, inside the card (which clips) */}
      {data.labels.map((_, i) => (
        <rect
          key={i}
          className="chart-hit"
          x={PAD.l + band * i}
          y={PAD.t}
          width={band}
          height={plotH}
          onMouseEnter={() => tip({ x: PAD.l + band * (i + 0.5), y: PAD.t + plotH * 0.5, lines: say(i) })}
          onMouseLeave={() => tip(null)}
        />
      ))}
    </>
  )
}

function Pie({ data, tip, size: { w: W, h: H } }: { data: ChartData; tip: (t: Tip) => void; size: Size }) {
  const s = data.series[0]
  const names = labelsShown(data)
  const parts = data.labels.map((_, i) => ({ l: names.tip[i], v: Math.max(0, s?.values[i] ?? 0) })).filter(p => p.v > 0)
  parts.sort((a, b) => b.v - a.v)
  const top = parts.slice(0, MAX_SLICES)
  const rest = parts.slice(MAX_SLICES).reduce((a, p) => a + p.v, 0)
  if (rest) top.push({ l: 'Other', v: rest })
  const total = top.reduce((a, p) => a + p.v, 0) || 1
  const R = Math.max(40, Math.min(H / 2 - 12, W * 0.3))
  const cx = R + 20
  const cy = H / 2
  const legendX = cx + R + 30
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
            data-mark={p.l}
            data-value={`${full(p.v, s?.set ?? null)} (${pct}%)`}
            onMouseEnter={() => tip({ x: cx + R * 0.6 * Math.cos(mid), y: cy + R * 0.6 * Math.sin(mid), lines: [p.l, `${full(p.v, s?.set ?? null)} (${pct}%)`] })}
            onMouseLeave={() => tip(null)}
          />
        )
      })}
      {/* the legend: each slice named, with its share */}
      {top.map((p, i) => (
        <g key={i} className="chart-legend-row" transform={`translate(${legendX} ${cy - (top.length * 22) / 2 + i * 22})`}>
          <rect width={10} height={10} rx={2} y={-5} className={`chart-fill series-${p.l === 'Other' ? 'other' : i + 1}`} />
          <text x={16} dy="0.32em">
            {clip(p.l, Math.max(8, Math.floor((W - legendX - 60) / 7)))} <tspan className="chart-muted">{Math.round((p.v / total) * 100)}%</tspan>
          </text>
        </g>
      ))}
    </>
  )
}

export const HOW: Record<Agg, string> = { sum: 'total', avg: 'average', count: 'count of rows' }

/** The chart as drawn: its legend, then the plot, filling whatever room it has; what a bar, point or slice holds shows
 *  over it (on hover, or a tap). `chart` null: only its room. */
export function ChartFace({ chart, kind, values, title, plot }: { chart: ChartData | null; kind: ChartKind; values: boolean; title: string; plot: RefObject<HTMLDivElement | null> }) {
  const [tip, setTip] = useState<Tip>(null)
  const [size, setSize] = useState<Size>({ w: 440, h: 250 })
  useEffect(() => {
    const el = plot.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const w = Math.max(200, Math.round(e.contentRect.width))
      const h = Math.max(120, Math.round(e.contentRect.height))
      setSize(s => (s.w === w && s.h === h ? s : { w, h }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [plot])
  return (
    <>
      {/* one series: named in words (no legend box); two or more: a legend (a pie's is in the picture) */}
      {chart && kind !== 'pie' && chart.series.length === 1 && <div className="chart-legend">{chart.series[0].name}</div>}
      {chart && kind !== 'pie' && chart.series.length > 1 && (
        <div className="chart-legend">
          {chart.series.map((s, j) => (
            <span key={j}>
              <i className={`series-${j + 1}`} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      <div className="chart-plot" ref={plot}>
        {chart && (
          <svg viewBox={`0 0 ${size.w} ${size.h}`} width={size.w} height={size.h} role="img" aria-label={`${kind} chart of ${title}`}>
            {kind === 'pie' ? <Pie data={chart} tip={setTip} size={size} /> : <BarOrLine data={chart} kind={kind} tip={setTip} size={size} values={values} />}
          </svg>
        )}
        {tip && (
          <div className={cn('chart-tip', tip.y < 70 && 'is-below')} style={{ left: Math.min(Math.max(tip.x, 80), size.w - 80), top: tip.y < 70 ? tip.y + 24 : tip.y }}>
            {tip.lines.map((l, i) => (
              <div key={i} className={cn(i === 0 && 'chart-tip-head')}>
                {l}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

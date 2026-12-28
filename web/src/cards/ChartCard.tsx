// A chart of a block of a table's cells: bar, line or pie. Labels come from the block's first column, one series from
// each other column (named by its heading); it follows the table as it changes. Or a chart of totals by a column: the
// rows grouped by that column's values (Cost by Team), each number column added up (sum, average, or a count of the
// rows). The card's ref says it all, "<table path>#<block>|<kind>" (and "|by=<column>:<sum|avg|count>" when grouped),
// so it is kept like any card. Numbers show as their column shows them (GH₵, €, dates); the card can be sized by its
// corner, the chart filling it. Colours: the reference categorical palette (styles.css --series-1 … 8), in fixed
// order; a legend for two series or more; a hover tooltip on every mark.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { ChartColumn, ChartLine, ChartPie, ClipboardCopy, Divide, Hash, Sigma, Table2, X } from 'lucide-react'
import { get, post, type TableData } from '../api'
import { useBoardActions, type BoardActions, type CardNode } from '../board'
import { onEvent } from '../lib'
import { CardShell, type CardAction } from './CardShell'
import { evaluate, hasFormulas, moveBlock, movedTo, OPEN_END, totalRows, type TableMove } from '../lib/formula'
import { colIndex, colLetters, dateIn, display, numberIn, parseRange, rangeName, settingOf, type ColumnSetting, type Range, type TableMeta } from '../lib/tableFormat'
import { cn } from '@/lib/utils'
import { copyPng } from '../lib/markup'

export type ChartKind = 'bar' | 'line' | 'pie'
export type Agg = 'sum' | 'avg' | 'count'
const KINDS: ChartKind[] = ['bar', 'line', 'pie']
const AGGS: Agg[] = ['sum', 'avg', 'count']
const MAX_SERIES = 8
const MAX_ROWS = 500 // what a table keeps (server/lib/tables.js)
const MAX_COLS = 30
const MAX_SLICES = 6 // a pie of more is hard to read: the rest are "Other"

/** Grouped: the column (from 0) whose values make the labels, and how each group's numbers are added up. */
export type GroupBy = { by: number; how: Agg }

export const chartRef = (path: string, g: Range, kind: ChartKind, group?: GroupBy | null, values?: boolean) =>
  `${path}#${rangeName(g)}|${kind}${group ? `|by=${colLetters(group.by)}:${group.how}` : ''}${values ? '|values' : ''}`
export function parseChartRef(ref: string): { path: string; range: Range | null; kind: ChartKind; group: GroupBy | null; values: boolean } {
  const m = /^(.*)#([^|#]*)(?:\|(\w*))?(?:\|by=([A-Za-z]{1,3})(?::(\w+))?)?(\|values)?$/.exec(ref)
  if (!m) return { path: ref, range: null, kind: 'bar', group: null, values: false }
  const kind = KINDS.includes(m[3] as ChartKind) ? (m[3] as ChartKind) : 'bar'
  const group = m[4] ? { by: colIndex(m[4]), how: AGGS.includes(m[5] as Agg) ? (m[5] as Agg) : 'sum' } : null
  return { path: m[1], range: parseRange(m[2]), kind, group, values: !!m[6] }
}

/** A chart card beside the table, of the block given (grouped by a column, when given). */
export function newChart(board: Pick<BoardActions, 'addCard'>, nearId: string, path: string, g: Range, kind: ChartKind = 'bar', group?: GroupBy | null) {
  return board.addCard('chart', chartRef(path, g, kind, group), { near: nearId })
}

/** Rows or columns put in or taken out of a table: the charts of it keep to the same cells. `nodes`: every card on the
 *  board; `rows`: the table as it was. Gives back what puts the charts as they were. */
export function chartsFollow(board: Pick<BoardActions, 'retarget'>, nodes: CardNode[], path: string, rows: string[][], m: TableMove) {
  const back: (() => void)[] = []
  for (const n of nodes) {
    if (n.type !== 'chart') continue
    const was = parseChartRef(n.data.ref)
    if (was.path !== path || !was.range) continue
    const g = moveBlock(was.range, m, rows)
    if (!g) continue
    const by = was.group && m.axis === 'col' ? movedTo(m)(was.group.by) : (was.group?.by ?? -1)
    const ref = chartRef(path, g, was.kind, was.group && by >= 0 ? { ...was.group, by } : null, was.values)
    if (ref === n.data.ref) continue
    board.retarget(n.id, ref)
    back.push(() => board.retarget(n.id, n.data.ref))
  }
  return () => back.forEach(b => b())
}

/** Totals by a column: the whole table, its rows grouped by that column, each number column summed (only counted, when
 *  there is none). */
export function newGroupChart(board: Pick<BoardActions, 'addCard'>, nearId: string, path: string, rows: string[][], by: number, meta?: TableMeta | null) {
  const cols = Math.max(1, ...rows.map(r => r.length))
  const all: Range = { r0: 0, c0: 0, r1: OPEN_END, c1: cols - 1 }
  const how: Agg = valueColumns(rows, all, by, meta).length ? 'sum' : 'count'
  return newChart(board, nearId, path, all, 'bar', { by, how })
}

/** A column worth grouping by: words, not numbers, some of them repeating (a team, a category, a month), and not too
 *  many of them to draw. -1 if there is none. */
export function repeatingColumn(rows: string[][]) {
  const cols = Math.max(0, ...rows.map(r => r.length))
  for (let c = 0; c < cols; c++) {
    const vals = rows.slice(1).map(r => String(r[c] ?? '').trim()).filter(Boolean)
    if (vals.length < 3 || vals.filter(v => numberIn(v) !== null || dateIn(v)).length > vals.length / 2) continue
    const distinct = new Set(vals).size
    if (distinct >= 2 && distinct <= 30 && distinct < vals.length) return c
  }
  return -1
}

/** A chart straight from a file's rows (a CSV, an Excel sheet): the rows go into a table beside it (Tables turned on
 *  if it is off), and a chart of them beside that: totals by the first column whose values repeat; or else every row,
 *  a line when the first column holds dates. A table holds 500 rows of 30 columns: more than that (`total`, when the
 *  file has more than was read) is said. Resolves to the chart card's id. */
export async function chartFromRows(board: Pick<BoardActions, 'addCard' | 'toast' | 'reloadPrefs'>, tablesOn: boolean, nearId: string | undefined, title: string, rows: string[][], total = 0) {
  const clean = rows.filter(r => r.some(v => String(v ?? '').trim()))
  if (clean.length < 2) return void board.toast('No rows to chart in this file')
  if (!tablesOn) {
    await post('/api/config', { extras: { tables: true } })
    await Promise.resolve(board.reloadPrefs())
    board.toast('Tables turned on (Settings > Add-ons). The chart reads its numbers from one')
  }
  const t = await post<TableData>('/api/tables/new', { title, rows: clean })
  const tableId = board.addCard('table', t.path, nearId ? { near: nearId } : undefined)
  const wide = Math.max(1, ...clean.map(r => r.length))
  const all = Math.max(total, clean.length)
  if (all > MAX_ROWS || wide > MAX_COLS) {
    const cut = [all > MAX_ROWS && `the first ${MAX_ROWS} of ${all.toLocaleString('en-US')} rows`, wide > MAX_COLS && `the first ${MAX_COLS} of ${wide} columns`].filter(Boolean).join(' and ')
    board.toast(`This chart shows ${cut}: a table holds no more`)
  }
  const kept = clean.slice(0, MAX_ROWS).map(r => r.slice(0, MAX_COLS))
  const by = repeatingColumn(kept)
  if (by >= 0) return newGroupChart(board, tableId, t.path, kept, by)
  const cols = Math.min(wide, MAX_COLS)
  const dated = clean.slice(1).every(r => !String(r[0] ?? '').trim() || dateIn(String(r[0])))
  return newChart(board, tableId, t.path, { r0: 0, c0: 0, r1: OPEN_END, c1: cols - 1 }, dated ? 'line' : 'bar')
}

type Series = { name: string; values: (number | null)[]; set: ColumnSetting | null }
type Data = { labels: string[]; series: Series[]; labelSet: ColumnSetting | null; groups?: { by: string; how: Agg; rows: number } }

/** Whether a column holds labels rather than amounts: typed as text, a date, a choice or a checkbox. */
const isLabelColumn = (set: ColumnSetting | null) => !!set?.type && set.type !== 'number' && set.type !== 'currency'

/** The rows of a block a chart draws: not the ones that total the others, unless the block holds nothing else. */
const chartRowsIn = (r0: number, r1: number, totals?: Set<number>) => {
  const all = Array.from({ length: Math.max(0, r1 - r0 + 1) }, (_, i) => r0 + i)
  const some = totals ? all.filter(r => !totals.has(r)) : all
  return some.length ? some : all
}

/** The labels and series in a block: the first column labels the rows; a first row of words (not numbers) names the
 *  series, or else the table's headings do. `totals`: the rows that total the others (totalRows), left out. */
export function chartData(shown: string[][], g: Range, meta?: TableMeta | null, totals?: Set<number>): Data {
  const head = shown[0] ?? []
  const firstIsNames = g.r0 === 0 || (g.c1 > g.c0 && shown[g.r0].slice(g.c0 + 1, g.c1 + 1).every(v => v.trim() && numberIn(v) === null))
  const r0 = firstIsNames ? g.r0 + 1 : g.r0
  const one = g.c0 === g.c1
  const labelCol = one ? (g.c0 > 0 ? 0 : -1) : g.c0
  const labels: string[] = []
  // (rows at the end still empty: just added, not filled in yet)
  let r1 = g.r1
  while (r1 > r0 && shown[r1]?.every(v => !String(v ?? '').trim())) r1--
  const drawn = chartRowsIn(r0, r1, totals)
  for (const r of drawn) labels.push((labelCol >= 0 ? shown[r]?.[labelCol] : '') || `Row ${r}`)
  const series: Series[] = []
  for (let c = one ? g.c0 : g.c0 + 1; c <= g.c1 && series.length < MAX_SERIES; c++) {
    const name = (firstIsNames ? shown[g.r0][c] : head[c]) || `Column ${c + 1}`
    const values: (number | null)[] = []
    for (const r of drawn) values.push(numberIn(shown[r]?.[c] ?? ''))
    // a column of words (names, notes) is no series
    if (values.some(v => v !== null)) series.push({ name, values, set: settingOf(meta, c) })
  }
  return { labels, series, labelSet: labelCol >= 0 ? settingOf(meta, labelCol) : null }
}

/** The columns of a block worth adding up when grouped: those typed as numbers or money; or, when none is typed so,
 *  those that hold numbers and aren't typed as something else (a date, a choice). */
function valueColumns(shown: string[][], g: Range, by: number, meta?: TableMeta | null) {
  const inBlock: number[] = []
  for (let c = g.c0; c <= g.c1; c++) if (c !== by) inBlock.push(c)
  const typed = inBlock.filter(c => ['number', 'currency'].includes(settingOf(meta, c)?.type ?? ''))
  if (typed.length) return typed.slice(0, MAX_SERIES)
  return inBlock
    .filter(c => !isLabelColumn(settingOf(meta, c)))
    .filter(c => {
      let nums = 0
      let words = 0
      for (let r = Math.max(1, g.r0); r <= g.r1; r++) {
        const v = shown[r]?.[c] ?? ''
        if (!v.trim()) continue
        if (numberIn(v) === null) words++
        else nums++
      }
      return nums > 0 && nums >= words
    })
    .slice(0, MAX_SERIES)
}

/** Totals by a column: one label per value in it (as they first come; dates in order), each value column added up. */
export function groupData(shown: string[][], g: Range, group: GroupBy, meta?: TableMeta | null, totals?: Set<number>): Data {
  const head = shown[0] ?? []
  const r0 = Math.max(1, g.r0)
  const cols = group.how === 'count' ? [] : valueColumns(shown, g, group.by, meta)
  const order: string[] = []
  const at = new Map<string, { sums: number[]; ns: number[]; rows: number }>()
  let rows = 0
  for (const r of chartRowsIn(r0, g.r1, totals)) {
    const row = shown[r]
    if (!row || row.every(v => !String(v ?? '').trim())) continue
    rows++
    const label = String(row[group.by] ?? '').trim() || '(blank)'
    let gr = at.get(label)
    if (!gr) {
      gr = { sums: cols.map(() => 0), ns: cols.map(() => 0), rows: 0 }
      at.set(label, gr)
      order.push(label)
    }
    gr.rows++
    cols.forEach((c, j) => {
      const n = numberIn(row[c] ?? '')
      if (n === null) return
      gr!.sums[j] += n
      gr!.ns[j]++
    })
  }
  // dates in date order; anything else as it first comes
  const dates = order.map(l => dateIn(l))
  if (order.length && dates.every(Boolean)) order.sort((a, b) => (dateIn(a)! < dateIn(b)! ? -1 : 1))
  const round = (n: number) => Math.round(n * 1e6) / 1e6
  const series: Series[] =
    group.how === 'count'
      ? [{ name: 'Rows', values: order.map(l => at.get(l)!.rows), set: null }]
      : cols.map((c, j) => ({
          name: head[c] || `Column ${c + 1}`,
          values: order.map(l => {
            const gr = at.get(l)!
            if (!gr.ns[j]) return null
            return round(group.how === 'avg' ? gr.sums[j] / gr.ns[j] : gr.sums[j])
          }),
          set: settingOf(meta, c),
        }))
  return { labels: order, series, labelSet: settingOf(meta, group.by), groups: { by: head[group.by] || `Column ${group.by + 1}`, how: group.how, rows } }
}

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
function labelsShown(d: Data) {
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

function BarOrLine({ data, kind, tip, size: { w: W, h: H }, values }: { data: Data; kind: 'bar' | 'line'; tip: (t: Tip) => void; size: Size; values?: boolean }) {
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

function Pie({ data, tip, size: { w: W, h: H } }: { data: Data; tip: (t: Tip) => void; size: Size }) {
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

const esc = (t: string) => t.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
/** Any CSS colour (the theme's oklch ones) as the plain rgb a picture file can have. */
function rgb(css: string) {
  const c = document.createElement('canvas')
  c.width = c.height = 1
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = css
  g.fillRect(0, 0, 1, 1)
  const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data
  // (see-through kept: a grid line is a faint line, not a black one)
  return a === 0 ? 'none' : a === 255 ? `rgb(${r},${gr},${b})` : `rgba(${r},${gr},${b},${(a / 255).toFixed(3)})`
}

/** The chart as a PNG at 2x: its title, legend and plot on the card's colour, every colour written in (a picture file
 *  can't read the theme's variables), to paste into Slack, a slide or an email. */
export async function chartPicture(card: HTMLElement, title: string, legend: { name: string; color: string }[]): Promise<Blob> {
  const svg = card.querySelector<SVGSVGElement>('.chart-plot svg')
  if (!svg) throw new Error('No chart to copy yet')
  const w = svg.width.baseVal.value
  const h = svg.height.baseVal.value
  const clone = svg.cloneNode(true) as SVGSVGElement
  // every mark's look as it shows, written onto it
  const from = [svg, ...svg.querySelectorAll('*')] as Element[]
  const to = [clone, ...clone.querySelectorAll('*')] as Element[]
  from.forEach((el, i) => {
    const cs = getComputedStyle(el)
    const t = to[i] as SVGElement
    if (el.classList.contains('chart-hit')) return t.remove()
    t.setAttribute('fill', rgb(cs.fill))
    t.setAttribute('stroke', cs.stroke && cs.stroke !== 'none' ? rgb(cs.stroke) : 'none')
    if (cs.strokeWidth) t.setAttribute('stroke-width', cs.strokeWidth)
    if (el.tagName === 'text' || el.tagName === 'tspan') {
      t.setAttribute('font-size', cs.fontSize)
      t.setAttribute('font-family', cs.fontFamily)
      t.setAttribute('font-weight', cs.fontWeight)
    }
    t.removeAttribute('class')
  })
  const cs = getComputedStyle(card)
  const bg = rgb(getComputedStyle(card.querySelector('.card') ?? card).backgroundColor || cs.backgroundColor)
  const fg = rgb(getComputedStyle(document.body).color)
  const muted = rgb(getComputedStyle(card.querySelector('.chart-legend') ?? document.body).color)
  const font = esc(getComputedStyle(document.body).fontFamily || 'sans-serif')
  const PAD = 20
  const head = 30 + (legend.length ? 22 : 0)
  const W = w + PAD * 2
  const H = h + head + PAD * 2
  let lx = PAD
  const keys = legend
    .map(l => {
      const at = lx
      lx += 22 + l.name.length * 7 + 14
      return `<rect x="${at}" y="${PAD + 34}" width="10" height="10" rx="2" fill="${rgb(l.color)}"/><text x="${at + 16}" y="${PAD + 43}" font-size="12" font-family="${font}" fill="${muted}">${esc(l.name)}</text>`
    })
    .join('')
  clone.setAttribute('x', String(PAD))
  clone.setAttribute('y', String(PAD + head))
  const out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * 2}" height="${H * 2}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" rx="12" fill="${bg}"/><text x="${PAD}" y="${PAD + 16}" font-size="16" font-weight="600" font-family="${font}" fill="${fg}">${esc(title)}</text>${keys}${new XMLSerializer().serializeToString(clone)}</svg>`
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => reject(new Error("Couldn't copy the chart"))
    i.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(out)}`
  })
  const canvas = document.createElement('canvas')
  canvas.width = W * 2
  canvas.height = H * 2
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Couldn't copy the chart"))), 'image/png'))
}

const HOW: Record<Agg, string> = { sum: 'total', avg: 'average', count: 'count of rows' }

export function ChartCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const { path, range, kind, group, values } = parseChartRef(data.ref)
  const [t, setT] = useState<TableData | null>(null)
  const [err, setErr] = useState('')
  const [tip, setTip] = useState<Tip>(null)
  // the chart fills the card, whatever size it is made
  const plot = useRef<HTMLDivElement>(null)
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
  })
  const load = useCallback(() => {
    get<TableData>(`/api/tables?p=${encodeURIComponent(path)}`).then(
      r => (setT(r), setErr('')),
      e => setErr(e.message),
    )
  }, [path])
  useEffect(() => load(), [load])
  // the table changed (typed in, Claude, renamed, a column's format): the chart follows
  useEffect(
    () =>
      onEvent('tables', (d: { path?: string; to?: string }) => {
        if (d.path !== path) return
        if (d.to && range) return board.retarget(id, chartRef(d.to, range, kind, group, values))
        load()
      }),
    [path, range, kind, group?.by, group?.how, id, board, load], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const shown = useMemo(() => (t ? (hasFormulas(t.rows) ? evaluate(t.rows).map(r => r.map(c => c.value)) : t.rows) : []), [t])
  const chart = useMemo(() => {
    if (!t || !range) return null
    // (a table grown or shrunk since: as much of the block as there is)
    const g = { ...range, r1: Math.min(range.r1, shown.length - 1) }
    if (g.r1 < g.r0) return null
    // (the raw rows: a total is told by its formula)
    const totals = totalRows(t.rows)
    return group ? groupData(shown, g, group, t.meta, totals) : chartData(shown, g, t.meta, totals)
  }, [t, range, shown, group?.by, group?.how]) // eslint-disable-line react-hooks/exhaustive-deps
  const tableName = t?.title ?? path.split('/').pop()?.replace(/\.csv$/i, '') ?? 'Table'
  const whole = range?.r0 === 0 && range.r1 === OPEN_END
  const title = chart?.groups
    ? `${tableName}: ${chart.groups.how === 'count' ? 'rows' : chart.series.map(s => s.name).join(', ') || 'numbers'} by ${chart.groups.by}${chart.groups.how === 'avg' ? ' (average)' : ''}`
    : `${tableName}${range && !whole ? `, ${rangeName({ ...range, r1: Math.max(range.r0, Math.min(range.r1, shown.length - 1)) })}` : ''}`
  const empty = !chart || !chart.series.some(s => s.values.some(v => v !== null))
  const to = (k: ChartKind, gr = group, v = values) => range && board.retarget(id, chartRef(path, range, k, gr, v))
  const actions: CardAction[] = [
    { label: 'Bars', icon: ChartColumn, run: () => to('bar'), hidden: kind === 'bar' },
    { label: 'A line', icon: ChartLine, run: () => to('line'), hidden: kind === 'line' },
    { label: 'A pie', icon: ChartPie, run: () => to('pie'), hidden: kind === 'pie' },
    { label: 'Add up: totals', icon: Sigma, run: () => to(kind, group && { ...group, how: 'sum' }), hidden: !group || group.how === 'sum', gap: true },
    { label: 'Add up: averages', icon: Divide, run: () => to(kind, group && { ...group, how: 'avg' }), hidden: !group || group.how === 'avg', gap: group?.how === 'sum' },
    { label: 'Count the rows', icon: Hash, run: () => to(kind, group && { ...group, how: 'count' }), hidden: !group || group.how === 'count' },
    { label: values ? 'Hide the numbers' : 'Show the numbers', icon: Hash, run: () => to(kind, group, !values), hidden: kind === 'pie' || !!err || empty, gap: true },
    { label: 'Copy as a picture', icon: ClipboardCopy, run: () => copyChart(), hidden: !!err || empty, gap: true },
    {
      label: 'Show the table',
      icon: Table2,
      gap: true,
      more: true,
      run: () => board.addCard('table', path, { near: id }),
    },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del', gap: true },
  ]
  const Icon = kind === 'pie' ? ChartPie : kind === 'line' ? ChartLine : ChartColumn
  // (the series' colours as the legend shows them; a pie's legend is in the picture already)
  const copyChart = () => {
    const card = plot.current?.closest<HTMLElement>('.react-flow__node')
    if (!card) return
    const legend = kind === 'pie' || !chart || chart.series.length < 2 ? [] : chart.series.map((s, j) => ({ name: s.name, color: getComputedStyle(card).getPropertyValue(`--series-${j + 1}`).trim() || '#888' }))
    const subtitle = kind !== 'pie' && chart?.series.length === 1 && !title.includes(chart.series[0].name) ? ` · ${chart.series[0].name}` : ''
    copyPng(chartPicture(card, `${title}${subtitle}`, legend)).then(
      () => board.toast('Chart copied. Paste it anywhere'),
      (e: Error) => board.toast(e?.message || "Couldn't copy the chart"),
    )
  }
  return (
    <CardShell selected={!!selected} pulse={data.pulse} born={data.born} icon={Icon} title={err || title} subtitle={chart?.groups ? `${HOW[chart.groups.how]} of ${chart.groups.rows} rows` : undefined} actions={actions} bodyClassName="chart-body">
      <div className="chart-card">
        {err || !range ? (
          <p className="chart-empty">{err || 'This chart has lost its cells.'}</p>
        ) : empty ? (
          <p className="chart-empty">{group ? `No numbers to add up by ${chart?.groups?.by ?? 'that column'}.` : `No numbers in ${rangeName(range)} to draw.`}</p>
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
          </>
        )}
        <div className="chart-plot" ref={plot}>
          {!err && range && !empty && (
            <svg viewBox={`0 0 ${size.w} ${size.h}`} width={size.w} height={size.h} role="img" aria-label={`${kind} chart of ${title}`}>
              {kind === 'pie' ? <Pie data={chart!} tip={setTip} size={size} /> : <BarOrLine data={chart!} kind={kind} tip={setTip} size={size} values={values} />}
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
      </div>
    </CardShell>
  )
}

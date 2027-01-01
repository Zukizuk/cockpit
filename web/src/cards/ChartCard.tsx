// A chart of a block of a table's cells: bar, line or pie. Labels come from the block's first column, one series from
// each other column (named by its heading); it follows the table as it changes. Or a chart of totals by a column: the
// rows grouped by that column's values (Cost by Team), each number column added up (sum, average, or a count of the
// rows). The card's ref says it all, "<table path>#<block>|<kind>" (and "|by=<column>:<sum|avg|count>" when grouped),
// so it is kept like any card. The card can be sized by its corner, the chart filling it. How it is worked out and
// drawn is in lib/chart.tsx.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { ChartColumn, ChartLine, ChartPie, ClipboardCopy, Divide, Hash, Sigma, Table2, X } from 'lucide-react'
import { get, post, type TableData } from '../api'
import { useBoardActions, type BoardActions, type CardNode } from '../board'
import { onEvent } from '../lib'
import { CardShell, type CardAction } from './CardShell'
import { ChartFace, HOW, chartFrom, chartRef, chartTitle, isEmpty, parseChartRef, valueColumns, type Agg, type ChartKind, type GroupBy } from '../lib/chart'
import { moveBlock, movedTo, OPEN_END, valuesOf, type TableMove } from '../lib/formula'
import { dateIn, numberIn, rangeName, type Range, type TableMeta } from '../lib/tableFormat'
import { copyPng } from '../lib/markup'

const MAX_ROWS = 500 // what a table keeps (server/lib/tables.js)
const MAX_COLS = 30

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

export function ChartCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const { path, range, kind, group, values } = parseChartRef(data.ref)
  const [t, setT] = useState<TableData | null>(null)
  const [err, setErr] = useState('')
  const plot = useRef<HTMLDivElement>(null)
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
  const shown = useMemo(() => (t ? valuesOf(t.rows) : []), [t])
  const chart = useMemo(() => t && chartFrom(t.rows, shown, t.meta, range, group), [t, range, shown, group?.by, group?.how]) // eslint-disable-line react-hooks/exhaustive-deps
  const title = chartTitle(t?.title ?? path.split('/').pop()?.replace(/\.csv$/i, '') ?? 'Table', chart, range, shown.length)
  const empty = !chart || isEmpty(chart)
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
        ) : null}
        <ChartFace chart={err || !range || empty ? null : chart} kind={kind} values={values} title={title} plot={plot} />
      </div>
    </CardShell>
  )
}

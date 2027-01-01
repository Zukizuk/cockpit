// What a chart draws, worked out from the block of a table it's of: its labels and its numbers, with nothing of how it
// looks. The window draws it (web/src/lib/chart.tsx); Cockpit sends this for the phone instead of the table, so what
// else is in the table stays on the computer (phone-pack.js).
import { OPEN_END, colIndex, dateIn, numberIn, parseRange, rangeName, totalRows } from './table-values.js'

const KINDS = ['bar', 'line', 'pie']
const AGGS = ['sum', 'avg', 'count']
const MAX_SERIES = 8
const settingOf = (meta, c) => meta?.columns?.[c] ?? null

/** What a chart's ref says: "<table path>#<block>|<kind>", and "|by=<column>:<how>" when it's grouped. */
export function parseChartRef(ref) {
  const m = /^(.*)#([^|#]*)(?:\|(\w*))?(?:\|by=([A-Za-z]{1,3})(?::(\w+))?)?(\|values)?$/.exec(ref)
  if (!m) return { path: ref, range: null, kind: 'bar', group: null, values: false }
  const kind = KINDS.includes(m[3]) ? m[3] : 'bar'
  const group = m[4] ? { by: colIndex(m[4]), how: AGGS.includes(m[5]) ? m[5] : 'sum' } : null
  return { path: m[1], range: parseRange(m[2]), kind, group, values: !!m[6] }
}

/** Whether a column holds labels rather than amounts: typed as text, a date, a choice or a checkbox. */
const isLabelColumn = set => !!set?.type && set.type !== 'number' && set.type !== 'currency'

/** The rows of a block a chart draws: not the ones that total the others, unless the block holds nothing else. */
const chartRowsIn = (r0, r1, totals) => {
  const all = Array.from({ length: Math.max(0, r1 - r0 + 1) }, (_, i) => r0 + i)
  const some = totals ? all.filter(r => !totals.has(r)) : all
  return some.length ? some : all
}

/** The labels and series in a block: the first column labels the rows; a first row of words (not numbers) names the
 *  series, or else the table's headings do. `totals`: the rows that total the others (totalRows), left out. */
function chartData(shown, g, meta, totals) {
  const head = shown[0] ?? []
  const firstIsNames = g.r0 === 0 || (g.c1 > g.c0 && shown[g.r0].slice(g.c0 + 1, g.c1 + 1).every(v => v.trim() && numberIn(v) === null))
  const r0 = firstIsNames ? g.r0 + 1 : g.r0
  const one = g.c0 === g.c1
  const labelCol = one ? (g.c0 > 0 ? 0 : -1) : g.c0
  const labels = []
  // (rows at the end still empty: just added, not filled in yet)
  let r1 = g.r1
  while (r1 > r0 && shown[r1]?.every(v => !String(v ?? '').trim())) r1--
  const drawn = chartRowsIn(r0, r1, totals)
  for (const r of drawn) labels.push((labelCol >= 0 ? shown[r]?.[labelCol] : '') || `Row ${r}`)
  const series = []
  for (let c = one ? g.c0 : g.c0 + 1; c <= g.c1 && series.length < MAX_SERIES; c++) {
    const name = (firstIsNames ? shown[g.r0][c] : head[c]) || `Column ${c + 1}`
    const values = []
    for (const r of drawn) values.push(numberIn(shown[r]?.[c] ?? ''))
    // a column of words (names, notes) is no series
    if (values.some(v => v !== null)) series.push({ name, values, set: settingOf(meta, c) })
  }
  return { labels, series, labelSet: labelCol >= 0 ? settingOf(meta, labelCol) : null }
}

/** The columns of a block worth adding up when grouped: those typed as numbers or money; or, when none is typed so,
 *  those that hold numbers and aren't typed as something else (a date, a choice). */
export function valueColumns(shown, g, by, meta) {
  const inBlock = []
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
function groupData(shown, g, group, meta, totals) {
  const head = shown[0] ?? []
  const r0 = Math.max(1, g.r0)
  const cols = group.how === 'count' ? [] : valueColumns(shown, g, group.by, meta)
  const order = []
  const at = new Map() // label -> { sums, ns, rows }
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
      gr.sums[j] += n
      gr.ns[j]++
    })
  }
  // dates in date order; anything else as it first comes
  const dates = order.map(l => dateIn(l))
  if (order.length && dates.every(Boolean)) order.sort((a, b) => (dateIn(a) < dateIn(b) ? -1 : 1))
  const round = n => Math.round(n * 1e6) / 1e6
  const series =
    group.how === 'count'
      ? [{ name: 'Rows', values: order.map(l => at.get(l).rows), set: null }]
      : cols.map((c, j) => ({
          name: head[c] || `Column ${c + 1}`,
          values: order.map(l => {
            const gr = at.get(l)
            if (!gr.ns[j]) return null
            return round(group.how === 'avg' ? gr.sums[j] / gr.ns[j] : gr.sums[j])
          }),
          set: settingOf(meta, c),
        }))
  return { labels: order, series, labelSet: settingOf(meta, group.by), groups: { by: head[group.by] || `Column ${group.by + 1}`, how: group.how, rows } }
}

/** What a chart draws: the block of the table it's of, as much of it as there is now (the table may have grown or shrunk
 *  since). `rows`: as written (a total is told by its formula); `shown`: as they show. */
export function chartFrom(rows, shown, meta, range, group) {
  if (!range) return null
  const g = { ...range, r1: Math.min(range.r1, shown.length - 1) }
  if (g.r1 < g.r0) return null
  const totals = totalRows(rows)
  return group ? groupData(shown, g, group, meta, totals) : chartData(shown, g, meta, totals)
}
/** Whether there's nothing in it to draw. */
export const isEmpty = chart => !chart.series.some(s => s.values.some(v => v !== null))

/** A chart's name: its table's, and what of it: the block, or what is added up by what. */
export function chartTitle(table, chart, range, rows) {
  if (chart?.groups) return `${table}: ${chart.groups.how === 'count' ? 'rows' : chart.series.map(s => s.name).join(', ') || 'numbers'} by ${chart.groups.by}${chart.groups.how === 'avg' ? ' (average)' : ''}`
  const whole = range?.r0 === 0 && range.r1 === OPEN_END
  return `${table}${range && !whole ? `, ${rangeName({ ...range, r1: Math.max(range.r0, Math.min(range.r1, rows - 1)) })}` : ''}`
}

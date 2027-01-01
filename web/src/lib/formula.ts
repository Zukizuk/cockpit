// Formulas in a table's cells, written as in Excel so the .csv still works there: =SUM(B2:B7), =B2*C2, =ROUND(D2/3, 1).
// What they come to is worked out in server/lib/table-values.js, which Cockpit uses too; here, what becomes of them when
// rows and columns are moved, put in and taken out.
import { colIndex, colLetters, isTotalRow } from '../../../server/lib/table-values.js'

export { OPEN_END, colLetters, evaluate, hasFormulas, isTotalRow, totalRows, valuesOf, type Cell } from '../../../server/lib/table-values.js'

/** A formula moved by `rows` rows (a row sorted elsewhere): its cell names move with it, as Excel's do. */
export const shiftRows = (formula: string, rows: number) =>
  !rows || !formula.startsWith('=') ? formula : formula.replace(/(?<![A-Za-z])([A-Za-z]{1,3})(\d+)(?![\d(])(?!\s*\()/g, (_, col: string, row: string) => `${col}${Math.max(1, Number(row) + rows)}`)

/** Where the places a to b are now, end to end; null when all of them are gone. */
function span(a: number, b: number, to: (i: number) => number): [number, number] | null {
  let lo = Infinity
  let hi = -1
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
    const n = to(i)
    if (n < 0) continue
    lo = Math.min(lo, n)
    hi = Math.max(hi, n)
  }
  return hi < 0 ? null : [lo, hi]
}

/** A formula after rows or columns moved: every cell it names is named where it is now. `row` and `col` give the new place
 *  of an old one (from 0), or -1 when it is gone: a cell gone becomes #REF!, a block keeps what is left of it (and
 *  takes in what was put inside it), as in Excel. */
export function mapRefs(formula: string, row: (r: number) => number, col: (c: number) => number): string {
  if (!formula.startsWith('=')) return formula
  return formula.replace(/(?<![A-Za-z0-9$.])(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})(?:(\s*:\s*)(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5}))?(?![\dA-Za-z]|\s*\()/g, (all, c$, c, r$, r, colon, d$, d, s$, s) => {
    const r0 = Number(r) - 1
    const c0 = colIndex(c)
    if (r0 < 0) return all
    if (!colon) {
      const [nr, nc] = [row(r0), col(c0)]
      if (nr === r0 && nc === c0) return all
      return nr < 0 || nc < 0 ? '#REF!' : `${c$}${colLetters(nc)}${r$}${nr + 1}`
    }
    const r1 = Number(s) - 1
    const c1 = colIndex(d)
    const rs = span(r0, r1, row)
    const cs = span(c0, c1, col)
    if (!rs || !cs) return '#REF!'
    if (rs[0] === Math.min(r0, r1) && rs[1] === Math.max(r0, r1) && cs[0] === Math.min(c0, c1) && cs[1] === Math.max(c0, c1)) return all
    return `${c$}${colLetters(cs[0])}${r$}${rs[0] + 1}${colon}${d$}${colLetters(cs[1])}${s$}${rs[1] + 1}`
  })
}
const as = (i: number) => i

/** What was put in or taken out of a table, for the charts of it: `at` from 0. */
export type TableMove = { axis: 'row' | 'col'; at: number; n: number }
export const movedTo = (m: TableMove) => (i: number) => (i < m.at ? i : m.n > 0 ? i + m.n : i < m.at - m.n ? -1 : i + m.n)
type Block = { r0: number; c0: number; r1: number; c1: number }

/** A chart's block after that (null: all of it is gone). `rows`: the table as it was. Rows put right after the block, at
 *  the table's end or over its total, are taken in. */
export function moveBlock(g: Block, m: TableMove, rows: string[][]): Block | null {
  const to = movedTo(m)
  if (m.axis === 'col') {
    const cs = span(g.c0, g.c1, to)
    return cs && { ...g, c0: cs[0], c1: cs[1] }
  }
  if (g.r1 >= rows.length) return m.at > g.r0 ? g : { ...g, r0: to(g.r0) < 0 ? m.at : to(g.r0) }
  if (m.n > 0 && m.at === g.r1 + 1 && g.r1 > g.r0 && (m.at >= rows.length || isTotalRow(rows[m.at]))) return { ...g, r1: g.r1 + m.n }
  const rs = span(g.r0, g.r1, to)
  return rs && { ...g, r0: rs[0], r1: rs[1] }
}

/** Rows with an empty one put in at `at` (from 0), the formulas following. A total right under it takes it in, as people
 *  mean when they add a line over the total (=SUM(B2:B7) becomes =SUM(B2:B8)). */
export function insertRow(rows: string[][], at: number): string[][] {
  const down = (r: number) => (r >= at ? r + 1 : r)
  const moved = rows.map((row, i) =>
    row.map(v => {
      const f = mapRefs(v, down, as)
      if (i !== at || !v.startsWith('=')) return f
      // (a block that ends on the row above: its end moves down one)
      return f.replace(/([A-Za-z]+\$?)(\d+)(\s*:\s*\$?[A-Za-z]+\$?)(\d+)/g, (all, a, from, mid, to) => (Number(to) === at && Number(from) <= at && Number(from) > 1 ? `${a}${from}${mid}${at + 1}` : all))
    }),
  )
  return [...moved.slice(0, at), Array(rows[0]?.length ?? 0).fill(''), ...moved.slice(at)]
}
export const removeRow = (rows: string[][], at: number): string[][] =>
  rows.filter((_, i) => i !== at).map(row => row.map(v => mapRefs(v, r => (r === at ? -1 : r > at ? r - 1 : r), as)))
export const insertColumn = (rows: string[][], at: number, name: string): string[][] =>
  rows.map((row, i) => {
    const moved = row.map(v => mapRefs(v, as, c => (c >= at ? c + 1 : c)))
    return [...moved.slice(0, at), i === 0 ? name : '', ...moved.slice(at)]
  })
export const removeColumn = (rows: string[][], at: number): string[][] =>
  rows.map(row => row.filter((_, c) => c !== at).map(v => mapRefs(v, as, c => (c === at ? -1 : c > at ? c - 1 : c))))

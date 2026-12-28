// Formulas in a table's cells, written as in Excel so the .csv still works there: =SUM(B2:B7), =B2*C2, =ROUND(D2/3, 1).
// Cells are named as Excel names them: columns A, B, C…, rows from 1, where row 1 is the header. Only numbers and a
// small set of functions; no eval, nothing reaches outside the table. A formula that can't be worked out shows an
// error word, like Excel's.

export type Cell = { value: string; error?: string }

/** A number in a cell as people write them: "1,200", "€30", "GH₵ 50", "12%" (as 12), "-4.5", "12,50"; anything else is not a
 *  number. (The same as tableFormat's numberIn, so a formula adds up what the selection does.) */
export function cellNumber(v: string): number | null {
  let s = String(v ?? '').trim().replace(/GH₵|[\s€$£%]/g, '')
  // a comma with anything but three digits after it is a decimal comma (12,50 is 12.5; 1,200 is 1200), and so is one
  // after dots (1.234,56) or after a lone 0 (0,125)
  if (/^[-+]?(\d*,(\d{1,2}|\d{4,})|0,\d+|\d{1,3}(\.\d{3})+,\d+)$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  s = s.replace(/,/g, '')
  return s && /^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(s) ? Number(s) : null
}

const colIndex = (letters: string) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
export const colLetters = (i: number) => {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

class FormulaError extends Error {}

/** A result as a person writes it: 12,400 and 3.25 (no long tails of digits). */
const showNumber = (n: number) => (Math.round(n * 1e10) / 1e10).toLocaleString('en-US', { maximumFractionDigits: 10, useGrouping: Math.abs(n) >= 1000 })

type Token = { t: 'num' | 'ref' | 'range' | 'fn' | 'op' | '(' | ')' | ','; v: string }

function tokens(src: string): Token[] {
  const out: Token[] = []
  const re = /\s*(?:(\d*\.?\d+(?:e[-+]?\d+)?)|(\$?[A-Za-z]+\$?\d+:\$?[A-Za-z]+\$?\d+)|(\$?[A-Za-z]+\$?\d+)|([A-Za-z]+)\s*(?=\()|([-+*/^&<>=]{1,2})|([(),]))/giy
  let m: RegExpExecArray | null
  let at = 0
  while (at < src.length) {
    // (a cell it named was deleted)
    if (/^\s*#REF!/.test(src.slice(at))) throw new FormulaError('#REF!')
    re.lastIndex = at
    m = re.exec(src)
    if (!m || m[0].length === 0) {
      if (!src.slice(at).trim()) break
      throw new FormulaError('#SYNTAX')
    }
    at = re.lastIndex
    if (m[1] !== undefined) out.push({ t: 'num', v: m[1] })
    else if (m[2]) out.push({ t: 'range', v: m[2].replace(/\$/g, '').toUpperCase() })
    else if (m[3]) out.push({ t: 'ref', v: m[3].replace(/\$/g, '').toUpperCase() })
    else if (m[4]) out.push({ t: 'fn', v: m[4].toUpperCase() })
    else if (m[5]) out.push({ t: 'op', v: m[5] })
    else out.push({ t: m[6] as '(' | ')' | ',', v: m[6] })
  }
  return out
}

type Value = number | number[]

const FUNCTIONS: Record<string, (args: Value[]) => number> = {
  SUM: a => flat(a).reduce((s, x) => s + x, 0),
  AVERAGE: a => {
    const f = flat(a)
    if (!f.length) throw new FormulaError('#DIV/0!')
    return f.reduce((s, x) => s + x, 0) / f.length
  },
  MIN: a => (flat(a).length ? Math.min(...flat(a)) : 0),
  MAX: a => (flat(a).length ? Math.max(...flat(a)) : 0),
  COUNT: a => flat(a).length,
  ROUND: a => {
    const [x, d = 0] = a.map(one)
    const p = 10 ** Math.trunc(d)
    return Math.round(x * p) / p
  },
  ABS: a => Math.abs(one(a[0])),
}
const flat = (a: Value[]) => a.flatMap(x => (Array.isArray(x) ? x : [x]))
const one = (v: Value | undefined) => {
  if (v === undefined) throw new FormulaError('#VALUE!')
  if (Array.isArray(v)) {
    if (v.length !== 1) throw new FormulaError('#VALUE!')
    return v[0]
  }
  return v
}

/** Works out every cell of the table: a formula's result, or its error; other cells as they are. */
export function evaluate(rows: string[][]): Cell[][] {
  const done = new Map<string, Cell>()
  const busy = new Set<string>()

  const cellAt = (r: number, c: number): Cell => {
    const key = `${r}:${c}`
    const known = done.get(key)
    if (known) return known
    const raw = rows[r]?.[c] ?? ''
    if (!raw.startsWith('=') || raw.length < 2) return { value: raw }
    if (busy.has(key)) throw new FormulaError('#CYCLE!')
    busy.add(key)
    let cell: Cell
    try {
      const n = run(raw.slice(1))
      cell = { value: Number.isFinite(n) ? showNumber(n) : '#NUM!' }
    } catch (e) {
      cell = { value: e instanceof FormulaError ? e.message : '#ERROR!', error: e instanceof FormulaError ? e.message : '#ERROR!' }
      if (cell.value === '#NUM!') cell.error = '#NUM!'
    } finally {
      busy.delete(key)
    }
    done.set(key, cell)
    return cell
  }
  // a referenced cell's number: empty counts as 0 in sums and sums only; words are skipped in a range
  const numberAt = (r: number, c: number, inRange: boolean): number | null => {
    const cell = cellAt(r, c)
    if (cell.error) throw new FormulaError(cell.error)
    const n = cellNumber(cell.value)
    if (n !== null) return n
    if (inRange) return null
    if (!cell.value.trim()) return 0
    throw new FormulaError('#VALUE!')
  }
  const at = (ref: string) => {
    const m = /^([A-Z]+)(\d+)$/.exec(ref)!
    return { r: Number(m[2]) - 1, c: colIndex(m[1]) }
  }

  function run(src: string): number {
    const toks = tokens(src)
    let i = 0
    const peek = () => toks[i]
    const take = () => toks[i++]
    const expect = (t: Token['t']) => {
      if (peek()?.t !== t) throw new FormulaError('#SYNTAX')
      return take()
    }
    // + and -, then * and /, then ^, then a value
    const sum = (): Value => {
      let v = product()
      while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) {
        const op = take().v
        const r = one(product())
        v = op === '+' ? one(v) + r : one(v) - r
      }
      return v
    }
    const product = (): Value => {
      let v = power()
      while (peek()?.t === 'op' && (peek().v === '*' || peek().v === '/')) {
        const op = take().v
        const r = one(power())
        if (op === '/' && r === 0) throw new FormulaError('#DIV/0!')
        v = op === '*' ? one(v) * r : one(v) / r
      }
      return v
    }
    const power = (): Value => {
      const v = unary()
      if (peek()?.t === 'op' && peek().v === '^') {
        take()
        return one(v) ** one(power())
      }
      return v
    }
    const unary = (): Value => {
      if (peek()?.t === 'op' && (peek().v === '-' || peek().v === '+')) {
        const op = take().v
        const v = one(unary())
        return op === '-' ? -v : v
      }
      return atom()
    }
    const atom = (): Value => {
      const tk = take()
      if (!tk) throw new FormulaError('#SYNTAX')
      if (tk.t === 'num') return Number(tk.v)
      if (tk.t === 'ref') {
        const { r, c } = at(tk.v)
        if (r < 0 || r >= rows.length || c < 0 || c >= (rows[0]?.length ?? 0)) throw new FormulaError('#REF!')
        return numberAt(r, c, false) ?? 0
      }
      if (tk.t === 'range') {
        const [a, b] = tk.v.split(':').map(at)
        const out: number[] = []
        for (let r = Math.max(0, Math.min(a.r, b.r)); r <= Math.min(rows.length - 1, Math.max(a.r, b.r)); r++)
          for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) {
            const n = numberAt(r, c, true)
            if (n !== null) out.push(n)
          }
        return out
      }
      if (tk.t === 'fn') {
        const fn = FUNCTIONS[tk.v]
        if (!fn) throw new FormulaError('#NAME?')
        expect('(')
        const args: Value[] = []
        if (peek()?.t !== ')') {
          args.push(sum())
          while (peek()?.t === ',') {
            take()
            args.push(sum())
          }
        }
        expect(')')
        return fn(args)
      }
      if (tk.t === '(') {
        const v = sum()
        expect(')')
        return v
      }
      throw new FormulaError('#SYNTAX')
    }
    const v = one(sum())
    if (i < toks.length) throw new FormulaError('#SYNTAX')
    return v
  }

  return rows.map((row, r) =>
    row.map((_, c) => {
      try {
        return cellAt(r, c)
      } catch (e) {
        const msg = e instanceof FormulaError ? e.message : '#ERROR!'
        return { value: msg, error: msg }
      }
    }),
  )
}

/** Whether any cell of the table is a formula. */
export const hasFormulas = (rows: string[][]) => rows.some(r => r.some(c => c.startsWith('=') && c.length > 1))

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
export const OPEN_END = 9998 // a chart of a whole table runs to the last row there can be, so rows added later are in it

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

/** A total row: one with a formula over a range of rows (=SUM(D2:D7)). Sorting keeps it under the rest. One that adds up
 *  its own row (=SUM(B2:C2)) is a row like any other. */
export const isTotalRow = (row: string[]) =>
  row.some(c => c.startsWith('=') && [...c.matchAll(/[A-Za-z]+\$?(\d+):\$?[A-Za-z]+\$?(\d+)/g)].some(m => m[1] !== m[2]))

/** The rows of a table that total the others, left out of a chart (it would draw the total as one more bar): a formula
 *  over the rows, or "Total" as the first word in it (a sheet's own total, kept as a number). */
export const totalRows = (rows: string[][]) =>
  new Set(rows.flatMap((row, r) => (r > 0 && (isTotalRow(row) || /^(grand\s+)?totals?:?$/i.test(row.find(c => c.trim())?.trim() ?? '')) ? [r] : [])))

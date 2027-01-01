// What a table's cells say, for the window (web/src/lib/tableFormat.ts and formula.ts) and for Cockpit, which works out
// a chart before it goes to the phone (chart-data.js): cells named as Excel names them, the numbers and dates in them as
// people write them, and formulas worked out.

// ---- cells by name ------------------------------------------------------------------------------------------

/** A column's letters by its place, from 0 (A, B… AA), and the other way round. */
export const colLetters = i => {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}
export const colIndex = letters => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

/** A block of cells, { r0, c0, r1, c1 }: rows and columns from 0, row 0 being the header (Excel's row 1). Always
 *  top-left to bottom-right. */
export const block = (a, b) => ({
  r0: Math.min(a.r, b.r),
  c0: Math.min(a.c, b.c),
  r1: Math.max(a.r, b.r),
  c1: Math.max(a.c, b.c),
})
export const cellName = (r, c) => `${colLetters(c)}${r + 1}`
export const rangeName = g => (g.r0 === g.r1 && g.c0 === g.c1 ? cellName(g.r0, g.c0) : `${cellName(g.r0, g.c0)}:${cellName(g.r1, g.c1)}`)

/** "B2", "b2:c4" or "C4:B2" as a block; anything else is null. */
export function parseRange(text) {
  const m = /^\s*([A-Za-z]{1,3})(\d{1,4})(?:\s*:\s*([A-Za-z]{1,3})(\d{1,4}))?\s*$/.exec(String(text ?? ''))
  if (!m) return null
  const a = { r: Number(m[2]) - 1, c: colIndex(m[1]) }
  const b = m[3] ? { r: Number(m[4]) - 1, c: colIndex(m[3]) } : a
  if (a.r < 0 || b.r < 0) return null
  return block(a, b)
}

/** The last row there can be: a chart of a whole table runs to it, so rows added later are in it. */
export const OPEN_END = 9998

// ---- values -------------------------------------------------------------------------------------------------

/** A number as people write it: "1,200", "€30", "GH₵ 12.50", "-4.5", "12,50"; anything else is null. */
export function numberIn(v) {
  let s = String(v ?? '').trim().replace(/GH₵|[\s€$£%]/g, '')
  // a comma with anything but three digits after it is a decimal comma (12,50 is 12.5; 1,200 is 1200), and so is one
  // after dots (1.234,56) or after a lone 0 (0,125)
  if (/^[-+]?(\d*,(\d{1,2}|\d{4,})|0,\d+|\d{1,3}(\.\d{3})+,\d+)$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  s = s.replace(/,/g, '')
  return s && /^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(s) ? Number(s) : null
}

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null
}
/** A date as written: 2026-11-29, 29/11/2026 (day first, as in Ghana and the UK), 29 Nov 2026, or without the year
 *  (29/11, 29 Nov: this year); as 2026-11-29, or null. */
export function dateIn(v, year = new Date().getFullYear()) {
  const s = String(v ?? '').trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?$/.exec(s)
  if (m) return iso(m[3] ? +m[3] : year, +m[2], +m[1])
  m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?(?:\s+(\d{4}))?$/.exec(s)
  if (m && MONTHS.includes(m[2].toLowerCase())) return iso(m[3] ? +m[3] : year, MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1])
  return null
}

// ---- formulas -----------------------------------------------------------------------------------------------
// Written as in Excel so the .csv still works there: =SUM(B2:B7), =B2*C2, =ROUND(D2/3, 1). Only numbers and a small set
// of functions; no eval, nothing reaches outside the table. A formula that can't be worked out shows an error word, like
// Excel's.

class FormulaError extends Error {}

/** A result as a person writes it: 12,400 and 3.25 (no long tails of digits). */
const showNumber = n => (Math.round(n * 1e10) / 1e10).toLocaleString('en-US', { maximumFractionDigits: 10, useGrouping: Math.abs(n) >= 1000 })

/** A formula as its parts: { t: num, ref, range, fn, op or the mark itself, v: as written }. */
function tokens(src) {
  const out = []
  const re = /\s*(?:(\d*\.?\d+(?:e[-+]?\d+)?)|(\$?[A-Za-z]+\$?\d+:\$?[A-Za-z]+\$?\d+)|(\$?[A-Za-z]+\$?\d+)|([A-Za-z]+)\s*(?=\()|([-+*/^&<>=]{1,2})|([(),]))/giy
  let m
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
    else out.push({ t: m[6], v: m[6] })
  }
  return out
}

// (a value is a number, or a block's numbers)
const FUNCTIONS = {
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
const flat = a => a.flatMap(x => (Array.isArray(x) ? x : [x]))
const one = v => {
  if (v === undefined) throw new FormulaError('#VALUE!')
  if (Array.isArray(v)) {
    if (v.length !== 1) throw new FormulaError('#VALUE!')
    return v[0]
  }
  return v
}

/** Works out every cell of the table ({ value, error? }): a formula's result, or its error; other cells as they are. */
export function evaluate(rows) {
  const done = new Map()
  const busy = new Set()

  const cellAt = (r, c) => {
    const key = `${r}:${c}`
    const known = done.get(key)
    if (known) return known
    const raw = rows[r]?.[c] ?? ''
    if (!raw.startsWith('=') || raw.length < 2) return { value: raw }
    if (busy.has(key)) throw new FormulaError('#CYCLE!')
    busy.add(key)
    let cell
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
  const numberAt = (r, c, inRange) => {
    const cell = cellAt(r, c)
    if (cell.error) throw new FormulaError(cell.error)
    const n = numberIn(cell.value)
    if (n !== null) return n
    if (inRange) return null
    if (!cell.value.trim()) return 0
    throw new FormulaError('#VALUE!')
  }
  const at = ref => {
    const m = /^([A-Z]+)(\d+)$/.exec(ref)
    return { r: Number(m[2]) - 1, c: colIndex(m[1]) }
  }

  function run(src) {
    const toks = tokens(src)
    let i = 0
    const peek = () => toks[i]
    const take = () => toks[i++]
    const expect = t => {
      if (peek()?.t !== t) throw new FormulaError('#SYNTAX')
      return take()
    }
    // + and -, then * and /, then ^, then a value
    const sum = () => {
      let v = product()
      while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) {
        const op = take().v
        const r = one(product())
        v = op === '+' ? one(v) + r : one(v) - r
      }
      return v
    }
    const product = () => {
      let v = power()
      while (peek()?.t === 'op' && (peek().v === '*' || peek().v === '/')) {
        const op = take().v
        const r = one(power())
        if (op === '/' && r === 0) throw new FormulaError('#DIV/0!')
        v = op === '*' ? one(v) * r : one(v) / r
      }
      return v
    }
    const power = () => {
      const v = unary()
      if (peek()?.t === 'op' && peek().v === '^') {
        take()
        return one(v) ** one(power())
      }
      return v
    }
    const unary = () => {
      if (peek()?.t === 'op' && (peek().v === '-' || peek().v === '+')) {
        const op = take().v
        const v = one(unary())
        return op === '-' ? -v : v
      }
      return atom()
    }
    const atom = () => {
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
        const out = []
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
        const args = []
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
export const hasFormulas = rows => rows.some(r => r.some(c => c.startsWith('=') && c.length > 1))

/** A total row: one with a formula over a range of rows (=SUM(D2:D7)). Sorting keeps it under the rest. One that adds up
 *  its own row (=SUM(B2:C2)) is a row like any other. */
export const isTotalRow = row =>
  row.some(c => c.startsWith('=') && [...c.matchAll(/[A-Za-z]+\$?(\d+):\$?[A-Za-z]+\$?(\d+)/g)].some(m => m[1] !== m[2]))

/** The rows of a table that total the others, left out of a chart (it would draw the total as one more bar): a formula
 *  over the rows, or "Total" as the first word in it (a sheet's own total, kept as a number). */
export const totalRows = rows =>
  new Set(rows.flatMap((row, r) => (r > 0 && (isTotalRow(row) || /^(grand\s+)?totals?:?$/i.test(row.find(c => c.trim())?.trim() ?? '')) ? [r] : [])))

/** A table's cells as they show: its formulas worked out. */
export const valuesOf = rows => (hasFormulas(rows) ? evaluate(rows).map(r => r.map(c => c.value)) : rows)

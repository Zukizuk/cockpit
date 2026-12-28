// A table's columns: their types (how a cell shows), their highlight rules (which cells are tinted), and cells named as
// Excel names them (B2, B2:C4). The cells themselves stay plain text in the .csv, so Excel reads them as they are;
// only how they show changes. Self-contained (no imports): the unit tests run this file as it is.

export type ColumnType = 'text' | 'number' | 'currency' | 'date' | 'choice' | 'checkbox'
export type When = 'above' | 'below' | 'equals' | 'contains' | 'empty' | 'overdue' | 'ticked'
export type Shade = 'red' | 'orange' | 'yellow' | 'green' | 'blue'
/** row: the whole row takes the colour when this column's cell meets the rule (not only the cell) */
export type Rule = { when: When; value?: string; color: Shade; row?: boolean }
export type ColumnSetting = { type?: ColumnType; symbol?: string; options?: string[]; rules?: Rule[]; /** worked out from the cells, not set: numbers sit to the right as written */ guessed?: boolean }
export type TableMeta = { columns: (ColumnSetting | null)[] }

export const TYPES: { type: ColumnType; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'currency', label: 'Currency' },
  { type: 'date', label: 'Date' },
  { type: 'choice', label: 'Choice' },
  { type: 'checkbox', label: 'Checkbox' },
]
export const WHENS: { when: When; label: string; value?: boolean }[] = [
  { when: 'above', label: 'is above', value: true },
  { when: 'below', label: 'is below', value: true },
  { when: 'equals', label: 'is', value: true },
  { when: 'contains', label: 'contains', value: true },
  { when: 'empty', label: 'is empty' },
  { when: 'overdue', label: 'is a date before today' },
  { when: 'ticked', label: 'is ticked' },
]
export const SHADES: Shade[] = ['red', 'orange', 'yellow', 'green', 'blue']
export const SYMBOLS = ['€', '$', '£', 'GH₵']
export const emptyMeta = (): TableMeta => ({ columns: [] })

// ---- cells by name ------------------------------------------------------------------------------------------

export const colLetters = (i: number) => {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}
export const colIndex = (letters: string) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

/** A block of cells: rows and columns from 0, row 0 being the header (Excel's row 1). Always top-left to bottom-right. */
export type Range = { r0: number; c0: number; r1: number; c1: number }
export const block = (a: { r: number; c: number }, b: { r: number; c: number }): Range => ({
  r0: Math.min(a.r, b.r),
  c0: Math.min(a.c, b.c),
  r1: Math.max(a.r, b.r),
  c1: Math.max(a.c, b.c),
})
export const cellName = (r: number, c: number) => `${colLetters(c)}${r + 1}`
export const rangeName = (g: Range) => (g.r0 === g.r1 && g.c0 === g.c1 ? cellName(g.r0, g.c0) : `${cellName(g.r0, g.c0)}:${cellName(g.r1, g.c1)}`)
export const inRange = (g: Range, r: number, c: number) => r >= g.r0 && r <= g.r1 && c >= g.c0 && c <= g.c1

/** "B2", "b2:c4" or "C4:B2" as a block; anything else is null. */
export function parseRange(text: string): Range | null {
  const m = /^\s*([A-Za-z]{1,3})(\d{1,4})(?:\s*:\s*([A-Za-z]{1,3})(\d{1,4}))?\s*$/.exec(String(text ?? ''))
  if (!m) return null
  const a = { r: Number(m[2]) - 1, c: colIndex(m[1]) }
  const b = m[3] ? { r: Number(m[4]) - 1, c: colIndex(m[3]) } : a
  if (a.r < 0 || b.r < 0) return null
  return block(a, b)
}

/** The cell names in a line of text ("B2 times C2 gives D2", "the total in D2:D7"), where each is, for colouring. */
export function cellRefsIn(text: string): { at: number; text: string; range: Range }[] {
  const out: { at: number; text: string; range: Range }[] = []
  const re = /\b([A-Z]{1,2}\d{1,4}(?::[A-Z]{1,2}\d{1,4})?)\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const range = parseRange(m[1])
    if (range) out.push({ at: m.index, text: m[1], range })
  }
  return out
}

// ---- values -------------------------------------------------------------------------------------------------

/** A number as people write it: "1,200", "€30", "GH₵ 12.50", "-4.5", "12,50"; anything else is null. */
export function numberIn(v: string): number | null {
  let s = String(v ?? '').trim().replace(/GH₵|[\s€$£%]/g, '')
  // a comma with anything but three digits after it is a decimal comma (12,50 is 12.5; 1,200 is 1200), and so is one
  // after dots (1.234,56) or after a lone 0 (0,125)
  if (/^[-+]?(\d*,(\d{1,2}|\d{4,})|0,\d+|\d{1,3}(\.\d{3})+,\d+)$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  s = s.replace(/,/g, '')
  return s && /^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(s) ? Number(s) : null
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const iso = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null
}
/** A date as written: 2026-11-29, 29/11/2026 (day first, as in Ghana and the UK), 29 Nov 2026, or without the year
 *  (29/11, 29 Nov: this year); as 2026-11-29, or null. */
export function dateIn(v: string, year = new Date().getFullYear()): string | null {
  const s = String(v ?? '').trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?$/.exec(s)
  if (m) return iso(m[3] ? +m[3] : year, +m[2], +m[1])
  m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?(?:\s+(\d{4}))?$/.exec(s)
  if (m && MONTHS.includes(m[2].toLowerCase())) return iso(m[3] ? +m[3] : year, MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1])
  return null
}
export const isTicked = (v: string) => /^(true|yes|y|x|1|✓|✔)$/i.test(String(v ?? '').trim())

const grouped = (n: number, decimals?: number) =>
  n.toLocaleString('en-US', decimals === undefined ? { maximumFractionDigits: 6 } : { minimumFractionDigits: decimals, maximumFractionDigits: decimals })

/** How a cell shows in its column: the text, and whether it sits to the right (numbers). A value that doesn't fit the
 *  type (a word in a number column) shows as written. */
export function display(value: string, set: ColumnSetting | null | undefined): { text: string; right?: boolean } {
  const v = String(value ?? '')
  const type = set?.type ?? 'text'
  if (!v.trim() || type === 'text' || type === 'choice' || type === 'checkbox') return { text: v }
  if (type === 'number' || type === 'currency') {
    const n = numberIn(v)
    if (n === null) return { text: v }
    if (set?.guessed) return { text: v, right: true }
    if (type === 'number') return { text: grouped(n), right: true }
    const sym = set?.symbol || '€'
    return { text: `${n < 0 ? '-' : ''}${sym}${sym.length > 1 ? ' ' : ''}${grouped(Math.abs(n), 2)}`, right: true }
  }
  const d = dateIn(v)
  if (!d) return { text: v }
  const [y, m, day] = d.split('-').map(Number)
  return { text: `${day} ${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${y}` }
}

/** What a typed value is kept as: a date as 2026-11-29 (Excel reads it), the rest as typed. */
export function stored(value: string, set: ColumnSetting | null | undefined) {
  // (a day with more after it, "2026-12-03 14:00", is left as it is: the rest would be lost)
  if (set?.type === 'date') return /^\d{4}-\d{1,2}-\d{1,2}\D/.test(value.trim()) ? value : (dateIn(value) ?? value)
  return value
}

/** Whether a cell (as it shows: a formula's result) meets a rule. `today` as 2026-11-29. */
export function meets(rule: Rule, value: string, today: string): boolean {
  const v = String(value ?? '').trim()
  const want = String(rule.value ?? '').trim()
  switch (rule.when) {
    case 'empty':
      return !v
    case 'ticked':
      return isTicked(v)
    case 'overdue': {
      const d = dateIn(v)
      return !!d && d < today
    }
    case 'contains':
      return !!want && v.toLowerCase().includes(want.toLowerCase())
    case 'equals': {
      const a = numberIn(v)
      const b = numberIn(want)
      return a !== null && b !== null ? a === b : !!v && v.toLowerCase() === want.toLowerCase()
    }
    case 'above':
    case 'below': {
      const a = numberIn(v)
      const b = numberIn(want)
      if (a !== null && b !== null) return rule.when === 'above' ? a > b : a < b
      const da = dateIn(v)
      const db = dateIn(want)
      if (da && db) return rule.when === 'above' ? da > db : da < db
      return false
    }
  }
  return false
}

/** The shade a cell takes: the first of its column's rules that it meets. */
export const shadeFor = (set: ColumnSetting | null | undefined, value: string, today: string): Shade | undefined => set?.rules?.find(r => meets(r, value, today))?.color

/** A rule in words, for the panel and for Claude: "above 100, red". */
export const ruleText = (r: Rule) => `${WHENS.find(w => w.when === r.when)?.label ?? r.when}${r.value !== undefined && WHENS.find(w => w.when === r.when)?.value ? ` ${r.value}` : ''}${r.row ? ' (whole row)' : ''}`

/** The colour a whole row takes: the first whole-row rule, in any column, that the row's cell there meets. */
export function rowShadeFor(m: TableMeta | null | undefined, cellAt: (c: number) => string, today: string): Shade | undefined {
  const columns = m?.columns ?? []
  for (let c = 0; c < columns.length; c++) {
    const hit = columns[c]?.rules?.find(r => r.row && meets(r, cellAt(c), today))
    if (hit) return hit.color
  }
  return undefined
}

// ---- keeping the settings in step with the columns ------------------------------------------------------------

const cols = (m: TableMeta | null | undefined) => [...(m?.columns ?? [])]
export const settingOf = (m: TableMeta | null | undefined, c: number) => m?.columns?.[c] ?? null
export function withSetting(m: TableMeta | null | undefined, c: number, set: ColumnSetting | null): TableMeta {
  const next = cols(m)
  while (next.length <= c) next.push(null)
  next[c] = set && Object.keys(set).length ? set : null
  return { columns: next }
}
/** A column put in at `at`: the ones after it move along with their settings. */
export const metaInsert = (m: TableMeta | null | undefined, at: number): TableMeta => {
  const next = cols(m)
  if (at < next.length) next.splice(at, 0, null)
  return { columns: next }
}
/** A column taken out: its settings go with it. */
export const metaDrop = (m: TableMeta | null | undefined, c: number): TableMeta => ({ columns: cols(m).filter((_, i) => i !== c) })

/** A column's type from a word Claude or a person gives ("money", "tick box"). */
export function typeFrom(word: string): ColumnType | null {
  const w = String(word ?? '').trim().toLowerCase()
  if (/^(text|words?|plain)$/.test(w)) return 'text'
  if (/^(number|numbers|numeric|int|integer|decimal)$/.test(w)) return 'number'
  if (/^(currency|money|amount|price|cost)$/.test(w)) return 'currency'
  if (/^(date|day|when|deadline)$/.test(w)) return 'date'
  if (/^(choice|choices|dropdown|drop-down|list|select|options?|status)$/.test(w)) return 'choice'
  if (/^(checkbox|check box|tick|tick box|tickbox|boolean|done|yes\/no)$/.test(w)) return 'checkbox'
  return null
}

/**
 * What a column with no type set most likely holds, from its cells (a total row, =SUM…, left out): numbers (to the
 * right, as written), money when every one carries the same symbol, or TRUE / FALSE as boxes to tick. Two filled cells
 * at least; a number with a leading zero (an id, a phone number) stays text.
 */
export function guessColumns(rows: string[][]): (ColumnSetting | null)[] {
  const width = Math.max(0, ...rows.map(r => r.length))
  return Array.from({ length: width }, (_, c) => {
    const vals = rows.slice(1).map(r => String(r[c] ?? '').trim()).filter(v => v && !v.startsWith('='))
    if (vals.length < 2) return null
    if (vals.every(v => /^(true|false)$/i.test(v))) return { type: 'checkbox', guessed: true }
    if (!vals.every(v => numberIn(v) !== null && !/^[-+]?0\d/.test(v.replace(/[^\d+-]/g, '')) && !dateIn(v))) return null
    const sym = SYMBOLS.find(x => vals.every(v => v.includes(x)))
    return sym ? { type: 'currency', symbol: sym, guessed: true } : { type: 'number', guessed: true }
  })
}

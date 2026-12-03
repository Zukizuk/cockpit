// A table copied from a terminal is drawn with lines (┌─┬─┐ │ ├─┼─┤, or psql's and mysql's +---+ and |), which no
// Markdown reads as a table. Pasted into a note, it is written as a Markdown table instead, so it shows as one.

const UNICODE_BAR = /[│┃║]/
const BAR = /^[│┃║|]$/

/** A ruled line: only line-drawing characters, + = - | and spaces, with some run of it across (not a Markdown table's
 *  own |---|---| line, which has no corner). */
function isRule(line: string) {
  const t = line.trim()
  if (!/^[─-╿+\-=|: ]+$/.test(t)) return false
  if ((t.match(/[─━═\-=]/g) || []).length < 3) return false
  return /[─-╿+]/.test(t)
}

/** A row: it starts and ends with an upright bar. */
function isRow(line: string) {
  const t = line.trim()
  return t.length > 1 && BAR.test(t[0]) && BAR.test(t[t.length - 1])
}

function cellsOf(line: string) {
  const t = line.trim()
  // a | inside a cell is a character when the table's bars are box ones
  const bar = UNICODE_BAR.test(t[0]) ? UNICODE_BAR : /\|/
  return t
    .slice(1, -1)
    .split(new RegExp(bar.source, 'g'))
    .map(c => c.trim())
}

const cell = (c: string) => c.replace(/\|/g, '\\|')

/** The run of lines as a Markdown table: the first row the header, rows between rules joined into one when the table
 *  rules off each of its rows (a cell wrapped onto two lines). */
function toMarkdown(lines: string[]) {
  const ruled = lines.map(isRule)
  const firstRow = ruled.indexOf(false)
  const afterHeader = ruled.indexOf(true, firstRow)
  // rules between its rows (not only under the header and at the bottom): each ruled-off group is one row
  const rowsRuled = afterHeader >= 0 && ruled.slice(afterHeader + 1, ruled.lastIndexOf(true)).includes(true)
  const rows: string[][] = []
  let group: string[][] = []
  const flush = () => {
    if (!group.length) return
    const width = Math.max(...group.map(r => r.length))
    rows.push(Array.from({ length: width }, (_, i) => group.map(r => r[i] || '').filter(Boolean).join(' ')))
    group = []
  }
  lines.forEach((line, i) => {
    if (ruled[i]) return flush()
    group.push(cellsOf(line))
    // the header is always one row; elsewhere a row is one line unless the table rules off each row
    if (i < afterHeader && !rowsRuled) flush()
    else if (!rowsRuled) flush()
  })
  flush()
  const width = Math.max(...rows.map(r => r.length))
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => cell(r[i] ?? '')).join(' | ')} |`
  return [line(rows[0]), `| ${Array(width).fill('---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n')
}

/** The text with each terminal table in it written as a Markdown table, the other lines as they were; null when it
 *  holds none. */
export function boxTablesToMarkdown(text: string): string | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let found = false
  for (let i = 0; i < lines.length; ) {
    let j = i
    while (j < lines.length && (isRule(lines[j]) || isRow(lines[j]))) j++
    const run = lines.slice(i, j)
    if (run.length >= 3 && run.some(isRule) && run.some(l => !isRule(l))) {
      out.push(toMarkdown(run))
      found = true
      i = j
    } else {
      out.push(...(run.length ? run : [lines[i]]))
      i = Math.max(j, i + 1)
    }
  }
  return found ? out.join('\n') : null
}

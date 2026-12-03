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

const widest = (rows: string[][]) => rows.reduce((w, r) => Math.max(w, r.length), 0)

/** The run of lines as a Markdown table, the first row the header. When the table rules off each of its rows (two or
 *  more rules between them, as Claude Code draws its tables), the lines between two rules are one row whose cells
 *  wrapped; otherwise each line is a row (one rule above a totals row, say), unless its first cell is empty. */
function toMarkdown(lines: string[]) {
  const ruled = lines.map(isRule)
  const afterHeader = ruled.indexOf(true, ruled.indexOf(false))
  const between = afterHeader < 0 ? 0 : ruled.slice(afterHeader + 1, ruled.lastIndexOf(true)).filter(Boolean).length
  const rowsRuled = between >= 2
  const rows: string[][] = []
  let group: string[][] = []
  const flush = () => {
    if (!group.length) return
    rows.push(Array.from({ length: widest(group) }, (_, i) => group.map(r => r[i] || '').filter(Boolean).join(' ')))
    group = []
  }
  lines.forEach((line, i) => {
    if (ruled[i]) return flush()
    const cells = cellsOf(line)
    // a line goes on with the row above when the table rules off each row, or when its first cell is empty (the
    // others wrapped onto it)
    if (!(group.length && (rowsRuled || !cells[0]))) flush()
    group.push(cells)
  })
  flush()
  const width = widest(rows)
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
    // a table has columns: a box round one line (a banner, a prompt) is left as it is
    const header = run.find(l => !isRule(l))
    if (run.length >= 3 && run.some(isRule) && header && cellsOf(header).length >= 2) {
      out.push(toMarkdown(run))
      found = true
      i = j
    } else {
      for (const l of run.length ? run : [lines[i]]) out.push(l)
      i = Math.max(j, i + 1)
    }
  }
  return found ? out.join('\n') : null
}

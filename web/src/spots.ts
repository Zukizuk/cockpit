// Spots inside a card: a table's cells and a chart's bars, points and slices, where each is on the screen. So Claude
// can circle "B7:D7" or "Aug" on the board, and a circle the user draws over part of a table or chart can say which
// cells or bars it holds. The cards tag them (TableCard: td[data-at]; ChartCard: [data-mark]); this reads the DOM.
import { pointInPolygon, type Pt, type Rect } from './drawGeo'
export { ringAround } from './drawGeo'
import { parseRange, inRange } from './lib/tableFormat'

export type Spot = {
  /** a cell's name ("B7"), or a chart mark's label ("Aug") */
  name: string
  /** a chart mark's series ("Spent"), when the chart has several */
  series?: string
  /** what it shows */
  value: string
  /** where it is on the screen */
  rect: Rect
}

const nodeOf = (cardId: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(cardId)}"]`)
const rectOf = (el: Element): Rect => {
  const b = el.getBoundingClientRect()
  return { x: b.x, y: b.y, w: b.width, h: b.height }
}
const textOf = (td: Element) => {
  const input = td.querySelector('input, textarea') as HTMLInputElement | null
  return (input ? input.value : td.textContent || '').trim()
}

/** A card's spots: a table's cells (header row included) or a chart's marks; none for other cards. */
export function spotsOf(cardId: string): { kind: 'table' | 'chart'; spots: Spot[] } | null {
  const node = nodeOf(cardId)
  if (!node) return null
  const cells = [...node.querySelectorAll('td[data-at]')]
  if (cells.length) return { kind: 'table', spots: cells.map(td => ({ name: td.getAttribute('data-at')!, value: textOf(td), rect: rectOf(td) })) }
  const marks = [...node.querySelectorAll('[data-mark]')]
  if (marks.length)
    return {
      kind: 'chart',
      spots: marks.map(m => ({ name: m.getAttribute('data-mark')!, series: m.getAttribute('data-series') || undefined, value: m.getAttribute('data-value') || '', rect: rectOf(m) })),
    }
  return null
}

/** The part of the card that shows (a table scrolls inside it): spots outside it can't be pointed at. */
export function shownRect(cardId: string): Rect | null {
  const node = nodeOf(cardId)
  return node ? rectOf(node) : null
}

const mid = (r: Rect): Pt => [r.x + r.w / 2, r.y + r.h / 2]
const within = (p: Pt, r: Rect) => p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h

/** The spots whose middle lies inside a closed shape (both on the screen), among those the card shows. */
export function spotsInside(cardId: string, shape: { poly?: Pt[]; rect?: Rect }) {
  const got = spotsOf(cardId)
  const shown = shownRect(cardId)
  if (!got || !shown) return null
  const inside = (p: Pt) => (shape.poly ? pointInPolygon(p, shape.poly) : shape.rect ? within(p, shape.rect) : false)
  const spots = got.spots.filter(s => within(mid(s.rect), shown) && inside(mid(s.rect)))
  return spots.length ? { kind: got.kind, spots } : null
}

/** Cell names as Excel would write them: one block ("B7:D7") when they fill it, else each one. */
export function cellsText(names: string[]): string {
  const parsed = names.map(n => ({ n, g: parseRange(n)! })).filter(x => x.g)
  if (!parsed.length) return ''
  const r0 = Math.min(...parsed.map(x => x.g.r0)), r1 = Math.max(...parsed.map(x => x.g.r0))
  const c0 = Math.min(...parsed.map(x => x.g.c0)), c1 = Math.max(...parsed.map(x => x.g.c0))
  const full = (r1 - r0 + 1) * (c1 - c0 + 1) === new Set(names).size
  if (full) {
    const a = parsed.find(x => x.g.r0 === r0 && x.g.c0 === c0)!.n
    const b = parsed.find(x => x.g.r0 === r1 && x.g.c0 === c1)!.n
    return a === b ? a : `${a}:${b}`
  }
  return names.join(', ')
}

/** The table's cells in a block ("B7:D7"), or a chart's marks at a label (and in one series, if given). */
export function findSpots(cardId: string, what: { cells?: string; at?: string; series?: string }): { kind: 'table' | 'chart'; spots: Spot[] } {
  const got = spotsOf(cardId)
  if (!got) throw new Error('Circle cells of a table or a part of a chart: this card has neither (open it if it is folded).')
  if (got.kind === 'table') {
    const g = parseRange(what.cells ?? '')
    if (!g) throw new Error('Name the cells to circle: cells: "B7" or "B7:D7" (row 1 is the header).')
    const spots = got.spots.filter(s => {
      const c = parseRange(s.name)
      return c && inRange(g, c.r0, c.c0)
    })
    if (!spots.length) throw new Error(`No cells ${what.cells} in this table (it has ${got.spots.at(-1)?.name ? `A1 to ${got.spots.at(-1)!.name}` : 'none'}).`)
    return { kind: 'table', spots }
  }
  // one label, or several side by side ("Aug, Sep"): one ring round them all
  const ats = String(what.at ?? '').split(',').map(a => a.trim().toLowerCase()).filter(Boolean)
  if (!ats.length) throw new Error('Name the part of the chart to circle: at: one of its labels (a bar, a point or a slice), or a few as "Aug, Sep".')
  const series = String(what.series ?? '').trim().toLowerCase()
  const labels = [...new Set(got.spots.map(s => s.name))]
  const inSeries = (s: Spot) => !series || (s.series ?? '').toLowerCase() === series
  const spots: Spot[] = []
  for (const at of ats) {
    let found = got.spots.filter(s => s.name.toLowerCase() === at && inSeries(s))
    if (!found.length) found = got.spots.filter(s => s.name.toLowerCase().startsWith(at) && inSeries(s))
    if (!found.length) throw new Error(`No "${at}"${series ? ` in ${what.series}` : ''} on this chart. Its labels: ${labels.slice(0, 30).join(', ')}.`)
    spots.push(...found)
  }
  return { kind: 'chart', spots }
}

export const unionRect = (rs: Rect[]): Rect => {
  const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y))
  return { x, y, w: Math.max(...rs.map(r => r.x + r.w)) - x, h: Math.max(...rs.map(r => r.y + r.h)) - y }
}

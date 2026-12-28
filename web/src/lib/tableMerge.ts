// A table changed in two places at once (typed in here while Claude or another window saved it): both kept. Rows and
// columns are matched up first, so one taken out, put in or sorted on one side doesn't shift the other's changes onto
// the wrong row; then it is cell by cell, ours where we changed it, theirs everywhere else.
import { mapRefs } from './formula.ts'

type Rows = string[][]

/** Which of `other` each of `base` became (-1: taken out): the same as it was, wherever it moved to; else, between the
 *  same neighbours, one that is mostly the same; else by its place, when as many are left on both sides. */
function match(base: string[], other: string[], alike: (b: number, o: number) => boolean): number[] {
  const to: number[] = Array(base.length).fill(-1)
  const used = new Set<number>()
  const pair = (b: number, o: number) => ((to[b] = o), used.add(o))
  // the longest run of unchanged ones, in order
  let lo = 0
  while (lo < base.length && lo < other.length && base[lo] === other[lo]) pair(lo, lo++)
  let hb = base.length
  let ho = other.length
  while (hb > lo && ho > lo && base[hb - 1] === other[ho - 1]) pair(--hb, --ho)
  const n = hb - lo
  const m = ho - lo
  const len = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i][j] = base[lo + i] === other[lo + j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1])
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (base[lo + i] === other[lo + j]) pair(lo + i++, lo + j++)
    else if (len[i + 1][j] >= len[i][j + 1]) i++
    else j++
  }
  // the stretches between them, as they are now (a moved one, below, is no neighbour)
  const gaps: { b: number[]; o: number[] }[] = []
  let gap = { b: [] as number[], o: [] as number[] }
  let o = 0
  const upTo = (end: number) => {
    for (; o < end; o++) if (!used.has(o)) gap.o.push(o)
  }
  base.forEach((_, b) => {
    if (to[b] < 0) return void gap.b.push(b)
    upTo(to[b])
    gaps.push(gap)
    gap = { b: [], o: [] }
  })
  upTo(other.length)
  gaps.push(gap)
  // moved as it was (a sort)
  base.forEach((k, b) => {
    if (to[b] >= 0 || !k.replace(/\0/g, '').trim()) return
    const at = other.findIndex((x, i) => x === k && !used.has(i))
    if (at >= 0) pair(b, at)
  })
  for (const g of gaps) {
    for (const b of g.b) {
      if (to[b] >= 0) continue
      const at = g.o.find(i => !used.has(i) && alike(b, i))
      if (at !== undefined) pair(b, at)
    }
    const restB = g.b.filter(b => to[b] < 0)
    const restO = g.o.filter(i => !used.has(i))
    if (restB.length === restO.length) restB.forEach((b, i) => pair(b, restO[i]))
  }
  return to
}

type Slot = { b: number; o: number; t: number } // where it is in base, ours and theirs (-1: not there)

/** The rows (or columns) of the merged table, in order. `keep`: whether one that one side took out stays (the other side
 *  changed it). */
function arrange(ours: number[], theirs: number[], nOurs: number, nTheirs: number, keep: (s: Slot) => boolean): Slot[] {
  const slots: Slot[] = ours.map((o, b) => ({ b, o, t: theirs[b] }))
  const byO = new Map(slots.filter(s => s.o >= 0).map(s => [s.o, s]))
  const byT = new Map(slots.filter(s => s.t >= 0).map(s => [s.t, s]))
  const listO = Array.from({ length: nOurs }, (_, o) => byO.get(o) ?? { b: -1, o, t: -1 })
  const listT = Array.from({ length: nTheirs }, (_, t) => byT.get(t) ?? { b: -1, o: -1, t })
  const stays = (s: Slot) => s.b < 0 || (s.o >= 0 && s.t >= 0) || ((s.o >= 0 || s.t >= 0) && keep(s))
  // in their order, unless we are the one that sorted it
  const sorted = (() => {
    let last = -1
    return ours.some(o => o >= 0 && (o < last || ((last = o), false)))
  })()
  const [spine, extra] = sorted ? [listO, listT] : [listT, listO]
  const out = spine.filter(stays)
  // what only the other side has goes after the one it follows there (and after what was put in at that place here)
  extra.forEach((s, i) => {
    if (out.includes(s) || !stays(s)) return
    let at = 0
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(extra[j])
      if (k < 0) continue
      at = k + 1
      break
    }
    while (at < out.length && out[at].b < 0 && spine.includes(out[at])) at++
    out.splice(at, 0, s)
  })
  return out
}

/** ours: the rows here; theirs: as saved elsewhere since; base: as both last had them. */
export function mergeCells(base: Rows, ours: Rows, theirs: Rows): Rows {
  const wide = (rows: Rows) => Math.max(0, ...rows.map(r => r.length))
  const at = (rows: Rows, r: number, c: number) => (r < 0 || c < 0 ? '' : (rows[r]?.[c] ?? ''))
  // (a formula's cell names move with the rows, which is no change of its own)
  const plain = (v: string) => (v.startsWith('=') ? '=' : v)
  const half = (n: number, same: (i: number) => boolean) => {
    let s = 0
    for (let i = 0; i < n; i++) if (same(i)) s++
    return n > 0 && s * 2 >= n
  }

  // the columns, by their heading and cells
  const colsOf = (rows: Rows) => Array.from({ length: wide(rows) }, (_, c) => rows.map(r => plain(r[c] ?? '')).join('\0'))
  const matchCols = (rows: Rows) =>
    wide(rows) === wide(base)
      ? Array.from({ length: wide(base) }, (_, c) => c)
      : match(colsOf(base), colsOf(rows), (b, o) => (at(base, 0, b).trim() ? at(base, 0, b) === at(rows, 0, o) : half(Math.min(base.length, rows.length), r => at(base, r, b) === at(rows, r, o))))
  const cols = arrange(matchCols(ours), matchCols(theirs), wide(ours), wide(theirs), () => false)

  // the rows, compared over the columns both have
  const matchRows = (rows: Rows, side: 'o' | 't') => {
    const both = cols.filter(c => c.b >= 0 && c[side] >= 0)
    const key = (from: Rows, r: number, k: 'b' | 'o' | 't') => both.map(c => plain(at(from, r, c[k]))).join('\0')
    // (the headings are the headings)
    const to = match(
      base.slice(1).map((_, i) => key(base, i + 1, 'b')),
      rows.slice(1).map((_, i) => key(rows, i + 1, side)),
      (b, o) => {
        const first = both[0]
        if (first && at(base, b + 1, first.b).trim() && at(base, b + 1, first.b) === at(rows, o + 1, first[side])) return true
        return key(base, b + 1, 'b').replace(/\0/g, '').trim() !== '' && half(both.length, i => plain(at(base, b + 1, both[i].b)) === plain(at(rows, o + 1, both[i][side])) && at(base, b + 1, both[i].b).trim() !== '')
      },
    )
    return base.length ? [rows.length ? 0 : -1, ...to.map(o => (o < 0 ? -1 : o + 1))] : []
  }
  const changed = (s: Slot) => {
    const [rows, r, k] = s.o >= 0 ? ([ours, s.o, 'o'] as const) : ([theirs, s.t, 't'] as const)
    return cols.some(c => c.b >= 0 && c[k] >= 0 && plain(at(rows, r, c[k])) !== plain(at(base, s.b, c.b)))
  }
  const rows = arrange(matchRows(ours, 'o'), matchRows(theirs, 't'), ours.length, theirs.length, changed)

  // each side's formulas, with their cells where they are now
  const moved = (k: 'b' | 'o' | 't', from: Rows) => {
    const r = new Map(rows.map((s, i) => [s[k], i]))
    const c = new Map(cols.map((s, i) => [s[k], i]))
    const beyond = (map: Map<number, number>, n: number, now: number) => (i: number) => (i >= n ? i - n + now : (map.get(i) ?? -1))
    const row = beyond(r, from.length, rows.length)
    const col = beyond(c, wide(from), cols.length)
    return (v: string) => mapRefs(v, row, col)
  }
  const [mb, mo, mt] = [moved('b', base), moved('o', ours), moved('t', theirs)]
  return rows.map(s =>
    cols.map(c => {
      const mine = mo(at(ours, s.o, c.o))
      const other = mt(at(theirs, s.t, c.t))
      if (s.o < 0 || c.o < 0) return other
      if (s.t < 0 || c.t < 0) return mine
      return s.b >= 0 && c.b >= 0 && mine === mb(at(base, s.b, c.b)) ? other : mine
    }),
  )
}

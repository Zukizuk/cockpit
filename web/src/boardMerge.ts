// Two windows saved the board from the same version: the second is refused with the board as it is now (theirs), and
// merges its own change into it, card by card, instead of writing over it. What this window changed since the version
// it started from (base) is kept; everything else is taken from theirs. Node runs this file as it is (test/merge.test.js).

type Keyed = { id: string }
type Part<T extends Keyed> = T[] | undefined

/** A value as the server keeps it: keys in order, nothing empty or false, numbers to a tenth, text trimmed. Two
 * copies of one card (as this window has it, and as the server saved it) read the same. */
export function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon)
  if (typeof v === 'number') return Math.round(v * 10) / 10
  if (typeof v === 'string') return v.trim()
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v).sort()) {
      const x = (v as Record<string, unknown>)[k]
      if (x === undefined || x === null || x === false || x === '') continue
      out[k] = canon(x)
    }
    return out
  }
  return v
}
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b))

/** One list (cards, arrows, drawings or spaces), by id: ours where we changed, added or removed it since base;
 * theirs everywhere else. Their order, with what we added after it. */
export function mergeById<T extends Keyed>(base: Part<T>, ours: Part<T>, theirs: Part<T>): T[] {
  const b = new Map((base ?? []).map(x => [x.id, x]))
  const o = new Map((ours ?? []).map(x => [x.id, x]))
  const t = new Map((theirs ?? []).map(x => [x.id, x]))
  const pick = (id: string): T | undefined => {
    const was = b.get(id)
    const mine = o.get(id)
    const changed = was ? !mine || !same(was, mine) : !!mine
    return changed ? mine : t.get(id)
  }
  const out: T[] = []
  const seen = new Set<string>()
  for (const id of [...t.keys(), ...o.keys(), ...b.keys()]) {
    if (seen.has(id)) continue
    seen.add(id)
    const x = pick(id)
    if (x) out.push(x)
  }
  return out
}

export interface MergeBoard {
  rev?: number
  cards: Keyed[]
  links?: Keyed[]
  drawings?: Keyed[]
  spaces?: Keyed[]
  viewport: unknown
  space?: string
}

/** The board to show and save after a refused save: theirs, with this window's changes since base in it. Where
 * this window is looking (its view and space) stays its own. */
export function mergeBoards<B extends MergeBoard>(base: B, ours: B, theirs: B): B {
  return {
    ...theirs,
    cards: mergeById(base.cards, ours.cards, theirs.cards),
    links: mergeById(base.links, ours.links, theirs.links),
    drawings: mergeById(base.drawings, ours.drawings, theirs.drawings),
    spaces: mergeById(base.spaces, ours.spaces, theirs.spaces),
    viewport: ours.viewport,
    space: ours.space,
    rev: theirs.rev,
  }
}

/** A table saved from rows another window or an agent has changed since: cell by cell, ours where we changed it
 * since base, theirs everywhere else (rows they added stay; rows we added come after theirs). */
export function mergeCells(base: string[][], ours: string[][], theirs: string[][]): string[][] {
  const at = (rows: string[][], r: number, c: number) => rows[r]?.[c] ?? ''
  const cols = Math.max(...[base, ours, theirs].flatMap(rows => rows.map(r => r.length)), 0)
  // rows we added (beyond base) go after theirs, so an agent's added rows aren't written over
  const added = ours.slice(base.length)
  const out: string[][] = []
  for (let r = 0; r < Math.max(theirs.length, Math.min(ours.length, base.length)); r++) {
    const row: string[] = []
    for (let c = 0; c < cols; c++) {
      const mine = r < base.length ? at(ours, r, c) : at(theirs, r, c)
      row.push(r < base.length && mine !== at(base, r, c) ? mine : at(theirs, r, c))
    }
    out.push(row)
  }
  return [...out, ...added.map(row => Array.from({ length: cols }, (_, c) => row[c] ?? ''))]
}

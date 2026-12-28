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
/** Without when it was added and changed: the server stamps those, so a card that differs only in them wasn't edited. */
const unstamped = (x: Keyed) => {
  const { added: _a, changed: _c, ...rest } = x as Keyed & { added?: number; changed?: number }
  return rest
}

/** One list (cards, arrows, drawings or spaces), by id: ours where we changed, added or removed it since base;
 * theirs everywhere else. Their order, with what we added after it. */
export function mergeById<T extends Keyed>(base: Part<T>, ours: Part<T>, theirs: Part<T>): T[] {
  const b = new Map((base ?? []).map(x => [x.id, x]))
  const o = new Map((ours ?? []).map(x => [x.id, x]))
  const t = new Map((theirs ?? []).map(x => [x.id, x]))
  const pick = (id: string): T | undefined => {
    const was = b.get(id)
    const mine = o.get(id)
    const changed = was ? !mine || !same(unstamped(was), unstamped(mine)) : !!mine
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

export interface UndoStep {
  cards: Keyed[]
  links: Keyed[]
  drawings: Keyed[]
  spaces?: Keyed[]
}

/** One list of an Undo step, after something that isn't this window's to undo changed the board from `base` to `now`:
 * what came is in the step too, what went is gone from it, and an item both have takes that change, except where the
 * step itself differs. */
function rebaseList<T extends Keyed>(step: T[], base: Part<T>, now: Part<T>): T[] {
  const b = new Map((base ?? []).map(x => [x.id, x]))
  const n = new Map((now ?? []).map(x => [x.id, x]))
  const inStep = new Set(step.map(x => x.id))
  const field = (x: T | undefined, k: string) => (x as Record<string, unknown> | undefined)?.[k]
  return [
    ...step.flatMap(s => {
      const was = b.get(s.id)
      const is = n.get(s.id)
      if (!was) return [s] // taken off here since the step: Undo brings it back
      if (!is) return []
      const out: Record<string, unknown> = {}
      for (const k of new Set([...Object.keys(s), ...Object.keys(is)])) {
        const v = k === 'added' || k === 'changed' || same(field(was, k), field(s, k)) ? field(is, k) : field(s, k)
        if (v !== undefined) out[k] = v
      }
      return [out as T]
    }),
    ...[...n.values()].filter(x => !b.has(x.id) && !inStep.has(x.id)),
  ]
}

/** An Undo step (the whole board before a change of this window's), after the board changed in another window, or in a
 * way Undo doesn't take back (a new space, a space's name): Undo then takes back this window's change alone. Only the
 * lists given in `base` are gone through. */
export function rebaseStep<S extends UndoStep>(step: S, base: Partial<UndoStep>, now: Partial<UndoStep>): S {
  const cards = base.cards ? rebaseList(step.cards, base.cards, now.cards) : step.cards
  const ids = new Set(cards.map(c => c.id))
  const ends = (l: Keyed) => l as Keyed & { from?: string; to?: string }
  return {
    ...step,
    cards,
    links: (base.links ? rebaseList(step.links, base.links, now.links) : step.links).filter(l => !base.cards || (ids.has(ends(l).from ?? '') && ids.has(ends(l).to ?? ''))),
    drawings: base.drawings ? rebaseList(step.drawings, base.drawings, now.drawings) : step.drawings,
    ...(step.spaces ? { spaces: base.spaces ? rebaseList(step.spaces, base.spaces, now.spaces) : step.spaces } : {}),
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

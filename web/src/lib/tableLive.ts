// What is going on in each table right now, by its file: the block of cells selected, and a walk-through Claude is
// giving. Shared by the table card (which draws them) and the board's agent layer (which tells Claude, and starts a
// walk-through). Kept in memory only: a reload starts afresh.
import { useSyncExternalStore } from 'react'
import type { TableData } from '../api'
import { onEvent } from '../lib'
import type { Range } from './tableFormat'

/** Tables as their cards have just read them: the agents' side of the page, which starts a moment later, takes them from
 *  here. Dropped as soon as any table changes. */
export const tablesRead = new Map<string, TableData>()
if (typeof window !== 'undefined') for (const e of ['tables', 'hello']) onEvent(e, () => tablesRead.clear())

export type GuideStep = { cells: Range[]; names: string[]; say: string }
export type Guide = { steps: GuideStep[]; at: number; by: string }
type Live = { selection?: Range; guide?: Guide }

let state: Record<string, Live> = {}
const subs = new Set<() => void>()
const emit = () => subs.forEach(f => f())
// one empty object, the same each time (useSyncExternalStore re-renders for ever on a new one)
const NONE: Live = Object.freeze({}) as Live

export const tableLive = {
  get: (ref: string): Live => state[ref] ?? NONE,
  set(ref: string, patch: Partial<Live>) {
    const next = { ...state[ref], ...patch }
    for (const k of Object.keys(next) as (keyof Live)[]) if (next[k] === undefined) delete next[k]
    state = { ...state, [ref]: next }
    emit()
  },
  /** A table renamed: what is going on in it goes with it. */
  move(from: string, to: string) {
    if (!state[from]) return
    const { [from]: was, ...rest } = state
    state = { ...rest, [to]: was }
    emit()
  },
  subscribe(f: () => void) {
    subs.add(f)
    return () => void subs.delete(f)
  },
  all: () => state,
}

export const useTableLive = (ref: string) => useSyncExternalStore(tableLive.subscribe, () => tableLive.get(ref))
export const useAllTableLive = () => useSyncExternalStore(tableLive.subscribe, tableLive.all)

/** The colours a walk-through gives the blocks in one step, in order (styles.css: --guide-1 …). */
export const GUIDE_COLORS = 4

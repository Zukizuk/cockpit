// Work every card (or every arrow) would otherwise repeat on each frame of a pan or drag: React Flow runs every
// selector on every store update, so a selector that walks all the cards costs cards x cards. These do the walk once
// per change of the cards, whoever asks, and give the same answer back until the cards change.
import { useEffect, useRef, useState } from 'react'
import { useStoreApi, type ReactFlowState } from '@xyflow/react'
import { isSticky, type CardNode } from './board'

export type Picked = {
  /** How many cards are picked (sections too). */
  count: number
  /** How many are picked that aren't sections. */
  cards: number
  /** With two or more such cards: how many, and what is true of all of them (folded, locked, veiled...); else empty. */
  state: string
}

let last: { nodes: unknown; picked: Picked } | null = null

/** What is picked, worked out once for all the cards; the same object until the cards change. */
export function pickedOf(nodes: unknown): Picked {
  if (last && last.nodes === nodes) return last.picked
  const list = (nodes as CardNode[]).filter(n => n.selected)
  const p = list.filter(n => n.type !== 'section')
  let state = ''
  if (p.length > 1) {
    const all = (f: (n: CardNode) => boolean) => (p.every(f) ? '1' : '0')
    const flags = [all(n => !!n.data.folded), all(n => !!n.data.locked), all(n => !!n.data.veiled), all(n => isSticky(n.type, n.data.ref)), all(n => n.type === 'note'), all(n => !n.data.locked), all(n => n.type === 'item' || n.type === 'note'), all(n => n.data.agents === 'shared'), all(n => n.data.agents === 'private')]
    state = `${p.length}:${flags.join('')}`
  }
  const picked = { count: list.length, cards: p.length, state }
  last = { nodes, picked }
  return picked
}

/** A walk over all the cards that is done once for each change of the cards (and of `arg`), however many times it is
 * asked for: React Flow asks on every frame of a pan, and the cards don't change then. Each use keeps its own answer. */
export function memoNodes<A, T>(walk: (nodes: CardNode[], arg: A) => T): (nodes: unknown, arg: A) => T {
  let at: { nodes: unknown; arg: A; out: T } | null = null
  return (nodes, arg) => {
    if (at && at.nodes === nodes && at.arg === arg) return at.out
    const out = walk(nodes as CardNode[], arg)
    at = { nodes, arg, out }
    return out
  }
}

type Looked = { nodes: unknown; edges: unknown }

/** Like useStore for something worked out from the cards (a key for the agent's view of the board), but never looked
 * at on a pan: React Flow tells every subscriber on every frame. A change to the cards is looked at at once (an agent
 * reading the board right after changing it must see the change); with `ms`, at most that often. With `onlyCards`, a change that touches no card or arrow (a pan, a zoom) isn't looked at at all. Keep
 * `select` free of props: it is read at the time, not watched. */
export function useThrottledStore<T>(select: (s: ReactFlowState) => T, { ms = 0, onlyCards = true }: { ms?: number; onlyCards?: boolean } = {}): T {
  const api = useStoreApi()
  const [value, setValue] = useState(() => select(api.getState()))
  const pick = useRef(select)
  pick.current = select
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = 0
    let seen: Looked | null = null
    const look = () => {
      timer = undefined
      last = performance.now()
      const s = api.getState()
      seen = { nodes: s.nodes, edges: s.edges }
      try {
        setValue(pick.current(s))
      } catch (err) {
        // (one odd card must not freeze what's worked out from all of them: said, and looked at again next change)
        seen = null
        console.error('Cockpit: working out the board failed', err)
      }
    }
    const unsub = api.subscribe(s => {
      if (timer) return
      if (onlyCards && seen && seen.nodes === s.nodes && seen.edges === s.edges) return
      // (performance.now, not Date.now: a clock set back would put the next look days away, and nothing seen till then)
      const wait = Math.min(ms, last + ms - performance.now())
      if (wait <= 0) look()
      else timer = setTimeout(look, wait)
    })
    // (the cards may have changed between the first draw and now)
    look()
    return () => {
      unsub()
      clearTimeout(timer)
    }
  }, [api, ms, onlyCards])
  return value
}

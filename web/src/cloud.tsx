// The cloud space (an extra): while it is the space shown, its cards are synced with the VPS (server/lib/cloud.js)
// when something is happening, never on a clock all day: on opening it; on coming back to Cockpit's window (if the last
// sync was over 5 minutes ago); a moment after something in it changes here (a card moved, made or taken off, a note or
// table edited); every 5 minutes for 30 minutes after the last change, here or on the VPS; and on Sync now (the space
// menu). Idle, it doesn't run. What comes back is applied here: cards made there appear, cards moved there move, cards
// taken off there go. Nothing runs while another space is shown.
import { useCallback, useEffect, useRef } from 'react'
import { useReactFlow, useStore } from '@xyflow/react'
import { post } from './api'
import { memoNodes } from './flowMemo'
import { SECTION_Z, spaceOf, useBoard, type CardNode } from './board'
import { onEvent } from './lib'

type CloudCard = { id: string | null; cloud: string; type: 'note' | 'table' | 'section'; ref?: string; title?: string; x: number; y: number; w: number; h: number; folded?: boolean; color?: string }
const SYNCED = new Set(['note', 'table', 'section'])
const EVERY = 5 * 60_000
/** how long after the last change (here or there) it keeps looking, every 5 minutes */
const LIVELY = 30 * 60_000
/** coming back to the window looks again only if the last look is older than this */
const STALE = 5 * 60_000

// the synced cards' places and folds in a space, once for each change of the cards (not on every frame of a pan)
const syncShape = memoNodes<string, string>((nodes, space) =>
  nodes
    .filter(n => SYNCED.has(String(n.type)) && spaceOf(n) === space)
    .map(n => `${n.id}:${Math.round(n.position.x)},${Math.round(n.position.y)},${Math.round(n.width ?? 0)},${Math.round(n.height ?? 0)},${n.data.folded ? 1 : 0}`)
    .join('|'),
)

export function CloudSync() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const space = board.spaces.find(s => s.id === board.space)
  const on = board.prefs.extras.cloud && !!space?.cloud
  const spaceId = space?.id ?? ''
  const running = useRef(false)
  const again = useRef(false)
  const lastChange = useRef(0)
  const lastSync = useRef(0)
  const known = useRef<Set<string>>(new Set()) // the refs the cloud had last time: one gone from there leaves here
  // where each card was when the sync went out: one moved here meanwhile (a drag, Alt+drag, a nudge) keeps its new place
  const sent = useRef<Map<string, string>>(new Map())
  const placeOf = (n: { position: { x: number; y: number }; width?: number | null; height?: number | null }) => `${Math.round(n.position.x)},${Math.round(n.position.y)},${Math.round(n.width ?? 0)},${Math.round(n.height ?? 0)}`
  // when what came from the VPS was last put on the board: that change isn't sent back as one made here
  const appliedAt = useRef(0)
  const live = useRef({ board, spaceId, on })
  live.current = { board, spaceId, on }

  const nodesHere = useCallback(
    () =>
      rf
        .getNodes()
        .filter(n => SYNCED.has(String(n.type)) && spaceOf(n) === live.current.spaceId)
        .map(n => ({
          id: n.id,
          type: n.type,
          ref: n.type === 'section' ? undefined : n.data.ref,
          title: n.type === 'section' ? n.data.title : undefined,
          x: n.position.x,
          y: n.position.y,
          w: n.width ?? n.measured?.width ?? 300,
          h: n.data.folded ? (n.data.openH ?? 280) : (n.height ?? n.measured?.height ?? 280),
          ...(n.data.folded ? { folded: true } : {}),
          ...(n.data.color ? { color: n.data.color } : {}),
        })),
    [rf],
  )

  const run = useCallback(async () => {
    if (!live.current.on) return
    if (running.current) return void (again.current = true)
    // never under a drag: the board isn't settled
    if (rf.getNodes().some(n => n.dragging)) return void (again.current = true)
    running.current = true
    const here = live.current.spaceId
    sent.current = new Map(rf.getNodes().map(n => [n.id, placeOf(n)]))
    try {
      const r = await post<{ cards: CloudCard[]; conflicts: unknown[]; refused?: { id: string; error: string }[]; written: string[]; drop?: string[] }>('/api/cloud/sync', { nodes: nodesHere() })
      lastSync.current = Date.now()
      // the person moved to another space meanwhile: what came back is for later
      if (live.current.spaceId !== here) return
      // something came from the VPS: a lively spell, as after a change here
      if (apply(r.cards, r.drop ?? []) || r.written.length) lastChange.current = Date.now()
      // a card taken off here that the VPS wouldn't take off: said, and tried again next time (it stays off this board)
      if (r.refused?.length) live.current.board.toast(`The VPS didn't take ${r.refused.length === 1 ? 'a card' : `${r.refused.length} cards`} off (${r.refused[0].error}); Cockpit tries again`)
      if (r.conflicts.length) live.current.board.toast(`${r.conflicts.length === 1 ? 'A card' : `${r.conflicts.length} cards`} changed here and on the VPS: both versions kept`)
    } catch (e: any) {
      // a sync that fails says so once, then waits for the next round
      live.current.board.toast(e.message)
    } finally {
      running.current = false
      if (again.current) {
        again.current = false
        setTimeout(run, 1500)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rf, nodesHere])

  const apply = (cards: CloudCard[], drop: string[] = []): boolean => {
    const b = live.current.board
    const byId = new Map(cards.filter(c => c.id).map(c => [c.id!, c]))
    let changed = false
    // taken off there while this board wasn't looking (its space closed, or on another computer): off here too, never
    // sent up again as new (the file stays in the notes folder)
    const dropped = new Set(drop)
    for (const n of rf.getNodes()) {
      if (spaceOf(n) !== live.current.spaceId || !dropped.has(n.data.ref) || (n.type !== 'note' && n.type !== 'table')) continue
      b.removeCard(n.id, { quiet: true, undo: false })
      changed = true
    }
    // moved or resized there
    rf.setNodes(ns =>
      ns.map(n => {
        const c = byId.get(n.id)
        if (!c || spaceOf(n) !== live.current.spaceId) return n
        // in the person's hand now, or moved since the sync went out: theirs wins (it goes up next time)
        if (n.dragging || (sent.current.has(n.id) && sent.current.get(n.id) !== placeOf(n))) return n
        const same = Math.abs(n.position.x - c.x) < 1 && Math.abs(n.position.y - c.y) < 1 && (n.data.folded || ((n.width ?? 0) === c.w && (n.height ?? 0) === c.h))
        const title = c.type === 'section' && c.title !== undefined && c.title !== n.data.title
        if (same && !title) return n
        changed = true
        return { ...n, position: { x: c.x, y: c.y }, ...(n.data.folded ? {} : { width: c.w, height: c.h }), ...(title ? { data: { ...n.data, title: c.title } } : {}) }
      }),
    )
    // made there: a new card here
    for (const c of cards) {
      if (c.id && rf.getNode(c.id)) continue
      if (c.type === 'section') {
        const here = live.current.spaceId
        rf.setNodes(ns => [...ns, { id: c.id || `cloud-${c.cloud}`, type: 'section', position: { x: c.x, y: c.y }, width: c.w, height: c.h, zIndex: SECTION_Z, dragHandle: '.card-drag', data: { ref: c.id || `cloud-${c.cloud}`, title: c.title || 'Section', ...(here === 'main' ? {} : { space: here }) } } as CardNode])
        changed = true
      } else if (c.ref && !rf.getNodes().some(n => n.type === c.type && n.data.ref === c.ref)) {
        // (at: the card's top middle)
        b.addCard(c.type, c.ref, { at: { x: c.x + c.w / 2, y: c.y + 20 }, size: { w: c.w, h: c.h }, quiet: true, background: true })
        changed = true
      }
    }
    // taken off there: gone here (the file stays in the notes folder)
    const now = new Set(cards.map(c => c.ref).filter(Boolean) as string[])
    for (const n of rf.getNodes()) {
      if (spaceOf(n) !== live.current.spaceId || n.type === 'section' || !SYNCED.has(String(n.type))) continue
      if (known.current.has(n.data.ref) && !now.has(n.data.ref)) {
        b.removeCard(n.id, { quiet: true, undo: false })
        changed = true
      }
    }
    known.current = now
    if (changed) {
      appliedAt.current = Date.now()
      b.persist()
    }
    return changed
  }

  // on opening the space; then every 5 minutes, but only in the 30 minutes after a change (idle, nothing runs)
  useEffect(() => {
    if (!on) return
    known.current = new Set()
    void run()
    const t = setInterval(() => Date.now() - lastChange.current < LIVELY && run(), EVERY)
    return () => clearInterval(t)
  }, [on, spaceId, run])

  // back to Cockpit's window from another app: a look, if the last one is a while ago
  useEffect(() => {
    if (!on) return
    const back = () => document.visibilityState === 'visible' && Date.now() - lastSync.current > STALE && run()
    addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [on, run])

  // Sync now (the space menu)
  useEffect(() => onEvent('cloud-sync-now', () => {
    if (!live.current.on) return live.current.board.toast('Open the cloud space to sync it')
    void run().then(() => live.current.board.toast('Synced with the VPS'))
  }), [run])

  // a moment after a card in it moves, comes or goes
  const shape = useStore(s => (on ? syncShape(s.nodes, spaceId) : ''))
  const first = useRef(true)
  useEffect(() => {
    if (!on) return
    if (first.current) return void (first.current = false)
    // (what the VPS just sent, now on the board: nothing to send back)
    if (Date.now() - appliedAt.current < 1500) return
    lastChange.current = Date.now()
    const t = setTimeout(run, 2500)
    return () => clearTimeout(t)
  }, [shape, on, run])

  // a note or table in it edited (saved to its file): sent a moment later
  useEffect(() => {
    if (!on) return
    let t = 0
    const edited = (d: { path?: string; paths?: string[] }) => {
      const named = new Set(d.paths ?? (d.path ? [d.path] : []))
      if (!named.size || !rf.getNodes().some(n => spaceOf(n) === live.current.spaceId && named.has(n.data.ref))) return
      lastChange.current = Date.now()
      window.clearTimeout(t)
      t = window.setTimeout(run, 2500)
    }
    const offs = [onEvent('notes', edited), onEvent('tables', edited)]
    return () => (offs.forEach(f => f()), window.clearTimeout(t))
  }, [on, rf, run])

  return null
}

// The cloud space (an extra): while it is the space shown, its cards are synced with the VPS (server/lib/cloud.js):
// on opening it, about every minute, and a moment after something in it changes (a card moved, made or taken off, a
// note or table edited). What comes back is applied here: cards made there appear, cards moved there move, cards taken
// off there go. Nothing runs while another space is shown.
import { useCallback, useEffect, useRef } from 'react'
import { useReactFlow, useStore } from '@xyflow/react'
import { post } from './api'
import { SECTION_Z, spaceOf, useBoard, type CardNode } from './board'
import { onEvent } from './lib'

type CloudCard = { id: string | null; cloud: string; type: 'note' | 'table' | 'section'; ref?: string; title?: string; x: number; y: number; w: number; h: number; folded?: boolean; color?: string }
const SYNCED = new Set(['note', 'table', 'section'])
const EVERY = 60_000

export function CloudSync() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const space = board.spaces.find(s => s.id === board.space)
  const on = board.prefs.extras.cloud && !!space?.cloud
  const spaceId = space?.id ?? ''
  const running = useRef(false)
  const again = useRef(false)
  const known = useRef<Set<string>>(new Set()) // the refs the cloud had last time: one gone from there leaves here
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
    try {
      const r = await post<{ cards: CloudCard[]; conflicts: unknown[] }>('/api/cloud/sync', { nodes: nodesHere() })
      // the person moved to another space meanwhile: what came back is for later
      if (live.current.spaceId !== here) return
      apply(r.cards)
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

  const apply = (cards: CloudCard[]) => {
    const b = live.current.board
    const byId = new Map(cards.filter(c => c.id).map(c => [c.id!, c]))
    let changed = false
    // moved or resized there
    rf.setNodes(ns =>
      ns.map(n => {
        const c = byId.get(n.id)
        if (!c || spaceOf(n) !== live.current.spaceId) return n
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
        b.addCard(c.type, c.ref, { at: { x: c.x + c.w / 2, y: c.y + 20 }, size: { w: c.w, h: c.h }, quiet: true })
        changed = true
      }
    }
    // taken off there: gone here (the file stays in the notes folder)
    const now = new Set(cards.map(c => c.ref).filter(Boolean) as string[])
    for (const n of rf.getNodes()) {
      if (spaceOf(n) !== live.current.spaceId || n.type === 'section' || !SYNCED.has(String(n.type))) continue
      if (known.current.has(n.data.ref) && !now.has(n.data.ref)) {
        b.removeCard(n.id, { quiet: true })
        changed = true
      }
    }
    known.current = now
    if (changed) b.persist()
  }

  // on opening the space, then about every minute while it is shown
  useEffect(() => {
    if (!on) return
    known.current = new Set()
    void run()
    const t = setInterval(run, EVERY)
    return () => clearInterval(t)
  }, [on, spaceId, run])

  // a moment after a card in it moves, comes or goes
  const shape = useStore(s =>
    on
      ? s.nodes
          .filter(n => SYNCED.has(String(n.type)) && spaceOf(n as CardNode) === spaceId)
          .map(n => `${n.id}:${Math.round(n.position.x)},${Math.round(n.position.y)},${Math.round(n.width ?? 0)},${Math.round(n.height ?? 0)},${(n.data as CardNode['data']).folded ? 1 : 0}`)
          .join('|')
      : '',
  )
  const first = useRef(true)
  useEffect(() => {
    if (!on) return
    if (first.current) return void (first.current = false)
    const t = setTimeout(run, 2500)
    return () => clearTimeout(t)
  }, [shape, on, run])

  // a note or table in it edited (saved to its file): sent a moment later
  useEffect(() => {
    if (!on) return
    let t = 0
    const edited = (d: { path?: string }) => {
      if (!d.path || !rf.getNodes().some(n => spaceOf(n) === live.current.spaceId && n.data.ref === d.path)) return
      window.clearTimeout(t)
      t = window.setTimeout(run, 2500)
    }
    const offs = [onEvent('notes', edited), onEvent('tables', edited)]
    return () => (offs.forEach(f => f()), window.clearTimeout(t))
  }, [on, rf, run])

  return null
}

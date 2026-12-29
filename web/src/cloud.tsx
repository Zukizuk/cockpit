// The cloud space (an extra): while it is the space shown, its cards are synced with the VPS (server/lib/cloud.js)
// when something is happening, never on a clock all day: on opening it; on coming back to Cockpit's window (if the last
// sync was over 5 minutes ago); a moment after something in it changes here (a card moved, made or taken off, a note or
// table edited, a comment written, a question asked or answered); every 5 minutes for 30 minutes after the last change,
// here or on the VPS; and on Sync now (the space menu). Idle, it doesn't run. What comes back is applied here: cards made
// there appear, cards moved there move, cards taken off there go. Every kind of card a space can hold goes (not the PC's
// own panels: tasks, later, snippets, outputs, tracker, command, questions, chat, nor a card marked private from agents),
// with their captions, arrows, drawings, comments and questions. Nothing runs while another space is shown.
import { useCallback, useEffect, useRef } from 'react'
import { useReactFlow, useStore } from '@xyflow/react'
import { post, type BoardCard, type CardType, type Drawing, type StickyColor } from './api'
import { memoNodes } from './flowMemo'
import { SECTION_Z, foldNode, foldSectionIn, fromEdge, spaceOf, toEdge, toNode, useBoard, type CardNode } from './board'
import { onEvent } from './lib'

/** A card's own data as the cloud keeps it (what the sync sends and brings back): captions, locked, veiled, who made it, and
 *  a shape's, tour's or listen's content. */
type CloudFields = Pick<BoardCard, 'caption' | 'locked' | 'veiled' | 'madeBy' | 'agents' | 'shape' | 'tour' | 'listen' | 'title'>
type CloudCard = { id: string | null; cloud: string; type: CardType; ref?: string; title?: string; x: number; y: number; w: number; h: number; folded?: boolean; color?: string; fields?: CloudFields }
type CloudLink = Parameters<typeof toEdge>[0]
const SYNCED = new Set(['note', 'table', 'section', 'item', 'draft', 'study', 'chart', 'shape', 'tour', 'listen', 'folder'])
const FIELD_KEYS = ['caption', 'locked', 'veiled', 'madeBy', 'agents', 'shape', 'tour', 'listen'] as const
const fieldsOf = (n: CardNode): CloudFields => {
  const d = n.data
  return {
    ...(d.caption ? { caption: d.caption } : {}),
    ...(d.locked ? { locked: true } : {}),
    ...(d.veiled ? { veiled: true } : {}),
    ...(d.madeBy ? { madeBy: d.madeBy } : {}),
    ...(d.agents ? { agents: d.agents } : {}),
    ...(n.type === 'shape' && d.shape ? { shape: d.shape } : {}),
    ...(n.type === 'tour' && d.tour ? { tour: d.tour } : {}),
    ...(n.type === 'listen' && d.listen ? { listen: d.listen } : {}),
    ...((n.type === 'tour' || n.type === 'listen') && d.title ? { title: d.title } : {}),
  }
}
const EVERY = 5 * 60_000
/** how long after the last change (here or there) it keeps looking, every 5 minutes */
const LIVELY = 30 * 60_000
/** coming back to the window looks again only if the last look is older than this */
const STALE = 5 * 60_000

// the synced cards' places and folds in a space, once for each change of the cards (not on every frame of a pan)
const syncShape = memoNodes<string, string>((nodes, space) =>
  nodes
    .filter(n => SYNCED.has(String(n.type)) && spaceOf(n) === space)
    .map(n => `${n.id}:${Math.round(n.position.x)},${Math.round(n.position.y)},${Math.round(n.width ?? 0)},${Math.round(n.height ?? 0)},${n.data.folded ? 1 : 0},${n.data.color ?? ''}:${JSON.stringify(fieldsOf(n))}`)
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
  // how many cards this space had at the last round: none now after some then means they were taken off (not a board
  // still loading), so the VPS is told to take them off too
  const lastCount = useRef<{ space: string; n: number }>({ space: '', n: 0 })
  const known = useRef<Set<string>>(new Set()) // the refs the cloud had last time: one gone from there leaves here
  // the cloud's ids of the cards the last answer put on this board: told to the next round, so a card made there that this
  // board never took (closed, or on another space, before the answer came) isn't read as one taken off here
  const got = useRef<string[]>([])
  // the last answer put on this board: one it never took (another space opened, or the window closed, before it came) is told
  // again by the next round, and this board's old arrows and captions don't go up over what the VPS changed
  const took = useRef('')
  // where each card was when the sync went out: one moved here meanwhile (a drag, Alt+drag, a nudge) keeps its new place
  const sent = useRef<Map<string, string>>(new Map())
  // and whether it was folded, and a note's colour: changed here meanwhile, it stays as it is here
  const sentLook = useRef<Map<string, { folded: boolean; color: string }>>(new Map())
  // and each card's own data (caption, shape words...) as it went out: one edited here meanwhile keeps its edit
  const sentFields = useRef<Map<string, string>>(new Map())
  const placeOf = (n: { position: { x: number; y: number }; width?: number | null; height?: number | null }) => `${Math.round(n.position.x)},${Math.round(n.position.y)},${Math.round(n.width ?? 0)},${Math.round(n.height ?? 0)}`
  // Sync now was pressed: the next round says how it went, whichever way
  const asked = useRef(false)
  // what the last round failed on, already said: the same trouble isn't said again until a round works
  const trouble = useRef('')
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
          ...fieldsOf(n),
          title: n.type === 'section' || n.type === 'tour' || n.type === 'listen' ? n.data.title : undefined,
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
    const sayIt = asked.current
    asked.current = false
    const here = live.current.spaceId
    sent.current = new Map(rf.getNodes().map(n => [n.id, placeOf(n)]))
    sentLook.current = new Map(rf.getNodes().map(n => [n.id, { folded: !!n.data.folded, color: n.data.color ?? '' }]))
    sentFields.current = new Map(rf.getNodes().map(n => [n.id, JSON.stringify(fieldsOf(n))]))
    try {
      // (the arrows between this space's synced cards, and the drawings of this space)
      const ids = new Set(nodesHere().filter(n => n.agents !== 'private').map(n => n.id))
      const links = rf.getEdges().filter(e => ids.has(e.source) && ids.has(e.target)).map(fromEdge)
      const drawings = live.current.board.drawings.filter(d => d.space === here)
      const sending = nodesHere()
      const emptied = !sending.length && lastCount.current.space === here && lastCount.current.n > 0
      const r = await post<{ round?: string; cards: CloudCard[]; conflicts: unknown[]; refused?: { id: string; error: string }[]; written: string[]; drop?: string[]; dropNodes?: string[]; links?: CloudLink[]; drawings?: Drawing[] }>('/api/cloud/sync', { nodes: sending, links, drawings, space: here, got: got.current, took: took.current, ...(emptied ? { emptied: true } : {}) })
      lastSync.current = Date.now()
      trouble.current = ''
      lastCount.current = { space: here, n: r.cards.length }
      // the person moved to another space meanwhile: what came back is for later (the next round tells it again)
      if (live.current.spaceId !== here) return
      got.current = r.cards.map(c => c.cloud)
      took.current = r.round ?? ''
      // something came from the VPS: a lively spell, as after a change here
      if (apply(r.cards, r.drop ?? [], r.dropNodes ?? [], r.links, r.drawings) || r.written.length) lastChange.current = Date.now()
      // a card taken off here that the VPS wouldn't take off: said, and tried again next time (it stays off this board)
      if (r.refused?.length) live.current.board.toast(`The VPS didn't take ${r.refused.length === 1 ? 'a card' : `${r.refused.length} cards`} off (${r.refused[0].error}); Cockpit tries again`)
      if (r.conflicts.length) live.current.board.toast(`${r.conflicts.length === 1 ? 'A card' : `${r.conflicts.length} cards`} changed here and on the VPS: both versions kept`)
      if (sayIt && !r.refused?.length && !r.conflicts.length) live.current.board.toast('Synced with the VPS')
    } catch (e: any) {
      // a sync that fails says so once, then waits for the next round (Sync now always says)
      if (sayIt || trouble.current !== e.message) live.current.board.toast(e.message)
      trouble.current = e.message
    } finally {
      running.current = false
      if (again.current) {
        again.current = false
        setTimeout(run, 1500)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rf, nodesHere])

  const apply = (cards: CloudCard[], drop: string[] = [], dropNodes: string[] = [], links?: CloudLink[], drawings?: Drawing[]): boolean => {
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
    // taken off there (any kind of card, by its place here)
    for (const id of dropNodes) {
      const n = rf.getNode(id)
      if (!n || spaceOf(n) !== live.current.spaceId) continue
      b.removeCard(id, { quiet: true, undo: false })
      changed = true
    }
    // moved or resized there, and its own data (caption, words, ...) changed there
    const asThere = (n: CardNode): CardNode => {
      const c = byId.get(n.id)
      if (!c || spaceOf(n) !== live.current.spaceId) return n
      if (c.fields) {
        // (edited here since the sync went out: this edit wins, and goes up next time)
        const mine = sentFields.current.get(n.id)
        if (mine === undefined || mine === JSON.stringify(fieldsOf(n))) {
          const data: Record<string, unknown> = { ...n.data }
          for (const k of FIELD_KEYS) if (c.fields[k] === undefined) delete data[k]
          Object.assign(data, c.fields)
          if (c.ref && n.type !== 'note' && n.type !== 'table') data.ref = c.ref
          const lock = c.fields.locked ? { draggable: false, deletable: false } : { draggable: undefined, deletable: undefined }
          n = { ...n, data: data as CardNode['data'], ...lock }
          changed = true
        }
      }
      const look = sentLook.current.get(n.id)
      // a note's colour changed there (kept if it was picked here since the sync went out)
      if (n.type === 'note' && (n.data.color ?? '') !== (c.color ?? '') && (look?.color ?? '') === (n.data.color ?? '')) {
        const { color: _was, ...data } = n.data
        n = { ...n, data: c.color ? { ...data, color: c.color as StickyColor } : data }
        changed = true
      }
      // in the person's hand now, or moved since the sync went out: theirs wins (it goes up next time)
      if (n.dragging || (sent.current.has(n.id) && sent.current.get(n.id) !== placeOf(n))) return n
      // folded or opened there (a section is done below, with what it holds)
      if (c.type !== 'section') {
        if (!!c.folded !== !!n.data.folded && (look?.folded ?? false) === !!n.data.folded) {
          n = c.folded ? foldNode(n, true) : foldNode({ ...n, data: { ...n.data, openH: c.h } }, false)
          changed = true
        }
        // a folded card opens to the size it has there
        if (n.data.folded && c.folded && (n.data.openH !== c.h || n.width !== c.w)) {
          n = { ...n, width: c.w, data: { ...n.data, openH: c.h } }
          changed = true
        }
      }
      const same = Math.abs(n.position.x - c.x) < 1 && Math.abs(n.position.y - c.y) < 1 && (n.data.folded || ((n.width ?? 0) === c.w && (n.height ?? 0) === c.h))
      const title = c.type === 'section' && c.title !== undefined && c.title !== n.data.title
      if (same && !title) return n
      changed = true
      return { ...n, position: { x: c.x, y: c.y }, ...(n.data.folded ? {} : { width: c.w, height: c.h }), ...(title ? { data: { ...n.data, title: c.title } } : {}) }
    }
    // (looked at before it is put: React Flow runs the update later, too late to know here that the board has to be saved)
    if (rf.getNodes().some(n => asThere(n) !== n)) changed = true
    rf.setNodes(ns => ns.map(asThere))
    // made there: a new card here
    for (const c of cards) {
      if (c.id && rf.getNode(c.id)) continue
      if (!c.id && rf.getNode(`cloud-${c.cloud}`)) continue
      if (c.type === 'section') {
        const here = live.current.spaceId
        rf.setNodes(ns => [...ns, { id: c.id || `cloud-${c.cloud}`, type: 'section', position: { x: c.x, y: c.y }, width: c.w, height: c.h, zIndex: SECTION_Z, dragHandle: '.card-drag', data: { ref: c.id || `cloud-${c.cloud}`, title: c.title || 'Section', ...(here === 'main' ? {} : { space: here }) } } as CardNode])
        changed = true
      } else if (c.ref !== undefined && !rf.getNodes().some(n => n.type === c.type && n.data.ref === c.ref && (c.ref !== '' || n.id === c.id))) {
        // (a card of its own, with the id the sync gave it, so a tour or an arrow naming it finds it)
        const here = live.current.spaceId
        const card = { id: c.id || `cloud-${c.cloud}`, type: c.type, ref: c.ref, x: c.x, y: c.y, w: c.w, h: c.h, ...(c.folded ? { folded: true } : {}), ...(c.color ? { color: c.color } : {}), ...(c.fields ?? {}), ...(c.type === 'tour' || c.type === 'listen' ? { title: c.fields?.title } : {}), ...(here === 'main' ? {} : { space: here }) } as BoardCard
        rf.setNodes(ns => [...ns, toNode(card)])
        changed = true
      }
    }
    // a section folded or opened there takes what it holds with it
    const folds = cards.filter(c => c.type === 'section').map(c => ({ id: c.id || `cloud-${c.cloud}`, folded: !!c.folded }))
    if (folds.some(f => !!rf.getNode(f.id) && !!rf.getNode(f.id)!.data.folded !== f.folded)) changed = true
    rf.setNodes(ns => folds.reduce((all, f) => {
      const n = all.find(x => x.id === f.id)
      return n && !!n.data.folded !== f.folded && (sentLook.current.get(f.id)?.folded ?? false) === !!n.data.folded ? foldSectionIn(all, f.id, f.folded, live.current.spaceId) : all
    }, ns))
    // taken off there: gone here (the file stays in the notes folder)
    const now = new Set(cards.map(c => c.ref).filter(Boolean) as string[])
    for (const n of rf.getNodes()) {
      if (spaceOf(n) !== live.current.spaceId || (n.type !== 'note' && n.type !== 'table')) continue
      // (one brought back by Undo while the round was out, or private, isn't in the answer: it stays)
      if (!sent.current.has(n.id) || n.data.agents === 'private') continue
      if (known.current.has(n.data.ref) && !now.has(n.data.ref)) {
        b.removeCard(n.id, { quiet: true, undo: false })
        changed = true
      }
    }
    known.current = now
    // arrows and drawings changed there (merged with ours by the sync): put as the cloud has them
    if (links) {
      const inSpace = new Set(rf.getNodes().filter(n => SYNCED.has(String(n.type)) && spaceOf(n) === live.current.spaceId && n.data.agents !== 'private').map(n => n.id))
      const mine = (e: { source: string; target: string }) => inSpace.has(e.source) && inSpace.has(e.target)
      rf.setEdges(es => [...es.filter(e => !mine(e)), ...links.filter(l => inSpace.has(l.from) && inSpace.has(l.to)).map(toEdge)])
      changed = true
    }
    if (drawings) {
      b.setSpaceDrawings(live.current.spaceId, drawings)
      changed = true
    }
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

  // back online after the last round failed: what waited here goes now, not at the next change
  useEffect(() => {
    if (!on) return
    const back = () => void (trouble.current && run())
    addEventListener('online', back)
    return () => removeEventListener('online', back)
  }, [on, run])

  // Sync now (the space menu)
  useEffect(() => onEvent('cloud-sync-now', () => {
    if (!live.current.on) return live.current.board.toast('Open the cloud space to sync it')
    asked.current = true
    void run()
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

  // an arrow or a drawing of this space changed here: sent a moment later too
  const arrowsKey = useStore(s => (on ? JSON.stringify(s.edges.map(e => [e.id, e.source, e.target, e.data])) : ''))
  const drawKey = on ? JSON.stringify(board.drawings.filter(d => d.space === spaceId)) : ''
  const firstExtra = useRef(true)
  useEffect(() => {
    if (!on) return
    if (firstExtra.current) return void (firstExtra.current = false)
    if (Date.now() - appliedAt.current < 1500) return
    lastChange.current = Date.now()
    const t = setTimeout(run, 2500)
    return () => clearTimeout(t)
  }, [arrowsKey, drawKey, on, run])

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

  // a comment on one of its cards, or a question of this space asked or answered: it goes up a moment later too
  useEffect(() => {
    if (!on) return
    let t = 0
    const said = (d: { card?: string }) => {
      // (what the last round brought from the VPS: nothing to send back)
      if (Date.now() - appliedAt.current < 1500) return
      // (a new comment names its card: one of another space is left alone)
      const n = d.card ? rf.getNode(d.card) : undefined
      if (n && spaceOf(n) !== live.current.spaceId) return
      lastChange.current = Date.now()
      window.clearTimeout(t)
      t = window.setTimeout(run, 2500)
    }
    const offs = [onEvent('comments', said), onEvent('questions', said)]
    return () => (offs.forEach(f => f()), window.clearTimeout(t))
  }, [on, rf, run])

  return null
}

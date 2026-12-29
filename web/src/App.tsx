// Cockpit: a free-form board. Paste a link or path anywhere (or press +) and it lands as a card you can read,
// move, resize and put beside anything else. A small dock is the only chrome.
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Background, BackgroundVariant, ConnectionMode, ReactFlow, ReactFlowProvider, SelectionMode, useEdgesState, useNodesState, useReactFlow, useStore, useStoreApi, type EdgeChange, type NodeChange, type XYPosition } from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { Shapes, Presentation, AlignStartHorizontal, ArrowLeftRight, Bookmark, Columns2, Check, ChevronRight, CopyPlus, Ellipsis, ImageDown, Type, MoveRight, SquareDashed, Spline, Tag, Trash2, ChevronsDownUp, ChevronsUpDown, ClipboardList, Inbox, Keyboard, LayoutGrid, Maximize, MessageSquare, Eraser, Minus, PenLine, Pin, Plus, Redo2, Settings2, Shrink, Sparkles, StickyNote, Undo2, X } from 'lucide-react'
import { get, onFailure, post, track, type Board, type ShapeData, type ShownEntry, type TelemetryStatus, type UpdateStatus } from './api'
import { forClaude } from './forClaude'
import { BOARD_EXTENT, VIEW_EXTENT, readingOrder } from './layout'
import { boardHasKeys, keysOwner } from './layers'
import { BoardProvider, setBoardSince, CLEAR_OF_CONTROLS, besideSpot, boxOf, opensFull, fromFootprint, withRoom, gatherStrays, contentsOf, heldBy, offBoard, sectionOf, fitsContent, foldNode, isSection, isSticky, resizingRef, toEdge, toNode, withAside, useBoard, useBoardActions, useBoardData, type CardData, type CardNode, type LinkData, type LinkEdge, type Shown } from './board'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LinkMenu } from './views/LinkMenu'
import { Navigator, viewJump } from './views/Navigator'
import { OffView } from './views/OffView'
import { Tips } from './views/Tips'
import { FocusBar } from './views/FocusAside'
import { AgentOffer } from './views/AgentOffer'
import { WelcomeKeeper } from './views/WelcomeKeeper'
import { StorageNotice } from './views/StorageNotice'
import { PendingCards } from './views/PendingCards'
import { ItemCard } from './cards/ItemCard'
import { NoteCard } from './cards/NoteCard'
import { KindChips, OutputsCard, OutputsList, chatOf, newSinceOf, type KindFilter } from './cards/OutputsCard'
import { TrackerCard } from './cards/WorkCards'
import { TasksCard } from './cards/TasksCard'
import { CommandCard } from './cards/CommandCard'
import { LaterCard, laterCounts } from './cards/LaterCard'
import { dayOf } from './journal'
import { SnippetsCard } from './cards/SnippetsCard'
import { QUICK_DRAG } from './views/PinnedSheet'
import { FolderCard } from './cards/FolderCard'
import { UpdateWatcher } from './views/UpdateWatcher'
import { isPath, isUrl } from './views/paste'
import { ago, emit, useData } from './lib'
import { boxTablesToMarkdown } from './lib/boxTable'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { SpaceSwitcher } from './views/SpaceSwitcher'
import { TuckedTray } from './views/TuckedTray'
import { InView } from './views/InView'
import { PutAwayDialog, ShelfClock, ShelfCorner } from './views/Shelf'
import { looksSecret } from './cards/SnippetsCard'
import { AgentFrames, AgentPill } from './agent/presence'
import { DRAW_COLORS, DRAW_NAMES, DrawPick, DrawText, DrawTools, Drawings, copyDrawings, drawingAt, fitEverything, inkOf, openTextEdit, toShape } from './draw'
import { DictionaryExtra, openDictionary } from './views/Dictionary'
import { SelectComment } from './views/SelectComment'
import { fileManager, letterOf, mac, shortcut } from './platform'
import { KeyCaps } from './components/KeyCaps'
import { TableCard, rowsFromText } from './cards/TableCard'
import { STARTERS, startWith } from './starters'
import { StudyCard } from './cards/StudyCard'
import { DraftCard } from './cards/DraftCard'
import { TourCard } from './cards/TourCard'
import { ListenCard } from './cards/ListenCard'
import { ChatCard } from './cards/ChatCard'
import { ChatCardMaker } from './agent/chatCards'
import { TourPlayer } from './views/TourPlayer'
import { ChartCard } from './cards/ChartCard'
import { ShapeCard } from './cards/ShapeCard'
import { QuestionsPanel } from './cards/QuestionsCard'
import { CloudSync } from './cloud'
import { Arrow } from './cards/Arrow'
import { SectionCard, SectionMenuItems } from './cards/SectionCard'
import { QuestionsCard } from './cards/QuestionsCard'
import { Tip } from './components/Tip'

/**
 * Where the board's agent components live: a place of their own at the end of the page. A dialog that's open (the
 * shelf's "Put away", Settings) marks the rest of the page hidden from screen readers, and an agent skips what's hidden,
 * so with the components inside the app an agent saw an empty board while one was open. A live region is left out of
 * that marking (aria-hidden spares them), so the components stay in reach; "off" announces nothing.
 */
function agentHost() {
  let el = document.getElementById('agent-host')
  if (!el) {
    el = document.createElement('div')
    el.id = 'agent-host'
    el.setAttribute('aria-live', 'off')
    document.body.appendChild(el)
  }
  return el
}

// Parts the first paint of the board doesn't need load as their own files. Each shows only from a state the board holds,
// so mounting it a moment late misses nothing; they load once the board has painted, ready before anyone opens them.
const importPalette = () => import('./views/Palette')
const importPinned = () => import('./views/PinnedSheet')
const importReader = () => import('./views/Reader')
const importSettings = () => import('./views/SettingsDialog')
const importKeys = () => import('./views/KeysDialog')
const importHud = () => import('./views/AgentHud')
const importAgent = () => import('./agent/boardAgent')
const importImageEditor = () => import('./views/ImageEditor')
const ImageEditor = lazy(() => importImageEditor().then(m => ({ default: m.ImageEditor })))
const Palette = lazy(() => importPalette().then(m => ({ default: m.Palette })))
const PinnedSheet = lazy(() => importPinned().then(m => ({ default: m.PinnedSheet })))
const Reader = lazy(() => importReader().then(m => ({ default: m.Reader })))
const SettingsDialog = lazy(() => importSettings().then(m => ({ default: m.SettingsDialog })))
const KeysDialog = lazy(() => importKeys().then(m => ({ default: m.KeysDialog })))
const WhatsNew = lazy(() => import('./views/WhatsNew').then(m => ({ default: m.WhatsNew })))
const AgentHud = lazy(() => importHud().then(m => ({ default: m.AgentHud })))
const BoardAgent = lazy(() => importAgent().then(m => ({ default: m.BoardAgent })))
// the agent's parts answer calls from the first moment, so they start loading at once
void importAgent()
void importHud()
const whenIdle = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 2000 }) : setTimeout(f, 800))
whenIdle(() => {
  for (const f of [importPalette, importSettings, importReader, importPinned, importKeys, importImageEditor]) f().catch(() => {})
})

// (each kind memo'd: React Flow draws every card's wrapper again as the board changes, 18 Dec: 160 sticky notes drawn
// again for each new card; a card whose props are the same now isn't)
const rawNodeTypes = { item: ItemCard, note: NoteCard, outputs: OutputsCard, tasks: TasksCard, tracker: TrackerCard, command: CommandCard, later: LaterCard, snippets: SnippetsCard, folder: FolderCard, table: TableCard, study: StudyCard, draft: DraftCard, section: SectionCard, questions: QuestionsCard, chart: ChartCard, shape: ShapeCard, tour: TourCard, listen: ListenCard, chat: ChatCard }
const nodeTypes = Object.fromEntries(Object.entries(rawNodeTypes).map(([k, C]) => [k, memo(C as React.ComponentType<any>)])) as unknown as typeof rawNodeTypes
const edgeTypes = { arrow: Arrow }

/** How far the window itself is zoomed (the browser's zoom, not the board's): 1 at 100%. The window's frame is a few
 * pixels at most, so its outer width over its inner one is the zoom. */
const windowZoom = () => (innerWidth > 0 && outerWidth > 0 ? outerWidth / innerWidth : 1)

export function App() {
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    // index.html started this fetch before the bundle loaded; it's used once, then (or if it failed) a normal get.
    // Cockpit not answering yet (starting, or restarting after an update) is waited for: asked again every 1.5 s for
    // about 30 s, saying "Starting Cockpit…", and only then the message, with Try again
    const w = window as unknown as { __cockpitBoard?: Promise<Board> }
    const early = w.__cockpitBoard
    delete w.__cockpitBoard
    let live = true
    const started = Date.now()
    const load = (first: boolean): Promise<void> =>
      (first && early ? early : Promise.reject<Board>()).catch(() => get<Board>('/api/board')).then(
        b => void (live && (setBoardSince(b.since), setBoard(b))),
        e => {
          if (!live) return
          if (e?.status === 0 && Date.now() - started < 30_000) {
            setStarting(true)
            return new Promise<void>(r => setTimeout(r, 1500)).then(() => (live ? load(false) : undefined))
          }
          setStarting(false)
          setError(e.message)
        },
      )
    setError('')
    void load(tries === 0)
    return () => void (live = false)
  }, [tries])
  if (error)
    return (
      <div className="grid h-full place-items-center text-muted-foreground">
        <div className="grid justify-items-center gap-3">
          <p>{error}</p>
          <button type="button" className="rounded-md border px-3 py-1.5 text-[13px] hover:bg-accent" onClick={() => setTries(n => n + 1)}>
            Try again
          </button>
        </div>
      </div>
    )
  if (!board) return starting ? <div className="grid h-full place-items-center text-muted-foreground">Starting Cockpit…</div> : null
  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={600} disableHoverableContent>
      <ReactFlowProvider>
        <BoardProvider initial={board}>
          <Canvas initial={board} />
          <Dock />
          <Suspense fallback={null}>
            <Palette />
          </Suspense>
          <OutputsSheet />
          <Suspense fallback={null}>
            <PinnedSheet />
            <Reader />
            <SettingsDialog />
          </Suspense>
          <UpdateWatcher />
          <Suspense fallback={null}>
            <KeysDialog />
            <WhatsNew />
          </Suspense>
          <FocusBar />
          <SelectionBar />
          <Tips />
          <AgentOffer />
          <WelcomeKeeper />
          <StorageNotice />
          <UsageAsk />
          <CornerTools />
          <DrawPick />
          <DrawTools />
          <QuestionsPanel />
          <CloudSync />
          <DrawText />
          <SpaceSwitcher />
          <TuckedTray />
          <InView />
          <PutAwayDialog />
          <Suspense fallback={null}>
            <ImageEditor />
          </Suspense>
          <ShelfClock />
          <ShelfCorner />
          {createPortal(
            <Suspense fallback={null}>
              <BoardAgent />
            </Suspense>,
            agentHost(),
          )}
          <AgentPill />
          <DictionaryExtra />
          <SelectComment />
          <Toast />
          <Badge />
          <FailureToasts />
          <UrlState />
        </BoardProvider>
      </ReactFlowProvider>
    </TooltipProvider>
  )
}

function Canvas({ initial }: { initial: Board }) {
  // (what the board's canvas reads, and nothing else: a toast, a poll or a note list refreshing doesn't draw it again)
  const actions = useBoardActions()
  const spaces = useBoardData(d => d.spaces)
  const space = useBoardData(d => d.space)
  const drawings = useBoardData(d => d.drawings)
  const prefs = useBoardData(d => d.prefs)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const pickedDrawings = useBoardData(d => d.pickedDrawings)
  const focusing = useBoardData(d => d.focusing)
  const putAside = useBoardData(d => d.putAside)
  const drawing = useBoardData(d => d.drawing)
  const pinnedOpen = useBoardData(d => d.pinnedOpen)
  const palette = useBoardData(d => d.palette)
  const expanded = useBoardData(d => d.expanded)
  const board = useMemo(
    () => ({ ...actions, spaces, space, drawings, prefs, pickedDrawings, focusing, putAside, drawing, pinnedOpen, palette, expanded }),
    [actions, spaces, space, drawings, prefs, pickedDrawings, focusing, putAside, drawing, pinnedOpen, palette, expanded],
  )
  const rf = useReactFlow<CardNode>()
  // cards of other spaces are there, hidden
  const [nodes, , onNodesChange] = useNodesState<CardNode>(
    useMemo(() => gatherStrays(initial.cards).map(c => ({ ...toNode(c), hidden: offBoard(c, initial.space || 'main') })), [initial]),
  )
  const drawn = useMemo(() => withAside(nodes, putAside), [nodes, putAside])
  // nothing in the space shown (tucked cards and drawings count): it offers starter boards
  const drawingsHere = useBoardData(d => d.drawings.some(x => (x.space ?? 'main') === d.space))
  const emptySpace = !drawingsHere && !nodes.some(n => (n.data.space ?? 'main') === space)

  const onChange = useCallback(
    (changes: NodeChange<CardNode>[]) => {
      changes = snapToLinked(changes)
      changes = carryContents(changes)
      // a card picked lets go of the drawings picked (Shift or Ctrl adds it to them)
      const { multiSelectionActive, userSelectionActive } = store.getState()
      const adding = drawnPicked.current.length ? changes.flatMap(c => (c.type === 'select' && c.selected ? [c.id] : [])) : []
      if (adding.length && multiSelectionActive && !userSelectionActive) board.pickDrawings(drawnPicked.current, [...rf.getNodes().filter(n => n.selected).map(n => n.id), ...adding])
      else if (adding.length) {
        drawnPicked.current = []
        board.pickDrawings([])
      }
      // a box dragged out on the board picks cards, not the sections they're in (a section is picked by its title)
      if (userSelectionActive) changes = changes.filter(c => !(c.type === 'select' && c.selected && rf.getNode(c.id)?.type === 'section'))
      // a card that got bigger (a table's new rows, a resize let go), or a card as tall as its content measured for the
      // first time (made at a guess, drawn taller): its section grows to hold it, if it doesn't already
      const bigger = changes.flatMap(c => {
        if (c.type !== 'dimensions' || !c.dimensions || c.resizing) return []
        const n = rf.getNode(c.id)
        // (a card Focus put aside keeps its size: it isn't refit while out of sight)
        if (n?.className?.includes('is-aside')) return []
        const was = n?.measured
        if (!was?.width || !was.height) return n && n.height === undefined && !n.hidden ? [c.id] : []
        return c.dimensions.width > was.width + 1 || c.dimensions.height > was.height + 1 ? [c.id] : []
      })
      onNodesChange(changes)
      if (bigger.length) setTimeout(() => board.growAround(bigger, undefined, undefined, true), 0)
      // save once a move, resize or removal is finished (not on every frame, not on selection)
      if (changes.some(c => (c.type === 'position' && !c.dragging) || (c.type === 'dimensions' && !c.resizing) || c.type === 'remove')) board.persist()
    },
    [onNodesChange, board],
  )
  // A section dragged by its title takes what's in it along: the cards (and smaller sections) whose middle was in it
  // when the drag began, unless they're being dragged anyway or are locked in place.
  const store = useStoreApi()
  // a card being dragged: the section it began in, and the one it's over now (lit up), if another
  const groupsWere = useRef(new Map<string, string | undefined>())
  const dropping = useRef<{ from?: string; over?: string } | null>(null)
  // the drawings picked now (let go the moment a card is picked, before the board is drawn again), and those going along
  // with the cards picked with them (Ctrl+A) in a drag: how far they've come
  const drawnPicked = useRef(pickedDrawings)
  drawnPicked.current = pickedDrawings
  const drawnAlong = useRef<{ ids: string[]; card: string; from: XYPosition; x: number; y: number } | null>(null)
  // (after React Flow has put the cards in: a pick of both comes in two steps)
  const { checkPickedDrawings } = board
  useEffect(() => {
    if (!pickedDrawings.length) return
    const t = setTimeout(checkPickedDrawings, 0)
    return () => clearTimeout(t)
  }, [nodes, pickedDrawings, focusing, checkPickedDrawings])
  const takeDrawingsAlong = (to?: XYPosition) => {
    const a = drawnAlong.current
    if (!a || !to) return
    const [x, y] = [to.x - a.from.x, to.y - a.from.y]
    if (x === a.x && y === a.y) return
    board.moveDrawings(a.ids, x - a.x, y - a.y, true)
    a.x = x
    a.y = y
  }
  const carrying = useRef<{ leaders: Map<string, { x: number; y: number }>; items: Map<string, { x: number; y: number; leader: string }> } | null>(null)
  const startCarrying = (dragged: CardNode[]) => {
    const draggedIds = new Set(dragged.map(n => n.id))
    const all = rf.getNodes()
    const leaders = new Map<string, { x: number; y: number }>()
    const items = new Map<string, { x: number; y: number; leader: string }>()
    for (const s of dragged.filter(isSection)) {
      leaders.set(s.id, { ...s.position })
      for (const n of [...contentsOf(s, all), ...heldBy(s.id, all)]) if (!draggedIds.has(n.id) && !n.data.locked && !items.has(n.id)) items.set(n.id, { x: n.position.x, y: n.position.y, leader: s.id })
    }
    carrying.current = items.size ? { leaders, items } : null
  }
  function carryContents(changes: NodeChange<CardNode>[]) {
    const carry = carrying.current
    if (!carry) return changes
    const extra: NodeChange<CardNode>[] = []
    for (const c of changes) {
      if (c.type !== 'position' || !c.position) continue
      const start = carry.leaders.get(c.id)
      if (!start) continue
      const dx = c.position.x - start.x
      const dy = c.position.y - start.y
      for (const [id, it] of carry.items) if (it.leader === c.id) extra.push({ type: 'position', id, position: { x: it.x + dx, y: it.y + dy }, dragging: c.dragging })
    }
    return extra.length ? [...changes, ...extra] : changes
  }
  // A card dragged on its own, with its middle near level with (or in line with) the middle of a card it has an arrow
  // to, within a few pixels on screen, snaps into line with it, so the arrow between them runs straight.
  function snapToLinked(changes: NodeChange<CardNode>[]) {
    // while dragging, and where it's let go (React Flow's last change carries the place under the pointer, unsnapped)
    const moving = changes.filter(c => c.type === 'position' && c.position && c.dragging !== undefined)
    if (moving.length !== 1 || moving[0].type !== 'position' || !moving[0].position) return changes
    const ch = moving[0]
    const me = rf.getNode(ch.id)
    if (!me) return changes
    const linked = new Set(rf.getEdges().flatMap(e => (e.source === ch.id ? [e.target] : e.target === ch.id ? [e.source] : [])))
    if (!linked.size) return changes
    const size = (n: CardNode) => ({ w: n.measured?.width ?? n.width ?? 0, h: n.measured?.height ?? n.height ?? 0 })
    const { w, h } = size(me)
    const near = 10 / rf.getZoom()
    const { x, y } = ch.position!
    // the smallest shift that lines something up, on each axis (none further than `near`)
    let dx = 0
    let dy = 0
    let bestX = near
    let bestY = near
    for (const id of linked) {
      const o = rf.getNode(id)
      if (!o || o.hidden) continue
      const os = size(o)
      // middles level (side by side) or in line (one above the other): an arrow leaves and reaches the middle of a
      // side, so that is what makes it straight
      const ddy = o.position.y + os.h / 2 - (y + h / 2)
      const ddx = o.position.x + os.w / 2 - (x + w / 2)
      if (Math.abs(ddy) < bestY) (bestY = Math.abs(ddy)), (dy = ddy)
      if (Math.abs(ddx) < bestX) (bestX = Math.abs(ddx)), (dx = ddx)
    }
    if (!dx && !dy) return changes
    return changes.map(c => (c === ch ? { ...ch, position: { x: x + dx, y: y + dy } } : c))
  }
  // arrows between cards
  const [edges, , onEdgesChange] = useEdgesState<LinkEdge>(useMemo(() => (initial.links || []).map(toEdge), [initial]))
  const onEdgeChange = useCallback(
    (changes: EdgeChange<LinkEdge>[]) => {
      onEdgesChange(changes)
      if (changes.some(c => c.type === 'remove')) board.persist()
    },
    [onEdgesChange, board],
  )
  // right-click on an arrow: its menu, where it was opened (as the board's own)
  const [arrowMenu, setArrowMenu] = useState<{ x: number; y: number; id: string; data: LinkData } | null>(null)
  const [arrowOpen, setArrowOpen] = useState(false)
  const openArrowMenu = (x: number, y: number, id: string) => {
    setArrowMenu({ x, y, id, data: (rf.getEdge(id)?.data || {}) as LinkData })
    setArrowOpen(true)
  }
  // A card's dots sit where its arrows meet it, so between two close cards they cover the line: a right-click or
  // double-click on a dot goes to the arrow under it.
  const throughDot = (what: 'menu' | 'label') => (e: React.MouseEvent) => {
    if (!(e.target as HTMLElement).closest?.('.link-handle')) return
    const edge = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map(el => el.closest('.react-flow__edge') as HTMLElement | null)
      .find(Boolean)
    const id = edge?.dataset.id
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    if (what === 'menu') openArrowMenu(e.clientX, e.clientY, id)
    else emit('arrow-label', { id })
  }

  // A card that fits its content (Snippets, until a height is dragged by hand) never keeps a stray fixed height,
  // which would cut it off.
  useEffect(() => {
    const stuck = (n: CardNode) => fitsContent(n) && !n.data.folded && n.height !== undefined && !resizingRef.current
    if (nodes.some(stuck)) rf.setNodes(ns => ns.map(n => (stuck(n) ? { ...n, height: undefined } : n)))
  }, [nodes, rf])

  useEffect(() => {
    // Web links anywhere in Cockpit open through Windows, like every other link on this PC (a browser picker set
    // as the default gets to choose), instead of in the browser Cockpit happens to run in.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !/^https?:\/\//i.test(a.href) || a.origin === location.origin || e.defaultPrevented) return
      e.preventDefault()
      board.openLink(a.href)
    }
    addEventListener('click', onClick, true)
    return () => removeEventListener('click', onClick, true)
  }, [board])

  // Zoom: Ctrl+wheel and touchpad pinch (which arrives as Ctrl+wheel), a bigger step than React Flow's own and
  // centred on the pointer. Plain wheel still pans.
  useEffect(() => {
    const el = document.querySelector('.board')
    if (!el) return
    const zoomAt = (deltaY: number, clientX: number, clientY: number) => {
      const { x, y, zoom } = rf.getViewport()
      const delta = Math.max(-120, Math.min(120, deltaY))
      const next = Math.min(2, Math.max(0.15, zoom * Math.pow(2, -delta * 0.006)))
      if (next === zoom) return
      const rect = (el as HTMLElement).getBoundingClientRect()
      const px = clientX - rect.left
      const py = clientY - rect.top
      rf.setViewport({ x: px - ((px - x) * next) / zoom, y: py - ((py - y) * next) / zoom, zoom: next })
      board.persist()
    }
    // Moving round a full board with the wheel: a scroll that started on the board keeps moving the board while it goes
    // on, over cards too (a card's body takes the wheel for its own scrolling, and a page's frame takes it all, so a
    // scroll stopped dead at every card it passed). A card's own text scrolls when a scroll starts on it and it has
    // further to go that way; one that can't scroll, or is at its end, moves the board.
    const SPEED = 0.5 // React Flow's panOnScrollSpeed, so both move the board alike
    let panUntil = 0
    let settle: ReturnType<typeof setTimeout> | undefined
    const latch = () => {
      panUntil = performance.now() + 300
      el.classList.add('is-wheel-panning')
      clearTimeout(settle)
      settle = setTimeout(() => {
        el.classList.remove('is-wheel-panning')
        board.persist()
      }, 300)
    }
    const panBy = (dx: number, dy: number) => {
      const { x, y, zoom } = rf.getViewport()
      rf.setViewport({ x: x - dx * SPEED, y: y - dy * SPEED, zoom })
      latch()
    }
    const deltas = (w: WheelEvent) => {
      const k = w.deltaMode === 1 ? 20 : 1
      // (Shift turns the wheel sideways on Windows and Linux, as React Flow does)
      return w.shiftKey && !/Mac/.test(navigator.platform) ? [w.deltaY * k, 0] : [w.deltaX * k, w.deltaY * k]
    }
    /** Something between the pointer and the card's body that can still scroll the way the wheel goes. */
    const canScroll = (from: HTMLElement, stop: HTMLElement, dx: number, dy: number) => {
      for (let p: HTMLElement | null = from; p; p = p.parentElement) {
        // a text box (a table cell, a title) scrolls its own words sideways whatever its overflow says (16 Dec: a long
        // cell's text could no longer be scrolled, the board moved instead)
        if (dx && (p instanceof HTMLInputElement || p instanceof HTMLTextAreaElement) && (dx > 0 ? p.scrollLeft + p.clientWidth < p.scrollWidth - 1 : p.scrollLeft > 0)) return true
        const cs = getComputedStyle(p)
        if (dy && /auto|scroll/.test(cs.overflowY) && (dy > 0 ? p.scrollTop + p.clientHeight < p.scrollHeight - 1 : p.scrollTop > 0)) return true
        if (dx && /auto|scroll/.test(cs.overflowX) && (dx > 0 ? p.scrollLeft + p.clientWidth < p.scrollWidth - 1 : p.scrollLeft > 0)) return true
        if (p === stop) break
      }
      return false
    }
    // a scroll that started in a card's text stays there till it stops (reaching the end doesn't move the board)
    let cardUntil = 0
    const onWheel = (e: Event) => {
      const w = e as WheelEvent
      if (!w.ctrlKey && !w.metaKey) {
        const t = w.target as HTMLElement | null
        const card = t?.closest<HTMLElement>('.react-flow__node .nowheel')
        // on the board itself: React Flow moves it; the gesture now carries on over cards
        if (!card) return void (t?.closest('.react-flow__pane, .react-flow__node') && latch())
        if (t?.closest('[role="dialog"], [role="menu"]')) return
        const [dx, dy] = deltas(w)
        const now = performance.now()
        if (now > panUntil && (now < cardUntil || canScroll(t!, card, dx, dy))) return void (cardUntil = now + 300)
        w.preventDefault()
        w.stopPropagation()
        return panBy(dx, dy)
      }
      if ((w.target as HTMLElement | null)?.closest('[role="dialog"]')) return
      w.preventDefault()
      w.stopPropagation() // React Flow would otherwise pan with the same scroll
      zoomAt(w.deltaMode === 1 ? w.deltaY * 40 : w.deltaY, w.clientX, w.clientY)
    }
    // the same over a page card: its frame can't be reached from here, so the page says so (pages.js) and Viewer passes
    // it on, with the page's middle as where to zoom round
    const onFrameZoom = (e: Event) => {
      const d = (e as CustomEvent<{ deltaY: number; key: string; x: number; y: number }>).detail
      if (d.key === '0') rf.zoomTo(1, { duration: 200 })
      else if (d.key === '-') rf.zoomOut({ duration: 200 })
      else if (d.key) rf.zoomIn({ duration: 200 })
      else return zoomAt(d.deltaY, d.x, d.y)
      board.persist()
    }
    addEventListener('cockpit:frame-zoom', onFrameZoom)
    // a page's frame: a wheel it can't use itself (pages.js) moves the board
    const onFramePan = (e: Event) => {
      const d = (e as CustomEvent<{ dx: number; dy: number }>).detail
      panBy(d.dx, d.dy)
    }
    addEventListener('cockpit:frame-pan', onFramePan)
    // A window zoomed already (Edge keeps a zoom from before, or one from a place still out of reach, such as a PDF):
    // say so once per zoom, and Ctrl 0 (see the keys below) puts it back
    let toldAt = 1
    const checkWindowZoom = () => {
      const z = windowZoom()
      if (Math.abs(z - 1) < 0.08) return void (toldAt = 1)
      if (Math.abs(z - toldAt) < 0.04) return
      toldAt = z
      board.toast(`The window is zoomed to ${Math.round(z * 100)}%, so its edges are off screen. Ctrl+0 puts it back`)
    }
    const zoomCheck = setTimeout(checkWindowZoom, 1500)
    addEventListener('resize', checkWindowZoom)
    // capture phase: React Flow's own wheel handler on the empty board stops the event before it bubbles here
    el.addEventListener('wheel', onWheel, { passive: false, capture: true })
    // A pinch (Ctrl+wheel) anywhere else (a page full screen, a panel, the side column) must never zoom the window
    // itself: the browser's zoom pushes the window's edges, the tray and the pill, off screen with no way back. What
    // handles a pinch of its own (a picture) has done so by the time it bubbles up here.
    const noPageZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault()
    }
    addEventListener('wheel', noPageZoom, { passive: false })
    // the same for Ctrl + and Ctrl − in a page full screen or a dialog (on the board they zoom the board); Ctrl 0 is
    // left alone there, so a window zoomed some other way can always be put back
    const noPageZoomKeys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '=' || e.key === '+' || e.key === '-')) e.preventDefault()
    }
    addEventListener('keydown', noPageZoomKeys)
    return () => {
      el.removeEventListener('wheel', onWheel, { capture: true })
      removeEventListener('wheel', noPageZoom)
      removeEventListener('keydown', noPageZoomKeys)
      removeEventListener('cockpit:frame-zoom', onFrameZoom)
      removeEventListener('cockpit:frame-pan', onFramePan)
      clearTimeout(settle)
      el.classList.remove('is-wheel-panning')
      removeEventListener('resize', checkWindowZoom)
      clearTimeout(zoomCheck)
    }
  }, [rf, board])

  // Paste on the board, and what's pasted lands where the mouse is, by what it is (as in FigJam): an image or a link
  // becomes a card (and can be kept on Later too, from the toast); a key, token or password goes to Snippets,
  // encrypted, never onto the board; a file path becomes a card; other text opens the + box with it.
  const pointer = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const follow = (e: PointerEvent) => (pointer.current = { x: e.clientX, y: e.clientY })
    addEventListener('pointermove', follow, { passive: true })
    return () => removeEventListener('pointermove', follow)
  }, [])
  /** Where the mouse is on the board, in board terms; undefined when it's off the board (on the dock, a menu, a panel). */
  const pointerAt = useCallback(() => {
    const p = pointer.current
    return p && document.elementFromPoint(p.x, p.y)?.closest('.react-flow__pane, .react-flow__renderer') ? rf.screenToFlowPosition(p) : undefined
  }, [rf])
  /** Words pasted or dropped on the board, by what they are: a link, a path, a secret, cells, or plain words. Dropped,
   *  they stay where they were let go (never the + box). */
  const placeText = useCallback((raw: string, at: { x: number; y: number } | undefined, { later = false, dropped = false } = {}) => {
    const text = raw.trim().replace(/^"(.*)"$/, '$1')
    if (!text) return
    // straight to Later, without reading it on the board first: Ctrl+Shift+V (a link or a file), or the Later card
    // selected (words too, as with Snippets; a secret never)
    const onLater = !dropped && rf.getNodes().some(n => n.selected && n.type === 'later')
    const toLater = later || onLater
    if (isUrl(text) && toLater) board.saveLater({ url: text })
    else if (isUrl(text)) {
      board.showItem({ url: text }, at ? { at } : {}).then(id => {
        if (!id) return
        // it stays on the board either way; Later keeps it (under Reading) for when the card is gone
        board.toast('Put on the board', {
          label: 'Keep on Later too',
          run: () => {
            const ref = rf.getNode(id)?.data.ref
            if (ref) board.setLater(ref, 'reading').then(() => board.toast('On Later, under Reading'))
          },
        })
      })
    } else if (isPath(text) && toLater) board.saveLater({ path: text })
    else if (isPath(text)) board.showItem({ path: text }, at ? { at } : {})
    // cells copied from Excel or Google Sheets (rows of tab-separated cells): a table, where the mouse is
    else if (!onLater && raw.includes('\t') && /\n./.test(raw.trim())) {
      const rows = rowsFromText(raw.replace(/\r/g, '').replace(/\n+$/, ''))
      void (async () => {
        try {
          if (!prefsRef.current.extras.tables) {
            await post('/api/config', { extras: { tables: true } })
            await Promise.resolve(board.reloadPrefs())
          }
          const t = await post<{ path: string }>('/api/tables/new', { title: 'Pasted table', rows })
          board.addCard('table', t.path, at ? { at } : {})
          board.toast(`A table of ${rows.length - 1} rows from what you copied`)
        } catch (err: any) {
          board.toast(err.message)
        }
      })()
    }
    else if (looksSecret(text))
      post('/api/snippets', { text, secret: true }).then(
        () => board.toast('Kept in Snippets as a secret, hidden and encrypted', { label: 'Show', run: () => board.addCard('snippets', 'snippets') }),
        (err: Error) => board.toast(err.message),
      )
    else if (onLater) board.saveLater({ text })
    // plain text: a sticky note where the mouse is, at once (as in FigJam); the toast takes it back or sends it to
    // Later instead. A very long paste still opens the + box, to choose (a note, a table, Later, a snippet)
    else if (dropped || (text.length <= 2000 && !boxTablesToMarkdown(text))) {
      void board.newSticky(text.slice(0, 20_000), at ? { at } : {}).then(id => {
        if (!id) return
        board.toast('Sticky note made', {
          label: 'Undo',
          run: () => board.undo(),
          second: { label: 'Put on Later instead', run: () => (board.undo(), board.saveLater({ text })) },
        })
      })
    }
    // (a table copied from a terminal goes in as a Markdown table, so the note shows it as one)
    else board.setPalette(true, boxTablesToMarkdown(text) ?? text)
  }, [board, rf])
  // Ctrl+Shift+V on the board: the link that's pasted goes straight to Later (the paste event follows the key)
  const laterPaste = useRef(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyV') {
        laterPaste.current = true
        setTimeout(() => (laterPaste.current = false), 500)
      }
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [])
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null
      const raw = e.clipboardData?.getData('text') || ''
      // in a text box a paste is the box's, except a screenshot with no text: a box can't hold a picture, so it goes on
      // the board as a picture card (selected, so a chat line open asks about it), instead of nothing happening
      const picture = !raw.trim() && [...(e.clipboardData?.items || [])].some(i => i.kind === 'file' && i.type.startsWith('image/'))
      if (t?.closest('input, textarea, [contenteditable="true"], .cm-editor') && !picture) return
      // the Snippets card selected: whatever is pasted is kept there, exactly as copied
      if (raw.trim() && rf.getNodes().some(n => n.selected && n.type === 'snippets')) {
        e.preventDefault()
        emit('snippet-paste', { text: raw })
        return
      }
      // where the mouse is on the board (else the middle of the screen)
      const p = pointer.current
      const at = p && document.elementFromPoint(p.x, p.y)?.closest('.react-flow') ? rf.screenToFlowPosition(p) : undefined
      // files (copied in Explorer or Finder, or a screenshot): the page gets their bytes but not where they are, so the
      // server reads the clipboard for their paths and each becomes a card of the real file, as a pasted path does.
      // No paths: a screenshot or a copied image is kept as a picture; anything else can't be linked to a file
      const items = [...(e.clipboardData?.items || [])].filter(i => i.kind === 'file')
      if (items.length) {
        e.preventDefault()
        const image = items.find(i => i.type.startsWith('image/'))?.getAsFile()
        const asPicture = (): void =>
          void (image ? board.showImage(image, at ? { at } : {}) : board.toast("That file came from an app, not a folder, so it can't be linked: save it somewhere, then copy it again"))
        void get<{ paths: string[] }>('/api/clipboard/files').then(
          async ({ paths }): Promise<void> => {
            if (!paths.length) return asPicture()
            for (const [i, path] of paths.entries()) await board.showItem({ path }, at ? { at: { x: at.x + i * 32, y: at.y + i * 32 } } : {})
            if (paths.length > 1) board.toast(`${paths.length} files on the board`)
          },
          asPicture,
        )
        return
      }
      if (!raw.trim()) return
      e.preventDefault()
      const later = laterPaste.current
      laterPaste.current = false
      placeText(raw, at, { later })
    }
    addEventListener('paste', onPaste)
    // a picture pasted inside a page card (its frame can't be reached from here: the page passes it on, Viewer.tsx)
    const onFramePaste = (e: Event) => {
      const d = (e as CustomEvent<{ file: File; x: number; y: number }>).detail
      void board.showImage(d.file, { at: rf.screenToFlowPosition({ x: d.x, y: d.y }) })
    }
    addEventListener('cockpit:paste-image', onFramePaste)
    return () => {
      removeEventListener('paste', onPaste)
      removeEventListener('cockpit:paste-image', onFramePaste)
    }
  }, [board, rf])

  // Ctrl+D with the cursor in a sticky note (a click on one puts it there): the sticky is copied beside it, before the
  // editor takes the key for itself
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || letterOf(e) !== 'd') return
      const node = (e.target as HTMLElement | null)?.closest<HTMLElement>('.react-flow__node-note[data-id]')
      if (!node || !(e.target as HTMLElement).closest('.cm-editor') || !boardHasKeys(true)) return
      e.preventDefault()
      e.stopPropagation()
      ;(document.activeElement as HTMLElement | null)?.blur()
      void board.duplicateCards([node.dataset.id!])
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [board])

  // Only locked cards picked: Delete leaves them, and says so. (Asked on the way down, before React Flow takes the key:
  // it takes the other cards off at once, and a locked one picked with them would look like the only one)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Delete' && !(mac && e.key === 'Backspace')) || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"], .cm-editor') || !boardHasKeys(false)) return
      const picked = rf.getNodes().filter(n => n.selected)
      if (!picked.length || board.pickedDrawings.length || !picked.every(n => n.data.locked)) return
      const ids = picked.map(n => n.id)
      board.toast(ids.length === 1 ? 'That card is locked in place, so it stays' : `Those ${ids.length} cards are locked in place, so they stay`, { label: 'Unlock', run: () => board.setLocked(ids, false) })
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [board, rf])

  // Typing in a box that goes away under you (Tell Claude or a comment thread closing as Claude starts on the board):
  // the rest of what you type isn't taken as the board's keys (Space opened the selected card full screen, letters went
  // into a selected note). A box you closed yourself (Enter, Esc, Tab, a click) leaves the keys to the board at once.
  const typedIn = useRef<{ el: Element | null; at: number }>({ el: null, at: 0 })
  useEffect(() => {
    const onType = (e: KeyboardEvent) => {
      const field = (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"], .cm-editor')
      if (field && !e.ctrlKey && !e.metaKey && !e.altKey && !['Enter', 'Escape', 'Tab'].includes(e.key)) typedIn.current = { el: field, at: Date.now() }
      else if (field) typedIn.current = { el: null, at: 0 }
    }
    const onPoint = () => (typedIn.current = { el: null, at: 0 })
    addEventListener('keydown', onType, true)
    addEventListener('pointerdown', onPoint, true)
    return () => {
      removeEventListener('keydown', onType, true)
      removeEventListener('pointerdown', onPoint, true)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, [contenteditable="true"], .cm-editor')
      // still typing, the box gone: these keys were meant for it (each one keeps it so, to the end of the sentence)
      const was = typedIn.current
      if (!typing && was.el && !e.ctrlKey && !e.metaKey && !e.altKey && Date.now() - was.at < 1500 && (!was.el.isConnected || !was.el.contains(document.activeElement))) {
        if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault()
          was.at = Date.now()
          return
        }
      }
      // (not while a menu is open: it has the keys, and the palette would open under it)
      if (keysOwner()?.layer === 'menu') return
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
        e.preventDefault()
        board.setPalette(true)
        return
      }
      // A section, as FigJam's Ctrl+Alt+G: around the selected cards, or an empty one in the middle of the screen. Also
      // from inside a note (a click on a sticky note puts the cursor in it), where it types nothing.
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.getModifierState('AltGraph') && letterOf(e) === 'g' && boardHasKeys(true)) {
        e.preventDefault()
        ;(document.activeElement as HTMLElement | null)?.blur()
        board.addSection({ around: rf.getNodes().filter(n => n.selected && !isSection(n)).map(n => n.id) })
        return
      }
      // what's over the board has the keys (layers.ts): full screen, a dialog, a menu; a tour has the bare ones, and
      // leaves the board its Ctrl ones and ? for the list of keys
      if (typing || !boardHasKeys(e.ctrlKey || e.metaKey || e.key === '?')) return
      // Ctrl+A picks every card on this board (as on any whiteboard), never the page's words; in a tour, nothing
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && letterOf(e) === 'a') {
        e.preventDefault()
        if (document.body.classList.contains('tour-on')) return
        // (locked cards are left out, as in Figma, and in Focus the cards it put out of sight; the drawings come too)
        const here = rf.getNodes().filter(n => !n.hidden && !n.data.tucked && (n.data.space || 'main') === board.space && !board.putAside?.has(n.id))
        const pick = new Set(here.filter(n => !n.data.locked).map(n => n.id))
        const drawn = board.focusing ? [] : board.drawings.filter(d => d.space === board.space).map(d => d.id)
        rf.setNodes(ns => ns.map(n => (!!n.selected === pick.has(n.id) ? n : { ...n, selected: pick.has(n.id) })))
        board.pickDrawings(drawn, [...pick])
        if (here.length && !pick.size && !drawn.length) board.toast('Everything here is locked in place')
        return
      }
      // Esc leaves draw mode
      if (e.key === 'Escape' && board.drawing) {
        board.setDrawing(false)
        return
      }
      const picked = rf.getNodes().filter(n => n.selected)
      const one = picked.length === 1 ? picked[0] : null
      // AltGr (French, German… keyboards) arrives as Ctrl+Alt: a character typed with it is a bare key, not a combination
      const altGr = e.getModifierState('AltGraph') || (e.ctrlKey && e.altKey && e.key.length === 1 && !/[a-z0-9]/i.test(e.key))
      const ctrl = (e.ctrlKey || e.metaKey) && !altGr
      const alt = e.altKey && !altGr
      // the digit row by position, so it works on AZERTY too (digits need Shift there)
      const digit = /^(Digit|Numpad)\d$/.test(e.code) ? e.code.slice(-1) : ''
      const key = letterOf(e)
      // Undo and redo for the board's layout (inside a note, Ctrl+Z is the note's own)
      if (ctrl && !alt && (key === 'z' || key === 'y')) {
        e.preventDefault()
        if (key === 'y' || e.shiftKey) board.redo()
        else board.undo()
        return
      }
      // Drawings picked (a click on one): Delete takes them off, Ctrl+D copies them, Ctrl+C puts a picture of them on
      // the clipboard, Esc lets go
      const drawn = board.drawings.filter(d => board.pickedDrawings.includes(d.id))
      if (drawn.length) {
        if (!ctrl && !alt && (e.key === 'Delete' || e.key === 'Backspace')) {
          // (cards picked with them: React Flow takes those off, and the drawings go with them there, in one Undo)
          if (picked.some(n => !n.data.locked)) return
          e.preventDefault()
          board.eraseDrawings(drawn.map(d => d.id))
          return
        }
        if (ctrl && !alt && key === 'd') {
          e.preventDefault()
          const ids = drawn.map(d => d.id)
          if (!picked.length) board.duplicateDrawings(ids)
          else void board.duplicateCards(picked.map(n => n.id)).then(made => board.duplicateDrawings(ids, made))
          return
        }
        if (ctrl && !alt && key === 'c') {
          e.preventDefault()
          copyDrawings(drawn).then(
            () => board.toast('Copied the drawing'),
            (err: Error) => board.toast(err.message),
          )
          return
        }
        if (e.key === 'Escape') {
          board.pickDrawings([])
          if (!picked.length) return
        }
      }
      // Zoom the board, not the page (as Figma): Ctrl + and Ctrl −, Ctrl 0 for 100%. With the window itself zoomed,
      // Ctrl 0 is left to the browser, which puts the window back to 100%
      if (ctrl && !alt && (e.key === '0' || digit === '0') && Math.abs(windowZoom() - 1) >= 0.08) return
      if (ctrl && !alt && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0' || digit === '0')) {
        e.preventDefault()
        if (e.key === '0' || digit === '0') rf.zoomTo(1, { duration: 200 })
        else if (e.key === '-') rf.zoomOut({ duration: 200 })
        else rf.zoomIn({ duration: 200 })
        return
      }
      // Tidy, as Figma's Tidy up: Ctrl+Alt+T
      if (ctrl && alt && key === 't') {
        e.preventDefault()
        board.tidy()
        return
      }
      // Lock in place, as Miro, FigJam and Excalidraw: Ctrl+Shift+L
      if (ctrl && e.shiftKey && key === 'l') {
        e.preventDefault()
        if (!picked.length) return board.toast('Select a card first')
        board.setLocked(
          picked.map(n => n.id),
          !picked.every(n => n.data.locked),
        )
        return
      }
      // Duplicate, as Figma and Miro: Ctrl+D copies the selected cards beside them (a sticky's contents, a table's rows…)
      if (ctrl && !alt && !e.shiftKey && key === 'd' && picked.length) {
        e.preventDefault()
        void board.duplicateCards(picked.map(n => n.id))
        return
      }
      if (e.key === 'Escape' && picked.length) rf.setNodes(ns => ns.map(n => (n.selected ? { ...n, selected: false } : n)))
      // Enter on a button that has the focus (a tour card's Play, reached with Tab) presses that button, even with a
      // note selected
      if (e.key === 'Enter' && e.target instanceof Element && e.target.closest('button, a[href], [role="button"], [role="switch"], [role="checkbox"], [role="menuitem"], summary')) return
      // A selected note takes what's typed (Enter just puts the cursor in it), so typing meant for a note never
      // sets off the board's keys
      if (one?.type === 'note' && !ctrl && !alt && (e.key === 'Enter' || (e.key.length === 1 && e.key !== ' '))) {
        if (e.key === 'Enter') e.preventDefault()
        emit('note-focus', { id: one.id })
        return
      }
      // the same for a card with a text box (Today's "Add a task", Later's "Add a link", Snippets' paste box): the
      // box takes the cursor during this keydown, so the key lands in it
      if (one && !ctrl && !alt && (e.key === 'Enter' || (e.key.length === 1 && e.key !== ' '))) {
        const box = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(one.id)}"] [data-typeto]`)
        if (box && box.offsetParent) {
          if (e.key === 'Enter') e.preventDefault()
          box.focus()
          return
        }
      }
      // F2 names a note, as in Explorer
      if (e.key === 'F2' && (one?.type === 'note' || one?.type === 'table' || one?.type === 'section' || one?.type === 'item')) {
        e.preventDefault()
        emit('note-rename', { id: one.id })
        return
      }
      if (e.key === ' ' && one && (one.type === 'item' || one.type === 'note')) {
        e.preventDefault()
        board.expand({ type: one.type, ref: one.data.ref })
      }
      // two picked: side by side
      if (e.key === ' ' && picked.length === 2) {
        e.preventDefault()
        board.compareCards(picked.map(n => n.id))
      }
      // more: the first of them, and ← → go through the rest (Reader.tsx)
      if (e.key === ' ' && picked.length > 2) {
        const first = readingOrder(picked.filter(opensFull).map(n => ({ ...boxOf(n), id: n.id, n })))[0]?.n
        if (first) {
          e.preventDefault()
          board.expand({ type: first.type as Shown['type'], ref: first.data.ref })
        }
      }
      // Alt+1 to 9: that space
      if (alt && !ctrl && /^[1-9]$/.test(digit)) {
        const to = board.spaces[Number(digit) - 1]
        if (to) {
          e.preventDefault()
          board.switchSpace(to.id)
        }
        return
      }
      // Single keys (see KeysDialog): only bare keys, so Ctrl/Alt combinations stay the browser's and Windows'.
      // A capital letter is typing that missed its box, never a shortcut.
      if (ctrl || alt || e.repeat || (e.shiftKey && /^[a-z]$/.test(key))) return
      // single-letter shortcuts can be turned off in Settings (the list, ?, still opens)
      if (!board.prefs.singleKeys && e.key !== '?') return
      const run: Record<string, () => void> = {
        // under the mouse when it's on the board, and the view stays where it is; else the middle of the screen
        n: () => {
          const at = pointerAt()
          return board.newSticky('', at ? { at } : {})
        },
        l: () => board.addCard('later', 'later'),
        // one card selected: its comments, ready to type; none: Snippets
        // (a selected note takes what's typed, above: C there is a c in the note)
        c: () => (one && !isSection(one) ? emit('comments-open', { id: one.id, focus: true }) : board.addCard('snippets', 'snippets')),
        o: () => board.prefs.extras.outputs && board.setOutputsOpen(true),
        p: () => board.setPinnedOpen(!board.pinnedOpen),
        q: () => board.setPinnedOpen(!board.pinnedOpen),
        // (while drawing, T is the Text tool)
        t: () => (board.drawing ? emit('draw-tool', 'text') : board.addCard('tasks', 'today')),
        // the journal card, back on today (it's moved, not doubled, if it was on an earlier day)
        j: () =>
          board.prefs.extras.journal &&
          post<{ path: string }>('/api/notes/new', { kind: 'journal' }).then(r => {
            const card = rf.getNodes().find(n => n.type === 'note' && dayOf(n.data.ref))
            if (card && card.data.ref !== r.path) board.retarget(card.id, r.path, true)
            else board.addCard('note', r.path)
          }, err => board.toast(err.message)),
        '0': () => (viewJump(), fitEverything(rf, board.drawings, board.space)),
        f: () => {
          // every selected card (a sticky note rolls up into its strip); all fold, unless they all are already
          const cards = picked.filter(n => !isSection(n))
          // only sections picked: they fold to their bars (or open), all of them unless they all are
          const sections = picked.filter(isSection)
          if (!cards.length && sections.length) {
            const f = !sections.every(n => n.data.folded)
            for (const s of sections) board.foldSection(s.id, f)
            return
          }
          if (!cards.length) return board.toast('Select a card first, then F folds it')
          const fold = !cards.every(n => n.data.folded)
          const ids = new Set(cards.map(n => n.id))
          board.remember()
          rf.setNodes(ns => ns.map(n => (ids.has(n.id) ? foldNode(n, fold) : n)))
          board.persist()
        },
        ',': () => board.setSettingsOpen(true),
        // spaces: the one before, the one after, the list
        '[': () => {
          const i = board.spaces.findIndex(x => x.id === board.space)
          if (i > 0) board.switchSpace(board.spaces[i - 1].id)
        },
        ']': () => {
          const i = board.spaces.findIndex(x => x.id === board.space)
          if (i < board.spaces.length - 1) board.switchSpace(board.spaces[i + 1].id)
        },
        s: () => emit('spaces-open'),
        // the Dictionary (an extra, when it's on)
        d: () => board.prefs.extras.dictionary && openDictionary(),
        // hide the selected cards' contents (sharing the screen), or show them again
        h: () => {
          if (!picked.length) return board.toast('Select a card first, then H hides its contents')
          board.setVeiled(
            picked.map(n => n.id),
            !picked.every(n => n.data.veiled),
          )
        },
        // draw on the board (it moves and hides nothing)
        b: () => board.setDrawing(!board.drawing),
        '?': () => board.setKeysOpen(true),
      }
      const fn = run[e.key.toLowerCase()] ?? (digit === '0' ? run['0'] : undefined)
      if (fn) {
        e.preventDefault()
        fn()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [board, rf])

  // a file's contents sent to be kept (a copy, under its own name)
  const dropFile = (f: File) =>
    new Promise<string>((ok, fail) => {
      if (f.size > 25 * 1024 * 1024) return fail(new Error(`${f.name} is over 25 MB: add it with Send to or its path instead`))
      const r = new FileReader()
      r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''))
      r.onerror = () => fail(new Error(`Couldn't read ${f.name}`))
      r.readAsDataURL(f)
    }).then(data => post<ShownEntry>('/api/shown/file', { data, name: f.name }))
  // Something dragged out of a list (Quick access, Later, Outputs, a folder card) becomes a card where it's dropped;
  // so does a link dragged in from the browser
  const outside = (e: React.DragEvent) => e.dataTransfer.types.includes('text/uri-list') && !e.dataTransfer.types.includes('Files')
  const onDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes(QUICK_DRAG) && !outside(e) && !e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes('text/plain')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const onDrop = (e: React.DragEvent) => {
    const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    // images dropped from Explorer or another app: each a card, side by side (other files: the browser gives their
    // contents, not where they are, so Send to or Choose files is the way for those)
    const files = [...e.dataTransfer.files]
    if (files.length) {
      e.preventDefault()
      // other files: a copy kept by Cockpit (the browser gives their contents, not where they are), each a card
      // (a dozen to a stack, the next stack beside it)
      const most = 60
      if (files.length > most) board.toast(`The first ${most} of ${files.length} files are on the board. Drop the rest next`)
      files.slice(0, most).forEach((f, i) => {
        const spot = { at: { x: at.x + (i % 12) * 40 + Math.floor(i / 12) * 420, y: at.y + (i % 12) * 40 } }
        if (f.type.startsWith('image/')) return void board.showImage(f, spot)
        void dropFile(f).then(
          entry => {
            board.addCard('item', entry.id, spot)
            if (i === 0 && files.length <= most) board.toast(`Kept a copy of ${f.name}`, { label: 'Why a copy?', run: () => board.toast(`A dropped file comes without where it lives. To keep it linked to the original, use Send to, then Cockpit in ${fileManager}, or paste its path`) })
          },
          (err: Error) => board.toast(err.message),
        )
      })
      return
    }
    // words dragged in (from a page, a document, another app): a sticky note with them where they're let go
    const words = e.dataTransfer.types.includes('text/uri-list') ? '' : e.dataTransfer.getData('text/plain').trim()
    // (not words moved inside a note or a box, which take them themselves)
    const intoText = e.defaultPrevented || (e.target as HTMLElement).closest?.('.cm-editor, input, textarea, [contenteditable="true"]')
    if (words && !intoText && !e.dataTransfer.types.includes(QUICK_DRAG)) {
      e.preventDefault()
      placeText(e.dataTransfer.getData('text/plain'), at, { dropped: true })
      return
    }
    const raw = e.dataTransfer.getData(QUICK_DRAG)
    if (raw) {
      e.preventDefault()
      try {
        board.putOnBoard(JSON.parse(raw), at)
      } catch {
        // not ours
      }
      return
    }
    const url = e.dataTransfer.getData('text/uri-list').split(/\r?\n/).find(l => /^https?:\/\//i.test(l.trim()))
    if (url) {
      e.preventDefault()
      board.showItem({ url: url.trim() }, { at })
    }
  }

  // right-click on empty board: what applies to the whole board
  // where it was opened stays after it closes: the menu fades out where it was, not at the top-left corner its
  // anchor would jump back to (it flashed there for a moment)
  // (section: the one right-clicked inside, if any: its menu comes first)
  // right-click on a drawing: its menu, acting on the drawings picked
  const [drawMenu, setDrawMenu] = useState<{ x: number; y: number } | null>(null)
  const [drawOpen, setDrawOpen] = useState(false)
  const [paneMenu, setPaneMenu] = useState<{ x: number; y: number; at: { x: number; y: number }; section?: string } | null>(null)
  const [paneOpen, setPaneOpen] = useState(false)
  // right-clicked inside a section: its own menu first, and only what can go there from the board's (the board-wide
  // items are a right-click outside any section away)
  const inSection = paneMenu?.section ? rf.getNode(paneMenu.section) : undefined
  // the cards on this space that fold (sticky notes fold one at a time, with their own button or F, not all at once;
  // cards in other spaces or tucked away are left as they are)
  const foldable = nodes.filter(n => !n.hidden && !isSticky(n.type, n.data.ref) && !isSection(n))
  const foldAll = (fold: boolean) => {
    if (fold) track('board.foldall')
    const ids = new Set(foldable.filter(n => !!n.data.folded !== fold).map(n => n.id))
    board.remember()
    rf.setNodes(ns => ns.map(n => (ids.has(n.id) ? foldNode(n, fold) : n)))
    board.persist()
  }
  const hasDrawings = board.drawings.some(d => d.space === board.space)
  const onlyStickies = nodes.some(n => !n.hidden) && !foldable.length
  const fitAll = () => fitEverything(rf, board.drawings, board.space)

  return (
    <div className="board" onDragOver={onDragOver} onDrop={onDrop} onContextMenuCapture={throughDot('menu')} onDoubleClickCapture={throughDot('label')}>
      <DropdownMenu open={arrowOpen} onOpenChange={open => !open && setArrowOpen(false)} modal={false}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden data-anchor="arrow" className="pointer-events-none fixed size-px" style={{ left: arrowMenu?.x ?? 0, top: arrowMenu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        {arrowMenu && (
          <DropdownMenuContent align="start" className="min-w-56" aria-label="Arrow">
            <DropdownMenuItem onSelect={() => setTimeout(() => emit('arrow-label', { id: arrowMenu.id }), 60)}>
              <Tag strokeWidth={1.75} />
              {arrowMenu.data.label ? 'Change the label' : 'Add a label'}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => board.setLink(arrowMenu.id, 'reverse')}>
              <ArrowLeftRight strokeWidth={1.75} />
              Point the other way
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <MoveRight strokeWidth={1.75} />
                Arrowheads
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-44">
                {/* (no choice made yet is one end: the arrow points to where it was dragged) */}
                {([['One end', undefined, MoveRight], ['Both ends', 'both', ArrowLeftRight], ['None', 'none', Minus]] as const).map(([label, heads, Icon]) => (
                  <DropdownMenuItem key={label} onSelect={() => board.setLink(arrowMenu.id, { heads })}>
                    <Icon strokeWidth={1.75} />
                    {label}
                    {arrowMenu.data.heads === heads && <Check className="ml-auto" strokeWidth={2} />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem onSelect={() => board.setLink(arrowMenu.id, { dash: !arrowMenu.data.dash })}>
              <Spline strokeWidth={1.75} />
              {arrowMenu.data.dash ? 'Solid line' : 'Dashed line'}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => board.removeLink(arrowMenu.id)}>
              <Trash2 strokeWidth={1.75} />
              Remove the arrow
              <DropdownMenuShortcut>Del</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        )}
      </DropdownMenu>
      <DropdownMenu open={drawOpen} onOpenChange={open => !open && setDrawOpen(false)} modal={false}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden data-anchor="drawing" className="pointer-events-none fixed size-px" style={{ left: drawMenu?.x ?? 0, top: drawMenu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        {drawOpen && <DrawingMenu />}
      </DropdownMenu>
      <DropdownMenu open={paneOpen} onOpenChange={open => !open && setPaneOpen(false)} modal={false}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden data-anchor="board" className="pointer-events-none fixed size-px" style={{ left: paneMenu?.x ?? 0, top: paneMenu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-64">
          {inSection && (
            <>
              <DropdownMenuLabel className="pane-section-label">
                <SquareDashed className="size-3.5" strokeWidth={2} />
                <span className="truncate">{inSection.data.title || 'Group'}</span>
              </DropdownMenuLabel>
              <SectionMenuItems id={inSection.id} Item={DropdownMenuItem} Separator={DropdownMenuSeparator} Sub={DropdownMenuSub} SubTrigger={DropdownMenuSubTrigger} SubContent={DropdownMenuSubContent} />
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={() => paneMenu && board.newSticky('', { at: paneMenu.at })}>
            <StickyNote strokeWidth={1.75} />
            Sticky note here
            <DropdownMenuShortcut>N</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => paneMenu && board.addSection({ at: paneMenu.at })}>
            <SquareDashed strokeWidth={1.75} />
            Group here
            <DropdownMenuShortcut>{shortcut('Ctrl Alt G')}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => board.setPalette(true)}>
            <Plus strokeWidth={1.75} />
            Add or find…
            <DropdownMenuShortcut>{shortcut('Ctrl K')}</DropdownMenuShortcut>
          </DropdownMenuItem>
          {!inSection && (
            <>
          <DropdownMenuSeparator />
          {/* (while Focus is on these do nothing: its bar brings everything back first) */}
          {!board.focusing && (
            <>
              <DropdownMenuItem disabled={!foldable.some(n => !n.data.folded)} onSelect={() => foldAll(true)}>
                <ChevronsDownUp strokeWidth={1.75} />
                {onlyStickies ? 'Fold all cards (not sticky notes)' : 'Fold all cards'}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!foldable.some(n => n.data.folded)} onSelect={() => foldAll(false)}>
                <ChevronsUpDown strokeWidth={1.75} />
                Unfold all cards
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!nodes.length} onSelect={() => board.tidy()}>
                <LayoutGrid strokeWidth={1.75} />
                Tidy
                <DropdownMenuShortcut>{shortcut('Ctrl Alt T')}</DropdownMenuShortcut>
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem disabled={!nodes.length} onSelect={fitAll}>
            <Maximize strokeWidth={1.75} />
            Show everything
            <DropdownMenuShortcut>0</DropdownMenuShortcut>
          </DropdownMenuItem>
          {!board.focusing && (
            <DropdownMenuItem disabled={!nodes.length} onSelect={() => board.bringTogether()}>
              <Shrink strokeWidth={1.75} />
              Bring cards together
            </DropdownMenuItem>
          )}
          {!board.focusing && (
            <DropdownMenuItem disabled={!nodes.length} onSelect={() => board.makeTour()}>
              <Presentation strokeWidth={1.75} />
              Make a tour of this board
            </DropdownMenuItem>
          )}
          {hasDrawings && (
            <DropdownMenuItem onSelect={() => board.clearDrawings()}>
              <Eraser strokeWidth={1.75} />
              Clear the drawings on this board
            </DropdownMenuItem>
          )}
            </>
          )}
          {!inSection && (
            <>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!board.canUndo()} onSelect={() => board.undo()}>
            <Undo2 strokeWidth={1.75} />
            Undo
            <DropdownMenuShortcut>{shortcut('Ctrl Z')}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!board.canRedo()} onSelect={() => board.redo()}>
            <Redo2 strokeWidth={1.75} />
            Redo
            <DropdownMenuShortcut>{shortcut('Ctrl Y')}</DropdownMenuShortcut>
          </DropdownMenuItem>
            </>
          )}
          {!inSection && (
            <>
          <DropdownMenuSeparator />
          {/* (each of these is also on the Dock or a corner button) */}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Ellipsis strokeWidth={1.75} />
              More
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-52">
              <DropdownMenuItem onSelect={() => board.setKeysOpen(true)}>
                <Keyboard strokeWidth={1.75} />
                Keyboard shortcuts
                <DropdownMenuShortcut>?</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => board.openChangelog()}>
                <Sparkles strokeWidth={1.75} />
                What's new
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => board.setSettingsOpen(true)}>
                <Settings2 strokeWidth={1.75} />
                Settings
                <DropdownMenuShortcut>,</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={board.sendFeedback}>
                <MessageSquare strokeWidth={1.75} />
                Send feedback
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ReactFlow<CardNode, LinkEdge>
        // while Focus is on, the sections stay behind, faded (their cards are in the column on the left)
        className={board.focusing ? 'is-focusing' : undefined}
        nodes={drawn}
        onNodesChange={onChange}
        nodeTypes={nodeTypes}
        edges={edges}
        onEdgesChange={onEdgeChange}
        edgeTypes={edgeTypes}
        // an arrow: drag from the dot on any side of a card to another card; let go on empty board for a new shape
        // there, with the arrow to it
        connectionMode={ConnectionMode.Loose}
        connectionRadius={36}
        onConnect={c => c.source && c.target && board.addLink(c.source, c.target)}
        onConnectEnd={(e, state) => {
          if (state.isValid || !state.fromNode) return
          const p = 'changedTouches' in e ? e.changedTouches[0] : e
          const from = state.fromNode.id
          // let go anywhere on a card (not only near one of its dots): the arrow goes to that card
          const over = (document.elementFromPoint(p.clientX, p.clientY)?.closest('.react-flow__node') as HTMLElement | null)?.dataset.id
          if (over) return void (over !== from && board.addLink(from, over))
          // let go on empty board: the next shape in the chart, ready to type, as in a whiteboard. From a shape, one like
          // it (its kind, fill and size); from any other card, an outline box
          const at = rf.screenToFlowPosition({ x: p.clientX, y: p.clientY })
          const src = state.fromNode
          const was = src.type === 'shape' ? (src.data as CardData).shape : undefined
          const w = was ? (src.width ?? src.measured?.width ?? 200) : 200
          const h = was ? (src.height ?? src.measured?.height ?? 100) : 100
          const like: Partial<ShapeData> = was && was.kind !== 'text' ? { kind: was.kind, color: was.color, hollow: was.hollow, outline: was.outline, size: was.size, align: was.align } : { hollow: true }
          for (const k of Object.keys(like) as (keyof ShapeData)[]) if (like[k] === undefined) delete like[k]
          board.addLink(from, board.addShape({ x: at.x - w / 2, y: at.y - h / 2, w, h }, like))
        }}
        onEdgeDoubleClick={(_e, edge) => emit('arrow-label', { id: edge.id })}
        onEdgeContextMenu={(e, edge) => {
          e.preventDefault()
          openArrowMenu(e.clientX, e.clientY, edge.id)
        }}
        // a click on a dot doesn't start an arrow (only a drag does): it may be on top of an arrow's end
        connectOnClick={false}
        defaultViewport={initial.viewport ?? { x: 0, y: 0, zoom: 1 }}
        fitView={!initial.viewport && nodes.some(n => !n.hidden)}
        fitViewOptions={{ maxZoom: 1, padding: CLEAR_OF_CONTROLS }}
        minZoom={0.15}
        nodeExtent={BOARD_EXTENT}
        translateExtent={VIEW_EXTENT}
        maxZoom={2}
        panOnScroll
        zoomOnScroll={false}
        zoomOnPinch={false}
        zoomActivationKeyCode={null}
        // as FigJam: dragging on empty board selects (a box), scrolling moves around, and so does dragging with the
        // middle button or with Space held; Shift or Ctrl adds a card to the selection
        panOnDrag={[1]}
        selectionOnDrag
        // (the board stays put while a box is dragged out: near an edge it slid by itself, starting and stopping as the
        // pointer came and went, and the cards shook under the box)
        autoPanOnSelection={false}
        selectionMode={SelectionMode.Partial}
        multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
        // a Mac's delete key is Backspace (its Delete is fn+delete)
        deleteKeyCode={mac ? ['Delete', 'Backspace'] : ['Delete']}
        onMoveEnd={() => board.persist()}
        onNodeDragStart={(e, node, dragged) => {
          // Alt+drag, as Figma: a copy stays where it was, and what's dragged moves on
          if (e.altKey && !('getModifierState' in e && e.getModifierState('AltGraph'))) void board.duplicateCards(dragged.map(n => n.id), { inPlace: true })
          board.remember()
          startCarrying(dragged)
          // (with Alt the drawings stay, with the copy)
          drawnAlong.current = drawnPicked.current.length && !e.altKey ? { ids: drawnPicked.current, card: node.id, from: { ...node.position }, x: 0, y: 0 } : null
          dropping.current = { from: isSection(node) ? undefined : sectionOf(node, rf.getNodes())?.id, over: undefined }
          // the group each dragged group was in before (a group dropped into another is said, with a way out)
          const all = rf.getNodes() as CardNode[]
          groupsWere.current = new Map(dragged.filter(isSection).map(n => [n.id, sectionOf(n, all.filter(x => x.id !== n.id))?.id]))
        }}
        // a card dragged over a section it isn't in yet: the section lights up (it joins it there)
        onNodeDrag={(_e, node, dragged) => {
          takeDrawingsAlong(node.position)
          const d = dropping.current
          if (!d || dragged.some(isSection)) return
          const moving = new Set(dragged.map(n => n.id))
          const s = sectionOf(node, rf.getNodes().filter(n => !moving.has(n.id)))?.id
          const over = s && s !== d.from ? s : undefined
          if (over !== d.over) emit('section-drop', { id: (d.over = over) ?? null })
        }}
        // (after the last move, which carries what's in a section to where it's let go); a card let go half out of
        // a section, or newly in one, has it grow to hold it
        onNodeDragStop={(_e, _node, dragged) => {
          const joined = dropping.current?.over
          if (joined) emit('section-drop', { id: null })
          dropping.current = null
          setTimeout(() => {
            // (to where the card really came to rest)
            takeDrawingsAlong(rf.getNode(drawnAlong.current?.card ?? '')?.position)
            drawnAlong.current = null
            carrying.current = null
            const cards = dragged.filter(n => !isSection(n)).map(n => n.id)
            // dropped into a section on top of what's in it: it moves beside the nearest card there, lined up
            const s = joined && rf.getNode(joined)
            let moved: Record<string, XYPosition> | undefined
            if (s && cards.length === 1) {
              const me = rf.getNode(cards[0])
              const others = contentsOf(s, rf.getNodes()).filter(n => n.id !== cards[0] && !isSection(n))
              // (its pinned caption counted: the spot is for the card and its caption together)
              const foot = me && withRoom({ ...me.position, w: me.measured?.width ?? me.width ?? 300, h: me.measured?.height ?? me.height ?? 280 }, me)
              const spot = foot && besideSpot(foot, foot, others)
              const to = me && spot ? fromFootprint(spot, me) : undefined
              if (to) {
                rf.setNodes(ns => ns.map(n => (n.id === cards[0] ? { ...n, position: to } : n)))
                moved = { [cards[0]]: to }
              }
            }
            // (told where it went: the nodes may not have it yet when this runs, and WebKit is often that quick)
            setTimeout(() => board.growAround(cards, joined && cards.length === 1 ? joined : undefined, moved), 0)
            // a group let go inside another it wasn't in: said, with Take it out (18 Dec: he put a group in another by
            // mistake and had to ask Claude to undo it)
            const was = groupsWere.current
            groupsWere.current = new Map()
            const moving = new Set(dragged.map(n => n.id))
            for (const g of dragged.filter(isSection)) {
              const all = rf.getNodes() as CardNode[]
              const me = all.find(n => n.id === g.id)
              const outer = me && sectionOf(me, all.filter(n => !moving.has(n.id)))
              if (!me || !outer || outer.id === was.get(g.id)) continue
              const name = (n: CardNode) => String(n.data.title || 'the group')
              board.toast(`"${name(me)}" is now inside "${name(outer)}"`, {
                label: 'Take it out',
                run: () => board.takeOutOf(g.id, outer.id),
              })
              break
            }
          }, 0)
        }}
        // the Delete key only (cards taken off in code are kept for Undo where that happens)
        // A group goes with what's in it (as its menu's "Remove it and the cards in it"): a group taken off alone left
        // its cards lying loose. Locked cards stay.
        onBeforeDelete={async ({ nodes, edges }) => {
          if (!nodes.length) {
            if (edges.length) board.remember()
            return true
          }
          const ids = new Set(nodes.map(n => n.id))
          const all = [...(nodes as CardNode[])]
          const staying = new Set(rf.getNodes().filter(n => n.selected && !n.hidden && n.data.locked).map(n => n.id))
          for (const n of nodes as CardNode[]) {
            if (!isSection(n)) continue
            for (const m of board.groupPackage(n.id)) {
              if (m.data.locked) staying.add(m.id)
              if (ids.has(m.id) || m.deletable === false || m.data.locked) continue
              ids.add(m.id)
              all.push(m)
            }
          }
          // the drawings picked with them (Ctrl+A) go too, in the same Undo
          const drawn = drawnPicked.current
          board.removing(all, { drawings: drawn.length, locked: staying.size })
          if (drawn.length) board.eraseDrawings(drawn, true)
          if (all.length === nodes.length) return true
          const gone = (rf.getEdges() as LinkEdge[]).filter(e => ids.has(e.source) || ids.has(e.target))
          return { nodes: all, edges: [...new Map([...edges, ...gone].map(e => [e.id, e])).values()] }
        }}
        onPaneClick={() => rf.setNodes(ns => ns.map(n => (n.selected ? { ...n, selected: false } : n)))}
        onPaneContextMenu={e => {
          e.preventDefault()
          const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
          // on a drawing's line: the drawing's menu (it's picked first, unless it is picked already)
          const drawing = drawingAt(board.drawings, board.space, [at.x, at.y], rf.getZoom())
          if (drawing) {
            track('board.drawmenu')
            // (its menu is for the drawings: cards picked with them are let go)
            board.pickDrawings(board.pickedDrawings.includes(drawing.id) ? board.pickedDrawings : [drawing.id])
            setDrawMenu({ x: e.clientX, y: e.clientY })
            setDrawOpen(true)
            return
          }
          track('board.menu')
          // inside a section (the smallest one there, on this space): its menu, then what can go there. Not while
          // Focus is on: the sections are faded out then, so this is just the board
          const section = board.focusing ? undefined : rf
            .getNodes()
            .filter(n => isSection(n) && !n.hidden && !n.data.folded)
            .map(n => ({ n, w: n.measured?.width ?? n.width ?? 0, h: n.measured?.height ?? n.height ?? 0 }))
            .filter(({ n, w, h }) => at.x > n.position.x && at.x < n.position.x + w && at.y > n.position.y && at.y < n.position.y + h)
            .sort((a, b) => a.w * a.h - b.w * b.h)[0]?.n.id
          setPaneMenu({ x: e.clientX, y: e.clientY, at, ...(section ? { section } : {}) })
          setPaneOpen(true)
        }}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.8} color="var(--dots)" />
        <AgentFrames />
        <ChatCardMaker />
        <Drawings />
        <Navigator />
        <OffView />
        <TourPlayer />
        <PendingCards />
      </ReactFlow>
      {emptySpace && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="grid justify-items-center gap-3 text-center">
            <p className="text-[15px] text-foreground/80">{'An empty board'}</p>
            <p className="max-w-[360px] text-[13.5px] leading-relaxed text-muted-foreground">
              Paste a link anywhere, press <Kbd>N</Kbd> for a sticky note, or <KeyCaps keys={['Ctrl', 'K']} /> for anything else. Or start with:
            </p>
            {/* starter boards: a few ready cards, all yours to change */}
            <div className="starters pointer-events-auto" role="group" aria-label="Start with">
              {STARTERS.map(st => (
                <button
                  key={st.id}
                  type="button"
                  className="starter"
                  onClick={() => {
                    track(`starter.${st.id}`)
                    void startWith(board, !!prefs.extras.tables, st.id, rf.screenToFlowPosition({ x: innerWidth / 2, y: innerHeight / 2 }))
                  }}
                >
                  <b>{st.title}</b>
                  <span>{st.what}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** The menu of the drawings picked: one colour for them all, a section from what a loop holds, write a text again, copy,
 * duplicate, take off. */
function DrawingMenu() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const chosen = board.drawings.filter(d => board.pickedDrawings.includes(d.id))
  if (!chosen.length) return null
  const ids = chosen.map(d => d.id)
  const one = chosen.length === 1 ? chosen[0] : null
  // a loop or box with cards inside, as the loop is judged closed at this zoom
  const held = one ? board.cardsIn(one, rf.getZoom()) : []
  const colour = chosen.every(d => d.color === chosen[0].color) ? chosen[0].color : null
  return (
    <DropdownMenuContent align="start" className="min-w-56" aria-label="Drawing">
      <div className="sticky-swatches" role="group" aria-label="Colour">
        {DRAW_COLORS.map(c => (
          <Tip label={DRAW_NAMES[c]} key={c}><DropdownMenuItem aria-label={DRAW_NAMES[c]} className={cn('sticky-swatch', colour === c && 'is-on')} style={{ background: inkOf(c) }} onSelect={() => board.recolorDrawings(ids, c)} /></Tip>
        ))}
      </div>
      {(held.length > 0 || one?.kind === 'text' || (one?.kind === 'box' && !held.length)) && <DropdownMenuSeparator />}
      {one?.kind === 'box' && !held.length && (
        <DropdownMenuItem onSelect={() => toShape(board, one.id)}>
          <Shapes strokeWidth={1.75} />
          Make it a shape
        </DropdownMenuItem>
      )}
      {held.length > 0 && (
        <DropdownMenuItem onSelect={() => board.drawingToSection(one!.id)}>
          <SquareDashed strokeWidth={1.75} />
          Make a group of {held.length === 1 ? 'the card' : `the ${held.length} cards`} in it
        </DropdownMenuItem>
      )}
      {one?.kind === 'text' && one.at && (
        // (once the menu has closed: it would take the focus back from the text box)
        <DropdownMenuItem onSelect={() => setTimeout(() => openTextEdit({ id: one.id, at: one.at!, color: one.color, text: one.text ?? '' }), 60)}>
          <Type strokeWidth={1.75} />
          Edit the text
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => board.duplicateDrawings(ids)}>
        <CopyPlus strokeWidth={1.75} />
        Duplicate
        <DropdownMenuShortcut>{shortcut('Ctrl D')}</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() =>
          void copyDrawings(chosen).then(
            () => board.toast('Copied the drawing'),
            (err: Error) => board.toast(err.message),
          )
        }
      >
        <ImageDown strokeWidth={1.75} />
        Copy as a picture
        <DropdownMenuShortcut>{shortcut('Ctrl C')}</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => board.eraseDrawings(ids)}>
        <Trash2 strokeWidth={1.75} />
        {chosen.length === 1 ? 'Remove' : `Remove these ${chosen.length}`}
        <DropdownMenuShortcut>Del</DropdownMenuShortcut>
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}

/** A dock button; `hint`, a plain sentence under the name, says what a place to keep things is for (five of them,
 * Quick access, Later, Snippets, Outputs and the + box, read alike by name alone). */
/** The third time a dock button is clicked with the mouse, once: "Next time, press N" (a key saves the trip). */
const HINT_KEY = 'cockpit.keyHints'
function hintKey(label: string, key: string, say: (t: string) => void) {
  // (quiet in the browser tests, whose clicks would trip it, unless a test asks for it)
  if (navigator.webdriver && !(window as { __keyHints?: boolean }).__keyHints) return
  try {
    const seen = JSON.parse(localStorage.getItem(HINT_KEY) || '{}') as Record<string, number>
    if (seen[label] === -1) return
    const n = (seen[label] || 0) + 1
    seen[label] = n >= 3 ? -1 : n
    localStorage.setItem(HINT_KEY, JSON.stringify(seen))
    if (n >= 3) setTimeout(() => say(`Next time, press ${key} for ${label.split(':')[0].toLowerCase()}`), 600)
  } catch {}
}

function DockButton({ label, shortcut, hint, onClick, children, active }: { label: string; shortcut?: string; hint?: string; onClick: () => void; children: React.ReactNode; active?: boolean }) {
  const board = useBoardActions()
  const singleKeys = useBoardData(d => d.prefs.singleKeys)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={e => {
            onClick()
            // (a mouse click, not Enter on the button; a single letter only while those keys are on)
            if (shortcut && e.detail > 0 && (singleKeys || shortcut.length > 1)) hintKey(label, shortcut, t => board.toast(t))
          }}
          className={cn(
            'relative grid size-9 place-items-center rounded-[10px] text-foreground/75 outline-none transition-[background-color,color,scale] duration-150 ease-(--ease-out) hover:bg-ink/[0.08] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.96]',
            active && 'bg-ink/[0.1] text-foreground',
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={10} className={cn(hint && 'max-w-64')}>
        {label}
        {shortcut && <span className="ml-2 opacity-60">{shortcut}</span>}
        {hint && <span className="mt-0.5 block font-normal opacity-75">{hint}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

/** Bottom right, as FigJam: zoom out and in (the tooltip says the zoom; Ctrl 0 goes back to 100%), and ? for the
 * keyboard shortcuts. */
function CornerTools() {
  const board = useBoard()
  const rf = useReactFlow()
  const scale = useStore(s => s.transform[2])
  const zoom = Math.round(scale * 100)
  // things pinned to cards (comment bubbles, captions) keep their size on screen at any zoom. The zoom goes in a rule
  // for just those, not on the page root: a variable on the root restyles every element on the page (19,500 on a
  // board of 130 cards, 400 ms) at each frame of a zoom or a glide to a new card
  useEffect(() => {
    let el = document.getElementById('board-zoom') as HTMLStyleElement | null
    if (!el) (el = document.createElement('style')), (el.id = 'board-zoom'), document.head.append(el)
    el.textContent = `.comment-bubble, .comment-preview, .caption-tab, .caption-panel { --board-zoom: ${scale}; }`
  }, [scale])
  const tool = (label: string, keys: string, onClick: () => void, children: React.ReactNode) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} onClick={onClick} className="corner-btn">
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={8}>
        {label}
        <span className="ml-2 opacity-60">{keys}</span>
      </TooltipContent>
    </Tooltip>
  )
  return (
    <div className="corner-tools">
      <Suspense fallback={null}>
        <AgentHud />
      </Suspense>
      <LinkMenu />
      <div className="corner-pill glass" role="group" aria-label={`Zoom, ${zoom}%`}>
        {tool(`Zoom out (${zoom}%)`, shortcut('Ctrl −'), () => rf.zoomOut({ duration: 200 }), <Minus className="size-[16px]" strokeWidth={1.75} />)}
        <span className="corner-sep" />
        {tool(`Zoom in (${zoom}%)`, shortcut('Ctrl +'), () => rf.zoomIn({ duration: 200 }), <Plus className="size-[16px]" strokeWidth={1.75} />)}
      </div>
      <div className="corner-pill corner-round glass">{tool('Keyboard shortcuts', '?', () => board.setKeysOpen(true), <span className="text-[15px] font-medium">?</span>)}</div>
    </div>
  )
}

function Dock() {
  const board = useBoard()
  const rf = useReactFlow()
  const later = laterCounts(board.items).todo
  const update = useData(() => get<UpdateStatus>('/api/update'), [board.settingsOpen], { refreshEvery: 3_600_000 })
  return (
    <nav className="dock glass" aria-label="Cockpit">
      <DockButton label="Add" shortcut={shortcut('Ctrl K')} onClick={() => board.setPalette(true)}>
        <Plus className="size-[18px]" strokeWidth={1.75} />
      </DockButton>
      <DockButton label="New sticky note" shortcut="N" onClick={() => board.newSticky()}>
        {/* a little sticky note that peeks up on hover (FigJam's toolbar does this) */}
        <span aria-hidden className={cn('dock-sticky', `paper-${board.prefs.stickyColor}`)} />
      </DockButton>
      <DockButton label="Quick access" shortcut="Q" hint="What you open again and again (a file, folder, site or note). Pin it here to open it in one click." onClick={() => board.setPinnedOpen(!board.pinnedOpen)} active={board.pinnedOpen}>
        <Pin className="size-[16px]" strokeWidth={1.75} />
      </DockButton>
      <DockButton label="Later" shortcut="L" hint="Links and things to read or check later, with how many are left." onClick={() => board.addCard('later', 'later')}>
        <Bookmark className="size-[16px]" strokeWidth={1.75} />
        {later > 0 && <span className="dock-dot">{later > 9 ? '9+' : later}</span>}
      </DockButton>
      <DockButton label="Snippets: things to copy" shortcut="C" hint="Text you copy again and again: a command, an address, a reply. A key or password is kept hidden." onClick={() => board.addCard('snippets', 'snippets')}>
        <ClipboardList className="size-[16px]" strokeWidth={1.75} />
      </DockButton>
      {/* what Claude Code chats made: an add-on (Settings > Add-ons), off until turned on */}
      {board.prefs.extras.outputs && (
        <DockButton label="Outputs" shortcut="O" hint="What your Claude Code chats made, newest first." onClick={() => board.setOutputsOpen(true)} active={board.outputsOpen}>
          <Inbox className="size-[17px]" strokeWidth={1.75} />
          {board.unseenOutputs > 0 && <span className="dock-dot">{board.unseenOutputs > 9 ? '9+' : board.unseenOutputs}</span>}
        </DockButton>
      )}
      <DockButton label="Draw" shortcut="B" onClick={() => board.setDrawing(!board.drawing)} active={board.drawing}>
        <PenLine className="size-[16px]" strokeWidth={1.75} />
      </DockButton>
      <span className="mx-0.5 h-5 w-px bg-ink/10" />
      <DockButton label="Show everything" shortcut="0" onClick={() => fitEverything(rf, board.drawings, board.space)}>
        <Maximize className="size-[16px]" strokeWidth={1.75} />
      </DockButton>
      {/* Tidy up was only in the right-click menu and a key few knew (Ctrl+Alt+T) */}
      <DockButton label="Tidy up: the loose cards in neat rows" shortcut={shortcut('Ctrl Alt T')} onClick={() => board.tidy()}>
        <LayoutGrid className="size-[16px]" strokeWidth={1.75} />
      </DockButton>
      {/* (cards far apart: packed close together, then shown whole) */}
      <DockButton label="Bring cards together" onClick={() => board.bringTogether()}>
        <Shrink className="size-[16px]" strokeWidth={1.75} />
      </DockButton>
      {/* a newer Cockpit downloaded ahead, quietly: one click restarts into it (as VS Code's and Chrome's) */}
      {update.data?.ready && !update.data.busy && (
        <Tip label={`Cockpit ${update.data.latest?.version} is downloaded. It restarts in about a minute, and your board stays as it is`}><button
          type="button"
          className="dock-update"
          onClick={() =>
            post('/api/update/apply').then(
              () => (dispatchEvent(new CustomEvent('cockpit:update-started')), board.toast(`Updating to Cockpit ${update.data?.latest?.version}: back in about a minute`)),
              (e: Error) => board.toast(e.message),
            )
          }
        >
          Restart to update
        </button></Tip>
      )}
      <DockButton label={update.data?.available ? `Settings: Cockpit ${update.data.latest?.version} is available` : 'Settings'} shortcut="," onClick={() => board.setSettingsOpen(true)}>
        <Settings2 className="size-[16px]" strokeWidth={1.75} />
        {update.data?.available && <span className="dock-dot is-plain" />}
      </DockButton>
    </nav>
  )
}

function OutputsSheet() {
  const board = useBoard()
  // what was new when the panel opened: kept for as long as it's open, so the "New" marks don't vanish at once
  const [since, setSince] = useState<Record<string, string | null>>({})
  useEffect(() => {
    if (!board.outputsOpen) {
      setSince({})
      return
    }
    // note each group's "new since" the first time it's seen while open (the list may still be loading)
    const missing = board.outputs.filter(g => !(g.id in since))
    if (!missing.length) return
    setSince(s => ({ ...s, ...Object.fromEntries(missing.map(g => [g.id, newSinceOf(g)])) }))
    const unseen = missing.filter(g => !g.seen)
    if (unseen.length) Promise.all(unseen.map(g => post(`/api/outputs/${g.id}`, { seen: true }))).then(board.reloadOutputs, () => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board.outputsOpen, board.outputs])
  // each chat folds; the newest is open, the others folded, unless opened or folded by hand (kept in this browser)
  const [folds, setFolds] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('cockpit.outputs.folds') || '{}') || {}
    } catch {
      return {}
    }
  })
  const isOpen = (id: string, n: number) => folds[id] ?? n === 0
  const toggle = (id: string, n: number) =>
    setFolds(f => {
      const next = { ...f, [id]: !(f[id] ?? n === 0) }
      try {
        const live = Object.fromEntries(Object.entries(next).filter(([k]) => board.outputs.some(g => g.id === k)))
        localStorage.setItem('cockpit.outputs.folds', JSON.stringify(live))
      } catch {}
      return next
    })
  const [filters, setFilters] = useState<Record<string, KindFilter>>({})
  // cleared ones leave the list at once (a click showed nothing until the list came back, so it got clicked again)
  const [gone, setGone] = useState<Set<string>>(() => new Set())
  const [clearing, setClearing] = useState(false)
  const shownGroups = board.outputs.filter(g => !gone.has(g.id))
  const clear = async (id: string) => {
    setGone(s => new Set([...s, id]))
    try {
      await post(`/api/outputs/${id}`, { hidden: true })
    } catch (err) {
      setGone(s => new Set([...s].filter(x => x !== id)))
      board.toast((err as Error).message)
    }
    board.reloadOutputs()
  }
  const clearAll = async () => {
    if (clearing) return
    setClearing(true)
    const ids = board.outputs.map(g => g.id)
    setGone(s => new Set([...s, ...ids]))
    try {
      const r = await post<{ cleared: number }>('/api/outputs/clear')
      board.toast(`Cleared ${r.cleared} ${r.cleared === 1 ? 'chat' : 'chats'} (archived, not deleted)`)
    } catch (err) {
      setGone(s => new Set([...s].filter(x => !ids.includes(x))))
      board.toast((err as Error).message)
    } finally {
      setClearing(false)
      board.reloadOutputs()
    }
  }
  return (
    <Sheet open={board.outputsOpen} onOpenChange={board.setOutputsOpen} modal={false}>
      <SheetContent side="right" className="glass-panel w-[min(460px,calc(100vw-24px))] gap-0 sm:max-w-none">
        <SheetHeader className="pb-2">
          <SheetTitle>Outputs</SheetTitle>
          <SheetDescription className="sr-only">What Claude made, one group per chat, newest turn on top.</SheetDescription>
          {(shownGroups.length > 0 || clearing) && (
            <Button size="sm" variant="ghost" className="absolute top-3.5 right-12 h-7 text-[12.5px] text-muted-foreground" onClick={clearAll} disabled={clearing} aria-busy={clearing}>
              {clearing ? 'Clearing…' : 'Clear all'}
            </Button>
          )}
        </SheetHeader>
        <div className="grid min-w-0 grid-cols-1 gap-3 overflow-x-hidden overflow-y-auto px-3 pb-6">
          {!shownGroups.length && !clearing && (
            <div className="grid gap-3 px-2">
              <p className="text-[13.5px] text-muted-foreground">Nothing here yet. Each Claude Code chat's files, links, drafts and commands arrive as its turns end.</p>
              <p className="text-[13px] text-muted-foreground">Nothing arriving? Check that Cockpit is connected to Claude Code.</p>
              <Button
                size="sm"
                variant="outline"
                className="justify-self-start"
                onClick={() => {
                  board.setOutputsOpen(false)
                  board.setSettingsOpen(true)
                  setTimeout(() => emit('settings-section', { section: 'claude' }), 0)
                }}
              >
                Settings → Agents
              </Button>
            </div>
          )}
          {shownGroups.map((g, n) => (
            <section key={g.id} className={cn('out-group min-w-0', !isOpen(g.id, n) && 'is-folded')}>
              <header className="group/head flex items-center gap-2 px-2 pb-1">
                <button type="button" className="out-fold" aria-expanded={isOpen(g.id, n)} onClick={() => toggle(g.id, n)}>
                  <ChevronRight className="out-fold-chev size-3.5 shrink-0 text-muted-foreground" strokeWidth={2} />
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-[13.5px] font-medium">{chatOf(g)}</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      {g.items.length} {g.items.length === 1 ? 'thing' : 'things'} · {ago(g.updatedAt || g.createdAt)}
                    </span>
                  </span>
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 text-[12.5px] text-muted-foreground"
                  onClick={() => {
                    board.addCard('outputs', g.id)
                    board.setOutputsOpen(false)
                  }}
                >
                  Put on board
                </Button>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Clear this chat's outputs"
                      onClick={() => clear(g.id)}
                      className="grid size-7 place-items-center rounded-md text-muted-foreground outline-none transition-[background-color,color,scale] duration-150 ease-(--ease-out) hover:bg-ink/[0.08] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.96]"
                    >
                      <X className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Clear</TooltipContent>
                </Tooltip>
              </header>
              {isOpen(g.id, n) && (
                <>
                  <KindChips group={g} value={filters[g.id] || 'all'} onChange={f => setFilters(m => ({ ...m, [g.id]: f }))} />
                  <OutputsList group={g} onView={() => board.setOutputsOpen(false)} newSince={since[g.id]} filter={filters[g.id] || 'all'} />
                </>
              )}
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** For screenshots and checks: ?expand=item:<id> or note:<path> opens the reader, ?palette opens the + box. */
function UrlState() {
  const board = useBoard()
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    const ex = q.get('expand')
    if (ex) {
      const [type, ...rest] = ex.split(':')
      if (type === 'item' || type === 'note') board.expand({ type, ref: rest.join(':') })
    }
    if (q.has('palette')) board.setPalette(true, q.get('palette') || '')
    if (q.has('outputs')) board.setOutputsOpen(true)
    if (q.has('pinned')) board.setPinnedOpen(true)
    // A launch of the installed app (its shortcut key, the Later jump-list entry, or the Share menu) reaches the
    // window that is already open instead of opening a second one: the app's launch queue hands it over.
    const handle = (target: URL) => {
      const p = target.searchParams
      // (a moment later: the board's cards must be in place before checking whether Later is already on it)
      if (p.has('later')) setTimeout(() => board.addCard('later', 'later'), 300)
      if (target.pathname === '/share') {
        const url = p.get('url') || ''
        const text = p.get('text') || ''
        const title = p.get('title') || ''
        if (url || text) setTimeout(() => board.saveLater({ url: url || undefined, text: url ? undefined : text, title: title || undefined }), 300)
      }
      // for checks: ?focus=<card id> focuses that card, ?tidy tidies
      if (p.get('focus')) setTimeout(() => board.enterFocus(p.get('focus') || undefined), 300)
      if (p.has('tidy')) setTimeout(() => board.tidy(), 300)
      // the link Claude gives after show (…/#/shown/<id>): that card, full screen
      const shownId = /^#\/shown\/([^/?#]+)/.exec(target.hash)?.[1]
      if (shownId) setTimeout(() => board.expand({ type: 'item', ref: decodeURIComponent(shownId) }), 300)
      if ((target.pathname !== '/' || target.search || target.hash) && !p.has('static')) history.replaceState(null, '', '/')
    }
    // (a link to a card followed in a window already open on the board)
    const onHash = () => location.hash.startsWith('#/shown/') && handle(new URL(location.href))
    addEventListener('hashchange', onHash)
    // this page's own address first; then later launches of the app, skipping the queue's copy of this one
    const first = location.href
    handle(new URL(first))
    let initial = true
    const lq = (window as any).launchQueue
    lq?.setConsumer?.((params: { targetURL?: string }) => {
      if (params.targetURL && !(initial && params.targetURL === first)) handle(new URL(params.targetURL))
      initial = false
    })
    return () => removeEventListener('hashchange', onHash)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

/** Two or more cards selected: what can be done with them together, in reach, so nobody needs to know a right-click
 * or a shortcut (or drag cards about one by one) to put them side by side, line them up or group them. */
function SelectionBar() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const key = useStore(s => s.nodes.filter(n => n.selected && !n.hidden && n.type !== 'section').map(n => n.id).join(','))
  const dragging = useStore(s => s.userSelectionActive || s.nodes.some(n => n.dragging))
  const ids = key ? key.split(',') : []
  if (ids.length < 2 || board.focusing || board.drawing || dragging) return null
  const fold = () => {
    const cards = ids.map(id => rf.getNode(id)).filter((n): n is CardNode => !!n)
    const f = !cards.every(n => n.data.folded)
    board.remember()
    rf.setNodes(ns => ns.map(n => (ids.includes(n.id) ? foldNode(n, f) : n)))
    board.persist()
  }
  const clear = () => {
    board.pickDrawings([])
    rf.setNodes(ns => ns.map(n => (n.selected ? { ...n, selected: false } : n)))
  }
  const drawn = board.pickedDrawings.length
  return (
    <div className="focus-bar select-bar glass whitespace-nowrap" role="toolbar" aria-label="The selected cards">
      <span className="text-muted-foreground">{ids.length} cards{drawn > 0 && `, ${drawn === 1 ? '1 drawing' : `${drawn} drawings`}`}</span>
      <Tip label="Side by side, the rest put aside (Esc or Bring everything back to return)"><button type="button" className="focus-bar-btn" onClick={() => board.enterFocus(ids)}>
        <Columns2 className="size-4" strokeWidth={1.75} /> Side by side
      </button></Tip>
      <Tip label="In a row where they are, tops lined up (stays)"><button type="button" className="focus-bar-btn" onClick={() => board.lineUp(ids)}>
        <AlignStartHorizontal className="size-4" strokeWidth={1.75} /> Line up
      </button></Tip>
      <Tip label="A group round them, to move and fold together (Ctrl+Alt+G)"><button type="button" className="focus-bar-btn" onClick={() => board.addSection({ around: ids })}>
        <SquareDashed className="size-4" strokeWidth={1.75} /> Group
      </button></Tip>
      <Tip label="A tour of them, in reading order, to present with Next: put them in order and give them words on its card"><button type="button" className="focus-bar-btn" onClick={() => board.makeTour(rf.getNodes().filter(n => n.selected && !n.hidden).map(n => n.id))}>
        <Presentation className="size-4" strokeWidth={1.75} /> Tour
      </button></Tip>
      <Tip label="Fold them to their title bars, or open them (F)"><button type="button" className="focus-bar-btn" onClick={fold}>
        <ChevronsDownUp className="size-4" strokeWidth={1.75} /> Fold
      </button></Tip>
      <Tip label="Clear the selection (Esc)"><button type="button" className="focus-bar-btn text-muted-foreground" onClick={clear} aria-label="Clear the selection">
        <X className="size-4" strokeWidth={1.75} />
      </button></Tip>
    </div>
  )
}

/** Asked once, a few minutes after Cockpit first opens: share anonymous usage counts, No or Yes. Nothing is sent
 * unless Yes. (Never shown in a build with no telemetry key; changeable in Settings, where "See
 * what's sent" shows the exact data.) */
function UsageAsk() {
  const board = useBoard()
  const [ask, setAsk] = useState(false)
  useEffect(() => {
    get<TelemetryStatus>('/api/telemetry').then(s => setAsk(s.ask), () => {})
  }, [])
  if (!ask || board.focusing) return null
  const choose = (choice: 'yes' | 'no') => {
    setAsk(false)
    post('/api/telemetry', { choice })
      .then(() => board.toast(choice === 'yes' ? 'Thanks. Settings > Privacy turns it off any time.' : 'Usage counts are off. Nothing will be sent.'))
      .catch((e: Error) => board.toast(e.message))
  }
  return (
    // (a region, not a dialog: it waits at the bottom while the board works as usual, its keys included)
    <div className="focus-bar glass whitespace-nowrap" role="region" aria-label="Anonymous usage counts">
      <span>Share anonymous usage counts? How often features are used and how often something fails. Never what's on your board.</span>
      <button type="button" className="focus-bar-btn text-muted-foreground" onClick={() => board.setSettingsOpen(true)}>
        What's sent
      </button>
      {/* (a plain question, No and Yes alike: nothing is sent unless Yes) */}
      <button type="button" className="focus-bar-btn bg-ink/10" onClick={() => choose('no')}>
        No
      </button>
      <button type="button" className="focus-bar-btn bg-ink/10" onClick={() => choose('yes')}>
        Yes
      </button>
    </div>
  )
}

function Toast() {
  const { toastText, toastAction } = useBoard()
  return (
    <div className={cn('toast glass', toastText && 'is-on', toastText && toastAction && 'has-action')} role="status" aria-live="polite">
      <span>{toastText}</span>
      {toastText && toastAction && (
        <button type="button" className="toast-btn" onClick={toastAction.run}>
          {toastAction.label}
        </button>
      )}
      {toastText && toastAction?.second && (
        <button type="button" className="toast-btn is-second" onClick={toastAction.second.run}>
          {toastAction.second.label}
        </button>
      )}
    </div>
  )
}

/**
 * An error the server didn't expect (it's in Cockpit's log, and a retry won't fix it): said with a way to hand it to
 * the person's own Claude, which can read the log and fix it with them. A moment after the error, so it's this toast
 * that stays, not the bare one the part that failed may show.
 */
function FailureToasts() {
  const board = useBoard()
  const latest = useRef(board)
  latest.current = board
  useEffect(
    () =>
      onFailure((error, where) => {
        setTimeout(() => {
          const b = latest.current
          // plain words first; what the server said is behind Details (it was the whole message: "…answered 500…")
          b.toast('Something went wrong. Copy the error for your agent, and it can help you fix it.', {
            label: 'Copy for your agent',
            ms: 9000,
            run: () => void b.copy(forClaude(error, `Cockpit's board (${where})`), 'Copied. Paste it to your agent'),
            second: { label: 'Details', run: () => b.toast(`${error} (${where})`, { label: 'Copy', ms: 12000, run: () => void b.copy(`${error} (${where})`, 'Copied') }) },
          })
        }, 80)
      }),
    [],
  )
  return null
}

/**
 * Unseen things on the installed app's taskbar icon. Only there: the window's name stays "Cockpit" (a count in the
 * title, "(1) Cockpit", read like a second copy of the app, and people disliked it). What it counts is what waits for
 * you somewhere you can see it: a file or page on one of your boards not opened yet, and what your chats made while
 * Outputs (an add-on) is on. Not everything ever shown and never opened: one taken off the board or put away waits
 * nowhere, and a count of those only grew (16 Dec, with Outputs off).
 */
function Badge() {
  const { items, unseenOutputs } = useBoard()
  const outputsOn = useBoardData(d => d.prefs.extras.outputs)
  // (a string, so the count is worked out again only when the files on the board change, not at every drag)
  const onBoard = useStore(s => s.nodes.filter(n => n.type === 'item').map(n => (n.data as { ref?: string }).ref).sort().join('\n'))
  const here = new Set(onBoard.split('\n'))
  const n = items.filter((e: ShownEntry) => !e.seen && !e.hidden && here.has(e.id)).length + (outputsOn ? unseenOutputs : 0)
  useEffect(() => {
    const nav = navigator as any
    if (nav.setAppBadge) (n ? nav.setAppBadge(n) : nav.clearAppBadge()).catch?.(() => {})
  }, [n])
  return null
}

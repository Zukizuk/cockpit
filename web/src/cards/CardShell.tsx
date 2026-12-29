// The frame every card on the board shares: a header to drag it by (double-click to expand), a body that scrolls
// and selects text without moving the card, resize handles, and the same actions on right-click and in "⋯".
// A sticky note gets a paper frame instead: a slim strip to drag it by, the rest is writing.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Handle, NodeResizer, Position, useNodeId, useNodesData, useReactFlow, useStore } from '@xyflow/react'
import { Archive, Check, Ellipsis, Package, ChevronsDownUp, ChevronsUpDown, Focus, Lock, LockOpen, MoreHorizontal, Shrink, type LucideIcon, Layers, Eye, EyeOff, ArrowUpToLine, SquareSplitHorizontal, Bot, ShieldOff, SquareDashed, X, CalendarClock, NotebookPen, Plus, Copy } from 'lucide-react'
import type { CardType, StickyColor } from '../api'
import { canCaption, foldNode, minSize, resizingRef, useBoardActions, useBoardData, type BoardActions, type BoardData, type CardNode } from '../board'
import { pickedOf } from '../flowMemo'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuShortcut, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from '@/components/ui/context-menu'
import { CardComments } from './CardComments'
import { CardCaption } from './CardCaption'
import { cardTimesLine, emit, type CardTimes } from '../lib'
import { get } from '../api'
import { askPutAway } from '../views/Shelf'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { mac, shortcut } from '../platform'
import { Tip } from '../components/Tip'

const SIDE_POS = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left } as const

export type CardAction = { label: string; icon: LucideIcon; run: () => void; danger?: boolean; gap?: boolean; hidden?: boolean; keys?: string; /** only in the right-click menu (about what was right-clicked) */ context?: boolean; /** under More, a side menu: used now and then */ more?: boolean; /** it opens a text box: the menu, closing, leaves the cursor there (not on its button) */ typing?: boolean; /** in a side menu of this name, with the others of that name (where the first of them is) */ sub?: string; /** one of a few to pick from: a check on the one picked (in place of its icon) */ on?: boolean; /** a heading above it in its menu (a group in a side menu) */ head?: string }

/** The text box (or editor) that something is in, if it is in one. */
const inField = (el: EventTarget) => (el as HTMLElement).closest?.('input, textarea, [contenteditable="true"]')

/** A menu's groups as one list: a line between groups; inside one, a card's own items keep the lines they draw
 * between theirs (its copy items, say). */
export function inGroups(groups: CardAction[][]): CardAction[] {
  return groups
    .map(g => g.filter(a => !a.hidden))
    .filter(g => g.length)
    .flatMap((g, i) => g.map((a, j) => ({ ...a, gap: j === 0 ? i > 0 : !!a.gap })))
}

/** The boards a card's menu offers first: 2 at most, the starred ones (gone to last first), else the 2 gone to last; and
 *  the rest. (Every starred board was in the menu itself: with many starred, the menu took the window's height.) */
export function boardsFirst<S extends { id: string; starred?: boolean; seen?: number }>(spaces: S[], here: string): { top: S[]; rest: S[] } {
  const others = spaces.filter(x => x.id !== here)
  const last = (a: S, b: S) => (b.seen ?? 0) - (a.seen ?? 0)
  const starred = others.filter(x => x.starred).sort(last)
  const top = (starred.length ? starred : [...others].sort(last)).slice(0, 2)
  return { top, rest: others.filter(x => !top.includes(x)) }
}

/** Sharing with agents, and moving to another space: the same in a card's menu and full screen. `ids` are the cards
 * it acts on (several, when several are picked). */
export function agentAndSpaceActions(board: Pick<BoardActions, 'setCardAgents' | 'toast' | 'moveToSpace' | 'newSpace' | 'switchSpace'> & Pick<BoardData, 'spaces' | 'space'>, ids: () => string[], nodeId: string | null | undefined, mark: CardNode['data']['agents']): CardAction[][] {
  const setMark = (m: 'shared' | 'private' | null, said: string) => {
    board.setCardAgents(ids(), m)
    board.toast(said)
  }
  const { top, rest } = boardsFirst(board.spaces, board.space)
  return [
    [
      // one switch (it was two, Share with agents and Private from agents): on, agents can read it; off, only while
      // it's selected (a card made private before stays private until it's let)
      mark === 'shared'
        ? { label: 'Stop letting agents see this', icon: ShieldOff, run: () => setMark(null, "Agents don't see it now, unless you select it") }
        : { label: 'Let agents see this', icon: Bot, run: () => setMark('shared', 'Agents can see it now') },
    ],
    // other spaces: out of view here, there when you go to that space. One row, a side menu: the 2 starred (else the
    // 2 gone to last) at its top, then the rest, then a new board. (The 2 were rows of the menu itself, and every
    // starred board before that: the menu took most of the window, 18 Dec)
    [
      ...[...top, ...rest].map((x, i): CardAction => ({ label: x.name, icon: Layers, sub: 'Move to another board', gap: i === top.length && i > 0, run: () => void (nodeId && board.moveToSpace(ids(), x.id)) })),
      {
        label: top.length ? 'A new board' : 'Move to a new board',
        sub: top.length ? 'Move to another board' : undefined,
        gap: top.length > 0,
        icon: Plus,
        run: () => {
          if (!nodeId) return
          const was = board.space
          const to = board.newSpace()
          board.moveToSpace(ids(), to)
          board.toast('Moved to a new board', { label: 'Go back', run: () => board.switchSpace(was) })
        },
      },
    ],
  ]
}

export function IconButton({ icon: Icon, label, onClick, active, disabled, className }: { icon: LucideIcon; label: string; onClick: () => void; active?: boolean; disabled?: boolean; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          onClick={e => {
            e.stopPropagation()
            onClick()
          }}
          className={cn(
            'icon-btn grid size-7 place-items-center rounded-md text-muted-foreground outline-none transition-[background-color,color,scale] duration-150 ease-(--ease-out) hover:bg-ink/[0.07] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.96] disabled:pointer-events-none disabled:opacity-35',
            active && 'bg-ink/10 text-foreground',
            className,
          )}
        >
          <Icon className="size-[15px]" strokeWidth={1.75} />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The papers a sticky note comes in (no blue or purple). */
export const STICKY_COLORS: { value: StickyColor; label: string }[] = [
  { value: 'yellow', label: 'Yellow' },
  { value: 'orange', label: 'Peach' },
  { value: 'pink', label: 'Pink' },
  { value: 'green', label: 'Mint' },
  { value: 'ink', label: 'Charcoal' },
]

interface Props {
  selected: boolean
  pulse?: number
  /** When the card was added: a card added just now eases in (not on page load). */
  born?: number
  icon: LucideIcon
  title: ReactNode
  subtitle?: ReactNode
  quick?: ReactNode
  actions: CardAction[]
  onExpand?: () => void
  bodyClassName?: string
  /** As tall as its content (up to a limit, then it scrolls), until a height is dragged by hand. */
  autoHeight?: boolean
  /** Exactly the size of its content, both ways (a table): no resize handles. */
  hug?: boolean
  /** No card around it: the content is the thing on the board, with a small label above it to drag it by (a table). */
  bare?: boolean
  /** Right-click on the card, before its menu opens (to say what was right-clicked). */
  onContext?: (e: React.MouseEvent) => void
  /** The ⋯ button was opened (so what an earlier right-click said was clicked no longer holds). */
  onMenuButton?: () => void
  /** A sticky note: paper in this colour, a slim strip instead of a header. */
  sticky?: StickyColor
  /** Shown in the sticky strip (only when something needs saying, like "Not saved"). */
  stripText?: ReactNode
  children: ReactNode
}

export function CardShell({ selected, pulse, born, icon: Icon, title, subtitle, quick, actions, onExpand, bodyClassName, autoHeight, hug, bare, onContext, onMenuButton, sticky, stripText, children }: Props) {
  const nodeId = useNodeId()
  const rf = useReactFlow<CardNode>()
  const actionsOnly = useBoardActions()
  const spaces = useBoardData(d => d.spaces)
  const space = useBoardData(d => d.space)
  // (the actions never change, so this changes only with the spaces)
  const board = useMemo(() => ({ ...actionsOnly, spaces, space }), [actionsOnly, spaces, space])
  const node = useNodesData<CardNode>(nodeId || '')
  const folded = !!node?.data.folded
  const locked = !!node?.data.locked
  const veiled = !!node?.data.veiled
  // a sticky note keeps its paper and curled corner while it rolls up, and takes the rolled look (the strip with the
  // roll under it) once it's up; unrolling drops that look at once
  const [rolled, setRolled] = useState(folded)
  useEffect(() => {
    if (!folded) return setRolled(false)
    const t = setTimeout(() => setRolled(true), 300)
    return () => clearTimeout(t)
  }, [folded])
  // several cards picked (a drag on the board): their outline says so; resize corners only for one
  const pickedCount = useStore(s => pickedOf(s.nodes).count)
  const manyPicked = pickedCount > 1
  // (a section picked along with cards has its own menu, on its title: it isn't one of "these")
  const cardsPicked = useStore(s => pickedOf(s.nodes).cards)
  const toggleVeil = () => nodeId && board.setVeiled([nodeId], !veiled)
  // agents: this card shared with them, or private (never shown to them); several picked: all of them
  const mark = node?.data.agents
  const markIds = () => (many ? pickedIds() : nodeId ? [nodeId] : [])
  const setMark = (m: 'shared' | 'private' | null, said: string) => {
    board.setCardAgents(markIds(), m)
    board.toast(said)
  }
  const min = minSize((node?.type || 'item') as CardType, node?.data.ref || '')
  // fits its content now (Snippets, until a height is dragged by hand)
  const fits = !!autoHeight && !node?.data.sized
  const startH = useRef(0)
  /** Whether the text box under the last right-click had the cursor already, noted as the button went down. */
  const typedIn = useRef<boolean | undefined>(undefined)
  const setSized = (sized: boolean) =>
    rf.setNodes(ns =>
      ns.map(n => {
        if (n.id !== nodeId) return n
        const { sized: _was, ...data } = n.data
        return sized ? { ...n, height: n.height ?? n.measured?.height, data: { ...data, sized: true } } : { ...n, height: undefined, data }
      }),
    )
  // a card that fits its content keeps the height it's dragged to; a drag that only changed the width leaves it
  // fitting its content
  // Only a drag that really changed the height fixes it (a click on a handle, or a drag that only changed the width,
  // used to leave the card stuck at the height it had then, cutting it off as soon as it held more).
  const resizeStart = () => {
    board.remember()
    document.documentElement.classList.add('is-resizing')
    addEventListener('pointerup', () => document.documentElement.classList.remove('is-resizing'), { once: true })
    if (!fits) return
    resizingRef.current = true
    startH.current = (nodeId && rf.getNode(nodeId)?.measured?.height) || 0
    // a press on a handle that never becomes a drag gets no resize end: let go of it here
    addEventListener('pointerup', () => setTimeout(() => (resizingRef.current = false), 50), { once: true })
  }
  const resizeEnd = (_e: unknown, p: { height: number }) => {
    if (!resizingRef.current) return board.persist()
    resizingRef.current = false
    if (Math.abs(p.height - startH.current) >= 4) setSized(true)
    else rf.setNodes(ns => ns.map(n => (n.id === nodeId ? { ...n, height: undefined } : n)))
    board.persist()
  }
  const toggleFold = () => {
    board.remember()
    rf.setNodes(ns => ns.map(n => (n.id === nodeId ? foldNode(n, !folded) : n)))
    board.persist()
  }
  const toggleLock = () => nodeId && board.setLocked([nodeId], !locked)
  // words about the card for people: every card but a sticky note (a note already) and a list
  const captionable = !!nodeId && canCaption(node?.type, node?.data.ref || '')
  const caption = node?.data.caption
  // The menu, in groups: what was right-clicked (a table's row or column), then what this card does (open, copy,
  // rename, pin…) and Comment; then how it shows (fold, focus, compare, tuck, fit), how it's held (lock, hide), agents,
  // other spaces; and last, on its own, taking it off the board (archive or delete, for the cards that have them).
  const here = actions.filter(a => a.context && !a.hidden)
  const isEnd = (a: CardAction) => /^(Remove from board|Archive|Delete)/.test(a.label)
  const own = actions.filter(a => !a.context && !isEnd(a))
  // (every card's Remove from board is the Del key, so every one says so)
  const end = actions.filter(a => !a.context && isEnd(a)).map(a => (/^Remove from board/.test(a.label) && !a.keys ? { ...a, keys: 'Del' } : a))
  // Several cards picked and this one among them: its menu acts on all of them, with only what makes sense for
  // several (no opening, renaming or copying one card)
  const many = manyPicked && !!selected && cardsPicked > 1
  // how many cards are picked, and what is true of all of them (a section picked along with them doesn't count)
  const pickedState = useStore(s => (many ? pickedOf(s.nodes).state : ''))
  const [pickedN = '0', pickedFlags = ''] = pickedState.split(':')
  const [allFolded, allLocked, allVeiled, allSticky, allNotes, noneLocked, allComparable, allShared, allPrivate] = pickedFlags.split('').map(c => c === '1')
  // (a section picked along with them is left out: it has its own menu, on its title)
  const pickedIds = () => rf.getNodes().filter(n => n.selected && n.type !== 'section').map(n => n.id)
  // Focus has its own bar to come back from; while it's on, nothing that moves cards out of it is offered
  const focusing = useBoardData(d => d.focusing)
  const manyGroups = (): CardAction[][] => {
    const n = Number(pickedN)
    return [
      [
        { label: 'Focus on these cards', icon: Focus, run: () => board.toggleFocus(nodeId || undefined), hidden: focusing },
        // only two files, pages or notes open side by side
        { label: 'Compare side by side', icon: SquareSplitHorizontal, run: () => board.compareCards(pickedIds()), hidden: n !== 2 || !allComparable, keys: 'Space' },
        { label: `Group these ${n}`, icon: SquareDashed, run: () => board.addSection({ around: pickedIds() }), keys: 'Ctrl+Alt+G' },
      ],
      [
        {
          label: allFolded ? `Unfold these ${n}` : `Fold these ${n}`,
          icon: allFolded ? ChevronsUpDown : ChevronsDownUp,
          run: () => {
            const ids = new Set(pickedIds())
            board.remember()
            rf.setNodes(ns => ns.map(x => (ids.has(x.id) ? foldNode(x, !allFolded) : x)))
            board.persist()
          },
          keys: 'F',
        },
        { label: `Tuck these ${n} away`, icon: ArrowUpToLine, run: () => board.tuck(pickedIds()), hidden: focusing },
        { label: `Put these ${n} on the shelf`, icon: Package, run: () => askPutAway(pickedIds()), hidden: focusing },
      ],
      [
        { label: allLocked ? `Unlock these ${n}` : `Lock these ${n} in place`, icon: allLocked ? LockOpen : Lock, run: () => board.setLocked(pickedIds(), !allLocked), keys: 'Ctrl+Shift+L', hidden: focusing },
        { label: allVeiled ? 'Show their contents' : 'Hide their contents', icon: allVeiled ? Eye : EyeOff, run: () => board.setVeiled(pickedIds(), !allVeiled), keys: 'H' },
      ],
      // shared or private only when all of them are
      ...agentAndSpaceActions(board, pickedIds, nodeId, allShared ? 'shared' : allPrivate ? 'private' : undefined),
      [
        {
          label: `Archive these ${n} notes`,
          icon: Archive,
          danger: true,
          hidden: !allNotes,
          run: () => {
            emit('note-archive', { ids: pickedIds() })
            board.toast(`Archived ${n} notes (kept in .archive)`)
          },
        },
        // a locked card stays (as with the Delete key)
        { label: noneLocked ? `Remove these ${n} from board` : 'Remove the unlocked ones from board', icon: X, run: () => board.removeCards(pickedIds()), keys: 'Del' },
      ],
    ]
  }
  const groups: CardAction[][] = many ? manyGroups() : [
    here,
    // (Comment is the bubble on the card's corner; a caption, its tab on the top edge, once there is one)
    [
      ...own,
      // Add a caption in the menu itself: nothing on the card offers it (18 Dec, his ask: it was under More). Once there,
      // its tab on the card opens it, so Edit caption is under More
      { label: caption ? 'Edit caption' : 'Add a caption', icon: NotebookPen, run: () => emit('caption-open', { id: nodeId, edit: true }), hidden: !captionable || veiled, typing: true, more: !!caption },
    ],
    [
      // A card's menu is at most 12 rows (More and Remove counted, a sticky's colours not): past that, the card's own
      // rarest actions go under More (a table's Filter rows, flashcards' Clear results, a chart's Show the table, a
      // draft's Make it a message, a tour's Make its audio now, which its card has a button for). 18 Dec review.
      // only what the card's own strip already has (fold, hide, full screen, open, draw) is
      // under More, and fitting, which is rarely wanted; everything else stays in the menu itself. The way back out
      // of a state is never under More: a folded card's Unfold, a hidden one's Show its contents. A table (bare) has
      // no fold button on its strip, so its Fold stays in the menu. Tuck away stays in the menu on a sticky note too,
      // though its strip has it: it's what people go to the menu for (his ask, 11 Dec).
      { label: folded ? (sticky ? 'Unroll' : 'Unfold') : sticky ? 'Roll up into its strip' : 'Fold to its title', icon: folded ? ChevronsUpDown : ChevronsDownUp, run: toggleFold, keys: 'F', more: !folded && !bare },
      // (while Focus is on, its bar at the bottom brings everything back; the rest would only break it)
      { label: 'Focus on this card', icon: Focus, run: () => board.toggleFocus(nodeId ? [nodeId] : undefined), hidden: focusing },
      { label: 'Tuck away', icon: ArrowUpToLine, run: () => nodeId && board.tuck([nodeId]), hidden: focusing },
      { label: 'Put on the shelf', icon: Package, run: () => nodeId && askPutAway([nodeId]), hidden: focusing },
      {
        label: 'Fit to contents',
        icon: Shrink,
        run: () => {
          board.remember()
          setSized(false)
          board.persist()
        },
        hidden: !autoHeight || fits || folded,
        more: true,
      },
    ],
    [
      // (Lock under More, Ctrl+Shift+L still; Unlock, the way back out, in the menu itself)
      { label: locked ? 'Unlock' : 'Lock in place', icon: locked ? LockOpen : Lock, run: toggleLock, keys: 'Ctrl+Shift+L', hidden: focusing, more: !locked },
      { label: veiled ? 'Show its contents' : 'Hide its contents', icon: veiled ? Eye : EyeOff, run: toggleVeil, keys: 'H', more: !veiled },
      // a copy beside it, contents and all (a sticky, a table, flashcards, a shape): files and pages show once
      { label: 'Duplicate', icon: Copy, run: () => nodeId && void board.duplicateCards([nodeId]), keys: 'Ctrl+D', more: !sticky, hidden: !(sticky || (nodeId && ['table', 'study', 'shape'].includes(rf.getNode(nodeId)?.type || ''))) },
    ],
    // sharing with agents and moving to another space: in the menu itself
    ...agentAndSpaceActions(board, markIds, nodeId, mark),
    end,
  ]
  const shown = inGroups(groups)
  const [flash, setFlash] = useState(false)
  const [isNew] = useState(() => !!born && Date.now() - born < 1500)
  useEffect(() => {
    if (!pulse || Date.now() - pulse > 1500) return
    setFlash(true)
    const t = setTimeout(() => setFlash(false), 900)
    return () => clearTimeout(t)
  }, [pulse])

  // an item that opens a text box (Add a caption): the closing menu mustn't take the cursor back to its button
  const intoBox = useRef(false)
  const stayInBox = (e: Event) => {
    if (!intoBox.current) return
    intoBox.current = false
    e.preventDefault()
  }
  const items = (
    Item: typeof ContextMenuItem | typeof DropdownMenuItem,
    Sep: typeof ContextMenuSeparator | typeof DropdownMenuSeparator,
    Keys: typeof ContextMenuShortcut | typeof DropdownMenuShortcut,
    context = false,
  ) => {
    const Sub = context ? ContextMenuSub : DropdownMenuSub
    const SubTrigger = context ? ContextMenuSubTrigger : DropdownMenuSubTrigger
    const SubContent = context ? ContextMenuSubContent : DropdownMenuSubContent
    const Label = context ? ContextMenuLabel : DropdownMenuLabel
    // right-click on a table's cell: only the cell, its row and its column; anywhere else the card's own menu
    const cell = context && here.length > 0
    const list = shown.filter(a => !!a.context === cell)
    const main = list.filter(a => !a.more)
    const extra = list.filter(a => a.more)
    // the side menu goes just before taking the card off the board (or last, when there's nothing to take it off)
    const at = main.findIndex(isEnd)
    const row = (a: CardAction, i: number, inMore = false) => (
      <Fragment key={a.label}>
        {a.gap && i > 0 && <Sep />}
        {a.head && <Label className="text-xs font-normal text-muted-foreground">{a.head}</Label>}
        <Item
          variant={a.danger ? 'destructive' : 'default'}
          onSelect={() => {
            if (a.typing) intoBox.current = true
            a.run()
          }}
        >
          {a.on === undefined ? <a.icon strokeWidth={1.75} /> : <Check strokeWidth={2} className={cn(!a.on && 'invisible')} aria-hidden />}
          {a.label}
          {a.keys && !inMore && <Keys>{shortcut(a.keys)}</Keys>}
        </Item>
      </Fragment>
    )
    const more = extra.length > 0 && (
      <Fragment key="__more">
        <Sep />
        <Sub>
          <SubTrigger>
            <Ellipsis strokeWidth={1.75} />
            More
          </SubTrigger>
          <SubContent className="min-w-52">{extra.map((a, i) => row({ ...a, gap: false }, i, true))}</SubContent>
        </Sub>
      </Fragment>
    )
    return (
    <>
      {!cell && sticky && (!many || allSticky) && (
        <>
          <div className="sticky-swatches" role="group" aria-label="Colour">
            {STICKY_COLORS.map(c => (
              <Tip label={c.label} key={c.value}><Item
                aria-label={c.label}
                className={cn('sticky-swatch', `paper-${c.value}`, !many && sticky === c.value && 'is-on')}
                onSelect={() => (many ? pickedIds() : nodeId ? [nodeId] : []).forEach(id => board.setColor(id, c.value))}
              /></Tip>
            ))}
          </div>
          <Sep />
        </>
      )}
      {main.map((a, i) => (
        <Fragment key={a.label}>
          {i === at && more}
          {!a.sub
            ? row(a, i)
            : main.findIndex(b => b.sub === a.sub) === i && (
                <>
                  {a.gap && i > 0 && <Sep />}
                  <Sub>
                    <SubTrigger>
                      <a.icon strokeWidth={1.75} />
                      {a.sub}
                    </SubTrigger>
                    <SubContent className="min-w-52">{main.filter(b => b.sub === a.sub).map((b, j) => row({ ...b, gap: !!b.gap && j > 0 }, j, true))}</SubContent>
                  </Sub>
                </>
              )}
        </Fragment>
      ))}
      {at < 0 && more}
    </>
    )
  }

  // (a class, not :has() in the stylesheet: the browser restyled the whole page for that each time anything with a
  // data-state, a tooltip's button, came or went, as the cards-out-of-view chip does at each step of a pan)
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = (
    <DropdownMenu onOpenChange={open => (setMenuOpen(open), open && onMenuButton?.())}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="More"
          className="icon-btn grid size-7 place-items-center rounded-md text-muted-foreground transition-[background-color,color] duration-150 hover:bg-ink/[0.07] hover:text-foreground"
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60" onCloseAutoFocus={stayInBox}>
        {items(DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut)}
        {nodeId && !many && <CardTimesLine id={nodeId} madeBy={node?.data.madeBy} />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const lockBadge = (
    <>
      {mark === 'shared' && <IconButton icon={Bot} label="Shared with agents. Click to stop sharing" onClick={() => setMark(null, 'Not shared with agents')} className="lock-badge" />}
      {mark === 'private' && <IconButton icon={ShieldOff} label="Private: agents never see it. Click to undo" onClick={() => setMark(null, 'Not private any more')} className="lock-badge" />}
      {locked && <IconButton icon={Lock} label="Locked in place. Click to unlock" onClick={toggleLock} className="lock-badge" />}
    </>
  )

  return (
    <>
      {/* the caption's tab sits on the top edge, by the right; the comments hang off the top-right corner, outside it */}
      {captionable && <CardCaption nodeId={nodeId!} caption={caption} hidden={veiled} room={node?.data.captionRoom} />}
      {nodeId && <CardComments nodeId={nodeId} />}
      {nodeId && <BackTag nodeId={nodeId} back={node?.data.back} selected={selected} />}
      {/* a dot just outside each side, on hover: drag from it to another card for an arrow */}
      {(['top', 'right', 'bottom', 'left'] as const).map(side => (
        <Tip label="Drag to another card for an arrow" key={side}><Handle id={side} type="source" position={SIDE_POS[side]} className={`link-handle link-${side}`} /></Tip>
      ))}
      {locked || hug ? null : (
        <NodeResizer
          minWidth={min.w}
          minHeight={min.h}
          isVisible={selected && !folded && !manyPicked}
          lineClassName="rz-line"
          handleClassName="rz-handle"
          onResizeStart={resizeStart}
          onResizeEnd={resizeEnd}
        />
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            // A text box counts as being typed in once it has the cursor. A right-click on one that hasn't doesn't give
            // it the cursor (so the card's menu opens, as on any other part of the card); on the one that has, the
            // event goes no further, so the card's menu never hears of it and the browser's own (Cut, Copy, Paste) opens.
            // On a Mac, Ctrl+click is a right-click too: it mustn't give the text box the cursor either.
            // WebKit (Safari, the Mac app's window) gives it the cursor all the same, to pick the word under the pointer,
            // so whether it was being typed in is decided as the button goes down, not when the menu is asked for.
            onMouseDownCapture={e => {
              const rightClick = e.button === 2 || (mac && e.button === 0 && e.ctrlKey)
              const field = inField(e.target)
              typedIn.current = rightClick ? !!field && field === document.activeElement : undefined
              if (rightClick && field && !typedIn.current) e.preventDefault()
            }}
            // (the menu key asks afresh: a right-click let go elsewhere left no menu, and its note mustn't stay)
            onKeyDownCapture={() => (typedIn.current = undefined)}
            onContextMenuCapture={e => {
              const field = inField(e.target)
              // (the menu key, with no button pressed: the text box with the cursor is the one asked about)
              const typing = typedIn.current ?? (!!field && field === document.activeElement)
              typedIn.current = undefined
              if (field && typing) return e.stopPropagation()
              // WebKit gave it the cursor anyway: take it back, or the card's menu hands it back on closing (and a
              // panel the menu opened, Format this column, closes at once, the cursor being outside it)
              if (field && field === document.activeElement) (field as HTMLElement).blur()
              onContext?.(e)
            }}
            className={cn(
              'card',
              selected && 'is-selected',
              flash && 'is-flash',
              isNew && 'is-new',
              folded && 'is-folded',
              fits && 'is-auto',
              hug && 'is-hug',
              bare && 'is-bare',
              locked && 'is-locked',
              sticky && `is-sticky paper-${sticky}`,
              sticky && rolled && 'is-rolled',
              veiled && 'is-veiled',
              menuOpen && 'is-menu-open',
            )}
          >
            {bare ? (
              <Tip label={folded ? 'Double-click to unfold' : 'Drag to move'}><header className="card-head bare-label card-drag" onDoubleClick={folded ? toggleFold : undefined}>
                <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
                <div className="bare-title min-w-0">{title}</div>
                {/* folded, a bare card (a table) is only its label: say what's in it, so it doesn't look gone */}
                {folded && subtitle && <span className="bare-sub">{subtitle}</span>}
                <div className="card-actions nodrag flex items-center">
                  {folded && <IconButton icon={ChevronsUpDown} label="Unfold (F)" onClick={toggleFold} className="bare-unfold" />}
                  <IconButton icon={veiled ? Eye : EyeOff} label={veiled ? 'Show its contents' : 'Hide its contents (H)'} onClick={toggleVeil} className={cn('veil-btn', veiled && 'veil-on')} />
                  {lockBadge}
                  {menu}
                </div>
              </header></Tip>
            ) : sticky ? (
              <Tip label={folded ? 'Double-click to unroll' : onExpand ? 'Double-click to open full screen' : undefined}><header
                className="card-head sticky-strip card-drag"
                onDoubleClick={folded ? toggleFold : onExpand}
              >
                <span className="sticky-strip-text">{stripText}</span>
                <div className="card-actions nodrag flex items-center gap-0.5">
                  <IconButton icon={veiled ? Eye : EyeOff} label={veiled ? 'Show its contents' : 'Hide its contents (H)'} onClick={toggleVeil} className={cn('veil-btn', veiled && 'veil-on')} />
                  {!folded && quick}
                  {lockBadge}
                  <IconButton icon={ArrowUpToLine} label="Tuck away at the top" onClick={() => nodeId && board.tuck([nodeId])} />
                  <IconButton icon={folded ? ChevronsUpDown : ChevronsDownUp} label={folded ? 'Unroll' : 'Roll up into its strip (F)'} onClick={toggleFold} />
                  {menu}
                </div>
              </header></Tip>
            ) : (
              <Tip label={folded ? 'Double-click to unfold' : onExpand ? 'Double-click to open full screen' : undefined}><header
                className="card-head card-drag"
                onDoubleClick={folded ? toggleFold : onExpand}
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-[13.5px] font-medium">{title}</div>
                  {subtitle && <div className="truncate text-[11.5px] text-muted-foreground">{subtitle}</div>}
                </div>
                <div className="card-actions nodrag flex items-center gap-0.5">
                  {!folded && quick}
                  <IconButton icon={veiled ? Eye : EyeOff} label={veiled ? 'Show its contents' : 'Hide its contents (H)'} onClick={toggleVeil} className={cn('veil-btn', veiled && 'veil-on')} />
                  {lockBadge}
                  <IconButton icon={folded ? ChevronsUpDown : ChevronsDownUp} label={folded ? 'Unfold' : 'Fold to its title'} onClick={toggleFold} />
                  {menu}
                </div>
              </header></Tip>
            )}
            {/* kept mounted while folded: a running command or a half-written note carries on */}
            <div className={cn('card-body nodrag nowheel nopan nokey', bodyClassName)} hidden={folded}>
              {children}
            </div>
            {/* contents hidden (sharing the screen): a click shows them again */}
            {veiled && !folded && (
              <button type="button" className="veil nodrag" onClick={toggleVeil} aria-label="Hidden. Click to show">
                <EyeOff className="size-4" strokeWidth={1.75} />
                <span>Hidden</span>
              </button>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-60" onCloseAutoFocus={stayInBox}>
          {items(ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut, true)}
        </ContextMenuContent>
      </ContextMenu>
    </>
  )
}

/**
 * "Back from the shelf", over the card's top-left corner, from the day it came back until the user touches it
 * (picks it, or clicks the tag): among the cards on the board, the one they put away for today. A group's sits in its
 * title row, after the name (inline), not over it (14 Dec 2026: it covered the group's title).
 */
/** The last line of a card's ⋯ menu, quiet: when it came on the board, by whom, and when it last changed (asked for
 *  when the menu opens; the line's room is kept meanwhile, so the menu doesn't jump). */
function CardTimesLine({ id, madeBy }: { id: string; madeBy?: string }) {
  const [t, setT] = useState<CardTimes | null>(null)
  useEffect(() => {
    let on = true
    get<CardTimes>(`/api/board/times?id=${encodeURIComponent(id)}`)
      .then(r => on && setT(r))
      .catch(() => on && setT({ found: false }))
    return () => void (on = false)
  }, [id])
  return (
    <>
      <DropdownMenuSeparator />
      <div className="card-times" aria-live="polite">
        {t ? cardTimesLine(t, madeBy) : '\u00a0'}
      </div>
    </>
  )
}

export function BackTag({ nodeId, back, selected, inline }: { nodeId: string; back?: number; selected?: boolean; inline?: boolean }) {
  const board = useBoardActions()
  useEffect(() => {
    if (back && selected) board.clearBack(nodeId)
  }, [back, selected, nodeId, board])
  if (!back) return null
  return (
    <Tip label="You put this on the shelf until today. Click to take the tag off"><button
      type="button"
      className={cn('back-tag nodrag', inline && 'is-inline')}
      onPointerDown={inline ? e => e.stopPropagation() : undefined}
      onDoubleClick={inline ? e => e.stopPropagation() : undefined}
      onClick={() => board.clearBack(nodeId)}
    >
      <CalendarClock className="size-[13px]" strokeWidth={2} aria-hidden />
      Back from the shelf
    </button></Tip>
  )
}

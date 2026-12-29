// A section: an area on the board with a title, behind the cards. The cards whose middle is in it are in it: drop a
// card in and it's there, drag it out and it isn't. Drag the section by its title and what's in it comes along (see
// the board's drag in App). Inside, it's still the board: drag to select, paste, and a right-click there gives the
// section's menu with the board's "here" items under it (App). The section's menu (SectionMenuItems), on its title,
// its folded bar and inside it: colour, rename, fold, tuck, fit to what's in it, select what's in it, lock, move to
// another space, and take it off (what's in it stays, or goes too).
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { emit, onEvent } from '../lib'
import { Handle, NodeResizer, Position, useReactFlow, useStore, type NodeProps } from '@xyflow/react'
import { ArrowUpToLine, Package, Plus, BoxSelect, ClipboardCopy, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Heading, Layers, LayoutGrid, Lock, LockOpen, Shrink, Trash2, X } from 'lucide-react'
import { track, type StickyColor } from '../api'
import { contentsOf, heldBy, useBoardActions, useBoardData, type CardNode } from '../board'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from '@/components/ui/context-menu'
import { BackTag, STICKY_COLORS, boardsFirst } from './CardShell'
import { TitleInput } from './NoteCard'
import { askPutAway } from '../views/Shelf'
import { cn } from '@/lib/utils'
import { boardPicture } from '../lib/boardPicture'
import { copyPng } from '../lib/markup'
import { Tip } from '../components/Tip'

let counted: { nodes: unknown; byId: Map<string, number> } | null = null

/** How many cards are in a section, held ones too (for the menu's words and the folded bar). Worked out only when
 * asked for (a folded bar, an open menu), and once for as long as the cards stay as they are, so panning
 * doesn't walk every card for every section. */
export const useSectionCount = (id: string, on = true) =>
  useStore(s => {
    if (!on) return 0
    if (!counted || counted.nodes !== s.nodes) counted = { nodes: s.nodes, byId: new Map() }
    const known = counted.byId.get(id)
    if (known !== undefined) return known
    const me = s.nodeLookup.get(id) as unknown as CardNode | undefined
    const all = [...s.nodeLookup.values()] as unknown as CardNode[]
    const n = me ? contentsOf(me, all).length + heldBy(id, all).filter(n => n.data.inside === id).length : 0
    counted.byId.set(id, n)
    return n
  })

type ItemProps = { children?: ReactNode; onSelect?: () => void; disabled?: boolean; variant?: 'default' | 'destructive'; className?: string; title?: string; 'aria-label'?: string }

type SubParts = { Sub: ComponentType<{ children?: ReactNode }>; SubTrigger: ComponentType<{ children?: ReactNode }>; SubContent: ComponentType<{ children?: ReactNode; className?: string }> }

/**
 * A section's menu items, in a context menu (its title, its folded bar) or a dropdown (a right-click inside it, on the
 * board): pass that menu's Item, Separator and side-menu parts.
 */
export function SectionMenuItems({ id, Item, Separator, Sub, SubTrigger, SubContent }: { id: string; Item: ComponentType<ItemProps>; Separator: ComponentType } & SubParts) {
  const board = useBoardActions()
  const spaces = useBoardData(d => d.spaces)
  const space = useBoardData(d => d.space)
  const rf = useReactFlow<CardNode>()
  const count = useSectionCount(id)
  const data = useStore(s => (s.nodeLookup.get(id) as unknown as CardNode | undefined)?.data)
  if (!data) return null
  const locked = !!data.locked
  const folded = !!data.folded
  const inside = () => board.sectionCards(id)
  const fold = (f: boolean) => board.foldSection(id, f)
  const fit = () => void (board.fitSection(id) || board.toast('Empty. Drag cards here'))
  const setColor = (color: StickyColor | null) => {
    board.remember()
    rf.setNodes(ns =>
      ns.map(n => {
        if (n.id !== id) return n
        const { color: _was, ...rest } = n.data
        return { ...n, data: color ? { ...rest, color } : rest }
      }),
    )
    board.persist()
  }
  // the group and what's in it (cards held by a card in it go with that card)
  const moving = () => [id, ...inside().filter(n => !n.data.inside).map(n => n.id)]
  const these = count === 1 ? 'the card in it' : `the ${count} cards in it`
  return (
    <>
      <div className="sticky-swatches" role="group" aria-label="Colour">
        <Tip label="No colour"><Item aria-label="No colour" className={cn('sticky-swatch section-swatch-none', !data.color && 'is-on')} onSelect={() => setColor(null)} /></Tip>
        {STICKY_COLORS.map(c => (
          <Tip label={c.label} key={c.value}><Item aria-label={c.label} className={cn('sticky-swatch', `paper-${c.value}`, data.color === c.value && 'is-on')} onSelect={() => setColor(c.value)} /></Tip>
        ))}
      </div>
      <Separator />
      {/* (once the menu has closed: it would take the focus back from the title box) */}
      <Item onSelect={() => setTimeout(() => emit('note-rename', { id }), 60)}>
        <Heading strokeWidth={1.75} />
        {data.title ? 'Rename' : 'Give it a title'}
      </Item>
      <Item onSelect={() => fold(!folded)}>
        {folded ? <ChevronsUpDown strokeWidth={1.75} /> : <ChevronsDownUp strokeWidth={1.75} />}
        {folded ? 'Open it' : 'Fold it to its bar'}
      </Item>
      <Item onSelect={() => board.tuck([id])}>
        <ArrowUpToLine strokeWidth={1.75} />
        Tuck away
      </Item>
      <Item onSelect={() => askPutAway([id])}>
        <Package strokeWidth={1.75} />
        Put on the shelf
      </Item>
      <Separator />
      {/* what's in it laid out in rows, nothing on top of anything, the section fitted round it (Undo puts it back) */}
      <Item
        onSelect={() => {
          if (!board.tidySection(id)) return board.toast('Empty. Drag cards here')
          track('section.tidy')
          board.toast('Tidied', { label: 'Undo', run: () => board.undo() })
        }}
        disabled={!count || folded || locked}
      >
        <LayoutGrid strokeWidth={1.75} />
        Tidy what's in it
      </Item>
      <Item onSelect={fit} disabled={!count || folded}>
        <Shrink strokeWidth={1.75} />
        Fit it to what's in it
      </Item>
      <Item
        onSelect={() => {
          const ids = new Set(inside().map(n => n.id))
          // once the menu has closed (closing, it hands the title the focus, which picked the section again)
          setTimeout(() => rf.setNodes(ns => ns.map(n => ({ ...n, selected: ids.has(n.id) }))), 120)
        }}
        disabled={!count || folded}
      >
        <BoxSelect strokeWidth={1.75} />
        Select what's in it
      </Item>
      {/* the section, what's in it and the arrows between them, to paste in a chat, a slide or an email */}
      <Item
        onSelect={() => {
          const me = rf.getNode(id)
          if (!me) return
          const held = inside().filter(n => !n.hidden)
          const all = [me, ...held]
          const ids = new Set(all.map(n => n.id))
          const arrows = new Set(rf.getEdges().filter(e => ids.has(e.source) && ids.has(e.target)).map(e => e.id))
          const sizeOf = (n: CardNode) => ({ w: n.measured?.width ?? n.width ?? 0, h: n.measured?.height ?? n.height ?? 0 })
          const x0 = Math.min(...all.map(n => n.position.x))
          const y0 = Math.min(...all.map(n => n.position.y)) - 30 // (the section's title sits above its box)
          const x1 = Math.max(...all.map(n => n.position.x + sizeOf(n).w))
          const y1 = Math.max(...all.map(n => n.position.y + sizeOf(n).h))
          // (nothing picked in the picture: the selection's outline isn't part of the board)
          rf.setNodes(ns => ns.map(n => (n.selected && ids.has(n.id) ? { ...n, selected: false } : n)))
          track('section.picture')
          const png = new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))).then(() => boardPicture(ids, arrows, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }))
          copyPng(png).then(
            () => board.toast('Group copied as a picture. Paste it anywhere'),
            (e: Error) => board.toast(e?.message || "Couldn't copy the picture"),
          )
        }}
        disabled={folded}
      >
        <ClipboardCopy strokeWidth={1.75} />
        Copy as a picture
      </Item>
      <Separator />
      <Item onSelect={() => board.setLocked([id], !locked)}>
        {locked ? <LockOpen strokeWidth={1.75} /> : <Lock strokeWidth={1.75} />}
        {locked ? 'Unlock' : 'Lock in place'}
      </Item>
      {/* the other boards in one side menu (16 Dec: one item a board made the menu run off the screen), the starred or
          last-used first, and a new board */}
      <Sub>
        <SubTrigger>
          <Layers strokeWidth={1.75} />
          Move to another board
        </SubTrigger>
        <SubContent className="min-w-52">
          {(({ top, rest }) => [...top, ...rest])(boardsFirst(spaces, space)).map(x => (
            <Item key={x.id} onSelect={() => board.moveToSpace(moving(), x.id)}>
              <Layers strokeWidth={1.75} />
              {x.name}
            </Item>
          ))}
          {spaces.length > 1 && <Separator />}
          <Item
            onSelect={() => {
              const ids = moving()
              const was = space
              // (named after the group it is for)
              const name = data.title?.trim().slice(0, 40)
              const to = board.newSpace(name)
              board.moveToSpace(ids, to)
              board.toast(name ? `Moved to a new board, ${name}` : 'Moved to a new board', { label: 'Go back', run: () => board.switchSpace(was) })
            }}
          >
            <Plus strokeWidth={1.75} />A new board
          </Item>
        </SubContent>
      </Sub>
      {/* a locked section can't be removed: Unlock is the way to it, so nothing here to refuse with a toast */}
      {!locked && (
        <>
          <Separator />
          <Item
            onSelect={() => {
              track('section.remove')
              board.removeCards([id])
            }}
          >
            <X strokeWidth={1.75} />
            Remove the group{count ? ' (its cards stay)' : ''}
          </Item>
          {count > 0 && (
            <Item variant="destructive" onSelect={() => board.removeCards([id, ...board.groupPackage(id).map(n => n.id)])}>
              <Trash2 strokeWidth={1.75} />
              Remove it and {these}
              {/* (its tour or a card linked to it only, outside it, goes too: computed as the menu opens) */}
              {(() => {
                const more = board.groupPackage(id).length - inside().length
                return more > 0 ? `, with ${more === 1 ? 'the card that goes with it' : `${more} that go with it`}` : ''
              })()}
            </Item>
          )}
        </>
      )}
    </>
  )
}

export function SectionCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  // a section just made, with no title yet, opens with its title ready to type
  const [naming, setNaming] = useState(() => !!data.born && Date.now() - data.born < 2500 && !data.title)
  // F2 on the board, with it selected; Rename in its menu
  useEffect(() => onEvent('note-rename', (d: { id?: string }) => d.id === id && setNaming(true)), [id])
  // a card dragged over it, from outside: it lights up (let go, the card joins it)
  const [dropTarget, setDropTarget] = useState(false)
  useEffect(() => onEvent('section-drop', (d: { id?: string | null }) => setDropTarget(d.id === id)), [id])
  const locked = !!data.locked
  // folded: just a bar under its title, what's in it held out of sight where it was
  const folded = !!data.folded
  const count = useSectionCount(id, folded)
  const fold = (f: boolean) => board.foldSection(id, f)
  // zoomed out, its title stays readable (up to 2.5 times bigger on the board), as a map keeps its place names
  const titleScale = useStore(s => Math.min(2.5, Math.max(1, 1 / s.transform[2])))
  const name = data.title || 'Group'
  const menu = (
    <ContextMenuContent className="min-w-64" aria-label="Group">
      <SectionMenuItems id={id} Item={ContextMenuItem} Separator={ContextMenuSeparator} Sub={ContextMenuSub} SubTrigger={ContextMenuSubTrigger} SubContent={ContextMenuSubContent} />
    </ContextMenuContent>
  )

  return (
    <>
      {/* (arrows join a section too, as on a whiteboard: points for them, out of sight) */}
      {([['top', Position.Top], ['right', Position.Right], ['bottom', Position.Bottom], ['left', Position.Left]] as const).map(([side, pos]) => (
        <Handle key={side} id={side} type="source" position={pos} className="link-handle is-quiet" isConnectable={false} />
      ))}
      {!locked && !folded && (
        <NodeResizer
          minWidth={240}
          minHeight={160}
          isVisible={!!selected}
          lineClassName="rz-line"
          handleClassName="rz-handle"
          onResizeStart={() => board.remember()}
          onResizeEnd={() => board.persist()}
        />
      )}
      <div className={cn('section', data.color && `section-tint paper-${data.color}`, selected && 'is-selected', locked && 'is-locked', folded && 'is-folded', dropTarget && 'is-drop')}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <Tip label={locked ? 'Locked in place. Double-click to rename' : 'Drag to move it and what is in it. Double-click to rename'}><div
              className={cn('section-title card-drag', !data.title && 'is-empty', !data.title && data.madeBy && 'is-quiet')}
              style={{ scale: titleScale }}
              onDoubleClick={() => setNaming(true)}
            >
              {locked && <Lock className="size-3 shrink-0" strokeWidth={2} />}
              {naming ? (
                <TitleInput
                  value={data.title || ''}
                  onDone={v => {
                    setNaming(false)
                    if (v !== null && v.trim() !== (data.title || '')) board.setSectionTitle(id, v)
                  }}
                />
              ) : (
                <span className="truncate">{name}</span>
              )}
              {/* at the end, out of the way of a grab at the title */}
              {!naming && (
                <Tip label={folded ? 'Open it' : 'Fold it to its bar'}><button
                  type="button"
                  className="section-fold nodrag"
                  aria-label={folded ? 'Open the group' : 'Fold the group to its bar'}
                  onPointerDown={e => e.stopPropagation()}
                  onDoubleClick={e => e.stopPropagation()}
                  onClick={() => fold(!folded)}
                >
                  {folded ? <ChevronRight className="size-3.5" strokeWidth={2} /> : <ChevronDown className="size-3.5" strokeWidth={2} />}
                </button></Tip>
              )}
              {!naming && <BackTag nodeId={id} back={data.back} selected={selected} inline />}
            </div></Tip>
          </ContextMenuTrigger>
          {menu}
        </ContextMenu>
        {folded && (
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <Tip label="Open it"><button type="button" className="section-bar nodrag" onClick={() => fold(false)}>
                <span className="truncate">{count === 0 ? 'Empty' : count === 1 ? '1 card in it' : `${count} cards in it`}</span>
                <span className="section-bar-open">Open</span>
              </button></Tip>
            </ContextMenuTrigger>
            {menu}
          </ContextMenu>
        )}
      </div>
    </>
  )
}

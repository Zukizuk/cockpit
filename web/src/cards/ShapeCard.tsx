// A diagram shape: a block on the board with words in it (a bold title, bullets), drawn as one of the whiteboard's
// kinds (rounded box, diamond, database, cloud…) in a soft fill. It is a card like any other: it sits alone or in a
// section, arrows join it, Tidy and Undo know it, and agents read and draw it (Board's drawDiagram takes the Claude
// whiteboard's format). Double-click to type in it; right-click for its fill, kind and alignment; drag a corner to size it.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Handle, NodeResizer, Position, useReactFlow, type NodeProps } from '@xyflow/react'
import { Pencil, Trash2 } from 'lucide-react'
import { SHAPE_COLORS, SHAPE_KINDS, type ShapeData, type ShapeKind } from '../api'
import { useBoardActions, type CardNode } from '../board'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from '@/components/ui/context-menu'
import { cn } from '@/lib/utils'
import { Tip } from '../components/Tip'
import { ShapeOutline, ShapeWords } from '../lib/shape'

const KIND_NAMES: Record<ShapeKind, string> = {
  rounded: 'Rounded box', rect: 'Box', pill: 'Pill', ellipse: 'Ellipse', diamond: 'Diamond', hexagon: 'Hexagon', parallelogram: 'Parallelogram',
  database: 'Database', document: 'Document', cloud: 'Cloud', person: 'Person', text: 'Words only',
}
const SIDES = [['top', Position.Top], ['right', Position.Right], ['bottom', Position.Bottom], ['left', Position.Left]] as const
const COLOR_NAMES = { white: 'White', yellow: 'Yellow', peach: 'Peach', pink: 'Pink', green: 'Green', blue: 'Blue', purple: 'Purple' } as const

export function ShapeCard({ id, data, selected, width, height }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const shape: ShapeData = data.shape ?? { kind: 'rounded', text: '' }
  // a shape just made by hand, still empty, opens ready to type
  const [editing, setEditing] = useState(() => !shape.text && !!data.born && Date.now() - data.born < 2500 && !data.madeBy)
  const [draft, setDraft] = useState(shape.text)
  const box = useRef<HTMLTextAreaElement>(null)
  // (closing the box blurs it too: the words are kept once, not twice, so one Undo takes them back)
  const closed = useRef(false)
  // the words when editing began: only typing makes a write (an agent's change meanwhile isn't reverted by a bare blur)
  const startText = useRef(shape.text)
  useEffect(() => {
    if (editing) {
      closed.current = false
      startText.current = shape.text
      setDraft(shape.text)
      requestAnimationFrame(() => box.current?.focus())
    }
  }, [editing]) // eslint-disable-line react-hooks/exhaustive-deps
  const done = (keep: boolean) => {
    if (closed.current) return
    closed.current = true
    setEditing(false)
    if (keep && draft !== startText.current) board.setShape(id, { text: draft })
  }
  // (gone from view while typing, as when Claude shows another board: the words are kept)
  const doneRef = useRef(done)
  doneRef.current = done
  useEffect(() => () => doneRef.current(true), [])
  const w = width ?? 240
  const h = height ?? 120
  const kind = shape.kind
  const words = kind === 'text'
  const locked = !!data.locked
  // words are never cut off: a shape too short for its words grows to fit them (and can't be made shorter than them)
  const rf = useReactFlow()
  const wordsBox = useRef<HTMLDivElement>(null)
  const resizing = useRef(false)
  const [settled, setSettled] = useState(0)
  useLayoutEffect(() => {
    const el = wordsBox.current
    if (words || editing || !el || resizing.current) return
    const need = Math.ceil(el.scrollHeight) + 8
    if (need <= h + 1) return
    rf.setNodes(ns => (ns.some(n => n.id === id && (n.height ?? 0) < need) ? ns.map(n => (n.id === id ? { ...n, height: need } : n)) : ns))
    board.persist()
  }, [words, editing, shape.text, shape.size, w, h, settled]) // eslint-disable-line react-hooks/exhaustive-deps

  // folded: its first words, not the shape cut short
  if (data.folded) {
    const first = shape.text.split('\n').map(l => l.replace(/^#+\s*/, '').replace(/[*_`]/g, '').replace(/^\s*[-•]\s+/, '').trim()).find(Boolean) || (data.diagram ? 'A diagram' : 'A shape')
    return (
      <div className="card is-bare is-folded shape-folded">
        <div className="bare-label card-drag">
          <span className="bare-title truncate">{first}</span>
          {data.diagram && <span className="bare-sub">diagram</span>}
        </div>
      </div>
    )
  }

  return (
    <>
      {/* a dot just outside each side, on hover: drag from it to another card for an arrow */}
      {SIDES.map(([side, pos]) => (
        <Tip label="Drag to another card for an arrow" key={side}><Handle id={side} type="source" position={pos} className={`link-handle link-${side}`} /></Tip>
      ))}
      {!locked && <NodeResizer minWidth={24} minHeight={20} isVisible={!!selected && !editing} lineClassName="rz-line" handleClassName="rz-handle" onResizeStart={() => ((resizing.current = true), board.remember())} onResizeEnd={() => ((resizing.current = false), board.persist(), setSettled(t => t + 1))} />}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className={cn('shape card-drag', `shape-k-${kind}`, words && 'is-words', shape.hollow && 'is-hollow', selected && 'is-selected', `shape-size-${shape.size ?? 'body'}`, shape.ink && `shape-ink-${shape.ink}`)}
            style={{ textAlign: shape.align ?? (words ? 'left' : 'center') }}
            onDoubleClick={() => !locked && setEditing(true)}
            data-testid="shape"
          >
            <ShapeOutline shape={shape} w={w} h={h} />
            <div ref={wordsBox} className={cn('shape-words', `shape-pad-${kind}`)}>
              {editing ? (
                <textarea
                  ref={box}
                  className="shape-edit nodrag nowheel"
                  value={draft}
                  aria-label="The shape's words"
                  placeholder="Type a label"
                  onChange={e => setDraft(e.target.value)}
                  onBlur={e => {
                    // (React Flow focuses the card itself just after a double-click picks it: that isn't leaving the words)
                    const to = e.relatedTarget as HTMLElement | null
                    if (to && to.contains(e.currentTarget)) return void e.currentTarget.focus()
                    done(true)
                  }}
                  onKeyDown={e => {
                    e.stopPropagation()
                    if (e.key === 'Escape') done(false)
                    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) done(true)
                  }}
                />
              ) : shape.text ? (
                <ShapeWords text={shape.text} />
              ) : (
                <p className="shape-empty">Double-click to type</p>
              )}
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-56" aria-label="Shape">
          {!words && (
            <>
              <div className="sticky-swatches" role="group" aria-label="Fill">
                {SHAPE_COLORS.map(c => (
                  <Tip label={COLOR_NAMES[c]} key={c}><ContextMenuItem aria-label={COLOR_NAMES[c]} className={cn('sticky-swatch', (shape.color ?? 'white') === c && !shape.hollow && 'is-on')} style={{ background: `var(--shape-${c})` }} onSelect={() => board.setShape(id, { color: c, hollow: undefined })} /></Tip>
                ))}
              </div>
              <ContextMenuItem onSelect={() => board.setShape(id, { hollow: shape.hollow ? undefined : true })}>{shape.hollow ? 'Fill it' : 'Outline only'}</ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ContextMenuItem onSelect={() => setTimeout(() => setEditing(true), 60)} disabled={locked}>
            <Pencil strokeWidth={1.75} />
            Edit the words
          </ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger>Shape: {KIND_NAMES[kind]}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-48">
              <ContextMenuRadioGroup value={kind} onValueChange={v => board.setShape(id, { kind: v as ShapeKind })}>
                {SHAPE_KINDS.map(k => (
                  <ContextMenuRadioItem key={k} value={k}>
                    {KIND_NAMES[k]}
                  </ContextMenuRadioItem>
                ))}
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger>Words: {shape.align ?? (words ? 'left' : 'center')}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-40">
              <ContextMenuLabel>Line them up</ContextMenuLabel>
              <ContextMenuRadioGroup value={shape.align ?? (words ? 'left' : 'center')} onValueChange={v => board.setShape(id, { align: v as ShapeData['align'] })}>
                <ContextMenuRadioItem value="left">Left</ContextMenuRadioItem>
                <ContextMenuRadioItem value="center">Centre</ContextMenuRadioItem>
                <ContextMenuRadioItem value="right">Right</ContextMenuRadioItem>
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
          {!locked && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive" onSelect={() => board.removeCards([id])}>
                <Trash2 strokeWidth={1.75} />
                Remove
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </>
  )
}

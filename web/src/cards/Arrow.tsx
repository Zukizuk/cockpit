// An arrow from one card to another. It leaves and reaches whichever sides of the two cards face each other, so it
// follows them as they move, in right-angle legs with rounded corners. Double-click it (or right-click: Add a label)
// to name it; right-click for dashes, heads, which way it points, and taking it off.
import { useEffect, useRef, useState } from 'react'
import { EdgeLabelRenderer, useInternalNode, useStore, type EdgeProps, type InternalNode } from '@xyflow/react'
import { useBoardActions, type LinkEdge } from '../board'
import { onEvent } from '../lib'
import { ALONE, arrowBetween, boxOf, placesOf } from '../lib/arrow'
import { cn } from '@/lib/utils'

function box(n: InternalNode) {
  const { x, y } = n.internals.positionAbsolute
  return boxOf(x, y, n.measured?.width ?? n.width ?? 0, n.measured?.height ?? n.height ?? 0)
}
type Store = { nodes: unknown; edges: LinkEdge[]; nodeLookup: Map<string, InternalNode> }

let placed: { s: unknown; places: Map<string, string> } | null = null

/** Where every arrow sits on its sides, worked out once per change of the board's store, for all the arrows (each asks
 * with the same store); not kept longer: a card's measured size changes in React Flow's lookup without a new list of
 * cards. */
function placements(s: Store) {
  if (placed && placed.s === s) return placed.places
  const places = placesOf(s.edges, id => {
    const n = s.nodeLookup.get(id)
    return n && !n.hidden ? box(n) : null
  })
  placed = { s, places }
  return places
}

export function Arrow({ id, source, target, data, selected }: EdgeProps<LinkEdge>) {
  const a = useInternalNode(source)
  const b = useInternalNode(target)
  const board = useBoardActions()
  const [editing, setEditing] = useState(false)
  useEffect(() => onEvent('arrow-label', (d: { id?: string }) => d.id === id && setEditing(true)), [id])
  const A = a && box(a)
  const B = b && box(b)
  // a string, so the arrow draws again only when its place on a side changes (all of them are worked out together)
  const places = useStore(s => placements(s as unknown as Store).get(id) || ALONE)
  if (!A || !B) return null
  const { path, lx, ly, start, end } = arrowBetween(A, B, data, places)
  const heads = data?.heads
  const label = data?.label || ''
  return (
    <>
      {/* a wide invisible line to catch the pointer, then the line itself */}
      <path d={path} className="react-flow__edge-interaction" fill="none" strokeOpacity={0} strokeWidth={18} />
      <path d={path} className={cn('arrow-line', data?.dash && 'is-dashed', selected && 'is-selected', data?.color && `ink-${data.color}`)} fill="none" />
      {heads !== 'none' && <path d={end} className={cn('arrow-head', selected && 'is-selected', data?.color && `ink-${data.color}`)} />}
      {heads === 'both' && <path d={start} className={cn('arrow-head', selected && 'is-selected', data?.color && `ink-${data.color}`)} />}
      {(label || editing) && (
        <EdgeLabelRenderer>
          <div data-arrow={id} className={cn('arrow-label nodrag nopan', selected && 'is-selected', data?.color && `ink-${data.color}`)} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }} onDoubleClick={() => setEditing(true)}>
            {editing ? (
              <LabelInput
                value={label}
                onDone={v => {
                  setEditing(false)
                  if (v !== null && v.trim() !== label) board.setLink(id, { label: v.trim() })
                }}
              />
            ) : (
              label
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

/** The label being typed: Enter keeps it (empty takes it away), Esc leaves it as it was. */
function LabelInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const born = useRef(Date.now())
  const finish = (v: string | null) => {
    if (done.current) return
    done.current = true
    onDone(v)
  }
  // a closing menu hands focus back to where it was a moment later, so take it again
  useEffect(() => {
    const grab = () => {
      if (ref.current && document.activeElement !== ref.current) {
        ref.current.focus()
        ref.current.select()
      }
    }
    grab()
    const timers = [60, 160, 320].map(ms => window.setTimeout(grab, ms))
    return () => timers.forEach(t => window.clearTimeout(t))
  }, [])
  return (
    <input
      ref={ref}
      defaultValue={value}
      placeholder="Add a label"
      aria-label="Arrow label"
      maxLength={200}
      size={Math.max(6, value.length + 1)}
      onInput={e => (e.currentTarget.size = Math.max(6, e.currentTarget.value.length + 1))}
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        else if (e.key === 'Escape') finish(null)
      }}
      // just opened from a menu, focus may be handed back to it once more: take it again then
      onBlur={e => (Date.now() - born.current < 450 ? window.setTimeout(() => ref.current?.focus(), 0) : finish(e.currentTarget.value))}
    />
  )
}

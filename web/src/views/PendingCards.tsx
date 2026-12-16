// A link or picture pasted on the board shows where it lands at once, as a card that's still filling in ("Reading the
// page…"), instead of nothing until the server has read it (Rauch's optimistic thumbnails; Notion's upload placeholder).
// The real card takes its place when it's ready. Drawn in the board's own coordinates (React Flow's ViewportPortal).
import { useSyncExternalStore } from 'react'
import { ViewportPortal } from '@xyflow/react'
import { Globe, Image as ImageIcon } from 'lucide-react'

export type Pending = { id: string; x: number; y: number; w: number; label: string; kind: 'link' | 'picture' }
let list: Pending[] = []
const subs = new Set<() => void>()
const changed = () => subs.forEach(f => f())

/** A card about to come at a place on the board (its top-left, as addCard places it); returns how to take it away. */
export function pendingCard(p: Omit<Pending, 'id'>) {
  const id = Math.random().toString(36).slice(2)
  list = [...list, { ...p, id }]
  changed()
  return () => {
    list = list.filter(x => x.id !== id)
    changed()
  }
}

export function PendingCards() {
  const now = useSyncExternalStore(
    f => (subs.add(f), () => void subs.delete(f)),
    () => list,
  )
  if (!now.length) return null
  return (
    <ViewportPortal>
      {now.map(p => {
        const Icon = p.kind === 'link' ? Globe : ImageIcon
        return (
          <div key={p.id} className="pending-card glass" style={{ transform: `translate(${p.x}px, ${p.y}px)`, width: p.w }} role="status" aria-label={p.kind === 'link' ? 'Reading the page' : 'Adding the picture'}>
            <Icon className="size-4 shrink-0 opacity-70" strokeWidth={1.5} />
            <span className="truncate">{p.kind === 'link' ? `Reading the page… ${p.label}` : 'Adding the picture…'}</span>
          </div>
        )
      })}
    </ViewportPortal>
  )
}

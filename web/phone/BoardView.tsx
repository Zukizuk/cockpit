// The board as it's laid out, to move about in: two fingers bring it closer, a tap opens a card.
import { useMemo, useRef } from 'react'
import { Maximize } from 'lucide-react'
import { Laid, laidOut } from './Laid'
import { boxOf, roundAll } from './rows'
import type { PhoneIndex } from './store'
import { Zoom, type ZoomHandle } from './Zoom'

/** A card drawn smaller than this on the screen can't be told from its neighbours: a tap brings that part closer. */
const TAPPABLE = 40

export function BoardView({ index, onOpen }: { index: PhoneIndex; onOpen: (id: string) => void }) {
  const layout = useMemo(() => laidOut(index.cards.filter(c => !c.away), index.drawings, 60), [index])
  const zoom = useRef<ZoomHandle>(null)
  const k = useRef(1)
  if (!layout.shown.length)
    return (
      <div className="ask is-in">
        <h1>Nothing is laid out on it yet</h1>
      </div>
    )
  const tap = (px: number, py: number) => {
    const [x, y] = [px + layout.x, py + layout.y]
    const at = { x: -layout.x, y: -layout.y }
    const show = (b: { x: number; y: number; w: number; h: number }) => zoom.current?.show({ ...b, x: b.x + at.x, y: b.y + at.y })
    const on = (b: { x: number; y: number; w: number; h: number }, edge = 0) => x >= b.x - edge && x <= b.x + b.w + edge && y >= b.y - edge && y <= b.y + b.h + edge
    const groups = layout.shown.filter(c => c.t === 'section').sort((a, b) => (a.w ?? 0) * (a.h ?? 0) - (b.w ?? 0) * (b.h ?? 0))
    const group = groups.find(c => on({ ...boxOf(c), y: (c.y ?? 0) - 34 / Math.min(1, k.current) }))
    const named = group && y < (group.y ?? 0) + 6
    // (the one on top, as it's drawn: later ones over earlier ones; a finger is wide, so near it counts too)
    const cards = layout.shown.filter(c => c.t !== 'section').reverse()
    const card = named ? undefined : (cards.find(c => on(boxOf(c))) ?? cards.find(c => on(boxOf(c), 10 / k.current)))
    if (card) {
      const all = card.dia ? roundAll(layout.shown.filter(c => c.dia === card.dia).map(boxOf)) : boxOf(card)
      if (Math.max(all.w, all.h) * k.current >= TAPPABLE && Math.min(all.w, all.h) * k.current >= TAPPABLE * 0.4) onOpen(card.id)
      else show(group ? boxOf(group) : { x: all.x - 400, y: all.y - 400, w: all.w + 800, h: all.h + 800 })
      return true
    }
    if (named) {
      show({ ...boxOf(group), y: (group.y ?? 0) - 40, h: (group.h ?? 0) + 40 })
      return true
    }
    return false
  }
  return (
    <div className="board-view">
      <Zoom ref={zoom} w={layout.w} h={layout.h} free most={1} label="The board" onTap={tap} onView={v => void (k.current = v)}>
        <Laid layout={layout} links={index.links} drawings={index.drawings} />
      </Zoom>
      <button type="button" className="round float" aria-label="See all of it" onClick={() => zoom.current?.whole()}>
        <Maximize strokeWidth={1.75} />
      </button>
    </div>
  )
}

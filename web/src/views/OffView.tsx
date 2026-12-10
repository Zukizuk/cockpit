// Cards out of view are never lost from sight: a small chip at the edge they are past says how many, and a click glides
// there. When nothing at all is in view but the board has cards, a box in the middle says where they are. (Seen 10 Dec:
// an agent tidied a private sticky away and took its own cards off, and the board looked empty until Bring together.)
import { useEffect, useState } from 'react'
import { useOnViewportChange, useReactFlow, useStore, type ReactFlowState } from '@xyflow/react'
import { useBoard, sectionOf, type CardNode } from '../board'
import { useThrottledStore } from '../flowMemo'
import { viewJump } from './Navigator'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'

export type Side = 'top' | 'right' | 'bottom' | 'left'
type Box = { id: string; x: number; y: number; w: number; h: number }

const WHERE: Record<Side, string> = { top: 'further up', right: 'to the right', bottom: 'further down', left: 'to the left' }
const ARROW = { top: ArrowUp, right: ArrowRight, bottom: ArrowDown, left: ArrowLeft }

/** The cards wholly outside the view, by the side they are past (one past a corner goes to the side it is furthest
 *  past), and how many are in view at all. */
export function offView(cards: Box[], view: { x: number; y: number; w: number; h: number }) {
  const sides: Record<Side, Box[]> = { top: [], right: [], bottom: [], left: [] }
  let inView = 0
  const cx = view.x + view.w / 2
  const cy = view.y + view.h / 2
  for (const c of cards) {
    if (c.x < view.x + view.w && c.x + c.w > view.x && c.y < view.y + view.h && c.y + c.h > view.y) {
      inView++
      continue
    }
    const dx = (c.x + c.w / 2 - cx) / (view.w / 2)
    const dy = (c.y + c.h / 2 - cy) / (view.h / 2)
    sides[Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top'].push(c)
  }
  return { sides, inView }
}

/** The one of these nearest the middle of the view. */
const nearest = (cards: Box[], view: { x: number; y: number; w: number; h: number }) => {
  const cx = view.x + view.w / 2
  const cy = view.y + view.h / 2
  const d = (c: Box) => Math.hypot(c.x + c.w / 2 - cx, c.y + c.h / 2 - cy)
  return cards.reduce((a, b) => (d(b) < d(a) ? b : a))
}

// the cards as they stand, one box for a section with all it holds (a card in a section isn't counted again)
const cardsOf = (s: ReactFlowState) => s.nodes as CardNode[]

export function OffView() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const nodes = useThrottledStore(cardsOf, { ms: 250 })
  const width = useStore(s => s.width)
  const height = useStore(s => s.height)
  // looked at when a pan or zoom ends, not on every frame of it
  const [moved, setMoved] = useState(0)
  const [moving, setMoving] = useState(false)
  useOnViewportChange({ onStart: () => setMoving(true), onEnd: () => (setMoving(false), setMoved(m => m + 1)) })
  const [state, setState] = useState<ReturnType<typeof offView> | null>(null)

  useEffect(() => {
    if (!width || !height || board.focusing) return setState(null)
    const shown = nodes.filter(n => !n.hidden)
    const boxes = shown
      .filter(n => !sectionOf(n, shown))
      .map(n => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.measured?.width ?? n.width ?? 300, h: n.measured?.height ?? n.height ?? 280 }))
    const { x, y, zoom } = rf.getViewport()
    setState(boxes.length ? offView(boxes, { x: -x / zoom, y: -y / zoom, w: width / zoom, h: height / zoom }) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, moved, width, height, board.focusing, board.space])

  if (!state || moving) return null
  const view = () => {
    const { x, y, zoom } = rf.getViewport()
    return { x: -x / zoom, y: -y / zoom, w: width / zoom, h: height / zoom }
  }
  // the view glides to the nearest of them, at the zoom it has (Z, Esc or Alt+← comes back)
  const goTo = (cards: Box[]) => {
    const c = nearest(cards, view())
    viewJump()
    void rf.setCenter(c.x + c.w / 2, c.y + c.h / 2, { zoom: rf.getZoom(), duration: 320 })
  }
  const sides = (Object.keys(state.sides) as Side[]).filter(s => state.sides[s].length)
  const out = sides.flatMap(s => state.sides[s])
  const most = sides.reduce<Side | undefined>((a, s) => (!a || state.sides[s].length > state.sides[a].length ? s : a), undefined)
  const n = (k: number) => `${k} card${k === 1 ? '' : 's'}`
  return (
    <div className="offview" aria-label="Cards out of view">
      {sides.map(s => {
        const Arrow = ARROW[s]
        const k = state.sides[s].length
        return (
          <button key={s} type="button" className={`offview-chip offview-${s} glass`} aria-label={`${n(k)} ${WHERE[s]}: go there`} title={`${n(k)} ${WHERE[s]}`} onClick={() => goTo(state.sides[s])}>
            {(s === 'top' || s === 'left') && <Arrow aria-hidden />}
            <span>{k}</span>
            {(s === 'bottom' || s === 'right') && <Arrow aria-hidden />}
          </button>
        )
      })}
      {state.inView === 0 && most && (
        <div className="offview-empty glass" role="status">
          <p>
            Nothing in view. {sides.length === 1 ? `${n(out.length)} ${out.length === 1 ? 'is' : 'are'} ${WHERE[most]}.` : `${n(out.length)} are elsewhere on this board.`}
          </p>
          <button type="button" onClick={() => goTo(out)}>
            Go there
          </button>
        </div>
      )}
    </div>
  )
}

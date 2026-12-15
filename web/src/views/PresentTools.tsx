// The presenter's tools while a tour is shown (TourPlayer's keys L and D): a red laser dot that follows the pointer, and a
// pen whose strokes fade out by themselves. Both sit over the board and under the tour's panel.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type Stroke = { id: number; pts: string; fading: boolean }
const HOLD = 3000
const FADE = 700

/** The dot: follows the pointer over the whole screen, lets every click through, and hides the board's own cursor. */
export function Laser() {
  const dot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    document.body.classList.add('present-laser')
    const move = (e: PointerEvent) => {
      const el = dot.current
      if (!el) return
      el.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
      el.style.opacity = '1'
    }
    addEventListener('pointermove', move, true)
    return () => {
      removeEventListener('pointermove', move, true)
      document.body.classList.remove('present-laser')
    }
  }, [])
  return createPortal(<div ref={dot} className="present-laser-dot" aria-hidden />, document.body)
}

/** The pen: drag to draw; each stroke is held for a few seconds once finished, then fades and goes. */
export function Pen() {
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const live = useRef<number | null>(null)
  const next = useRef(1)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const id = next.current++
    live.current = id
    setStrokes(s => [...s, { id, pts: `${e.clientX},${e.clientY}`, fading: false }])
  }
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const id = live.current
    if (id == null) return
    setStrokes(s => s.map(x => (x.id === id ? { ...x, pts: `${x.pts} ${e.clientX},${e.clientY}` } : x)))
  }
  const up = () => {
    const id = live.current
    if (id == null) return
    live.current = null
    timers.current.push(
      setTimeout(() => setStrokes(s => s.map(x => (x.id === id ? { ...x, fading: true } : x))), HOLD),
      setTimeout(() => setStrokes(s => s.filter(x => x.id !== id)), HOLD + FADE),
    )
  }
  return createPortal(
    <svg className="present-pen" aria-hidden onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {strokes.map(s => (
        <polyline key={s.id} className={s.fading ? 'is-fading' : undefined} points={s.pts.includes(' ') ? s.pts : `${s.pts} ${s.pts}`} />
      ))}
    </svg>,
    document.body,
  )
}

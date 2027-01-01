// Something bigger than the phone, looked at with two fingers: a picture, a diagram, the board itself. It starts whole
// (or as wide as the screen), a pinch or a double tap brings it closer, and a finger moves it about. While there is
// nothing more of it to one side, a finger that way is left to the page: it turns to the next card.
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'
import { cn } from '../src/lib/utils'

type View = { x: number; y: number; k: number }
type Box = { x: number; y: number; w: number; h: number }
export type ZoomHandle = { /** Brings a part of it into view, as big as fits. */ show: (part: Box) => void; whole: () => void }

const CLOSER = 5
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * `w` and `h`: its own size. `wide`: starts as wide as the screen, however tall (a long screenshot). `free`: every
 * finger moves it, and it can be moved past its edges (the board). `onTap`: a tap at a point of it, in its own
 * measure; true when that did something.
 */
export function Zoom({ w, h, wide = false, free = false, most = 1, onTap, onView, label, className, children, ref }: { w: number; h: number; wide?: boolean; free?: boolean; most?: number; onTap?: (x: number, y: number) => boolean; onView?: (k: number) => void; label?: string; className?: string; children: ReactNode; ref?: Ref<ZoomHandle> }) {
  const box = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const view = useRef<View>({ x: 0, y: 0, k: 1 })
  const size = useRef({ W: 0, H: 0, whole: 1 })
  const live = useRef({ onTap, onView })
  live.current = { onTap, onView }
  const moving = useRef(0)

  /** Kept where some of it always shows: inside its edges, or (free) no further out than half the screen. */
  const within = useCallback(
    (v: View): View => {
      const { W, H } = size.current
      const one = (at: number, room: number, long: number) => {
        if (free) return Math.min(room * 0.5, Math.max(room * 0.5 - long, at))
        return long <= room ? (room - long) / 2 : Math.min(0, Math.max(room - long, at))
      }
      return { k: v.k, x: one(v.x, W, w * v.k), y: one(v.y, H, h * v.k) }
    },
    [free, w, h],
  )
  const paint = useCallback((v: View) => {
    view.current = v
    if (layer.current) layer.current.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`
  }, [])
  const settle = useCallback(() => {
    const el = layer.current
    if (!el) return
    el.style.willChange = ''
    el.style.setProperty('--k', String(view.current.k))
    live.current.onView?.(view.current.k)
  }, [])
  const stop = () => {
    cancelAnimationFrame(moving.current)
    moving.current = 0
  }
  /** Moves there in a moment. */
  const glideTo = useCallback(
    (to: View) => {
      stop()
      const from = view.current
      const end = within(to)
      if (still()) {
        paint(end)
        return settle()
      }
      const start = performance.now()
      if (layer.current) layer.current.style.willChange = 'transform'
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / 280)
        const e = 1 - (1 - t) ** 3
        // (the size changes evenly to the eye when its logarithm does; the place follows it)
        const k = from.k * (end.k / from.k) ** e
        const f = end.k === from.k ? e : (k - from.k) / (end.k - from.k)
        paint({ k, x: from.x + (end.x - from.x) * f, y: from.y + (end.y - from.y) * f })
        if (t < 1) moving.current = requestAnimationFrame(step)
        else settle()
      }
      moving.current = requestAnimationFrame(step)
    },
    [paint, settle, within],
  )
  const wholeView = useCallback((): View => {
    const { W, H, whole } = size.current
    return { k: whole, x: (W - w * whole) / 2, y: wide && h * whole > H ? 0 : (H - h * whole) / 2 }
  }, [w, h, wide])

  useImperativeHandle(
    ref,
    () => ({
      whole: () => glideTo(wholeView()),
      show: part => {
        const { W, H, whole } = size.current
        const k = Math.min(Math.max(whole, Math.min((W - 32) / part.w, (H - 48) / part.h)), 1.4)
        glideTo({ k, x: (W - part.w * k) / 2 - part.x * k, y: (H - part.h * k) / 2 - part.y * k })
      },
    }),
    [glideTo, wholeView],
  )

  // whole at first, and again when the screen turns (unless it was brought closer: then it stays as it is)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => {
      const [W, H] = [el.clientWidth, el.clientHeight]
      if (!W || !H) return
      const before = size.current.whole
      const atWhole = !size.current.W || Math.abs(view.current.k - before) < before * 0.02
      const inside = free ? 24 : 0
      size.current = { W, H, whole: Math.min(most, wide ? W / w : Math.min((W - inside) / w, (H - inside) / h)) }
      stop()
      paint(atWhole ? wholeView() : within(view.current))
      settle()
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [w, h, wide, free, most, paint, settle, within, wholeView])

  useEffect(() => {
    const el = box.current
    if (!el) return
    type Touchy = { clientX: number; clientY: number }
    const at = (t: Touchy) => {
      const r = el.getBoundingClientRect()
      return { x: t.clientX - r.left, y: t.clientY - r.top }
    }
    const limit = (k: number) => Math.min(Math.max(k, size.current.whole), Math.max(size.current.whole * CLOSER, 2.5))
    let mode: '' | 'ask' | 'move' | 'pinch' | 'page' = ''
    let from = { x: 0, y: 0, t: 0, view: view.current, apart: 1 }
    let far = 0
    let trail: { x: number; y: number; t: number }[] = []
    let tapped = { x: 0, y: 0, t: 0 }

    const begin = (p: { x: number; y: number }, t: number) => {
      stop()
      mode = 'ask'
      far = 0
      from = { ...p, t, view: view.current, apart: 1 }
      trail = [{ ...p, t }]
    }
    const pinch = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => {
      mode = 'pinch'
      far = 99
      from = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, t, view: view.current, apart: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }
      if (layer.current) layer.current.style.willChange = 'transform'
    }
    /** Whether there's more of it the way this finger goes. */
    const more = (dx: number, dy: number) => {
      if (free) return true
      const { W, H } = size.current
      const v = view.current
      if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? v.x < -0.5 : v.x + w * v.k > W + 0.5
      return dy > 0 ? v.y < -0.5 : v.y + h * v.k > H + 0.5
    }
    const move = (p: { x: number; y: number }, t: number) => {
      const [dx, dy] = [p.x - from.x, p.y - from.y]
      far = Math.max(far, Math.hypot(dx, dy))
      if (mode === 'ask') {
        if (!dx && !dy) return view.current.k > size.current.whole * 1.02 || free
        mode = more(dx, dy) ? 'move' : 'page'
        if (mode === 'move' && layer.current) layer.current.style.willChange = 'transform'
      }
      if (mode !== 'move') return false
      paint(within({ k: from.view.k, x: from.view.x + dx, y: from.view.y + dy }))
      trail = [...trail.filter(q => t - q.t < 90), { ...p, t }]
      return true
    }
    /** Let go while moving: it runs on a little. */
    const runOn = () => {
      const [a, b] = [trail[0], trail[trail.length - 1]]
      const dt = b.t - a.t
      let vx = dt > 8 ? (b.x - a.x) / dt : 0
      let vy = dt > 8 ? (b.y - a.y) / dt : 0
      if (Math.hypot(vx, vy) < 0.15 || still()) return settle()
      let last = performance.now()
      const step = (now: number) => {
        const ms = Math.min(40, now - last)
        last = now
        const v = view.current
        const next = within({ k: v.k, x: v.x + vx * ms, y: v.y + vy * ms })
        if (next.x === v.x) vx = 0
        if (next.y === v.y) vy = 0
        paint(next)
        const slow = 0.996 ** ms
        vx *= slow
        vy *= slow
        if (Math.hypot(vx, vy) > 0.02) moving.current = requestAnimationFrame(step)
        else settle()
      }
      moving.current = requestAnimationFrame(step)
    }
    const tap = (p: { x: number; y: number }, t: number) => {
      const v = view.current
      const twice = t - tapped.t < 320 && Math.hypot(p.x - tapped.x, p.y - tapped.y) < 32
      if (!twice && live.current.onTap?.((p.x - v.x) / v.k, (p.y - v.y) / v.k)) return
      tapped = twice ? { x: 0, y: 0, t: 0 } : { ...p, t }
      if (!twice) return
      // twice: closer to that spot, or back to the whole of it
      if (v.k > size.current.whole * 1.05) return glideTo(wholeView())
      const k = limit(Math.max(size.current.whole * 2.5, Math.min(1, size.current.whole * 4)))
      glideTo({ k, x: p.x - ((p.x - v.x) / v.k) * k, y: p.y - ((p.y - v.y) / v.k) * k })
    }

    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault()
        pinch(at(e.touches[0]), at(e.touches[1]), e.timeStamp)
      } else if (e.touches.length === 1) begin(at(e.touches[0]), e.timeStamp)
    }
    const drag = (e: TouchEvent) => {
      if (mode === 'pinch') {
        e.preventDefault()
        if (e.touches.length < 2) return
        const [a, b] = [at(e.touches[0]), at(e.touches[1])]
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        const k = limit((from.view.k * Math.hypot(a.x - b.x, a.y - b.y)) / from.apart)
        const f = k / from.view.k
        paint(within({ k, x: mid.x - (from.x - from.view.x) * f, y: mid.y - (from.y - from.view.y) * f }))
      } else if (e.touches.length === 1 && move(at(e.touches[0]), e.timeStamp)) e.preventDefault()
    }
    const end = (e: TouchEvent) => {
      if (e.touches.length === 1 && mode === 'pinch') return begin(at(e.touches[0]), e.timeStamp)
      if (e.touches.length) return
      if (mode !== 'pinch' && far < 9 && e.timeStamp - from.t < 500 && e.type === 'touchend') {
        // (ours: no click comes after it)
        e.preventDefault()
        tap(from, e.timeStamp)
      } else if (mode === 'move') runOn()
      else settle()
      mode = ''
    }
    // with a mouse or a trackpad (a computer, or an iPad's keyboard)
    const wheel = (e: WheelEvent) => {
      const v = view.current
      if (!e.ctrlKey && !e.metaKey && !free && !more(-e.deltaX, -e.deltaY)) return
      e.preventDefault()
      stop()
      if (e.ctrlKey || e.metaKey) {
        const p = at(e)
        const k = limit(v.k * 0.99 ** e.deltaY)
        paint(within({ k, x: p.x - ((p.x - v.x) / v.k) * k, y: p.y - ((p.y - v.y) / v.k) * k }))
      } else paint(within({ k: v.k, x: v.x - e.deltaX, y: v.y - e.deltaY }))
      settle()
    }
    const press = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button) return
      begin(at(e), e.timeStamp)
      const on = (m: PointerEvent) => void move(at(m), m.timeStamp)
      const up = (u: PointerEvent) => {
        removeEventListener('pointermove', on)
        removeEventListener('pointerup', up)
        if (far < 5) tap(from, u.timeStamp)
        else if (mode === 'move') runOn()
        mode = ''
      }
      addEventListener('pointermove', on)
      addEventListener('pointerup', up)
    }
    el.addEventListener('touchstart', start, { passive: false })
    el.addEventListener('touchmove', drag, { passive: false })
    el.addEventListener('touchend', end, { passive: false })
    el.addEventListener('touchcancel', end)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', press)
    return () => {
      stop()
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', drag)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', press)
    }
  }, [w, h, free, paint, settle, within, glideTo, wholeView])

  return (
    <div ref={box} className={cn('zoom', free && 'is-free', className)} role="group" aria-label={label}>
      <div ref={layer} className="zoom-layer" style={{ width: w, height: h }}>
        {children}
      </div>
    </div>
  )
}

// A panel that comes up from the bottom of the screen: the boards to choose from, a table's row in full.
import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Closed by a tap outside it, by pulling it down, or with Esc. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    panel.current?.focus({ preventScroll: true })
    // (ahead of the card under it, which Esc would close)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      close.current()
    }
    addEventListener('keydown', key, true)
    return () => {
      removeEventListener('keydown', key, true)
      before?.focus?.({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    const el = panel.current
    if (!el) return
    let from: { x: number; y: number; t: number } | null = null
    let by = 0
    const start = (e: TouchEvent) => {
      // (only from the top of what's in it: lower down, a pull scrolls back up)
      from = e.touches.length === 1 && (scroll.current?.scrollTop ?? 0) <= 0 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp } : null
      by = 0
    }
    const move = (e: TouchEvent) => {
      if (!from) return
      const dy = e.touches[0].clientY - from.y
      if (!by && (dy < 4 || Math.abs(e.touches[0].clientX - from.x) > dy)) return void (Math.abs(dy) > 8 && (from = null))
      e.preventDefault()
      by = Math.max(1, dy)
      el.style.transition = 'none'
      el.style.transform = `translateY(${by}px)`
    }
    const end = (e: TouchEvent) => {
      if (!from || !by) return
      const quick = by / Math.max(1, e.timeStamp - from.t) > 0.5
      from = null
      el.style.transition = ''
      if (by > el.offsetHeight * 0.3 || (quick && by > 30)) {
        el.style.transform = 'translateY(100%)'
        setTimeout(() => close.current(), 180)
      } else el.style.transform = ''
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [])
  return createPortal(
    <div className="sheet-over" onClick={e => e.target === e.currentTarget && onClose()}>
      <div ref={panel} className="sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <span className="sheet-grip" aria-hidden />
        <div ref={scroll} className="sheet-scroll">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}

// A card, full screen, and the ones either side of it a swipe away. The list it was opened from keeps its order while
// it's open, whatever arrives meanwhile; each card in it is shown as it is now.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ExternalLink, Eye, EyeOff, Monitor, Smartphone } from 'lucide-react'
import { cn } from '../src/lib/utils'
import { kindOf } from './Faces'
import type { PageLook } from './PageView'
import { OldStrip } from './Old'
import { bareRow, hides, type Row } from './rows'
import { View } from './Views'
import { whenOf } from './words'

export function Open({ rows, first, top, stopped, onClose, onSeen, onOpen, find }: { rows: Row[]; first: number; /** nothing is open over it */ top: boolean; /** the board is an old copy, since then */ stopped?: number; onClose: () => void; onSeen: (row: Row) => void; onOpen: (ids: string[], at: number) => void; find: (id: string) => Row | undefined }) {
  const pager = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(first)
  /** How each page that's ready is laid out (the one being looked at has a button for it in the bar). */
  const [looks, setLooks] = useState<Record<string, PageLook | null>>({})
  const onLook = useCallback((id: string, look: PageLook | null) => setLooks(all => ({ ...all, [id]: look })), [])
  const [held, setHeld] = useState(false)
  const now = useRef(at)
  now.current = at
  // (hidden on the board: shown only once it's asked for, and hidden again as soon as another is looked at)
  const [bare, setBare] = useState('')
  const asked = (r: Row) => (r.id === bare ? bareRow(r) : r)
  const row = rows[at] && asked(rows[at])

  const seen = useRef(onSeen)
  seen.current = onSeen
  useEffect(() => {
    if (row && !row.left) seen.current(row)
  }, [row?.id, row?.at, row?.left]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setBare(''), [row?.id, top])

  // where it is, kept when the screen turns (only then: an iPhone's own bars come and go as a finger moves)
  useLayoutEffect(() => {
    const el = pager.current
    if (!el) return
    let wide = 0
    const place = () => {
      if (el.clientWidth === wide) return
      wide = el.clientWidth
      el.scrollLeft = now.current * wide
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /** Goes to a card by itself. (The phone's own smooth scroll stops half way when the screen is touched meanwhile.) */
  const gliding = useRef(0)
  const go = useCallback((to: number) => {
    const el = pager.current
    if (!el || to < 0 || to >= rows.length) return
    cancelAnimationFrame(gliding.current)
    const start = el.scrollLeft
    const since = performance.now()
    const whole = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 280
    el.style.scrollSnapType = 'none'
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - since) / whole))
      el.scrollLeft = start + (to * el.clientWidth - start) * (1 - (1 - k) ** 3)
      gliding.current = k < 1 ? requestAnimationFrame(step) : 0
      if (k === 1) el.style.scrollSnapType = ''
    }
    gliding.current = requestAnimationFrame(step)
  }, [rows.length])
  useEffect(() => () => cancelAnimationFrame(gliding.current), [])

  const touched = useRef(false)
  const still = useRef(0)
  const onScroll = () => {
    const el = pager.current!
    const i = Math.min(rows.length - 1, Math.max(0, Math.round(el.scrollLeft / Math.max(1, el.clientWidth))))
    if (i !== now.current) setAt(i)
    settle()
  }
  /** Left between two cards, with no finger on it: on to the nearer one. */
  const settle = () => {
    clearTimeout(still.current)
    still.current = window.setTimeout(() => {
      const el = pager.current
      if (!el || touched.current || gliding.current || from.current !== null) return
      if (Math.abs(el.scrollLeft - now.current * el.clientWidth) > 2) go(now.current)
    }, 220)
  }

  // brought closer with two fingers (the phone's own way): a finger then moves about in it, and turns no page
  useEffect(() => {
    const v = visualViewport
    if (!v) return
    const on = () => setHeld(v.scale > 1.02)
    v.addEventListener('resize', on)
    return () => v.removeEventListener('resize', on)
  }, [])

  /** A finger going sideways over an agent's page, which keeps its touches to itself: it says so, and this follows. */
  const from = useRef<number | null>(null)
  const onSwipe = useCallback((dx: number, ms?: number) => {
    const el = pager.current
    if (!el || (visualViewport?.scale ?? 1) > 1.02) return
    if (from.current === null) {
      // (taken hold of while it was still on its way: from there)
      cancelAnimationFrame(gliding.current)
      gliding.current = 0
      from.current = now.current
    }
    const start = from.current
    const wide = el.clientWidth
    el.style.scrollSnapType = 'none'
    if (ms === undefined) return void (el.scrollLeft = start * wide - dx)
    from.current = null
    const far = Math.abs(dx) > wide * 0.33 || (Math.abs(dx) > 24 && Math.abs(dx) / ms > 0.35)
    go(Math.min(rows.length - 1, Math.max(0, start + (far ? -Math.sign(dx) : 0))))
  }, [go, rows.length])

  const lifted = (e: React.TouchEvent) => {
    touched.current = e.touches.length > 0
    settle()
  }

  useEffect(() => {
    if (!top) return
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return
      if (e.key === 'ArrowRight') go(now.current + 1)
      else if (e.key === 'ArrowLeft') go(now.current - 1)
      else if (e.key === 'Escape') onClose()
      else return
      e.preventDefault()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [go, onClose, top])

  if (!row) return null
  const c = row.card
  const look = looks[c.id]
  return (
    <div className="open" role="dialog" aria-modal="true" aria-label={row.title}>
      <header className="bar">
        <button type="button" className="round" aria-label="Back to the list" onClick={onClose} autoFocus>
          <ChevronLeft strokeWidth={1.75} />
        </button>
        <button type="button" className="bar-title" aria-label={`${row.title}: to the top`} onClick={() => (look ? look.top() : pager.current?.querySelector('.leaf.is-here .leaf-scroll')?.scrollTo({ top: 0, behavior: 'smooth' }))}>
          <b>{row.title}</b>
          <small>{[kindOf(c, !!row.all), ...(row.left ? ['no longer on the board'] : [row.away ? 'tucked away' : '', row.by, row.at ? whenOf(row.at, Date.now()) : ''])].filter(Boolean).join(' · ')}</small>
        </button>
        {look && (
          <button type="button" className="round" aria-label={look.wide ? 'Lay it out for the phone' : 'See it as on the computer'} onClick={() => look.set(!look.wide)}>
            {look.wide ? <Smartphone strokeWidth={1.75} /> : <Monitor strokeWidth={1.75} />}
          </button>
        )}
        {bare === row.id ? (
          <button type="button" className="round" aria-label="Hide it again" onClick={() => setBare('')}>
            <EyeOff strokeWidth={1.75} />
          </button>
        ) : (
          // (a card says it itself, where its contents would be)
          row.all && hides(row) && (
            <button type="button" className="round" aria-label="Show what's hidden in it" onClick={() => setBare(row.id)}>
              <Eye strokeWidth={1.75} />
            </button>
          )
        )}
        {c.url && c.fmt !== 'link' && (
          <a className="round" href={c.url} target="_blank" rel="noopener noreferrer" aria-label="Open the page it's from">
            <ExternalLink strokeWidth={1.75} />
          </a>
        )}
        {rows.length > 1 && (
          <span className="bar-count" aria-label={`${at + 1} of ${rows.length}`}>
            {at + 1}/{rows.length}
          </span>
        )}
      </header>
      {stopped && <OldStrip since={stopped} />}
      <div ref={pager} className={cn('pager', held && 'is-held')} onScroll={onScroll} onTouchStart={() => void (touched.current = true)} onTouchEnd={lifted} onTouchCancel={lifted}>
        {rows.map((r, i) => (
          <section key={r.id} className={cn('leaf', i === at && 'is-here')} inert={i !== at} aria-label={asked(r).title}>
            {Math.abs(i - at) <= 1 && <View row={asked(r)} here={i === at && top} onBare={() => setBare(r.id)} onSwipe={onSwipe} onLook={onLook} onOpen={onOpen} find={find} />}
          </section>
        ))}
      </div>
    </div>
  )
}

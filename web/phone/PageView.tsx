// An agent's page on the phone: it runs sealed off, as on the board, with what was typed in it there. Laid out for the
// phone's width when it can be; one made for a wide screen is laid out as wide as it needs and drawn smaller, so none of
// it is cut off (two fingers bring it closer).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { say } from './toast'

/** Put in each page: says how wide it is, keeps its links from leading the frame astray, and hands on a finger that
 *  goes sideways where nothing in the page does (it turns to the next card). Nothing of the phone's page is in its reach. */
const helper = (y: number) => `<script>(function () {
  if (window.parent === window) return
  var tell = function (m) { parent.postMessage(m, '*') }
  // (a page changed on the computer while it's read: the new one starts where the old one was)
  var start = ${y}
  if (start) addEventListener('load', function () { if (!window.scrollY) scrollTo(0, start) })
  var moved = 0
  addEventListener('scroll', function () {
    if (!moved) moved = setTimeout(function () { moved = 0; tell({ cockpitPhone: 'at', y: Math.round(window.scrollY) }) }, 300)
  }, { passive: true })
  // (its title in the bar above was pressed: back to the top, of the page or of the part of it that scrolls)
  addEventListener('message', function (e) {
    if (e.source !== parent || !e.data || e.data.cockpitPhone !== 'top') return
    var top = { top: 0, behavior: 'smooth' }
    for (var p = document.elementFromPoint(innerWidth / 2, innerHeight / 2); p; p = p.parentElement) p.scrollTo(top)
    scrollTo(top)
  })
  addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]')
    if (!a || e.defaultPrevented) return
    var href = a.getAttribute('href') || ''
    if (href.charAt(0) === '#') {
      // (not a step in the phone's history: going back closes the page, wherever in it you are)
      e.preventDefault()
      location.replace(location.href.split('#')[0] + href)
    } else if (/^https?:/i.test(href)) { a.target = '_blank'; a.rel = 'noopener noreferrer' }
    else if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) { e.preventDefault(); tell({ cockpitPhone: 'link' }) }
  })
  var said = 0
  function measure() {
    var d = document.documentElement, b = document.body
    var w = Math.max(d.scrollWidth, b ? b.scrollWidth : 0)
    if (w === said) return
    said = w
    tell({ cockpitPhone: 'wide', w: w, have: d.clientWidth })
  }
  var soon = 0
  function later() { clearTimeout(soon); soon = setTimeout(measure, 120) }
  addEventListener('load', later)
  addEventListener('resize', function () { said = 0; later() })
  document.addEventListener('DOMContentLoaded', function () {
    later()
    if (window.ResizeObserver) new ResizeObserver(later).observe(document.body || document.documentElement)
  })
  var from = null
  var sideways = function (el, dx) {
    for (var p = el; p && p.nodeType === 1; p = p.parentElement) {
      if (/^(INPUT|TEXTAREA|SELECT|CANVAS)$/.test(p.tagName) || p.isContentEditable) return true
      var root = p === document.documentElement || p === document.body
      var o = getComputedStyle(p)
      if (/none|pan-y|pinch-zoom/.test(o.touchAction)) return true
      if ((root ? !/hidden|clip/.test(o.overflowX) : /auto|scroll/.test(o.overflowX)) && p.scrollWidth > p.clientWidth + 1 && (dx < 0 ? p.scrollLeft + p.clientWidth < p.scrollWidth - 1 : p.scrollLeft > 0)) return true
    }
    return false
  }
  addEventListener('touchstart', function (e) {
    from = e.touches.length === 1 ? { x: e.touches[0].screenX, y: e.touches[0].screenY, el: e.target, t: e.timeStamp, on: 0 } : null
  }, { passive: true })
  addEventListener('touchmove', function (e) {
    if (!from) return
    var dx = e.touches[0].screenX - from.x, dy = e.touches[0].screenY - from.y
    if (!from.on) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      from.on = Math.abs(dx) > Math.abs(dy) * 1.2 && !e.defaultPrevented && !sideways(from.el, dx) ? 1 : -1
    }
    if (from.on < 0) return
    if (e.cancelable) e.preventDefault()
    tell({ cockpitPhone: 'swipe', dx: dx })
  }, { passive: false })
  function end(e) {
    if (from && from.on > 0) tell({ cockpitPhone: 'swipe', dx: e.changedTouches[0].screenX - from.x, ms: e.timeStamp - from.t, done: true })
    from = null
  }
  addEventListener('touchend', end)
  addEventListener('touchcancel', end)
})()</script>`

/** A page put in a frame as text has no address of its own: what's said from there ("#settings", in a link or a script)
 *  would be said from the phone's page, and load that in the frame. */
const ITS_OWN = '<base href="about:srcdoc">'
/** (One that only says where its links open leaves that as it is.) */
const HAS_ITS_OWN = /<base\b[^<>]{0,2000}?\shref/i

/** What was changed in a page while it's on the phone: kept until the phone's page closes, never sent anywhere. */
const typed = new Map<string, object>()
/** How a page was last looked at, when that was chosen: as on the computer, or for the phone. */
const chosen = new Map<string, boolean>()
let told = false
let frames = 0
const UNKNOWN = { ready: false, needs: 0, steps: 0 }

export type PageLook = { /** laid out as on the computer */ wide: boolean; set: (wide: boolean) => void; /** back to its top */ top: () => void }

/**
 * `boardWide`: how wide its card is on the board. `onSwipe`: a finger going sideways over it. `onLook`: says how it's
 * laid out, and how to change that (the button for it is in the bar above).
 */
export function PageView({ id, html, title, state, boardWide, onSwipe, onLook }: { id: string; html: string; title: string; state?: object; boardWide: number; onSwipe: (dx: number, ms?: number) => void; onLook: (id: string, look: PageLook | null) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const [asBoard, setAsBoard] = useState(() => chosen.get(id) ?? false)
  const read = useRef(0)
  // (one changed on the computer comes in a frame of its own: put in the same one it would be a step in the phone's
  // history, and going back would bring the old one before it closes)
  const { doc, n } = useMemo(() => {
    const head = /<head[^<>]*>/i.exec(html)
    const at = head ? head.index + head[0].length : 0
    return { doc: html.slice(0, at) + (HAS_ITS_OWN.test(html) ? '' : ITS_OWN) + helper(read.current) + html.slice(at), n: ++frames }
  }, [html])
  /** What's known of the page as it is now: whether it's there, and how wide it turned out to need. */
  const [known, setKnown] = useState({ of: 0, ...UNKNOWN })
  const { ready, needs } = known.of === n ? known : UNKNOWN
  const live = useRef({ state, onSwipe, n })
  live.current = { state, onSwipe, n }
  const learn = useCallback((what: (k: typeof UNKNOWN) => Partial<typeof UNKNOWN>) => {
    const of = live.current.n
    setKnown(k => {
      const was = k.of === of ? k : UNKNOWN
      return { ...was, of, ...what(was) }
    })
  }, [])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setRoom(r => (r.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    onLook(id, {
      wide: asBoard,
      set: w => {
        chosen.set(id, w)
        setAsBoard(w)
      },
      top: () => frame.current?.contentWindow?.postMessage({ cockpitPhone: 'top' }, '*'),
    })
    return () => onLook(id, null)
  }, [asBoard, id, onLook])

  useEffect(() => {
    const on = (m: MessageEvent) => {
      const win = frame.current?.contentWindow
      if (!win || m.source !== win || !m.data || typeof m.data !== 'object') return
      const d = m.data
      if (d.cockpitPage === 'hello') {
        learn(() => ({ ready: true }))
        win.postMessage({ cockpitPage: 'state', state: typed.get(id) ?? live.current.state ?? {}, id }, '*')
      } else if (d.cockpitPage === 'save' && d.state && typeof d.state === 'object') {
        typed.set(id, d.state)
        if (!told) say("What you change here isn't kept: change it on your computer")
        told = true
      } else if (d.cockpitPage === 'send') win.postMessage({ cockpitPage: 'sent', text: 'Sending works on your computer.' }, '*')
      else if (d.cockpitPhone === 'link') say('That one is on your computer')
      else if (d.cockpitPhone === 'at' && Number.isFinite(d.y)) read.current = Math.max(0, Math.round(d.y))
      else if (d.cockpitPhone === 'swipe' && Number.isFinite(d.dx)) live.current.onSwipe(d.dx, d.done ? Math.max(1, Number(d.ms) || 1) : undefined)
      // (a few times at most: what's sized by the frame's own width grows with it)
      else if (d.cockpitPhone === 'wide' && d.w > d.have + 6) learn(k => (k.steps < 3 ? { steps: k.steps + 1, needs: Math.min(1600, Math.ceil(d.w)) } : {}))
    }
    addEventListener('message', on)
    return () => removeEventListener('message', on)
  }, [id, learn])

  // what was typed in it on the computer since (unless it was changed here too)
  const first = useRef(state)
  useEffect(() => {
    if (state && state !== first.current && !typed.has(id)) frame.current?.contentWindow?.postMessage({ cockpitPage: 'sync', state, at: Date.now() }, '*')
    first.current = state
  }, [id, state])

  const wide = Math.max(room.w, needs, asBoard ? Math.max(boardWide, 980) : 0)
  const k = room.w ? room.w / wide : 1
  return (
    <div ref={box} className="page-view" data-ready={ready || undefined}>
      {room.w > 0 && (
        <iframe
          key={n}
          ref={frame}
          title={title}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals"
          srcDoc={doc}
          onLoad={() => learn(() => ({ ready: true }))}
          style={{ width: wide, height: room.h / k, transform: k === 1 ? undefined : `scale(${k})` }}
        />
      )}
    </div>
  )
}

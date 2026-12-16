// Where you stopped reading a long document, article or note full screen: kept per thing (in this window's storage),
// and the next time it opens it goes back there, as Kindle and YouTube do, saying so with "Start from the top". Only
// past the first tenth and before the end, and only while the file is as it was (a changed file starts at the top).
import { useEffect, useRef } from 'react'

const KEY = 'cockpit.readAt'
const KEEP = 200
type Place = { f: number; v?: number; at: number }

function readAll(): Record<string, Place> {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || '{}')
    return all && typeof all === 'object' ? all : {}
  } catch {
    return {}
  }
}
function save(key: string, place: Place | null) {
  const all = readAll()
  if (place) all[key] = place
  else delete all[key]
  const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP)
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch {
    // storage full or off: nothing kept
  }
}

/**
 * Keeps the reading place of `key` (version `v`: the file's mtime, so a changed file starts at the top) for the page
 * in `page`, whose scrolling box is the reader around it (a side when side by side). `ready`: its contents are drawn.
 * `say` tells the person it went back, with a way to the top.
 */
export function useReadingPlace(key: string, v: number | undefined, page: React.RefObject<HTMLElement | null>, ready: boolean, say: (text: string, top: () => void) => void) {
  const sayRef = useRef(say)
  sayRef.current = say
  useEffect(() => {
    const el = page.current?.closest<HTMLElement>('.reader-side, .reader')
    if (!ready || !el) return
    let live = true
    let back = false
    // back to where it was, once the contents are tall enough to hold that place (a converted document draws late)
    const saved = readAll()[key]
    if (saved && saved.f > 0.1 && saved.f < 0.98 && (saved.v === undefined || saved.v === v)) {
      let tries = 0
      const go = () => {
        if (!live) return
        const max = el.scrollHeight - el.clientHeight
        if (max < el.clientHeight && tries++ < 40) return void setTimeout(go, 50)
        if (max <= 0) return
        back = true
        el.scrollTop = saved.f * max
        sayRef.current('Back where you were', () => el.scrollTo({ top: 0, behavior: 'smooth' }))
      }
      requestAnimationFrame(go)
    }
    let t = 0
    const onScroll = () => {
      clearTimeout(t)
      t = window.setTimeout(() => {
        const max = el.scrollHeight - el.clientHeight
        // (a short page has no place to keep; read to the end, the next open starts at the top)
        if (max < el.clientHeight * 0.5) return
        const f = el.scrollTop / max
        save(key, f > 0.1 && f < 0.98 ? { f, ...(v !== undefined ? { v } : {}), at: Date.now() } : null)
      }, 400)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      live = false
      clearTimeout(t)
      el.removeEventListener('scroll', onScroll)
      void back
    }
  }, [key, v, ready, page])
}

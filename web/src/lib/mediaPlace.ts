// Where you stopped a video or a recording: kept per file (in this window's storage), and the next time it opens, on the
// board or full screen, it is there, as YouTube and podcast apps do. Only past the first half minute and before the last
// one, and only while the file is as it was. Dragged back to the start, it starts there.
import { useEffect } from 'react'

const KEY = 'cockpit.playedAt'
const KEEP = 200
const EDGE = 30
type Place = { t: number; v: string; at: number }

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
  if (!place && !all[key]) return
  if (place) all[key] = place
  else delete all[key]
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP))))
  } catch {
    // storage full or off: nothing kept
  }
}

/** Keeps the place in what `media` plays, and goes back to it when `src` (the file, `?v=` its version) opens. */
export function useMediaPlace(media: React.RefObject<HTMLMediaElement | null>, src: string) {
  useEffect(() => {
    const el = media.current
    if (!el || !src) return
    const [key, v = ''] = src.split('?')
    // (nothing is kept till it has been put back: a page closed before then would lose the place)
    let ready = false
    let last = 0
    const start = () => {
      ready = true
      const was = readAll()[key]
      if (was && was.v === v && el.currentTime < 1 && was.t < el.duration - EDGE) el.currentTime = was.t
    }
    const keep = () => {
      if (!ready || !Number.isFinite(el.duration)) return
      last = Date.now()
      const t = el.currentTime
      save(key, t > EDGE && t < el.duration - EDGE ? { t: Math.round(t * 10) / 10, v, at: last } : null)
    }
    // playing: every few seconds, so a window closed on it loses little
    const tick = () => Date.now() - last > 4000 && !el.paused && keep()
    if (el.readyState >= 1) start()
    else el.addEventListener('loadedmetadata', start, { once: true })
    for (const e of ['pause', 'seeked', 'ended']) el.addEventListener(e, keep)
    el.addEventListener('timeupdate', tick)
    return () => {
      el.removeEventListener('loadedmetadata', start)
      for (const e of ['pause', 'seeked', 'ended']) el.removeEventListener(e, keep)
      el.removeEventListener('timeupdate', tick)
      if (!el.paused) keep()
    }
  }, [media, src])
}

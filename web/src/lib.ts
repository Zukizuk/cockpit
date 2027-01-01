// Small shared helpers: routing, live events, data loading, time.
import { useCallback, useEffect, useRef, useState } from 'react'

// ---- routing (#/section/arg) ----------------------------------------------------------------------------

export type Section = 'library' | 'item' | 'note' | 'settings'
const SECTIONS: Section[] = ['library', 'item', 'note', 'settings']

export function parseHash(hash: string): { section: Section; arg: string } {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  const section = (SECTIONS as string[]).includes(parts[0]) ? (parts[0] as Section) : 'library'
  let arg = ''
  try {
    arg = parts.slice(1).map(decodeURIComponent).join('/')
  } catch {
    arg = ''
  }
  return { section, arg }
}

export function useRoute() {
  const [route, setRoute] = useState(() => parseHash(location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseHash(location.hash))
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])
  return route
}

export function hrefFor(section: Section, arg?: string) {
  return `#/${section}${arg ? `/${arg.split('/').map(encodeURIComponent).join('/')}` : ''}`
}

export function go(section: Section, arg?: string) {
  location.hash = hrefFor(section, arg)
}

// ---- live events from the server -----------------------------------------------------------------------

type Listener = (data: any) => void
const listeners = new Map<string, Set<Listener>>()

export function emit(name: string, data: any = {}) {
  listeners.get(name)?.forEach(fn => fn(data))
}

/** Listens outside React; returns the function that stops listening. */
export function onEvent(name: string, fn: Listener) {
  if (!listeners.has(name)) listeners.set(name, new Set())
  listeners.get(name)!.add(fn)
  return () => {
    listeners.get(name)?.delete(fn)
  }
}

export function useEvent(name: string, fn: Listener) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    const wrapped: Listener = d => ref.current(d)
    if (!listeners.has(name)) listeners.set(name, new Set())
    listeners.get(name)!.add(wrapped)
    return () => {
      listeners.get(name)?.delete(wrapped)
    }
  }, [name])
}

let source: EventSource | null = null
let loadedVersion = ''
/**
 * After an update the installer restarts the server and the events come back: if it's a new version, the page is
 * reloaded to run it, wherever the person is (Settings open or not, the update started here or elsewhere).
 */
async function reloadIfUpdated() {
  try {
    const v = String((await (await fetch('/api/health')).json()).version || '')
    if (!v) return
    if (!loadedVersion) loadedVersion = v
    else if (v !== loadedVersion) location.reload()
  } catch {
    // not up yet: the next open tries again
  }
}
/** The version running (known once the server has been asked). */
export const appVersion = () => loadedVersion
const last = new Map<string, any>()
/** The last data an event from the server carried (for a listener that starts after it came). */
export const lastEvent = (name: string) => last.get(name)
// When the server was last heard from (it sends a beat every 20 seconds). A connection that died without closing (the
// computer slept, the network changed) hears nothing: after a while it's opened again, so the window is never left deaf
// to agents' calls and the board's news while it looks connected.
let heardAt = Date.now()
const DEAF_AFTER = 70_000
let watching = false
function watchConnection() {
  if (watching) return
  watching = true
  const check = () => {
    if (!source || Date.now() - heardAt <= DEAF_AFTER) return
    source.close()
    source = null
    heardAt = Date.now()
    startEvents()
  }
  setInterval(check, 15_000)
  // back from sleep, or from behind other windows: looked at at once
  addEventListener('focus', check)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check())
}
export function startEvents() {
  if (source) return
  watchConnection()
  source = new EventSource('/api/events')
  source.addEventListener('beat', () => void (heardAt = Date.now()))
  for (const name of ['shown', 'page-rewritten', 'notes', 'opened', 'notice', 'outputs', 'journal', 'pinned', 'removed', 'snippets', 'hello', 'agent-call', 'agent-call-cancel', 'comments', 'tables', 'study', 'drafts', 'questions', 'agent-listening', 'agent-turns', 'chat', 'board', 'tasks', 'phone']) {
    source.addEventListener(name, e => {
      heardAt = Date.now()
      let data = {}
      try {
        data = JSON.parse((e as MessageEvent).data || '{}')
      } catch {
        // empty event
      }
      last.set(name, data)
      emit(name, data)
    })
  }
  source.onopen = () => {
    heardAt = Date.now()
    emit('connection', { up: true })
    void reloadIfUpdated()
  }
  source.onerror = () => emit('connection', { up: false })
}

// ---- data loading -----------------------------------------------------------------------------------------

export function useData<T>(load: () => Promise<T>, deps: unknown[], { refreshEvery = 0, refreshOn = [] as string[] } = {}) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const loadRef = useRef(load)
  loadRef.current = load
  const seq = useRef(0)
  // one load at a time: asked again while one runs, it runs once more after (never a pile of the same request)
  const running = useRef(false)
  const again = useRef(false)
  const waiters = useRef<(() => void)[]>([])
  // what was last given, as text: the same answer again changes nothing (no redraw of what shows it)
  const shown = useRef('')
  const [, bump] = useState(0)

  const reload = useCallback(async (): Promise<void> => {
    if (running.current) {
      // (whoever asks now waits for that next load: an answer from before their change isn't theirs)
      again.current = true
      return new Promise<void>(r => waiters.current.push(r))
    }
    running.current = true
    const mine = ++seq.current
    setLoading(true)
    try {
      const d = await loadRef.current()
      if (mine === seq.current) {
        let text = ''
        try {
          text = JSON.stringify(d)
        } catch {
          text = ''
        }
        if (!text || text !== shown.current) {
          shown.current = text
          setData(d)
        }
        setError('')
      }
    } catch (e: any) {
      if (mine === seq.current) setError(e?.message || String(e))
    } finally {
      if (mine === seq.current) setLoading(false)
      running.current = false
      if (again.current) {
        again.current = false
        const told = waiters.current.splice(0)
        void reload().finally(() => told.forEach(f => f()))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // (data set by hand, an optimistic change: what's shown is that now)
  const setDataKept = useCallback((v: T | null | ((x: T | null) => T | null)) => {
    shown.current = ''
    setData(v as T | null)
    bump(n => n + 1)
  }, [])

  useEffect(() => {
    setData(null)
    shown.current = ''
    // (another thing to load: what's running for the last one is left to finish, and ignored)
    running.current = false
    again.current = false
    waiters.current.splice(0).forEach(f => f())
    reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  useEffect(() => {
    if (!refreshEvery) return
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') reload()
    }, refreshEvery)
    return () => clearInterval(t)
  }, [refreshEvery, reload])

  // reload on the events named in refreshOn (whatever they are: shown, notes, pinned…): several arriving together are
  // one reload (on the next turn, so what an agent reads next is already fresh), and one asked while a reload runs
  // waits for it and runs once more
  const on = refreshOn.join(',')
  useEffect(() => {
    if (!on) return
    let t = 0
    const soon = () => {
      window.clearTimeout(t)
      t = window.setTimeout(() => void reload(), 0)
    }
    const stops = on.split(',').map(name => onEvent(name, soon))
    return () => {
      window.clearTimeout(t)
      stops.forEach(stop => stop())
    }
  }, [on, reload])

  return { data, error, loading, reload, setData: setDataKept }
}

// ---- time ---------------------------------------------------------------------------------------------------

export function ago(when: number | string | undefined, now = Date.now()) {
  if (!when) return ''
  const t = typeof when === 'number' ? when : Date.parse(when)
  if (!Number.isFinite(t)) return ''
  const s = Math.round((now - t) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  if (d < 7) return `${d} d ago`
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

/** A card's times as the board keeps them (GET /api/board/times): when it came on the board (none: before the board
 *  kept times, since then), who put it there, when it last changed (on the board, and its file). */
export type CardTimes = { found: boolean; added?: number; changed?: number; file?: number; by?: string; since?: number }
const dayOf = (t: number, now: number, near = true) => {
  const d = new Date(t)
  const day = (x: Date) => x.toDateString()
  const n = new Date(now)
  if (near && day(d) === day(n)) return `today at ${clock(t)}`
  if (near && day(d) === day(new Date(now - 864e5))) return `yesterday at ${clock(t)}`
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) })
}
/** "Added 12 Dec by Claude · changed 2 h ago"; a card from before the times were kept: "Added before 21 Dec". */
export function cardTimesLine(t: CardTimes, madeBy?: string, now = Date.now()): string {
  // (not saved yet: just made)
  if (!t.found) return `Added just now by ${madeBy || 'you'}`
  const by = t.by || madeBy
  const added = t.added ? `Added ${dayOf(t.added, now)} by ${by || 'you'}` : t.since ? `Added before ${dayOf(t.since, now, false)}${by ? ` by ${by}` : ''}` : `Added a while ago${by ? ` by ${by}` : ''}`
  const last = Math.max(t.changed ?? 0, t.file ?? 0)
  // (a note's file is written as it's made: that is not a change)
  const changed = last && (!t.added || last - t.added > 60_000) ? ` · changed ${ago(last, now)}` : ''
  return added + changed
}

export function clock(when: number | string | undefined) {
  if (!when) return ''
  const t = typeof when === 'number' ? when : Date.parse(when)
  return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export function bytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function useLocal<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(`cockpit.${key}`)
      return raw ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  })
  const set = useCallback(
    (v: T) => {
      setValue(v)
      try {
        localStorage.setItem(`cockpit.${key}`, JSON.stringify(v))
      } catch {
        // storage blocked: keep it for this visit
      }
    },
    [key],
  )
  return [value, set] as const
}

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function isNarrow() {
  return matchMedia('(max-width: 900px)').matches
}

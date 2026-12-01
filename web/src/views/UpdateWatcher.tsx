// Follows an install of a new version for as long as the page lives, not as long as Settings is open: when the new
// version answers, the page reloads into it. Always mounted (once, in App); the Updates section in Settings only starts
// the install (and says 'cockpit:update-started'), and this takes over. It also catches an install already running when
// the page loads (a reload mid-install), by asking once at start.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { get, type Config, type UpdateStatus } from '../api'

export function UpdateWatcher() {
  const [st, setSt] = useState<UpdateStatus | null>(null)
  const [asked, setAsked] = useState(0)
  const busy = st?.busy

  // once at start, and again whenever Settings says an install was started
  useEffect(() => {
    let live = true
    const ask = () =>
      get<UpdateStatus>('/api/update').then(
        s => live && setSt(s),
        () => {},
      )
    void ask()
    const started = () => void ask().then(() => live && setAsked(n => n + 1))
    addEventListener('cockpit:update-started', started)
    return () => {
      live = false
      removeEventListener('cockpit:update-started', started)
    }
  }, [])

  // while it downloads or installs: ask each second (a chained wait, so a slow answer never piles up)
  useEffect(() => {
    if (!busy) return
    let live = true
    let timer = 0
    const poll = async () => {
      try {
        const s = await get<UpdateStatus>('/api/update')
        if (live) setSt(s)
      } catch {
        // the server is being replaced
      }
      if (live) timer = window.setTimeout(poll, 1000)
    }
    timer = window.setTimeout(poll, 1000)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [busy, asked])

  return busy === 'installing' && st?.latest ? <Updating version={st.latest.version} /> : null
}

/** While the installer replaces the app: wait for the new version to answer, then load it. */
function Updating({ version }: { version: string }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const started = Date.now()
    let live = true
    let timer = 0
    const poll = async () => {
      if (Date.now() - started > 180_000) setSlow(true)
      try {
        const c = await get<Config>('/api/config')
        if (c.version === version) return location.reload()
      } catch {
        // the server is being replaced
      }
      if (live) timer = window.setTimeout(poll, 2000)
    }
    timer = window.setTimeout(poll, 2000)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [version])
  return createPortal(
    <div className="updating glass" role="status" aria-live="polite">
      <p className="text-[15px] font-medium">Updating to Cockpit {version}…</p>
      <p className="text-[13px] text-muted-foreground">
        {slow ? "This is taking longer than it should. If Cockpit doesn't come back, run the installer from the release page." : 'Cockpit will reopen in a moment. Your notes and board stay as they are.'}
      </p>
    </div>,
    document.body,
  )
}

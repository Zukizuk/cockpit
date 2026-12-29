// Follows an install of a new version for as long as the page lives, not as long as Settings is open: when the new
// version answers, the page reloads into it. Always mounted (once, in App); the Updates section in Settings only starts
// the install (and says 'cockpit:update-started'), and this takes over. It also catches an install already running when
// the page loads (a reload mid-install), by asking once at start. If the install stops, it says why, here, instead of
// the "Updating" note just going away (or waiting for a Cockpit that never comes back).
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { get, post, type UpdateStatus } from '../api'
import { useBoard, useBoardData } from '../board'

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

  // the first load after an update says so, once, with What's new (the update itself reloads the page without a word).
  // The first version this window ever sees is only noted: a new install has nothing to compare with. Only the version
  // a page loaded on counts: while an update installs, this page asks each second, so it heard the new version answer
  // before it reloaded, said Updated then (just before the restart) and noted it as seen, and the page after the reload
  // had nothing to say (18 Dec)
  const board = useBoard()
  const current = st?.current
  const noted = useRef(false)
  useEffect(() => {
    if (!current || noted.current) return
    noted.current = true
    const KEY = 'cockpit.seenVersion'
    let before: string | null = null
    try {
      before = localStorage.getItem(KEY)
      localStorage.setItem(KEY, current)
    } catch {
      return
    }
    if (before && before !== current) board.toast(`Updated to Cockpit ${current}`, { label: "What's new", run: () => board.openChangelog(), ms: 12_000 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])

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

  // the installer itself is running (not still unpacking): from here this server goes away and the new one answers
  const [installing, setInstalling] = useState('')
  useEffect(() => {
    if (busy === 'installing' && st?.step !== 'unzip' && st?.step !== 'start' && st?.latest) setInstalling(st.latest.version)
  }, [busy, st?.step, st?.latest])
  // stopped before the installer took over (the download, the unpacking, Windows not starting it): say why, unless
  // Settings is open, which says it already (beside Try again)
  const settingsOpen = useBoardData(d => d.settingsOpen)
  const [failed, setFailed] = useState('')
  const wasBusy = useRef(false)
  useEffect(() => {
    if (busy) wasBusy.current = true
    else if (wasBusy.current && st?.error && !installing) {
      wasBusy.current = false
      if (!settingsOpen) setFailed(st.error)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, st?.error, installing])
  useEffect(() => void (settingsOpen && setFailed('')), [settingsOpen])
  // the same as the button in Settings > Updates; the note goes, and comes back if it stops again
  const again = async () => {
    setFailed('')
    try {
      await post('/api/update/apply')
      dispatchEvent(new CustomEvent('cockpit:update-started'))
      board.toast('Trying the update again. Cockpit reopens when it is in')
    } catch (e: any) {
      setFailed(e.message)
    }
  }
  if (installing) return <Updating version={installing} onFailed={why => (setInstalling(''), setFailed(why))} />
  if (failed && !settingsOpen) return <UpdateFailed why={failed} onClose={() => setFailed('')} onAgain={again} />
  return null
}

/** While the installer replaces the app: wait for the new version to answer, then load it; if the install stops (the
 * server comes back as it was, with the reason), say so. */
function Updating({ version, onFailed }: { version: string; onFailed: (why: string) => void }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const started = Date.now()
    let live = true
    let timer = 0
    const poll = async () => {
      if (Date.now() - started > 180_000) setSlow(true)
      try {
        const s = await get<UpdateStatus>('/api/update')
        if (s.current === version) return location.reload()
        if (!s.busy && s.error) return onFailed(s.error)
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])
  return createPortal(
    <div className="updating glass" role="status" aria-live="polite">
      <p className="text-[15px] font-medium">Updating to Cockpit {version}…</p>
      <p className="text-[13px] text-muted-foreground">
        {slow ? "The update is taking a while. If Cockpit doesn't come back, run the installer from the release page." : 'Cockpit will reopen in a moment. Your notes and board stay as they are.'}
      </p>
    </div>,
    document.body,
  )
}

/** The update stopped: what went wrong, in the words the server has for it, until closed. */
function UpdateFailed({ why, onClose, onAgain }: { why: string; onClose: () => void; onAgain: () => void }) {
  return createPortal(
    <div className="updating glass" role="alert">
      <p className="text-[15px] font-medium">The update didn't install</p>
      <p className="text-[13px] text-muted-foreground">{why}</p>
      <p className="text-[13px] text-muted-foreground">Cockpit is still on the version you had.</p>
      <div className="flex justify-end gap-2 justify-self-end">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button size="sm" onClick={onAgain}>
          Try again
        </Button>
      </div>
    </div>,
    document.body,
  )
}

// The shelf: for what you won't come back to for a week or two. "Put away…" on a card or a section asks until when
// (until you bring it back, or a day); it leaves the board and the tray at the top, and waits on the shelf, a button
// in the bottom-left corner that lists what's on it, newest first, with when it was put away and when it comes back. On
// its day it comes back into the tray at the top, with a word that it's back. Only this space's.
import { useEffect, useRef, useState } from 'react'
import { useReactFlow, useStore } from '@xyflow/react'
import { CalendarDays, Package, SquareDashed } from 'lucide-react'
import { useBoard, spaceOf, type CardNode } from '../board'
import { memoNodes } from '../flowMemo'
import { emit, onEvent } from '../lib'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { tuckedTitle } from './TuckedTray'
import { Tip } from '../components/Tip'

/** Puts these cards away on the shelf at once (until brought back); the toast's "Pick a day…" asks until when. */
export const askPutAway = (ids: string[]) => ids.length && emit('shelf-ask', { ids })

const DAY = 86_400_000
/** The start of the day `days` from today, 8 in the morning (when it comes back). */
const dayFrom = (days: number) => {
  const d = new Date()
  d.setHours(8, 0, 0, 0)
  return d.getTime() + days * DAY
}
const nextMonday = () => {
  const d = new Date()
  const ahead = ((8 - d.getDay()) % 7) || 7
  return dayFrom(ahead)
}
const dayName = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const since = (t: number) => {
  const d = Math.floor((Date.now() - t) / DAY)
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 14 ? `${d} days ago` : `${Math.round(d / 7)} weeks ago`
}

/** The "Put away…" choice: until when. Mounted once. */
export function PutAwayDialog() {
  const board = useBoard()
  const [ids, setIds] = useState<string[]>([])
  const [date, setDate] = useState('')
  // put away straight off, no question first: a day, if one is wanted, is one click on the toast
  const boardRef = useRef(board)
  boardRef.current = board
  useEffect(() => onEvent('shelf-ask', (d: { ids: string[] }) => boardRef.current.tuck(d.ids, { pick: shelved => (setIds(shelved), setDate('')) })), [])
  const put = (until?: number) => {
    board.tuck(ids, { until })
    setIds([])
  }
  const n = ids.length
  const choices: [string, number][] = [
    ['Tomorrow', dayFrom(1)],
    ['Next week (Monday)', nextMonday()],
    ['In two weeks', dayFrom(14)],
  ]
  return (
    <Dialog open={n > 0} onOpenChange={o => !o && setIds([])}>
      <DialogContent className="put-away sm:max-w-sm" onKeyDown={e => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{n > 1 ? `Put these ${n} away until…` : 'Put it away until…'}</DialogTitle>
          <DialogDescription>Off the board and out of the tray, kept on the shelf at the top until you want it back.</DialogDescription>
        </DialogHeader>
        <div className="put-away-choices">
          <Button variant="secondary" className="justify-start" autoFocus onClick={() => put()}>
            <Package strokeWidth={1.75} />
            Until I bring it back
          </Button>
          {choices.map(([label, t]) => (
            <Button key={label} variant="ghost" className="justify-start" onClick={() => put(t)}>
              <CalendarDays strokeWidth={1.75} />
              {label}
              <span className="ml-auto text-muted-foreground">{dayName(t)}</span>
            </Button>
          ))}
          <form
            className="put-away-date"
            onSubmit={e => {
              e.preventDefault()
              if (date) put(new Date(`${date}T08:00`).getTime())
            }}
          >
            <input type="date" value={date} min={new Date(dayFrom(1)).toISOString().slice(0, 10)} onChange={e => setDate(e.target.value)} aria-label="Bring it back on" />
            <Button type="submit" variant="ghost" disabled={!date}>
              Back on that day
            </Button>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  )
}

type Row = { id: string; type: string; ref: string; color: string; at: number; until?: number }

// what is on the shelf in a space, and the days that are due: once for each change of the cards (not each pan frame)
const shelvedIn = memoNodes<string, string>((nodes, space) =>
  JSON.stringify(
    nodes
      .filter(n => n.data.tucked && n.data.shelf && spaceOf(n) === space)
      .map(n => [n.id, n.type, n.type === 'section' ? n.data.title || 'Group' : n.data.ref, n.data.color || '', n.data.shelf!.at, n.data.shelf!.until ?? 0]),
  ),
)
/** Back from the shelf, still tucked, in this space: ShelfClock puts them on the board. */
const returning = memoNodes<string, string>((nodes, space) =>
  nodes
    .filter(n => n.data.back && n.data.tucked && !n.data.shelf && !n.data.inside && spaceOf(n) === space)
    .map(n => n.id)
    .join(','),
)
const dueIn = memoNodes<null, string>(nodes =>
  nodes
    .filter(n => n.data.shelf?.until)
    .map(n => `${n.id}:${n.data.shelf!.until}`)
    .join(','),
)

/** What's on the shelf in this space (for the tab and its list). */
export function useShelf() {
  const board = useBoard()
  const key = useStore(s => shelvedIn(s.nodes, board.space))
  return (JSON.parse(key) as [string, string, string, string, number, number][])
    .map(([id, type, ref, color, at, until]): Row => ({ id, type, ref, color, at, ...(until ? { until } : {}) }))
    .sort((a, b) => b.at - a.at)
}

/** Brings back into the tray what's due, now and every minute after (on any space: it waits in its own tray). */
export function ShelfClock() {
  const board = useBoard()
  const due = useStore(s => dueIn(s.nodes, null))
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    // every minute, and as soon as the window is back (after the PC slept, say)
    const tick = () => setNow(Date.now())
    const t = setInterval(tick, 60_000)
    addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  useEffect(() => {
    if (!due) return
    const back = due
      .split(',')
      .map(x => x.split(':'))
      .filter(([, u]) => Number(u) <= now)
      .map(([id]) => id)
    if (!back.length) return
    board.unshelf(back, 'due')
  }, [due, now, board])
  // Its day came: it comes onto the board where the user is looking (no card moves, the view stays), tagged "Back
  // from the shelf" until they touch it. It used to wait in the tray among the tucked tabs, where it went unseen.
  // One in another space comes out when that space is shown.
  const rf = useReactFlow<CardNode>()
  const here = useStore(s => returning(s.nodes, board.space))
  useEffect(() => {
    if (!here) return
    const ids = here.split(',')
    for (const id of ids) board.untuck(id, { quiet: true })
    const n = ids.length === 1 ? rf.getNode(ids[0]) : undefined
    const title = n ? tuckedTitle(board, String(n.type), n.type === 'section' ? n.data.title || 'Group' : n.data.ref) : ''
    board.toast(ids.length === 1 ? `Back from the shelf${title ? `: ${title}` : ''}` : `${ids.length} back from the shelf`)
  }, [here, board, rf])
  return null
}

/** The shelf, in the bottom-left corner: how many are on it, and the list to bring them back from. */
export function ShelfCorner() {
  const board = useBoard()
  const rows = useShelf()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  if (!rows.length) return null
  const words = q.trim().toLowerCase()
  const shown = rows.map(r => ({ ...r, title: tuckedTitle(board, r.type, r.ref) })).filter(r => !words || r.title.toLowerCase().includes(words))
  return (
    <Popover
      open={open}
      onOpenChange={o => {
        setOpen(o)
        if (!o) setQ('')
      }}
    >
      <PopoverTrigger asChild>
        <Tip label="The shelf: what you've put away for later"><button type="button" className="shelf-corner corner-pill glass">
          <Package className="size-[16px] shrink-0" strokeWidth={1.75} />
          Shelf
          <span className="shelf-count">{rows.length}</span>
        </button></Tip>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8} className="tuck-list w-80 p-1.5">
        <div className="shelf-head">On the shelf</div>
        {rows.length > 7 && (
          <input className="tuck-search" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Find something put away…" aria-label="Find something on the shelf" onKeyDown={e => e.stopPropagation()} />
        )}
        <div className="tuck-rows">
          {shown.map(r => {
            const sticky = r.type === 'note' && !/^(journal|drafts)\//.test(r.ref)
            return (
              <Tip label="Bring it back to the board" key={r.id}><button
                type="button"
                className="tuck-row shelf-row"
                onClick={() => {
                  board.untuck(r.id)
                  if (rows.length <= 1) setOpen(false)
                }}
              >
                {r.type === 'section' ? <SquareDashed className="size-3.5 shrink-0" strokeWidth={1.75} /> : <span className={cn('tuck-dot', sticky ? `paper-${r.color || board.prefs.stickyColor}` : 'is-plain')} />}
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                <span className="shelf-when">{r.until ? `back ${dayName(r.until)}` : since(r.at)}</span>
              </button></Tip>
            )
          })}
          {!shown.length && <div className="shelf-none">Nothing on the shelf matches.</div>}
        </div>
      </PopoverContent>
    </Popover>
  )
}

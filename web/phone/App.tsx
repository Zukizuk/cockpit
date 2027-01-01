// Cockpit on the phone: one board at a time, to look at. What agents made, newest first; everything, group by group; or
// the board as it's laid out. A tap opens a card full screen.
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronsUpDown, ClipboardPaste, KeyRound, LayoutDashboard, PanelTopClose, ScanQrCode, WifiOff } from 'lucide-react'
import { cn } from '../src/lib/utils'
import { Thumb, kindOf } from './Faces'
import { OldNotice } from './Old'
import { dayOf, fromAgents, inGroups, rowsOf, staysLine, type Group, type Row } from './rows'
import { newerPage } from './page'
import { Sheet } from './Sheet'
import { codeIn, current, enterCode, fetchAhead, isNew, keptValue, look, markSeen, useStore, type PhoneBoard } from './store'
import { Toast, say } from './toast'
import { agoOf, sinceOf, whenOf } from './words'

// (the viewer and the board's own drawing are most of the code: here a moment after the list)
const loadOpen = () => import('./Open')
const loadBoard = () => import('./BoardView')
const Scan = lazy(() => import('./Scan').then(m => ({ default: m.Scan })))
const Open = lazy(() => loadOpen().then(m => ({ default: m.Open })))
const BoardView = lazy(() => loadBoard().then(m => ({ default: m.BoardView })))

type Tab = 'agents' | 'all' | 'board'
const TABS: { tab: Tab; label: string }[] = [
  { tab: 'agents', label: 'From agents' },
  { tab: 'all', label: 'Everything' },
  { tab: 'board', label: 'Board' },
]
type Opened = { rows: Row[]; at: number }

/** The time, looked at again every half minute ("4 min ago"). */
function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && setNow(Date.now()), 30_000)
    const back = () => document.visibilityState === 'visible' && setNow(Date.now())
    document.addEventListener('visibilitychange', back)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  return now
}

export function App() {
  const { code, boards, ready, trouble } = useStore()
  return (
    <>
      {!code || trouble === 'code' ? (
        <AskCode why={code ? 'wrong' : 'first'} />
      ) : !ready ? (
        <div className="first-wait" aria-label="Opening your boards" />
      ) : boards.length ? (
        <Boards />
      ) : (
        <Nothing away={trouble === 'away'} />
      )}
      <Toast />
    </>
  )
}

/** No code yet, or one that opens nothing on the server (the computer has a new one). */
const ASKS = {
  first: ['Your boards, on your phone', 'They are locked with a code only your computer knows.'],
  wrong: ['This code opens nothing here', 'Your computer may have a new one by now.'],
  another: ['Enter a new code', "You only need this when your computer shows a new one. This phone keeps the one it has until then."],
}
const WRONG = {
  short: "That isn't a whole code: it has 16 letters and numbers.",
  nothing: 'This code opens nothing here.',
  paste: "Your phone didn't let Cockpit paste. Press and hold in the box, then Paste.",
  empty: "There's no code in what you copied. Press “Copy the code” in Cockpit first.",
}
function AskCode({ why, onDone }: { why: keyof typeof ASKS; onDone?: () => void }) {
  const [typed, setTyped] = useState('')
  const [bad, setBad] = useState<'' | keyof typeof WRONG>('')
  const [scanning, setScanning] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const go = async (text: string) => {
    const no = await enterCode(text)
    setBad(no)
    if (!no) onDone?.()
  }
  // (a whole code, or the link with it in, opens by itself: nothing more to press)
  const put = (text: string) => {
    setTyped(text)
    setBad('')
    if (codeIn(text)) void go(text)
  }
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (codeIn(text)) put(text)
      else setBad('empty')
    } catch {
      setBad('paste')
      box.current?.focus()
    }
  }
  return (
    <form className="ask" onSubmit={e => (e.preventDefault(), void go(typed))}>
      <KeyRound strokeWidth={1.5} aria-hidden />
      <h1>{ASKS[why][0]}</h1>
      <p>{ASKS[why][1]} On your computer, in Cockpit: Settings, Add-ons, “Boards on my phone”, then “Open it on my phone”.</p>
      <button type="button" className="wide-btn is-main" onClick={() => setScanning(true)}>
        <ScanQrCode strokeWidth={1.75} aria-hidden />
        Scan the code
      </button>
      <button type="button" className="wide-btn" onClick={() => void paste()}>
        <ClipboardPaste strokeWidth={1.75} aria-hidden />
        Paste it
      </button>
      <input ref={box} value={typed} onChange={e => put(e.target.value)} placeholder="or type it here" aria-label="Your code" autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" />
      {bad && (
        <p className="bad" role="alert">
          {WRONG[bad]}
        </p>
      )}
      {typed.trim() && (
        <button type="submit" className="wide-btn">
          Open
        </button>
      )}
      {scanning && (
        <Suspense fallback={null}>
          <Scan onClose={() => setScanning(false)} onCode={text => (setScanning(false), put(text))} />
        </Suspense>
      )}
    </form>
  )
}

const Nothing = ({ away }: { away: boolean }) => (
  <div className="ask">
    {away ? <WifiOff strokeWidth={1.5} aria-hidden /> : <LayoutDashboard strokeWidth={1.5} aria-hidden />}
    <h1>{away ? "Your server can't be reached" : 'No board here yet'}</h1>
    <p>{away ? 'Is Tailscale on? This opens by itself once it answers.' : 'On your computer, open the menu of a board and choose “Show on my phone”. It comes up here by itself.'}</p>
    {away && (
      <button type="button" className="wide-btn" onClick={() => void look()}>
        Try again
      </button>
    )}
  </div>
)

/** Made or changed by an agent since it was last opened here. (On an old copy, and among what's tucked away, nothing is news.) */
const isNews = (b: PhoneBoard, r: Row) => !b.stopped && !r.away && isNew(b.key, r)

/** The board shown last, or the one with the newest thing from an agent: an old copy only when there's no other. */
function firstBoard(boards: PhoneBoard[]) {
  const kept = boards.find(b => b.key === keptValue.get('board'))
  if (kept) return kept
  const newest = (b: PhoneBoard) => Math.max(0, ...(b.index?.cards ?? []).map(c => (c.by ? (c.at ?? 0) : 0)))
  return [...boards].sort((a, b) => Number(!!a.stopped) - Number(!!b.stopped) || newest(b) - newest(a))[0]
}

function Boards() {
  const { boards, trouble } = useStore()
  const now = useNow()
  const [key, setKey] = useState(() => firstBoard(boards).key)
  const board = boards.find(b => b.key === key) ?? firstBoard(boards)
  const index = board.index
  const [tab, setTab] = useState<Tab>(() => TABS.find(t => t.tab === keptValue.get('tab'))?.tab ?? 'agents')
  const [picking, setPicking] = useState(false)
  const [opened, setOpened] = useState<Opened[]>([])

  const rows = useMemo(() => (index ? rowsOf(index) : []), [index])
  const agents = useMemo(() => fromAgents(rows), [rows])
  const groups = useMemo(() => (index ? inGroups(index, rows) : []), [index, rows])
  const inOrder = useMemo(() => groups.flatMap(g => (g.away ? [] : g.rows)), [groups])
  const fresh = agents.filter(r => isNews(board, r))
  const freshOn = useCallback((b: PhoneBoard) => (b.index ? fromAgents(rowsOf(b.index)).filter(r => isNews(b, r)).length : 0), [])

  const pickTab = (t: Tab) => {
    setTab(t)
    keptValue.set('tab', t)
    scrollTo(0, 0)
  }
  const pickBoard = (b: PhoneBoard) => {
    setKey(b.key)
    keptValue.set('board', b.key)
    setPicking(false)
    scrollTo(0, 0)
  }

  // a card open is a step in the phone's history: going back (the edge of the screen, or a button) closes it
  useEffect(() => {
    if (history.state?.open) history.replaceState(null, '')
    const back = (e: PopStateEvent) => setOpened(all => all.slice(0, Number(e.state?.open) || 0))
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [])
  const depth = useRef(0)
  depth.current = opened.length
  /** The step each open card was opened from, by the browser's own name for it. */
  const from = useRef<string[]>([])
  const open = useCallback((list: Row[], at: number) => {
    if (!list[at]) return
    from.current[depth.current] = window.navigation?.currentEntry?.key ?? ''
    history.pushState({ open: depth.current + 1 }, '')
    setOpened(all => [...all, { rows: list, at }])
  }, [])
  // (straight to that step: a page open in the card may have made some of its own, a prototype going from screen to
  // screen, and one step back would only undo the last of those)
  const close = useCallback(() => {
    const step = from.current[depth.current - 1]
    if (!step) return history.back()
    const { committed, finished } = window.navigation.traverseTo(step)
    finished?.catch(() => {})
    committed?.catch((e: DOMException) => {
      if (e.name === 'AbortError') return
      // (that step is no longer there: a browser keeps so many, and the page made more)
      const left = depth.current - 1
      history.replaceState(left > 0 ? { open: left } : null, '')
      setOpened(all => all.slice(0, Math.max(0, left)))
    })
  }, [])
  // (what's open stays in its order, each card as it is now)
  const shown = useMemo(() => {
    const now = new Map(rows.map(r => [r.id, r]))
    return opened.map(o => ({ ...o, rows: o.rows.map(r => now.get(r.id) ?? { ...r, left: true }) }))
  }, [opened, rows])
  const find = useCallback((id: string) => rows.find(r => r.id === id || r.all?.some(c => c.id === id)), [rows])
  const openIds = useCallback((ids: string[], at: number) => open(ids.map(find).filter((r): r is Row => !!r), at), [find, open])
  const seen = useCallback((r: Row) => markSeen(board.key, [r], rows), [board.key, rows])
  // (the list behind a card doesn't move)
  useEffect(() => {
    document.documentElement.classList.toggle('is-open', opened.length > 0)
  }, [opened.length])

  useEffect(() => {
    document.title = board.name
  }, [board.name])
  // the newest from agents are fetched before they're opened, and the rest of the page's own code
  useEffect(() => {
    const t = setTimeout(() => {
      void loadOpen()
      void loadBoard()
      const soon = agents.filter(r => isNews(board, r)).slice(0, 12)
      void fetchAhead(soon.flatMap(r => (r.all ? [] : [r.card])).filter(c => (c.size ?? 0) < 4_000_000))
    }, 1200)
    return () => clearTimeout(t)
  }, [agents, board.key, board.stopped]) // eslint-disable-line react-hooks/exhaustive-deps
  usePull()
  useNewPage(opened.length === 0)

  const others = boards.some(b => b !== board && freshOn(b) > 0)
  return (
    <>
      <div className={cn('home', tab === 'board' && 'is-board', board.stopped && 'is-old')} inert={opened.length > 0}>
        <header className="top">
          <button type="button" className="board-name" aria-haspopup="dialog" onClick={() => setPicking(true)}>
            <h1>{board.name}</h1>
            <ChevronsUpDown strokeWidth={1.75} aria-hidden />
            {others && <i className="dot" aria-label="Something new on another board" />}
          </button>
        </header>
        <div className="seg-room">
          <div className="seg" role="tablist" aria-label="What to show">
            {TABS.map(t => (
              <button key={t.tab} type="button" role="tab" aria-selected={tab === t.tab} onClick={() => pickTab(t.tab)}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        {board.stopped ? (
          <OldNotice since={board.stopped} now={now} />
        ) : trouble === 'away' && (
          <p className="away">
            <WifiOff strokeWidth={1.75} aria-hidden />
            Your server can't be reached: this is from {whenOf(board.at, now)}. Is Tailscale on?
          </p>
        )}
        <main>
          {tab === 'agents' ? (
            <FromAgents rows={agents} fresh={fresh} board={board} now={now} onOpen={open} onAll={() => pickTab('all')} onSeenAll={() => markSeen(board.key, fresh, rows)} />
          ) : tab === 'all' ? (
            <Everything key={board.key} groups={groups} order={inOrder} board={board} now={now} onOpen={open} />
          ) : (
            index && (
              <Suspense fallback={<div className="wait" aria-label="Opening" />}>
                <BoardView key={board.key} index={index} onOpen={id => open(inOrder, inOrder.findIndex(r => r.id === id || r.all?.some(c => c.id === id)))} />
              </Suspense>
            )
          )}
          {tab === 'all' && <p className="stays">{staysLine(index?.stay)}</p>}
        </main>
      </div>
      {picking && (
        <Sheet label="Your boards" onClose={() => setPicking(false)}>
          <BoardList boards={boards} board={board} now={now} freshOn={freshOn} onPick={pickBoard} />
        </Sheet>
      )}
      <Suspense fallback={opened.length ? <div className="open"><div className="wait" aria-label="Opening" /></div> : null}>
        {shown.map((o, i) => (
          <Open key={i} rows={o.rows} first={o.at} top={i === opened.length - 1} stopped={board.stopped} onClose={close} onSeen={seen} onOpen={openIds} find={find} />
        ))}
      </Suspense>
    </>
  )
}

const Line = memo(function Line({ row, meta, isNew: fresh, onOpen }: { row: Row; meta: string; isNew: boolean; onOpen: () => void }) {
  return (
    <button type="button" className="row" onClick={onOpen}>
      <Thumb row={row} />
      <span className="row-words">
        <b>{row.title}</b>
        <small>{meta}</small>
      </span>
      {fresh && <i className="dot" aria-label="Not opened yet" />}
    </button>
  )
})
const metaOf = (r: Row, when: string) => [kindOf(r.card, !!r.all), r.by, when].filter(Boolean).join(' · ')

function FromAgents({ rows, fresh, board, now, onOpen, onAll, onSeenAll }: { rows: Row[]; fresh: Row[]; board: PhoneBoard; now: number; onOpen: (rows: Row[], at: number) => void; onAll: () => void; onSeenAll: () => void }) {
  if (!rows.length)
    return (
      <div className="ask is-in">
        <h1>Nothing from your agents yet</h1>
        <p>What Claude or another agent puts on this board comes up here, newest first.</p>
        <button type="button" className="wide-btn" onClick={onAll}>
          See everything on it
        </button>
      </div>
    )
  return (
    <>
      {fresh.length > 1 && (
        <button type="button" className="seen-all" onClick={onSeenAll}>
          <Check strokeWidth={2} aria-hidden />
          Mark all {fresh.length} as seen
        </button>
      )}
      {rows.map((r, i) => {
        const day = dayOf(r.at, now)
        const today = day === 'Today'
        return (
          <div key={r.id} className="line">
            {!today && (i === 0 || dayOf(rows[i - 1].at, now) !== day) && <h2 className="day">{day}</h2>}
            <Line row={r} meta={metaOf(r, today ? agoOf(r.at, now) : '')} isNew={isNews(board, r)} onOpen={() => onOpen(rows, i)} />
          </div>
        )
      })}
    </>
  )
}

function Everything({ groups, order, board, now, onOpen }: { groups: Group[]; order: Row[]; board: PhoneBoard; now: number; onOpen: (rows: Row[], at: number) => void }) {
  // what's tucked away is at the top, closed, as it is on the board: put away there, it's out of the way here too
  const [out, setOut] = useState(false)
  const put = groups.filter(g => g.away)
  const tucked = put.flatMap(g => g.rows)
  const list = (of: Group[], among: Row[]) =>
    of.map(g => (
      <section key={g.id}>
        {g.title && g.id !== 'tucked' && <h2 className={cn('day', g.color && `is-group paper-${g.color}`)}>{g.title}</h2>}
        {g.rows.map(r => (
          <div key={r.id} className="line">
            <Line row={r} meta={metaOf(r, r.by && dayOf(r.at, now) === 'Today' ? agoOf(r.at, now) : '')} isNew={isNews(board, r)} onOpen={() => onOpen(among, among.indexOf(r))} />
          </div>
        ))}
      </section>
    ))
  return (
    <>
      {tucked.length > 0 && (
        <div className={cn('put-away', out && 'is-out')}>
          <button type="button" aria-expanded={out} onClick={() => setOut(!out)}>
            <PanelTopClose strokeWidth={1.75} aria-hidden />
            <span>Tucked away</span>
            <small>{tucked.length}</small>
            <ChevronDown strokeWidth={1.75} aria-hidden />
          </button>
          {out && list(put, tucked)}
        </div>
      )}
      {order.length > 0 ? (
        list(groups.filter(g => !g.away), order)
      ) : (
        <div className="ask is-in">
          <h1>{tucked.length ? 'Everything on it is tucked away' : 'This board is empty'}</h1>
          <p>What you put on it on your computer comes up here by itself.</p>
        </div>
      )}
    </>
  )
}

/** Which board to look at; and what there is to know about the copies. */
function BoardList({ boards, board, now, freshOn, onPick }: { boards: PhoneBoard[]; board: PhoneBoard; now: number; freshOn: (b: PhoneBoard) => number; onPick: (b: PhoneBoard) => void }) {
  const [typing, setTyping] = useState(false)
  const several = new Set(boards.map(b => b.from)).size > 1
  if (typing) return <AskCode why="another" onDone={() => location.reload()} />
  const old = boards.filter(b => b.stopped)
  const list = (of: PhoneBoard[]) => (
    <ul className="board-list">
      {of.map(b => {
        const n = freshOn(b)
        return (
          <li key={b.key}>
            <button type="button" className={b.stopped ? 'is-old' : undefined} aria-current={b === board || undefined} onClick={() => onPick(b)}>
              <span>
                <b>{b.name}</b>
                <small>{[several && b.from, b.stopped ? `stopped updating ${sinceOf(b.stopped, now)}` : `sent ${whenOf(b.at, now)}`].filter(Boolean).join(' · ')}</small>
              </span>
              {n > 0 && <em>{n} new</em>}
              {b === board && <Check strokeWidth={2} aria-hidden />}
            </button>
          </li>
        )
      })}
    </ul>
  )
  return (
    <>
      {old.length < boards.length && list(boards.filter(b => !b.stopped))}
      {old.length > 0 && (
        <>
          <h2 className="board-list-old">Old copies</h2>
          {list(old)}
        </>
      )}
      <p className="quiet">
        Boards get here from your computer: “Show on my phone”, in each board's menu, for as many as you like. This is only to look at: nothing changes there.
      </p>
      <button type="button" className="link-btn" onClick={() => setTyping(true)}>
        Enter a new code
      </button>
    </>
  )
}

/** Pulled down past its top, the list asks the server now. (In a browser tab the browser does that by loading again.) */
function usePull() {
  useEffect(() => {
    let far = 0
    const on = () => void (far = Math.min(far, scrollY))
    const end = () => {
      if (far < -70) void look().then(() => say(current().trouble ? "Your server can't be reached" : 'Up to date'))
      far = 0
    }
    addEventListener('scroll', on, { passive: true })
    addEventListener('touchend', end)
    return () => {
      removeEventListener('scroll', on)
      removeEventListener('touchend', end)
    }
  }, [])
}

/** A page added to the Home Screen can stay open for days: looked at again after a while, it takes the newer page the
 *  computer has sent meanwhile, unless a card is open. */
function useNewPage(free: boolean) {
  const can = useRef(free)
  can.current = free
  useEffect(() => {
    let left = Date.now()
    const on = async () => {
      if (document.visibilityState !== 'visible') return void (left = Date.now())
      if (Date.now() - left < 600_000) return
      try {
        const page = await (await fetch('./', { cache: 'no-store' })).text()
        const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src')
        if (can.current && mine && /<script type="module"[^>]*\ssrc="/.test(page) && !page.includes(mine)) void newerPage()
      } catch {
        // no connection: the page that's here stays
      }
    }
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
}

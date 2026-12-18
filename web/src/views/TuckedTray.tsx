// Cards tucked away: small tabs hanging from the top edge of the screen, each with its card's title (a sticky note's
// in its paper). A click brings the card back to where it was. Only this space's. As many tabs as fit across the top
// show; the rest are under "N more", a list to search and bring back from, so none is ever out of reach.
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useReactFlow, useStore } from '@xyflow/react'
import { useBoard, spaceOf } from '../board'
import { memoNodes } from '../flowMemo'
import { ChevronDown, SquareDashed, StickyNote } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { Tip } from '../components/Tip'

/** Room kept on the right of the tabs for the "N more" button. */
const MORE_W = 104
/** The tray leaves this much of the window free (the space switcher on the left, the pill and window buttons right). */
const SIDES = 340

/** What a tucked card or section is called on its tab (and in the shelf's list). */
export function tuckedTitle(board: ReturnType<typeof useBoard>, type: string, ref: string) {
  if (type === 'section') return ref
  if (type === 'tour') return 'Tour'
  if (type === 'listen') return 'Listen'
  if (type === 'chat') return 'Chat'
  if (type === 'item') return board.items.find(x => x.id === ref)?.title || 'File'
  if (type === 'note') {
    if (/^journal\//.test(ref)) return `Journal ${ref.slice(8, 18)}`
    const n = board.notes?.notes.find(x => x.path === ref)
    return n?.title || n?.excerpt?.split('\n')[0] || 'Sticky note'
  }
  if (type === 'folder') return ref.split(/[\\/]/).filter(Boolean).pop() || 'Folder'
  if (type === 'table') return ref.split('/').pop()?.replace(/\.csv$/i, '') || 'Table'
  if (type === 'study') return ref.split('/').pop()?.replace(/\.json$/i, '') || 'Flashcards'
  if (type === 'draft') return ref.split('/').pop()?.replace(/\.json$/i, '') || 'Draft'
  return { tasks: 'Today', later: 'Later', snippets: 'Snippets', outputs: 'Outputs', tracker: `Tracker: ${ref}`, command: 'Command' }[type] || 'Card'
}

// what is tucked in a space, worked out once for each change of the cards (not on every frame of a pan)
const tuckedIn = memoNodes<string, string>((nodes, space) =>
  JSON.stringify(
    nodes
      .filter(n => n.data.tucked && !n.data.shelf && spaceOf(n) === space)
      // a section by its title (what's in it went with it)
      .map(n => [n.id, n.type, n.type === 'section' ? n.data.title || 'Group' : n.data.ref, n.data.color || '']),
  ),
)

export function TuckedTray() {
  const board = useBoard()
  const key = useStore(s => tuckedIn(s.nodes, board.space))
  const tucked = JSON.parse(key) as [string, string, string, string][]
  const tray = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(tucked.length)
  const [winW, setWinW] = useState(innerWidth)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const rf = useReactFlow()
  // A tab dragged down onto the board comes out where it's let go; a click (no drag) brings it back as before
  const [drag, setDrag] = useState<{ id: string; title: string; x: number; y: number } | null>(null)
  const dragged = useRef(false)
  const startDrag = (e: React.PointerEvent, id: string, title: string, onStart?: () => void) => {
    if (e.button !== 0) return
    const x0 = e.clientX
    const y0 = e.clientY
    dragged.current = false
    const move = (m: PointerEvent) => {
      if (!dragged.current && Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return
      if (!dragged.current) onStart?.()
      dragged.current = true
      setDrag({ id, title, x: m.clientX, y: m.clientY })
    }
    const up = (u: PointerEvent) => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', cancel)
      setDrag(null)
      // let go below the tray, on the board (not on another bar or panel): it comes out there
      if (dragged.current && u.clientY > 56 && (document.elementFromPoint(u.clientX, u.clientY) as HTMLElement | null)?.closest('.react-flow__pane, .react-flow__node')) {
        board.untuck(id, { at: rf.screenToFlowPosition({ x: u.clientX, y: u.clientY }) })
      }
    }
    const cancel = () => {
      dragged.current = false
      up(new PointerEvent('pointerup'))
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', cancel)
  }
  useLayoutEffect(() => {
    const on = () => setWinW(innerWidth)
    addEventListener('resize', on)
    return () => removeEventListener('resize', on)
  }, [])
  // how many tabs fit across: each tab is measured (the ones over are laid out unseen, so they keep their width)
  useLayoutEffect(() => {
    const el = tray.current
    if (!el) return
    const tabs = [...el.querySelectorAll<HTMLElement>('.tuck-tab')]
    const room = winW - SIDES
    let used = 0
    let n = 0
    for (const t of tabs) {
      const w = t.offsetWidth + 6
      const left = tabs.length - n - 1
      if (used + w > room - (left > 0 ? MORE_W : 0)) break
      used += w
      n++
    }
    setFit(n)
  }, [key, winW])
  if (!tucked.length) return null

  const titleOf = (type: string, ref: string) => tuckedTitle(board, type, ref)


  return (
    <div className="tuck-tray" role="toolbar" aria-label="Tucked away cards" ref={tray}>
      {tucked.map(([id, type, ref, color], i) => {
        const sticky = type === 'note' && !/^(journal|drafts)\//.test(ref)
        const title = titleOf(type, ref)
        // a section's tab is dashed, like the area it stands for, with its mark
        return (
          <Tip label={type === 'section' ? `The group "${title}", with what's in it: click to bring it back, or drag it onto the board` : `${title}: click to bring it back, or drag it onto the board`} key={id}><button
            type="button"
            className={cn('tuck-tab', i >= fit && 'is-over', drag?.id === id && 'is-dragging', sticky && `is-paper paper-${color || board.prefs.stickyColor}`, type === 'section' && 'is-section', type === 'section' && color && `paper-${color}`)}
            onPointerDown={e => startDrag(e, id, title)}
            onClick={() => {
              // the click that ends a drag isn't a click
              if (dragged.current) return void (dragged.current = false)
              board.untuck(id)
            }}
            tabIndex={i >= fit ? -1 : undefined}
            aria-hidden={i >= fit || undefined}
          >
            {type === 'section' && <SquareDashed className="size-3 shrink-0" strokeWidth={2} />}
            <span className="truncate">{title}</span>
          </button></Tip>
        )
      })}
      {drag &&
        createPortal(
          <div className="tuck-ghost" style={{ left: drag.x, top: drag.y }}>
            {drag.title}
          </div>,
          document.body,
        )}
      {fit < tucked.length && (
        <Popover
          open={open}
          onOpenChange={o => {
            setOpen(o)
            if (!o) setQ('')
          }}
        >
          <PopoverTrigger asChild>
            <Tip label="The rest of what's tucked away"><button type="button" className="tuck-tab tuck-more">
              {tucked.length - fit} more
              <ChevronDown className="size-3 shrink-0" strokeWidth={2} />
            </button></Tip>
          </PopoverTrigger>
          <PopoverContent align="end" className="tuck-list w-72 p-1.5">
            {tucked.length - fit > 7 && (
              <input className="tuck-search" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Find a tucked card…" aria-label="Find a tucked card" onKeyDown={e => e.stopPropagation()} />
            )}
            <div className="tuck-rows">
              {tucked
                .slice(fit)
                .map(([id, type, ref, color]) => ({ id, type, ref, color, title: titleOf(type, ref) }))
                .filter(t => !q.trim() || t.title.toLowerCase().includes(q.trim().toLowerCase()))
                .map(t => {
                  const sticky = t.type === 'note' && !/^(journal|drafts)\//.test(t.ref)
                  return (
                    <Tip label="Click to bring it back, or drag it onto the board" key={t.id}><button
                      type="button"
                      className={cn('tuck-row', drag?.id === t.id && 'is-dragging')}
                      // a row dragged out of the list comes out on the board where it's let go, as a tab does;
                      // the list closes as the drag starts so the board under it can take the drop
                      onPointerDown={e => startDrag(e, t.id, t.title, () => setOpen(false))}
                      onClick={() => {
                        if (dragged.current) return void (dragged.current = false)
                        board.untuck(t.id)
                        if (tucked.length - fit <= 1) setOpen(false)
                      }}
                    >
                      {t.type === 'section' ? (
                        <SquareDashed className="size-3.5 shrink-0" strokeWidth={1.75} />
                      ) : sticky ? (
                        <span className={cn('tuck-dot', `paper-${t.color || board.prefs.stickyColor}`)} />
                      ) : (
                        <StickyNote className="size-3.5 shrink-0 opacity-0" />
                      )}
                      <span className="truncate">{t.title}</span>
                    </button></Tip>
                  )
                })}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}

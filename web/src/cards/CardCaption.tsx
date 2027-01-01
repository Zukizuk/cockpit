// A card's caption: words about it for people (what it is, where its numbers come from, how to read it), not a
// conversation (that's its comments, for the user and Claude). Its first line peeks out above the card's top edge on a
// tab; a click opens all of it above the card, until a click elsewhere; pinned, it stays open. The user writes it here
// (the card's menu: Add a caption); Claude with the card's setCaption.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import { NotebookText, Pencil, Pin, PinOff, X } from 'lucide-react'
import { useBoardActions, type CaptionRoom, type CardData } from '../board'
import { CAPTION_MAX, type Caption } from '../api'
import { onEvent } from '../lib'
import { inline, ShapeWords } from '../lib/shape'
import { cn } from '@/lib/utils'
import { Tip } from '../components/Tip'

/** A caption's first line as its tab shows it: plain words, without marks (**bold**, a "- " or "# " in front). A number
 *  in front stays: it's what the card is called by ("3. Playground"). */
export const captionFirst = (text: string) =>
  (text.split('\n').find(l => l.trim()) ?? '')
    .replace(/^\s*(#+|[-*•])\s+/, '')
    .replace(/\*\*|__|[*`]/g, '')
    .trim()

/** A caption as its first line (shown bold, as its heading) and the rest. */
const split = (text: string) => {
  const lines = text.split('\n')
  const at = lines.findIndex(l => l.trim())
  return { first: at < 0 ? '' : lines[at].replace(/^\s*#+\s+/, ''), rest: at < 0 ? '' : lines.slice(at + 1).join('\n').trim() }
}

export function CardCaption({ nodeId, caption, hidden, room }: { nodeId: string; caption?: Caption; hidden?: boolean; room?: CaptionRoom }) {
  const board = useBoardActions()
  const rf = useReactFlow()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const tab = useRef<HTMLButtonElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const pinned = !!caption?.pin
  const text = caption?.text ?? ''
  // opened by the user (its tab, the menu, Edit): the view then moves as far as it takes to show all of it
  const reveal = useRef(false)
  const show = () => {
    reveal.current = true
    setOpen(true)
  }
  /** The open caption in sight, clear of the bars along the top and bottom: the board moves only as far as it takes
   *  (no further, and not at all when it already shows), as for a card put in a full view. */
  const keepInView = (duration: number) => {
    const el = panel.current
    if (!el) return
    const r = el.getBoundingClientRect()
    // where it ends up: less the slide it opens with, if that is still going
    const slide = parseFloat(getComputedStyle(el).translate.split(' ')[1] ?? '') || 0
    r.y -= slide
    const top = 70
    const bottom = innerHeight - 90
    const pad = 16
    const dy = r.top < top ? top - r.top : r.bottom > bottom ? Math.max(bottom - r.bottom, top - r.top) : 0
    const dx = r.left < pad ? pad - r.left : r.right > innerWidth - pad ? Math.max(innerWidth - pad - r.right, pad - r.left) : 0
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
    const vp = rf.getViewport()
    void rf.setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom }, duration ? { duration } : undefined)
  }

  const startEditing = () => {
    setDraft(text)
    setEditing(true)
    show()
  }
  // The words as typed, kept (the first line on the tab); none takes the caption off. Changed, it's the user's now
  // (Claude's mark goes); the same words keep who wrote them.
  const save = () => {
    const next = draft.replace(/\r\n?/g, '\n').trim().slice(0, CAPTION_MAX)
    setEditing(false)
    if (next === text) return
    board.setCaption(nodeId, next ? { text: next, ...(pinned ? { pin: true } : {}) } : null)
    if (!next) setOpen(false)
  }
  const remove = () => {
    setEditing(false)
    setOpen(false)
    board.setCaption(nodeId, null)
    board.toast('Caption taken off', { label: 'Undo', run: () => board.undo() })
  }
  const togglePin = () => {
    if (!caption) return
    // unpinned, it stays open under the pointer until a click elsewhere
    setOpen(true)
    board.setCaption(nodeId, { ...caption, pin: !pinned })
  }

  // from the card's menu (Add a caption, Edit caption)
  useEffect(
    () =>
      onEvent('caption-open', (d: { id?: string; edit?: boolean }) => {
        if (d.id !== nodeId) return
        if (d.edit) startEditing()
        else show()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodeId, text],
  )
  // the cursor in the box, at the end of what's there; a closing menu (the card's, which opened it) hands focus back to
  // its button a moment later, so take it again
  useEffect(() => {
    if (!editing) return
    let placed = false
    const grab = () => {
      const el = area.current
      if (!el || document.activeElement === el) return
      el.focus()
      if (!placed) el.setSelectionRange(el.value.length, el.value.length)
      placed = true
    }
    const timers = [0, 60, 160, 320].map(ms => window.setTimeout(grab, ms))
    // (and however late it comes: focus going off somewhere without a click, in the first moments, is that hand-back;
    // a click elsewhere ends the editing first)
    const back = (e: FocusEvent) => {
      if (!panel.current?.contains(e.target as Node)) window.setTimeout(grab, 0)
    }
    addEventListener('focusin', back, true)
    const until = window.setTimeout(() => removeEventListener('focusin', back, true), 1500)
    return () => {
      timers.forEach(t => window.clearTimeout(t))
      window.clearTimeout(until)
      removeEventListener('focusin', back, true)
    }
  }, [editing])
  // as tall as what's typed in it, up to a limit (then it scrolls); growing upwards, it stays in sight
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const was = el.style.height
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, 260)}px`
    if (was && was !== el.style.height && !reveal.current) keepInView(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, editing])
  // just opened by the user: into view, once it has its size (past its opening slide)
  useEffect(() => {
    if (!reveal.current || !(open || editing)) return
    const t = setTimeout(() => {
      reveal.current = false
      keepInView(260)
    }, 200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing])
  // a click anywhere else: what's typed is kept, and a caption that isn't pinned closes
  const latest = useRef({ save, editing, pinned })
  latest.current = { save, editing, pinned }
  useEffect(() => {
    if (!open && !editing) return
    const away = (e: PointerEvent) => {
      const t = e.target as Node | null
      if (t && (panel.current?.contains(t) || tab.current?.contains(t))) return
      // (a menu or a toast of this page's own, over the board: not a click on the board)
      if ((t as HTMLElement | null)?.closest?.('[role="menu"], [data-sonner-toast], .toast')) return
      const { save: keep, editing: typing, pinned: stays } = latest.current
      if (typing) keep()
      if (!stays) setOpen(false)
    }
    addEventListener('pointerdown', away, true)
    return () => removeEventListener('pointerdown', away, true)
  }, [open, editing])
  // Pinned, it's part of the card on the board: the room it takes above the card (and left of it, when wider than the
  // card) is kept on the card as drawn, so tidying, placing cards, sections and Claude's overlap check count it. Not
  // saved: it's measured again each time the board is drawn.
  const takesRoom = pinned && !hidden && (!!text || editing)
  const roomNow = useRef(room)
  roomNow.current = room
  useLayoutEffect(() => {
    const put = (r?: CaptionRoom) => {
      const was = roomNow.current
      if (was?.top === r?.top && was?.left === r?.left) return
      roomNow.current = r
      rf.updateNodeData(nodeId, n => {
        const { captionRoom: _was, ...rest } = n.data as CardData
        return r ? { ...rest, captionRoom: r } : rest
      }, { replace: true })
    }
    const el = panel.current
    if (!takesRoom || !el) return put(undefined)
    // (where it sits, not where its opening slide has it: offsets leave out transforms)
    const measure = () => put({ top: Math.max(0, Math.ceil(-el.offsetTop)), left: Math.max(0, Math.ceil(-el.offsetLeft)) })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    if (el.offsetParent) watch.observe(el.offsetParent)
    return () => watch.disconnect()
    // (room: put back by Undo, or kept from before a reload, it's measured again)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takesRoom, nodeId, room?.top, room?.left])
  // pinned or changed just now, the section it's in grows to hold it, as for a card that got bigger. (Not as the board
  // is drawn: a card still loading is drawn small for a moment, its caption wider than it, and a section never shrinks)
  const grownFor = useRef(pinned ? text : '')
  useEffect(() => {
    if (!room || !pinned || grownFor.current === text) return
    grownFor.current = text
    board.growAround([nodeId])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.top, room?.left])
  useEffect(() => {
    if (!pinned) grownFor.current = ''
  }, [pinned])
  // its contents hidden (sharing the screen): the caption goes too
  useEffect(() => {
    if (hidden) {
      setOpen(false)
      setEditing(false)
    }
  }, [hidden])

  if (hidden || (!text && !editing)) return null
  const first = captionFirst(text)
  if (!editing && !pinned && !open)
    return (
      <Tip label={first.length > 40 ? `${first}\n\nClick to read the caption` : 'Click to read the caption'}><button
        ref={tab}
        type="button"
        className="caption-tab nodrag nopan"
        aria-label={`Caption: ${first}`}
        onClick={show}
      >
        <NotebookText className="size-[13px] shrink-0" strokeWidth={1.9} aria-hidden />
        <span>{first}</span>
      </button></Tip>
    )
  const { first: head, rest } = split(text)
  return (
    <div
      ref={panel}
      role="note"
      aria-label="Caption"
      className={cn('caption-panel nodrag nopan nowheel nokey', pinned && 'is-pinned', editing && 'is-editing')}
      onKeyDown={e => {
        if (e.key === 'Escape' && !editing) {
          e.stopPropagation()
          setOpen(false)
        }
      }}
    >
      {editing ? (
        <>
          <textarea
            ref={area}
            className="caption-input"
            value={draft}
            maxLength={CAPTION_MAX}
            placeholder="Add a caption"
            aria-label="Caption"
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              e.stopPropagation()
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                e.preventDefault()
                save()
              }
            }}
          />
          <div className="caption-bar">
            <span className="caption-hint">The first line shows on the tab</span>
            {!!text && (
              <button type="button" className="caption-text-btn" onClick={remove}>
                Remove
              </button>
            )}
            <button type="button" className="caption-text-btn is-main" onClick={save}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="caption-head">
            <NotebookText className="caption-icon size-[14px] shrink-0" strokeWidth={1.9} aria-hidden />
            <div className="caption-first">{inline(head)}</div>
            <div className="caption-btns">
              <Tip label={pinned ? 'Unpin' : 'Pin: keep it open'}><button type="button" className="caption-btn" aria-label={pinned ? 'Unpin: open it with a click' : 'Pin: keep it open'} onClick={togglePin}>
                {pinned ? <PinOff className="size-[13px]" strokeWidth={1.9} /> : <Pin className="size-[13px]" strokeWidth={1.9} />}
              </button></Tip>
              <Tip label="Edit"><button type="button" className="caption-btn" aria-label="Edit the caption" onClick={startEditing}>
                <Pencil className="size-[13px]" strokeWidth={1.9} />
              </button></Tip>
              {!pinned && (
                <Tip label="Close"><button type="button" className="caption-btn" aria-label="Close the caption" onClick={() => setOpen(false)}>
                  <X className="size-[13px]" strokeWidth={1.9} />
                </button></Tip>
              )}
            </div>
          </div>
          {rest && (
            <div className="caption-rest">
              <ShapeWords text={rest} />
            </div>
          )}
        </>
      )}
    </div>
  )
}

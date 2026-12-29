// A card's comments: a count in its header (shown once there is one, or while the card is hovered) that opens the
// thread. The user and Claude both write here; Claude reads them through Cockpit's board tools.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MessageSquare, Pencil, Plus, Quote, Sparkles, X } from 'lucide-react'
import { useBoardActions, useBoardData } from '../board'
import { ago, onEvent } from '../lib'
import { OnStack } from '../useSurface'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tip } from '../components/Tip'

// (one empty list, so a card with no comments gives the same answer every time)
const NONE: never[] = []

/** Whether a comment calls an agent (as boardAgent's mentionsAgent): @Claude, @Codex or @agent anywhere in it. */
const callsAgent = (text: string) => /(^|[^\w@])@(claude|codex|agent)\b/i.test(text)
/** The @word being typed just before the caret ("@cl"), when it could still become @Claude. */
const mentionAt = (text: string, caret: number) => {
  const m = /(^|\s)@(\w*)$/.exec(text.slice(0, caret))
  return m && 'claude'.startsWith(m[2].toLowerCase()) && m[2].toLowerCase() !== 'claude' ? { start: caret - m[2].length - 1, end: caret } : null
}

/** `inReader`: the thread in full screen's bar (a button there, the thread under it), not on the card's corner; the
 *  board's own copy under full screen leaves comments-open sent for full screen to it, and the other way round. */
export function CardComments({ nodeId, inReader }: { nodeId: string; inReader?: boolean }) {
  const board = useBoardActions()
  const list = useBoardData(d => d.comments[nodeId]) || NONE
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  // the words of the card the comment is about (selected on the card, then Comment): shown over the box, sent with it
  const [quote, setQuote] = useState('')
  // one of the user's own comments being written again
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  // "@" typed: @Claude offered under the caret's word, picked with Enter, Tab or a click; Esc puts it away
  const [mention, setMention] = useState<{ start: number; end: number } | null>(null)
  // the switch under the box: on, what's sent goes to Claude without @Claude in its words. On by itself while Claude
  // has the last word (a reply to Claude goes back to Claude); the user's choice stands until the thread is closed
  const [toClaude, setToClaude] = useState<boolean | null>(null)
  const look = (el: HTMLTextAreaElement) => setMention(mentionAt(el.value, el.selectionStart ?? el.value.length))
  /** Puts "@Claude " in: over the @word being typed, else at the start of the comment. */
  const addClaude = () => {
    const el = input.current
    const at = mention ?? (callsAgent(text) ? null : { start: 0, end: 0 })
    if (at) {
      const before = text.slice(0, at.start)
      const after = text.slice(at.end).replace(/^ /, '')
      const next = `${before}@Claude ${after}`
      setText(next)
      caretTo.current = before.length + 8
    } else el?.focus()
    setMention(null)
  }
  // the caret goes after @Claude as soon as the box shows the new text, before the next key is typed
  const caretTo = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = input.current
    if (caretTo.current === null || !el) return
    el.focus()
    el.setSelectionRange(caretTo.current, caretTo.current)
    caretTo.current = null
  }, [text])

  // opened from a card's menu: the menu hands focus back as it closes, which mustn't close this at once
  const openedAt = useRef(0)
  useEffect(
    () =>
      onEvent('comments-open', (d: { id?: string; text?: string; ask?: boolean; focus?: boolean; inReader?: boolean; quote?: string }) => {
        if (d.id !== nodeId || !!d.inReader !== !!inReader) return
        openedAt.current = Date.now()
        clearTimeout(peekTimer.current)
        peeking.current = false
        setOpen(true)
        // a comment on words of the card: they show over the box, and go with it
        if (d.quote) {
          setQuote(d.quote)
          setTimeout(() => input.current?.focus(), 80)
        }
        // C on the selected card: the box ready to type in
        if (d.focus) setTimeout(() => input.current?.focus(), 80)
        // opened to ask Claude (a tour's Ask Claude): the switch on, the box ready to type in
        if (d.ask) {
          setToClaude(true)
          setTimeout(() => input.current?.focus(), 80)
        }
        // opened to ask something (a tour's Ask Claude): the words to start with, the caret after them
        if (d.text) {
          const t = d.text
          setText(was => (was.trim() ? was : t))
          setTimeout(() => {
            const el = input.current
            el?.focus()
            el?.setSelectionRange(el.value.length, el.value.length)
          }, 80)
        }
      }),
    [nodeId, inReader],
  )
  // a question or a plan from Claude takes its place (see boardAgent's showQuestion); what was typed stays
  useEffect(
    () =>
      onEvent('comments-close', () => {
        setOpen(false)
        setToClaude(null)
      }),
    [],
  )
  // (just opened; or the toast pressed: Undo of a comment deleted here leaves its thread open. The button itself is
  // looked for too: pressed, it may be gone from its toast by now)
  const staysOpen = (e: Event) => {
    const on = (e as CustomEvent<{ originalEvent?: Event }>).detail?.originalEvent?.target ?? e.target
    if (Date.now() - openedAt.current < 600 || (on instanceof Element && on.closest('.toast, .toast-btn'))) e.preventDefault()
  }

  // The pointer resting on the bubble shows the thread (a peek): no click to read it. Leaving it and the thread closes
  // a peek again; a click on the bubble, or typing in the box, keeps it open as if clicked.
  const peeking = useRef(false)
  const peekTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const peekIn = () => {
    clearTimeout(peekTimer.current)
    if (!open && list.length) peekTimer.current = setTimeout(() => ((peeking.current = true), setOpen(true)), 350)
  }
  const peekOut = () => {
    clearTimeout(peekTimer.current)
    if (peeking.current) peekTimer.current = setTimeout(() => peeking.current && !text.trim() && (setOpen(false), (peeking.current = false)), 350)
  }
  useEffect(() => () => clearTimeout(peekTimer.current), [])

  // Claude answered while the thread is closed: its words beside the bubble for a few seconds, a click opens it
  const [preview, setPreview] = useState<{ id: string; text: string } | null>(null)
  const seen = useRef(list.length)
  useEffect(() => {
    const last = list.at(-1)
    const grew = list.length > seen.current
    seen.current = list.length
    if (!grew || open || !last || last.by === 'you') return
    setPreview({ id: last.id, text: last.text })
    const t = setTimeout(() => setPreview(p => (p?.id === last.id ? null : p)), 7000)
    return () => clearTimeout(t)
  }, [list, open])
  useEffect(() => {
    if (open) setPreview(null)
  }, [open])
  useEffect(() => {
    if (open) requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'end' }))
  }, [open, list.length])

  const lastByClaude = list.at(-1)?.by === 'Claude'
  // who had the last word, when it wasn't you
  const lastFrom = list.at(-1) && list.at(-1)!.by !== 'you' ? list.at(-1)!.by : ''
  const asking = toClaude ?? lastByClaude
  const send = async () => {
    const t = text.trim()
    if (!t) return
    const q = quote
    setText('')
    setQuote('')
    setMention(null)
    await board.addComment(nodeId, t, 'you', { toClaude: asking && !callsAgent(t), ...(q ? { quote: q } : {}) }).catch(() => (setText(t), setQuote(q)))
  }
  const saveEdit = async () => {
    if (!editing) return
    const t = editing.text.trim()
    const was = list.find(c => c.id === editing.id)
    setEditing(null)
    if (!t || t === was?.text) return
    await board.editComment(editing.id, t).catch(() => setEditing({ id: editing.id, text: t }))
  }

  return (
    <Popover
      open={open}
      onOpenChange={o => {
        // (a click or Esc soon after the pointer came: the peek still waiting would open the thread again after Esc, or
        // make the one just clicked open a peek, which closes as the pointer leaves)
        clearTimeout(peekTimer.current)
        setOpen(o)
        if (!o) setToClaude(null)
        if (!o) peeking.current = false
        if (!o) setEditing(null)
      }}
    >
      <PopoverTrigger asChild>
        <Tip label={inReader ? (list.length ? 'Comments' : 'Comment') : list.length ? undefined : 'Add a comment'}><button
          type="button"
          className={cn(inReader ? 'reader-comments' : 'comment-bubble nodrag nopan', !list.length && 'is-empty', lastFrom && 'is-claude', open && 'is-open')}
          aria-label={list.length ? `${list.length} comment${list.length === 1 ? '' : 's'}${lastFrom ? `, the last from ${lastFrom}` : ''}` : 'Add a comment'}
          onPointerEnter={peekIn}
          onPointerLeave={peekOut}
          // a click on a peek keeps it open (instead of closing what the pointer opened)
          onClick={e => {
            if (!peeking.current) return
            e.preventDefault()
            peeking.current = false
            clearTimeout(peekTimer.current)
          }}
        >
          {inReader ? (
            <>
              <MessageSquare className="size-[15px]" strokeWidth={1.75} />
              {!!list.length && <span>{list.length}</span>}
            </>
          ) : list.length ? (
            <span>{list.length}</span>
          ) : (
            <Plus className="size-[11px]" strokeWidth={2.25} />
          )}
        </button></Tip>
      </PopoverTrigger>
      {preview && !inReader && (
        <button
          type="button"
          className="comment-preview nodrag nopan"
          onClick={() => {
            setPreview(null)
            openedAt.current = Date.now()
            setOpen(true)
          }}
        >
          <Sparkles className="size-[12px] shrink-0" strokeWidth={1.75} />
          <span>{preview.text.length > 140 ? `${preview.text.slice(0, 139)}…` : preview.text}</span>
        </button>
      )}
      <PopoverContent
        align={inReader ? 'end' : 'start'}
        side={inReader ? 'bottom' : 'right'}
        className="comment-pop"
        onOpenAutoFocus={e => e.preventDefault()}
        onFocusOutside={staysOpen}
        onInteractOutside={staysOpen}
        onPointerEnter={() => clearTimeout(peekTimer.current)}
        onPointerLeave={peekOut}
        onFocus={() => ((peeking.current = false), clearTimeout(peekTimer.current))}
      >
        {/* over full screen: on the stack, so Esc and the keys are the thread's, not full screen's */}
        {inReader && <OnStack layer="menu" />}
        <div className="comment-list">
          {!list.length && <p className="px-3 py-3 text-[13px] text-muted-foreground">No comments yet. Leave a note for yourself, or ask Claude about this card.</p>}
          {list.map(c => (
            <div key={c.id} className={cn('comment', c.by !== 'you' && 'is-claude')}>
              <div className="comment-by">
                {c.by !== 'you' && <Sparkles className="size-[12px]" strokeWidth={1.75} />}
                {c.by !== 'you' ? c.by : c.to === 'Claude' ? 'You, to Claude' : 'You'}
                <span className="text-muted-foreground"> · {ago(c.at)}{c.edited ? ' · edited' : ''}</span>
                {c.by === 'you' && editing?.id !== c.id && (
                  <Tip label="Edit"><button type="button" className="comment-x comment-edit" aria-label="Edit comment" onClick={() => setEditing({ id: c.id, text: c.text })}>
                    <Pencil className="size-[11px]" strokeWidth={1.75} />
                  </button></Tip>
                )}
                <Tip label="Delete"><button type="button" className={cn('comment-x', c.by === 'you' && editing?.id !== c.id && 'is-next')} aria-label="Delete comment" onClick={() => board.removeComment(c.id)}>
                  <X className="size-[12px]" strokeWidth={1.75} />
                </button></Tip>
              </div>
              {c.quote && <blockquote className="comment-quote">{c.quote}</blockquote>}
              {editing?.id === c.id ? (
                <div className="comment-editing">
                  <textarea
                    className="comment-input"
                    aria-label="Edit comment"
                    autoFocus
                    rows={2}
                    value={editing.text}
                    onFocus={e => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
                    onChange={e => setEditing({ id: c.id, text: e.target.value })}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        void saveEdit()
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        setEditing(null)
                      }
                    }}
                  />
                  <div className="comment-edit-foot">
                    <span>Enter saves · Esc cancels</span>
                    <button type="button" onClick={() => setEditing(null)}>Cancel</button>
                    <button type="button" className="is-main" onClick={() => void saveEdit()}>Save</button>
                  </div>
                </div>
              ) : (
                <p className="comment-text">{c.text}</p>
              )}
            </div>
          ))}
          <div ref={end} />
        </div>
        <form
          className="comment-form"
          onSubmit={e => {
            e.preventDefault()
            send()
          }}
        >
          {quote && (
            <div className="comment-quoting">
              <Quote className="size-[12px] shrink-0" strokeWidth={1.75} aria-hidden />
              <span>{quote}</span>
              <Tip label="Comment on the whole card instead"><button type="button" aria-label="Take the quote off" onClick={() => setQuote('')}>
                <X className="size-[12px]" strokeWidth={1.75} />
              </button></Tip>
            </div>
          )}
          {mention && (
            <div className="comment-mention" role="listbox" aria-label="Mention">
              <button type="button" role="option" aria-selected="true" className="comment-mention-item" onMouseDown={e => e.preventDefault()} onClick={addClaude}>
                <Sparkles className="size-[13px]" strokeWidth={1.75} />
                <b>@Claude</b>
                <span>asks Claude about this card</span>
                <kbd>Enter</kbd>
              </button>
            </div>
          )}
          <textarea
            ref={input}
            value={text}
            onChange={e => {
              setText(e.target.value)
              look(e.target)
            }}
            onSelect={e => look(e.currentTarget)}
            onBlur={() => setMention(null)}
            onKeyDown={e => {
              if (mention && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
                e.preventDefault()
                addClaude()
                return
              }
              if (mention && e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setMention(null)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            rows={2}
            placeholder={quote ? (asking ? 'Ask Claude about these words' : 'Comment on these words') : asking ? 'Ask Claude about this card' : 'Write a comment'}
            aria-label="New comment"
            className="comment-input"
          />
          <div className="comment-foot">
            {callsAgent(text) ? (
              <span className="comment-to-claude">
                <Sparkles className="size-[12px]" strokeWidth={1.75} />
                Claude gets this
              </span>
            ) : (
              <Tip label={asking ? 'What you send goes to Claude, who answers here' : 'Turn on to send this to Claude'}><button
                type="button"
                role="switch"
                aria-checked={asking}
                className={cn('comment-ask', asking && 'is-on')}
                onMouseDown={e => e.preventDefault()}
                onClick={() => setToClaude(!asking)}
              >
                <span className="comment-switch" aria-hidden />
                <Sparkles className="size-[12px]" strokeWidth={1.75} />
                Send to Claude
              </button></Tip>
            )}
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

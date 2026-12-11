// A card's comments: a count in its header (shown once there is one, or while the card is hovered) that opens the
// thread. The user and Claude both write here; Claude reads them through Cockpit's board tools.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Plus, Sparkles, X } from 'lucide-react'
import { useBoardActions, useBoardData } from '../board'
import { ago, onEvent } from '../lib'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

// (one empty list, so a card with no comments gives the same answer every time)
const NONE: never[] = []

/** Whether a comment calls an agent (as boardAgent's mentionsAgent): @Claude, @Codex or @agent anywhere in it. */
const callsAgent = (text: string) => /(^|[^\w@])@(claude|codex|agent)\b/i.test(text)
/** The @word being typed just before the caret ("@cl"), when it could still become @Claude. */
const mentionAt = (text: string, caret: number) => {
  const m = /(^|\s)@(\w*)$/.exec(text.slice(0, caret))
  return m && 'claude'.startsWith(m[2].toLowerCase()) && m[2].toLowerCase() !== 'claude' ? { start: caret - m[2].length - 1, end: caret } : null
}

export function CardComments({ nodeId }: { nodeId: string }) {
  const board = useBoardActions()
  const list = useBoardData(d => d.comments[nodeId]) || NONE
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  // "@" typed: @Claude offered under the caret's word, picked with Enter, Tab or a click; Esc puts it away
  const [mention, setMention] = useState<{ start: number; end: number } | null>(null)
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
      onEvent('comments-open', (d: { id?: string; text?: string }) => {
        if (d.id !== nodeId) return
        openedAt.current = Date.now()
        setOpen(true)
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
    [nodeId],
  )
  const justOpened = (e: Event) => Date.now() - openedAt.current < 600 && e.preventDefault()
  useEffect(() => {
    if (open) requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'end' }))
  }, [open, list.length])

  const send = async () => {
    const t = text.trim()
    if (!t) return
    setText('')
    setMention(null)
    await board.addComment(nodeId, t).catch(() => setText(t))
  }
  const lastByClaude = list.at(-1)?.by === 'Claude'

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn('comment-bubble nodrag nopan', !list.length && 'is-empty', lastByClaude && 'is-claude', open && 'is-open')}
          aria-label={list.length ? `${list.length} comment${list.length === 1 ? '' : 's'}${lastByClaude ? ', the last from Claude' : ''}` : 'Add a comment'}
          title={list.length ? 'Comments' : 'Add a comment'}
        >
          {list.length ? <span>{list.length}</span> : <Plus className="size-[11px]" strokeWidth={2.25} />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="right" className="comment-pop" onOpenAutoFocus={e => e.preventDefault()} onFocusOutside={justOpened} onInteractOutside={justOpened}>
        <div className="comment-list">
          {!list.length && <p className="px-3 py-3 text-[13px] text-muted-foreground">No comments yet. Leave a note for yourself, or ask Claude about this card.</p>}
          {list.map(c => (
            <div key={c.id} className={cn('comment', c.by === 'Claude' && 'is-claude')}>
              <div className="comment-by">
                {c.by === 'Claude' && <Sparkles className="size-[12px]" strokeWidth={1.75} />}
                {c.by === 'Claude' ? 'Claude' : 'You'}
                <span className="text-muted-foreground"> · {ago(c.at)}</span>
                <button type="button" className="comment-x" aria-label="Delete comment" onClick={() => board.removeComment(c.id)}>
                  <X className="size-[12px]" strokeWidth={1.75} />
                </button>
              </div>
              <p className="comment-text">{c.text}</p>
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
            placeholder="Comment, or type @ to ask Claude. Enter sends"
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
              <button type="button" className="comment-ask" onMouseDown={e => e.preventDefault()} onClick={addClaude} title="Puts @Claude in the comment, so Claude gets it">
                <Sparkles className="size-[12px]" strokeWidth={1.75} />
                Ask Claude
              </button>
            )}
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

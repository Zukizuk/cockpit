// Questions an agent left instead of stopping to ask. Each shows the agent's best guess in grey where the answer goes:
// the agent carries on with that guess, and the person types over it whenever they like (Enter keeps it), or takes
// the guess as it is. An answer goes straight to a chat that's listening; one that isn't reads it when it next looks.
//
// The card shows only the questions of the space it's in, newest first; answers older than a few minutes fold below,
// one click away: nothing to scroll past to reach the question just asked.
import { useEffect, useRef, useState } from 'react'
import { useReactFlow, type NodeProps } from '@xyflow/react'
import { ArrowUp, Check, ChevronRight, MessageCircleQuestion, Pencil, Sparkles, X } from 'lucide-react'
import { get, post, type Question } from '../api'
import { spaceOf, useBoardActions, useBoardData, type CardNode } from '../board'
import { ago, onEvent, useData } from '../lib'
import { CardShell, IconButton, type CardAction } from './CardShell'
import { cn } from '@/lib/utils'
import { isOpen, topSurface, watchSurfaces } from '../layers'
import { useSurface } from '../useSurface'
import { Tip } from '../components/Tip'

/** The questions of one space: what waits (newest first), what was answered a moment ago, and older answers. */
export function useSpaceQuestions(space: string) {
  const board = useBoardActions()
  const firstSpace = useBoardData(d => d.spaces[0]?.id)
  const qs = useData(() => get<Question[]>('/api/questions'), [], { refreshOn: ['questions'] })
  const list = qs.data || []
  const newest = (a: Question, b: Question) => (b.answeredAt || b.at).localeCompare(a.answeredAt || a.at)
  // only this space's questions (one asked before Cockpit kept the space belongs to the first space)
  const spaceOfQ = (q: Question) => q.space || firstSpace || 'main'
  const mine = list.filter(q => spaceOfQ(q) === space)
  // answered a moment ago: still in view, saying Claude has it; older answers fold away
  const RECENT = 10 * 60_000
  const isRecent = (q: Question) => Date.now() - Date.parse(q.answeredAt!) < RECENT
  // Answers the server holds back: a chat with questions still open hears its answers together, once the last is
  // answered, not once an answer (each one woke it). By chat: how many wait here, and how many of its questions are
  // still open anywhere.
  const askerOf = (q: Question) => (q.chat ? `chat:${q.chat}` : `label:${q.label || ''}`)
  const isQ = (q: Question) => q.kind !== 'proposal' && q.by !== 'you'
  const held: { first: Question; by: string; count: number; open: number }[] = []
  for (const q of mine.filter(q => isQ(q) && q.answeredAt && !q.told)) {
    const open = list.filter(x => isQ(x) && !x.answeredAt && askerOf(x) === askerOf(q)).length
    if (!open) continue
    const g = held.find(h => askerOf(h.first) === askerOf(q))
    if (g) g.count++
    else held.push({ first: q, by: q.by, count: 1, open })
  }
  return {
    /** the questions have come from the server (before that the list is empty, not "none") */
    loaded: !!qs.data,
    held,
    sendNow: (q: Question) =>
      post<{ sent: number }>(`/api/questions/${q.id}/send`).then(
        r => (r.sent ? qs.reload() : board.toast(`${q.by} isn't listening. It gets your answers with its next look at the board`)),
        (e: Error) => board.toast(e.message),
      ),
    mine,
    open: mine.filter(q => !q.answeredAt).sort(newest),
    answeredNow: mine.filter(q => q.answeredAt && isRecent(q)).sort(newest),
    answered: mine.filter(q => q.answeredAt && !isRecent(q)).sort(newest),
    answer: (q: Question, text: string) => post(`/api/questions/${q.id}`, { answer: text }).then(() => (qs.reload(), true), (e: Error) => (board.toast(e.message), false)), // (false: not sent, so what was typed stays)
    remove: (q: Question) => post(`/api/questions/${q.id}/remove`).then(() => qs.reload(), (e: Error) => board.toast(e.message)),
  }
}

/** The list itself: on the Questions card, and in the Questions panel at the side of the screen. */
export function QuestionsList({ q: s }: { q: ReturnType<typeof useSpaceQuestions> }) {
  const [showAnswered, setShowAnswered] = useState(false)
  const row = (q: Question) =>
    q.kind === 'proposal' ? (
      <ProposalRow key={q.id} q={q} onAnswer={t => s.answer(q, t)} onRemove={() => s.remove(q)} />
    ) : (
      <QuestionRow key={q.id} q={q} onAnswer={t => s.answer(q, t)} onRemove={() => s.remove(q)} />
    )
  if (!s.mine.length)
    return (
      <p className="px-1 py-2 text-[13px] leading-relaxed text-muted-foreground">
        When Claude needs something only you know, it asks here with its best guess, in grey, and carries on with that. Type over the grey whenever you like.
      </p>
    )
  return (
    <div className="questions">
      {s.held.map(h => (
        <div key={h.first.id} className="questions-held" role="status">
          <span>
            {h.count === 1 ? 'Your answer waits' : `Your ${h.count} answers wait`} until you've answered {h.by === 'Claude' ? "Claude's" : 'its'} other {h.open === 1 ? 'question' : `${h.open} questions`}, then go together.
          </span>
          <button type="button" className="questions-held-send" onClick={() => s.sendNow(h.first)}>
            Send now
          </button>
        </div>
      ))}
      {s.open.map(row)}
      {!s.open.length && !s.answeredNow.length && <p className="questions-none">Nothing waiting on this board.</p>}
      {s.answeredNow.map(row)}
      {s.answered.length > 0 && (
        <button type="button" className="questions-fold" aria-expanded={showAnswered} onClick={() => setShowAnswered(v => !v)}>
          <ChevronRight className={cn('size-3.5 transition-transform', showAnswered && 'rotate-90')} strokeWidth={2} />
          Answered ({s.answered.length})
        </button>
      )}
      {showAnswered && s.answered.map(row)}
    </div>
  )
}

export const questionsSubtitle = (s: ReturnType<typeof useSpaceQuestions>) => (!s.mine.length ? 'From Claude, when it needs you' : s.open.length ? `${s.open.length} waiting for you` : 'All answered')

export function QuestionsCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const space = useBoardData(d => d.space)
  const rf = useReactFlow()
  const node = rf.getNode(id) as CardNode | undefined
  const s = useSpaceQuestions(node ? spaceOf(node) : space)
  const actions: CardAction[] = [{ label: 'Remove from board', icon: X, run: () => board.removeCard(id), gap: true }]
  return (
    <CardShell selected={!!selected} pulse={data.pulse} born={data.born} icon={MessageCircleQuestion} title="Questions" subtitle={questionsSubtitle(s)} actions={actions}>
      <QuestionsList q={s} />
    </CardShell>
  )
}

/**
 * Questions at the side of the screen, in every space: a tab on the right edge says how many wait here; a click slides
 * the panel in. A new question in the space shown slides it in by itself.
 */
/** Something over the board that a panel coming out by itself would land on or under; a tour, offered or playing, too
 *  (a question isn't part of it: it waits, counted on the tab, and comes out once the tour is over). */
const covered = () => {
  if (isOpen('tour')) return true
  const top = topSurface()
  return !!top && top.layer !== 'panel' && top.layer !== 'chrome'
}

export function QuestionsPanel() {
  const space = useBoardData(d => d.space)
  const s = useSpaceQuestions(space)
  const [open, setOpen] = useState(false)
  // a question just asked here (or a plan to approve) brings the panel out; one seen already doesn't again
  // (kept by space: another space's questions showing up after a switch are not new ones)
  const seen = useRef<{ space: string; ids: Set<string> } | null>(null)
  useEffect(() => {
    // (the questions waiting when Cockpit opens aren't new: they come in a moment after it does)
    if (!s.loaded) return
    const ids = new Set(s.open.map(q => q.id))
    const was = seen.current
    if (was && was.space === space && [...ids].some(id => !was.ids.has(id))) {
      // never over full screen, a dialog or a menu: the tab's count says so, and it comes out once they close
      if (covered()) pending.current = true
      else setOpen(true)
    }
    seen.current = { space, ids }
  }, [s.open, s.loaded, space])
  const pending = useRef(false)
  // (out now, however it came out: nothing is waiting to bring it out again once it's closed)
  if (open) pending.current = false
  useEffect(
    () =>
      watchSurfaces(() => {
        if (!pending.current || covered()) return
        pending.current = false
        setOpen(true)
      }),
    [],
  )
  // on the overlay stack: a side panel that leaves the keys to the board, and Esc slides it away
  useSurface('questions', open, { layer: 'panel', esc: () => setOpen(false), el: () => document.querySelector('.qpanel') })
  // (Claude asking brings it out the same way: not over a tour, full screen or a dialog, but once they're gone)
  useEffect(
    () =>
      onEvent('questions-panel', (d: { open?: boolean }) => {
        const open = d.open ?? true
        if (open && covered()) pending.current = true
        else setOpen(open)
      }),
    [],
  )
  // Esc, or a click anywhere else, slides it away (what was typed in it stays)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement
      if (!el.closest?.('.qpanel, .qpanel-tab, .orb, .orb-panel, .orb-whisper, .tour-panel, [data-radix-popper-content-wrapper], [role=menu], [data-sonner-toast]')) setOpen(false)
    }
    addEventListener('pointerdown', away, true)
    return () => {
      removeEventListener('pointerdown', away, true)
    }
  }, [open])
  // the last open question answered (or plan settled): the panel slides away by itself a moment later, the answer seen
  // first; not while something in it is being typed (14 Dec 2026: answered everything, and still had to close it)
  const openCount = s.open.length
  const openBefore = useRef(openCount)
  useEffect(() => {
    const was = openBefore.current
    openBefore.current = openCount
    if (!open || !(was > 0 && openCount === 0)) return
    const t = window.setTimeout(() => {
      if (!document.activeElement?.closest?.('.qpanel textarea, .qpanel input')) setOpen(false)
    }, 1400)
    return () => window.clearTimeout(t)
  }, [openCount, open])
  // the pointer resting on the tab a moment opens it too: moved onto it, not left where the panel was closed with Esc
  // (the tab comes back under a still pointer, and would bring the panel straight back)
  const hover = useRef<number>(0)
  useEffect(() => () => window.clearTimeout(hover.current), [])
  if (!s.mine.length && !open) return null
  return (
    <>
      {!open && (
        <Tip label="Questions"><button
          type="button"
          className={cn('qpanel-tab glass', s.open.length > 0 && 'is-waiting')}
          onClick={() => setOpen(true)}
          onMouseMove={() => hover.current || (hover.current = window.setTimeout(() => ((hover.current = 0), setOpen(true)), 250))}
          onMouseLeave={() => (window.clearTimeout(hover.current), (hover.current = 0))} aria-label={`Questions: ${questionsSubtitle(s)}`}>
          <MessageCircleQuestion className="size-4" strokeWidth={1.75} />
          {s.open.length > 0 && <span className="qpanel-count">{s.open.length}</span>}
        </button></Tip>
      )}
      {open && (
        <aside className="qpanel glass" aria-label="Questions">
          <div className="qpanel-head">
            <MessageCircleQuestion className="size-4" strokeWidth={1.75} />
            <span className="qpanel-title">Questions</span>
            <span className="qpanel-sub">{questionsSubtitle(s)}</span>
            <IconButton icon={X} label="Slide the questions away (Esc)" onClick={() => setOpen(false)} />
          </div>
          <div className="qpanel-body">
            <QuestionsList q={s} />
          </div>
        </aside>
      )}
    </>
  )
}
/** Answers typed and not sent yet, by question: the panel and the card come and go, these stay (until a reload). */
const drafts = new Map<string, string>()

function QuestionRow({ q, where, onAnswer, onRemove }: { q: Question; where?: string; onAnswer: (text: string) => Promise<unknown>; onRemove: () => void }) {
  const done = !!q.answeredAt
  const [editing, setEditing] = useState(false)
  // an answer half typed stays while the panel slides away and back (kept until it's sent)
  const [text, setTextState] = useState(() => drafts.get(q.id) ?? '')
  const setText = (t: string) => {
    if (t) drafts.set(q.id, t)
    else drafts.delete(q.id)
    setTextState(t)
  }
  const keep = async () => {
    const t = text.trim()
    if (!t) return
    if (!(await onAnswer(t))) return
    setText('')
    setEditing(false)
  }
  return (
    <div className={cn('question', done && 'is-answered')}>
      <div className="question-head">
        <p className="question-text">{q.question}</p>
        <IconButton icon={X} label="Take this question away" onClick={onRemove} className="question-x" />
      </div>
      <p className="question-meta">
        {q.by} · {ago(q.at)}
        {q.about ? ` · about ${q.about}` : ''}
        {where ? ` · in ${where}` : ''}
      </p>
      {done && !editing ? (
        <div className="question-answer">
          <Check className="size-3.5 shrink-0" strokeWidth={2} />
          <span>
            {q.answer}
            {q.told && <span className="question-told"> · {q.by} has it</span>}
          </span>
          <IconButton
            icon={Pencil}
            label="Change the answer"
            onClick={() => {
              setText(q.answer || '')
              setEditing(true)
            }}
          />
        </div>
      ) : (
        <>
          {/* a few to pick from: one click answers; the agent's guess is marked */}
          {!!q.choices?.length && (
            <div className="question-choices" role="group" aria-label="Choices">
              {q.choices.map(c => (
                <button
                  key={c}
                  type="button"
                  className={cn('question-choice', c === q.guess && 'is-guess', c === q.answer && 'is-picked')}
                  onClick={() => onAnswer(c).then(ok => ok && setEditing(false))}
                >
                  {c}
                  {c === q.guess && <span className="question-guess-mark">{q.by === 'Claude' ? "Claude's guess" : 'the guess'}</span>}
                </button>
              ))}
            </div>
          )}
          <div className="question-field">
            <textarea
              className="question-input"
              rows={1}
              value={text}
              placeholder={q.choices?.length ? 'Or write something else' : q.guess || 'Your answer'}
              aria-label={`Answer: ${q.question}`}
              data-typeto
              onChange={e => setText(e.target.value)}
              onKeyDown={e => {
                e.stopPropagation()
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  keep()
                } else if (e.key === 'Escape' && editing) setEditing(false)
              }}
            />
            <Tip label="Save the answer (Enter)"><button type="button" className="question-send" aria-label="Save the answer" disabled={!text.trim()} onClick={keep}>
              <ArrowUp className="size-4" strokeWidth={2} />
            </button></Tip>
          </div>
          <div className="question-foot">
            {q.guess && !done ? (
              <span>
                {q.by} is going with {q.choices?.length ? 'its guess' : 'the grey answer'} until you say otherwise.
              </span>
            ) : (
              <span>Enter, or the arrow, keeps it.</span>
            )}
            {q.guess && !done && !q.choices?.length && (
              <button type="button" className="question-take" onClick={() => onAnswer(q.guess!)}>
                Use the guess
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Approve on the board: a change Claude would make to the board, waiting for the person's Do it or Don't. The answer
 * goes straight to a chat that's listening (no Tell Claude needed); one that isn't reads it when it next looks.
 */
function ProposalRow({ q, where, onAnswer, onRemove }: { q: Question; where?: string; onAnswer: (text: string) => Promise<unknown>; onRemove: () => void }) {
  const done = !!q.answeredAt
  const yes = q.answer === 'Do it'
  return (
    <div className={cn('question proposal', done && 'is-answered')}>
      <div className="question-head">
        <p className="proposal-label">
          <Sparkles className="size-3.5" strokeWidth={2} />
          {q.by} wants to
        </p>
        <IconButton icon={X} label="Take this plan away" onClick={onRemove} className="question-x" />
      </div>
      <p className="question-text">{q.question}</p>
      <p className="question-meta">
        {ago(q.at)}
        {q.about ? ` · about ${q.about}` : ''}
        {where ? ` · in ${where}` : ''}
      </p>
      {done ? (
        <div className="question-answer">
          {yes ? <Check className="size-3.5 shrink-0" strokeWidth={2} /> : <X className="size-3.5 shrink-0" strokeWidth={2} />}
          <span>
            {yes ? 'You said do it.' : "You said don't."}
            {q.told ? ` ${q.by} has it.` : Date.now() - Date.parse(q.answeredAt!) < 8 * 3600_000 ? ` ${q.by} gets it at its next turn.` : ''}
          </span>
        </div>
      ) : (
        <div className="proposal-buttons">
          <button type="button" className="proposal-yes" onClick={() => onAnswer('Do it')}>
            Do it
          </button>
          <button type="button" className="proposal-no" onClick={() => onAnswer("Don't")}>
            Don't
          </button>
        </div>
      )}
    </div>
  )
}

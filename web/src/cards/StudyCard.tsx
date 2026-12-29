// A study card: flashcards and quiz questions, one at a time. Claude makes the deck (addStudy) or the person types one
// (Edit cards); the deck is a .json in the notes folder's study/, with how the person did kept beside the cards, which
// Claude reads back to see what was missed. A card with choices is a quiz question: the choices are buttons. A card with
// write: true takes a typed answer: one that matches is right, otherwise the person sees both and says if they had it.
// why, when a card has it, is the explanation, shown once they have answered (or flipped a flashcard).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { Check, Eraser, GraduationCap, Heading, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { get, post, put, type StudyCardData, type StudyDeck } from '../api'
import { useBoardActions, type BoardActions, type CardNode } from '../board'
import { onEvent } from '../lib'
import { CardShell, type CardAction } from './CardShell'
import { TitleButton, TitleInput } from './NoteCard'
import { cn } from '@/lib/utils'

/** A new deck on the board: one blank card to type into, or the cards given; resolves to its card's id. Throws what the
 *  server says is wrong with a card (Claude is told; the palette shows it). */
export async function newStudy(board: Pick<BoardActions, 'addCard'>, { title, cards }: { title?: string; cards?: unknown[] } = {}) {
  const d = await post<StudyDeck>('/api/study/new', { title: title || 'Flashcards', cards })
  return board.addCard('study', d.path)
}

const isRight = (c: StudyCardData, pick: string) => pick.trim().toLowerCase() === c.a.trim().toLowerCase()
const studyable = (c: StudyCardData) => !!c.q.trim() && !!c.a.trim()

/** "9 of 12 right, 2 missed, 1 not tried": what the last answers add up to (for the agent's view of the card). */
export function studySummary(d: StudyDeck): string {
  const cards = d.cards.filter(studyable)
  const last = cards.map(c => d.results[c.id]?.last?.right)
  const right = last.filter(r => r === true).length
  const missed = last.filter(r => r === false).length
  if (right + missed === 0) return `${cards.length} cards, none tried yet`
  const tried = cards.length - right - missed
  return `${right} of ${cards.length} right${missed ? `, ${missed} missed` : ''}${tried ? `, ${tried} not tried` : ''}`
}

/** The key that does what a button does, said on it. */
const Key = ({ n }: { n: number }) => (
  <span className="study-key" aria-hidden>
    {n}
  </span>
)

type Run = { order: string[] | null; pos: number; outcomes: Record<string, boolean>; picked: Record<string, string> }
const fresh = (order: string[] | null = null): Run => ({ order, pos: 0, outcomes: {}, picked: {} })

// A run part-way through is kept in this window's storage, per deck: a reload, or the card taken off and put back, goes
// on from the same question.
const RUNS = 'cockpit.study.runs'
const KEEP = 50
type Kept = Record<string, { run: Run; at: number }>
function keptRuns(): Kept {
  try {
    const all = JSON.parse(localStorage.getItem(RUNS) || '{}')
    return all && typeof all === 'object' ? all : {}
  } catch {
    return {}
  }
}
const keptRun = (ref: string): Run => {
  const run = keptRuns()[ref]?.run
  return run && Array.isArray(run.order) && Number.isInteger(run.pos) && run.outcomes && run.picked ? run : fresh()
}
function keepRun(ref: string, run: Run) {
  const all = keptRuns()
  if (!run.order && !all[ref]) return
  if (run.order) all[ref] = { run, at: Date.now() }
  else delete all[ref]
  try {
    localStorage.setItem(RUNS, JSON.stringify(Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP))))
  } catch {
    // storage full or off: nothing kept
  }
}

export function StudyCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const [deck, setDeck] = useState<StudyDeck | null>(null)
  const [err, setErr] = useState('')
  const [naming, setNaming] = useState(false)
  const [run, setRun] = useState<Run>(() => keptRun(data.ref))
  const [flipped, setFlipped] = useState(false)
  const [hint, setHint] = useState(false)
  const [typed, setTyped] = useState('')
  const [checked, setChecked] = useState(false)
  const [draft, setDraft] = useState<(StudyCardData & { choicesText: string })[] | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const refocus = useRef(false)
  // a click anywhere else (the board, another card): the card stops taking the keyboard back
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (refocus.current && !box.current?.contains(e.target as Node)) refocus.current = false
    }
    addEventListener('pointerdown', away, true)
    return () => removeEventListener('pointerdown', away, true)
  }, [])

  useEffect(() => keepRun(data.ref, run), [data.ref, run])
  const first = useRef(true)
  const load = useCallback(async () => {
    try {
      const got = await get<StudyDeck>(`/api/study?p=${encodeURIComponent(data.ref)}`)
      // (a run kept from before whose results were cleared since: over)
      if (first.current) setRun(r => (Object.keys(r.outcomes).some(i => got.cards.some(c => c.id === i) && !got.results[i]) ? fresh() : r))
      first.current = false
      setDeck(got)
      setErr('')
    } catch (e: any) {
      setErr(e.message)
    }
  }, [data.ref])
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => onEvent('note-rename', (d: { id?: string }) => d.id === id && setNaming(true)), [id])
  // Claude added cards or cleared the results: read it again (a reset starts the run over too)
  useEffect(
    () =>
      onEvent('study', (d: { path?: string; reset?: boolean }) => {
        if (d.path !== data.ref) return
        if (d.reset) setRun(fresh())
        load()
      }),
    [data.ref, load],
  )

  const cards = useMemo(() => (deck?.cards ?? []).filter(studyable), [deck])
  const byId = useMemo(() => new Map(cards.map(c => [c.id, c])), [cards])
  // the run's order is the deck as it was at the first answer (cards Claude adds later wait for the next run)
  const order = (run.order ?? cards.map(c => c.id)).filter(i => byId.has(i))
  const total = order.length
  const done = total > 0 && run.pos >= total
  const card = !done ? byId.get(order[run.pos]) : undefined
  const answered = card ? run.outcomes[card.id] : undefined
  const missedIds = order.filter(i => run.outcomes[i] === false)
  const rightCount = order.filter(i => run.outcomes[i] === true).length
  // at the start of a new run: the ones missed the last time they were answered, if that isn't all of them
  const missedBefore = !run.order && run.pos === 0 && deck ? order.filter(i => deck.results[i]?.last?.right === false) : []

  // after a click on a button that goes away (Got it, Next), the card keeps the keyboard: arrows and Space go on working.
  // It holds on (a later redraw, the results coming back, can drop the focus again) till the person goes somewhere else.
  useEffect(() => {
    if (!refocus.current) return
    const el = box.current
    const now = document.activeElement
    if (el && (!now || now === document.body || (!el.contains(now) && now.closest('.react-flow__node') === el.closest('.react-flow__node')))) el.focus({ preventScroll: true })
  })

  const answerBox = useCallback((el: HTMLInputElement | null) => {
    if (el && refocus.current) el.focus({ preventScroll: true })
  }, [])

  const go = (pos: number) => {
    refocus.current = true
    setRun(r => ({ ...r, pos: Math.max(0, Math.min(total, pos)) }))
    setFlipped(false)
    setHint(false)
    setTyped('')
    setChecked(false)
  }
  const record = (c: StudyCardData, right: boolean, pick?: string) => {
    refocus.current = true
    setRun(r => ({ ...r, order: r.order ?? cards.map(x => x.id), outcomes: { ...r.outcomes, [c.id]: right }, picked: pick === undefined ? r.picked : { ...r.picked, [c.id]: pick } }))
    post<StudyDeck>('/api/study/result', { path: data.ref, id: c.id, right, ...(pick === undefined ? {} : { answer: pick }) }).then(setDeck, (e: Error) => board.toast(e.message))
  }
  const mark = (right: boolean) => {
    if (!card) return
    record(card, right)
    go(run.pos + 1)
  }
  const start = (ids: string[] | null) => {
    refocus.current = true
    setRun(fresh(ids))
    setFlipped(false)
    setHint(false)
    setTyped('')
    setChecked(false)
  }
  // a typed answer: the same as the answer (case and spaces aside) is right; anything else is shown beside the answer
  const check = () => {
    if (!card || !typed.trim() || answered !== undefined) return
    if (isRight(card, typed)) record(card, true, typed.trim())
    else setChecked(true)
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (draft || e.altKey || e.ctrlKey || e.metaKey) return
    const t = e.target as HTMLElement
    const arrow = e.key === 'ArrowRight' || e.key === 'ArrowLeft'
    // (the answer box with nothing typed yet lets the arrows go by)
    if (t.closest('input, textarea') && !(arrow && t.closest('.study-write') && !typed)) return
    // the keyboard does what the buttons do: a number picks that choice; 1 missed it, 2 had it; Enter goes on
    const act =
      !card || e.repeat || e.shiftKey ? null
      : e.key === 'Enter' ? (answered !== undefined && !t.closest('button') ? () => go(run.pos + 1) : null)
      : !/^[1-9]$/.test(e.key) || answered !== undefined ? null
      : card.choices ? (card.choices[+e.key - 1] !== undefined ? () => record(card, isRight(card, card.choices![+e.key - 1]), card.choices![+e.key - 1]) : null)
      : +e.key > 2 ? null
      : card.write ? (checked ? () => record(card, e.key === '2', typed.trim()) : null)
      : flipped ? () => mark(e.key === '2')
      : null
    if (act) {
      act()
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const next = run.pos + (e.key === 'ArrowRight' ? 1 : -1)
      // past the last card only once it is answered (that is the end of the run)
      if (e.key === 'ArrowLeft' ? run.pos > 0 : run.pos < total - 1 || (run.pos === total - 1 && answered !== undefined)) go(next)
      e.preventDefault()
      e.stopPropagation()
    } else if (e.key === ' ' && t === box.current && card && !card.choices) {
      setFlipped(f => !f)
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const keepTitle = async (v: string | null) => {
    setNaming(false)
    if (v === null || !v.trim() || !deck || v.trim() === deck.title) return
    try {
      setDeck(await put<StudyDeck>('/api/study', { path: data.ref, title: v, cards: deck.cards, known: deck.cards.map(c => c.id) }))
    } catch (e: any) {
      board.toast(e.message)
    }
  }

  // (the cards there when editing began: any other in the deck by the time it's saved, Claude added meanwhile, and it stays)
  const known = useRef<string[]>([])
  const edit = () => {
    if (!deck) return
    known.current = deck.cards.map(c => c.id)
    setDraft(deck.cards.map(c => ({ ...c, choicesText: (c.choices ?? []).join('\n') })))
  }
  // a deck just made from the palette is one blank card: it opens ready to type into
  const [justMade] = useState(() => !!data.born && Date.now() - data.born < 2500)
  const opened = useRef(false)
  useEffect(() => {
    if (!justMade || opened.current || !deck) return
    opened.current = true
    if (deck.cards.length === 1 && !deck.cards[0].q && !deck.cards[0].a) edit()
  }, [deck, justMade])
  const saveDraft = async () => {
    if (!draft) return
    try {
      const cards = draft.map(({ choicesText, ...c }) => ({ ...c, choices: choicesText.split('\n').map(x => x.trim()).filter(Boolean) }))
      setDeck(await put<StudyDeck>('/api/study', { path: data.ref, cards, known: known.current }))
      setDraft(null)
      start(null)
    } catch (e: any) {
      board.toast(e.message)
    }
  }
  const change = (i: number, patch: Partial<StudyCardData & { choicesText: string }>) => setDraft(d => d && d.map((c, j) => (j === i ? { ...c, ...patch } : c)))

  const actions: CardAction[] = [
    { label: draft ? 'Done editing' : 'Edit cards', icon: Pencil, run: () => (draft ? saveDraft() : edit()) },
    { label: 'Start again', icon: RotateCcw, run: () => start(null), hidden: !!draft },
    { label: 'Clear results', icon: Eraser, run: () => post('/api/study/reset', { path: data.ref }).catch((e: Error) => board.toast(e.message)), hidden: !!draft, more: true },
    { label: 'Rename', icon: Heading, run: () => setNaming(true), keys: 'F2' },
    {
      label: 'Delete deck',
      icon: Trash2,
      danger: true,
      gap: true,
      run: async () => {
        try {
          await post('/api/study/archive', { path: data.ref })
          board.removeCard(id, { quiet: true })
          board.toast('Deck deleted (kept in the .archive of your notes folder)')
        } catch (e: any) {
          board.toast(e.message)
        }
      },
    },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del' },
  ]

  const title = deck?.title ?? ''
  const body = () => {
    if (!deck) return null
    if (draft)
      return (
        <div className="study-edit">
          {draft.map((c, i) => (
            <div className="study-edit-card" key={c.id || i}>
              <div className="study-edit-head">
                <span>Card {i + 1}</span>
                <button type="button" className="study-edit-x" aria-label={`Delete card ${i + 1}`} onClick={() => setDraft(d => d && d.filter((_, j) => j !== i))}>
                  <X className="size-3.5" strokeWidth={2} />
                </button>
              </div>
              <textarea className="study-input" aria-label={`Card ${i + 1} front`} placeholder="Write the question" value={c.q} onChange={e => change(i, { q: e.target.value })} />
              <textarea className="study-input" aria-label={`Card ${i + 1} back`} placeholder="Write the answer" value={c.a} onChange={e => change(i, { a: e.target.value })} />
              <textarea className="study-input" aria-label={`Card ${i + 1} choices`} placeholder="Choices, one per line (optional)" value={c.choicesText} onChange={e => change(i, { choicesText: e.target.value })} />
              <p className="text-[12px] text-muted-foreground">Choices make it a quiz question; include the answer.</p>
              {!c.choicesText.trim() && (
                <label className="study-check">
                  <input type="checkbox" checked={!!c.write} onChange={e => change(i, { write: e.target.checked })} /> Type the answer
                </label>
              )}
            </div>
          ))}
          <div className="study-edit-foot">
            <button type="button" className="study-btn" onClick={() => setDraft(d => d && [...d, { id: '', q: '', a: '', choicesText: '' }])}>
              <Plus className="size-3.5" strokeWidth={2} /> Add card
            </button>
            <button type="button" className="study-btn is-primary" onClick={saveDraft}>
              <Check className="size-3.5" strokeWidth={2} /> Done
            </button>
          </div>
        </div>
      )
    if (!total)
      return (
        <div className="study-empty">
          <p>No cards yet. Ask Claude to make some, or type your own.</p>
          <button type="button" className="study-btn" onClick={edit}>
            <Pencil className="size-3.5" strokeWidth={2} /> Edit cards
          </button>
        </div>
      )
    if (done)
      return (
        <div className="study-done">
          <p className="study-done-line">
            Done: {rightCount} of {total} right
          </p>
          <div className="study-actions">
            <button type="button" className="study-btn" onClick={() => start(null)}>
              <RotateCcw className="size-3.5" strokeWidth={2} /> Again
            </button>
            {missedIds.length > 0 && (
              <button type="button" className="study-btn is-primary" onClick={() => start(missedIds)}>
                Just the missed ones ({missedIds.length})
              </button>
            )}
          </div>
        </div>
      )
    if (!card) return null
    const quiz = !!card.choices
    const pick = run.picked[card.id]
    if (card.write && !quiz)
      return (
        <div className="study-quiz">
          <div className="study-label">Question</div>
          <p className="study-text">{card.q}</p>
          {card.hint && !hint && answered === undefined && (
            <button type="button" className="study-hint-btn" onClick={() => setHint(true)}>
              Show hint
            </button>
          )}
          {card.hint && hint && answered === undefined && <p className="study-hint">{card.hint}</p>}
          {answered === undefined && !checked ? (
            <form
              className="study-write"
              onSubmit={e => {
                e.preventDefault()
                check()
              }}
            >
              <input
                // (the keyboard is on the card already: it goes on into the box)
                ref={answerBox}
                className="study-input" aria-label="Your answer" placeholder="Type your answer" value={typed} onChange={e => setTyped(e.target.value)} />
              <button type="submit" className="study-btn is-primary" disabled={!typed.trim()}>
                Check
              </button>
            </form>
          ) : (
            <div className="study-compare">
              <p>
                <span className="study-label">You wrote</span> <span>{pick ?? typed.trim()}</span>
              </p>
              {answered !== true && (
                <p>
                  <span className="study-label">The answer</span> <span>{card.a}</span>
                </p>
              )}
              {card.why && <p className="study-why">{card.why}</p>}
            </div>
          )}
          {answered === undefined && checked && (
            <div className="study-actions">
              <button type="button" className="study-btn" onClick={() => record(card, false, typed.trim())}>
                <Key n={1} /> Missed it
              </button>
              <button type="button" className="study-btn is-primary" onClick={() => record(card, true, typed.trim())}>
                <Key n={2} /> I had it
              </button>
            </div>
          )}
          {answered !== undefined && (
            <div className="study-verdict">
              <span className={cn('study-verdict-line', answered ? 'is-right' : 'is-wrong')}>{answered ? 'Right' : 'Missed it'}</span>
              <button type="button" className="study-btn is-primary" onClick={() => go(run.pos + 1)}>
                {run.pos + 1 >= total ? 'See results' : 'Next'}
              </button>
            </div>
          )}
        </div>
      )
    return (
      <>
        {quiz ? (
          <div className="study-quiz">
            <div className="study-label">Question</div>
            <p className="study-text">{card.q}</p>
            {card.hint && !hint && answered === undefined && (
              <button type="button" className="study-hint-btn" onClick={() => setHint(true)}>
                Show hint
              </button>
            )}
            {card.hint && hint && answered === undefined && <p className="study-hint">{card.hint}</p>}
            <div className="study-choices" role="group" aria-label="Choices">
              {card.choices!.map((ch, i) => {
                const correct = isRight(card, ch)
                return (
                  <button
                    key={ch}
                    type="button"
                    className={cn('study-choice', answered !== undefined && correct && 'is-right', answered !== undefined && !correct && ch === pick && 'is-wrong', answered !== undefined && !correct && ch !== pick && 'is-dim')}
                    disabled={answered !== undefined}
                    onClick={() => record(card, correct, ch)}
                  >
                    {i < 9 && <Key n={i + 1} />} {ch}
                  </button>
                )
              })}
            </div>
            {answered !== undefined && card.why && <p className="study-why">{card.why}</p>}
            {answered !== undefined && (
              <div className="study-verdict">
                <span className={cn('study-verdict-line', answered ? 'is-right' : 'is-wrong')}>{answered ? 'Right' : `Not quite. The answer: ${card.a}`}</span>
                <button type="button" className="study-btn is-primary" onClick={() => go(run.pos + 1)}>
                  {run.pos + 1 >= total ? 'See results' : 'Next'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <button type="button" className={cn('study-face', flipped && 'is-back')} aria-label={flipped ? 'Answer. Click to see the question' : 'Question. Click to see the answer'} onClick={() => setFlipped(f => !f)}>
              <span className="study-label">{flipped ? 'Answer' : 'Question'}</span>
              <span className="study-text">{flipped ? card.a : card.q}</span>
              {!flipped && <span className="study-flip">Click or press Space to flip</span>}
            </button>
            {flipped && card.why && <p className="study-why">{card.why}</p>}
            {card.hint && !flipped && (hint ? <p className="study-hint">{card.hint}</p> : (
              <button type="button" className="study-hint-btn" onClick={() => setHint(true)}>
                Show hint
              </button>
            ))}
            {(flipped || answered !== undefined) && (
              <div className="study-actions">
                {answered === undefined ? (
                  <>
                    <button type="button" className="study-btn" onClick={() => mark(false)}>
                      <Key n={1} /> Missed it
                    </button>
                    <button type="button" className="study-btn is-primary" onClick={() => mark(true)}>
                      <Key n={2} /> Got it
                    </button>
                  </>
                ) : (
                  <span className={cn('study-verdict-line', answered ? 'is-right' : 'is-wrong')}>{answered ? 'Got it' : 'Missed it'}</span>
                )}
              </div>
            )}
          </>
        )}
      </>
    )
  }

  const shown = Math.min(run.pos + 1, total)
  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={GraduationCap}
      title={err ? <span className="text-destructive">{err}</span> : naming ? <TitleInput value={title} onDone={keepTitle} /> : <TitleButton title={title} empty="Flashcards" always onName={() => setNaming(true)} />}
      subtitle={deck && !draft ? `${total} ${total === 1 ? 'card' : 'cards'}` : undefined}
      actions={actions}
      bodyClassName="study-body"
    >
      <div
        className="study"
        ref={box}
        tabIndex={0}
        onKeyDown={onKey}
        // (gone somewhere else on purpose: the card stops taking the keyboard back)
        onBlur={e => {
          const to = e.relatedTarget as Node | null
          if (to && !box.current?.contains(to)) refocus.current = false
        }}
        aria-label={`${title}. Arrow keys move between cards`}
      >
        {body()}
        {!draft && !flipped && missedBefore.length > 0 && missedBefore.length < total && (
          <button type="button" className="study-hint-btn" onClick={() => start(missedBefore)}>
            Just the {missedBefore.length} missed last time
          </button>
        )}
        {deck && !draft && total > 0 && (
          <div className="study-foot">
            <div className="study-bar" aria-hidden>
              <div style={{ width: `${(Math.min(Object.keys(run.outcomes).length, total) / total) * 100}%` }} />
            </div>
            <span className="study-count">{done ? `${total} of ${total}` : `${shown} of ${total}`}{missedIds.length ? ` · ${missedIds.length} missed` : ''}</span>
          </div>
        )}
      </div>
    </CardShell>
  )
}

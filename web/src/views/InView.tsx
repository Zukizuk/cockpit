// Always in view (an add-on, off until turned on): a small card in the top right of every board that goes round the
// thoughts the person wants to keep seeing and their open tasks. It fades from one to the next, holds still while
// they point at it, type or drag, and is out of the way in Focus, full screen and a tour. Done on a task ticks it off;
// Hide for an hour puts it away for a while.
// It comes and goes rather than staying (14 Dec 2026: on all the time, he hid it every time): a few seconds when Cockpit
// opens, on each board switch and when the window comes back after a while, then it folds to a small mark in the
// corner; resting the pointer on that mark brings it back. (16 Dec: it sat in the top middle and the pointer anywhere
// near there brought it back, over the cards he was reaching for; long thoughts were cut to one line; and the empty
// line's "A thought to keep in view" read as a thought he couldn't delete.) The thoughts are a list to add to, change
// and remove from: the pencil on the card, or Settings > Add-ons.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, EyeOff, Pencil, Plus, Quote, Square, X } from 'lucide-react'
import { get, post, type LocalTask, type TodoState } from '../api'
import { useBoardActions, useBoardData } from '../board'
import { useData } from '../lib'
import { cn } from '@/lib/utils'
import { Tip } from '../components/Tip'

const EVERY = 8000
const HIDDEN_KEY = 'cockpit.inView.hiddenUntil'
/** how long it shows when it comes by itself; after the pointer leaves it, a moment */
const PEEK = 10_000
const LINGER = 2_500
/** the pointer resting on the corner mark this long brings the card back (passing over it doesn't) */
const REST = 250
/** the window away this long: it shows again when it comes back */
const AWAY_FOR = 10 * 60_000

type Item = { kind: 'thought'; text: string } | { kind: 'task'; text: string; id: string; todoist: boolean }

/** Thoughts and tasks taken in turn, so a long list of one doesn't crowd out the other. */
function interleave(thoughts: Item[], tasks: Item[]): Item[] {
  const out: Item[] = []
  for (let i = 0; i < Math.max(thoughts.length, tasks.length); i++) {
    if (i < tasks.length) out.push(tasks[i])
    if (i < thoughts.length) out.push(thoughts[i])
  }
  return out
}

/** Keep a thought in view: added to the thoughts (it turns the add-on on if it was off). */
export async function keepInView(text: string, lines: string[]) {
  const t = text.replace(/\s+/g, ' ').trim().slice(0, 200)
  if (!t) return false
  await post('/api/config', { inView: { lines: [...lines.filter(x => x !== t), t] }, extras: { inView: true } })
  return true
}

/**
 * The thoughts as a list: each one changed in place (emptied, it goes), removed with its ×, a new one added at the
 * bottom, and whether open tasks go round too. Saved as it changes. On the card (the pencil) and in Settings > Add-ons.
 */
export function InViewList({ autoFocus = false, onClose }: { autoFocus?: boolean; onClose?: () => void }) {
  const board = useBoardActions()
  const prefs = useBoardData(d => d.prefs.inView)
  const [adding, setAdding] = useState('')
  const [editing, setEditing] = useState<{ i: number; text: string } | null>(null)
  // (the box changes at once, not when the save comes back)
  const [tasks, setTasks] = useState(prefs.tasks)
  useEffect(() => setTasks(prefs.tasks), [prefs.tasks])
  // (the thoughts too: a change is made to the list as it is now, not as last read. A thought added just after one was
  // removed, before that was read back, brought the removed one back)
  const [lines, setLines] = useState(prefs.lines)
  const now = useRef(lines)
  const show = (l: string[]) => setLines((now.current = l))
  const [saving, setSaving] = useState(0)
  const saved = useRef(Promise.resolve())
  // (read back once nothing is being saved: what Cockpit kept, or the list as it was if a save failed)
  useEffect(() => {
    if (!saving) show(prefs.lines)
  }, [prefs.lines, saving])
  // (one save after the other, so the last one made is the one kept)
  const save = (patch: { lines?: string[]; tasks?: boolean }) => {
    if (patch.lines) show(patch.lines)
    setSaving(n => n + 1)
    saved.current = saved.current.then(async () => {
      try {
        await post('/api/config', { inView: patch })
        await Promise.resolve(board.reloadPrefs())
      } catch (e: any) {
        board.toast(e.message)
      }
      setSaving(n => n - 1)
    })
  }
  const commit = () => {
    if (!editing) return
    const { i, text } = editing
    setEditing(null)
    if (text.trim() !== now.current[i]) save({ lines: now.current.map((l, j) => (j === i ? text.trim() : l)).filter(Boolean) })
  }
  const remove = (line: string) => save({ lines: now.current.filter(l => l !== line) })
  const add = () => {
    const t = adding.trim()
    if (!t) return
    setAdding('')
    save({ lines: [...now.current, t] })
  }
  return (
    <div
      className="inview-list"
      onKeyDown={e => {
        // (Escape while changing a thought only stops changing it)
        if (e.key === 'Escape' && !e.defaultPrevented) onClose?.()
        e.stopPropagation()
      }}
    >
      {lines.length > 0 ? (
        <ul aria-label="Thoughts to keep in view">
          {lines.map((line, i) => (
            <li key={`${i} ${line}`} className="inview-row">
              <Quote className="inview-row-icon" strokeWidth={1.75} aria-hidden />
              {editing?.i === i ? (
                <textarea
                  className="inview-row-input"
                  aria-label="Change this thought"
                  value={editing.text}
                  rows={1}
                  maxLength={200}
                  autoFocus
                  onChange={e => setEditing({ i, text: e.target.value })}
                  onBlur={commit}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      commit()
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      setEditing(null)
                    }
                  }}
                />
              ) : (
                <Tip label="Change it"><button type="button" className="inview-row-text" aria-label={`Change: ${line}`} onClick={() => setEditing({ i, text: line })}>
                  {line}
                </button></Tip>
              )}
              <Tip label="Remove"><button type="button" className="inview-row-del" aria-label={`Remove: ${line}`} onClick={() => remove(line)}>
                <X strokeWidth={1.75} />
              </button></Tip>
            </li>
          ))}
        </ul>
      ) : (
        <p className="inview-list-empty">No thoughts yet.</p>
      )}
      <form
        className="inview-add"
        onSubmit={e => {
          e.preventDefault()
          add()
        }}
      >
        <Plus className="inview-row-icon" strokeWidth={1.75} aria-hidden />
        <input
          className="inview-add-input"
          aria-label="Add a thought"
          placeholder="Add a thought"
          value={adding}
          maxLength={200}
          autoFocus={autoFocus}
          onChange={e => setAdding(e.target.value)}
        />
      </form>
      <label className="study-check inview-tasks">
        <input type="checkbox" checked={tasks} onChange={e => (setTasks(e.target.checked), save({ tasks: e.target.checked }))} /> Go round my open tasks too
      </label>
    </div>
  )
}

export function InView() {
  const board = useBoardActions()
  const on = useBoardData(d => d.prefs.extras.inView)
  const prefs = useBoardData(d => d.prefs.inView)
  const away = useBoardData(d => d.focusing || !!d.expanded)
  const space = useBoardData(d => d.space)
  const [hiddenUntil, setHiddenUntil] = useState(() => Number(localStorage.getItem(HIDDEN_KEY)) || 0)
  const [now, setNow] = useState(Date.now())
  const local = useData(() => (on && prefs.tasks ? get<LocalTask[]>('/api/tasks') : Promise.resolve([] as LocalTask[])), [on, prefs.tasks], { refreshEvery: 60_000 })
  const todo = useData(() => (on && prefs.tasks ? get<TodoState>('/api/todoist') : Promise.resolve(null)), [on, prefs.tasks], { refreshEvery: 120_000 })
  const [at, setAt] = useState(0)
  const [shown, setShown] = useState(true)
  const [held, setHeld] = useState(false)
  const [listing, setListing] = useState(false)
  const busy = useRef(false)
  // shown now (it comes, then goes): by itself a while, or while pointed at, focused in or the list is open
  const [peek, setPeek] = useState(true)
  const peekTimer = useRef(0)
  const restTimer = useRef(0)
  const showFor = useCallback((ms = PEEK) => {
    setPeek(true)
    window.clearTimeout(peekTimer.current)
    peekTimer.current = window.setTimeout(() => setPeek(false), ms)
  }, [])
  useEffect(() => () => (window.clearTimeout(peekTimer.current), window.clearTimeout(restTimer.current)), [])
  const [focused, setFocused] = useState(false)
  const visible = peek || held || listing || focused
  const region = useRef<HTMLDivElement>(null)
  const heldNow = useRef(false)
  heldNow.current = held

  const items = useMemo(() => {
    const thoughts: Item[] = prefs.lines.map(text => ({ kind: 'thought', text }))
    const tasks: Item[] = !prefs.tasks
      ? []
      : todo.data?.configured
        ? todo.data.tasks.filter(t => !t.id.startsWith('t-')).map(t => ({ kind: 'task', text: t.content, id: t.id, todoist: true }))
        : (local.data || []).filter(t => !t.doneOn).map(t => ({ kind: 'task', text: t.content, id: t.id, todoist: false }))
    return interleave(thoughts, tasks)
  }, [prefs, local.data, todo.data])

  // on opening and on each board switch
  useEffect(() => showFor(), [space, showFor])
  // the next one each time it comes back (not the same thought every time)
  const wasVisible = useRef(true)
  useEffect(() => {
    if (visible && !wasVisible.current && items.length > 1) setAt(a => a + 1)
    wasVisible.current = visible
  }, [visible]) // eslint-disable-line react-hooks/exhaustive-deps
  // held, and the pointer has left it: its leave doesn't always come when what was under the pointer went (a task
  // ticked off with Done)
  useEffect(() => {
    let raf = 0
    let last: PointerEvent | null = null
    const move = (e: PointerEvent) => {
      last = e
      if (raf || !heldNow.current) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const r = heldNow.current && region.current?.getBoundingClientRect()
        if (last && r && (last.clientX < r.left || last.clientX > r.right || last.clientY < r.top || last.clientY > r.bottom)) {
          setHeld(false)
          showFor(LINGER)
        }
      })
    }
    addEventListener('pointermove', move, { passive: true })
    return () => {
      removeEventListener('pointermove', move)
      cancelAnimationFrame(raf)
    }
  }, [showFor])

  // the window coming back: tasks ticked elsewhere drop out; a Hide for an hour that has run out ends; back after a
  // while away, it shows again
  const leftAt = useRef(0)
  useEffect(() => {
    const left = () => (leftAt.current = Date.now())
    const back = () => {
      if (leftAt.current && Date.now() - leftAt.current >= AWAY_FOR) showFor()
      leftAt.current = 0
      setNow(Date.now())
      if (on && prefs.tasks) {
        void local.reload()
        void todo.reload()
      }
    }
    addEventListener('focus', back)
    addEventListener('blur', left)
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      removeEventListener('focus', back)
      removeEventListener('blur', left)
      clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, prefs.tasks])

  // still while the person types (anywhere) or holds the pointer down (dragging)
  useEffect(() => {
    const down = () => (busy.current = true)
    const up = () => (busy.current = false)
    addEventListener('pointerdown', down, true)
    addEventListener('pointerup', up, true)
    addEventListener('pointercancel', up, true)
    return () => {
      removeEventListener('pointerdown', down, true)
      removeEventListener('pointerup', up, true)
      removeEventListener('pointercancel', up, true)
    }
  }, [])
  useEffect(() => {
    if (items.length < 2 || held || listing || !visible) return
    const t = setInterval(() => {
      const typing = (document.activeElement as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"], .cm-editor')
      if (busy.current || typing || document.hidden) return
      setShown(false)
      setTimeout(() => {
        setAt(a => a + 1)
        setShown(true)
      }, 320)
    }, EVERY)
    return () => clearInterval(t)
  }, [items.length, held, listing, visible])

  // nothing to go round and the list closed: nothing at all (no empty line to read as a thought)
  if (!on || away || hiddenUntil > now || (!items.length && !listing)) return null
  const item = items.length ? items[at % items.length] : null

  const hideForAnHour = () => {
    const until = Date.now() + 3600_000
    localStorage.setItem(HIDDEN_KEY, String(until))
    setHiddenUntil(until)
    setListing(false)
    board.toast('Hidden for an hour', {
      label: 'Show it',
      run: () => {
        localStorage.removeItem(HIDDEN_KEY)
        setHiddenUntil(0)
      },
    })
  }
  const done = async (it: Extract<Item, { kind: 'task' }>) => {
    try {
      if (it.todoist) await post('/api/todoist/close', { id: it.id })
      else await post(`/api/tasks/${it.id}`, { done: true })
      board.toast(`Done: ${it.text}`)
      await (it.todoist ? todo.reload() : local.reload())
    } catch (e: any) {
      board.toast(e.message)
    }
  }
  const closeList = () => {
    setListing(false)
    setAt(0)
    showFor(LINGER)
  }

  return (
    <div
      ref={region}
      className={cn('inview', !visible && 'is-away')}
      role="region"
      aria-label="Always in view"
      onPointerEnter={() => visible && setHeld(true)}
      onPointerLeave={() => {
        window.clearTimeout(restTimer.current)
        if (!heldNow.current) return
        setHeld(false)
        showFor(LINGER)
      }}
      // (keyboard focus holds it; a click leaves focus on a button, and that mustn't keep it out for good)
      onFocus={e => (e.target as HTMLElement).matches?.(':focus-visible') && setFocused(true)}
      onBlur={e => !e.currentTarget.contains(e.relatedTarget as Node | null) && (setFocused(false), showFor(LINGER))}
    >
      {/* folded away: a small mark in the corner; the pointer resting on it (not passing over it) brings the card back */}
      <Tip label="Always in view"><button
        type="button"
        className="inview-mark"
        aria-label="Show what's in view"
        tabIndex={visible ? -1 : 0}
        onPointerEnter={() => {
          window.clearTimeout(restTimer.current)
          restTimer.current = window.setTimeout(() => (setHeld(true), showFor(LINGER)), REST)
        }}
        onPointerLeave={() => window.clearTimeout(restTimer.current)}
        onClick={() => (setHeld(true), showFor(LINGER))}
      >
        <Quote strokeWidth={1.75} />
      </button></Tip>
      <div className="inview-card glass">
        <div className="inview-head">
          {listing ? (
            <span className="inview-kind">Always in view</span>
          ) : item ? (
            <>
              {item.kind === 'thought' ? <Quote className="inview-icon" strokeWidth={1.75} aria-hidden /> : <Square className="inview-icon" strokeWidth={1.75} aria-hidden />}
              <span className="inview-kind">{item.kind === 'thought' ? 'Thought' : 'Task'}</span>
              {items.length > 1 && (
                <span className="inview-dots" aria-label={`${(at % items.length) + 1} of ${items.length}`}>
                  {items.slice(0, 12).map((_, i) => (
                    <i key={i} className={cn(i === at % items.length && 'is-on')} />
                  ))}
                </span>
              )}
            </>
          ) : null}
          <span className="flex-1" />
          {listing ? (
            <button type="button" className="inview-btn is-text" onClick={closeList}>
              Done
            </button>
          ) : (
            <>
              <Tip label="All thoughts: add, change, remove"><button type="button" className="inview-btn" onClick={() => setListing(true)} aria-label="Change what's in view">
                <Pencil strokeWidth={1.75} />
              </button></Tip>
              <Tip label="Hide for an hour"><button type="button" className="inview-btn" onClick={hideForAnHour} aria-label="Hide for an hour">
                <EyeOff strokeWidth={1.75} />
              </button></Tip>
            </>
          )}
        </div>
        {listing ? (
          <InViewList autoFocus={!prefs.lines.length} onClose={closeList} />
        ) : (
          item && (
            <div className="inview-body">
              <p className={cn('inview-text', !shown && 'is-going')}>{item.text}</p>
              {item.kind === 'task' && (
                <button type="button" className="inview-btn is-text inview-done" onClick={() => void done(item)} aria-label={`Done: ${item.text}`}>
                  <Check strokeWidth={2} /> Done
                </button>
              )}
            </div>
          )
        )}
      </div>
    </div>
  )
}

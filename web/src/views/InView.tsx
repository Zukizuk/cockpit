// Always in view (an add-on, off until turned on): one quiet line at the top of every board, under the tucked tabs,
// that goes round the thoughts the person wants to keep seeing and their open tasks. It fades from one to the next
// (a scrolling line pulls the eye), holds still while they point at it, type or drag, and is out of the way in Focus,
// full screen and a tour. Done on a task ticks it off; Hide for an hour puts the line away for a while.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, EyeOff, Pencil, Quote, Square } from 'lucide-react'
import { get, post, type LocalTask, type TodoState } from '../api'
import { useBoardActions, useBoardData } from '../board'
import { useData } from '../lib'
import { cn } from '@/lib/utils'

const EVERY = 8000
const HIDDEN_KEY = 'cockpit.inView.hiddenUntil'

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

/** Keep a thought in view: added to the line's thoughts (it turns the add-on on if it was off). */
export async function keepInView(text: string, lines: string[]) {
  const t = text.replace(/\s+/g, ' ').trim().slice(0, 200)
  if (!t) return false
  await post('/api/config', { inView: { lines: [...lines.filter(x => x !== t), t] }, extras: { inView: true } })
  return true
}

export function InView() {
  const board = useBoardActions()
  const on = useBoardData(d => d.prefs.extras.inView)
  const prefs = useBoardData(d => d.prefs.inView)
  const away = useBoardData(d => d.focusing || !!d.expanded)
  const [hiddenUntil, setHiddenUntil] = useState(() => Number(localStorage.getItem(HIDDEN_KEY)) || 0)
  const [now, setNow] = useState(Date.now())
  const local = useData(() => (on && prefs.tasks ? get<LocalTask[]>('/api/tasks') : Promise.resolve([] as LocalTask[])), [on, prefs.tasks], { refreshEvery: 60_000 })
  const todo = useData(() => (on && prefs.tasks ? get<TodoState>('/api/todoist') : Promise.resolve(null)), [on, prefs.tasks], { refreshEvery: 120_000 })
  const [at, setAt] = useState(0)
  const [shown, setShown] = useState(true)
  const [held, setHeld] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [tasksOn, setTasksOn] = useState(true)
  const busy = useRef(false)

  const items = useMemo(() => {
    const thoughts: Item[] = prefs.lines.map(text => ({ kind: 'thought', text }))
    const tasks: Item[] = !prefs.tasks
      ? []
      : todo.data?.configured
        ? todo.data.tasks.filter(t => !t.id.startsWith('t-')).map(t => ({ kind: 'task', text: t.content, id: t.id, todoist: true }))
        : (local.data || []).filter(t => !t.doneOn).map(t => ({ kind: 'task', text: t.content, id: t.id, todoist: false }))
    return interleave(thoughts, tasks)
  }, [prefs, local.data, todo.data])

  // the window coming back: tasks ticked elsewhere drop out; a Hide for an hour that has run out ends
  useEffect(() => {
    const back = () => {
      setNow(Date.now())
      if (on && prefs.tasks) {
        void local.reload()
        void todo.reload()
      }
    }
    addEventListener('focus', back)
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      removeEventListener('focus', back)
      clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, prefs.tasks])

  // still while pointed at, while the person types (anywhere) or holds the pointer down (dragging)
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
    if (items.length < 2 || held || editing) return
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
  }, [items.length, held, editing])

  if (!on || away || hiddenUntil > now) return null
  const item = items.length ? items[at % items.length] : null

  const hideForAnHour = () => {
    const until = Date.now() + 3600_000
    localStorage.setItem(HIDDEN_KEY, String(until))
    setHiddenUntil(until)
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
  const openEdit = () => {
    setDraft(prefs.lines.join('\n'))
    setTasksOn(prefs.tasks)
    setEditing(true)
  }
  const saveEdit = async () => {
    try {
      await post('/api/config', { inView: { lines: draft.split('\n'), tasks: tasksOn } })
      await board.reloadPrefs()
      setEditing(false)
      setAt(0)
    } catch (e: any) {
      board.toast(e.message)
    }
  }

  return (
    <div className="inview" role="region" aria-label="Always in view" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <div className="inview-line glass">
        {item ? (
          <>
            {item.kind === 'thought' ? <Quote className="inview-icon" strokeWidth={1.75} aria-hidden /> : <Square className="inview-icon" strokeWidth={1.75} aria-hidden />}
            <span className={cn('inview-text', !shown && 'is-going')} title={item.text}>
              {item.text}
            </span>
            {items.length > 1 && (
              <span className="inview-dots" aria-label={`${(at % items.length) + 1} of ${items.length}`}>
                {items.slice(0, 12).map((_, i) => (
                  <i key={i} className={cn(i === at % items.length && 'is-on')} />
                ))}
              </span>
            )}
            {item.kind === 'task' && (
              <button type="button" className="inview-btn is-text" onClick={() => void done(item)} aria-label={`Done: ${item.text}`}>
                <Check strokeWidth={2} /> Done
              </button>
            )}
          </>
        ) : (
          <button type="button" className="inview-empty" onClick={openEdit}>
            A thought to keep in view
          </button>
        )}
        <button type="button" className="inview-btn" onClick={openEdit} aria-label="Change what's in view" title="Change what's in view">
          <Pencil strokeWidth={1.75} />
        </button>
        <button type="button" className="inview-btn" onClick={hideForAnHour} aria-label="Hide for an hour" title="Hide for an hour">
          <EyeOff strokeWidth={1.75} />
        </button>
      </div>
      {editing && (
        <form
          className="inview-edit glass"
          onSubmit={e => {
            e.preventDefault()
            void saveEdit()
          }}
          onKeyDown={e => {
            if (e.key === 'Escape') setEditing(false)
            e.stopPropagation()
          }}
        >
          <label className="inview-edit-label" htmlFor="inview-lines">
            Thoughts to keep in view, one a line
          </label>
          <textarea id="inview-lines" className="study-input" rows={4} value={draft} autoFocus placeholder="Pin a thought to keep in view" onChange={e => setDraft(e.target.value)} />
          <label className="study-check">
            <input type="checkbox" checked={tasksOn} onChange={e => setTasksOn(e.target.checked)} /> Go round my open tasks too
          </label>
          <div className="inview-edit-foot">
            <button type="button" className="study-btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="study-btn is-primary">
              Save
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

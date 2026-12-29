// A note on the board. A sticky note (any note that isn't a journal page or a draft) is paper you write on
// directly: click anywhere in it and type, or select it and just start typing. A journal page or a draft is a card
// that opens ready to write too, with Read one click away. Both save as you type. A note has no title until it's
// given one: click the top of the card (or F2, or ⋯ > Add a title). The title lives only there, kept beside the
// note, so the note itself stays plain writing.
import { useEffect, useRef, useState } from 'react'
import { useNodeId, type NodeProps } from '@xyflow/react'
import { Archive, BookOpen, Quote, CalendarCheck, ChevronLeft, ChevronRight, Code2, Copy, ExternalLink, Heading, Lock, LockOpen, Maximize2, NotebookPen, Pencil, Pin, RefreshCw, StickyNote, X } from 'lucide-react'
import { editorLabel, openOutside, track } from '../api'
import { isSticky, listedNote, useBoardActions, useBoardData, type CardNode } from '../board'
import { keepInView } from '../views/InView'
import { NotePane, noteKind, noteTitle, useNote } from '../components/NotePane'
import { post } from '../api'
import { onEvent } from '../lib'
import { currentCaller } from '../agent/bridge'
import { CardShell, IconButton, type CardAction } from './CardShell'
import { dayLabel, dayOf, journalPages, openToday, useJournalSync, useTodayPage } from '../journal'
import { cn } from '@/lib/utils'
import { Tip } from '../components/Tip'

export function NoteCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const covered = useBoardData(d => [d.expanded, d.expanded?.beside].some(t => t?.type === 'note' && t.ref === data.ref))
  const note = useNote(data.ref, covered)
  const sticky = isSticky('note', data.ref)
  const journal = useJournalSync(data.ref.startsWith('journal/'))
  const [reading, setReading] = useState(false)
  // only a note put on the board just now takes the cursor (not every note card when the board loads, nor one an
  // agent wrote: that stays as it reads, without its ** showing in the editor). An agent's is marked as its own a
  // moment after it's made, so a call running now counts too: it took the cursor from a box you were typing in
  const [fresh] = useState(() => !!data.born && !data.madeBy && !currentCaller() && Date.now() - data.born < 2500)
  const listed = useBoardData(d => listedNote(d.notes, data.ref)?.given) ?? ''
  const editor = useBoardData(d => d.prefs.editor)
  const stickyColor = useBoardData(d => d.prefs.stickyColor)
  const inViewLines = useBoardData(d => d.prefs.inView.lines)
  const inViewOn = useBoardData(d => d.prefs.extras.inView)
  // the title just typed, until the notes list catches up
  const [typed, setTyped] = useState<string | null>(null)
  useEffect(() => setTyped(null), [listed])
  const own = typed ?? listed
  const title = own || noteTitle(note.text, data.ref)
  const [naming, setNaming] = useState(false)
  const expand = () => board.expand({ type: 'note', ref: data.ref })
  // writing in a sticky note, Ctrl+Enter makes the next one beside it, in the same colour, with the cursor in it (as
  // FigJam's Tab does): a row of notes without leaving the keys
  useEffect(() => {
    if (!sticky) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
      if (!(e.target as HTMLElement | null)?.closest(`.react-flow__node[data-id="${id}"] .cm-editor`)) return
      e.preventDefault()
      e.stopPropagation()
      void note.settle().then(() => board.newSticky('', { near: id, ...(data.color ? { color: data.color } : {}) }))
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sticky, id, data.color])

  // a journal day: always today unless you step back; an earlier day is read-only until unlocked
  const day = dayOf(data.ref)
  const today = useTodayPage()
  const past = !!day && day < dayOf(today)
  const [unlocked, setUnlocked] = useState(false)
  useEffect(() => setUnlocked(false), [data.ref])
  const locked = past && !unlocked
  const notesList = useBoardData(d => (day ? d.notes : null))
  const pages = day ? journalPages((notesList?.notes || []).map(n => n.path), today) : []
  const at = pages.indexOf(data.ref)
  const goTo = async (ref: string) => {
    try {
      await note.settle()
      if (ref !== today) track('journal.past')
      board.retarget(id, ref === today ? await openToday() : ref)
      return true
    } catch (e: any) {
      board.toast(e.message)
      return false
    }
  }
  // a new day moves the card to the new page (only once the day has changed, so a past day you're reading stays put
  // until tomorrow; the day it last saw is kept in this browser)
  useEffect(() => {
    if (!day) return
    const key = `cockpit.journal-day.${id}`
    let seen: string | null = null
    try {
      seen = localStorage.getItem(key)
    } catch {}
    const keep = () => {
      try {
        localStorage.setItem(key, today)
      } catch {}
    }
    // the new day is written down only once the card has moved: a roll that failed is tried again next time
    if (seen && seen !== today && data.ref !== today) void goTo(today).then(ok => ok && keep())
    else keep()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, !!day])
  // F2 on the board, with this card selected
  useEffect(() => onEvent('note-rename', (d: { id?: string }) => d.id === id && setNaming(true)), [id])
  // archived: saved first (what was just typed), then the file goes to .archive and the card off the board
  const archive = async (quiet = false) => {
    try {
      await note.settle()
      await note.archive()
      board.removeCard(id, { quiet: true })
      if (!quiet) board.toast('Archived (kept in .archive)')
    } catch (e: any) {
      board.toast(e.message)
    }
  }
  const archiveRef = useRef(archive)
  archiveRef.current = archive
  // several notes archived at once from one card's menu (the toast says how many)
  useEffect(() => onEvent('note-archive', (d: { ids?: string[] }) => void (d.ids?.includes(id) && archiveRef.current(true))), [id])
  const keepTitle = (v: string | null) => {
    setNaming(false)
    if (v === null || v.trim() === own) return
    setTyped(v.trim())
    post('/api/notes/title', { path: data.ref, title: v }).catch(e => (setTyped(null), board.toast(e.message)))
  }
  // the top of the card: the title (or, on hover, room for one); a click names it
  const titleSlot = naming ? (
    <TitleInput value={own} onDone={keepTitle} />
  ) : (
    <TitleButton title={own} empty={day ? `Journal, ${dayLabel(data.ref)}` : 'Untitled note'} always={!sticky} onName={() => setNaming(true)} />
  )

  const actions: CardAction[] = [
    { label: 'Open full screen', icon: Maximize2, run: expand, keys: 'Space', more: true },
    { label: own ? 'Rename' : 'Add a title', icon: Heading, run: () => setNaming(true), keys: 'F2' },
    ...(journal.enabled ? [{ label: 'Sync with Kokoro now', icon: RefreshCw, run: () => note.save().then(journal.syncNow).then(board.toast) }] : []),
    { label: 'Copy the text', icon: Copy, run: () => board.copy(note.text.trim(), 'Copied'), hidden: !note.text.trim() },
    { label: 'Pin to Quick access', icon: Pin, run: () => board.pin({ note: data.ref, title }), more: true },
    // a sticky's words on the Always in view line at the top of every board (with that add-on on)
    {
      label: 'Keep in view',
      icon: Quote,
      more: true,
      hidden: !sticky || !note.text.trim() || !inViewOn,
      run: () =>
        keepInView(note.text, inViewLines).then(
          () => (board.reloadPrefs(), board.toast('On the line at the top of every board')),
          (e: Error) => board.toast(e.message),
        ),
    },
    {
      label: editorLabel(editor),
      icon: editor === 'vscode' ? Code2 : ExternalLink,
      run: () => note.save().then(() => openOutside({ kind: 'note', path: data.ref, how: 'editor' })).catch(e => board.toast(e.message)),
      more: true,
    },
    { label: 'Archive note', icon: Archive, danger: true, gap: true, run: () => archive() },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del' },
  ]

  if (sticky)
    return (
      <CardShell
        selected={!!selected}
        pulse={data.pulse}
        born={data.born}
        icon={StickyNote}
        title={title}
        sticky={data.color || stickyColor}
        stripText={
          note.status === 'conflict' || note.status === 'error' ? (
            note.statusText
          ) : data.folded && !own && !naming ? (
            // rolled up with no title of its own: its first line names it
            <span className="note-title">{title}</span>
          ) : (
            titleSlot
          )
        }
        onExpand={expand}
        quick={<IconButton icon={Maximize2} label="Open full screen" onClick={expand} />}
        actions={actions}
        bodyClassName="sticky-body"
      >
        <NotePane path={data.ref} mode="write" note={note} compact autoFocus={fresh} focusId={id} placeholder="Write…" />
      </CardShell>
    )

  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={NotebookPen}
      title={titleSlot}
      subtitle={[day ? (data.ref === today ? 'Today' : dayLabel(data.ref)) : noteKind(data.ref), locked && 'Read only', note.statusText, journal.text].filter(Boolean).join(' · ')}
      onExpand={expand}
      quick={
        <>
          {day && at > 0 && <IconButton icon={ChevronLeft} label="Earlier" onClick={() => goTo(pages[at - 1])} />}
          {day && at >= 0 && at < pages.length - 1 && <IconButton icon={ChevronRight} label="Later" onClick={() => goTo(pages[at + 1])} />}
          {past && <IconButton icon={CalendarCheck} label="Back to today" onClick={() => goTo(today)} />}
          {past ? (
            <IconButton icon={locked ? Lock : LockOpen} label={locked ? 'Unlock to edit' : 'Lock again'} active={!locked} onClick={() => setUnlocked(!unlocked)} />
          ) : (
            <IconButton icon={reading ? Pencil : BookOpen} label={reading ? 'Write' : 'Read'} onClick={() => setReading(!reading)} />
          )}
          <IconButton icon={Maximize2} label="Open full screen" onClick={expand} />
        </>
      }
      actions={actions}
    >
      <NotePane path={data.ref} mode={locked || (!past && reading) ? 'read' : 'write'} note={note} compact autoFocus={fresh && !locked} focusId={id} />
    </CardShell>
  )
}

/** The title, or a faint "Untitled" where one can go (on a sticky note, only on hover). A click names it; a
 * double-click still opens the note. */
/** The last press on a card's title (kept outside the button: a press can redraw the header and the button with it). */
const titlePress = new Map<string, { x: number; y: number; was: boolean; at: number }>()

export function TitleButton({ title, empty, always, onName }: { title: string; empty: string; always: boolean; onName: () => void }) {
  const timer = useRef<number>(0)
  // A click (or a drag) on the title selects and moves the card, as anywhere on its header; a click on the title of
  // a card that was already selected renames it, as in Explorer (and F2 and the menu's Rename always do)
  const nodeId = useNodeId()
  return (
    <Tip label={title ? `${title}. Click again to rename (F2)` : undefined}><button
      type="button"
      className={cn('note-title', !title && 'is-empty', always && 'is-always')}
      onPointerDown={e => {
        const n = nodeId ? document.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`) : null
        if (nodeId) titlePress.set(nodeId, { x: e.clientX, y: e.clientY, was: !!n?.classList.contains('selected'), at: Date.now() })
      }}
      onClick={e => {
        const p = nodeId ? titlePress.get(nodeId) : undefined
        if (nodeId) titlePress.delete(nodeId)
        // a drag, or the click that selects it: not a rename
        if (!p || !p.was || Date.now() - p.at > 1500 || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return
        // (the board's own click would take the focus from the title box as it opens)
        e.stopPropagation()
        // wait a moment: the first click of a double-click (full screen) shouldn't start naming
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(onName, 260)
      }}
      onDoubleClick={() => window.clearTimeout(timer.current)}
    >
      {title || empty}
    </button></Tip>
  )
}

/** The title being typed: Enter keeps it (empty takes the title away), Esc leaves it as it was. */
export function TitleInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const born = useRef(Date.now())
  const finish = (v: string | null) => {
    if (done.current) return
    done.current = true
    onDone(v)
  }
  const grab = () => {
    const el = ref.current
    if (el && document.activeElement !== el) {
      el.focus()
      el.select()
    }
  }
  // a closing menu hands focus back to its button a moment later, so take it again
  useEffect(() => {
    grab()
    const timers = [0, 60, 160, 320].map(ms => window.setTimeout(grab, ms))
    return () => timers.forEach(t => window.clearTimeout(t))
  }, [])
  return (
    <input
      ref={ref}
      defaultValue={value}
      placeholder="Untitled"
      aria-label="Title"
      className="note-title-input nodrag"
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        else if (e.key === 'Escape') finish(null)
      }}
      onBlur={e => (Date.now() - born.current < 450 ? window.setTimeout(grab, 0) : finish(e.currentTarget.value))}
    />
  )
}

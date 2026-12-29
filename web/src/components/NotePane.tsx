// A note (journal page, thought or note) that saves as you type and never overwrites a change made elsewhere.
// The same pane sits in a card on the board and full screen.
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { NotebookPen } from 'lucide-react'
import { get, post, put, putLeaving, type NoteRead, type NoteSaved } from '../api'
import { clock, onEvent } from '../lib'
import type { NoteChoice } from './Editor'
import { NoteLite } from './NoteLite'
import { NoteRich } from './NoteRich'
import { hasMarkdownBlocks } from '../lib/markdownBlocks'
import { listedNote, useBoardActions, useBoardData } from '../board'
import { refsIn } from '../noteRefs'
import { Markdown } from './Markdown'
import { Marked } from './Marked'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Tip } from './Tip'

export type NoteMode = 'write' | 'split' | 'read'
type Status = 'loading' | 'saved' | 'dirty' | 'saving' | 'conflict' | 'error'

function joinRel(notePath: string, href: string) {
  const clean = decodeURIComponent(href.split('#')[0].split('?')[0])
  const parts = notePath.split('/').slice(0, -1)
  for (const seg of clean.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

export function noteKind(path: string) {
  return path.startsWith('journal/')
    ? 'Journal'
    : path.startsWith('thoughts/')
      ? 'Thought'
      : path.startsWith('drafts/')
        ? 'Draft'
        : path.startsWith('stickies/')
          ? 'Sticky note'
          : 'Note'
}

const HEADING = /^\s{0,3}#{1,3}\s+(.+?)\s*$/

/** A note's own title: a heading on its first line of text. A note has none until one is given. */
export function titleLine(text: string): { index: number; title: string } {
  const lines = text.split(/\r?\n/)
  const index = lines.findIndex(l => l.trim())
  const m = index >= 0 ? HEADING.exec(lines[index]) : null
  return m ? { index, title: m[1] } : { index: -1, title: '' }
}

/** Its title; a note without one is called by its first line of words. */
export function noteTitle(text: string, path: string) {
  const heading = titleLine(text).title
  if (heading) return heading
  const line = text
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, '').trim())
    .find(l => l && !/^[-=*_#`~\s]+$/.test(l))
  if (line) return line.length > 60 ? `${line.slice(0, 57)}…` : line
  return path.startsWith('stickies/') ? 'Sticky note' : path.split('/').pop()?.replace(/\.(md|markdown|txt)$/i, '') || path
}

interface Snap {
  text: string
  status: Status
  savedAt: number
  disk: { text: string; mtime: number } | null
  error: string
  /** its file has been read: until then nothing typed is taken, as saving it would write over words never seen */
  loaded: boolean
}

/** Changed elsewhere while it was written in here: the other version, with the lines typed here that it lacks at its end,
 * marked. The same text when it lacks none. */
const bothKept = (theirs: string, ours: string) => {
  const have = new Set(theirs.split('\n').map(l => l.trim()))
  const extra = ours.split('\n').filter(l => l.trim() && !have.has(l.trim()))
  return extra.length ? `${theirs.replace(/\s+$/, '')}\n\n(Written here while it was changed elsewhere, kept:)\n${extra.join('\n')}\n` : theirs
}

/**
 * One copy of a note, shared by everything showing it (its card and full screen), so two editors of the same
 * note never trip over each other. Disk changes are compared by content, so the app's own saves (and a sync
 * that wrote the same text) never count as "changed elsewhere"; only a real edit elsewhere over unsaved typing does.
 */
class NoteStore {
  snap: Snap = { text: '', status: 'loading', savedAt: 0, disk: null, error: '', loaded: false }
  private subs = new Set<() => void>()
  private base: number | null = null
  private latest = ''
  private saved = ''
  private timer: ReturnType<typeof setTimeout> | null = null
  private saving: Promise<void> | null = null
  private recheck = false
  private stopEvents: (() => void) | null = null
  /** When its last card let it go (kept as read, in resting): it is read again then only if the file changed since */
  restedAt = 0

  constructor(readonly path: string) {}

  private set(p: Partial<Snap>) {
    this.snap = { ...this.snap, ...p }
    this.subs.forEach(fn => fn())
  }

  subscribe = (fn: () => void) => {
    this.subs.add(fn)
    if (this.subs.size === 1) {
      stores.set(this.path, this)
      // (one event names all that changed together; one naming nothing is about the whole folder)
      this.stopEvents = onEvent('notes', (d: { path?: string; paths?: string[] }) => {
        const named = d.paths ?? (d.path ? [d.path] : [])
        if (!named.length || named.some(p => p.replace(/\\/g, '/') === this.path)) this.fromDisk()
      })
      if (this.snap.status === 'loading' || this.snap.status === 'error') this.load()
      else if (!this.restedAt || changedSince(this.path, this.restedAt)) this.fromDisk()
      this.restedAt = 0
    }
    return () => {
      this.subs.delete(fn)
      if (this.subs.size) return
      // last one gone: write what's pending (kept beside the other version if it changed elsewhere), then forget
      // this copy
      this.settle().catch(() => {})
      this.stopEvents?.()
      stores.delete(this.path)
      // kept as read for a while: a card drawn again (the board redraws its cards as it changes, and as the view moves)
      // doesn't fetch its file again unless it changed (18 Dec: 150 stickies, each new card fetched all of them twice)
      if (this.snap.status === 'saved' && !this.dirty()) rest(this)
    }
  }

  private async read() {
    return get<NoteRead>(`/api/notes/file?p=${encodeURIComponent(this.path)}`)
  }

  load = async () => {
    try {
      const n = await this.read()
      this.base = n.mtime
      this.latest = this.saved = n.text
      this.set({ text: n.text, savedAt: n.mtime, status: 'saved', error: '', loaded: true })
    } catch (e: any) {
      // a sticky note left empty is cleaned away; brought back (Undo), it starts empty and is written at the first word
      if (this.path.startsWith('stickies/') && /gone/i.test(e.message)) {
        this.base = null
        this.latest = this.saved = ''
        this.set({ text: '', savedAt: 0, status: 'saved', error: '', loaded: true })
        return
      }
      this.set({ error: e.message, status: 'error' })
    }
  }

  private dirty() {
    return this.latest !== this.saved
  }

  /** The file changed on disk (our own save, a sync, an agent, another program). */
  private async fromDisk() {
    if (this.snap.status === 'loading') return
    if (!this.snap.loaded) return void this.load()
    if (this.saving) {
      this.recheck = true
      return
    }
    let n: NoteRead
    try {
      n = await this.read()
    } catch {
      return // moved meanwhile
    }
    if (this.saving) {
      this.recheck = true
      return
    }
    if (n.text === this.saved || n.text === this.latest) {
      // nothing new in it for us
      this.base = n.mtime
      if (n.text === this.latest) this.saved = n.text
      this.set({ savedAt: n.mtime, status: this.dirty() ? 'dirty' : 'saved' })
    } else if (!this.dirty()) {
      this.base = n.mtime
      this.latest = this.saved = n.text
      this.set({ text: n.text, savedAt: n.mtime, status: 'saved', disk: null })
    } else {
      this.set({ disk: { text: n.text, mtime: n.mtime }, status: 'conflict' })
    }
  }

  /** The page is going: what's typed and not yet saved goes with it, now (nothing can be waited for). */
  leave = () => {
    if (!this.snap.loaded || !this.dirty()) return
    // (changed elsewhere and not yet chosen: both kept, as when its card is closed)
    if (this.snap.status === 'conflict') {
      const { disk } = this.snap
      const text = disk && bothKept(disk.text, this.latest)
      if (disk && text !== disk.text) putLeaving('/api/notes/file', { path: this.path, text, baseMtime: disk.mtime }, { baseMtime: disk.mtime })
      return
    }
    // (with a save of its own still out, the time it goes by is about to change)
    putLeaving('/api/notes/file', { path: this.path, text: this.latest, baseMtime: this.saving ? null : this.base }, { baseMtime: this.base })
  }

  save = async (force = false): Promise<void> => {
    if (!this.snap.loaded) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.saving) {
      await this.saving
      if (!force && !this.dirty()) return
    }
    const body = this.latest
    if (!force && body === this.saved) return
    if (this.snap.status === 'conflict' && !force) return
    this.set({ status: 'saving' })
    const run = (async () => {
      try {
        let r = await put<NoteSaved>('/api/notes/file', { path: this.path, text: body, baseMtime: force ? null : this.base })
        // the disk copy differs only by its time (our own earlier write, or a sync of the same text): write anyway
        if (r.conflict && (r.text === this.saved || r.text === body)) r = await put<NoteSaved>('/api/notes/file', { path: this.path, text: body, baseMtime: null })
        if (r.conflict) {
          this.set({ disk: { text: r.text || '', mtime: r.mtime }, status: 'conflict' })
          return
        }
        this.base = r.mtime
        this.saved = body
        this.set({ savedAt: r.mtime, disk: null, status: this.dirty() ? 'dirty' : 'saved' })
      } catch (e: any) {
        this.set({ error: e.message, status: 'error' })
      }
    })()
    this.saving = run
    await run
    this.saving = null
    if (this.recheck) {
      this.recheck = false
      this.fromDisk()
    }
    if (this.dirty() && this.snap.status !== 'conflict' && !this.timer) this.timer = setTimeout(() => this.save(), 800)
  }

  /**
   * Before the note is closed, archived or left for another page: what's pending is saved. While it is "changed
   * elsewhere", saving would write over the other version and not saving would lose the typing, so the lines typed
   * here that aren't in the other version are added at its end, marked: both kept.
   */
  settle = async (): Promise<void> => {
    if (this.snap.status !== 'conflict' || !this.dirty()) return this.save()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const ours = this.latest
    for (let i = 0; i < 2; i++) {
      const n = await this.read()
      const text = bothKept(n.text, ours)
      if (text === n.text) return this.takeDisk(n)
      const r = await put<NoteSaved>('/api/notes/file', { path: this.path, text, baseMtime: n.mtime })
      if (r.conflict) continue // changed again meanwhile: read it again
      this.base = r.mtime
      this.latest = this.saved = text
      this.set({ text, savedAt: r.mtime, disk: null, status: 'saved' })
      return
    }
    throw new Error('The note keeps changing elsewhere: what you typed is still open here')
  }

  change = (t: string) => {
    if (t === this.latest || !this.snap.loaded) return
    this.latest = t
    // typed back to the other version: nothing left to choose
    if (this.snap.status === 'conflict' && this.snap.disk && t === this.snap.disk.text) return this.takeDisk()
    if (this.snap.status === 'conflict') return this.set({ text: t })
    this.set({ text: t, status: this.dirty() ? 'dirty' : 'saved' })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.save(), 800)
  }

  takeDisk = (read?: { text: string; mtime: number }) => {
    const disk = read ?? this.snap.disk
    if (!disk) return
    this.base = disk.mtime
    this.latest = this.saved = disk.text
    this.set({ text: disk.text, savedAt: disk.mtime, disk: null, status: 'saved' })
  }
}

const stores = new Map<string, NoteStore>()
if (typeof window !== 'undefined') addEventListener('pagehide', () => stores.forEach(s => s.leave()))
/** Notes no card shows just now, as last read (the most recent 800) */
const resting = new Map<string, NoteStore>()
const rest = (s: NoteStore) => {
  s.restedAt = Date.now()
  resting.delete(s.path)
  resting.set(s.path, s)
  if (resting.size > 800) resting.delete(resting.keys().next().value!)
}
/** When each note last changed on disk, as told; and when "something in the folder" did (an event naming nothing) */
const changedAt = new Map<string, number>()
let allChangedAt = 0
const changedSince = (path: string, t: number) => allChangedAt >= t || (changedAt.get(path) ?? 0) >= t
if (typeof window !== 'undefined')
  onEvent('notes', (d: { path?: string; paths?: string[] }) => {
    const named = d?.paths ?? (d?.path ? [d.path] : [])
    const now = Date.now()
    if (!named.length) allChangedAt = now
    for (const p of named) changedAt.set(p.replace(/\\/g, '/'), now)
  })
// (connected again: what changed meanwhile wasn't told, so every kept note is read again when next shown)
if (typeof window !== 'undefined') onEvent('hello', () => void (allChangedAt = Date.now()))

/** A note's first line, as read already for its card (to name it by): undefined if it hasn't been read */
export const noteFirstLine = (path: string) =>
  (stores.get(path) ?? resting.get(path))?.snap.text?.split('\n').map(l => l.replace(/^#+\s*/, '').replace(/[*_`]/g, '').replace(/^\s*([-•*]|\d+\.)\s+/, '').trim()).find(Boolean)

/** A note's text as its card has it from the file (undefined: not read yet, or being written in) */
export const noteAsRead = (path: string) => {
  const s = stores.get(path)?.snap
  return s?.loaded && s.status === 'saved' ? s.text : undefined
}

/** covered: what shows it is behind full screen, so it isn't drawn again for each key typed there (~200 ms a key in a
 *  long sticky note); it has the latest as soon as it is uncovered. */
export function useNote(path: string, covered = false) {
  const store = useMemo(() => {
    let s = stores.get(path) ?? resting.get(path)
    resting.delete(path)
    if (!s) s = new NoteStore(path)
    stores.set(path, s)
    return s
  }, [path])
  const held = useRef({ store, snap: store.snap })
  const snap = useSyncExternalStore(store.subscribe, () => {
    if (!covered || held.current.store !== store || !held.current.snap.loaded) held.current = { store, snap: store.snap }
    return held.current.snap
  })
  const { text, status, savedAt, disk, error, loaded } = snap

  const statusText =
    status === 'saving' ? 'Saving…' : status === 'dirty' ? 'Unsaved' : status === 'saved' ? (savedAt ? `Saved ${clock(savedAt)}` : '') : status === 'conflict' ? 'Changed elsewhere' : status === 'error' ? (loaded ? 'Not saved' : 'Not read') : ''

  return { text, status, statusText, error, disk, loaded, load: store.load, change: store.change, save: store.save, settle: store.settle, takeDisk: () => store.takeDisk(), archive: () => post('/api/notes/archive', { path }) }
}

// CodeMirror is its own file: a note shows plain text (NoteLite) until it's written in. The file is fetched once the
// board has painted, so by the time anyone clicks a note it's already here.
// (once it's here it is used as it is: a lazy one waits even then, and React keeps what stands in for it up for 300 ms,
// so the first note clicked had no cursor for that long and what was typed went to the board as its keys)
let editorHere: typeof import('./Editor').Editor | undefined
const importEditor = () => import('./Editor').then(m => ((editorHere = m.Editor), m))
const LazyEditor = lazy(() => importEditor().then(m => ({ default: m.Editor })))
if (typeof window !== 'undefined') {
  if ('requestIdleCallback' in window) requestIdleCallback(() => void importEditor(), { timeout: 1500 })
  else setTimeout(() => void importEditor(), 600)
}

/** What's typed between the click that opens a note and its editor being there (the first note opened, on a slow start):
 *  held here and put in as the editor comes, never taken as the board's keys (Space opens a card full screen). */
function HoldKeys({ into, children }: { into: React.RefObject<string>; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || t?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]')) return
      if (e.key.length === 1) into.current += e.key
      else if (e.key === 'Enter') into.current += '\n'
      else if (e.key === 'Backspace') into.current = into.current.slice(0, -1)
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [into])
  return children
}

interface PaneProps {
  path: string
  mode: NoteMode
  note: ReturnType<typeof useNote>
  compact?: boolean
  /** Cursor in it at once (full screen, or a note just made). */
  autoFocus?: boolean
  /** The card's id: typing on the selected card goes into this note. */
  focusId?: string
  placeholder?: string
}

export function NotePane({ path, mode, note, compact, autoFocus, focusId, placeholder }: PaneProps) {
  // (only what it uses: the list of notes only for a journal page, so a note card isn't drawn again when any note changes)
  const board = useBoardActions()
  const journal = path.startsWith('journal/')
  // a journal page can refer to other notes: [[ lists them (sticky notes first), a click on one opens it
  const allNotes = useBoardData(d => (journal ? d.notes?.notes : undefined))
  // passages Claude marked in it (lit up, walked through full screen)
  const marks = useBoardData(d => listedNote(d.notes, path)?.marks)
  const choices = useCallback(
    (): NoteChoice[] =>
      (allNotes || [])
        .filter(n => !n.path.startsWith('journal/') && n.path !== path)
        .sort((a, b) => Number(b.path.startsWith('stickies/')) - Number(a.path.startsWith('stickies/')) || b.mtime - a.mtime)
        .map(n => ({ path: n.path, title: n.title || n.name.replace(/\.md$/i, ''), detail: noteKind(n.path) })),
    [allNotes, path],
  )
  const openNote = useCallback((p: string) => board.expand({ type: 'note', ref: p }), [board])
  const refs = journal ? refsIn(note.text) : []
  // The editor comes up when the note is first written in (a click, Tab, typing on the selected card), is open in
  // full screen, or was just made; then it stays for this card.
  const [wake, setWake] = useState<{ at?: number; to?: number; typed?: string } | null>(null)
  // (a note just made has the cursor at once; a formatted sticky goes back to formatted once the cursor leaves it)
  const [rested, setRested] = useState(false)
  const live = !!wake || !compact || (!!autoFocus && !rested)
  const early = useRef('')
  const liveRef = useRef(live)
  liveRef.current = live
  // (which of the two is settled as it opens and kept while it's open: changing over would lose the cursor)
  const editor = useRef<typeof LazyEditor | typeof editorHere>(undefined)
  editor.current = live ? (editor.current ?? editorHere ?? LazyEditor) : undefined
  const Editor = editor.current ?? LazyEditor
  useEffect(() => {
    if (!focusId) return
    // Typing on the selected card: the key that did it (the board let it go) is put in the note for it
    return onEvent('note-focus', (d: { id?: string }) => {
      if (d.id !== focusId || liveRef.current) return
      const ev = window.event as KeyboardEvent | undefined
      const typed = ev && ev.type === 'keydown' && ev.key.length === 1 ? ev.key : ''
      if (typed) ev!.preventDefault()
      flushSync(() => setWake({ typed }))
    })
  }, [focusId])
  // A sticky note with Markdown in it shows it formatted until it's written in, and again once the cursor leaves it
  // (not for its own search box, nor while the window is away: coming back, the cursor is where it was). Whether it
  // has Markdown is read while it rests, and at the moment the cursor leaves: not at every key typed.
  const sticky = !!compact && path.startsWith('stickies/')
  const restText = useRef(note.text)
  if (!live) restText.current = note.text
  const rich = useMemo(() => sticky && hasMarkdownBlocks(restText.current), [sticky, restText.current])
  const editRef = useRef<HTMLDivElement>(null)
  const textRef = useRef(note.text)
  textRef.current = note.text
  // (a click elsewhere on the page means the window is in use: only a blur may come from leaving the window)
  const restAgain = useCallback((clicked?: unknown) => {
    setTimeout(() => {
      if ((clicked !== true && !document.hasFocus()) || editRef.current?.contains(document.activeElement) || !hasMarkdownBlocks(textRef.current)) return
      setWake(null)
      setRested(true)
    }, 0)
  }, [])
  // (and when a click lands anywhere else: a note just made may never have had the cursor to lose)
  useEffect(() => {
    if (!sticky || !live) return
    const away = (e: Event) => {
      if (!editRef.current?.contains(e.target as Node)) restAgain(true)
    }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [sticky, live, restAgain])
  const resolveAsset = useCallback((href: string) => `/api/notes/asset?p=${encodeURIComponent(joinRel(path, href))}`, [path])
  const hint = placeholder || 'Start writing'
  if (note.status === 'loading') return <p className="text-muted-foreground">Loading…</p>
  // (never read: nothing to write in, or a word typed would be saved over all that's in the file)
  if (!note.loaded)
    return (
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="text-destructive">{note.error || "This note couldn't be read."}</span>
        <Button size="sm" variant="secondary" onClick={() => void note.load()}>
          Try again
        </Button>
      </div>
    )
  return (
    <div className="note-pane flex min-h-0 flex-col gap-3">
      {note.status === 'conflict' && note.disk && (
        <div className="note-conflict flex flex-wrap items-center gap-2 rounded-lg bg-amber-400/10 px-3 py-2 text-[13px] text-amber-200">
          <span>This note was changed somewhere else while you were writing.</span>
          <Button size="sm" variant="secondary" onClick={note.takeDisk}>
            Load theirs
          </Button>
          <Button size="sm" variant="ghost" onClick={() => note.save(true)}>
            Keep mine
          </Button>
        </div>
      )}
      {note.status === 'error' && <p className="text-[13px] text-destructive">{note.error}</p>}
      <Marked id={path} kind="note" marks={marks} compact={compact}>
      <div className={cn('note-body', `mode-${mode}`)}>
        {mode !== 'read' && (
          <div ref={editRef} className="note-edit nokey">
            {live ? (
              <Suspense fallback={<HoldKeys into={early}>{rich ? <NoteRich text={note.text} resolveAsset={resolveAsset} onNoteLink={openNote} onWake={() => {}} /> : <NoteLite text={note.text} placeholder={hint} onWake={() => {}} />}</HoldKeys>}>
                <Editor
                  docKey={path}
                  value={note.text}
                  onChange={note.change}
                  onSave={() => note.save()}
                  placeholder={hint}
                  autoFocus={autoFocus}
                  at={wake?.at}
                  to={wake?.to}
                  typed={wake?.typed}
                  early={early}
                  focusId={focusId}
                  notes={journal ? choices : undefined}
                  onOpenNote={journal ? openNote : undefined}
                  onBlur={sticky ? restAgain : undefined}
                />
              </Suspense>
            ) : rich ? (
              <NoteRich text={note.text} resolveAsset={resolveAsset} onNoteLink={openNote} onWake={at => flushSync(() => setWake(w => w ?? { at }))} />
            ) : (
              <NoteLite text={note.text} placeholder={hint} onWake={(at, to) => flushSync(() => setWake(w => w ?? { at, ...(to !== undefined ? { to } : {}) }))} />
            )}
          </div>
        )}
        {mode !== 'write' && (
          <div className="note-preview">
            <Markdown
              text={note.text}
              className={cn(compact && 'md-compact')}
              resolveAsset={resolveAsset}
              onNoteLink={openNote}
            />
          </div>
        )}
      </div>
      </Marked>
      {refs.length > 0 && (
        <div className="note-refs" aria-label="Notes this page refers to">
          {refs.map(r => (
            <Tip label={`Open ${r.title || r.path}`} key={r.path}><button type="button" className="note-ref-chip" onClick={() => openNote(r.path)}>
              <NotebookPen className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{r.title || r.path}</span>
            </button></Tip>
          ))}
        </div>
      )}
    </div>
  )
}

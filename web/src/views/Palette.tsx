// The + box: paste a link or path to open it, type to jot a thought (today's journal with the Journal extra on, else a
// sticky note), or find anything kept and put it on the board.
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { ArchiveRestore, Presentation, AlignStartHorizontal, BookA, Frame, Layers, History, FolderClosed, MessageCircleQuestion, BookOpenText, Bookmark, ChevronDown, GraduationCap, Table2, ClipboardList, FileText, FolderOpen, Keyboard, LayoutGrid, Globe, MessageSquare, ListChecks, ListTodo, Mail, NotebookPen, NotebookText, Pin, Settings2, Sparkles, StickyNote, Shrink } from 'lucide-react'
import { get, post, warmRead } from '../api'
import { ago, useData } from '../lib'
import { isSection, spaceOf, useBoard, useBoardActions, useBoardData, type CardNode } from '../board'
import { summary } from '../cards/OutputsCard'
import { basename } from '../components/Viewer'
import { iconFor, kindLabel } from '../lib/kinds'
import { isPath, isUrl, unquote } from './paste'
import { Lock } from 'lucide-react'
import { openDictionary } from './Dictionary'
import { looksSecret } from '../cards/SnippetsCard'
import { looksTabular, newTable, rowsFromText } from '../cards/TableCard'
import { newStudy } from '../cards/StudyCard'
import { newDraft } from '../cards/DraftCard'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from '@/components/ui/command'
import { shortcut } from '../platform'
import { readRecent } from '../recent'
import { openAt } from '../lib/openAt'
import { useReactFlow } from '@xyflow/react'
import type { CardType } from '../api'

/** One removal kept in Recently removed (server/lib/removed.js), as listed. */
type Removed = { id: string; at: number; label: string; titles: string[]; space: string; spaceName: string; count: number; groups: number; keys?: string[] }

// How many kept things, notes and tables show at a time: a few recent ones when nothing is typed, more when searching,
// and "Show more" for the rest. Searching looks through all of them, not only the ones shown, so the list stays short
// however long the history grows.
const FEW = 6
const SEARCHED = 12
const MORE = 20
/** How the palette's commands begin, as someone would type them */
const COMMAND_STARTS = ['make a tour', 'new email draft', 'new flashcards', 'bring cards together', 'line up selected cards', 'tidy cards', "what's new", 'send feedback', 'keyboard shortcuts', 'settings', 'choose files', 'quick access']

/** Every word typed appears somewhere in what the thing is known by. */
const matches = (words: string[], hay: string) => {
  const h = hay.toLowerCase()
  return words.every(w => h.includes(w))
}

/** The things to show of one group, at most `limit`, and how many more match. */
function capped<T>(list: T[], hay: (t: T) => string, words: string[], limit: number) {
  const found = words.length ? list.filter(t => matches(words, hay(t))) : list
  return { shown: found.slice(0, limit), more: Math.max(0, found.length - limit) }
}

/** This board's first, the rest after in the order they came: Ctrl+K searches every board, but leads with the one
 * you're on (as typing ranks by match, this settles the ties and the order before anything is typed). */
function hereFirst<T>(list: T[], here: (t: T) => boolean) {
  const mine: T[] = []
  const rest: T[] = []
  for (const t of list) (here(t) ? mine : rest).push(t)
  return rest.length && mine.length ? [...mine, ...rest] : list
}

/** The "Show more" row under a group, kept whatever is typed. */
function ShowMore({ group, more, onMore }: { group: string; more: number; onMore: () => void }) {
  if (!more) return null
  return (
    <CommandItem forceMount value={`__more ${group}`} onSelect={onMore} className="text-muted-foreground">
      <ChevronDown strokeWidth={1.5} />
      Show {Math.min(more, MORE)} more
      <CommandShortcut>{more} in all</CommandShortcut>
    </CommandItem>
  )
}

/** The box that adds to the board. Its contents are there only while it is open (a closed one searches nothing). */
export function Palette() {
  const open = useBoardData(d => d.palette)
  const { setPalette } = useBoardActions()
  return (
    <CommandDialog open={open} onOpenChange={o => setPalette(o)} title="Add to the board" description="Paste a link or a path, jot a thought, or find something kept" className="palette" showCloseButton={false}>
      <PaletteBody />
    </CommandDialog>
  )
}

function PaletteBody() {
  const board = useBoard()
  const [q, setQ] = useState(board.paletteSeed)
  useEffect(() => setQ(board.paletteSeed), [board.paletteSeed])

  const value = q.trim()
  const kind = !value ? '' : isUrl(value) ? 'link' : isPath(value) ? 'path' : 'text'
  // words that start one of the commands below ("make a tour") ask for it: what to do with them as words (a sticky
  // note of them…) goes under the commands then, not above them, so Enter does what was asked
  const asked = kind === 'text' && value.length >= 4 && COMMAND_STARTS.some(c => c.startsWith(value.toLowerCase()))
  const close = () => board.setPalette(false)

  // tables kept in the notes folder (the Tables extra): one taken off the board can be put back
  const tables = useData(
    () => (board.prefs.extras.tables ? get<{ path: string; title: string; mtime: number; rows: number; columns: string[] }[]>('/api/tables/list') : Promise.resolve([])),
    [board.prefs.extras.tables],
    { refreshOn: ['tables'] },
  )
  const allNotes = useMemo(() => (board.notes?.notes || []).filter(n => n.excerpt), [board.notes])

  // how far each group is opened up; back to a few each time the box opens or the words change
  const [limits, setLimits] = useState({ items: 0, notes: 0, tables: 0, recent: 0, removed: 0 })
  useEffect(() => setLimits({ items: 0, notes: 0, tables: 0, recent: 0, removed: 0 }), [value])
  const words = kind === 'text' ? value.toLowerCase().split(/\s+/).filter(Boolean) : []
  const base = words.length ? SEARCHED : FEW
  const more = (g: keyof typeof limits) => {
    setLimits(l => ({ ...l, [g]: l[g] + MORE }))
    // a click on Show more takes the keys from the search box: give them back, so typing goes on searching
    const back = () => document.querySelector<HTMLInputElement>('[cmdk-input]')?.focus()
    requestAnimationFrame(back)
    setTimeout(back, 80)
  }
  const rf = useReactFlow()
  // cards on the board shown now, by kind and ref: what's here comes first in each group
  const hereRefs = useMemo(
    () => new Set(rf.getNodes().filter(n => ((n.data as { space?: string }).space || 'main') === board.space).map(n => `${n.type} ${(n.data as { ref?: string }).ref}`)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [board.space, board.items, board.notes],
  )
  const kept = capped(hereFirst(board.items, e => hereRefs.has(`item ${e.id}`)), e => [e.title, e.path, e.url, e.siteName, ...(e.tags || [])].join(' '), words, base + limits.items)
  const notes = capped(hereFirst(allNotes, n => hereRefs.has(`note ${n.path}`)), n => `${n.title} ${n.path} ${n.excerpt}`, words, base + limits.notes)
  const tableList = capped(tables.data || [], t => `${t.title} ${t.columns.join(' ')}`, words, base + limits.tables)

  // words inside notes and kept files (not only titles), each with the line they're in: asked a moment after typing
  // stops, the answer for the words still there kept
  const [inside, setInside] = useState<{ q: string; hits: { type: 'item' | 'note'; ref: string; title: string; snippet: string }[] }>({ q: '', hits: [] })
  useEffect(() => {
    const want = kind === 'text' ? value : ''
    if (want.replace(/\s/g, '').length < 3) return setInside({ q: '', hits: [] })
    const t = setTimeout(() => {
      get<{ type: 'item' | 'note'; ref: string; title: string; snippet: string }[]>(`/api/search?q=${encodeURIComponent(want)}`).then(
        hits => setInside(cur => (cur.q === want && cur.hits.length === hits.length ? cur : { q: want, hits })),
        () => {},
      )
    }, 250)
    return () => clearTimeout(t)
  }, [kind, value])
  // (what's found by its title already is listed above: only the rest here)
  const titled = new Set([...kept.shown.map(e => `item ${e.id}`), ...notes.shown.map(n => `note ${n.path}`)])
  const insideHits = inside.q === value ? inside.hits.filter(h => !titled.has(`${h.type} ${h.ref}`)).slice(0, 8) : []
  const openInside = (h: { type: 'item' | 'note'; ref: string }) => {
    close()
    openAt(`${h.type}:${h.ref}`, value)
    board.expand({ type: h.type, ref: h.ref })
  }

  // the row highlighted (by the mouse or the arrow keys) for a moment is read ahead, so choosing it draws its card at once
  useEffect(() => {
    const list = document.querySelector('[cmdk-list]')
    if (!list) return
    let t = 0
    const look = () => {
      clearTimeout(t)
      const v = list.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute('data-value') || ''
      const id = /^(?:recent )?item (\S+)/.exec(v)?.[1]
      if (id) t = window.setTimeout(() => warmRead(id), 200)
    }
    const watch = new MutationObserver(look)
    watch.observe(list, { subtree: true, attributes: true, attributeFilter: ['data-selected'] })
    return () => (watch.disconnect(), clearTimeout(t))
  }, [])

  // Recent: cards opened or taken off lately, newest first; a click goes back to one, or puts it back on the board
  const recent = useMemo(() => {
    const onBoard = new Map(rf.getNodes().map(n => [`${n.type} ${(n.data as { ref?: string }).ref}`, n]))
    const spaceName = (id: string) => board.spaces.find(x => x.id === id)?.name || 'Main'
    // what you're on now (the card selected, or the one open full screen) isn't offered: the first row, the one Enter
    // takes, is then the last other thing, so Ctrl+K, Enter goes back to it (as Alt+Tab does)
    const picked = rf.getNodes().filter(n => n.selected)
    const current = new Set([
      ...(picked.length === 1 ? [`${picked[0].type} ${(picked[0].data as { ref?: string }).ref}`] : []),
      ...[board.expanded, board.expanded?.beside].flatMap(x => (x ? [`${x.type} ${x.ref}`] : [])),
    ])
    return readRecent().flatMap(r => {
      if (current.has(`${r.type} ${r.ref}`)) return []
      const here = onBoard.get(`${r.type} ${r.ref}`)
      const space = here ? ((here.data as { space?: string }).space || 'main') : ''
      const titled = titleOf(r.type, r.ref)
      if (!titled) return []
      // a note or kept thing that's gone (an empty sticky thrown away, say) isn't offered
      // closed on another board (still there to say): which, so you know where it was
      const from = !here && r.space && r.space !== board.space && board.spaces.some(x => x.id === r.space) ? spaceName(r.space) : ''
      return [{ ...r, ...titled, on: !!here, elsewhere: here && space !== board.space ? spaceName(space) : '', from, mine: here ? space === board.space : !r.space || r.space === board.space }]
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board.items, board.notes, board.outputs, board.spaces, board.space, board.expanded])
  function titleOf(type: CardType, ref: string): { title: string; Icon: typeof History } | null {
    if (type === 'item') {
      const e = board.items.find(x => x.id === ref)
      return e ? { title: e.title, Icon: iconFor(e) } : null
    }
    if (type === 'note') {
      const n = board.notes?.notes.find(x => x.path === ref)
      if (board.notes && !n?.excerpt) return null
      return { title: n?.title || basename(ref).replace(/\.md$/i, ''), Icon: ref.startsWith('stickies/') ? StickyNote : NotebookPen }
    }
    if (type === 'outputs') {
      const g = board.outputs.find(x => x.id === ref)
      return g ? { title: summary(g), Icon: Sparkles } : null
    }
    if (type === 'table') return { title: basename(ref).replace(/\.csv$/i, ''), Icon: Table2 }
    if (type === 'study') return { title: basename(ref).replace(/\.json$/i, ''), Icon: GraduationCap }
    if (type === 'draft') return { title: basename(ref).replace(/\.json$/i, ''), Icon: Mail }
    if (type === 'folder') return { title: basename(ref), Icon: FolderClosed }
    if (type === 'tracker') return { title: `Tracker: ${ref}`, Icon: ListChecks }
    const fixed: Partial<Record<CardType, [string, typeof History]>> = { tasks: ["Today's tasks", ListTodo], later: ['Later', Bookmark], snippets: ['Snippets', ClipboardList], questions: ['Questions', MessageCircleQuestion] }
    const f = fixed[type]
    return f ? { title: f[0], Icon: f[1] } : null
  }
  // Recently removed (30 days): what was taken off, a group with its cards; a click puts it back as it was
  const removed = useData(() => get<Removed[]>('/api/removed'), [], { refreshOn: ['removed'] })
  // a card taken off isn't offered in Recent too: there it came back alone, here with its group (17 Dec: the same name
  // in both, and the one picked brought back a single card)
  const gone = new Set((removed.data || []).flatMap(r => r.keys || []))
  const recentList = capped(hereFirst(recent.filter(r => r.on || !gone.has(`${r.type} ${r.ref}`)), r => r.mine), r => `${r.title} ${r.ref}`, words, (words.length ? SEARCHED : FEW) + limits.recent)
  const removedList = capped(hereFirst(removed.data || [], r => r.space === board.space), r => `${r.label} ${r.titles.join(' ')} ${r.spaceName}`, words, (words.length ? SEARCHED : 3) + limits.removed)

  // boards and groups by name, once something is typed: a click goes there
  const boards = words.length ? board.spaces.filter(x => x.id !== board.space && matches(words, x.name)).slice(0, 6) : []
  const groups = useMemo(
    () => {
      if (!words.length) return []
      const nodes = rf.getNodes() as CardNode[]
      return hereFirst(nodes.filter(n => isSection(n) && n.data.title && matches(words, String(n.data.title))), n => spaceOf(n) === board.space)
        .slice(0, 6)
        .map(n => ({ id: n.id, title: String(n.data.title), where: spaceOf(n) === board.space ? '' : (board.spaces.find(x => x.id === spaceOf(n))?.name ?? '') }))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [value, board.space, board.spaces],
  )

  // a task from the words typed: to Todoist when it's connected (it reads a date in them: "call Sam friday"), else to
  // the Today card's own list; the Today card comes on the board if it isn't there
  const addTask = async (text: string) => {
    try {
      const todo = await get<{ configured?: boolean }>('/api/todoist').catch(() => ({ configured: false }))
      if (todo.configured) {
        const r = await post<{ task: { content: string; due?: { string?: string; date?: string } | null } | null }>('/api/todoist/add', { text })
        const due = r.task?.due?.string || r.task?.due?.date
        board.toast(due ? `Added to Today's tasks, for ${due}` : "Added to Today's tasks")
      } else {
        await post('/api/tasks', { id: crypto.randomUUID(), content: text })
        board.toast("Added to Today's tasks")
      }
      if (!rf.getNodes().some(n => n.type === 'tasks')) board.addCard('tasks', 'today', { quiet: true })
    } catch (e: any) {
      board.toast(e.message)
    }
  }

  // Shift+Enter on a file, page or note reads it full screen at once, without putting a card on the board
  const readNow = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
    const v = (document.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute('data-value') || '').replace(/^(recent|inside) /, '')
    // (a note's path can have spaces in it: matched against the notes there are, the longest first)
    const ref = v.startsWith('item ') ? v.split(' ')[1] : v.startsWith('note ') ? (board.notes?.notes || []).map(n => n.path).sort((a, b) => b.length - a.length).find(p => v === `note ${p}` || v.startsWith(`note ${p} `)) : ''
    if (!ref) return
    e.preventDefault()
    e.stopPropagation()
    close()
    board.expand({ type: v.startsWith('item ') ? 'item' : 'note', ref })
  }

  const journal = async () => {
    close()
    const r = await post<{ path: string }>('/api/notes/new', { kind: 'journal' })
    board.addCard('note', r.path)
  }

  // the system's own Open dialog (the server opens it), so each file keeps its real path; several can be picked
  const chooseFiles = async () => {
    close()
    try {
      const r = await post<{ paths: string[]; busy?: boolean }>('/api/pick')
      if (r.busy) return board.toast('The file picker is already open')
      for (const p of r.paths) await board.showItem({ path: p })
    } catch (e: any) {
      board.toast(e.message)
    }
  }

  // what can be done with what was typed: a link, a path or words
  const typed = (
          <CommandGroup forceMount>
            {kind === 'text' && looksSecret(value) && (
              <CommandItem
                forceMount
                value={`__secret ${value}`}
                onSelect={() => {
                  close()
                  post('/api/snippets', { text: value, secret: true }).then(
                    () => board.toast('Kept in Snippets as a secret, hidden and encrypted', { label: 'Show', run: () => board.addCard('snippets', 'snippets') }),
                    (e: Error) => board.toast(e.message),
                  )
                }}
              >
                <Lock strokeWidth={1.5} />
                Keep as a secret snippet
              </CommandItem>
            )}
            {kind === 'link' && (
              <>
                <CommandItem forceMount value={`__later ${value}`} onSelect={() => (close(), board.saveLater({ url: value }))}>
                  <Bookmark strokeWidth={1.5} />
                  <span className="shrink-0">Save for later</span>
                  <span className="min-w-0 truncate text-muted-foreground">{value.replace(/^https?:\/\/(www\.)?/, '')}</span>
                  <CommandShortcut>Enter</CommandShortcut>
                </CommandItem>
                <CommandItem forceMount value={`__open ${value}`} onSelect={() => (close(), board.showItem({ url: value }))}>
                  <Globe strokeWidth={1.5} />
                  Read it now, on the board
                </CommandItem>
              </>
            )}
            {kind === 'path' && (
              <CommandItem forceMount value={`__open ${value}`} onSelect={() => (close(), board.showItem({ path: unquote(value) }))}>
                <FileText strokeWidth={1.5} />
                <span className="shrink-0">Open</span>
                <span className="min-w-0 truncate text-muted-foreground">{basename(unquote(value))}</span>
                <CommandShortcut>Enter</CommandShortcut>
              </CommandItem>
            )}
            {(kind === 'path' || kind === 'link') && (
              <CommandItem forceMount value={`__pin ${value}`} onSelect={() => (close(), board.pin(kind === 'link' ? { url: value } : { path: unquote(value) }))}>
                <Pin strokeWidth={1.5} />
                Pin to Quick access
              </CommandItem>
            )}
            {kind === 'text' && (
              <CommandItem
                forceMount
                value={`__thought ${value}`}
                onSelect={async () => {
                  close()
                  if (!board.prefs.extras.journal) return void board.newSticky(value)
                  try {
                    const r = await post<{ path: string }>('/api/notes/thought', { text: value })
                    board.addCard('note', r.path)
                    board.toast("Added to today's journal")
                  } catch (e: any) {
                    board.toast(e.message)
                  }
                }}
              >
                <StickyNote strokeWidth={1.5} />
                <span className="shrink-0">{board.prefs.extras.journal ? "Add to today's journal" : 'New sticky note'}</span>
                <span className="min-w-0 truncate text-muted-foreground">"{value.split('\n')[0].slice(0, 60)}"</span>
              </CommandItem>
            )}
            {kind === 'text' && board.prefs.extras.dictionary && /^[\p{L}'’-]{2,40}$/u.test(value) && (
              <CommandItem forceMount value={`__define ${value}`} onSelect={() => (close(), openDictionary(value))}>
                <BookA strokeWidth={1.5} />
                <span className="shrink-0">Look up</span>
                <span className="min-w-0 truncate text-muted-foreground">"{value}"</span>
              </CommandItem>
            )}
            {kind === 'text' && board.prefs.extras.tables && looksTabular(value) && (
              <CommandItem forceMount value={`__table ${value}`} onSelect={() => (close(), newTable(board, { rows: rowsFromText(value) }))}>
                <Table2 strokeWidth={1.5} />
                Make a table from this
              </CommandItem>
            )}
            {kind === 'text' && (
              <CommandItem forceMount value={`__sticky ${value}`} onSelect={() => (close(), board.newSticky(value))}>
                <NotebookText strokeWidth={1.5} />
                Make a sticky note
              </CommandItem>
            )}
            {kind === 'text' && (
              <CommandItem forceMount value={`__task ${value}`} onSelect={() => (close(), void addTask(value))}>
                <ListTodo strokeWidth={1.5} />
                Add to Today's tasks
              </CommandItem>
            )}
            {kind === 'text' && (
              <CommandItem forceMount value={`__later ${value}`} onSelect={() => (close(), board.saveLater({ text: value }))}>
                <Bookmark strokeWidth={1.5} />
                Keep on Later, to check
              </CommandItem>
            )}
            {kind === 'text' && (
              <CommandItem
                forceMount
                value={`__snippet ${value}`}
                onSelect={() => {
                  close()
                  post('/api/snippets', { text: value }).then(
                    () => board.addCard('snippets', 'snippets'),
                    (e: Error) => board.toast(e.message),
                  )
                }}
              >
                <ClipboardList strokeWidth={1.5} />
                Keep as a snippet, to copy
              </CommandItem>
            )}
          </CommandGroup>
  )

  return (
    <>
      <CommandInput value={q} onValueChange={setQ} onKeyDown={readNow} placeholder="Search, paste a link, or jot a thought" />
      <CommandList>
        {/* with a link, a path or words typed there's always something to do with them: no "nothing matches" */}
        {!kind && <CommandEmpty>Nothing kept matches.</CommandEmpty>}
        {kind && !asked && typed}
        {kind !== 'link' && kind !== 'path' && (
          <>
            {recentList.shown.length > 0 && (
              <>
                <CommandGroup heading="Recent" className="pal-recent">
                  {recentList.shown.map(r => (
                    <CommandItem key={`${r.type} ${r.ref}`} value={`recent ${r.type} ${r.ref} ${r.title}`} onSelect={() => (close(), board.openCard(r.type, r.ref))}>
                      <r.Icon strokeWidth={1.5} />
                      <span className="truncate">{r.title}</span>
                      <CommandShortcut>
                        {r.on ? (r.elsewhere ? `In ${r.elsewhere}` : 'Open') : r.from ? `Closed, ${r.from}` : 'Closed'} · {ago(r.at)}
                      </CommandShortcut>
                    </CommandItem>
                  ))}
                  <ShowMore group="recent" more={recentList.more} onMore={() => more('recent')} />
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            {boards.length + groups.length > 0 && (
              <>
                <CommandGroup heading="Boards and groups" className="pal-places">
                  {boards.map(x => (
                    <CommandItem key={x.id} value={`board ${x.id} ${x.name}`} onSelect={() => (close(), void board.switchSpace(x.id))}>
                      <Layers strokeWidth={1.5} />
                      <span className="truncate">{x.name}</span>
                      <CommandShortcut>Board</CommandShortcut>
                    </CommandItem>
                  ))}
                  {groups.map(g => (
                    <CommandItem key={g.id} value={`group ${g.id} ${g.title}`} onSelect={() => (close(), board.goToCard(g.id))}>
                      <Frame strokeWidth={1.5} />
                      <span className="truncate">{g.title}</span>
                      <CommandShortcut>{g.where ? `Group in ${g.where}` : 'Group'}</CommandShortcut>
                    </CommandItem>
                  ))}
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            {removedList.shown.length > 0 && (
              <>
                <CommandGroup heading="Recently removed" className="pal-removed">
                  {removedList.shown.map(r => (
                    <CommandItem key={r.id} value={`removed ${r.id} ${r.label} ${r.titles.join(' ')}`} onSelect={() => (close(), void board.restoreRemoved(r.id))}>
                      <ArchiveRestore strokeWidth={1.5} />
                      <span className="truncate">{r.label}</span>
                      <CommandShortcut>
                        {r.space !== board.space && r.spaceName ? `${r.spaceName} · ` : ''}
                        Bring back · {ago(r.at)}
                      </CommandShortcut>
                    </CommandItem>
                  ))}
                  <ShowMore group="removed" more={removedList.more} onMore={() => more('removed')} />
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            <CommandGroup heading="Add">
              {board.prefs.extras.tables && (
                <CommandItem value="table grid rows columns spreadsheet csv" onSelect={() => (close(), newTable(board))}>
                  <Table2 strokeWidth={1.5} />
                  Table
                </CommandItem>
              )}
              <CommandItem value="new email draft message write mail reply" onSelect={() => (close(), newDraft(board).catch((e: Error) => board.toast(e.message)))}>
                <Mail strokeWidth={1.5} />
                New email draft
              </CommandItem>
              <CommandItem value="new flashcards study quiz cards deck learn" onSelect={() => (close(), newStudy(board).catch((e: Error) => board.toast(e.message)))}>
                <GraduationCap strokeWidth={1.5} />
                New flashcards
              </CommandItem>
              {board.prefs.extras.dictionary && (
                <CommandItem value="dictionary define word meaning look up" onSelect={() => (close(), openDictionary())}>
                  <BookA strokeWidth={1.5} />
                  Dictionary
                  <CommandShortcut>D</CommandShortcut>
                </CommandItem>
              )}
              <CommandItem value="sticky note new note" onSelect={() => (close(), board.newSticky())}>
                <NotebookText strokeWidth={1.5} />
                Sticky note
                <CommandShortcut>N</CommandShortcut>
              </CommandItem>
              <CommandItem value="choose files browse open file picker computer" onSelect={chooseFiles}>
                <FolderOpen strokeWidth={1.5} />
                Choose files…
              </CommandItem>
              {board.prefs.extras.journal && (
                <CommandItem value="journal today" onSelect={journal}>
                  <NotebookPen strokeWidth={1.5} />
                  Today's journal
                  <CommandShortcut>J</CommandShortcut>
                </CommandItem>
              )}
              <CommandItem value="quick access pinned open often favourites" onSelect={() => (close(), board.setPinnedOpen(true))}>
                <Pin strokeWidth={1.5} />
                Quick access
                <CommandShortcut>Q</CommandShortcut>
              </CommandItem>
              <CommandItem value="snippets copy secrets clipboard" onSelect={() => (close(), board.addCard('snippets', 'snippets'))}>
                <ClipboardList strokeWidth={1.5} />
                Snippets
                <CommandShortcut>C</CommandShortcut>
              </CommandItem>
              <CommandItem value="later saved links read" onSelect={() => (close(), board.addCard('later', 'later'))}>
                <Bookmark strokeWidth={1.5} />
                Later
              </CommandItem>
              <CommandItem value="today tasks todoist" onSelect={() => (close(), board.addCard('tasks', 'today'))}>
                <ListTodo strokeWidth={1.5} />
                Today's tasks
              </CommandItem>
              {(board.prefs.extras.trackers ? board.trackers : [])
                .filter(t => t.ok)
                .map(t => (
                  <CommandItem key={t.file} value={`tracker ${t.name}`} onSelect={() => (close(), board.addCard('tracker', t.name))}>
                    <ListChecks strokeWidth={1.5} />
                    Tracker: {t.name}
                    <CommandShortcut>{t.counts.yours ? `${t.counts.yours} for you` : `${t.open.length} open`}</CommandShortcut>
                  </CommandItem>
                ))}
              <CommandItem value="bring cards together gather close arrange compact far apart" onSelect={() => (close(), board.bringTogether())}>
                <Shrink strokeWidth={1.5} />
                Bring cards together
              </CommandItem>
              <CommandItem value="make a tour present presentation slides walk through show people my own" onSelect={() => (close(), board.makeTour(rf.getNodes().some(n => n.selected) ? rf.getNodes().filter(n => n.selected).map(n => n.id) : undefined))}>
                <Presentation strokeWidth={1.5} />
                Make a tour (the selected cards, or the whole board)
              </CommandItem>
              <CommandItem value="line up selected cards side by side row align" onSelect={() => (close(), board.lineUp())}>
                <AlignStartHorizontal strokeWidth={1.5} />
                Line up the selected cards
              </CommandItem>
              <CommandItem value="tidy arrange cards" onSelect={() => (close(), board.tidy())}>
                <LayoutGrid strokeWidth={1.5} />
                Tidy the board
                <CommandShortcut>{shortcut('Ctrl Alt T')}</CommandShortcut>
              </CommandItem>
              <CommandItem value="what's new changelog changes updates" onSelect={() => (close(), board.openChangelog())}>
                <Sparkles strokeWidth={1.5} />
                What's new
              </CommandItem>
              <CommandItem value="send feedback issue bug idea" onSelect={() => (close(), board.sendFeedback())}>
                <MessageSquare strokeWidth={1.5} />
                Send feedback
              </CommandItem>
              <CommandItem value="keyboard shortcuts keys" onSelect={() => (close(), board.setKeysOpen(true))}>
                <Keyboard strokeWidth={1.5} />
                Keyboard shortcuts
                <CommandShortcut>?</CommandShortcut>
              </CommandItem>
              <CommandItem value="settings todoist notes folder" onSelect={() => (close(), board.setSettingsOpen(true))}>
                <Settings2 strokeWidth={1.5} />
                Settings
              </CommandItem>
            </CommandGroup>
            {asked && typed}
            {tableList.shown.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading="Tables" className="pal-tables">
                  {tableList.shown.map(t => (
                    <CommandItem key={t.path} value={`table ${t.title} ${t.columns.join(' ')}`} onSelect={() => (close(), board.addCard('table', t.path))}>
                      <Table2 strokeWidth={1.5} />
                      <span className="truncate">{t.title}</span>
                      <CommandShortcut>
                        {t.rows === 1 ? '1 row' : `${t.rows} rows`} · {ago(t.mtime)}
                      </CommandShortcut>
                    </CommandItem>
                  ))}
                  <ShowMore group="tables" more={tableList.more} onMore={() => more('tables')} />
                </CommandGroup>
              </>
            )}
            {board.prefs.extras.outputs && board.outputs.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading="Outputs" className="pal-outputs">
                  {board.outputs.slice(0, 6).map(g => (
                    <CommandItem key={g.id} value={`out ${g.id} ${summary(g)} ${g.from} ${g.items.map(i => i.label).join(' ')}`} onSelect={() => (close(), board.addCard('outputs', g.id))}>
                      <Sparkles strokeWidth={1.5} />
                      <span className="truncate">{summary(g)}</span>
                      <CommandShortcut>
                        {g.from.replace(/^Claude · /, '')} · {ago(g.createdAt)}
                      </CommandShortcut>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
            {kept.shown.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading={words.length ? 'Kept' : 'Kept · recent'} className="pal-kept">
                  {kept.shown.map(e => {
                    const Icon = iconFor(e)
                    return (
                      <CommandItem
                        key={e.id}
                        value={`item ${e.id} ${e.title}`}
                        keywords={[e.path, e.url || '', e.siteName || '', ...(e.tags || [])]}
                        onSelect={() => (close(), board.addCard('item', e.id))}
                      >
                        <Icon strokeWidth={1.5} />
                        <span className="truncate">{e.title}</span>
                        <CommandShortcut>
                          {kindLabel(e)} · {ago(e.shownAt || e.createdAt)}
                        </CommandShortcut>
                      </CommandItem>
                    )
                  })}
                  <ShowMore group="items" more={kept.more} onMore={() => more('items')} />
                </CommandGroup>
              </>
            )}
            {insideHits.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading="Inside">
                  {insideHits.map(h => (
                    <CommandItem key={`in ${h.type} ${h.ref}`} value={`inside ${h.type} ${h.ref}`} keywords={[value]} onSelect={() => openInside(h)}>
                      {h.type === 'note' ? <NotebookPen strokeWidth={1.5} /> : <FileText strokeWidth={1.5} />}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{h.title}</span>
                        <span className="truncate text-[12px] text-muted-foreground">{h.snippet}</span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
            {notes.shown.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading={words.length ? 'Notes' : 'Notes · recent'} className="pal-notes">
                  {notes.shown.map(n => (
                    <CommandItem key={n.path} value={`note ${n.path} ${n.title}`} keywords={[n.excerpt || '']} onSelect={() => (close(), board.addCard('note', n.path))}>
                      {n.folder === 'journal' ? <BookOpenText strokeWidth={1.5} /> : <NotebookPen strokeWidth={1.5} />}
                      <span className="truncate">{n.title}</span>
                      <CommandShortcut>{ago(n.mtime)}</CommandShortcut>
                    </CommandItem>
                  ))}
                  <ShowMore group="notes" more={notes.more} onMore={() => more('notes')} />
                </CommandGroup>
              </>
            )}
          </>
        )}
      </CommandList>
    </>
  )
}

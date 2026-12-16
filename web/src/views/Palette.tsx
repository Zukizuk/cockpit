// The + box: paste a link or path to open it, type to jot a thought (today's journal with the Journal extra on, else a
// sticky note), or find anything kept and put it on the board.
import { useEffect, useMemo, useState } from 'react'
import { ArchiveRestore, Presentation, AlignStartHorizontal, BookA, History, FolderClosed, MessageCircleQuestion, BookOpenText, Bookmark, ChevronDown, GraduationCap, Table2, ClipboardList, FileText, FolderOpen, Keyboard, LayoutGrid, Globe, MessageSquare, ListChecks, ListTodo, Mail, NotebookPen, NotebookText, Pin, Settings2, Sparkles, StickyNote, Shrink } from 'lucide-react'
import { get, post, warmRead } from '../api'
import { ago, useData } from '../lib'
import { useBoard, useBoardActions, useBoardData } from '../board'
import { summary } from '../cards/OutputsCard'
import { basename, iconFor, kindLabel } from '../components/Viewer'
import { isPath, isUrl, unquote } from './paste'
import { openDictionary } from './Dictionary'
import { looksTabular, newTable, rowsFromText } from '../cards/TableCard'
import { newStudy } from '../cards/StudyCard'
import { newDraft } from '../cards/DraftCard'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from '@/components/ui/command'
import { shortcut } from '../platform'
import { readRecent } from '../recent'
import { useReactFlow } from '@xyflow/react'
import type { CardType } from '../api'

/** One removal kept in Recently removed (server/lib/removed.js), as listed. */
type Removed = { id: string; at: number; label: string; titles: string[]; space: string; spaceName: string; count: number; groups: number }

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
  const kept = capped(board.items, e => [e.title, e.path, e.url, e.siteName, ...(e.tags || [])].join(' '), words, base + limits.items)
  const notes = capped(allNotes, n => `${n.title} ${n.path} ${n.excerpt}`, words, base + limits.notes)
  const tableList = capped(tables.data || [], t => `${t.title} ${t.columns.join(' ')}`, words, base + limits.tables)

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
  const rf = useReactFlow()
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
      return [{ ...r, ...titled, on: !!here, elsewhere: here && space !== board.space ? spaceName(space) : '' }]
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
  const recentList = capped(recent, r => `${r.title} ${r.ref}`, words, (words.length ? SEARCHED : FEW) + limits.recent)

  // Recently removed (30 days): what was taken off, a group with its cards; a click puts it back as it was
  const removed = useData(() => get<Removed[]>('/api/removed'), [], { refreshOn: ['removed'] })
  const removedList = capped(removed.data || [], r => `${r.label} ${r.titles.join(' ')} ${r.spaceName}`, words, (words.length ? SEARCHED : 3) + limits.removed)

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
      <CommandInput value={q} onValueChange={setQ} placeholder="Search, paste a link, or jot a thought" />
      <CommandList>
        {/* with a link, a path or words typed there's always something to do with them: no "nothing matches" */}
        {!kind && <CommandEmpty>Nothing kept matches.</CommandEmpty>}
        {kind && !asked && typed}
        {kind !== 'link' && kind !== 'path' && (
          <>
            {recentList.shown.length > 0 && (
              <>
                <CommandGroup heading="Recent">
                  {recentList.shown.map(r => (
                    <CommandItem key={`${r.type} ${r.ref}`} value={`recent ${r.type} ${r.ref} ${r.title}`} onSelect={() => (close(), board.openCard(r.type, r.ref))}>
                      <r.Icon strokeWidth={1.5} />
                      <span className="truncate">{r.title}</span>
                      <CommandShortcut>
                        {r.on ? (r.elsewhere ? `In ${r.elsewhere}` : 'Open') : 'Closed'} · {ago(r.at)}
                      </CommandShortcut>
                    </CommandItem>
                  ))}
                  <ShowMore group="recent" more={recentList.more} onMore={() => more('recent')} />
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            {removedList.shown.length > 0 && (
              <>
                <CommandGroup heading="Recently removed">
                  {removedList.shown.map(r => (
                    <CommandItem key={r.id} value={`removed ${r.id} ${r.label} ${r.titles.join(' ')}`} onSelect={() => (close(), void board.restoreRemoved(r.id))}>
                      <ArchiveRestore strokeWidth={1.5} />
                      <span className="truncate">{r.label}</span>
                      <CommandShortcut>
                        {r.space !== board.space && r.spaceName ? `${r.spaceName} · ` : ''}
                        {ago(r.at)}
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
                <CommandGroup heading="Tables">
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
                <CommandGroup heading="Outputs">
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
                <CommandGroup heading={words.length ? 'Kept' : 'Kept · recent'}>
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
            {notes.shown.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading={words.length ? 'Notes' : 'Notes · recent'}>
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

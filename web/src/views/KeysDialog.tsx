// The keyboard shortcuts, in tabs by where you are: Everyday, Cards, Moving around, Tables, Drawing, Tours (and the
// add-ons turned on). It opens on the tab for what you're doing: in a tour, Tours; in a table, Tables; drawing,
// Drawing; with cards selected, Cards. Each tab fits without scrolling, one line a key; the "also…" of a key shows in
// the hint line under the list when you point at it (and is found by the search, which looks through every tab). Single keys work on the board when nothing is being
// typed, so they never take a key from a text box, a note or the browser; with a card selected, typing goes into it.
// What moves the whole board (Tidy) needs Ctrl, so a stray key can't do it, and every layout change can be undone.
// 17 Dec 2026: was one long list in groups with a Most used row on top (70 rows, it scrolled, the top row repeated).
import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { useBoard } from '../board'
import { Kbd } from '@/components/ui/kbd'
import { keyList, linux, mac, mod, shortcut } from '../platform'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { CARD_KINDS } from '../cardKinds'

type Key = { keys: string[]; what: string; /** the rest: also, or what else it does (the hover hint) */ more?: string; /** a card kind's name, shown where the keys go */ name?: string }
export type KeyTab = { id: string; title: string; keys: Key[] }

export const KEY_TABS: KeyTab[] = [
  {
    id: 'everyday',
    title: 'Everyday',
    keys: [
      { keys: ['Ctrl', 'K'], what: 'Add or find anything', more: `Also /. In it, ${shortcut('Shift Enter')} reads the file or note full screen` },
      { keys: ['N'], what: 'New sticky note' },
      { keys: ['Space'], what: 'Full screen', more: 'The selected card, then ← → for the next; two selected open side by side' },
      { keys: ['Ctrl', 'Z'], what: 'Undo', more: `${shortcut('Ctrl Y')} redoes` },
      { keys: ['0'], what: 'Show everything' },
      { keys: ['B'], what: 'Draw', more: 'Pen, box, text or eraser: the Drawing tab' },
      { keys: ['L'], what: 'Later', more: `${shortcut('Ctrl Shift V')} pastes a link straight to Later` },
      { keys: ['T'], what: "Today's tasks" },
      { keys: ['Q'], what: 'Quick access', more: '1 to 9 opens one' },
      { keys: ['C'], what: 'Comment on the selected card', more: 'With nothing selected: Snippets' },
      { keys: ['Hover'], what: "Claude's questions", more: 'The tab at the right edge. Enter keeps an answer, Shift+Enter is a new line' },
      { keys: ['Esc'], what: 'Close what is on top', more: 'One thing per press; then the selection goes' },
      { keys: [','], what: 'Settings' },
      { keys: ['?'], what: 'This list' },
      // Windows only so far: the Mac app and Linux have no such key yet
      ...(mac || linux ? [] : [{ keys: ['Ctrl', 'Alt', 'K'], what: 'Bring Cockpit up', more: 'From anywhere in Windows' }]),
    ],
  },
  {
    id: 'cards',
    title: 'Cards',
    keys: [
      { keys: ['Enter'], what: 'Write in it', more: 'Or just start typing' },
      { keys: ['F2'], what: 'Name or rename a note' },
      { keys: ['F'], what: 'Fold or unfold' },
      { keys: ['H'], what: 'Hide what they say', more: 'For sharing the screen' },
      { keys: ['Ctrl', 'D'], what: 'Duplicate', more: 'Or Alt+drag: the copy stays behind' },
      { keys: ['Ctrl', 'Alt', 'G'], what: 'Group the selected cards' },
      { keys: ['Ctrl', 'Shift', 'L'], what: 'Lock in place, or unlock' },
      { keys: ['Ctrl', '→'], what: 'Nudge', more: 'Shift: further' },
      { keys: ['Alt', 'Drag'], what: 'Move a card by anywhere on it' },
      { keys: ['Delete'], what: 'Take off the board', more: 'A group goes with its cards. It waits in Recently removed (Ctrl+K) for 30 days' },
      { keys: ['Drag'], what: 'Select several', more: 'On empty board' },
      { keys: ['Shift', 'Click'], what: 'Add a card to the selection' },
      { keys: ['Ctrl', 'A'], what: 'Select everything on this board', more: 'Cards, groups and drawings; not the cards locked in place' },
    ],
  },
  {
    id: 'around',
    title: 'Moving around',
    keys: [
      { keys: ['Scroll'], what: 'Move around', more: 'Or hold Space and drag' },
      { keys: ['Ctrl', '+'], what: 'Zoom in', more: `${shortcut('Ctrl −')} out, ${shortcut('Ctrl 0')} 100%` },
      { keys: ['Z'], what: 'Zoom to the selected cards', more: 'Z or Esc: back' },
      { keys: ['Shift', 'Z'], what: 'Focus', more: 'Everything else folded aside; Esc: back' },
      { keys: ['Tab'], what: 'Next card', more: `${shortcut('Shift Tab')}: the one before` },
      { keys: ['←', '→'], what: 'The nearest card that way', more: '↑ ↓ too. Full screen: the card before or after' },
      { keys: ['Alt', '←'], what: 'Back to where you were looking', more: `${shortcut('Alt →')}: forward` },
      { keys: ['G'], what: 'Go to a card or group by name' },
      { keys: ['PgDn', 'PgUp'], what: 'Part to part', more: 'With a step bar; a number jumps, Home shows everything' },
      { keys: ['M'], what: 'A map of this board' },
      { keys: ['[', ']'], what: 'The board before or after', more: 'S lists them' },
      { keys: ['Alt', '1'], what: 'Go to board 1', more: 'To 9' },
      { keys: ['Ctrl', 'Alt', 'T'], what: 'Tidy', more: 'Lines cards up from the top-left' },
    ],
  },
  {
    id: 'tables',
    title: 'Tables',
    keys: [
      { keys: ['Drag'], what: 'Select a block of cells', more: `Or ${shortcut('Shift')}+click` },
      { keys: ['Ctrl', 'C'], what: 'Copy the block, ready for Excel' },
      { keys: ['Delete'], what: 'Empty the block' },
      { keys: ['Tab'], what: 'Next cell', more: 'Enter goes down' },
      { keys: ['Esc'], what: 'Let the block go' },
      { keys: ['Right-click'], what: 'Menus for a cell, its row and column' },
    ],
  },
  {
    id: 'drawing',
    title: 'Drawing',
    keys: [
      { keys: ['B'], what: 'Draw', more: 'Pen, box, text (T) or eraser' },
      { keys: ['Click'], what: 'Pick a drawing', more: 'Shift adds; drag moves it' },
      { keys: ['Double-click'], what: 'Write a text again' },
      { keys: ['Ctrl', 'D'], what: 'Copy the picked ones', more: `${shortcut('Ctrl C')}: as a picture` },
      { keys: ['Delete'], what: 'Take the picked ones off' },
    ],
  },
  {
    id: 'tours',
    title: 'Tours',
    keys: [
      { keys: ['→'], what: 'Next stop', more: 'Also ↓, Space, Page Down: a clicker works' },
      { keys: ['←'], what: 'Back', more: 'Also ↑, Page Up, Backspace' },
      { keys: ['Home'], what: 'First stop', more: 'End: the last' },
      { keys: ['2', 'Enter'], what: 'Go to a stop', more: "Its number, then Enter" },
      { keys: ['F'], what: 'Full screen', more: "The stop's file, page or note; the tour waits, and Esc comes back to it" },
      { keys: ['T'], what: 'Walk through its highlights', more: "When the stop's file or note has some; the tour waits" },
      { keys: ['L'], what: 'Laser dot', more: 'Follows the mouse' },
      { keys: ['D'], what: 'Pen', more: 'Its strokes fade' },
      { keys: ['H'], what: 'Hide or show the words' },
      { keys: ['P'], what: 'Play or pause', more: "Claude's tours" },
      { keys: ['M'], what: 'Voice on or off', more: "Claude's tours" },
      { keys: ['B'], what: 'Black screen', more: 'W: white; any key brings it back' },
      { keys: ['Esc'], what: 'End the tour' },
    ],
  },
  // not keys: what each kind of card is for, so the list of them is somewhere (18 Dec 2026)
  { id: 'kinds', title: 'Kinds of card', keys: CARD_KINDS.map(k => ({ keys: [], name: k.name, what: k.what, more: k.more })) },
]

const Keys = ({ keys }: { keys: string[] }) => (
  <span className="flex shrink-0 gap-1">
    {keyList(keys).map(key => (
      <Kbd key={key}>{key}</Kbd>
    ))}
  </span>
)

/** a shortcut is found by what it does, its hint, or its keys as either keyboard names them */
const matches = (k: Key, q: string) => !q || `${k.name ?? ''} ${k.what} ${k.more ?? ''} ${k.keys.join(' ')} ${keyList(k.keys).join(' ')}`.toLowerCase().includes(q)

/** One key: its keys in a column of their own, what it does on one line; the rest goes to the hint line as it's pointed at. */
const Row = ({ k, onHint }: { k: Key; onHint: (k: Key) => void }) => (
  <li className={cn('keys-row', k.more && 'has-more')} onMouseEnter={() => onHint(k)} data-more={k.more || undefined}>
    <span className={cn('keys-keys', k.name && 'keys-name')}>{k.name ?? <Keys keys={k.keys} />}</span>
    <span className="keys-what">
      {k.what}
      {k.more && <span className="sr-only">: {k.more}</span>}
    </span>
  </li>
)

/** The tab for where you are as the list opens: a tour, a table, drawing, cards selected; else Everyday. */
function tabHere(drawing: boolean): string {
  if (document.body.classList.contains('tour-on')) return 'tours'
  const at = document.activeElement as HTMLElement | null
  if (at?.closest?.('.react-flow__node-table') || document.querySelector('.react-flow__node-table.selected')) return 'tables'
  if (drawing) return 'drawing'
  if (document.querySelector('.react-flow__node.selected')) return 'cards'
  return 'everyday'
}

export function KeysDialog() {
  const board = useBoard()
  const [find, setFind] = useState('')
  const [tab, setTab] = useState('everyday')
  // the key pointed at: its "also" in the line under the list
  const [hint, setHint] = useState<Key | null>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  // (read as it opens, before the dialog takes the focus)
  useEffect(() => {
    if (board.keysOpen) setTab(tabHere(board.drawing))
  }, [board.keysOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  // the add-ons turned on (Settings > Add-ons) bring their keys, in a tab of their own
  const extra: Key[] = [
    ...(board.prefs.extras.journal ? [{ keys: ['J'], what: "Today's journal" }] : []),
    ...(board.prefs.extras.outputs ? [{ keys: ['O'], what: 'Outputs' }] : []),
    ...(board.prefs.extras.dictionary
      ? [
          { keys: ['D'], what: 'The Dictionary' },
          { keys: ['Ctrl', 'D'], what: "The selected word's meaning", more: 'Right beside it' },
        ]
      : []),
  ]
  const tabs = extra.length ? [...KEY_TABS, { id: 'addons', title: 'Add-ons', keys: extra }] : KEY_TABS
  const shown = tabs.find(t => t.id === tab) ?? tabs[0]
  const q = find.trim().toLowerCase()
  const found = q ? tabs.map(t => ({ ...t, keys: t.keys.filter(k => matches(k, q)) })).filter(t => t.keys.length) : []
  const pick = (id: string) => {
    setTab(id)
    setFind('')
    setHint(null)
  }
  // ↑ ↓ (and Home, End) go along the tabs, as in a list of tabs anywhere
  const tabKey = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex(t => t.id === shown.id)
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null
    if (to == null) return
    e.preventDefault()
    const next = tabs[(to + tabs.length) % tabs.length]
    pick(next.id)
    tabsRef.current?.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus()
  }
  return (
    <Dialog
      open={board.keysOpen}
      onOpenChange={open => {
        board.setKeysOpen(open)
        if (!open) setFind('')
      }}
    >
      <DialogContent className="glass-panel max-h-[calc(100vh-48px)] grid-cols-1 overflow-x-hidden overflow-y-auto sm:max-w-[860px]">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            {board.prefs.singleKeys ? "Single keys work on the board whenever you're not typing." : `Single keys are off (Settings); the ${mod} ones still work.`}
          </DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 rounded-lg border border-ink/10 bg-background/60 px-3 py-2 focus-within:border-ink/25">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            value={find}
            onChange={e => setFind(e.target.value)}
            placeholder="Find a shortcut or a kind of card"
            aria-label="Find a shortcut or a kind of card"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground"
          />
        </label>
        <div className="keys-body">
          <div ref={tabsRef} className="keys-tabs" role="tablist" aria-orientation="vertical" aria-label="Kinds of shortcut" onKeyDown={tabKey}>
            {tabs.map(t => {
              const on = !q && t.id === shown.id
              const hits = q ? (found.find(f => f.id === t.id)?.keys.length ?? 0) : 0
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  data-tab={t.id}
                  id={`keys-tab-${t.id}`}
                  aria-selected={on}
                  aria-controls="keys-panel"
                  tabIndex={t.id === shown.id ? 0 : -1}
                  className={cn('keys-tab', on && 'is-on', q && !hits && 'is-empty')}
                  onClick={() => pick(t.id)}
                >
                  {t.title}
                  {q && hits > 0 && <span className="keys-hits">{hits}</span>}
                </button>
              )
            })}
          </div>
          <div onMouseLeave={() => setHint(null)} className="keys-side">
          <div id="keys-panel" role="tabpanel" aria-labelledby={q ? undefined : `keys-tab-${shown.id}`} aria-label={q ? 'Shortcuts found' : undefined} className="keys-panel">
            {!q ? (
              <ul className="keys-list">
                {shown.keys.map(k => (
                  <Row key={k.what + k.keys.join('+')} k={k} onHint={setHint} />
                ))}
              </ul>
            ) : found.length ? (
              found.map(t => (
                <section key={t.id} className="mb-3">
                  <h3 className="mb-1 text-[12px] font-medium tracking-wide text-muted-foreground uppercase">{t.title}</h3>
                  <ul className="keys-list">
                    {t.keys.map(k => (
                      <Row key={k.what + k.keys.join('+')} k={k} onHint={setHint} />
                    ))}
                  </ul>
                </section>
              ))
            ) : (
              <p className="py-6 text-center text-[13.5px] text-muted-foreground">Nothing for "{find.trim()}".</p>
            )}
          </div>
          <p className="keys-hint" aria-hidden>
            {hint?.more ? (
              <>
                <b>{hint.what}:</b> {hint.more}
              </>
            ) : (
              'Point at a row for more about it.'
            )}
          </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// The keyboard shortcuts: a search box, the eight keys used most, then the rest in groups (opening things, the
// selected cards, the board and its spaces, tables, drawings, questions and anywhere), three columns wide so it all
// fits on one screen. Single keys work on the board when nothing is being typed, so they never take a key from a text
// box, a note or the browser; with a card selected, typing goes into it. What moves the whole board (Tidy) needs Ctrl,
// so a stray key can't do it, and every layout change can be undone.
import { useState } from 'react'
import { Search } from 'lucide-react'
import { useBoard } from '../board'
import { Kbd } from '@/components/ui/kbd'
import { keyList, linux, mac, mod, shortcut } from '../platform'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

type Key = { keys: string[]; what: string }

/** the row at the top: the keys reached for every day */
export const MOST_USED: Key[] = [
  { keys: ['Ctrl', 'K'], what: 'Add or find' },
  { keys: ['N'], what: 'Sticky note' },
  { keys: ['0'], what: 'Show everything' },
  { keys: ['Ctrl', 'Z'], what: 'Undo' },
  { keys: ['Space'], what: 'Full screen' },
  { keys: ['B'], what: 'Draw' },
  { keys: [','], what: 'Settings' },
  { keys: ['?'], what: 'This list' },
]

export const KEY_GROUPS: { title: string; keys: Key[] }[] = [
  {
    title: 'Open',
    keys: [
      { keys: ['Ctrl', 'K'], what: 'Add, or find anything kept (also /)' },
      { keys: ['Shift', 'Enter'], what: 'In Ctrl+K: read the file or note full screen' },
      { keys: ['N'], what: 'New sticky note' },
      { keys: ['L'], what: 'Later' },
      { keys: ['Ctrl', 'Shift', 'V'], what: 'Paste a link straight to Later' },
      { keys: ['C'], what: 'Comment on the selected card, not a note (none selected: Snippets)' },
      { keys: ['T'], what: "Today's tasks" },
      { keys: ['Q'], what: 'Quick access (1 to 9 opens one)' },
    ],
  },
  {
    title: 'Selected cards',
    keys: [
      { keys: ['Enter'], what: 'Write in it (or just start typing)' },
      { keys: ['Space'], what: 'Full screen (two: side by side)' },
      { keys: ['F2'], what: "Give a note a title, or rename it" },
      { keys: ['F'], what: 'Fold or unfold' },
      { keys: ['H'], what: 'Hide what they say (sharing the screen)' },
      { keys: ['Ctrl', 'Shift', 'L'], what: 'Lock in place, or unlock' },
      { keys: ['Ctrl', 'D'], what: 'Duplicate (or Alt+drag: the copy stays behind)' },
      { keys: ['Delete'], what: 'Take off the board' },
    ],
  },
  {
    title: 'Boards',
    keys: [
      { keys: ['Scroll'], what: 'Move around (or hold Space and drag)' },
      { keys: ['Drag'], what: 'On empty board: select several' },
      { keys: ['Shift', 'Click'], what: 'Add a card to the selection' },
      { keys: ['Ctrl', 'A'], what: 'Select every card on this board' },
      { keys: ['Ctrl', '+'], what: `Zoom in (${shortcut('Ctrl −')} out, ${shortcut('Ctrl 0')} 100%)` },
      { keys: ['0'], what: 'Show everything' },
      { keys: ['Ctrl', 'Alt', 'T'], what: 'Tidy: line cards up from the top-left' },
      { keys: ['Ctrl', 'Alt', 'G'], what: 'A group around the selected cards' },
      { keys: ['[', ']'], what: 'The board before or after (S lists them)' },
      { keys: ['Alt', '1'], what: 'Go to board 1 (to 9)' },
      { keys: ['Ctrl', 'Z'], what: `Undo (${shortcut('Ctrl Y')} redoes)` },
    ],
  },
  {
    title: 'Getting around',
    keys: [
      { keys: ['Z'], what: 'Zoom to the selected cards (Z or Esc: back)' },
      { keys: ['Shift', 'Z'], what: 'Focus: everything else folded aside (Esc: back)' },
      { keys: ['Tab'], what: `Next card (${shortcut('Shift Tab')}: the one before)` },
      { keys: ['←', '→'], what: 'The nearest card that way (↑ ↓ too)' },
      { keys: ['Ctrl', '→'], what: 'Nudge the selected cards (Shift: further)' },
      { keys: ['Alt', '←'], what: `Back to where you were looking (${shortcut('Alt →')}: forward)` },
      { keys: ['G'], what: 'Go to a card or group by name' },
      { keys: ['PgDn', 'PgUp'], what: 'Part to part, with a step bar (a number jumps; Home: everything)' },
      { keys: ['Alt', 'Drag'], what: 'Move a card by anywhere on it' },
      { keys: ['M'], what: 'A map of this board' },
    ],
  },
  {
    title: 'Tables',
    keys: [
      { keys: ['Drag'], what: `Select a block of cells (or ${shortcut('Shift')}+click)` },
      { keys: ['Ctrl', 'C'], what: 'Copy the block, ready for Excel' },
      { keys: ['Delete'], what: 'Empty the block' },
      { keys: ['Tab'], what: 'Next cell (Enter goes down)' },
      { keys: ['Esc'], what: 'Let the block go' },
      { keys: ['Right-click'], what: 'Menus for a cell, its row and column' },
    ],
  },
  {
    title: 'Drawings',
    keys: [
      { keys: ['B'], what: 'Draw: pen, box, text (T) or eraser' },
      { keys: ['Click'], what: 'Pick a drawing (Shift adds); drag moves it' },
      { keys: ['Double-click'], what: 'Write a text again' },
      { keys: ['Ctrl', 'D'], what: `Copy them (${shortcut('Ctrl C')}: as a picture)` },
      { keys: ['Delete'], what: 'Take the picked ones off' },
    ],
  },
  {
    title: 'In a tour',
    keys: [
      { keys: ['→'], what: 'Next stop (also ↓, Space, Page Down: a clicker works)' },
      { keys: ['←'], what: 'Back (also ↑, Page Up, Backspace)' },
      { keys: ['Home'], what: `First stop (End: the last)` },
      { keys: ['2', 'Enter'], what: "A stop's number, then Enter: that stop" },
      { keys: ['B'], what: 'Black screen (W: white; any key: back)' },
      { keys: ['P'], what: 'Play or pause (M: voice on or off)' },
      { keys: ['H'], what: 'Hide or show the words' },
      { keys: ['L'], what: 'Laser dot that follows the mouse (D: a pen, its strokes fade)' },
      { keys: ['Esc'], what: 'End the tour' },
    ],
  },
  {
    title: 'Questions and anywhere',
    keys: [
      { keys: ['Hover'], what: "Claude's questions: the tab at the right edge" },
      { keys: ['Enter'], what: `Keep an answer (${shortcut('Shift Enter')}: new line)` },
      { keys: ['Esc'], what: 'Close what is on top, one thing per press; then deselect' },
      { keys: [','], what: 'Settings' },
      { keys: ['?'], what: 'This list' },
      // Windows only so far: the Mac app and Linux have no such key yet
      ...(mac || linux ? [] : [{ keys: ['Ctrl', 'Alt', 'K'], what: 'Bring Cockpit up from anywhere in Windows' }]),
    ],
  },
]

const Keys = ({ keys }: { keys: string[] }) => (
  <span className="flex shrink-0 gap-1">
    {keyList(keys).map(key => (
      <Kbd key={key}>{key}</Kbd>
    ))}
  </span>
)

/** a shortcut is found by what it does or by its keys, as either keyboard names them */
const matches = (k: Key, q: string) => !q || `${k.what} ${k.keys.join(' ')} ${keyList(k.keys).join(' ')}`.toLowerCase().includes(q)

export function KeysDialog() {
  const board = useBoard()
  const [find, setFind] = useState('')
  // the extras turned on (Settings > Add-ons) bring their keys
  const extra: Key[] = [
    ...(board.prefs.extras.journal ? [{ keys: ['J'], what: "Today's journal" }] : []),
    ...(board.prefs.extras.outputs ? [{ keys: ['O'], what: 'Outputs' }] : []),
    ...(board.prefs.extras.dictionary
      ? [
          { keys: ['D'], what: 'The Dictionary' },
          { keys: ['Ctrl', 'D'], what: 'The selected word\'s meaning, right beside it' },
        ]
      : []),
  ]
  const q = find.trim().toLowerCase()
  const groups = (extra.length ? [...KEY_GROUPS, { title: 'Add-ons', keys: extra }] : KEY_GROUPS)
    .map(g => ({ ...g, keys: g.keys.filter(k => matches(k, q)) }))
    .filter(g => g.keys.length)
  return (
    <Dialog
      open={board.keysOpen}
      onOpenChange={open => {
        board.setKeysOpen(open)
        if (!open) setFind('')
      }}
    >
      <DialogContent className="glass-panel max-h-[calc(100vh-48px)] grid-cols-1 overflow-x-hidden overflow-y-auto sm:max-w-[1040px]">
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
            placeholder="Find a shortcut"
            aria-label="Find a shortcut"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground"
          />
        </label>
        {!q && (
          <section aria-label="Most used">
            <h3 className="mb-2 text-[12px] font-medium tracking-wide text-muted-foreground uppercase">Most used</h3>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MOST_USED.map(k => (
                <li key={k.what} className="flex items-center gap-2 rounded-lg border border-ink/[0.08] px-2.5 py-2 text-[13px]">
                  <Keys keys={k.keys} />
                  <span className="truncate">{k.what}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {groups.length ? (
          <div className="gap-x-8 sm:columns-2 lg:columns-3">
            {groups.map(g => (
              <section key={g.title} className="mb-5 break-inside-avoid">
                <h3 className="mb-1 text-[12px] font-medium tracking-wide text-muted-foreground uppercase">{g.title}</h3>
                <ul>
                  {g.keys.map(k => (
                    <li key={k.what} className="flex items-center justify-between gap-3 border-b border-ink/[0.06] py-1.5 text-[13px] last:border-0">
                      <span className="min-w-0">{k.what}</span>
                      <Keys keys={k.keys} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className="py-6 text-center text-[13.5px] text-muted-foreground">No shortcut for "{find.trim()}".</p>
        )}
      </DialogContent>
    </Dialog>
  )
}

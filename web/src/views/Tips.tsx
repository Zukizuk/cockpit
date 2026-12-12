import { useEffect, useRef, useState } from 'react'
import { useReactFlow, useStore } from '@xyflow/react'
import { Lightbulb, X } from 'lucide-react'
import { post, track } from '../api'
import { useBoard, type CardNode } from '../board'
import { mod } from '../platform'
import { topSurface } from '../layers'

// Tips (a pilot): now and then, a short one in the top right that fits what's on the board, each shown once. Quiet by
// design: none in the first minutes, never two within ten minutes, three a day at most, none while something else is
// open (focus, drawing, a dialog, typing), and each goes by itself after a while. Turn off: one click on any tip, or
// Settings > Board.

type Tip = {
  id: string
  text: string
  /** Fits now? (looked at every 20 seconds) */
  when: (s: Seen) => boolean
  action?: { label: string; run: () => void }
}
type Seen = { cards: CardNode[]; selectedMany: boolean; minutes: number }
type Store = { seen: string[]; last: number; day: string; today: number; selectedMany?: boolean }

const KEY = 'cockpit.tips'
const FIRST_AFTER = 2 // minutes after the board opens
const GAP = 10 * 60_000
const PER_DAY = 3
const SHOWN_FOR = 25_000

function load(): Store {
  try {
    return { seen: [], last: 0, day: '', today: 0, ...JSON.parse(localStorage.getItem(KEY) || '{}') }
  } catch {
    return { seen: [], last: 0, day: '', today: 0 }
  }
}
function save(s: Store) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {}
}
const dayNow = () => new Date().toISOString().slice(0, 10)

/** The cards' spread compared with the screen: over 3, they're far apart for what the screen holds at full size. */
function spread(cards: CardNode[]) {
  if (cards.length < 6) return 0
  const xs = cards.flatMap(n => [n.position.x, n.position.x + (n.measured?.width ?? n.width ?? 300)])
  const ys = cards.flatMap(n => [n.position.y, n.position.y + (n.measured?.height ?? n.height ?? 280)])
  return ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))) / (innerWidth * innerHeight)
}

export function Tips() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const [tip, setTip] = useState<Tip | null>(null)
  const opened = useRef(Date.now())
  const boardRef = useRef(board)
  boardRef.current = board
  // someone who has selected several cards at once knows how: that tip is never for them
  const many = useStore(s => s.nodes.filter(n => n.selected).length >= 2)
  useEffect(() => {
    if (many && !load().selectedMany) save({ ...load(), selectedMany: true })
  }, [many])

  const tips: Tip[] = [
    {
      id: 'select-several',
      text: 'Drag on an empty part of the board to draw a box round several cards (or Shift+click them). A bar then puts them side by side, lines them up or groups them.',
      when: s => s.cards.length >= 4 && !s.selectedMany,
    },
    {
      id: 'scattered',
      text: 'Cards spread far apart? Bring cards together packs them close, sections and all, and Undo puts them back.',
      when: s => spread(s.cards) > 3,
      action: { label: 'Bring together', run: () => boardRef.current.bringTogether() },
    },
    {
      id: 'tour-or-walk',
      text: 'Ask Claude to "walk me through this file" and it marks the parts that matter in that one card, step by step. "Give me a tour of this board" goes card to card. To present it yourself, select cards and press Tour.',
      when: s => s.cards.length >= 5 && s.minutes >= 8,
    },
    {
      id: 'right-click',
      text: 'Right-click a card, or an empty part of the board, for everything you can do with it: tidy up, group cards, let agents see a card, and more.',
      when: s => s.cards.length >= 3 && s.minutes >= 3,
    },
    {
      id: 'find',
      text: `${mod}+K finds any card, file or action by its name, so you needn't remember where it is.`,
      when: s => s.minutes >= 5,
      action: { label: 'Try it', run: () => boardRef.current.setPalette(true) },
    },
    {
      id: 'ask-claude',
      text: 'Claude can change Cockpit for you: ask it to "turn on Tables", "line up my budget cards" or "bring my cards together".',
      when: s => s.minutes >= 10,
    },
    {
      id: 'fold',
      text: 'A crowded screen? Select cards and press F to fold them to their title bars, or group them to fold them together.',
      when: s => s.cards.length >= 10,
    },
  ]

  useEffect(() => {
    if (!board.prefs.tips) return setTip(null)
    const look = () => {
      const b = boardRef.current
      if (tip || b.focusing || b.drawing || document.hidden) return
      // (never over anything open: a panel, full screen, a dialog, a tour)
      if (topSurface() || document.activeElement?.closest('input, textarea, [contenteditable="true"]')) return
      const minutes = (Date.now() - opened.current) / 60_000
      if (minutes < FIRST_AFTER) return
      const st = load()
      if (st.day !== dayNow()) Object.assign(st, { day: dayNow(), today: 0 })
      if (Date.now() - st.last < GAP || st.today >= PER_DAY) return
      const cards = rf.getNodes().filter(n => !n.hidden && n.type !== 'section')
      if (cards.filter(n => n.selected).length >= 2) st.selectedMany = true
      const next = tips.find(t => !st.seen.includes(t.id) && t.when({ cards, selectedMany: !!st.selectedMany, minutes }))
      if (!next) return save(st)
      save({ ...st, seen: [...st.seen, next.id], last: Date.now(), today: st.today + 1 })
      track('tip.shown')
      setTip(next)
    }
    const t = setInterval(look, 20_000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board.prefs.tips, tip])

  // each goes by itself after a while (it was seen)
  useEffect(() => {
    if (!tip) return
    const t = setTimeout(() => setTip(null), SHOWN_FOR)
    return () => clearTimeout(t)
  }, [tip])

  if (!tip || !board.prefs.tips) return null
  const off = () => {
    setTip(null)
    track('tips.off')
    post('/api/config', { tips: false })
      .then(() => {
        board.reloadPrefs()
        board.toast('Tips are off. Settings > Board turns them back on.')
      })
      .catch((e: Error) => board.toast(e.message))
  }
  return (
    <div className="tip-card glass" role="status" aria-live="polite">
      <Lightbulb className="tip-icon" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <p>{tip.text}</p>
        <div className="tip-actions">
          {tip.action && (
            <button
              type="button"
              className="tip-btn is-main"
              onClick={() => {
                track('tip.used')
                setTip(null)
                tip.action!.run()
              }}
            >
              {tip.action.label}
            </button>
          )}
          <button type="button" className="tip-btn" onClick={() => setTip(null)}>
            Got it
          </button>
          <button type="button" className="tip-btn is-quiet" onClick={off}>
            Turn off tips
          </button>
        </div>
      </div>
      <button type="button" className="tip-close" aria-label="Close the tip" onClick={() => setTip(null)}>
        <X className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  )
}

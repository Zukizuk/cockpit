// A tour card: a tour of the board that Claude made (Board's tour), its stops in order. Take the tour plays it: a panel
// beside the board says each stop's words (aloud, if the voice is on) while the view moves from card to card; a click
// on a stop starts there. The stops are kept in the card itself, saved with the board.
import { useState } from 'react'
import { useReactFlow, useStore, type NodeProps } from '@xyflow/react'
import { Heading, Play, Route, Square, X } from 'lucide-react'
import { useBoardActions, type CardNode } from '../board'
import { CardShell, type CardAction } from './CardShell'
import { TitleButton, TitleInput } from './NoteCard'
import { endTour, sentencesOf, startTour, stopSeconds, tourTo, useTourRun } from '../tour'
import { stopLabel } from '../views/TourPlayer'
import { cn } from '@/lib/utils'

export function TourCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const rf = useReactFlow<CardNode>()
  const run = useTourRun()
  const [naming, setNaming] = useState(false)
  const stops = data.tour?.stops ?? []
  const title = data.title || 'Tour'
  const playing = run?.id === id
  // which stops still have a card on the board
  const here = useStore(s => stops.map(st => (st.cards.some(c => s.nodeLookup.has(c)) ? '1' : '0')).join(''))
  const minutes = Math.max(1, Math.round(stops.reduce((n, s) => n + stopSeconds(s.say), 0) / 60))
  const keepTitle = (v: string | null) => {
    setNaming(false)
    const t = (v ?? '').trim().slice(0, 80)
    if (!t || t === data.title) return
    board.remember()
    rf.updateNodeData(id, { title: t })
    board.persist()
  }
  const play = (at: number) => (playing ? tourTo(at) : startTour(id, at))
  const actions: CardAction[] = [
    { label: 'Take the tour', icon: Play, run: () => startTour(id, 0) },
    { label: 'Rename', icon: Heading, run: () => setNaming(true), keys: 'F2' },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del', gap: true },
  ]
  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={Route}
      title={naming ? <TitleInput value={title} onDone={keepTitle} /> : <TitleButton title={title} empty="Tour" always onName={() => setNaming(true)} />}
      subtitle={`${stops.length} ${stops.length === 1 ? 'stop' : 'stops'} · about ${minutes} min${data.tour?.by ? ` · by ${data.tour.by}` : ''}`}
      actions={actions}
      bodyClassName="tour-body"
    >
      <div className="tour-card">
        <button type="button" className={cn('tour-play', playing && 'is-playing')} onClick={() => (playing ? endTour() : startTour(id, 0))}>
          {playing ? <Square className="size-3.5" strokeWidth={2} /> : <Play className="size-4" strokeWidth={2} />}
          {playing ? `Playing · stop ${(run?.at ?? 0) + 1} of ${stops.length}` : 'Take the tour'}
        </button>
        <ol className="tour-list" aria-label="Stops">
          {stops.map((s, i) => (
            <li key={i}>
              <button
                type="button"
                className={cn('tour-item', playing && run?.at === i && 'is-now', here[i] === '0' && 'is-gone')}
                title={here[i] === '0' ? "Its card isn't on the board now" : `Start here (stop ${i + 1})`}
                onClick={() => play(i)}
              >
                <span className="tour-num">{i + 1}</span>
                <span className="tour-item-text">
                  <b>{stopLabel(s) || `Stop ${i + 1}`}</b>
                  <span>{sentencesOf(s.say)[0]}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </CardShell>
  )
}

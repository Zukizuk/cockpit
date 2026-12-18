// A tour card: a tour of the board, its stops in order, made by Claude (Board's tour) or by the user (Make a tour, from
// the selected cards or the whole board). Take the tour plays it: a panel beside the board shows each stop's words
// (Claude's said aloud if the voice is on, and moving on by itself; the user's wait for Next) while the view moves from
// card to card; a click on a stop starts there. Edit stops puts them in order, changes their words, adds the selected
// cards. The stops are kept in the card itself, saved with the board.
import { useEffect, useMemo, useState } from 'react'
import { useReactFlow, useStore, type NodeProps } from '@xyflow/react'
import { ArrowDown, ArrowUp, AudioLines, Check, Heading, ListPlus, Pencil, Play, Presentation, Route, Square, X } from 'lucide-react'
import { useBoardActions, type CardNode } from '../board'
import type { TourStop } from '../api'
import { onEvent } from '../lib'
import { CardShell, type CardAction } from './CardShell'
import { TitleButton, TitleInput } from './NoteCard'
import { acceptTour, endTour, KOKORO, sentencesOf, spoken, startTour, stopSeconds, tourTo, useSpeaker, useTourRun, useVoicePrefs } from '../tour'
import { aboutTime, makeAhead, useClipsReady } from '../kokoro'
import { stopLabel } from '../views/TourPlayer'
import { noteFirstLine } from '../components/NotePane'
import { cn } from '@/lib/utils'
import { Tip } from '../components/Tip'

export function TourCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const rf = useReactFlow<CardNode>()
  const run = useTourRun()
  const [naming, setNaming] = useState(false)
  const [editing, setEditing] = useState(false)
  useEffect(() => onEvent('tour-edit', (d: { id?: string }) => d.id === id && setEditing(true)), [id])
  const stops = data.tour?.stops ?? []
  const mine = data.tour?.by === 'you'
  const setStops = (next: TourStop[]) => {
    board.remember()
    rf.updateNodeData(id, { tour: { ...data.tour, stops: next } })
    board.persist()
  }
  const move = (i: number, by: number) => {
    const j = i + by
    if (j < 0 || j >= stops.length) return
    const next = [...stops]
    ;[next[i], next[j]] = [next[j], next[i]]
    setStops(next)
  }
  // the cards selected on the board now, not stops already, each a stop at the end
  const addSelected = () => {
    const have = new Set(stops.flatMap(s => s.cards))
    const picked = rf.getNodes().filter(n => n.selected && !n.hidden && n.id !== id && !have.has(n.id) && n.type !== 'tour')
    if (!picked.length) return board.toast('Select the cards to add on the board first (Shift+click picks several)')
    const label = (n: CardNode) => n.data.title || (n.type === 'note' ? noteFirstLine(String(n.data.ref)) : undefined) || n.data.shape?.text.split('\n').map(l => l.replace(/[#*_`]/g, '').trim()).find(Boolean) || String(n.data.ref).split(/[\\/]/).pop() || 'A card'
    setStops([...stops, ...picked.map(n => ({ cards: [n.id], say: n.data.caption?.text.trim() ?? '', label: label(n).slice(0, 80) }))])
  }
  const title = data.title || 'Tour'
  // offered: Claude made or replayed it and the user hasn't pressed Start yet (nothing plays until they do)
  const offered = run?.id === id && !!run.offered
  const playing = run?.id === id && !offered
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
  const press = () => (offered ? acceptTour() : playing ? endTour() : startTour(id, 0))
  const actions: CardAction[] = [
    { label: mine ? 'Present' : 'Take the tour', icon: mine ? Presentation : Play, run: () => startTour(id, 0) },
    { label: 'Edit stops', icon: Pencil, run: () => setEditing(true) },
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
      subtitle={`${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}${mine ? ' · you go on with Next' : ` · about ${minutes} min`}${data.tour?.by && !mine ? ` · by ${data.tour.by}` : ''}`}
      actions={actions}
      bodyClassName="tour-body"
    >
      <div className="tour-card">
        {editing ? (
          <div className="tour-edit nodrag nowheel" role="group" aria-label="Edit the stops">
            <p className="tour-edit-hint">In the order to show them. The words show beside each stop while you present.</p>
            <ol className="tour-edit-list">
              {stops.map((s, i) => (
                <li key={`${s.cards.join(',')}-${i}`} className="tour-edit-item">
                  <div className="tour-edit-head">
                    <span className="tour-num">{i + 1}</span>
                    <b className="truncate">{stopLabel(s) || s.label || `Stop ${i + 1}`}</b>
                    <span className="flex-1" />
                    <button type="button" className="tour-edit-btn" aria-label={`Move stop ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp className="size-3.5" strokeWidth={1.75} />
                    </button>
                    <button type="button" className="tour-edit-btn" aria-label={`Move stop ${i + 1} down`} disabled={i === stops.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown className="size-3.5" strokeWidth={1.75} />
                    </button>
                    <button type="button" className="tour-edit-btn" aria-label={`Take stop ${i + 1} out`} onClick={() => setStops(stops.filter((_, k) => k !== i))}>
                      <X className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                  <textarea
                    className="tour-edit-say"
                    aria-label={`Words for stop ${i + 1}`}
                    placeholder="What to say here (optional)"
                    defaultValue={s.say}
                    rows={2}
                    onBlur={e => e.target.value !== s.say && setStops(stops.map((x, k) => (k === i ? { ...x, say: e.target.value.trim() } : x)))}
                  />
                </li>
              ))}
            </ol>
            <div className="tour-edit-foot">
              <button type="button" className="tour-edit-add" onClick={addSelected}>
                <ListPlus className="size-3.5" strokeWidth={1.75} /> Add the selected cards
              </button>
              <span className="flex-1" />
              <button type="button" className="tour-edit-done" onClick={() => (((document.activeElement as HTMLElement | null)?.closest('.tour-edit') && (document.activeElement as HTMLElement).blur()), setEditing(false))}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
        <button type="button" className={cn('tour-play', playing && 'is-playing')} onClick={press} disabled={!stops.length}>
          {playing ? <Square className="size-3.5" strokeWidth={2} /> : mine ? <Presentation className="size-4" strokeWidth={2} /> : <Play className="size-4" strokeWidth={2} />}
          {playing ? `Playing · stop ${(run?.at ?? 0) + 1} of ${stops.length}` : offered ? 'Start the tour' : mine ? 'Present' : 'Take the tour'}
        </button>
        {!mine && <TourAudio stops={stops} />}
        <ol className="tour-list" aria-label="Stops">
          {stops.map((s, i) => (
            <li key={i}>
              <Tip label={here[i] === '0' ? "Its card isn't on the board now" : `Start here (stop ${i + 1})`}><button
                type="button"
                className={cn('tour-item', playing && run?.at === i && 'is-now', here[i] === '0' && 'is-gone')}
                onClick={() => play(i)}
              >
                <span className="tour-num">{i + 1}</span>
                <span className="tour-item-text">
                  <b>{stopLabel(s) || `Stop ${i + 1}`}</b>
                  <span>{sentencesOf(s.say)[0]}</span>
                </span>
              </button></Tip>
            </li>
          ))}
        </ol>
          </>
        )}
      </div>
    </CardShell>
  )
}

/** In the voice pack's voice (Kokoro, made on this computer, slower than it plays on most): whether this tour's audio
 *  is made, or how far it is and how long more, and Make it first to put it before the other tours waiting. */
function TourAudio({ stops }: { stops: TourStop[] }) {
  const prefs = useVoicePrefs()
  const speaker = useSpeaker()
  const voice = prefs.on && speaker?.kokoro ? speaker.id.slice(KOKORO.length) : ''
  const said = useMemo(() => stops.flatMap(x => sentencesOf(x.say).map(spoken)), [stops])
  const clips = useClipsReady(voice, said)
  const [first, setFirst] = useState(false)
  if (!voice || !clips || !clips.total || !speaker) return null
  const name = speaker.name.replace(/ \(.*\)$/, '')
  if (clips.ready === clips.total)
    return (
      <p className="tour-audio-line is-ready">
        <Check className="size-3.5" strokeWidth={2} /> Audio ready in {name}'s voice
      </p>
    )
  return (
    <div className="tour-audio-line">
      <AudioLines className="size-3.5 shrink-0" strokeWidth={1.75} />
      <span className="min-w-0 flex-1">
        Making {name}'s audio: {clips.ready} of {clips.total}, {aboutTime(clips.left)} more
      </span>
      {!first && (
        <Tip label="Makes this tour's audio before the other tours waiting. Cockpit carries on making it with this window closed">
          <button type="button" className="tour-audio-first" onClick={() => (setFirst(true), void makeAhead(voice, said, true))}>
            Make it first
          </button>
        </Tip>
      )}
    </div>
  )
}

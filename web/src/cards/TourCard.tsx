// A tour card: a tour of the board, its stops in order, made by Claude (Board's tour) or by the user (Make a tour, from
// the selected cards or the whole board). Take the tour plays it: a panel beside the board shows each stop's words
// (Claude's said aloud if the voice is on, and moving on by itself; the user's wait for Next) while the view moves from
// card to card; a click on a stop starts there. Edit stops puts them in order, changes their words, adds the selected
// cards. The stops are kept in the card itself, saved with the board. A tour Claude made says, under Take the tour, which
// voice speaks it and whether its audio is made (Make its audio); its menu holds the sound, voice and speed (one choice
// for every tour) and starting from a stop.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useReactFlow, useStore, type NodeProps } from '@xyflow/react'
import { ArrowDown, ArrowUp, AudioLines, AudioWaveform, Ban, Check, Download, Gauge, Heading, ListOrdered, ListPlus, Pencil, Play, Presentation, Route, Square, TriangleAlert, Volume2, VolumeX, X } from 'lucide-react'
import { spaceOf, useBoardActions, type CardNode } from '../board'
import type { TourStop } from '../api'
import { emit, onEvent } from '../lib'
import { CardShell, type CardAction } from './CardShell'
import { TitleButton, TitleInput } from './NoteCard'
import { acceptTour, endTour, KOKORO, nextChoices, placeIn, sentencesOf, setVoicePrefs, spoken, startTour, stopSeconds, tourTo, useSpeaker, useTourRun, useVoicePrefs, useVoices, voiceChoices, voiceName, type Speaker } from '../tour'
import { aboutTime, keepsUp, makeAhead, retryVoice, stopMaking, useClipsReady, usePack, type ClipsReady, type PackStatus } from '../kokoro'
import { SPEEDS, stopLabel } from '../views/TourPlayer'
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
  // the tour it carries on into at its end (Then play), from the other tours in its space: [id, title, next]
  const toursKey = useStore(s => {
    const me = s.nodeLookup.get(id)?.internals.userNode as CardNode | undefined
    if (!me) return '[]'
    const out: [string, string, string][] = []
    for (const n of s.nodeLookup.values()) {
      const u = n.internals.userNode as CardNode
      if (u.type === 'tour' && u.id !== id && spaceOf(u) === spaceOf(me) && !u.hidden) out.push([u.id, u.data.title || 'Tour', u.data.tour?.next ?? ''])
    }
    return JSON.stringify(out)
  })
  const others = useMemo(() => nextChoices(id, (JSON.parse(toursKey) as [string, string, string][]).map(([i, t, n]) => ({ id: i, title: t, next: n || undefined }))), [id, toursKey])
  const next = (JSON.parse(toursKey) as [string, string, string][]).find(t => t[0] === data.tour?.next)?.[1]
  const setNext = (to: string | undefined) => {
    board.remember()
    rf.updateNodeData(id, { tour: { ...data.tour, stops, next: to } })
    board.persist()
  }
  const thenPlay: CardAction[] = [
    ...others.map((t, i): CardAction => ({ label: t.title, icon: Route, sub: 'Then play', head: i === 0 ? 'At the end, carry on into' : undefined, on: data.tour?.next === t.id, run: () => setNext(t.id) })),
    { label: 'Nothing: stop at the end', icon: Ban, sub: 'Then play', gap: true, on: !next, hidden: !others.length, run: () => setNext(undefined) },
  ]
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
  // left part way: the stop to go on from
  const goOn = mine || run?.id === id ? 0 : placeIn(id, stops.map(s => s.say))
  const press = () => (offered ? acceptTour() : playing ? endTour() : startTour(id, 0))
  // its voice: who speaks it (one choice for every tour), and how far its audio is in the voice pack's voice
  const prefs = useVoicePrefs()
  const speaker = useSpeaker()
  const pack = usePack()
  const voices = useVoices()
  const said = useMemo(() => (mine ? [] : stops.flatMap(x => sentencesOf(x.say).map(spoken))), [stops, mine])
  const kokoro = prefs.on && speaker?.kokoro ? speaker.id.slice(KOKORO.length) : ''
  const clips = useClipsReady(kokoro, said)
  const makeIt = () => void makeAhead(kokoro, said, true)
  const getVoices = () => {
    board.setSettingsOpen(true)
    setTimeout(() => emit('settings-section', { section: 'voice' }), 0)
  }
  const natural = pack?.state === 'ready' ? pack.voices : []
  const systemVoices = voiceChoices(voices).here
  const voiceItems: CardAction[] = [
    ...natural.map((v, i): CardAction => ({ label: `${v.name} (${v.accent})`, icon: AudioLines, sub: 'Voice', head: i === 0 ? 'Natural voices' : undefined, on: speaker?.id === KOKORO + v.id, run: () => setVoicePrefs({ voice: KOKORO + v.id, on: true }) })),
    ...systemVoices.map((v, i): CardAction => ({ label: voiceName(v), icon: AudioLines, sub: 'Voice', head: i === 0 ? (natural.length ? 'System voices' : 'Voices on this computer') : undefined, gap: i === 0 && natural.length > 0, on: speaker?.id === v.voiceURI, run: () => setVoicePrefs({ voice: v.voiceURI, on: true }) })),
    { label: 'Get natural voices…', icon: Download, sub: 'Voice', gap: true, hidden: !!natural.length || pack?.supported === false, run: getVoices },
  ]
  const actions: CardAction[] = mine
    ? [
        { label: 'Present', icon: Presentation, run: () => startTour(id, 0) },
        ...stops.map((st, i): CardAction => ({ label: `${i + 1}. ${stopLabel(st) || st.label || `Stop ${i + 1}`}`, icon: ListOrdered, sub: 'Start from a stop', hidden: stops.length < 2, run: () => play(i) })),
        ...thenPlay,
        { label: 'Edit stops', icon: Pencil, run: () => setEditing(true), gap: true },
        { label: 'Rename', icon: Heading, run: () => setNaming(true), keys: 'F2', more: true },
        { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del', gap: true },
      ]
    : [
        { label: 'Take the tour', icon: Play, run: () => startTour(id, 0) },
        ...stops.map((st, i): CardAction => ({ label: `${i + 1}. ${stopLabel(st) || st.label || `Stop ${i + 1}`}`, icon: ListOrdered, sub: 'Start from a stop', hidden: stops.length < 2, run: () => play(i) })),
        { label: prefs.on ? 'Turn sound off' : 'Turn sound on', icon: prefs.on ? VolumeX : Volume2, run: () => setVoicePrefs({ on: !prefs.on }), gap: true },
        ...voiceItems,
        ...SPEEDS.map((r): CardAction => ({ label: r === 1 ? 'Normal' : `${r}×`, icon: Gauge, sub: 'Speed', on: prefs.rate === r, run: () => setVoicePrefs({ rate: r }) })),
        ...thenPlay,
        { label: 'Make its audio now', icon: AudioWaveform, run: makeIt, hidden: !kokoro || !clips || clips.ready === clips.total || clips.queued > 0, more: true },
        { label: 'Edit stops', icon: Pencil, run: () => setEditing(true), more: true },
        { label: 'Rename', icon: Heading, run: () => setNaming(true), keys: 'F2', more: true },
        { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del', gap: true },
      ]
  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={Route}
      title={naming ? <TitleInput value={title} onDone={keepTitle} /> : <TitleButton title={title} empty="Tour" always onName={() => setNaming(true)} />}
      subtitle={`${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}${mine ? ' · you go on with Next' : ` · about ${minutes} min`}${data.tour?.by && !mine ? ` · by ${data.tour.by}` : ''}${next ? ` · then ${next}` : ''}`}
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
                    key={s.say /* (Claude changed it: the box shows the new words, and leaving it doesn't put the old ones back) */}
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
        {goOn > 0 && (
          <button type="button" className="tour-go-on" onClick={() => startTour(id, goOn)}>
            Go on from stop {goOn + 1}
          </button>
        )}
        {!mine && !!said.length && <VoiceLine on={prefs.on} speaker={speaker} pack={pack} clips={clips} onMake={makeIt} onGet={getVoices} />}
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

export const firstName = (sp: Speaker) => sp.name.replace(/ \(.*\)$/, '').replace(/^(Microsoft|Google|Apple)\s+/i, '').replace(/\s+-\s+.*$/, '')
/** Under Take the tour: which voice speaks it, and in the voice pack's voice (Kokoro, made by Cockpit, with this window
 *  closed too) whether its audio is made, how far it is and about how long more, with Make its audio; sound off, or
 *  the natural voices not here (Get natural voices), or being got. */
export function VoiceLine({ on, speaker, pack, clips, onMake, onGet, noun = 'tour' }: { on: boolean; speaker: Speaker | null; pack: PackStatus | null; clips: ClipsReady | null; onMake: () => void; onGet: () => void; /** what it is: 'tour', 'explanation' */ noun?: string }) {
  const line = (icon: ReactNode, text: ReactNode, button?: ReactNode, ready = false) => (
    <div className={cn('tour-audio-line', ready && 'is-ready')} aria-live="polite">
      {icon}
      <span className="min-w-0 flex-1">{text}</span>
      {button}
    </div>
  )
  const icon = <AudioLines className="size-3.5 shrink-0" strokeWidth={1.75} />
  const button = (label: string, tip: string, run: () => void) => (
    <Tip label={tip}>
      <button type="button" className="tour-audio-first" onClick={run}>
        {label}
      </button>
    </Tip>
  )
  if (!on) return line(<VolumeX className="size-3.5 shrink-0" strokeWidth={1.75} />, 'Sound off: the words show', button('Turn on', noun === 'tour' ? 'Reads the tours aloud again (M while one plays)' : 'Reads it aloud again', () => setVoicePrefs({ on: true })))
  // (the natural voices on their way: the first time, or the newer pack Cockpit gets by itself)
  if (pack?.state === 'downloading' || (pack?.older && pack.state === 'none')) {
    const p = pack.progress
    const pct = p?.total ? Math.floor((p.received / p.total) * 100) : 0
    return line(icon, `Getting the natural voices${pack.state === 'downloading' ? `: ${pct}%` : '…'}${speaker && !speaker.kokoro ? ` ${firstName(speaker)} speaks meanwhile` : ''}`)
  }
  if (!speaker) return line(icon, 'No voice here: the words show')
  if (!speaker.kokoro) {
    const failed = pack?.state === 'ready' && pack.maker?.state === 'failed'
    // (said, with why and Try again: on 18 Dec the card went over to David with no word, and it looked like a setting
    // had changed by itself. Cockpit tries again by itself a few minutes later too)
    if (failed)
      return line(
        <TriangleAlert className="size-3.5 shrink-0" strokeWidth={1.75} />,
        <Tip label={`${pack?.maker?.error || "The natural voice wouldn't start"}. A busy computer can do this; Cockpit tries again in a few minutes`}>
          <span>The natural voice stopped, so {firstName(speaker)} (system voice) speaks for now</span>
        </Tip>,
        button('Try again', 'Starts the natural voice again and goes on making the audio', () => void retryVoice()),
      )
    if (pack && pack.state !== 'ready' && pack.supported !== false) return line(icon, `${firstName(speaker)} speaks (system voice)`, button('Get natural voices', 'Natural voices sound like a person: a one-time download, about 345 MB, in Settings', onGet))
    return line(icon, `${firstName(speaker)} speaks (system voice)`)
  }
  const name = firstName(speaker)
  if (!clips) return line(icon, `The ${name} voice`)
  if (clips.ready === clips.total) return line(<Check className="size-3.5 shrink-0" strokeWidth={2} />, `Audio ready in the ${name} voice`, undefined, true)
  if (clips.queued > 0)
    return line(
      icon,
      <>
        Making the audio in the {name} voice: {clips.ready} of {clips.total}, {aboutTime(clips.left)} more
      </>,
      <>
        {button('Make it first', `Makes this ${noun}'s audio before the others waiting. Cockpit carries on making it with this window closed`, onMake)}
        {button('Stop', 'Stops making audio (what is made stays). Listen or Make its audio goes on from there', () => void stopMaking())}
      </>,
    )
  return line(
    icon,
    keepsUp() ? `The ${name} voice: made as it plays` : `Audio in the ${name} voice not made yet (${aboutTime(clips.left)})`,
    button('Make its audio', `Makes this ${noun}'s audio now, so it plays at once. Cockpit carries on with this window closed`, onMake),
  )
}

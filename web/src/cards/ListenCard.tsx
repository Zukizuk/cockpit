// An explanation to listen to: a story told in parts ("we did this, then found this"), written by Claude to be heard,
// not a tour of cards. Listen says it in the voice the tours use, part by part with a breath between, while its words
// show below with the sentence being said lit; a click on a part or a sentence plays from there. Its audio is made by
// Cockpit (the natural voices) when asked, and Save as audio file puts it all in one file to listen to anywhere. One
// thing speaks at a time: a tour or another explanation starting stops this one.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, type NodeProps } from '@xyflow/react'
import { AudioLines, AudioWaveform, Download, FileAudio, Gauge, Headphones, Heading, Loader2, Pause, Play, Volume2, VolumeX, X } from 'lucide-react'
import { useBoardActions, type CardNode } from '../board'
import { emit, onEvent } from '../lib'
import { CardShell, type CardAction } from './CardShell'
import { TitleButton, TitleInput } from './NoteCard'
import { endTour, keepPlace, KOKORO, placeIn, sentencesOf, setVoicePrefs, spoken, stopSeconds, useSpeaker, useTourRun, useVoicePrefs, useVoices, voiceChoices, voiceName } from '../tour'
import { keepsUp, makeAhead, useClipsReady, usePack } from '../kokoro'
import { SPEEDS } from '../views/TourPlayer'
import { VoiceLine } from './TourCard'
import { cn } from '@/lib/utils'
import { Tip } from '../components/Tip'

/** The breath between two parts, in ms (between sentences the voice's own). */
const PART_GAP = 900

export function ListenCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const rf = useReactFlow<CardNode>()
  const [naming, setNaming] = useState(false)
  const parts = useMemo(() => data.listen?.parts ?? [], [data.listen])
  const title = data.title || 'Explanation'
  // every sentence, in order, with the part it is in
  const lines = useMemo(() => parts.flatMap((p, part) => sentencesOf(p.say).map(text => ({ part, text }))), [parts])
  const startOf = useMemo(() => parts.map((_, p) => lines.findIndex(l => l.part === p)), [parts, lines])
  const minutes = Math.max(1, Math.round(parts.reduce((n, p) => n + stopSeconds(p.say), 0) / 60))
  const said = useMemo(() => lines.map(l => spoken(l.text)), [lines])

  const prefs = useVoicePrefs()
  const speaker = useSpeaker()
  const pack = usePack()
  const voices = useVoices()
  const kokoro = prefs.on && speaker?.kokoro ? speaker.id.slice(KOKORO.length) : ''
  const clips = useClipsReady(kokoro, said)
  const made = !!clips && clips.ready === clips.total
  const makeIt = () => void makeAhead(kokoro, said, true)

  // ---- playing ----
  const [playing, setPlaying] = useState(false)
  const [waiting, setWaiting] = useState(false)
  // (where it was left, after a reload too)
  const [at, setAt] = useState(() => placeIn(id, lines.map(l => l.text)))
  useEffect(() => {
    if (lines.length) keepPlace(id, at, lines.map(l => l.text))
  }, [id, at]) // eslint-disable-line react-hooks/exhaustive-deps
  const stopRef = useRef<(() => void) | null>(null)
  const timer = useRef(0)
  const halt = () => {
    stopRef.current?.()
    stopRef.current = null
    clearTimeout(timer.current)
  }
  const stop = () => {
    halt()
    setPlaying(false)
    setWaiting(false)
  }
  // says the part `at` is in, from that sentence, then the next part after a breath
  const playFrom = (from: number) => {
    halt()
    if (!speaker || !prefs.on || from >= lines.length) return stop()
    const part = lines[from].part
    const first = startOf[part]
    const texts = lines.filter(l => l.part === part).map(l => l.text)
    setAt(from)
    setPlaying(true)
    setWaiting(false)
    stopRef.current = speaker.say(texts, from - first, prefs.rate, {
      sentence: i => setAt(first + i),
      done: () => {
        const next = first + texts.length
        if (next >= lines.length) {
          stopRef.current = null
          setPlaying(false)
          setAt(0)
          return
        }
        setAt(next)
        timer.current = window.setTimeout(() => playFrom(next), PART_GAP / prefs.rate)
      },
      failed: () => {
        stop()
        board.toast("The voice stopped: press Listen to try again")
      },
    })
  }
  const listen = (from = at) => {
    if (!speaker || !prefs.on) return board.toast(prefs.on ? 'No voice on this computer to say it' : 'Sound is off: turn it on in the menu')
    emit('listen-play', { id })
    endTour()
    // in the natural voice, its audio made first unless the maker keeps up as it plays
    if (kokoro && clips && !made && !keepsUp()) {
      setAt(from)
      setWaiting(true)
      makeIt()
      return
    }
    playFrom(from)
  }
  // waiting for its audio: plays once it is all made
  useEffect(() => {
    if (waiting && made) playFrom(at)
  }, [waiting, made]) // eslint-disable-line react-hooks/exhaustive-deps
  // one thing speaks: another explanation, or a tour, stops this one
  useEffect(() => onEvent('listen-play', (d: { id?: string }) => d.id !== id && stop()), [id]) // eslint-disable-line react-hooks/exhaustive-deps
  const run = useTourRun()
  useEffect(() => {
    if (run && !run.offered) stop()
  }, [run?.id, run?.offered]) // eslint-disable-line react-hooks/exhaustive-deps
  // the voice changed, or sound turned off, while playing: stopped (Listen goes on in the new one)
  useEffect(() => stop, [speaker?.id, prefs.on]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => halt, []) // eslint-disable-line react-hooks/exhaustive-deps

  // the sentence being said kept in sight
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!playing) return
    listRef.current?.querySelector<HTMLElement>(`[data-line="${at}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [at, playing])

  // ---- saving it as one file ----
  const [saving, setSaving] = useState(false)
  const saveFile = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/tour-audio/join', {
        method: 'POST',
        headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: kokoro, parts: parts.map(p => sentencesOf(p.say).map(spoken)) }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Cockpit said ${res.status}`)
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Explanation'}.wav`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      board.toast(`Saved "${a.download}" to your Downloads`)
    } catch (e) {
      board.toast(`Couldn't save it: ${(e as Error).message}`)
    } finally {
      setSaving(false)
    }
  }
  // asked to save before its audio is made: made first, then saved
  const [saveWhenMade, setSaveWhenMade] = useState(false)
  useEffect(() => {
    if (saveWhenMade && made) {
      setSaveWhenMade(false)
      void saveFile()
    }
  }, [saveWhenMade, made]) // eslint-disable-line react-hooks/exhaustive-deps
  // its audio stopped being made (Stop, in Settings), or can't be: what waited for it no longer does, so audio made some
  // other day doesn't start speaking, or saving, by itself
  const asked = useRef(false)
  useEffect(() => {
    if (made || (!waiting && !saveWhenMade)) return void (asked.current = false)
    if (!clips) return
    if (clips.queued) asked.current = true
    else if (asked.current) {
      asked.current = false
      setWaiting(false)
      setSaveWhenMade(false)
    }
  }, [clips, made, waiting, saveWhenMade])
  const askSave = () => {
    if (made) return void saveFile()
    setSaveWhenMade(true)
    makeIt()
    board.toast('Making its audio first: it saves when that is done')
  }

  const keepTitle = (v: string | null) => {
    setNaming(false)
    const t = (v ?? '').trim().slice(0, 80)
    if (!t || t === data.title) return
    board.remember()
    rf.updateNodeData(id, { title: t })
    board.persist()
  }
  const getVoices = () => {
    board.setSettingsOpen(true)
    setTimeout(() => emit('settings-section', { section: 'voice' }), 0)
  }
  const natural = pack?.state === 'ready' ? pack.voices : []
  const systemVoices = voiceChoices(voices).here
  const actions: CardAction[] = [
    { label: playing ? 'Pause' : 'Listen', icon: playing ? Pause : Play, run: () => (playing ? stop() : listen()) },
    ...parts.map((p, i): CardAction => ({ label: `${i + 1}. ${p.title || sentencesOf(p.say)[0] || `Part ${i + 1}`}`, icon: Play, sub: 'Listen from a part', hidden: parts.length < 2, run: () => listen(startOf[i]) })),
    { label: prefs.on ? 'Turn sound off' : 'Turn sound on', icon: prefs.on ? VolumeX : Volume2, run: () => setVoicePrefs({ on: !prefs.on }), gap: true },
    ...natural.map((v, i): CardAction => ({ label: `${v.name} (${v.accent})`, icon: AudioLines, sub: 'Voice', head: i === 0 ? 'Natural voices' : undefined, on: speaker?.id === KOKORO + v.id, run: () => setVoicePrefs({ voice: KOKORO + v.id, on: true }) })),
    ...systemVoices.map((v, i): CardAction => ({ label: voiceName(v), icon: AudioLines, sub: 'Voice', head: i === 0 ? (natural.length ? 'System voices' : 'Voices on this computer') : undefined, gap: i === 0 && natural.length > 0, on: speaker?.id === v.voiceURI, run: () => setVoicePrefs({ voice: v.voiceURI, on: true }) })),
    { label: 'Get natural voices…', icon: Download, sub: 'Voice', gap: true, hidden: !!natural.length || pack?.supported === false, run: getVoices },
    ...SPEEDS.map((r): CardAction => ({ label: r === 1 ? 'Normal' : `${r}×`, icon: Gauge, sub: 'Speed', on: prefs.rate === r, run: () => setVoicePrefs({ rate: r }) })),
    { label: 'Make its audio now', icon: AudioWaveform, run: makeIt, hidden: !kokoro || !clips || made || clips.queued > 0 },
    { label: 'Save as audio file', icon: FileAudio, run: askSave, hidden: !kokoro },
    { label: 'Rename', icon: Heading, run: () => setNaming(true), keys: 'F2', more: true },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del', gap: true },
  ]
  const nowPart = lines[at]?.part ?? 0
  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={Headphones}
      title={naming ? <TitleInput value={title} onDone={keepTitle} /> : <TitleButton title={title} empty="Explanation" always onName={() => setNaming(true)} />}
      subtitle={`${parts.length} ${parts.length === 1 ? 'part' : 'parts'} · about ${minutes} min${data.listen?.by ? ` · by ${data.listen.by}` : ''}`}
      actions={actions}
      bodyClassName="tour-body"
    >
      <div className="tour-card listen-card">
        <button type="button" className={cn('tour-play', (playing || waiting) && 'is-playing')} onClick={() => (playing || waiting ? stop() : listen())} disabled={!lines.length}>
          {waiting ? <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> : playing ? <Pause className="size-3.5" strokeWidth={2} /> : <Headphones className="size-4" strokeWidth={2} />}
          {waiting
            ? `Plays when its audio is made${clips ? ` · ${clips.ready} of ${clips.total}` : ''}`
            : playing
              ? `Pause · part ${nowPart + 1} of ${parts.length}`
              : at > 0
                ? 'Go on listening'
                : 'Listen'}
        </button>
        {!!said.length && <VoiceLine noun="explanation" on={prefs.on} speaker={speaker} pack={pack} clips={clips} onMake={makeIt} onGet={getVoices} />}
        <div ref={listRef} className="listen-text nodrag nowheel" aria-label="What it says">
          {parts.map((p, i) => (
            <section key={i} className={cn('listen-part', playing && nowPart === i && 'is-now')}>
              <Tip label={`Listen from here (part ${i + 1})`}>
                <button type="button" className="listen-part-head" onClick={() => listen(startOf[i])}>
                  <span className="tour-num">{i + 1}</span>
                  <b>{p.title || `Part ${i + 1}`}</b>
                </button>
              </Tip>
              <p>
                {lines.map((l, k) =>
                  l.part === i ? (
                    <span key={k} data-line={k} className={cn('listen-line', (playing || waiting) && at === k && 'is-now')} onClick={() => listen(k)}>
                      {l.text}{' '}
                    </span>
                  ) : null,
                )}
              </p>
            </section>
          ))}
        </div>
        {saving && (
          <div className="tour-audio-line" aria-live="polite">
            <Loader2 className="size-3.5 shrink-0 animate-spin" strokeWidth={1.75} /> Saving the audio file…
          </div>
        )}
      </div>
    </CardShell>
  )
}

// Settings, as a dialog with its sections down the left: the board, voice, tasks, notes, agents, updates, privacy.
// It keeps one size whichever section is open, and everything it shows is loaded before it's drawn (and kept
// between openings), so nothing jumps in after it opens. Settings that go together sit in a panel of their own.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ago, bytes, onEvent, useData } from '../lib'
import { Activity, AudioLines, Blocks, BookA, Bot, ChevronRight, Cloud, Download, HardDrive, Inbox, LayoutDashboard, ListChecks, MessageSquare, NotebookPen, Quote, Shield, Sparkles, Table2, X, type LucideIcon } from 'lucide-react'
import type { AgentAccess, AgentLogEntry, AgentName } from '../api'
import { EDITORS, get, post, type ClaudeLink, type Config, type TelemetryStatus, type TodoState, type Tracker, type UpdateStatus } from '../api'
import { useBoard } from '../board'
import { canSpeak, KOKORO, kokoroVoiceOf, setVoicePrefs, useSpeaker, useVoicePrefs, useVoices, voiceChoices, voiceMaker, voiceName } from '../tour'
import { aboutTime, cancelPack, clearClips, downloadPack, makeAll, refreshPack, removePack, setMakeAhead, stopMaking, useAllTours, useClipUsage, usePack, type MakerStatus } from '../kokoro'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { describeActivity } from './activity'
import { STICKY_COLORS } from '../cards/CardShell'
import type { CaptionColor } from '../api'
import { Tip } from '../components/Tip'

const CAPTION_COLORS: { value: CaptionColor; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'green', label: 'Green' },
  { value: 'pink', label: 'Pink' },
  { value: 'blue', label: 'Blue' },
]
import { placeOf } from '../components/Viewer'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { computer, linux, mac, mod, shortcut, system } from '../platform'
import { InViewList } from './InView'
import { PhonePanel } from './PhonePanel'
import { usePhone } from '../lib/phone'

const THEMES = [
  { value: 'system', label: `Like ${system}` },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const GAPS = [
  { value: 12, label: 'Tight' },
  { value: 24, label: 'Normal' },
  { value: 40, label: 'Roomy' },
]

type Section = 'board' | 'voice' | 'tasks' | 'notes' | 'claude' | 'agents' | 'activity' | 'extras' | 'storage' | 'updates' | 'privacy'

/** One setting: its name (and a short line under it) on the left, the control on the right. */
function Row({ name, hint, children }: { name: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="settings-row flex items-center justify-between gap-6">
      <div className="min-w-0">
        <div className="text-[13.5px]">{name}</div>
        {hint && <div className="mt-0.5 text-[12.5px] [overflow-wrap:anywhere] text-muted-foreground">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

/** Settings that go together, in a panel of their own, with a small title over it. */
function Group({ title, hint, children }: { title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-2">
      <div className="px-1">
        <h4 className="text-[12px] font-medium tracking-wide text-muted-foreground uppercase">{title}</h4>
        {hint && <p className="mt-0.5 text-[12.5px] text-muted-foreground">{hint}</p>}
      </div>
      <div className="settings-group">{children}</div>
    </div>
  )
}

// (On, when it's the one chosen, is green: which way a switch is set has to be plain at a glance, light theme too)
function OnOff({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={on ? 'on' : 'off'} onValueChange={v => v && onChange(v === 'on')}>
      <ToggleGroupItem value="on" className="onoff-on px-3">
        On
      </ToggleGroupItem>
      <ToggleGroupItem value="off" className="px-3">
        Off
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

// Claude's tours: whether its words are spoken, how fast, and in which voice (on this computer). The voice picked here
// is the one every tour starts with; a tour's own panel changes the same choice. A tour you make to present is never
// spoken.
const TOUR_SPEEDS = [
  { value: 0.9, label: 'Slower' },
  { value: 1, label: 'Normal' },
  { value: 1.3, label: 'Faster' },
]
function TourVoiceRows() {
  const prefs = useVoicePrefs()
  return (
    <>
      <Row name="Tours speak" hint="Tours read their words aloud (M in a tour). Walk-throughs read aloud with R">
        <OnOff on={prefs.on} onChange={on => setVoicePrefs({ on })} />
      </Row>
      <TourVoicePick />
      <Row name="Tour speed" hint="How fast the words are read">
        <ToggleGroup type="single" variant="outline" size="sm" value={String(prefs.rate)} onValueChange={v => v && setVoicePrefs({ rate: Number(v) })}>
          {TOUR_SPEEDS.map(s => (
            <ToggleGroupItem key={s.value} value={String(s.value)} className="px-3">
              {s.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
    </>
  )
}

const AUTO_VOICE = 'auto'
/** The voice tours speak in: the best on this computer, or one picked (online ones send the words to their maker). */
function TourVoicePick() {
  const prefs = useVoicePrefs()
  const voices = useVoices()
  const pack = usePack()
  const speaker = useSpeaker()
  const [trying, setTrying] = useState(false)
  const stopTry = useRef<() => void>(() => {})
  useEffect(() => () => stopTry.current(), [])
  const { here, online } = voiceChoices(voices)
  const packVoices = pack?.state === 'ready' ? pack.voices : []
  if (!packVoices.length && (!canSpeak() || !voices.length)) return null
  const k = kokoroVoiceOf(prefs.voice)
  const picked = k && packVoices.some(v => v.id === k) ? prefs.voice! : prefs.voice && voices.some(v => v.voiceURI === prefs.voice) ? prefs.voice : AUTO_VOICE
  const tryIt = () => {
    stopTry.current()
    if (!speaker) return
    setTrying(true)
    const end = () => setTrying(false)
    stopTry.current = speaker.say(['This is how your tours will sound.'], 0, prefs.rate, { sentence: () => {}, done: end, failed: end })
  }
  const hint = online.some(v => v.voiceURI === picked)
    ? `Online: the words are sent to ${voiceMaker(online[0])} to be spoken`
    : speaker?.kokoro
      ? 'A natural voice, made on this computer: the words stay here'
      : 'The voice every tour starts with'
  return (
    <Row name="Tour voice" hint={hint}>
      <div className="flex items-center gap-2">
        <Select value={picked} onValueChange={v => setVoicePrefs({ voice: v === AUTO_VOICE ? undefined : v })}>
          <SelectTrigger size="sm" className="w-[230px]" aria-label="Tour voice">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO_VOICE}>{packVoices.length ? `Auto (natural: ${packVoices[0].name})` : `The best on this ${computer}`}</SelectItem>
            {!!packVoices.length && (
              <SelectGroup>
                <SelectLabel>Natural voices</SelectLabel>
                {packVoices.map(v => (
                  <SelectItem key={v.id} value={KOKORO + v.id}>
                    {v.name} ({v.accent})
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {!!here.length && (
              <SelectGroup>
                <SelectLabel>{packVoices.length ? 'System voices' : `On this ${computer}`}</SelectLabel>
                {here.map(v => (
                  <SelectItem key={v.voiceURI} value={v.voiceURI}>
                    {voiceName(v)}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {!!online.length && (
              <SelectGroup>
                <SelectLabel>Online ({voiceMaker(online[0])})</SelectLabel>
                {online.map(v => (
                  <SelectItem key={v.voiceURI} value={v.voiceURI}>
                    {voiceName(v)}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>
        <Button variant="outline" size="sm" className="w-[72px]" disabled={!speaker} onClick={tryIt}>
          {trying ? 'Playing…' : 'Try it'}
        </Button>
      </div>
    </Row>
  )
}

export function SettingsDialog() {
  const board = useBoard()
  const [cfg, setCfg] = useState<Config | null>(null)
  const [usage, setUsage] = useState<TelemetryStatus | null>(null)
  const [upd, setUpd] = useState<UpdateStatus | null>(null)
  const [section, setSection] = useState<Section>('board')
  // opened at a section from elsewhere (the empty Outputs panel points to Claude Code)
  useEffect(() => onEvent('settings-section', (d: { section?: Section }) => d.section && setSection(d.section === 'agents' ? 'claude' : d.section)), [])
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null)

  // loaded together (at start, and again on each opening), drawn once all three are here
  // (a late answer never overwrites a newer load, or a config just saved)
  const loadSeq = useRef(0)
  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const [c, u, up] = await Promise.all([
      get<Config>('/api/config'),
      get<TelemetryStatus>('/api/telemetry').catch(() => null),
      get<UpdateStatus>('/api/update').catch(() => null),
    ])
    if (seq !== loadSeq.current) return
    setCfg(c)
    setUsage(u)
    setUpd(up)
  }, [])
  useEffect(() => {
    load().catch(() => {})
  }, [load])
  useEffect(() => {
    if (!board.settingsOpen) return
    setMsg(null)
    load().catch(() => {})
  }, [board.settingsOpen, load])

  const save = async (patch: Record<string, unknown>, done: string) => {
    try {
      const saved = await post<Config>('/api/config', patch)
      loadSeq.current++
      setCfg(saved)
      board.reloadPrefs()
      setMsg({ t: done })
    } catch (e: any) {
      setMsg({ t: e.message, bad: true })
    }
  }

  const sections: { id: Section; label: string; icon: LucideIcon; dot?: boolean }[] = [
    { id: 'board', label: 'Board', icon: LayoutDashboard },
    { id: 'voice', label: 'Voice', icon: AudioLines },
    { id: 'tasks', label: 'Tasks', icon: ListChecks },
    { id: 'notes', label: 'Notes', icon: NotebookPen },
    { id: 'claude', label: 'Agents', icon: Bot },
    { id: 'activity', label: 'Activity', icon: Activity },
    { id: 'extras', label: 'Add-ons', icon: Blocks },
    { id: 'storage', label: 'Storage', icon: HardDrive },
    { id: 'updates', label: 'Updates', icon: Download, dot: !!upd?.available },
    ...(usage?.available ? [{ id: 'privacy' as Section, label: 'Privacy', icon: Shield }] : []),
  ]

  // (boards on the phone and the cloud space are on the user's own server too: said, rather than claimed otherwise)
  const { phone } = usePhone()
  const stays = `Everything stays on this ${computer}${board.spaces.some(s => s.phone || s.cloud) || phone?.boards.some(b => b.there) ? ' and your own server' : ''}.`

  return (
    <Dialog open={board.settingsOpen} onOpenChange={board.setSettingsOpen}>
      <DialogContent showCloseButton={false} className="glass-panel settings flex h-[min(680px,calc(100vh-48px))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(880px,calc(100vw-48px))]">
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">{stays}</DialogDescription>
        <div className="flex min-h-0 flex-1">
          <nav className="settings-nav" aria-label="Settings">
            <p className="px-3 pt-1 pb-4 text-[16px] font-medium">Settings</p>
            {sections.map(x => (
              <button
                key={x.id}
                type="button"
                aria-current={section === x.id ? 'page' : undefined}
                className={cn('settings-tab', section === x.id && 'is-on')}
                onClick={() => {
                  setSection(x.id)
                  setMsg(null)
                }}
              >
                <x.icon className="size-4 shrink-0" strokeWidth={1.75} />
                {x.label}
                {x.dot && <span className="ml-auto size-1.5 rounded-full bg-sky-400" aria-label="Update available" />}
              </button>
            ))}
            <span className="flex-1" />
            <p className="flex items-center gap-1.5 px-3 text-[11.5px] text-muted-foreground">
              Cockpit {cfg?.version}
              <Tip label="Cockpit is in beta: it works day to day, and it's still changing fast"><span className="rounded-full bg-amber-400/20 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">Beta</span></Tip>
            </p>
          </nav>
          <div className="relative flex min-w-0 flex-1 flex-col">
            <button
              type="button"
              aria-label="Close"
              className="absolute top-3 right-3 grid size-7 place-items-center rounded-md text-muted-foreground transition-[background-color,color] duration-150 hover:bg-ink/[0.08] hover:text-foreground"
              onClick={() => board.setSettingsOpen(false)}
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
            <div className="min-h-0 flex-1 overflow-y-auto px-8 pt-7 pb-6">
              {!cfg ? null : section === 'board' ? (
                <BoardSection cfg={cfg} save={save} />
              ) : section === 'voice' ? (
                <VoiceSection />
              ) : section === 'tasks' ? (
                <TasksSection cfg={cfg} save={save} setMsg={setMsg} />
              ) : section === 'notes' ? (
                <NotesSection cfg={cfg} save={save} />
              ) : section === 'claude' ? (
                <ClaudeSection cfg={cfg} save={save} />
              ) : section === 'activity' ? (
                <ActivitySection />
              ) : section === 'extras' ? (
                <ExtrasSection cfg={cfg} save={save} />
              ) : section === 'storage' ? (
                <StorageSection setMsg={setMsg} cfg={cfg} save={save} />
              ) : section === 'updates' ? (
                <Updates st={upd} setSt={setUpd} />
              ) : (
                <PrivacySection usage={usage} setUsage={setUsage} setMsg={setMsg} />
              )}
            </div>
            <div className="flex min-h-14 items-center gap-2 border-t border-ink/[0.06] px-5 py-2">
              <p className={cn('min-w-0 flex-1 truncate text-[12.5px]', msg?.bad ? 'text-destructive' : 'text-muted-foreground')} aria-live="polite">
                {msg?.t || stays}
              </p>
              <Button
                size="sm"
                variant="ghost"
                className="gap-1.5"
                onClick={() => {
                  board.setSettingsOpen(false)
                  board.openChangelog()
                }}
              >
                <Sparkles className="size-3.5" strokeWidth={1.75} />
                What's new
              </Button>
              <Button size="sm" variant="ghost" className="gap-1.5" onClick={board.sendFeedback}>
                <MessageSquare className="size-3.5" strokeWidth={1.75} />
                Send feedback
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

type Save = (patch: Record<string, unknown>, done: string) => Promise<void>
type SetMsg = (m: { t: string; bad?: boolean } | null) => void

function Heading({ children, hint }: { children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="mb-3 pr-8">
      <h3 className="text-[17px] font-medium">{children}</h3>
      {hint && <p className="mt-0.5 text-[13px] text-muted-foreground">{hint}</p>}
    </div>
  )
}

function BoardSection({ cfg, save }: { cfg: Config; save: Save }) {
  return (
    <section className="grid gap-6">
      <Heading>Board</Heading>
      <Group title="Look">
      <Row name="Theme">
        <ToggleGroup type="single" variant="outline" size="sm" value={cfg.theme ?? 'system'} onValueChange={v => v && save({ theme: v }, 'Saved.')}>
          {THEMES.map(t => (
            <ToggleGroupItem key={t.value} value={t.value} className="px-3">
              {t.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row name="New sticky notes" hint="Each note can still get its own colour">
        <div className="flex gap-2" role="radiogroup" aria-label="New sticky notes">
          {STICKY_COLORS.map(c => (
            <Tip label={c.label} key={c.value}><button
              type="button"
              role="radio"
              aria-checked={cfg.stickyColor === c.value}
              aria-label={c.label}
              className={cn('sticky-swatch', `paper-${c.value}`, cfg.stickyColor === c.value && 'is-on')}
              onClick={() => save({ stickyColor: c.value }, `New sticky notes are ${c.label.toLowerCase()}.`)}
            /></Tip>
          ))}
        </div>
      </Row>
      <Row name="Captions" hint="The words above a card. Auto is white on a dark board, black on a light one">
        <div className="flex gap-2" role="radiogroup" aria-label="Captions">
          {CAPTION_COLORS.map(c => (
            <Tip label={c.label} key={c.value}><button
              type="button"
              role="radio"
              aria-checked={(cfg.captionColor ?? 'auto') === c.value}
              aria-label={c.label}
              data-caption-swatch={c.value}
              className={cn('sticky-swatch caption-swatch', (cfg.captionColor ?? 'auto') === c.value && 'is-on')}
              onClick={() => save({ captionColor: c.value }, `Captions are ${c.label.toLowerCase()}.`)}
            /></Tip>
          ))}
        </div>
      </Row>
      <Row name="Space between cards" hint={`When you tidy (${shortcut('Ctrl+Alt+T')})`}>
        <ToggleGroup type="single" variant="outline" size="sm" value={String(cfg.tidyGap ?? 24)} onValueChange={v => v && save({ tidyGap: Number(v) }, 'Saved.')}>
          {GAPS.map(g => (
            <ToggleGroupItem key={g.value} value={String(g.value)} className="px-3">
              {g.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      </Group>
      <Group title="Working">
      <Row name="Open notes in" hint={'For "Open in…" on notes and text files'}>
        <ToggleGroup type="single" variant="outline" size="sm" value={cfg.editor ?? 'notepad'} onValueChange={v => v && save({ editor: v }, 'Saved.')}>
          {EDITORS.map(ed => (
            <ToggleGroupItem key={ed.value} value={ed.value} className="px-3">
              {ed.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row name="Single-letter shortcuts" hint={`N, L, T… Off keeps only the ${mod} ones`}>
        <OnOff on={cfg.singleKeys !== false} onChange={on => save({ singleKeys: on }, on ? 'Single-letter shortcuts on.' : 'Single-letter shortcuts off.')} />
      </Row>
      <Row name="Tips" hint="Now and then a short one in the top right, each shown once">
        <OnOff on={cfg.tips !== false} onChange={on => save({ tips: on }, on ? 'Tips on.' : 'Tips off.')} />
      </Row>
      </Group>
    </section>
  )
}

/** Voice: how tours speak, and the natural voices (Kokoro, made on this computer), which nobody has
 *  unless they download it here, and which comes off again with Remove. */
function VoiceSection() {
  return (
    <section className="grid gap-6">
      <Heading hint="Tours, and walk-throughs of highlights, can be read aloud.">Voice</Heading>
      <Group title="Tours">
        <TourVoiceRows />
      </Group>
      <Group title="Natural voices">
        <VoicePack />
      </Group>
    </section>
  )
}

const mb = (n: number) => `${Math.max(0, Math.round(n / 1e5) / 10)}`
/** What Cockpit's Kokoro is doing, under the voice pack: making tour audio (how many sentences wait), or why it won't. */
function Maker({ m }: { m: MakerStatus }) {
  if (m.state === 'failed') return <p className="mt-1 text-[12.5px] text-destructive">{m.error ?? "The natural voice won't start on this computer"}. Tours use the system's voice; removing the natural voices and getting them again may help.</p>
  if (!m.queued) return null
  return (
    <p className="mt-1 text-[12.5px] text-muted-foreground" aria-live="polite">
      {m.state === 'starting' ? 'Loading the natural voice to make tour audio…' : `Making tour audio: ${m.queued} sentence${m.queued === 1 ? '' : 's'} to go.`} It takes about 1 GB of memory while it works, and gives it back a minute after.{' '}
      <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => void stopMaking()}>
        Stop
      </button>
    </p>
  )
}
/** The voice pack's download, built like the app's update: progress as it comes, Cancel (what came is kept, and the
 *  next Download carries on from there), tried again by itself when the connection drops, each file checked. */
function VoicePack() {
  const pack = usePack()
  const prefs = useVoicePrefs()
  const clips = useClipUsage()
  const [busy, setBusy] = useState('')
  const [sure, setSure] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    void refreshPack()
  }, [])
  // (while it's there: what its maker is doing, every few seconds)
  useEffect(() => {
    if (pack?.state !== 'ready') return
    const t = window.setInterval(() => void refreshPack(), 4000)
    return () => clearInterval(t)
  }, [pack?.state])
  // just downloaded: tours speak in the pack's voice from now on (the voice can still be changed above), the one of its
  // voices picked before if there is one. A newer copy that came by itself changes nothing that was picked.
  const was = useRef(pack?.state)
  const renewed = useRef(false)
  useEffect(() => {
    if (pack && pack.state !== 'ready') renewed.current = !!pack.older
    if (was.current === 'downloading' && pack?.state === 'ready' && pack.voices[0] && !renewed.current)
      setVoicePrefs({ on: true, ...(pack.voices.some(v => KOKORO + v.id === prefs.voice) ? {} : { voice: KOKORO + pack.voices[0].id }) })
    was.current = pack?.state
  }, [pack?.state]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!pack) return <div className="settings-row text-[12.5px] text-muted-foreground">Asking Cockpit about the natural voices…</div>
  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what)
    setError('')
    try {
      await fn()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy('')
      setSure(false)
    }
  }
  const total = mb(pack.size)
  const partial = pack.state !== 'ready' && pack.state !== 'downloading' && pack.onDisk > 0
  const p = pack.progress
  const pct = p?.total ? Math.min(100, (p.received / p.total) * 100) : 0
  // which of its voices tours speak in (no voice picked: Auto, which is the pack's first), or none: another is picked
  const inUse = pack.state === 'ready' ? (prefs.voice ? pack.voices.find(v => v.id === kokoroVoiceOf(prefs.voice)) : pack.voices[0]) : undefined
  const getting = pack.state === 'downloading' || (!!pack.older && pack.state === 'none')
  return (
    <>
      <div className="settings-row grid gap-3">
        <div>
          <p className="text-[14px] font-medium">
            {pack.state === 'ready' ? 'Natural voices are on this computer' : getting ? (pack.older ? 'Getting the new natural voices…' : 'Getting the natural voices…') : 'Natural voices'}
          </p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {pack.supported === false
              ? "The natural voices have no engine for this computer's processor, so tours use the system's voices here."
              : pack.state === 'ready'
                ? `${pack.voices.length} English voices (US and UK), ${total} MB, made on this computer: the words never leave it. Cockpit makes a tour's audio when you ask (on the tour card, or Make all below) and carries on with this window closed.`
                : pack.older
                  ? `Cockpit is getting a newer, faster copy by itself (${total} MB in all; the voices you have aren't fetched again). Tours use the system's voice until it's done.`
                  : `${pack.voices.length} English voices (US and UK) that sound like a person, far less robotic than the system's. One download of ${total} MB. They're made on this computer, so the words never leave it. Remove them any time.`}
          </p>
          {pack.state === 'ready' && pack.maker && <Maker m={pack.maker} />}
          {pack.state === 'ready' && (
            <p className="mt-1.5 text-[12.5px]">
              {inUse ? (
                <>
                  Tours speak in <b>{inUse.name}</b>. Pick another under Tour voice above, or from a tour card's menu.
                </>
              ) : (
                'Tours use a system voice now.'
              )}
            </p>
          )}
          {pack.state === 'failed' && <p className="mt-1 text-[12.5px] text-destructive">{pack.error}. What came is kept: Try again carries on from there.</p>}
          {error && <p className="mt-1 text-[12.5px] text-destructive">{error}</p>}
        </div>
        {pack.state === 'downloading' && p && (
          <div className="grid gap-1.5" aria-live="polite">
            <div className="voice-progress" role="progressbar" aria-label="Natural voices download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
              <span style={{ width: `${pct}%` }} />
            </div>
            <p className="text-[12px] text-muted-foreground tabular-nums">
              {mb(p.received)} of {mb(p.total)} MB{p.attempt > 1 ? ` · connection dropped, trying again (try ${p.attempt})` : ''}
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {pack.state === 'downloading' ? (
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => act('cancel', cancelPack)}>
              Cancel
            </Button>
          ) : pack.supported === false ? null : pack.state !== 'ready' ? (
            <Button size="sm" disabled={!!busy} onClick={() => act('download', downloadPack)}>
              {pack.state === 'failed' ? 'Try again' : pack.older ? 'Get them now' : partial ? `Carry on (${mb(pack.onDisk)} of ${total} MB here)` : `Get natural voices (${total} MB)`}
            </Button>
          ) : !inUse && pack.voices[0] ? (
            <Button size="sm" disabled={!!busy} onClick={() => setVoicePrefs({ voice: KOKORO + pack.voices[0].id, on: true })}>
              Use them for tours
            </Button>
          ) : null}
          {(pack.state === 'ready' || partial) &&
            pack.state !== 'downloading' &&
            (sure ? (
              <>
                <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => act('remove', removePack)}>
                  {busy === 'remove' ? 'Removing…' : `Remove ${mb(pack.onDisk)} MB`}
                </Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setSure(false)}>
                  Keep them
                </Button>
                <span className="text-[12px] text-muted-foreground">Tours go back to the system's voice; the tour audio goes too.</span>
              </>
            ) : (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setSure(true)}>
                {pack.state === 'ready' || pack.older ? 'Remove the natural voices' : 'Remove what came'}
              </Button>
            ))}
        </div>
      </div>
      {pack.state === 'ready' && <AllTours />}
      {(pack.state === 'ready' || !!clips?.clips) && clips && (
        <Row name="Audio kept" hint={clips.clips ? `${mb(clips.bytes)} MB, ${clips.clips} sentence${clips.clips === 1 ? '' : 's'}. Kept up to ${Math.round(clips.cap / 1048576)} MB: past that, and after 60 days unplayed, the oldest go` : 'Nothing made yet'}>
          <Button size="sm" variant="outline" disabled={!clips.clips || !!busy} onClick={() => act('clear', clearClips)}>
            Clear
          </Button>
        </Row>
      )}
    </>
  )
}

/** Every Claude tour on every board: how many are ready in the natural voice, Make all now, and whether Cockpit makes
 *  them by itself as they come (off unless turned on: it takes about 1 GB of memory while it works). */
function AllTours() {
  const all = useAllTours()
  const [busy, setBusy] = useState(false)
  if (!all) return null
  if (!all.voice) return null
  const making = all.queued > 0
  const what = !all.tours
    ? 'No tours on your boards yet'
    : all.ready === all.tours
      ? `All ${all.tours} tour${all.tours === 1 ? '' : 's'} ready to play`
      : `${all.ready} of ${all.tours} tours ready. ${making ? `Making the rest: ${all.sentences} sentence${all.sentences === 1 ? '' : 's'}, ${aboutTime(all.left)} more` : `${all.sentences} sentence${all.sentences === 1 ? '' : 's'} to make, ${aboutTime(all.left)}`}`
  return (
    <>
      <Row name="Tours' audio" hint={what}>
        <Button size="sm" variant="outline" disabled={busy || !all.sentences || all.queued >= all.sentences} onClick={() => (setBusy(true), void makeAll().finally(() => setBusy(false)))}>
          {making && all.queued >= all.sentences ? 'Making…' : 'Make all now'}
        </Button>
      </Row>
      <Row name="Make tour audio ahead" hint="Every tour an agent makes, on every board, is made into audio by itself as it comes, so it plays at once. Off: only when you ask. It takes about 1 GB of memory while it works">
        <OnOff on={all.ahead} onChange={on => void setMakeAhead(on)} />
      </Row>
    </>
  )
}

/** Extras: special things that stay out of the way until turned on here (each adds its shortcut, its entry in the
 * + box and what Claude can do with it only then). */
const EXTRAS: { id: keyof NonNullable<Config['extras']>; name: string; icon: LucideIcon; about: string; how: string }[] = [
  {
    id: 'dictionary',
    name: 'Dictionary',
    icon: BookA,
    about: `Meanings, examples, pronunciation, and words that mean the same or the opposite. 128,000 English words kept on this ${computer}, so it works without the internet.`,
    how: `Press D, or select a word anywhere (in a note, a page, a card) and press ${shortcut('Ctrl+D')} to see it right there.`,
  },
  {
    id: 'tables',
    name: 'Tables',
    icon: Table2,
    about: 'A small grid on the board: type in cells, paste from Excel, copy it back out. Each table is a .csv file in your notes folder, so it opens in Excel too.',
    how: 'Add one from the + box ("Table"). Claude can make one for you, fill it in and read it.',
  },
  {
    id: 'journal',
    name: 'Journal',
    icon: NotebookPen,
    about: 'One page a day for what you did and thought. The card always shows today; earlier days are a click back. Each page is a plain text file in your notes folder.',
    how: "Press J. A thought typed in the + box goes into today's page, and Claude can add a line to it.",
  },
  {
    id: 'cloud',
    name: 'Cloud space',
    icon: Cloud,
    about: 'One space whose cards are kept on your VPS too (in Kokoro), so a Claude session there can work on them with you. Its notes and tables stay files here as well; the other spaces never leave this ' + computer + '.',
    how: 'Connect it below, then make it from the space menu at the top left (New cloud space). It syncs while you have it open.',
  },
  {
    id: 'outputs',
    name: 'Outputs',
    icon: Inbox,
    about: 'A list of what your Claude Code chats made (files, pages, links), each chat\'s after every turn, with a dot when something new comes in.',
    how: 'Press O, or the Outputs button on the dock. Drag one onto the board to keep it there.',
  },
  {
    id: 'inView',
    name: 'Always in view',
    icon: Quote,
    about: 'A small card in the top right of every board that goes round the thoughts you want to keep seeing and your open tasks, one at a time. It shows for a few seconds, then folds to a mark in the corner: rest the pointer on the mark to bring it back. It hides in Focus and full screen.',
    how: 'Add, change or remove thoughts below or with the pencil on the card, or right-click a sticky note: Keep in view. Done on a task ticks it off; the eye hides it for an hour.',
  },
  {
    id: 'trackers',
    name: 'Trackers',
    icon: ListChecks,
    about: "A tracker card shows a project's to-dos, checks and decisions that its Claude chats keep (from the tracker mod), with what's waiting on you first.",
    how: `Put one on the board from ${shortcut('Ctrl+K')} ("Tracker: …"). A tracker a chat works in is listed below by itself.`,
  },
]

function ExtrasSection({ cfg, save }: { cfg: Config; save: Save }) {
  const on = cfg.extras || { dictionary: false, tables: true, journal: false, cloud: false, trackers: false, outputs: false, inView: false }
  // the cloud space and boards on the phone need a server of your own: out of sight unless one is used already, or asked
  // for at the bottom (the cloud space turned off stays here to turn back on: it used to hide behind that link)
  const [asked, setAsked] = useState(false)
  const hasCloud = useBoard().spaces.some(s => s.cloud)
  const { phone, reload } = usePhone()
  const server = asked || !!on.cloud || hasCloud || !!phone
  // (let go of the server: the panel stays for another one, until Settings is closed)
  useEffect(() => {
    if (phone) setAsked(true)
  }, [phone])
  return (
    <section className="grid gap-3">
      <Heading hint="Things you can add to Cockpit. Each is off until you turn it on.">Add-ons</Heading>
      {EXTRAS.filter(x => x.id !== 'cloud' || server).map(x => (
        <div key={x.id} className={cn('extra-row', on[x.id] && 'is-on')}>
          <span className="extra-icon">
            <x.icon className="size-[18px]" strokeWidth={1.75} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13.5px] font-medium">{x.name}</span>
              <OnOff on={!!on[x.id]} onChange={v => save({ extras: { [x.id]: v } }, `${x.name} ${v ? 'on' : 'off'}.`)} />
            </div>
            <p className="mt-1 text-[12.5px] text-muted-foreground">{x.about}</p>
            <p className="mt-1.5 text-[12.5px]">{x.how}</p>
            {x.id === 'cloud' && on.cloud && <CloudConnect />}
            {x.id === 'cloud' && !on.cloud && hasCloud && <p className="mt-1.5 text-[12.5px] text-muted-foreground">Off: your cloud space and its cards stay on the board, and its syncing waits. Turned on again, it syncs what changed on either side.</p>}
            {x.id === 'trackers' && on.trackers && <TrackerList cfg={cfg} save={save} />}
            {x.id === 'inView' && on.inView && (
              <div className="mt-3 rounded-lg bg-ink/[0.04] p-3">
                <InViewList />
              </div>
            )}
          </div>
        </div>
      ))}
      {server ? (
        <PhonePanel phone={phone} reload={reload} />
      ) : (
        <button type="button" className="justify-self-start text-[12.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setAsked(true)}>
          Have a server of your own? Show what it can do
        </button>
      )}
      <p className="text-[11.5px] text-muted-foreground">
        The dictionary's words come from Open English WordNet (CC BY 4.0) and the CMU Pronouncing Dictionary.
      </p>
    </section>
  )
}

/**
 * The cloud space's connection: the VPS (user@host). Connect tries it at once and says here how it went (a toast would
 * be gone before it's read). The key is shown only when the VPS doesn't let Cockpit in yet, with what to do with it.
 */
type CloudStatus = { host: string; publicKey: string; keyLine: string; lastSync: number; error: string; check?: { ok: boolean; cards?: number; error?: string; refused?: boolean } }
function CloudConnect() {
  const board = useBoard()
  const st = useData(() => get<CloudStatus>('/api/cloud'), [])
  const [host, setHost] = useState('')
  const [busy, setBusy] = useState(false)
  const [got, setGot] = useState<CloudStatus | null>(null)
  const [bad, setBad] = useState('')
  const s = got ?? st.data
  const run = async (path: string, body: object) => {
    setBusy(true)
    setBad('')
    try {
      setGot(await post<CloudStatus>(path, body))
      setHost('')
    } catch (e: any) {
      setBad(e.message)
    } finally {
      setBusy(false)
    }
  }
  const check = s?.check
  const error = bad || (check ? (check.ok ? '' : check.error) : s?.error) || ''
  const refused = check ? !!check.refused : /permission denied|publickey/i.test(error)
  return (
    <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-lg bg-ink/[0.04] p-3">
      <div className="flex min-w-0 gap-2">
        <input
          className="h-8 min-w-0 flex-1 rounded-md bg-ink/[0.05] px-2.5 text-[13px] outline-none focus:ring-2 focus:ring-ring"
          placeholder={s?.host || 'user@host of your VPS'}
          value={host}
          onChange={e => setHost(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && host.trim() && !busy && run('/api/cloud/setup', { host })}
          aria-label="Your VPS, as user@host"
          spellCheck={false}
        />
        <Button size="sm" onClick={() => run('/api/cloud/setup', { host })} disabled={!host.trim() || busy}>
          {busy && host.trim() ? 'Connecting…' : s?.host ? 'Change' : 'Connect'}
        </Button>
        {s?.host && !host.trim() && (
          <Button size="sm" variant="secondary" onClick={() => run('/api/cloud/check', {})} disabled={busy}>
            {busy ? 'Testing…' : 'Test'}
          </Button>
        )}
      </div>
      {s?.host && !error && (
        <p className="text-[12.5px] text-muted-foreground">
          <span className="text-emerald-500">●</span> Connected to {s.host}.{' '}
          {check?.ok ? `The cloud space there has ${check.cards === 1 ? '1 card' : `${check.cards} cards`}.` : s.lastSync ? `Last synced ${ago(new Date(s.lastSync).toISOString())}.` : ''}{' '}
          {board.spaces.some(x => x.cloud) ? '' : 'Make the cloud space from the space menu (New cloud space).'}
        </p>
      )}
      {error && !refused && <p className="text-[12.5px] break-words text-destructive">{error}</p>}
      {refused && s?.keyLine && (
        <div className="grid min-w-0 gap-1.5">
          <p className="text-[12.5px]">
            The VPS doesn't let Cockpit in yet. Add this line to <code>~/.ssh/authorized_keys</code> there (or ask the VPS session to), then Test. It lets Cockpit run the cloud space's gate and nothing else.
          </p>
          <code className="block max-h-24 overflow-y-auto rounded bg-ink/[0.05] px-2 py-1.5 text-[11px] break-all whitespace-pre-wrap">{s.keyLine}</code>
          <div>
            <Button size="sm" variant="secondary" onClick={() => board.copy(s.keyLine, 'Copied the line for the VPS')}>
              Copy the line
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
function TasksSection({ cfg, save, setMsg }: { cfg: Config; save: Save; setMsg: SetMsg }) {
  const [token, setToken] = useState('')
  const [replacing, setReplacing] = useState(false)
  return (
    <section className="grid gap-3">
      <Heading hint={`The Today card (T) keeps a simple list on this ${computer}. Use Todoist? Connect it to see your Todoist tasks there instead. It's optional.`}>Tasks</Heading>
      {cfg.hasTodoistToken && !replacing ? (
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-2 text-[13.5px]">
            <span className="size-2 rounded-full bg-emerald-400" /> Todoist connected
          </span>
          <span className="flex-1" />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={async () => {
              const r = await get<TodoState>('/api/todoist?force=1')
              setMsg(r.error ? { t: r.error, bad: true } : { t: `Todoist works: ${r.tasks.length} due today or overdue.` })
            }}
          >
            Test
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setReplacing(true)}>
            Replace token
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => save({ todoistToken: '' }, `Todoist disconnected: Today uses the list on this ${computer}.`)}>
            Disconnect
          </Button>
        </div>
      ) : (
        <>
          <h4 className="text-[13.5px] font-medium">Connect Todoist</h4>
          <ol className="todoist-steps">
            <li>
              Open{' '}
              <a className="underline underline-offset-4" href="https://app.todoist.com/app/settings/integrations/developer" target="_blank" rel="noopener noreferrer">
                Todoist's Developer settings
              </a>{' '}
              (sign in if it asks).
            </li>
            <li>Under API token, press Copy API token.</li>
            <li>Paste it below and press Connect.</li>
          </ol>
          <p className="text-[12px] text-muted-foreground">The token stays on this {computer} and is only sent to Todoist.</p>
          <form
            className="flex gap-2"
            onSubmit={async e => {
              e.preventDefault()
              if (token.trim()) await save({ todoistToken: token.trim() }, 'Todoist connected.')
              setToken('')
              setReplacing(false)
            }}
          >
            <Input type="password" autoComplete="off" placeholder="Paste your Todoist API token" value={token} onChange={e => setToken(e.target.value)} />
            <Button disabled={!token.trim()}>Connect</Button>
            {replacing && (
              <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            )}
          </form>
        </>
      )}
    </section>
  )
}

function NotesSection({ cfg, save }: { cfg: Config; save: Save }) {
  const [notesDir, setNotesDir] = useState(cfg.notesDir)
  useEffect(() => setNotesDir(cfg.notesDir), [cfg.notesDir]) // (chosen with Browse, or changed in another window)
  const [typing, setTyping] = useState(false)
  const choose = async () => {
    try {
      const r = await post<{ path?: string; busy?: boolean }>('/api/chats/folder', { at: cfg.notesDir, title: 'The folder for your notes' })
      if (r.path && r.path !== cfg.notesDir) await save({ notesDir: r.path }, `Your notes are kept in ${r.path}`)
    } catch {
      // no folder dialog on this system (a Linux without zenity): type it instead
      setTyping(true)
    }
  }
  return (
    <section className="grid gap-3">
      <Heading hint="Sticky notes, the journal, tables and pages are kept as plain text files in this folder, so you can open them in any app.">Notes</Heading>
      <Row name="Kept in" hint={cfg.notesDir}>
        <Button size="sm" variant="secondary" onClick={choose}>
          Choose folder…
        </Button>
      </Row>
      {!typing ? (
        <button type="button" className="justify-self-start text-[12.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setTyping(true)}>
          Type the path instead
        </button>
      ) : (
      <form
        className="flex gap-2"
        onSubmit={e => {
          e.preventDefault()
          save({ notesDir }, 'Notes folder saved.')
        }}
      >
        <Input value={notesDir} onChange={e => setNotesDir(e.target.value)} aria-label="Notes folder" />
        <Button variant="secondary" disabled={notesDir.trim() === cfg.notesDir}>
          Save
        </Button>
      </form>
      )}
    </section>
  )
}

/** Claude Code: Outputs come by themselves; trackers too, once a chat works in a folder that has one. */
/**
 * Claude, all in one place (it was two tabs, Claude Code and Agents, which read as two things): connecting it, what it
 * may see on the board, and the chat first; other agents and the finer settings folded away under their own headings.
 */
function ClaudeSection({ cfg, save }: { cfg: Config; save: Save }) {
  const access = cfg.agentAccess ?? { 'claude-code': 'shared', other: 'shared' }
  return (
    <section className="grid grid-cols-1 gap-5">
      <Heading hint="Agents (Claude, Codex and others) work on your board with you and answer in the chat (the orb at the top left).">Agents</Heading>
      <ClaudeConnection />
      <div className="grid grid-cols-1 gap-2">
        <AccessRow id="claude-code" name="What Claude can see" access={access} save={save} />
        <p className="rounded-md bg-ink/[0.03] px-3 py-2.5 text-[12.5px] text-muted-foreground">
          What I share: the cards you select, cards you let agents see (right-click a card), the cards on a board agents can see, and cards an
          agent made. Nothing else is shown, whatever is set here.
        </p>
      </div>
      <ChatSettingsBlock cfg={cfg} save={save} />
      <Fold title="Other agents" hint={`Codex, Cursor, Gemini and others on this ${computer}`}>
        <ConnectAgents />
        <AccessRow id="other" name="What they can see" access={access} save={save} />
      </Fold>
    </section>
  )
}

/** The trackers listed (the Trackers extra, when on): each with its count, and Remove. */
function TrackerList({ cfg, save }: { cfg: Config; save: Save }) {
  const board = useBoard()
  const remove = async (t: Tracker) => {
    try {
      await post('/api/trackers/remove', { file: t.file })
      board.toast(`${t.name} is off the list`)
    } catch (e: any) {
      board.toast(e.message)
    }
  }
  return (
    <div className="mt-3 grid gap-2">
          {board.trackers.length > 0 ? (
            <ul className="grid">
              {board.trackers.map(t => (
                <li key={t.file} className="group/row flex items-center gap-3 border-b border-ink/[0.06] py-2 last:border-0">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px]">{t.name}</div>
                    <Tip label={t.file}><div className="truncate text-[12px] text-muted-foreground">
                      {t.ok ? `${t.open.length} open${t.counts.yours ? ` · ${t.counts.yours} for you` : ''}` : t.error} · {placeOf(t.file.replace(/[\\/]\.claude(?=[\\/][^\\/]*$)/, ''))}
                    </div></Tip>
                  </div>
                  <Button size="sm" variant="ghost" className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100" onClick={() => remove(t)}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-md bg-ink/[0.03] px-3 py-2.5 text-[13px] text-muted-foreground">None yet: a chat that uses a tracker adds it.</p>
          )}
      <Row name="Look for more trackers" hint="In Projects, Desktop and synced OneDrive folders">
        <OnOff on={cfg.scanTrackers} onChange={on => save({ scanTrackers: on }, on ? 'Looking for trackers in your folders.' : 'Only trackers your chats use are listed.')} />
      </Row>
    </div>
  )
}

/** A heading that opens what's under it: the less used settings, out of the way until wanted. */
function Fold({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="grid grid-cols-1 gap-3">
      <button type="button" className="settings-fold" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <ChevronRight className={cn('size-4 shrink-0 transition-transform', open && 'rotate-90')} strokeWidth={1.75} />
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-[13.5px] font-medium">{title}</span>
          <span className="block text-[12px] text-muted-foreground">{hint}</span>
        </span>
      </button>
      {open && <div className="grid grid-cols-1 gap-4 pl-6">{children}</div>}
    </div>
  )
}

const ACCESS_SAID: Record<AgentAccess, string> = {
  off: "can't see or use the board.",
  shared: 'sees only cards you select or let agents see, and the boards you let them see.',
  all: 'sees every card except private ones.',
}
function AccessRow({ id, name, access, save }: { id: AgentName; name: string; access: Record<AgentName, AgentAccess>; save: Save }) {
  const who = id === 'claude-code' ? 'Claude' : 'Other agents'
  return (
    <Row name={name}>
      <ToggleGroup type="single" variant="outline" size="sm" value={access[id]} onValueChange={v => v && save({ agentAccess: { [id]: v } }, `${who} ${ACCESS_SAID[v as AgentAccess]}`)}>
        {ACCESS.map(x => (
          <ToggleGroupItem key={x.value} value={x.value} className="px-3">
            {x.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Row>
  )
}

const ACCESS: { value: AgentAccess; label: string }[] = [
  { value: 'off', label: 'Nothing' },
  { value: 'shared', label: 'What I share' },
  { value: 'all', label: 'Everything' },
]
type Harness = { id: string; name: string; also?: string; file: string; installed: boolean; connected: 'yes' | 'no' | 'other'; problem?: string }

const harnessState = (h: Harness) =>
  h.problem ? h.problem : h.connected === 'yes' ? 'Connected' : h.connected === 'other' ? 'Connected to another copy of Cockpit' : 'Not connected'

/**
 * The agents on this computer and Cockpit's board tools in each: Claude Code (set up under Claude Code), then one row
 * per settings file the others keep (Codex's is read by the ChatGPT desktop app too, so it's one row naming both).
 * Agents that aren't installed are folded away; Connect all does the installed ones in one go.
 */
function ConnectAgents() {
  const board = useBoard()
  const [list, setList] = useState<Harness[] | null>(null)
  // (undefined until it's asked; null if it couldn't be: the list waits for both, so nothing jumps in above it)
  const [claude, setClaude] = useState<ClaudeLink | null | undefined>(undefined)
  const [busy, setBusy] = useState('')
  useEffect(() => {
    get<Harness[]>('/api/harnesses').then(setList, () => setList([]))
    get<ClaudeLink>('/api/claude-link').then(setClaude, () => setClaude(null))
  }, [])
  const act = async (h: Harness, how: 'connect' | 'disconnect') => {
    setBusy(h.id)
    try {
      const now = await post<Harness>(`/api/harnesses/${h.id}/${how}`, {})
      setList(l => (l || []).map(x => (x.id === h.id ? now : x)))
      board.toast(how === 'connect' ? `${h.name} has Cockpit's board tools. Restart it (or start a new chat) to use them.` : `Cockpit taken out of ${h.name}`)
    } catch (e: any) {
      board.toast(e.message)
    } finally {
      setBusy('')
    }
  }
  const connectClaude = async () => {
    setBusy('claude-code')
    try {
      const r = await post<ClaudeLink>('/api/claude-link/connect')
      setClaude(r)
      board.toast(r.problems?.length ? r.problems[0] : 'Connected. New Claude Code chats will use it (restart the ones open now).')
    } catch (e: any) {
      board.toast(e.message)
    } finally {
      setBusy('')
    }
  }
  if (!list || claude === undefined) return null
  const here = list.filter(h => h.installed)
  const todo = here.filter(h => h.connected !== 'yes' && !h.problem)
  const connectAll = async () => {
    setBusy('all')
    const done: string[] = []
    const failed: string[] = []
    for (const h of todo) {
      try {
        const now = await post<Harness>(`/api/harnesses/${h.id}/connect`, {})
        setList(l => (l || []).map(x => (x.id === h.id ? now : x)))
        done.push(h.name)
      } catch {
        failed.push(h.name)
      }
    }
    setBusy('')
    board.toast(
      `${done.length ? `Connected ${done.join(', ')}. Restart them (or start new chats) to use the board.` : ''}${failed.length ? ` ${failed.join(', ')} couldn't be changed. See its row.` : ''}`.trim(),
    )
    get<Harness[]>('/api/harnesses').then(setList, () => {})
  }
  const row = (h: Harness) => (
    <li key={h.id} className="flex items-center gap-3 border-b border-ink/[0.06] py-2 last:border-0">
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px]">{h.name}</span>
        <Tip label={h.file}><span className={cn('block text-[12px] leading-snug', h.problem ? 'text-destructive' : 'text-muted-foreground')}>
          {h.also ? `${h.also} · ` : ''}
          {harnessState(h)}
        </span></Tip>
      </span>
      {h.connected === 'yes' ? (
        <Button size="sm" variant="ghost" disabled={busy === h.id || busy === 'all'} onClick={() => act(h, 'disconnect')}>
          Disconnect
        </Button>
      ) : (
        <Button size="sm" variant={h.installed ? 'secondary' : 'ghost'} disabled={busy === h.id || busy === 'all'} onClick={() => act(h, 'connect')}>
          {h.connected === 'other' ? 'Connect again' : 'Connect'}
        </Button>
      )}
    </li>
  )
  const claudeOn = claude?.tools === 'yes'
  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="text-[13.5px] font-medium">Agents on this {computer}</h4>
          <p className="text-[12.5px] text-muted-foreground">Connect lets an agent work on your board. Only the ones on this {computer} are listed.</p>
        </div>
        {todo.length > 1 && (
          <Button size="sm" variant="secondary" disabled={!!busy} onClick={connectAll}>
            Connect all
          </Button>
        )}
      </div>
      <ul className="grid grid-cols-1">
        {false && claude && (
          <li className="flex items-center gap-3 border-b border-ink/[0.06] py-2">
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px]">Claude Code</span>
              <span className="block text-[12px] leading-snug text-muted-foreground">
                Terminal, and the Claude desktop app's Code tab · {claudeOn ? 'Connected' : 'Not connected'}
              </span>
            </span>
            {!claudeOn && (
              <Button size="sm" variant="secondary" disabled={!!busy} onClick={connectClaude}>
                Connect
              </Button>
            )}
          </li>
        )}
        {here.map(row)}
      </ul>
      {!here.length && <p className="text-[12.5px] text-muted-foreground">None found. Once you install one (Codex, Cursor, Gemini…), it shows here.</p>}
      {!mac && !linux && <p className="text-[12px] text-muted-foreground">Agents inside WSL aren't listed: they keep their settings in Linux's home folder.</p>}
    </div>
  )
}

/**
 * The chat (the orb under the space switcher): set once here, not in the chat. Who answers, the model each uses, the
 * folder a new chat works in, and whether it brings all your own MCP tools or only the board's (much quicker to start).
 */
function ChatSettingsBlock({ cfg, save }: { cfg: Config; save: Save }) {
  const chat = cfg.chat ?? { agent: 'claude', models: { claude: '', codex: '' }, cwd: '', allTools: false }
  const [models, setModels] = useState<Record<'claude' | 'codex', { id: string; name: string }[]> | null>(null)
  useEffect(() => void get<Record<'claude' | 'codex', { id: string; name: string }[]>>('/api/chats/models').then(setModels, () => {}), [])
  const names = { claude: 'Claude', codex: 'Codex' } as const
  const chooseFolder = async () => {
    try {
      const r = await post<{ path?: string }>('/api/chats/folder', { at: chat.cwd })
      if (r.path) await save({ chat: { cwd: r.path } }, `New chats work in ${r.path}`)
    } catch {}
  }
  return (
    <div className="grid grid-cols-1 gap-2">
      <h4 className="text-[13.5px] font-medium">The chat</h4>
      <p className="text-[12.5px] text-muted-foreground">The orb under the board's name at the top left: click it, or press Enter on the board, and talk. Tab switches agent for one message.</p>
      <Row name="Who answers" hint="The agent a message goes to">
        <ToggleGroup type="single" variant="outline" size="sm" value={chat.agent} onValueChange={v => v && save({ chat: { agent: v } }, `${names[v as 'claude' | 'codex']} answers in the chat.`)}>
          <ToggleGroupItem value="claude" className="px-3">Claude</ToggleGroupItem>
          <ToggleGroupItem value="codex" className="px-3">Codex</ToggleGroupItem>
        </ToggleGroup>
      </Row>
      <Fold title="More" hint="The model each uses, the folder a chat works in, your own tools">
      {(['claude', 'codex'] as const).map(a => (
        <Row key={a} name={`${names[a]}'s model`} hint="Default: its own setting">
          <select
            className="h-8 rounded-md bg-transparent px-2 text-[13px] shadow-[var(--ring-1)]"
            aria-label={`${names[a]}'s model`}
            value={chat.models[a] || ''}
            onChange={e => save({ chat: { models: { [a]: e.target.value } } }, `${names[a]} uses ${e.target.selectedOptions[0]?.text || 'its default'}.`)}
          >
            {(models?.[a] || [{ id: '', name: 'Default' }]).map(m => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Row>
      ))}
      <Row name="Works in" hint={chat.cwd || 'The Cockpit folder in your home folder'}>
        <Button size="sm" variant="secondary" onClick={chooseFolder}>
          Choose…
        </Button>
      </Row>
      <Row name="All my tools" hint="Off: only the board, so a chat starts in seconds. On: your own tools too (Slack, Notion…), which can take half a minute to start">
        <OnOff on={chat.allTools} onChange={on => save({ chat: { allTools: on } }, on ? 'Chats bring all your tools (slower to start).' : 'Chats bring only the board tools (quick to start).')} />
      </Row>
      </Fold>
    </div>
  )
}

// (The fence round Cockpit's files, rules in Claude Code's settings, is put in by Connect and kept on: it was a
// switch here, a developer's idea most people didn't follow. The agentFence setting still turns it off.)

/** Activity: what agents looked at and did on the board, newest first. */
function ActivitySection() {
  const board = useBoard()
  const [log, setLog] = useState<AgentLogEntry[] | null>(null)
  useEffect(() => void get<AgentLogEntry[]>('/api/agent/log').then(setLog, () => setLog([])), [])
  return (
    <section className="grid gap-3">
      <div className="flex items-start gap-3 pr-8">
        <div className="min-w-0 flex-1">
          <Heading hint="What your agents looked at and did on the board, newest first.">Activity</Heading>
        </div>
        {!!log?.length && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              post('/api/agent/log/clear').then(
                () => setLog([]),
                (e: Error) => board.toast(e.message),
              )
            }
          >
            Clear
          </Button>
        )}
      </div>
      {log && log.length > 0 ? (
        <ul className="grid" aria-label="Activity">
          {log.slice(0, 100).map((e, i) => {
            const r = describeActivity(e)
            return (
              <li key={`${e.at}-${i}`} className="grid grid-cols-[76px_minmax(0,1fr)] gap-3 border-b border-ink/[0.06] py-2.5 last:border-0">
                <Tip label={new Date(e.at).toLocaleString()}>
                  <time className="pt-px text-[12px] tabular-nums text-muted-foreground" dateTime={new Date(e.at).toISOString()}>
                    {ago(e.at)}
                  </time>
                </Tip>
                <div className="grid min-w-0 gap-1">
                  <p className="text-[13px] font-normal leading-snug">
                    <span className="font-medium">{r.who}</span>
                    {r.from && <span className="text-muted-foreground"> · {r.from}</span>} {r.says}
                  </p>
                  {r.details.length > 0 && (
                    <div className="grid gap-0.5 border-l-2 border-ink/[0.08] pl-2.5">
                      {r.details.slice(0, 6).map((d, j) => (
                        <p key={j} className="line-clamp-2 text-[12.5px] leading-snug text-muted-foreground">
                          {d}
                        </p>
                      ))}
                      {r.details.length > 6 && <p className="text-[12px] text-muted-foreground">and {r.details.length - 6} more</p>}
                    </div>
                  )}
                  {r.stopped && <p className="text-[12.5px] leading-snug text-destructive">{r.stopped}</p>}
                  {r.to && <p className="text-[12px] text-muted-foreground">{r.to.charAt(0).toUpperCase() + r.to.slice(1)}</p>}
                </div>
              </li>
            )
          })}
        </ul>
      ) : log ? (
        <p className="rounded-md bg-ink/[0.03] px-3 py-2.5 text-[13px] text-muted-foreground">When an agent uses the board, it shows here.</p>
      ) : null}
    </section>
  )
}

/** Whether Outputs and the board tools are connected to Claude Code, and a button that connects them. */
function ClaudeConnection() {
  const board = useBoard()
  const [st, setSt] = useState<ClaudeLink | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    get<ClaudeLink>('/api/claude-link').then(setSt, () => {})
  }, [])
  if (!st) return null
  // outputs coming in another way (an older hook, a mod) count as connected
  const recent = st.lastOutput && Date.now() - st.lastOutput < 7 * 86_400_000
  const outputs = st.hook === 'yes' || recent ? 'yes' : st.hook
  const messages = st.messages ?? 'no'
  const all = outputs === 'yes' && st.tools === 'yes' && messages === 'yes'
  const connect = async () => {
    setBusy(true)
    try {
      const r = await post<ClaudeLink>('/api/claude-link/connect')
      setSt(r)
      board.toast(r.problems?.length ? r.problems[0] : 'Connected. New Claude Code chats will use it (restart the ones open now).')
    } catch (e: any) {
      board.toast(e.message)
    } finally {
      setBusy(false)
    }
  }
  const word = (s: string) => (s === 'yes' ? 'Connected' : s === 'other' ? 'Connected to another copy of Cockpit' : 'Not connected')
  return (
    <div className="grid gap-2.5 rounded-lg bg-ink/[0.03] p-3">
      <LinkRow on={outputs === 'yes'} name="What chats make" what="Drawings, files and drafts a chat makes come to Cockpit" state={word(outputs)} />
      <LinkRow on={st.tools === 'yes'} name="Board tools" what="Claude can show you things and work on your board with you" state={word(st.tools)} />
      <LinkRow on={messages === 'yes'} name="Board messages" what="What you say or answer on the board reaches the chat at its next prompt or turn end" state={word(messages)} />
      {!all && (
        <div className="flex items-center gap-3 pt-1">
          <p className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">
            {st.claude ? 'Connect them now: Cockpit adds itself to Claude Code for you.' : `Claude Code's command (claude) isn't on this ${computer}, so only what chats make can be connected from here.`}
          </p>
          <Button size="sm" onClick={connect} disabled={busy}>
            {busy ? 'Connecting…' : 'Connect'}
          </Button>
        </div>
      )}
      {st.problems?.map(p => (
        <p key={p} className="text-[12.5px] text-destructive">
          {p}
        </p>
      ))}
    </div>
  )
}

function LinkRow({ on, name, what, state }: { on: boolean; name: string; what: string; state: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className={cn('size-2 shrink-0 rounded-full', on ? 'bg-emerald-400' : 'bg-amber-400')} />
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px]">{name}</div>
        <div className="text-[12px] text-muted-foreground">{what}</div>
      </div>
      <span className="shrink-0 text-[12.5px] text-muted-foreground">{state}</span>
    </div>
  )
}

function PrivacySection({ usage, setUsage, setMsg }: { usage: TelemetryStatus | null; setUsage: (u: TelemetryStatus) => void; setMsg: SetMsg }) {
  const [showSent, setShowSent] = useState(false)
  if (!usage) return null
  const choose = async (choice: 'yes' | 'no') => {
    try {
      setUsage(await post<TelemetryStatus>('/api/telemetry', { choice }))
      setMsg({ t: choice === 'yes' ? 'Usage counts are on. Thanks.' : 'Usage counts are off, and anything counted is gone.' })
    } catch (e: any) {
      setMsg({ t: e.message, bad: true })
    }
  }
  return (
    <section className="grid gap-3">
      <Heading>Privacy</Heading>
      <Row name="Anonymous usage counts" hint="How often features are used and how often something fails. Never what's on your board">
        <OnOff on={usage.on} onChange={on => choose(on ? 'yes' : 'no')} />
      </Row>
      <Button variant="ghost" size="sm" className="w-fit px-2 text-muted-foreground" onClick={() => setShowSent(!showSent)}>
        {showSent ? 'Hide' : "See what's sent"}
      </Button>
      {showSent && (
        <pre className="max-h-56 overflow-auto rounded-md bg-ink/[0.03] p-3 font-mono text-[11.5px] text-muted-foreground">
          {usage.preview.length ? JSON.stringify(usage.preview, null, 2) : usage.on ? 'Nothing waiting. Today is sent tomorrow.' : 'Nothing. Usage counts are off.'}
        </pre>
      )}
      {usage.choice === 'yes' && (
        <p className="text-[12.5px] text-muted-foreground">
          {usage.lastSent
            ? `Last sent ${ago(new Date(usage.lastSent.at).toISOString())}: ${usage.lastSent.days.map(d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })).join(', ')}. Once sent, a day is gone from this ${computer}.`
            : 'Nothing sent yet. Each day is sent once it has ended.'}
        </p>
      )}
    </section>
  )
}

interface StorageGroup {
  kind: string
  label: string
  count: number
  bytes: number
}
interface StorageInfo {
  groups: StorageGroup[]
  totalBytes: number
  archive: { dir: string; bytes: number }
}

/** Storage: files no card uses any more, archived on one press (moved to a folder you can open and empty). */
function StorageSection({ setMsg, cfg, save }: { setMsg: SetMsg; cfg: Config; save: (patch: Record<string, unknown>, done: string) => Promise<void> | void }) {
  const [info, setInfo] = useState<StorageInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  useEffect(() => {
    get<StorageInfo>('/api/storage').then(setInfo, e => setMsg({ t: e.message, bad: true }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!info) return <Heading>Storage</Heading>
  // the files (pictures, pages, drawings, old Outputs) go on the main press; shown items (links, articles) on their own
  const files = info.groups.filter(g => g.kind !== 'shown')
  const shownGroup = info.groups.find(g => g.kind === 'shown')
  const count = files.reduce((n, g) => n + g.count, 0)
  const size = files.reduce((n, g) => n + g.bytes, 0)
  const archive = async (kinds?: string[]) => {
    setBusy(true)
    try {
      const r = await post<{ count: number; bytes: number }>('/api/storage/archive', kinds ? { kinds } : {})
      setDone(`Archived ${r.count} ${r.count === 1 ? 'file' : 'files'} (${bytes(r.bytes)}).`)
      setInfo(await get<StorageInfo>('/api/storage'))
    } catch (e: any) {
      setMsg({ t: e.message, bad: true })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="grid gap-3">
      <Heading>Storage</Heading>
      {count ? (
        <>
          <ul className="grid gap-1 text-[13.5px]">
            {files.map(g => (
              <li key={g.kind}>
                {g.label} · {g.count} · {bytes(g.bytes)}
              </li>
            ))}
          </ul>
          <p className="text-[12.5px] text-muted-foreground">No card uses these. Archiving moves them to a folder you can open and empty yourself; nothing is deleted.</p>
          <Button className="w-fit" disabled={busy} onClick={() => archive()}>
            Archive {count} {count === 1 ? 'file' : 'files'} ({bytes(size)})
          </Button>
        </>
      ) : (
        <p className="text-[13px] text-muted-foreground">Nothing to clean up: every file Cockpit keeps is in use.</p>
      )}
      {shownGroup && (
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          {shownGroup.count} shown {shownGroup.count === 1 ? 'item' : 'items'} (links, articles) on no card · {bytes(shownGroup.bytes)}
          <Button variant="ghost" size="sm" className="px-2" disabled={busy} onClick={() => archive(['shown'])}>
            Archive these too
          </Button>
        </div>
      )}
      {done && <p className="text-[12.5px]">{done}</p>}
      <Row name="Put away by itself" hint="Daily, files no card has used for 30 days go to the archive, with Restore">
        <OnOff on={cfg.tidyStorage !== false} onChange={on => save({ tidyStorage: on }, on ? 'Unused files are put away by themselves.' : 'Unused files stay until you archive them.')} />
      </Row>
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        Archive folder: {bytes(info.archive.bytes)}
        <Button variant="ghost" size="sm" className="px-2" onClick={() => post('/api/storage/open-archive').catch(e => setMsg({ t: e.message, bad: true }))}>
          Open
        </Button>
      </div>
    </section>
  )
}

/**
 * Updates: whether this copy is the latest, with Update now when it isn't. An installed copy checks about once a
 * day (switchable); a copy run from source is updated with git.
 */
function Updates({ st, setSt }: { st: UpdateStatus | null; setSt: (s: UpdateStatus) => void }) {
  const board = useBoard()
  const [busy, setBusy] = useState('')
  // an update runs in Cockpit itself: Settings follows it (closed and opened again, it still shows where it is)
  const running = st?.busy
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => get<UpdateStatus>('/api/update').then(setSt, () => {}), 1000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running])
  if (!st) return <Heading hint="Couldn't ask Cockpit about updates.">Updates</Heading>
  const checkNow = async () => {
    setBusy('check')
    try {
      setSt(await post<UpdateStatus>('/api/update/check'))
    } finally {
      setBusy('')
    }
  }
  const setAuto = async (on: boolean) => {
    await post('/api/config', { updates: on })
    setSt({ ...st, enabled: on })
  }
  const updateNow = async () => {
    setBusy('update')
    try {
      await post<{ version: string }>('/api/update/apply')
      // the always-mounted watcher follows the install from here (closing Settings doesn't lose it)
      dispatchEvent(new CustomEvent('cockpit:update-started'))
      setSt(await get<UpdateStatus>('/api/update'))
    } catch (e: any) {
      board.toast(e.message)
    } finally {
      setBusy('')
    }
  }
  const mb = (n: number) => `${Math.round(n / 1e5) / 10}`
  const checked = st.checkedAt ? `Last checked ${ago(new Date(st.checkedAt).toISOString())}.` : 'Not checked yet.'
  return (
    <section className="grid gap-4">
      <Heading>Updates</Heading>
      <div className="grid gap-3 rounded-lg bg-ink/[0.04] p-4">
        <div>
          <p className="text-[14px] font-medium">{st.available ? `Cockpit ${st.latest?.version} is ready to install` : st.checkedAt ? "You're up to date" : `You have Cockpit ${st.current}`}</p>
          <p className="text-[12.5px] text-muted-foreground">
            {st.available ? `You have ${st.current}. Your notes and board stay as they are.` : st.checkedAt ? `Cockpit ${st.current}. ${checked}` : checked}
          </p>
          {st.error && <p className="mt-1 text-[12.5px] text-destructive">{st.error}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {st.available && (st.installed || st.canUpdate) && (
            <Button size="sm" onClick={updateNow} disabled={!!busy || !!running}>
              {running === 'downloading'
                ? st.progress?.total
                  ? `Downloading… ${mb(st.progress.received)} of ${mb(st.progress.total)} MB${(st.progress.attempt || 1) > 1 ? ` (try ${st.progress.attempt})` : ''}`
                  : 'Downloading…'
                : running === 'installing'
                  ? st.step === 'unzip'
                    ? 'Unpacking…'
                    : st.step === 'start'
                      ? 'Starting the installer…'
                      : 'Installing…'
                  : busy === 'update'
                    ? 'Starting…'
                    : st.error
                      ? 'Try again'
                      : `Install ${st.latest?.version}`}
            </Button>
          )}
          {st.available && (
            <Button size="sm" variant="ghost" onClick={() => (board.setSettingsOpen(false), board.openChangelog())}>
              What's new
            </Button>
          )}
          {!st.available && (
            <Button size="sm" variant="secondary" onClick={checkNow} disabled={!!busy}>
              {busy === 'check' ? 'Checking…' : 'Check for updates'}
            </Button>
          )}
        </div>
        {!st.installed && (st.macApp || st.linuxApp) && st.available && (
          <p className="text-[12.5px] text-muted-foreground">Cockpit closes while it installs and opens again by itself, in under a minute.</p>
        )}
        {!st.installed && !st.macApp && !st.linuxApp && (
          <p className="text-[12.5px] text-muted-foreground">
            This copy runs from its code folder (a git clone), so it can't install updates itself. To update it, run <code>git pull</code> and{' '}
            <code>npm run build</code> there. A copy installed with Install.cmd installs them with one click.
          </p>
        )}
      </div>
      {(st.installed || st.canUpdate) && (
        <Row name="Look for updates every day" hint="A dot on Settings when there's a new version">
          <OnOff on={st.enabled} onChange={setAuto} />
        </Row>
      )}
    </section>
  )
}

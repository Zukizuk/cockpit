// The voice pack in the window: whether it's there (and its download's progress), Download / Cancel / Remove, and the
// clips Kokoro makes. A clip is one sentence in one voice, made once by Cockpit (server/lib/tour-voice.js, which runs
// Kokoro in a process of its own) and kept (server/lib/tour-audio.js), so a tour plays at once. A tour's clips are made
// when asked for (Make its audio on its card, Start when ready, Make all in Settings; or every tour by itself with "Make
// tour audio ahead" on), and Cockpit carries on making them with the window closed; a sentence needed now goes first.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { get, post } from './api'

export type PackVoice = { id: string; name: string; accent: string; gender: string }
/** What Cockpit's Kokoro is doing: off (nothing to make), starting (loading its model), making, idle, or failed (why);
 *  how many sentences wait; seconds of speech it makes a second here (a guess until it has made some). */
export type MakerStatus = { state: 'off' | 'starting' | 'making' | 'idle' | 'failed'; error?: string; queued: number; speed: number; measured: boolean }
export type PackStatus = {
  id: string
  /** false: Kokoro has no engine for this computer */
  supported?: boolean
  /** an earlier voice pack is here: this one is to be downloaded (what's the same isn't fetched again) */
  older?: boolean
  maker?: MakerStatus
  size: number
  voices: PackVoice[]
  state: 'none' | 'downloading' | 'ready' | 'failed'
  progress?: { received: number; total: number; file: string; attempt: number }
  error?: string
  onDisk: number
}
export type ClipUsage = { bytes: number; clips: number; cap: number }
export const DEFAULT_KOKORO = 'af_heart'

// ---- the pack's state, shared by everyone who shows it -----------------------------------------------------------
let pack: PackStatus | null = null
let usage: ClipUsage | null = null
let version = 0
const subs = new Set<() => void>()
const subscribe = (fn: () => void) => (subs.add(fn), () => void subs.delete(fn))
const changed = () => {
  version++
  for (const f of subs) f()
}

let polling = 0
let asked = false
export async function refreshPack() {
  asked = true
  try {
    const [p, u] = await Promise.all([get<PackStatus>('/api/voice-pack'), get<ClipUsage>('/api/tour-audio')])
    pack = p
    usage = u
    // (what the pack says of the maker is newer than what a tour's progress said)
    if (p.maker) lastMaker = p.maker
  } catch {
    // (Cockpit restarting: asked again on the next look)
    asked = false
  }
  changed()
  // while it downloads: its progress, twice a second
  clearTimeout(polling)
  if (pack?.state === 'downloading') polling = window.setTimeout(refreshPack, 500)
  // (an earlier pack here: Cockpit gets the new one by itself a moment after it starts)
  else if (pack?.older && pack.state !== 'failed') polling = window.setTimeout(refreshPack, 5000)
  // the natural voice failed (a busy computer, say): Cockpit tries it again after a few minutes, so look again now and
  // then, and the cards go back to it by themselves
  else if (pack?.state === 'ready' && maker()?.state === 'failed') polling = window.setTimeout(refreshPack, 60_000)
}
const take = (p: PackStatus) => {
  pack = p
  changed()
  clearTimeout(polling)
  if (p.state === 'downloading') polling = window.setTimeout(refreshPack, 500)
  return p
}

/** The pack's state (asked for the first time it's needed), with its download's progress as it goes. */
export function usePack(): PackStatus | null {
  useSyncExternalStore(subscribe, () => version)
  useEffect(() => {
    if (!asked) void refreshPack()
  }, [])
  return pack
}
/** What the tour audio takes on disk. */
export function useClipUsage(): ClipUsage | null {
  useSyncExternalStore(subscribe, () => version)
  return usage
}
/** The pack is there and Kokoro runs here. */
export const packReady = () => pack?.state === 'ready' && maker()?.state !== 'failed'
/** What Cockpit's Kokoro is doing, as last heard (from the pack's state or a tour's progress). */
const maker = () => lastMaker ?? pack?.maker
let lastMaker: MakerStatus | undefined
const heard = (m?: MakerStatus) => {
  if (!m) return
  const was = lastMaker?.state === 'failed'
  lastMaker = m
  if (was !== (m.state === 'failed')) changed()
}

export const downloadPack = async () => take(await post<PackStatus>('/api/voice-pack/download'))
export const cancelPack = async () => take(await post<PackStatus>('/api/voice-pack/cancel'))
export async function removePack() {
  stopAll()
  mem.clear()
  lastMaker = undefined
  take(await post<PackStatus>('/api/voice-pack/remove'))
  await refreshPack()
}
/** Stop making audio: what waits is dropped (what is made stays); nothing is made by itself until asked again. */
export async function stopMaking() {
  try {
    heard(await post<MakerStatus>('/api/tour-audio/stop'))
  } catch {}
  nudge()
  changed()
}
/** The natural voice failed: try it again now. */
export async function retryVoice() {
  try {
    heard(await post<MakerStatus>('/api/tour-audio/retry'))
  } catch {}
  await refreshPack()
  nudge()
}
export async function clearClips() {
  mem.clear()
  usage = await post<ClipUsage>('/api/tour-audio/clear')
  nudge()
  changed()
}

// ---- clips, made by Cockpit -----------------------------------------------------------------------------------------
type Progress = { keys: string[]; ready: number; total: number; queued: number; left: number; maker: MakerStatus }
export type ClipsReady = { ready: number; total: number; queued: number; left: number }

// asked for something to be made: whoever shows how far it is looks again at once
let nudged = 0
const nudgeSubs = new Set<() => void>()
const nudge = () => {
  nudged++
  for (const f of nudgeSubs) f()
}
const useNudged = () => useSyncExternalStore(fn => (nudgeSubs.add(fn), () => void nudgeSubs.delete(fn)), () => nudged)

/** Kokoro makes speech faster than it's said here, so a sentence not made yet is made while the one before plays.
 *  (Not known until it has made some; a slower computer makes tours ahead instead, and they play in Kokoro once made.) */
export const keepsUp = () => !!maker()?.measured && (maker()?.speed ?? 0) >= 1.3

// clips asked for lately in this window, by voice and words: where Cockpit keeps them
const mem = new Map<string, string>()
const making = new Map<string, Promise<string>>()

/** A sentence's clip to play: Cockpit's, made now if it isn't yet (before anything made ahead). */
export function clipFor(voice: string, text: string): Promise<string> {
  const id = `${voice}|${text}`
  const had = mem.get(id)
  if (had) return Promise.resolve(had)
  const on = making.get(id)
  if (on) return on
  const p = post<{ key: string }>('/api/tour-audio/say', { voice, text }).then(({ key }) => {
    const url = `/api/tour-audio/${key}`
    mem.set(id, url)
    if (mem.size > 400) mem.delete(mem.keys().next().value as string)
    return url
  })
  making.set(id, p)
  p.then(
    () => making.delete(id),
    () => making.delete(id),
  )
  return p
}

/** Asks Cockpit to make a tour's sentences ahead (those it has already are skipped). `first`: before the rest
 *  waiting (the tour offered or playing, or one asked for from its card), in the order given. */
export async function makeAhead(voice: string, texts: string[], first = false) {
  if (!packReady()) return
  const list = [...new Set(texts.filter(Boolean))]
  if (!list.length) return
  try {
    heard((await post<Progress>('/api/tour-audio/make', { voice, texts: list, first })).maker)
    nudge()
  } catch {
    // (Cockpit restarting: asked again when the tour is next looked at)
  }
}
/** A time to make, said: "under a minute", "about 4 min". */
export const aboutTime = (seconds: number) => (seconds < 50 ? 'under a minute' : `about ${Math.max(1, Math.round(seconds / 60))} min`)

/** How many of these sentences Cockpit has made, and how many wait to be (asked again every few seconds while some are
 *  being made, now and then while nobody asked): null until known. */
export function useClipsReady(voice: string, texts: string[]): ClipsReady | null {
  const [got, setGot] = useState<(ClipsReady & { of: string }) | null>(null)
  const key = `${voice}\u0001${texts.join('\u0001')}`
  const again = useNudged()
  useEffect(() => {
    if (!voice || !texts.length) return
    let live = true
    let t = 0
    const check = async () => {
      let p: Progress | null = null
      try {
        p = await post<Progress>('/api/tour-audio/progress', { voice, texts: [...new Set(texts.filter(Boolean))] })
      } catch {}
      if (!live) return
      if (p) {
        heard(p.maker)
        // (left: about how many seconds making the rest takes, with what's made before it)
        setGot({ of: key, ready: p.ready, total: p.total, queued: p.queued ?? 0, left: p.left })
      }
      if (!p || (p.ready < p.total && p.maker.state !== 'failed')) t = window.setTimeout(check, p?.queued ? 3000 : 20000)
    }
    void check()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [key, again]) // eslint-disable-line react-hooks/exhaustive-deps
  // (a new voice or other words: not known until asked, the last voice's count never taken for it; the same, asked again:
  // the last answer stays meanwhile)
  return got?.of === key ? got : null
}

// ---- every tour, on every board -------------------------------------------------------------------------------------
/** Every Claude tour's audio on every board, in the voice tours speak in: how many tours, how many are ready, the
 *  sentences left and how many of them wait to be made, about how long; and whether tours are made ahead by themselves. */
export type AllTours = { voice: string; ahead: boolean; tours: number; ready: number; sentences: number; queued: number; left: number; maker: MakerStatus }
export function useAllTours(): AllTours | null {
  const [got, setGot] = useState<AllTours | null>(null)
  const again = useNudged()
  useEffect(() => {
    let live = true
    let t = 0
    const check = async () => {
      let p: AllTours | null = null
      try {
        p = await get<AllTours>('/api/tour-audio/all')
      } catch {}
      if (!live) return
      if (p) {
        heard(p.maker)
        setGot(p)
      }
      t = window.setTimeout(check, p?.queued ? 3000 : 15000)
    }
    void check()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [again])
  return got
}
/** Every tour's audio made now, before anything else waiting. */
export async function makeAll() {
  heard((await post<AllTours>('/api/tour-audio/all')).maker)
  nudge()
}
/** Whether Cockpit makes every tour's audio by itself, as tours come. */
export async function setMakeAhead(ahead: boolean) {
  await post('/api/config', { tourVoice: { ahead } })
  nudge()
}
/** The voice pack's voice tours speak in, told to Cockpit (it makes tours ahead in it): '' when a system voice speaks. */
let told: string | null = null
export async function tellVoice(voice: string) {
  if (told === voice) return
  told = voice
  try {
    const now = (await get<AllTours>('/api/tour-audio/all')).voice
    if (now !== voice) await post('/api/config', { tourVoice: { voice } })
    nudge()
  } catch {
    // (Cockpit restarting: told again next time)
    told = null
  }
}

// ---- saying sentences ------------------------------------------------------------------------------------------
let playing: HTMLAudioElement | null = null
let speaking = 0
/** Stops Kokoro at once. */
export function stopAll() {
  speaking++
  playing?.pause()
  playing = null
}

/** Says the sentences one after another from `from` (each made or fetched while the one before plays), at the
 *  speed given. As tour.ts's say: sentence as each starts, done after the last, failed when it can't. */
export function kokoroSay(sentences: string[], from: number, voice: string, rate: number, on: { sentence: (i: number) => void; done: () => void; failed: () => void }) {
  const me = ++speaking
  playing?.pause()
  const alive = () => me === speaking
  const fetchOne = (i: number) => {
    const p = clipFor(voice, sentences[i])
    p.catch(() => {})
    return p
  }
  let next: Promise<string> | null = from < sentences.length ? fetchOne(from) : null
  const play = async (i: number) => {
    if (!alive()) return
    if (i >= sentences.length || !next) return on.done()
    let url: string
    try {
      url = await next
    } catch {
      if (alive()) on.failed()
      return
    }
    if (!alive()) return
    next = i + 1 < sentences.length ? fetchOne(i + 1) : null
    const a = new Audio(url)
    a.playbackRate = rate
    a.preservesPitch = true
    playing = a
    let started = false
    a.onplaying = () => {
      if (started || !alive()) return
      started = true
      on.sentence(i)
    }
    a.onended = () => alive() && void play(i + 1)
    a.onerror = () => alive() && on.failed()
    a.play().catch(() => alive() && on.failed())
  }
  void play(from)
  return () => {
    if (alive()) stopAll()
  }
}

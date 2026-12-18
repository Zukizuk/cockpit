// The voice pack in the window: whether it's there (and its download's progress), Download / Cancel / Remove, and the
// clips Kokoro makes. A clip is one sentence in one voice, made once (kokoro.worker.ts) and kept by Cockpit
// (server/lib/tour-audio.js), so a tour plays at once the next time. A tour's clips are made ahead, in the background,
// as soon as the tour is on the board; a sentence needed now goes before those.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { get, post } from './api'

export type PackVoice = { id: string; name: string; accent: string; gender: string }
export type PackStatus = {
  id: string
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
  } catch {
    // (Cockpit restarting: asked again on the next look)
    asked = false
  }
  changed()
  // while it downloads: its progress, twice a second
  clearTimeout(polling)
  if (pack?.state === 'downloading') polling = window.setTimeout(refreshPack, 500)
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
export const packReady = () => pack?.state === 'ready' && !broken

export const downloadPack = async () => take(await post<PackStatus>('/api/voice-pack/download'))
export const cancelPack = async () => take(await post<PackStatus>('/api/voice-pack/cancel'))
export async function removePack() {
  stopAll()
  worker?.terminate()
  worker = null
  warm = null
  mem.clear()
  broken = false
  take(await post<PackStatus>('/api/voice-pack/remove'))
  await refreshPack()
}
export async function clearClips() {
  ahead.length = 0
  mem.clear()
  usage = await post<ClipUsage>('/api/tour-audio/clear')
  changed()
}

// ---- making clips ------------------------------------------------------------------------------------------------
let worker: Worker | null = null
let warm: Promise<void> | null = null
/** Kokoro wouldn't start here (the pack's files, or this window can't run it): the system voice speaks instead. */
let broken = false
let seq = 0
const waiting = new Map<number, { resolve: (wav: ArrayBuffer) => void; reject: (e: Error) => void }>()
function theWorker() {
  if (worker) return worker
  worker = new Worker(new URL('./kokoro.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = e => {
    const { id, wav, error } = e.data || {}
    const w = waiting.get(id)
    if (!w) return
    waiting.delete(id)
    if (error) w.reject(new Error(error))
    else w.resolve(wav)
  }
  worker.onerror = e => {
    for (const w of waiting.values()) w.reject(new Error(e.message || 'The voice stopped'))
    waiting.clear()
    worker = null
    warm = null
  }
  return worker
}
const ask = (text: string, voice: string) =>
  new Promise<ArrayBuffer>((resolve, reject) => {
    const id = ++seq
    waiting.set(id, { resolve, reject })
    theWorker().postMessage({ id, text, voice })
  })
/** Loads the model (a few seconds, once a window): the first sentence then comes sooner. */
export function warmUp() {
  if (!warm)
    warm = ask('', DEFAULT_KOKORO).then(
      () => {},
      e => {
        broken = true
        warm = null
        changed()
        throw e
      },
    )
  return warm
}

/** A clip's name: the pack, the voice and the words (the speed is the player's, so it isn't in it). */
async function keyOf(voice: string, text: string) {
  const bytes = new TextEncoder().encode(`${pack?.id ?? 'kokoro'}|${voice}|${text}`)
  const sum = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(sum)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}
const base64 = (buf: ArrayBuffer) => {
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
const keep = (key: string, wav: ArrayBuffer) =>
  fetch(`/api/tour-audio/${key}`, { method: 'PUT', headers: { 'X-Cockpit': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ data: base64(wav) }) }).catch(() => {})

// one sentence made at a time: those needed now first, then the ones made ahead
type Job = { key: string; text: string; voice: string; done: (wav: ArrayBuffer | null, error?: Error) => void }
const now: Job[] = []
const ahead: Job[] = []
let busy = false
async function pump() {
  if (busy) return
  const job = now.shift() ?? ahead.shift()
  if (!job) return
  busy = true
  try {
    await warmUp()
    const t0 = performance.now()
    const wav = await ask(job.text, job.voice)
    // how fast this computer makes speech: seconds of audio a second (16-bit at 24 kHz: 48,000 bytes a second)
    const made = (wav.byteLength - 44) / 48000 / Math.max(0.05, (performance.now() - t0) / 1000)
    speed = speed ? speed * 0.7 + made * 0.3 : made
    // (what the clips take, shown in Settings: asked again a moment after the last one kept)
    void keep(job.key, wav.slice(0)).then(() => {
      clearTimeout(recount)
      recount = window.setTimeout(refreshPack, 1500)
    })
    job.done(wav)
  } catch (e: any) {
    job.done(null, e)
    // (Kokoro won't start here: nothing more is made ahead)
    if (broken) for (const j of ahead.splice(0)) j.done(null, e)
  } finally {
    busy = false
    void pump()
  }
}
let recount = 0
let speed = 0
/** Kokoro makes speech faster than it's said here, so a sentence not made yet is made while the one before plays.
 *  (Not known until it has made one; a slow computer makes tours ahead instead, and they play in Kokoro once made.) */
export const keepsUp = () => speed >= 1.3

// clips heard lately, kept in this window (a tour played twice doesn't ask Cockpit again)
const mem = new Map<string, string>()
const remember = (key: string, blob: Blob) => {
  const url = URL.createObjectURL(blob)
  mem.set(key, url)
  if (mem.size > 120) {
    const [old, oldUrl] = mem.entries().next().value as [string, string]
    mem.delete(old)
    URL.revokeObjectURL(oldUrl)
  }
  return url
}
const making = new Map<string, Promise<string>>()

/** A sentence as a clip to play: kept in this window, or kept by Cockpit, or made now (before anything made ahead). */
export async function clipFor(voice: string, text: string): Promise<string> {
  const key = await keyOf(voice, text)
  const had = mem.get(key)
  if (had) return had
  const on = making.get(key)
  if (on) return on
  const p = (async () => {
    const r = await fetch(`/api/tour-audio/${key}`).catch(() => null)
    if (r?.ok) return remember(key, await r.blob())
    // (it may be waiting to be made ahead: made now instead)
    const i = ahead.findIndex(j => j.key === key)
    const wav = await new Promise<ArrayBuffer>((resolve, reject) => {
      const job: Job = { key, text, voice, done: (w, e) => (w ? resolve(w) : reject(e)) }
      if (i >= 0) ahead.splice(i, 1)
      now.push(job)
      void pump()
    })
    return remember(key, new Blob([wav], { type: 'audio/wav' }))
  })()
  making.set(key, p)
  p.then(
    () => making.delete(key),
    () => making.delete(key),
  )
  return p
}

/** Makes a tour's sentences ahead, in the background, skipping those Cockpit already keeps. `first`: before the rest
 *  waiting (the tour offered or playing, or one asked for from its card), in the order given. */
export async function makeAhead(voice: string, texts: string[], first = false) {
  if (!packReady()) return
  const unique = [...new Set(texts.filter(Boolean))]
  const keys = await Promise.all(unique.map(t => keyOf(voice, t)))
  let have: string[] = []
  try {
    have = (await post<{ have: string[] }>('/api/tour-audio/have', { keys })).have
  } catch {
    return
  }
  const wanted = unique.map((text, i) => ({ text, key: keys[i] })).filter(x => !have.includes(x.key) && !mem.has(x.key) && !now.some(j => j.key === x.key))
  if (!wanted.length) return
  const jobs = wanted.map(x => ahead.find(j => j.key === x.key) ?? { key: x.key, text: x.text, voice, done: () => {} })
  if (first) {
    // (taken out from wherever they waited, and put at the front)
    const mine = new Set(jobs.map(j => j.key))
    for (let i = ahead.length - 1; i >= 0; i--) if (mine.has(ahead[i].key)) ahead.splice(i, 1)
    ahead.unshift(...jobs)
  } else for (const j of jobs) if (!ahead.includes(j)) ahead.push(j)
  void pump()
}
/** Seconds of speech in these words (about 2.6 words a second at normal speed). */
const speechIn = (texts: string[]) => texts.join(' ').split(/\s+/).filter(Boolean).length / 2.6
/** About how long making these sentences takes here: from how fast this computer has made speech (a guess of a third
 *  of real time until it has made some). Seconds. */
export const timeToMake = (texts: string[]) => speechIn(texts) / (speed || 0.3)
/** A time to make, said: "under a minute", "about 4 min". */
export const aboutTime = (seconds: number) => (seconds < 50 ? 'under a minute' : `about ${Math.max(1, Math.round(seconds / 60))} min`)

/** How many of these sentences are made (asked again every few seconds until all are): null until known. */
export function useClipsReady(voice: string, texts: string[]): { ready: number; total: number; left: number } | null {
  const [got, setGot] = useState<{ ready: number; total: number; left: number } | null>(null)
  const key = texts.join('\u0001')
  useEffect(() => {
    setGot(null)
    if (!voice || !texts.length) return
    let live = true
    let t = 0
    const check = async () => {
      const unique = [...new Set(texts.filter(Boolean))]
      const keys = await Promise.all(unique.map(x => keyOf(voice, x)))
      let have: string[] = []
      try {
        have = (await post<{ have: string[] }>('/api/tour-audio/have', { keys })).have
      } catch {}
      if (!live) return
      const made = (k: string) => have.includes(k) || mem.has(k)
      const ready = keys.filter(made).length
      // (left: about how many seconds making the rest takes)
      setGot({ ready, total: keys.length, left: Math.round(timeToMake(unique.filter((_, i) => !made(keys[i])))) })
      if (ready < keys.length) t = window.setTimeout(check, 3000)
    }
    void check()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [voice, key]) // eslint-disable-line react-hooks/exhaustive-deps
  return got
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

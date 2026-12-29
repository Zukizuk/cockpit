// A tour of the board: Claude takes the user through it card by card, like a teacher, each stop's words shown beside
// the board and spoken, while the view moves to the stop's cards and points at what it is about. This is what is
// playing (one tour at a time), and the voice: Kokoro when the user downloaded the voice pack (kokoro.ts), else the
// browser's own (speechSynthesis), a voice on this computer unless the user picks one that speaks online.
import { useMemo, useSyncExternalStore } from 'react'
import { DEFAULT_KOKORO, kokoroSay, tellVoice, packReady, stopAll as stopKokoro, usePack, type PackStatus } from './kokoro'

/** The tour playing: its card, the stop shown, and whether it goes on by itself (after the words are said). `beat`
 *  changes each time a stop starts or starts again, so the player moves the view and speaks again. */
export type TourRun = { id: string; at: number; playing: boolean; beat: number; /** the stop's words, done */ ended?: boolean; /** offered, not started: Start or Not now */ offered?: boolean }

let run: TourRun | null = null
let beat = 0
const listeners = new Set<() => void>()
const changed = () => {
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))

export const tourNow = () => run
export function useTourRun(): TourRun | null {
  return useSyncExternalStore(subscribe, tourNow)
}
// ---- where you stopped ----
// The place in a tour, or in an explanation, that was left before its end: kept in this window's browser, so its card
// can go on from there, after a reload too. Kept with the words it was on: a tour Claude has changed since starts over.
const PLACES = 'cockpit.tour.places'
type Place = { id: string; at: number; words: string }
const places = (): Place[] => {
  try {
    const p = JSON.parse(localStorage.getItem(PLACES) || '[]')
    return Array.isArray(p) ? p : []
  } catch {
    return []
  }
}
/** Keeps the place (the last 50 of them); none at the start, or once at the end. */
export function keepPlace(id: string, at: number, words: string[]) {
  const rest = places().filter(p => p.id !== id)
  if (at > 0 && at < words.length - 1) rest.push({ id, at, words: words[at].slice(0, 200) })
  try {
    localStorage.setItem(PLACES, JSON.stringify(rest.slice(-50)))
  } catch {}
}
/** The place to go on from, 0 when there is none (or its words have changed). */
export function placeIn(id: string, words: string[]): number {
  const p = places().find(x => x.id === id)
  return p && words[p.at]?.slice(0, 200) === p.words ? p.at : 0
}
/** Plays a tour from a stop (the first if none). */
export function startTour(id: string, at = 0) {
  run = { id, at: Math.max(0, at), playing: true, beat: ++beat }
  changed()
}
/** Offers a tour Claude made (or asked to play), from a stop: nothing moves or is said until the user presses Start
 *  (a tour the user starts themselves is taken far more often than one that plays on its own, and a voice that starts
 *  by itself must be stoppable: WCAG 1.4.2). */
export function offerTour(id: string, at = 0) {
  run = { id, at: Math.max(0, at), playing: false, beat: ++beat, offered: true }
  changed()
}
/** The offer taken: the tour plays from the stop it was offered at. */
export function acceptTour() {
  if (!run?.offered) return
  startTour(run.id, run.at)
}
/** Goes to a stop of the tour playing: playing on from there if it was playing, or `play` says so; paused, it stays
 *  paused (the stop shown, nothing said, nothing timed: Next and Back go through it at your pace). */
export function tourTo(at: number, play?: boolean) {
  if (!run) return
  run = { ...run, at: Math.max(0, at), playing: play ?? run.playing, beat: ++beat, ended: false }
  changed()
}
/** Pauses, or plays on (the stop shown again, its words said from the sentence it was on). */
export function tourPlay(playing: boolean) {
  if (!run || run.playing === playing) return
  run = { ...run, playing, ...(playing ? { beat: ++beat, ended: false } : {}) }
  changed()
}
/** The stop's words are done (said, or read). */
export function tourStopEnded() {
  if (!run || run.ended) return
  run = { ...run, ended: true }
  changed()
}
/** The last stop was a document's walk-through, and it is over: the tour is at its end, still playing (the pause was only
 *  for full screen), so what comes after the last stop comes. */
export function tourWalked() {
  if (!run) return
  run = { ...run, playing: true, ended: true }
  changed()
}
/** The view a tour went back to at its end, handed on to the tour it carries on into: at the end of the last one the
 *  board goes back to where it was before the first. */
export type TourView = { vp: { x: number; y: number; zoom: number }; space: string; /** Focus was on: fit everything instead */ fit?: boolean }
let carried: TourView | null = null
/** Carries on into the next tour (its first stop, playing), keeping where to go back to at the end. */
export function chainTour(id: string, view: TourView) {
  carried = view
  startTour(id, 0)
}
export function takeCarried(): TourView | null {
  const c = carried
  carried = null
  return c
}
/** The tours a tour can carry on into: the other tour cards given, but none that leads back round to it. */
export function nextChoices<T extends { id: string; next?: string }>(id: string, tours: T[]): T[] {
  const byId = new Map(tours.map(t => [t.id, t]))
  const loops = (from: string) => {
    const seen = new Set<string>()
    for (let at: string | undefined = from; at && !seen.has(at); at = byId.get(at)?.next) {
      if (at === id) return true
      seen.add(at)
    }
    return false
  }
  return tours.filter(t => t.id !== id && !loops(t.id))
}
export function endTour() {
  if (!run) return
  run = null
  drawn = ''
  changed()
}

/** The PDF (its item) a stop points into: drawn by pdf.js while the stop shows, so its words can be found and lit. */
let drawn = ''
export function drawPdf(item: string) {
  if (drawn === item) return
  drawn = item
  changed()
}
export function useDrawsPdf(item: string): boolean {
  return useSyncExternalStore(subscribe, () => drawn === item)
}

// ---- the voice ----------------------------------------------------------------------------------------------------
export type VoicePrefs = { on: boolean; voice?: string; rate: number }
const KEY = 'cockpit.tour.voice'
export function voicePrefs(): VoicePrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || '{}')
    return { on: p.on !== false, ...(typeof p.voice === 'string' ? { voice: p.voice } : {}), rate: Number.isFinite(p.rate) ? Math.min(1.6, Math.max(0.6, p.rate)) : 1 }
  } catch {
    return { on: true, rate: 1 }
  }
}
export function setVoicePrefs(change: Partial<VoicePrefs>) {
  const next = { ...voicePrefs(), ...change }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {}
  prefsVersion++
  changed()
  void tellVoice(packVoiceOf(next))
  return next
}
/** The voice pack's voice tours speak in, for these prefs: the one picked, else Heart when none is; '' when a system
 *  voice is picked. (Cockpit makes tours' audio in it, with the window closed too.) */
export const packVoiceOf = (p: VoicePrefs) => kokoroVoiceOf(p.voice) ?? (p.voice ? '' : DEFAULT_KOKORO)
// (told once the page is open: the pick lives in this window, the making in Cockpit)
if (typeof window !== 'undefined') window.setTimeout(() => void tellVoice(packVoiceOf(voicePrefs())), 1500)
let prefsVersion = 0
export function useVoicePrefs(): VoicePrefs {
  useSyncExternalStore(subscribe, () => prefsVersion)
  return voicePrefs()
}

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
/** The voices there are (they come a moment after the page opens). */
let voices: SpeechSynthesisVoice[] = []
let voicesVersion = 0
if (canSpeak()) {
  const load = () => {
    voices = window.speechSynthesis.getVoices()
    voicesVersion++
    changed()
  }
  load()
  window.speechSynthesis.addEventListener?.('voiceschanged', load)
}
export function useVoices(): SpeechSynthesisVoice[] {
  useSyncExternalStore(subscribe, () => voicesVersion)
  return voices
}
const english = (v: SpeechSynthesisVoice) => /^en([-_]|$)/i.test(v.lang)
/** Who gets the words of a voice that speaks online. */
export const voiceMaker = (v: SpeechSynthesisVoice) => (/microsoft/i.test(v.name) ? 'Microsoft' : /google/i.test(v.name) ? 'Google' : /apple|siri/i.test(v.name) ? 'Apple' : 'its maker')
/** The voice to speak with: the one picked; else the best on this computer (the words stay on it), in the user's own
 *  English first; none when only online voices are there and none was picked. */
export function voiceFor(prefs: VoicePrefs, list = voices): SpeechSynthesisVoice | null {
  if (prefs.voice) {
    const v = list.find(x => x.voiceURI === prefs.voice)
    if (v) return v
  }
  const lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US'
  const score = (v: SpeechSynthesisVoice) => (v.lang === lang ? 4 : english(v) ? 2 : 0) + (/natural|neural|premium|enhanced/i.test(v.name) ? 3 : 0) + (/zira|aria|jenny|samantha|serena|daniel/i.test(v.name) ? 1 : 0) + (v.default ? 1 : 0)
  const here = list.filter(v => v.localService && english(v))
  return here.sort((a, b) => score(b) - score(a))[0] ?? null
}
/** The voices to offer: English ones, those on this computer first. */
/** A voice's name, said short: "David", and for an online one its country ("Neerja (India)"): there are often two of
 *  one name, an Indian and a US English, and every one was "(Natural)". */
export function voiceName(v: SpeechSynthesisVoice) {
  const name = v.name.replace(/^(Microsoft|Google|Apple)\s+/i, '').replace(/\s*Online\s*/i, ' ').replace(/\s*\(Natural\)/i, '').replace(/\s+-\s+.*$/, '').trim()
  if (v.localService) return name
  const where = v.name.match(/-\s*English\s*\(([^)]+)\)/i)?.[1] ?? v.lang.split('-')[1]
  const short = where === 'United States' ? 'US' : where === 'United Kingdom' ? 'UK' : where
  return short ? `${name} (${short})` : name
}

export function voiceChoices(list = voices) {
  const en = list.filter(english)
  return { here: en.filter(v => v.localService), online: en.filter(v => !v.localService) }
}

export { sentencesOf, spoken, tourSentences } from '../../server/lib/tour-words.js'
import { spoken } from '../../server/lib/tour-words.js'

let speaking = 0
/** the utterance being said, held (read by nothing: Chromium can drop one nothing holds, and its end never comes) */
export let held: SpeechSynthesisUtterance | null = null
/** Says the sentences one after another from `from`: onSentence as each starts, onDone after the last. Returns how to
 *  stop. Nothing is said (onDone at once is not called) when there's no voice: the caller reads instead. */
export function say(sentences: string[], from: number, voice: SpeechSynthesisVoice, rate: number, on: { sentence: (i: number) => void; done: () => void; failed: () => void }) {
  const synth = window.speechSynthesis
  const me = ++speaking
  synth.cancel()
  let i = from
  const next = () => {
    if (me !== speaking) return
    if (i >= sentences.length) return on.done()
    const at = i++
    const u = new SpeechSynthesisUtterance(spoken(sentences[at]))
    // (held: Chromium can drop an utterance nothing holds on to, and its end never comes)
    held = u
    u.voice = voice
    u.lang = voice.lang
    u.rate = rate
    u.onstart = () => me === speaking && on.sentence(at)
    u.onend = () => next()
    u.onerror = e => {
      if (me !== speaking || e.error === 'interrupted' || e.error === 'canceled') return
      on.failed()
    }
    synth.speak(u)
  }
  // (Chromium drops what's spoken right after a cancel now and then: a breath between)
  const t = setTimeout(next, 80)
  return () => {
    clearTimeout(t)
    if (me === speaking) {
      speaking++
      synth.cancel()
    }
  }
}
/** Stops any voice at once. */
export function hush() {
  speaking++
  if (canSpeak()) window.speechSynthesis.cancel()
  stopKokoro()
}

// ---- who speaks: Kokoro (the voice pack, when it's there) or one of the system's voices ---------------------------
/** A voice to say sentences with. `id` changes when another voice takes over; `grace` is how long the first sentence
 *  may take to start (Kokoro loads its model the first time, a few seconds). */
export type Speaker = { id: string; name: string; kokoro: boolean; grace: number; say: (sentences: string[], from: number, rate: number, on: { sentence: (i: number) => void; done: () => void; failed: () => void }) => () => void }
export const KOKORO = 'kokoro:'
/** Kokoro's voice in the prefs ('kokoro:af_heart'), or none. */
export const kokoroVoiceOf = (pick?: string) => (pick?.startsWith(KOKORO) ? pick.slice(KOKORO.length) : undefined)
/** The voice that speaks: one picked; else Kokoro when the voice pack is there; else the best system voice. A Kokoro
 *  voice picked while the pack isn't there (taken off, or not loaded yet) speaks with the system's instead. */
export function speakerFor(prefs: VoicePrefs, list = voices, pack: PackStatus | null = null): Speaker | null {
  const ready = pack?.state === 'ready' && packReady()
  const picked = kokoroVoiceOf(prefs.voice)
  const k = picked && pack?.voices.some(v => v.id === picked) ? picked : !prefs.voice || picked ? DEFAULT_KOKORO : undefined
  if (ready && k) {
    const v = pack?.voices.find(x => x.id === k)
    return { id: KOKORO + k, name: v ? `${v.name} (${v.accent})` : k, kokoro: true, grace: 30, say: (s, from, rate, on) => kokoroSay(s.map(spoken), from, k, rate, on) }
  }
  const v = voiceFor(picked ? { ...prefs, voice: undefined } : prefs, list)
  if (!v || !canSpeak()) return null
  return { id: v.voiceURI, name: v.name, kokoro: false, grace: 0, say: (s, from, rate, on) => say(s, from, v, rate, on) }
}
/** The speaker for the voice prefs, kept current as voices come, the pack comes or goes, and the pick changes. */
export function useSpeaker(): Speaker | null {
  const prefs = useVoicePrefs()
  const list = useVoices()
  const pack = usePack()
  const s = speakerFor(prefs, list, pack)
  const id = s?.id ?? ''
  // (the same object while the same voice speaks, so effects that depend on it don't start again)
  return useMemo(() => s, [id, pack?.state]) // eslint-disable-line react-hooks/exhaustive-deps
}
/** About how long a stop takes: its words at the voice's pace (about 2.6 words a second), plus the move between. */
export const stopSeconds = (text: string, rate = 1) => 1.5 + text.split(/\s+/).filter(Boolean).length / (2.6 * rate)

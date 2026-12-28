// Tour audio made by Cockpit: the voice pack's Kokoro (kokoro-maker.js, a process of its own) turns each sentence of a
// tour into a clip, kept by tour-audio.js, so the tour plays at once. Made when asked: a tour's (Make its audio now on
// its card, Start when ready), or every tour's on every board (Make all now in Settings); or, with "Make tour audio
// ahead" on, every Claude tour's by itself, as tours come and when Cockpit starts. It carries on with the window closed.
//
// What goes first: a sentence a tour needs to say now, then a tour asked for first (Make its audio now, Start when
// ready), then the others in the order they came. The maker starts when there is something to make
// (its model takes a few seconds to load) and stops a minute after the last clip, giving back the memory it took.
import crypto from 'node:crypto'
import fs from 'node:fs'
import { fork } from 'node:child_process'
import path from 'node:path'
import { appPath } from './app-root.js'
import { readBoard } from './board.js'
import { loadConfig } from './config.js'
import * as tourAudio from './tour-audio.js'
import { tourSentences } from './tour-words.js'
import * as voicepack from './voicepack.js'

let idleMs = 60_000
// a guess at seconds of speech made a second until this computer has made some (fp32 on a 4-core laptop: about 0.7)
const FIRST_GUESS = 0.6

let maker = null // { child, ready: Promise, loaded: boolean }
let busy = null // the job being made
let idle = 0
let speed = 0
let failure = '' // why the maker won't start here (cleared when the pack changes)
let fails = 0
// when it was found failing: a load that failed on a busy computer (CPU at 100%) is tried again when audio is next asked
// for, a few minutes later, not given up on until Cockpit restarts (18 Dec: the Heart voice stopped at 3 of 24 and the
// card went over to David for good)
let failedAt = 0
const RETRY_AFTER = 3 * 60_000
// the person pressed Stop: nothing is made by itself (Make tour audio ahead) until they ask for audio again
let paused = false
/** A failure old enough is forgotten, so the next ask tries again. */
const failureNow = () => {
  if (failure && Date.now() - failedAt > RETRY_AFTER) {
    failure = ''
    fails = 0
  }
  return failure
}
let log = () => {}
let seq = 0
const lanes = { now: [], first: [], ahead: [] }
const queued = new Map() // key -> job
const waiting = new Map() // message id -> { resolve, reject }

/** The name a sentence's clip is kept under: the pack, the voice and the words (the speed is the player's). */
export const keyOf = (voice, text) => crypto.createHash('sha256').update(`${voicepack.PACK.id}|${voice}|${text}`).digest('hex').slice(0, 32)

const known = voice => voicepack.VOICES.some(v => v.id === voice)
const clean = texts => [...new Set((Array.isArray(texts) ? texts : []).map(t => String(t ?? '').trim()).filter(Boolean))].slice(0, 2000)

/** Where the maker is: off (nothing to make), starting (loading its model), making, or failed (why). */
export function status() {
  failureNow()
  return {
    state: failure ? 'failed' : busy ? (maker?.loaded ? 'making' : 'starting') : maker ? 'idle' : 'off',
    ...(failure ? { error: failure } : {}),
    queued: queued.size + (busy && !busy.dropped ? 1 : 0),
    ...(paused ? { paused: true } : {}),
    speed: Math.round((speed || FIRST_GUESS) * 100) / 100,
    measured: speed > 0,
  }
}

/** Seconds of speech in these words (about 2.6 words a second at normal speed). */
const speechIn = texts => texts.join(' ').split(/\s+/).filter(Boolean).length / 2.6

/** How far these sentences are: which are made, and about how many seconds making the rest takes (counting what's
 *  ahead of them in the queue). */
export function progress(voice, texts) {
  const list = clean(texts)
  const keys = list.map(t => keyOf(voice, t))
  const have = new Set(tourAudio.have(keys))
  const left = list.filter((_, i) => !have.has(keys[i]))
  // (what's made before them: everything queued in front of their first sentence)
  const mine = new Set(keys)
  let before = 0
  for (const j of [...(busy ? [busy] : []), ...lanes.now, ...lanes.first, ...lanes.ahead]) {
    if (mine.has(j.key)) break
    before += speechIn([j.text])
  }
  const rate = speed || FIRST_GUESS
  const loading = left.length && !maker?.loaded ? 8 : 0
  // (queued: how many of its sentences wait to be made, or are being made; none while nobody asked)
  const waits = keys.filter(k => queued.has(k) || busy?.key === k).length
  return { keys, ready: keys.length - left.length, total: keys.length, queued: waits, left: left.length ? Math.round(loading + (before + speechIn(left)) / rate) : 0, maker: status() }
}

/** The pack's voice tours speak in now (as the window last said), or none when they speak in another. */
export function voiceNow() {
  const v = loadConfig().tourVoice?.voice
  return known(v) ? v : ''
}

/** Claude's tours on every board, and the explanations to listen to, with what each says (a tour you made to present
 *  isn't spoken). */
export function tours() {
  return readBoard()
    .cards.filter(c => (c?.type === 'tour' && c.tour?.by !== 'you') || c?.type === 'listen')
    // (an explanation to listen to counts as one: its parts are said like a tour's stops)
    .map(c => ({ id: c.id, space: c.space, texts: tourSentences(c.type === 'listen' ? c.listen?.parts : c.tour?.stops) }))
    .filter(t => t.texts.length)
}

/** Every tour's audio, on every board: how many tours there are, how many are ready, and the sentences left (about
 *  how long they take). */
export function allProgress() {
  const voice = voiceNow()
  const all = tours()
  const ahead = !!loadConfig().tourVoice?.ahead
  if (!voice) return { voice, ahead, tours: all.length, ready: 0, sentences: 0, queued: 0, left: 0, maker: status() }
  const keyed = all.map(t => t.texts.map(x => ({ key: keyOf(voice, x), text: x })))
  const have = new Set(tourAudio.have(keyed.flat().map(k => k.key)))
  const missing = new Map()
  for (const t of keyed) for (const k of t) if (!have.has(k.key)) missing.set(k.key, k.text)
  const rate = speed || FIRST_GUESS
  return {
    voice,
    ahead,
    tours: all.length,
    ready: keyed.filter(t => t.every(k => have.has(k.key))).length,
    sentences: missing.size,
    queued: [...missing.keys()].filter(k => queued.has(k) || busy?.key === k).length,
    left: missing.size ? Math.round((maker?.loaded ? 0 : 8) + speechIn([...missing.values()]) / rate) : 0,
    maker: status(),
  }
}

/** Every tour's audio asked for, on every board (first: before the others waiting). */
export function wantAll({ first = false } = {}) {
  const voice = voiceNow()
  if (voice) want(voice, tours().flatMap(t => t.texts), { first })
  return allProgress()
}

/** The sentences of the first tours whose audio fits in that many bytes, a tour at a time (each second of a clip is about
 *  48 KB: 24,000 samples of two bytes). */
export function fitting(perTour, bytes) {
  const out = []
  const counted = new Set()
  let left = bytes
  for (const texts of perTour) {
    const need = speechIn(texts.filter(t => !counted.has(t))) * 48_000
    if (need > left) continue
    left -= need
    for (const t of texts) counted.add(t)
    out.push(...texts)
  }
  return out
}

/** With "Make tour audio ahead" on: every tour's audio asked for, by itself (as tours come, and when Cockpit starts). */
export function autoMake() {
  if (paused || !loadConfig().tourVoice?.ahead || !voicepack.isReady() || failureNow()) return
  try {
    // (no more than there is room to keep: past it, each clip made would push out another tour's, to be made again)
    const voice = voiceNow()
    if (voice) want(voice, fitting(tours().map(t => t.texts), tourAudio.usage().cap * 0.9))
  } catch (e) {
    log(`voice pack: making tours ahead: ${e.message}`)
  }
}
let soon = 0
/** autoMake a moment from now (a board saved again and again asks once). */
export function autoMakeSoon(ms = 5000) {
  clearTimeout(soon)
  soon = setTimeout(autoMake, ms)
  soon.unref?.()
}

/** A WAV clip's sound and how it is laid down (the maker's are 16-bit mono PCM; any other kind is refused). */
function pcmOf(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null
  let fmt = null
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(at + 8), channels: buf.readUInt16LE(at + 10), rate: buf.readUInt32LE(at + 12), bits: buf.readUInt16LE(at + 22) }
    if (id === 'data' && fmt) return { ...fmt, data: buf.subarray(at + 8, Math.min(buf.length, at + 8 + size)) }
    at += 8 + size + (size % 2)
  }
  return null
}

/**
 * One audio file of what was made, in order: a short pause between sentences, a longer one between parts (to listen to
 * away from the board). Every sentence's clip must be made already: throws, saying how many aren't, when some aren't.
 */
export function joined(voice, groups) {
  if (!known(voice)) throw new Error('Not a voice of the natural voices')
  const parts = (Array.isArray(groups) ? groups : []).map(clean).filter(g => g.length).slice(0, 40)
  if (!parts.length) throw new Error('Nothing to join')
  const files = parts.map(g => g.map(t => tourAudio.get(keyOf(voice, t))))
  const missing = files.flat().filter(f => !f).length
  if (missing) throw new Error(`${missing} of its sentences aren't made yet: make its audio first`)
  let head = null
  const chunks = []
  const silence = seconds => Buffer.alloc(Math.round(head.rate * seconds) * head.channels * (head.bits / 8))
  files.forEach((g, i) => {
    if (i) chunks.push(silence(0.9))
    g.forEach((f, j) => {
      const pcm = pcmOf(fs.readFileSync(f))
      if (!pcm || pcm.format !== 1) throw new Error('A clip is not a WAV file Cockpit made')
      head ??= pcm
      if (pcm.rate !== head.rate || pcm.channels !== head.channels || pcm.bits !== head.bits) throw new Error('The clips were made differently: make its audio again')
      if (j) chunks.push(silence(0.35))
      chunks.push(pcm.data)
    })
  })
  const data = Buffer.concat(chunks)
  const out = Buffer.alloc(44)
  const block = head.channels * (head.bits / 8)
  out.write('RIFF', 0, 'ascii')
  out.writeUInt32LE(36 + data.length, 4)
  out.write('WAVE', 8, 'ascii')
  out.write('fmt ', 12, 'ascii')
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(head.channels, 22)
  out.writeUInt32LE(head.rate, 24)
  out.writeUInt32LE(head.rate * block, 28)
  out.writeUInt16LE(block, 32)
  out.writeUInt16LE(head.bits, 34)
  out.write('data', 36, 'ascii')
  out.writeUInt32LE(data.length, 40)
  return Buffer.concat([out, data])
}

/** Queues the sentences not made yet. `first`: before the others waiting (in the order given). */
export function want(voice, texts, { first = false } = {}) {
  if (!known(voice) || !voicepack.isReady() || failureNow()) return progress(voice, texts)
  // (asked for by the person, or for a card just made: Stop is over)
  if (first) paused = false
  const list = clean(texts)
  const keys = list.map(t => keyOf(voice, t))
  const have = new Set(tourAudio.have(keys))
  const jobs = []
  list.forEach((text, i) => {
    const key = keys[i]
    if (have.has(key) || busy?.key === key) return
    jobs.push(queued.get(key) ?? { key, text, voice, waiters: [] })
  })
  if (first) {
    // (taken out from wherever they waited, and put at the front of the tours asked for first)
    const mine = new Set(jobs.map(j => j.key))
    for (const lane of [lanes.first, lanes.ahead]) for (let i = lane.length - 1; i >= 0; i--) if (mine.has(lane[i].key)) lane.splice(i, 1)
    lanes.first.unshift(...jobs.filter(j => !lanes.now.includes(j)))
  } else for (const j of jobs) if (!queued.has(j.key)) lanes.ahead.push(j)
  for (const j of jobs) queued.set(j.key, j)
  pump()
  return progress(voice, texts)
}

/** One sentence's clip, made now if it isn't yet (before anything else waiting): its key, once it's there. */
export function say(voice, text) {
  const t = String(text ?? '').trim()
  if (!known(voice)) return Promise.reject(new Error('Not a voice of the voice pack'))
  if (!t) return Promise.reject(new Error('Nothing to say'))
  if (!voicepack.isReady()) return Promise.reject(new Error("The voice pack isn't here"))
  if (failureNow()) return Promise.reject(new Error(failure))
  paused = false
  const key = keyOf(voice, t)
  if (tourAudio.have([key]).length) return Promise.resolve(key)
  return new Promise((resolve, reject) => {
    let job = busy?.key === key ? busy : queued.get(key)
    if (!job) {
      job = { key, text: t, voice, waiters: [] }
      queued.set(key, job)
    }
    job.waiters.push({ resolve, reject })
    if (job !== busy && !lanes.now.includes(job)) {
      for (const lane of [lanes.first, lanes.ahead]) {
        const i = lane.indexOf(job)
        if (i >= 0) lane.splice(i, 1)
      }
      lanes.now.push(job)
    }
    pump()
  })
}

// (a test runs a stand-in that answers at once)
let makerFile = () => appPath('server', 'lib', 'kokoro-maker.js')
export const _test = { maker: file => (makerFile = () => file), idle: ms => (idleMs = ms), failedAgo: ms => (failedAt = Date.now() - ms) }

function startMaker() {
  const pack = voicepack.packDir()
  const child = fork(makerFile(), [], {
    env: { ...process.env, COCKPIT_VOICE_PACK: pack, COCKPIT_ORT: path.join(pack, ...voicepack.BINDING.split('/')) },
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  })
  let said = ''
  child.stderr?.on('data', d => (said = (said + d).slice(-2000)))
  const m = { child, loaded: false }
  m.ready = new Promise((resolve, reject) => {
    child.on('message', msg => {
      if (msg?.ready) {
        m.loaded = true
        fails = 0
        log(`voice pack: Kokoro loaded in ${(msg.ms / 1000).toFixed(1)} s`)
        resolve()
      } else if (msg?.failed) reject(new Error(msg.failed))
      else if (msg?.id) {
        const w = waiting.get(msg.id)
        waiting.delete(msg.id)
        if (msg.error) w?.reject(new Error(msg.error))
        else w?.resolve(msg)
      }
    })
    child.on('exit', code => {
      const why = new Error(`Kokoro stopped${code ? ` (${code})` : ''}${said.trim() ? `: ${said.trim().split('\n').pop()}` : ''}`)
      reject(why)
      for (const w of waiting.values()) w.reject(why)
      waiting.clear()
      if (maker === m) maker = null
    })
  })
  m.ready.catch(() => {})
  return m
}

function stopMaker() {
  clearTimeout(idle)
  const m = maker
  maker = null
  if (m) m.stopped = true
  try {
    m?.child.kill()
  } catch {}
}

/** Stop: what is waiting is dropped and the maker stops; what was made stays. Nothing more is made by itself until
 *  audio is asked for again. */
export function stop() {
  paused = true
  if (busy) busy.dropped = true
  drop(new Error('Stopped'))
  stopMaker()
  return status()
}

/** Try again (after the natural voice failed): the failure is forgotten and the maker starts anew when next asked. */
export function retry() {
  failure = ''
  fails = 0
  paused = false
  autoMakeSoon(300)
  return status()
}

const make = (m, job) =>
  new Promise((resolve, reject) => {
    const id = ++seq
    waiting.set(id, { resolve, reject })
    m.child.send({ id, text: job.text, voice: job.voice })
  })

async function pump() {
  if (busy) return
  const job = lanes.now.shift() ?? lanes.first.shift() ?? lanes.ahead.shift()
  if (!job) {
    clearTimeout(idle)
    if (maker) idle = setTimeout(stopMaker, idleMs)
    return
  }
  clearTimeout(idle)
  busy = job
  queued.delete(job.key)
  if (!maker) maker = startMaker()
  const m = maker
  try {
    await m.ready
    const { wav, ms } = await make(m, job)
    const buf = Buffer.from(wav.buffer ?? wav, wav.byteOffset ?? 0, wav.byteLength ?? wav.length)
    // how fast this computer makes speech: seconds of audio a second (16-bit at 24 kHz: 48,000 bytes a second)
    const made = (buf.length - 44) / 48000 / Math.max(0.05, ms / 1000)
    speed = speed ? speed * 0.7 + made * 0.3 : made
    tourAudio.put(job.key, buf)
    for (const w of job.waiters) w.resolve(job.key)
  } catch (e) {
    for (const w of job.waiters) w.reject(e)
    // the maker won't start here (twice in a row): nothing more is tried until the pack changes
    // (a maker stopped on purpose, by Stop or the pack going, isn't failing)
    if (!m.loaded && !m.stopped) {
      fails++
      if (fails >= 2) {
        failure = `Kokoro won't start on this computer: ${e.message}`
        failedAt = Date.now()
        log(`voice pack: ${failure}`)
        drop(new Error(failure))
      }
    }
  } finally {
    busy = null
    if (!failure) setImmediate(pump)
  }
}

/** Everything waiting dropped (each asking for it told why). */
function drop(why) {
  for (const lane of Object.values(lanes)) for (const j of lane.splice(0)) for (const w of j.waiters) w.reject(why)
  queued.clear()
}

/** The pack taken off, or the clips cleared: nothing more is made of what was asked, and the maker stops. */
export function reset() {
  drop(new Error('The voice pack was taken off'))
  stopMaker()
  failure = ''
  fails = 0
  paused = false
}

export function setLog(fn) {
  log = fn
}

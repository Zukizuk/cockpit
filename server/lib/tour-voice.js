// Tour audio made by Cockpit: the voice pack's Kokoro (kokoro-maker.js, a process of its own) turns each sentence of a
// tour into a clip, kept by tour-audio.js, so the tour plays at once. The window asks for a tour's sentences as soon as
// the tour is on the board; they are made here one after another, carrying on after the window is closed.
//
// What goes first: a sentence a tour needs to say now, then a tour asked for first (the one offered or playing, or Make
// it first on its card), then the others in the order they came. The maker starts when there is something to make
// (its model takes a few seconds to load) and stops a minute after the last clip, giving back the memory it took.
import crypto from 'node:crypto'
import { fork } from 'node:child_process'
import path from 'node:path'
import { appPath } from './app-root.js'
import * as tourAudio from './tour-audio.js'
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
  return {
    state: failure ? 'failed' : busy ? (maker?.loaded ? 'making' : 'starting') : maker ? 'idle' : 'off',
    ...(failure ? { error: failure } : {}),
    queued: queued.size + (busy ? 1 : 0),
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
  return { keys, ready: keys.length - left.length, total: keys.length, left: left.length ? Math.round(loading + (before + speechIn(left)) / rate) : 0, maker: status() }
}

/** Queues the sentences not made yet. `first`: before the others waiting (in the order given). */
export function want(voice, texts, { first = false } = {}) {
  if (!known(voice) || !voicepack.isReady() || failure) return progress(voice, texts)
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
  if (failure) return Promise.reject(new Error(failure))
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
export const _test = { maker: file => (makerFile = () => file), idle: ms => (idleMs = ms) }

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
  try {
    m?.child.kill()
  } catch {}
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
    if (!m.loaded) {
      fails++
      if (fails >= 2) {
        failure = `Kokoro won't start on this computer: ${e.message}`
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
}

export function setLog(fn) {
  log = fn
}

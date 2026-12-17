// The voice pack: Kokoro, a voice that runs on this computer (in Cockpit's window, see web/src/kokoro.worker.ts), so a
// tour's words can be made into audio ahead and kept. Nobody gets it unless they ask for it (Settings > Voice): then its
// files come down once, each checked against the size and SHA-256 pinned here, and it can be taken off again at any
// time, with the audio it made.
//
// The download is built like the app's update (updates.js): a dropped or stalled connection is tried again and carries
// on where it stopped (a Range request, from the part file kept on disk, so even a restart of Cockpit resumes it); a file
// that doesn't match its checksum is fetched again from the start; Cancel stops it at once (what came is kept, for next
// time); its progress shows as it goes.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DATA_DIR } from './config.js'
import { netProblem } from './updates.js'

const MODEL = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231'
// (what runs it in the window: kokoro-js's self-contained web build, and the onnxruntime-web 1.22.0-dev.20250409 it
// was built with, as @huggingface/transformers 3.8.1 ships it: the same engine, so these two files go together)
const KOKORO_JS = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js'
const ENGINE = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist'

/** The voices in the pack: English ones, US and UK, each a small file. */
export const VOICES = [
  { id: 'af_heart', name: 'Heart', accent: 'US', gender: 'woman' },
  { id: 'af_bella', name: 'Bella', accent: 'US', gender: 'woman' },
  { id: 'am_michael', name: 'Michael', accent: 'US', gender: 'man' },
  { id: 'am_puck', name: 'Puck', accent: 'US', gender: 'man' },
  { id: 'bf_emma', name: 'Emma', accent: 'UK', gender: 'woman' },
  { id: 'bm_george', name: 'George', accent: 'UK', gender: 'man' },
]
const VOICE_SUMS = {
  af_heart: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
  af_bella: 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b',
  am_michael: '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
  am_puck: 'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0',
  bf_emma: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
  bm_george: 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc',
}

/** Every file of the pack: where it is kept (path), where it comes from, its size and SHA-256. */
export const PACK = {
  id: 'kokoro-82m-q8-2',
  files: [
    { path: 'kokoro/config.json', url: `${MODEL}/config.json`, size: 44, sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f' },
    { path: 'kokoro/tokenizer.json', url: `${MODEL}/tokenizer.json`, size: 3497, sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34' },
    { path: 'kokoro/tokenizer_config.json', url: `${MODEL}/tokenizer_config.json`, size: 113, sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20' },
    ...VOICES.map(v => ({ path: `voices/${v.id}.bin`, url: `${MODEL}/voices/${v.id}.bin`, size: 522240, sha256: VOICE_SUMS[v.id] })),
    { path: 'engine/kokoro.web.js', url: KOKORO_JS, size: 2135146, sha256: '6067712fe4c43cdb36c762f860a5ab8d96ea1d9c8882466438eb9f3d0d20be8f' },
    { path: 'ort/ort-wasm-simd-threaded.jsep.mjs', url: `${ENGINE}/ort-wasm-simd-threaded.jsep.mjs`, size: 44484, sha256: '08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9' },
    { path: 'ort/ort-wasm-simd-threaded.jsep.wasm', url: `${ENGINE}/ort-wasm-simd-threaded.jsep.wasm`, size: 21596019, sha256: 'c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39' },
    { path: 'kokoro/onnx/model_quantized.onnx', url: `${MODEL}/onnx/model_quantized.onnx`, size: 92361116, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478' },
  ],
}

// (a test points these elsewhere: its own small pack, a folder of its own)
let pack = PACK
let root = () => path.join(DATA_DIR, 'voice-pack')
export const _test = {
  use(p, dir) {
    pack = p
    root = () => dir
    state = null
  },
}
export const packDir = () => root()
const readyFile = () => path.join(root(), 'ready.json')
export const totalSize = () => pack.files.reduce((s, f) => s + f.size, 0)

// what is going on now: idle, downloading (with progress), or failed (with why); ready is read from disk
let state = null
let ctl = null

/** Ready: every file there and checked (ready.json is written only then, for this pack). */
export function isReady() {
  try {
    const r = JSON.parse(fs.readFileSync(readyFile(), 'utf8'))
    return r.id === pack.id && pack.files.every(f => fs.statSync(path.join(root(), f.path)).size === f.size)
  } catch {
    return false
  }
}

/** The space the pack's folder takes now (what came so far, while it downloads). */
function onDisk() {
  let n = 0
  const walk = d => {
    let es = []
    try {
      es = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of es) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else
        try {
          n += fs.statSync(p).size
        } catch {}
    }
  }
  walk(root())
  return n
}

export function status() {
  const ready = isReady()
  return {
    id: pack.id,
    size: totalSize(),
    voices: VOICES.map(v => ({ ...v })),
    state: state?.state === 'downloading' ? 'downloading' : ready ? 'ready' : state?.state === 'failed' ? 'failed' : 'none',
    ...(state?.state === 'downloading' ? { progress: { received: state.received, total: totalSize(), file: state.file, attempt: state.attempt } } : {}),
    ...(state?.state === 'failed' && !ready ? { error: state.error } : {}),
    onDisk: onDisk(),
  }
}

/** SHA-256 of a file on disk, read as a stream (the model is 92 MB). */
function sumOf(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(file)
      .on('data', d => h.update(d))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

/**
 * Fetches one file into `<path>.part`, carrying on from what the part file already has, tried again when the
 * connection drops or stalls; then checks its size and SHA-256 and puts it in place. A checksum that doesn't match
 * throws the part away (it comes again from the start).
 */
async function fetchFile(f, { get, tries, wait, stall, signal, onBytes }) {
  const dest = path.join(root(), f.path)
  const part = `${dest}.part`
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  let lastProblem
  let tried = 0
  for (let attempt = 1; attempt <= tries; attempt++) {
    tried = attempt
    if (signal.aborted) throw signal.reason
    let have = 0
    try {
      have = fs.statSync(part).size
    } catch {}
    if (have > f.size) {
      fs.rmSync(part, { force: true })
      have = 0
    }
    state.attempt = attempt
    onBytes(have)
    const quietCtl = new AbortController()
    const both = AbortSignal.any([signal, quietCtl.signal])
    const aborted = new Promise((_, reject) => both.addEventListener('abort', () => reject(both.reason), { once: true }))
    aborted.catch(() => {})
    let timer
    let reader
    let out
    const quiet = () => {
      clearTimeout(timer)
      timer = setTimeout(() => quietCtl.abort(new Error(`the download stalled (nothing came for ${Math.round(stall / 1000)} s)`)), stall)
    }
    try {
      if (have < f.size) {
        quiet()
        const headers = { 'User-Agent': 'Cockpit', ...(have ? { Range: `bytes=${have}-` } : {}) }
        const r = await Promise.race([get(f.url, { headers, signal: both, redirect: 'follow' }), aborted])
        if (!r.ok) throw new Error(`the download failed (${r.status})`)
        // the server sent it all again (no Range): start the part file over
        if (have && r.status !== 206) have = 0
        out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' })
        reader = r.body.getReader()
        for (;;) {
          quiet()
          const { done, value } = await Promise.race([reader.read(), aborted])
          if (done) break
          if (!out.write(value)) await new Promise(res => out.once('drain', res))
          have += value.length
          onBytes(have)
        }
        clearTimeout(timer)
        await new Promise((res, rej) => out.end(err => (err ? rej(err) : res())))
      }
      const size = fs.statSync(part).size
      if (size !== f.size) {
        if (size > f.size) fs.rmSync(part, { force: true })
        throw new Error(`the download was incomplete (${size} of ${f.size} bytes)`)
      }
      if ((await sumOf(part)) !== f.sha256) {
        fs.rmSync(part, { force: true })
        throw new Error("the download doesn't match what was expected (checksum)")
      }
      fs.renameSync(part, dest)
      return
    } catch (e) {
      clearTimeout(timer)
      reader?.cancel().catch(() => {})
      if (out && !out.closed) await new Promise(res => out.end(res))
      // Cancel: stop now, the part file kept for next time
      if (signal.aborted) throw signal.reason
      const why = quietCtl.signal.aborted && quietCtl.signal.reason instanceof Error ? quietCtl.signal.reason : e
      lastProblem = /download (failed|was incomplete|stalled|doesn't match)/.test(why.message || '') ? why : new Error(netProblem(why).replace("GitHub couldn't be reached", "the download site couldn't be reached"))
      // a refusal (404 and the like) isn't tried again
      if (/download failed \(4\d\d\)/.test(lastProblem.message)) break
      if (attempt < tries) await new Promise(r => setTimeout(r, wait * attempt))
    }
  }
  throw new Error(`${lastProblem.message}${tried > 1 ? ` (after ${tried} tries)` : ''}`)
}

/**
 * Downloads what of the pack isn't there yet, one file after another, and answers at once: status() shows the
 * progress, then ready or failed. A file already there and checked isn't fetched again.
 */
export function download({ get = fetch, tries = 5, wait = 2000, stall = 45_000, log = () => {} } = {}) {
  if (state?.state === 'downloading') return status()
  if (isReady()) return status()
  ctl = new AbortController()
  const signal = ctl.signal
  const done = new Set()
  state = { state: 'downloading', received: 0, file: '', attempt: 1 }
  const base = () => pack.files.filter(f => done.has(f.path)).reduce((s, f) => s + f.size, 0)
  ;(async () => {
    try {
      for (const f of pack.files) {
        const dest = path.join(root(), f.path)
        // there already and the right size: checked once more, then kept
        if (fs.existsSync(dest) && fs.statSync(dest).size === f.size && (await sumOf(dest)) === f.sha256) {
          done.add(f.path)
          state.received = base()
          continue
        }
        fs.rmSync(dest, { force: true })
        state.file = f.path
        await fetchFile(f, { get, tries, wait, stall, signal, onBytes: n => (state.received = base() + n) })
        done.add(f.path)
        state.received = base()
      }
      fs.writeFileSync(readyFile(), JSON.stringify({ id: pack.id, at: new Date().toISOString() }))
      log(`voice pack: ready (${pack.id})`)
      state = null
    } catch (e) {
      if (signal.aborted) {
        log('voice pack: download cancelled')
        state = null
      } else {
        log(`voice pack: download failed: ${e.message}`)
        state = { state: 'failed', error: e.message }
      }
    } finally {
      ctl = null
    }
  })()
  return status()
}

/** Stops a download now; what came is kept, so Download again carries on from there. */
export function cancel() {
  ctl?.abort(new Error('cancelled'))
  return status()
}

/** Takes the pack off this computer (and the tour audio it made): stops a download first. */
export async function remove() {
  if (ctl) {
    ctl.abort(new Error('cancelled'))
    // (the download lets go of its files)
    for (let i = 0; i < 40 && ctl; i++) await new Promise(r => setTimeout(r, 50))
  }
  state = null
  fs.rmSync(root(), { recursive: true, force: true })
  return status()
}

/** A file of the pack, for the window to load (only once the pack is ready, and only the pack's own files). */
export function fileOf(rel) {
  const f = pack.files.find(x => x.path === rel)
  if (!f || !isReady()) return null
  return path.join(root(), f.path)
}

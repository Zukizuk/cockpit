// Kokoro, the voice pack's voice, making speech: a process of its own (tour-voice.js starts it and stops it when there
// is nothing to make), so a sentence being made, which keeps the processor busy for seconds, never holds up Cockpit's
// server, and the 1 GB or so the model takes is given back when it's done. It runs below normal priority: the computer
// stays as quick as it was while it works.
//
// Everything comes from the voice pack on disk (COCKPIT_VOICE_PACK): the model, the voices, and the native engine
// (COCKPIT_ORT, loaded by server/vendor/onnxruntime-node). Nothing is fetched from anywhere and nothing is cached.
//
// In (from the server):  { id, text, voice }
// Out:                   { ready: true, ms } once the model is loaded; { id, wav, ms } (16-bit WAV) or { id, error }
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const PACK = process.env.COCKPIT_VOICE_PACK
try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL)
} catch {}

// where kokoro-js asks for the model and the voices: answered from the pack instead
const HUB = /^https:\/\/huggingface\.co\/onnx-community\/Kokoro-82M-v1\.0-ONNX\/resolve\/[^/]+\/(.+)$/
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url
  const m = HUB.exec(String(url || ''))
  if (!m) throw new Error(`The voice pack fetches nothing (${String(url).slice(0, 80)})`)
  const rel = m[1].startsWith('voices/') ? m[1] : `kokoro/${m[1]}`
  const file = path.join(PACK, ...rel.split('/'))
  if (!fs.existsSync(file)) return new Response(null, { status: 404 })
  return new Response(fs.readFileSync(file))
}

// in Node, kokoro-js reads a voice from a voices folder beside its own code (which the release doesn't have): the pack's
const readFile = fsp.readFile
fsp.readFile = (file, ...rest) => {
  const m = /[\\/]voices[\\/]([a-z]{2}_[a-z]+)\.bin$/.exec(String(file))
  return readFile(m ? path.join(PACK, 'voices', `${m[1]}.bin`) : file, ...rest)
}

/** A WAV of 16-bit samples (half the size of the 32-bit one kokoro-js makes, and no worse to hear). */
function wav16(samples, rate) {
  const buf = Buffer.alloc(44 + samples.length * 2)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + samples.length * 2, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    buf.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), 44 + i * 2)
  }
  return buf
}

const send = m => process.send?.(m)
let tts
try {
  const t0 = performance.now()
  const { env } = await import('@huggingface/transformers')
  env.allowLocalModels = false
  env.useBrowserCache = false
  env.useFSCache = false
  const { KokoroTTS } = await import('kokoro-js')
  tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'fp32', device: 'cpu' })
  send({ ready: true, ms: Math.round(performance.now() - t0) })
} catch (e) {
  send({ failed: String(e?.message || e) })
  process.exit(1)
}

// one sentence at a time, in the order asked
let chain = Promise.resolve()
process.on('message', ({ id, text, voice } = {}) => {
  chain = chain.then(async () => {
    try {
      const t0 = performance.now()
      const audio = await tts.generate(String(text || ''), { voice, speed: 1 })
      send({ id, wav: wav16(audio.audio, audio.sampling_rate), ms: Math.round(performance.now() - t0) })
    } catch (e) {
      send({ id, error: String(e?.message || e) })
    }
  })
})
// (the server went: so does this)
process.on('disconnect', () => process.exit(0))

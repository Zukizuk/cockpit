// Kokoro, the voice in the voice pack, run here, off the page: it turns a sentence into a short WAV. Everything it needs
// comes from the pack Cockpit downloaded (/api/voice-pack/files/...): the engine (kokoro-js's web build and the
// onnxruntime-web it was built with), the model and the voices. Nothing is fetched from anywhere else, and nothing is
// kept in the browser's own cache (the pack is on disk already; Remove in Settings takes it all off).
//
// In: { id, text, voice }   Out: { id, wav } (16-bit, at the model's rate) or { id, error }

const scope = self as any
const BASE = new URL('/api/voice-pack/files/', scope.location.origin).href
// where kokoro-js asks for the model and the voices; answered from the pack instead
const HUB = /^https:\/\/huggingface\.co\/onnx-community\/Kokoro-82M-v1\.0-ONNX\/resolve\/[^/]+\/(.+)$/

let tts: Promise<any> | null = null
function load() {
  if (tts) return tts
  // (no copy of the 92 MB model in Cache Storage: kokoro-js and transformers.js keep one there; given a cache that
  // keeps nothing, they find nothing in it and fetch from the pack, quietly)
  const none = { match: async () => undefined, put: async () => {}, delete: async () => false, keys: async () => [] }
  try {
    Object.defineProperty(scope, 'caches', { value: { open: async () => none, has: async () => false, delete: async () => false, keys: async () => [], match: async () => undefined }, configurable: true })
  } catch {}
  const real = scope.fetch.bind(scope)
  scope.fetch = (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url
    const m = HUB.exec(String(url || ''))
    if (!m) return real(input, init)
    const rel = m[1].startsWith('voices/') ? m[1] : `kokoro/${m[1]}`
    return real(BASE + rel, { signal: init?.signal })
  }
  tts = (async () => {
    const mod = await import(/* @vite-ignore */ `${BASE}engine/kokoro.web.js`)
    mod.env.wasmPaths = `${BASE}ort/`
    return mod.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'wasm' })
  })()
  tts.catch(() => (tts = null))
  return tts
}

/** A WAV of 16-bit samples (half the size of the 32-bit one kokoro-js makes, and no worse to hear). */
function wav16(samples: Float32Array, rate: number) {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const v = new DataView(buf)
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  v.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  text(36, 'data')
  v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return buf
}

scope.onmessage = async (e: MessageEvent) => {
  const { id, text, voice } = e.data || {}
  try {
    const model = await load()
    if (!text) return scope.postMessage({ id, ready: true })
    const audio = await model.generate(text, { voice, speed: 1 })
    const wav = wav16(audio.audio, audio.sampling_rate)
    scope.postMessage({ id, wav }, [wav])
  } catch (err: any) {
    scope.postMessage({ id, error: String(err?.message || err) })
  }
}

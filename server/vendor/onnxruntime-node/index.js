// onnxruntime-node as transformers.js asks for it (the voice pack's Kokoro runs on it, server/lib/kokoro-maker.js),
// without the 200 MB npm package: its JavaScript is the small part below, and its native engine (onnxruntime_binding.node
// and the onnxruntime library beside it, for this computer only) comes down with the voice pack, checked
// (server/lib/voicepack.js). COCKPIT_ORT names the binding's file; the library next to it is found by the system.
//
// What it does is onnxruntime-node 1.21.0's own dist/backend.js and binding.js: one backend, 'cpu', whose sessions run
// in the native engine.
import { createRequire } from 'node:module'
import * as ort from 'onnxruntime-common'

export * from 'onnxruntime-common'

const file = process.env.COCKPIT_ORT
if (!file) throw new Error("The voice pack's engine isn't there (COCKPIT_ORT)")
const binding = createRequire(import.meta.url)(file)

let started = false
const start = () => {
  if (started) return
  started = true
  // (2: warnings and worse)
  binding.initOrtOnce(2, ort.Tensor)
}

class Session {
  #s
  constructor(pathOrBuffer, options) {
    start()
    this.#s = new binding.InferenceSession()
    if (typeof pathOrBuffer === 'string') this.#s.loadModel(pathOrBuffer, options)
    else this.#s.loadModel(pathOrBuffer.buffer, pathOrBuffer.byteOffset, pathOrBuffer.byteLength, options)
    this.inputNames = this.#s.inputNames
    this.outputNames = this.#s.outputNames
  }
  async dispose() {
    this.#s.dispose()
  }
  startProfiling() {}
  endProfiling() {
    this.#s.endProfiling()
  }
  async run(feeds, fetches, options) {
    return this.#s.run(feeds, fetches, options)
  }
}

const backend = {
  async init() {},
  async createInferenceSessionHandler(pathOrBuffer, options) {
    return new Session(pathOrBuffer, options || {})
  },
}
ort.registerBackend('cpu', backend, 100)
export const listSupportedBackends = () => [{ name: 'cpu', bundled: true }]

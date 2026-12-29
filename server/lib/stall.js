// Says in the log that the server is stuck while it still is. A timer in the server's own thread only runs once the
// stall is over, so a server that never came back (stopped by the next copy that starts) left nothing in the log.
import { Worker } from 'node:worker_threads'

// The watcher's own thread, as source (the release bundles the server, so there is no file of its own to start)
const WATCHER = `
const fs = require('node:fs')
const { parentPort, workerData: d } = require('node:worker_threads')
const beat = new BigInt64Array(d.beat)
let last = 'none'
let seen = 0n
let said = 0n
parentPort.on('message', m => (last = m))
setInterval(() => {
  const at = Atomics.load(beat, 0)
  const still = Date.now() - Number(at)
  if (still <= d.after) return void (seen = 0n)
  // (two looks in a row: just after the PC wakes from sleep the server hasn't had its turn yet)
  if (seen !== at) return void (seen = at)
  if (said === at) return
  said = at
  try {
    fs.appendFileSync(d.file, new Date().toISOString() + ' The server is stuck: nothing for ' + (still / 1000).toFixed(1) + ' s (last request: ' + last + ')\\n')
  } catch {}
}, d.every)
`

/** Watches this thread from another one, and writes to `file` when it has had no turn for `after` ms. Returns what
 * takes note of each request, and stop(). */
export function watchStalls(file, { after = 3000, every = 1000 } = {}) {
  const shared = new SharedArrayBuffer(8)
  const beat = new BigInt64Array(shared)
  const tick = () => Atomics.store(beat, 0, BigInt(Date.now()))
  tick()
  const timer = setInterval(tick, Math.min(500, every))
  timer.unref()
  const worker = new Worker(WATCHER, { eval: true, execArgv: [], workerData: { beat: shared, file, after, every } })
  worker.on('error', () => {})
  worker.unref()
  return {
    request: line => worker.postMessage(line),
    stop: () => (clearInterval(timer), worker.terminate()),
  }
}

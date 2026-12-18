// A stand-in for server/lib/kokoro-maker.js in tests: loads at once, and answers each sentence with a short silent
// WAV after a moment, writing down the order it made them in (FAKE_MAKER_LOG). FAKE_MAKER_FAIL: it won't start.
import fs from 'node:fs'

if (process.env.FAKE_MAKER_FAIL) {
  process.send?.({ failed: 'no engine for this computer' })
  process.exit(1)
}
const wav = n => {
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0, 'ascii')
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8, 'ascii')
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(24000, 24)
  b.writeUInt32LE(48000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii')
  b.writeUInt32LE(n * 2, 40)
  return b
}
process.send?.({ ready: true, ms: 5 })
let chain = Promise.resolve()
process.on('message', ({ id, text }) => {
  chain = chain.then(async () => {
    await new Promise(r => setTimeout(r, 60))
    if (process.env.FAKE_MAKER_LOG) fs.appendFileSync(process.env.FAKE_MAKER_LOG, `${text}\n`)
    process.send?.({ id, wav: wav(12000), ms: 50 })
  })
})
process.on('disconnect', () => process.exit(0))

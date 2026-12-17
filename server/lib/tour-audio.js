// Tour audio made ahead with the voice pack (voicepack.js): one short WAV a sentence, named by a hash of its words, the
// voice and the speed, so the same sentence is made once and a changed one is made again. It never piles up: past
// CAP the clips used longest ago go first, a clip not played for 60 days goes, and Settings can clear it all (taking
// the voice pack off clears it too).
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './config.js'

const CAP = 150 * 1024 * 1024
const UNUSED_DAYS = 60
const MAX_CLIP = 8 * 1024 * 1024
let root = () => path.join(DATA_DIR, 'tour-audio')
export const _test = { use: dir => (root = () => dir) }

const KEY_RE = /^[0-9a-f]{16,64}$/
const fileOf = key => path.join(root(), `${key}.wav`)
export const validKey = key => KEY_RE.test(String(key || ''))

function clips() {
  let names = []
  try {
    names = fs.readdirSync(root()).filter(n => n.endsWith('.wav'))
  } catch {
    return []
  }
  return names.flatMap(n => {
    try {
      const st = fs.statSync(path.join(root(), n))
      return [{ file: path.join(root(), n), size: st.size, used: st.mtimeMs }]
    } catch {
      return []
    }
  })
}

/** How much the clips take, and how many there are. */
export function usage() {
  const all = clips()
  return { bytes: all.reduce((s, c) => s + c.size, 0), clips: all.length, cap: CAP }
}

/** Keeps it under the cap (the clips used longest ago go first) and drops clips not played for a long time. */
export function prune({ cap = CAP, now = Date.now() } = {}) {
  const all = clips().sort((a, b) => a.used - b.used)
  let total = all.reduce((s, c) => s + c.size, 0)
  let gone = 0
  for (const c of all) {
    const stale = now - c.used > UNUSED_DAYS * 86_400_000
    if (!stale && total <= cap) continue
    try {
      fs.rmSync(c.file, { force: true })
      total -= c.size
      gone++
    } catch {}
  }
  return gone
}

/** Keeps one clip (a WAV the window made). */
export function put(key, buf, { cap = CAP } = {}) {
  if (!validKey(key)) throw new Error('Not a clip name')
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.length > MAX_CLIP || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV clip')
  fs.mkdirSync(root(), { recursive: true })
  const tmp = `${fileOf(key)}.${process.pid}.tmp`
  fs.writeFileSync(tmp, buf)
  fs.renameSync(tmp, fileOf(key))
  prune({ cap })
  return { key, size: buf.length }
}

/** The clip's file, marked as used now (so the cap keeps it), or null. */
export function get(key) {
  if (!validKey(key)) return null
  const f = fileOf(key)
  try {
    const now = new Date()
    fs.utimesSync(f, now, now)
    return f
  } catch {
    return null
  }
}

/** Which of these clips are kept. */
export function have(keys) {
  return (Array.isArray(keys) ? keys : []).filter(k => validKey(k) && fs.existsSync(fileOf(k)))
}

/** Every clip gone. */
export function clear() {
  fs.rmSync(root(), { recursive: true, force: true })
  return usage()
}

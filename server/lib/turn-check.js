// Whether a Claude Code chat the board shows as working still is. Cockpit's hooks there say when a turn starts and
// ends, but a turn stopped with Esc, or a chat closed mid-turn, runs no end hook, and the pill went on saying
// "is working" for a quarter of an hour. So the server also looks at the chat itself, every few seconds while one
// shows as working: its process (run-<pid>) still there, and the end of its transcript (the hook passes its path):
// - the last thing in it is "[Request interrupted by user…]": stopped with Esc
// - the last thing is Claude's reply with stop_reason end_turn, and nothing has been written since for a while: done
//   (a Stop hook that keeps the chat going adds a message after it, so that one still counts as working)
import fs from 'node:fs'
import path from 'node:path'

const TAIL = 64 * 1024
/** How long a finished reply sits unchanged before the turn counts as over (the end hook usually says so first). */
export const SETTLED = 20_000

/** A path the hook may name: a Claude Code transcript (…/projects/…/<id>.jsonl), nothing else. */
export function isTranscript(p) {
  return typeof p === 'string' && path.isAbsolute(p) && p.endsWith('.jsonl') && /[\\/]projects[\\/]/.test(p) && p.length < 1000
}

/** The last user or assistant entry in the text of a transcript's tail (system lines, costs and the like skipped). */
export function lastEntry(text) {
  const lines = String(text || '').split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].trim()
    if (!l.startsWith('{')) continue
    let j
    try {
      j = JSON.parse(l)
    } catch {
      continue // the first line of the tail, cut in half
    }
    if (j.type === 'user' || j.type === 'assistant') return j
  }
  return null
}

const textOf = e => {
  const c = e?.message?.content
  if (typeof c === 'string') return c
  return Array.isArray(c) ? c.filter(x => x?.type === 'text').map(x => x.text || '').join('\n') : ''
}

/** From the transcript alone: 'interrupted', 'done', or null while it may still be at work. */
export function transcriptSays(text, mtimeMs, now = Date.now()) {
  const e = lastEntry(text)
  if (!e) return null
  if (e.type === 'user' && /^\[Request interrupted by user/.test(textOf(e).trim())) return 'interrupted'
  if (e.type === 'assistant' && e.message?.stop_reason === 'end_turn' && now - mtimeMs >= SETTLED) return 'done'
  return null
}

function processGone(chat) {
  const m = /^run-(\d+)$/.exec(chat || '')
  if (!m) return false
  try {
    process.kill(Number(m[1]), 0)
    return false
  } catch (e) {
    return e.code === 'ESRCH'
  }
}

/** Why a working turn is over ('closed', 'interrupted', 'done'), or null while it still looks at work. */
export function turnOver({ chat, transcript }, now = Date.now()) {
  if (processGone(chat)) return 'closed'
  if (!isTranscript(transcript)) return null
  let fd
  try {
    fd = fs.openSync(transcript, 'r')
    const { size, mtimeMs } = fs.fstatSync(fd)
    const len = Math.min(size, TAIL)
    const buf = Buffer.alloc(len)
    fs.readSync(fd, buf, 0, len, size - len)
    return transcriptSays(buf.toString('utf8'), mtimeMs, now)
  } catch {
    return null
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

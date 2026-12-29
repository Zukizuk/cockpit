// What the user sent from the board that its chat hasn't had yet: a Do it, a page's Send, a comment, a Tell Claude.
// Each is one entry with one of two ways out, said in `for`:
//   - 'listener': nobody was listening. It goes to the chat's next listener or, through Cockpit's hooks in Claude Code,
//     to its next prompt or turn end; one for no chat in particular goes to whoever listens next
//   - 'wake': a chat Cockpit runs itself was mid-turn. It starts that chat's next turn
// An entry is here until it is handed over (take*), dropped, or too old. Kept in ~/.cockpit/board-mail.json: a list in
// memory alone was lost when Cockpit updated or restarted, with the card already saying the chat had it.
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, writeFileAtomic } from './config.js'

const file = () => path.join(DATA_DIR, 'board-mail.json')
/** One for nobody in particular waits ten minutes; one addressed to a chat, a working day (its next prompt may be hours away). */
export const KEEP = { anyone: 10 * 60_000, chat: 8 * 3600_000 }
const MOST = 20 // for one chat (or for nobody in particular): the oldest of its own goes first, never another chat's

let mail = null
const all = () => {
  if (mail) return mail
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'))
    mail = (Array.isArray(j?.mail) ? j.mail : []).filter(m => m && typeof m === 'object' && (m.for === 'listener' ? m.payload : m.for === 'wake' && m.chat && typeof m.text === 'string'))
  } catch {
    mail = []
  }
  return mail
}
function set(list) {
  mail = list
  try {
    writeFileAtomic(file(), JSON.stringify({ mail }) + '\n')
  } catch {
    // (still handed over while Cockpit runs)
  }
}
const fresh = (m, now) => now - m.at <= (m.chat ? KEEP.chat : KEEP.anyone)
/** Takes out the entries `pick` says yes to, oldest first, and forgets the ones too old. */
function take(pick, { one = false, now = Date.now() } = {}) {
  const out = []
  const left = all().filter(m => {
    if (!fresh(m, now)) return false
    if ((one && out.length) || !pick(m)) return true
    out.push(m)
    return false
  })
  if (left.length !== all().length) set(left)
  return out
}
function add(entry) {
  const list = [...all(), entry]
  const same = list.filter(m => m.for === entry.for && m.chat === entry.chat && m.label === entry.label)
  set(same.length > MOST ? list.filter(m => m !== same[0]) : list)
}

/** Nobody was there to take it: kept for the chat's next listener (label and chat empty: for anyone's). */
export const keepForListener = (payload, { label = '', chat = '' } = {}, now = Date.now()) => add({ for: 'listener', payload, label, chat, at: now })
/**
 * The oldest that waits for this listener, or null. One addressed to a chat goes to that chat; where one side doesn't
 * say which chat it is, by label.
 */
export const takeForListener = (w, now) =>
  take(m => m.for === 'listener' && (m.chat && w.chat ? m.chat === w.chat : !m.label || w.label === m.label || w.from === m.label), { one: true, now })[0]?.payload ?? null
/** Drops what waits for a listener and is now told another way, or taken back. */
export const dropForListener = pick => void take(m => m.for === 'listener' && pick(m.payload))

/** A chat Cockpit runs is mid-turn: kept for its next one. */
export const keepForWake = (chat, text, now = Date.now()) => add({ for: 'wake', chat, label: '', text, at: now })
/** Everything that waits to start this chat's next turn, in the order sent. */
export const takeWakes = (chat, now) => take(m => m.for === 'wake' && m.chat === chat, { now }).map(m => m.text)
/** The chats something waits to start. */
export const chatsToWake = (now = Date.now()) => [...new Set(all().filter(m => m.for === 'wake' && fresh(m, now)).map(m => m.chat))]
/** For tests: read the file again, as a restart does. */
export const forget = () => (mail = null)

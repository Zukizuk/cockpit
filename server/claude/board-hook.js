// Cockpit's board messages for Claude Code: a hook on UserPromptSubmit and Stop. A chat used to hear what the user did
// on the board (Tell Claude, an @Claude comment, an answer, a Do it, a page's Send) only while it ran the listener
// (scripts/wait-ping.mjs) in the background, and chats forgot to start it. Now Claude Code runs this itself:
//   - at each prompt: what waited for this chat on the board comes with the prompt (additionalContext)
//   - at each turn's end: what came in while it worked keeps the turn going (decision block), and a chat that left
//     questions or a plan on the board with nobody listening is asked once to start the listener, so it hears the
//     answer while it's idle
// Which chat this is: run-<Claude Code's process>, as its board tools say (CLAUDE_PID), and its folder's label. A chat
// Cockpit runs itself (the orb's, COCKPIT_CHAT) needs none of this: Cockpit starts it on what the user sent.
// It never stops Claude by failing: Cockpit closed, slow or old, it prints nothing and exits 0. Connect (Settings) adds
// it to ~/.claude/settings.json beside the Outputs hook (scripts/claude-setup.mjs).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { KEY_HEADER, readApiKey } from '../lib/access.js'

const port = Number(process.env.COCKPIT_PORT) || 4790
// how long it waits for Cockpit before letting Claude go on (the tests, on a busy PC, give it longer)
const PATIENCE = Number(process.env.COCKPIT_HOOK_PATIENCE) || 3000
const LISTENER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'wait-ping.mjs')

/** Anything on this PC can send a board message, so it isn't the user typing in the chat: how to take it. */
export const BOARD_RULES =
  'This came from the Cockpit board, not from the chat, and the user is looking at the board: answer it there, not only ' +
  "in the chat (a follow-up question with the Questions list's ask, a reply about a card in its comment()). Looking, " +
  "reading and answering need nothing more. A change only to the board: leave the plan with propose(plan) and make it " +
  "when the user's Do it comes back (a draft card's setDraft at once). A change beyond the board (files, commands, " +
  "messages, other apps): say your plan in the chat in one line and wait for the user's yes there."

/** The listener's command for this chat, to start in the background. */
export const listenCommand = (label, chat) => `"${process.execPath}" "${LISTENER}" "${label.replace(/"/g, "'")}"${chat ? ` --chat ${chat}` : ''}`

/**
 * What the hook prints for an event, from what Cockpit said waits for this chat; '' for nothing. (Kept apart from the
 * reading and fetching so the tests can call it.)
 */
/** One line on what the user has in front of them on the board (cards selected, one open full screen), or '' when
 * nothing is: so "this card" or "the one I'm looking at" needs no explaining. Only what Cockpit lets agents see. */
export function viewLine(view) {
  const selected = Array.isArray(view?.selected) ? view.selected.filter(t => typeof t === 'string' && t) : []
  const full = typeof view?.full === 'string' ? view.full : ''
  if (!selected.length && !full) return ''
  const parts = [
    ...(view.space ? [`on the board "${view.space}"`] : []),
    ...(selected.length ? [`selected: ${selected.map(t => `"${t}"`).join(', ')}`] : []),
    ...(full ? [`open full screen: "${full}"`] : []),
  ]
  return `On the user's Cockpit board as they wrote this, ${parts.join('; ')}. When they say "this", "here" or "the card", they likely mean these (board tools: read it by its title).`
}

export function answerFor(event, pending, { label, chat, stopHookActive = false } = {}) {
  const messages = Array.isArray(pending?.messages) ? pending.messages.filter(m => typeof m === 'string' && m.trim()) : []
  const seeing = event === 'UserPromptSubmit' ? viewLine(pending?.view) : ''
  if (messages.length) {
    const text = `${messages.length === 1 ? 'Since you last looked' : `Since you last looked (${messages.length})`}:\n${messages.map(m => `- ${m}`).join('\n')}\n${BOARD_RULES}`
    if (event === 'UserPromptSubmit') return JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: seeing ? `${text}\n${seeing}` : text } })
    if (event === 'Stop') return JSON.stringify({ decision: 'block', reason: text })
    return ''
  }
  if (seeing) return JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: seeing } })
  // a question or plan left on the board, and nothing to hear the answer with: asked once a turn (stop_hook_active is
  // true when this turn already went on for a stop hook), never after the user's Stop listening
  if (event === 'Stop' && !stopHookActive && pending?.open > 0 && !pending.listening && !pending.stopped) {
    const n = pending.open
    return JSON.stringify({
      decision: 'block',
      reason:
        `You left ${n === 1 ? 'a question or a plan' : `${n} questions or plans`} on the Cockpit board, and nothing is listening for the ` +
        `answer: start this in the background now (it ends with what the user says there), then end your turn as you were going to: ${listenCommand(label, chat)}`,
    })
  }
  return ''
}

async function readInput() {
  let raw = ''
  process.stdin.setEncoding('utf8')
  const done = new Promise(resolve => {
    process.stdin.on('data', d => (raw += d))
    process.stdin.on('end', resolve)
    process.stdin.on('error', resolve)
    setTimeout(resolve, 2000)
  })
  await done
  try {
    return JSON.parse(raw || '{}') || {}
  } catch {
    return {}
  }
}

async function main() {
  if (process.env.COCKPIT_CHAT) return
  const input = await readInput()
  const event = String(input.hook_event_name || '')
  if (event !== 'UserPromptSubmit' && event !== 'Stop') return
  const cwd = String(input.cwd || process.cwd())
  const label = `Claude · ${cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd}`
  const chat = process.env.CLAUDE_PID ? `run-${process.env.CLAUDE_PID}` : ''
  // (at a prompt the chat's turn starts: the board shows it working until its end)
  // (and where its transcript is, so the board can tell the turn is over when no end hook runs: Esc, a closed chat)
  const q = new URLSearchParams({ label, from: label, chat, ...(event === 'UserPromptSubmit' ? { turn: 'start', transcript: String(input.transcript_path || '') } : {}) })
  const r = await fetch(`http://127.0.0.1:${port}/api/agent/pending?${q}`, { headers: { 'X-Cockpit': '1', [KEY_HEADER]: readApiKey() }, signal: AbortSignal.timeout(PATIENCE) })
  if (!r.ok) return
  const out = answerFor(event, await r.json(), { label, chat, stopHookActive: !!input.stop_hook_active })
  if (out) process.stdout.write(out + '\n')
  // a turn's end that lets the chat stop (nothing printed keeps it going): the board shows it done
  if (event === 'Stop' && !out)
    await fetch(`http://127.0.0.1:${port}/api/agent/turn`, {
      method: 'POST',
      headers: { 'X-Cockpit': '1', [KEY_HEADER]: readApiKey(), 'content-type': 'application/json' },
      body: JSON.stringify({ label, chat, working: false }),
      signal: AbortSignal.timeout(Math.max(2000, PATIENCE - 1000)),
    }).catch(() => {})
}

const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main().catch(() => {}).finally(() => process.exit(0))

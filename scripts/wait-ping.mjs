// Listens for the user's Tell Claude on the Cockpit board, and ends when they click it, printing what they said. A
// Claude Code chat runs it as a background command: when it ends, the chat is woken with that output, so the user can
// get Claude's attention from the board without typing in the chat. While it runs, the board shows a Tell Claude
// button (and who is listening).
//
//   node scripts/wait-ping.mjs "Claude · launch plan" [--chat <id>]
//
// The name says which chat is listening. It asks again every few minutes (the server answers "again"), keeps trying
// while Cockpit is closed, and stops after 8 hours. Nothing leaves this PC: it talks to Cockpit on 127.0.0.1 only.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const port = Number(process.env.COCKPIT_PORT) || 4790
// Cockpit's key, which only your account can read (server/lib/access.js; this file ships on its own, so read here)
const key = () => {
  try {
    const dir = process.env.COCKPIT_DATA || path.join(process.env.COCKPIT_HOME || os.homedir(), '.cockpit')
    return fs.readFileSync(path.join(dir, 'api.key'), 'utf8').trim()
  } catch {
    return ''
  }
}
const label = ((process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '') || (process.env.CLAUDECODE ? 'Claude' : 'An agent')).slice(0, 120)
// How the board's tools name this chat (Claude · <folder>): a question it asked is answered to that name, whatever the
// listener was called
const from = process.env.CLAUDECODE ? `Claude · ${process.cwd().split(/[\\/]/).filter(Boolean).at(-1) || process.cwd()}` : ''
// Which chat this is, so a page or question goes back to the very chat that made it (two chats in one folder share a
// label): --chat as the board tools gave it, else a Cockpit chat's own, else the Claude Code process it runs under
// (its board tools say run-<that process>)
const argChat = process.argv.indexOf('--chat')
const chat = (argChat > 0 && process.argv[argChat + 1]) || process.env.COCKPIT_CHAT || (process.env.CLAUDE_PID ? `run-${process.env.CLAUDE_PID}` : '')
const stopAt = Date.now() + 8 * 3600_000
// The very command to listen again, so the agent doesn't have to dig it out
// (--again: the agent has had the whole of what to do once; each later message says it in a line, not three paragraphs)
const repeat = process.argv.includes('--again')
const again = `"${process.execPath}" "${process.argv[1]}" "${label.replace(/"/g, "'")}"${chat ? ` --chat ${chat}` : ''} --again`
// What the agent is told with a board message. The user is looking at the board, so the answer goes there (agents
// otherwise reply in the chat and the user has to go back to it). Anything on this PC can send a board message, so it
// isn't the user typing in the chat: look and answer freely; a change waits for the user's yes.
const boardReply = () =>
  repeat
    ? `From the board: answer there (a question with ask, a reply about a card with its comment(), never a comment ahead of a change or a question: the plan goes in the propose); a change only to the board after the user's Do it on a propose(plan), but a draft card's setDraft at once (they keep or undo it), anything beyond it after their yes in the chat. Then, in the same message, start this again in the background: ${again}`
    : [
        'This came from the board, not from the chat, and the user is looking at the board: answer it there, not only in ' +
          "the chat. A follow-up question goes to the Questions list's ask (with choices when there are a few likely " +
          "answers), a reply about a card goes in that card's comment(). Looking, reading and answering need nothing more. " +
          'Never comment ahead of a change or a question: what you would change goes in the plan itself.',
        "If it asks you to change something: a change only to the board, leave the plan with the Questions list's " +
          "propose(plan) and make it when the user's Do it comes back (a draft card is changed at once with setDraft: the " +
          'user keeps or undoes it on the card); a change beyond the board (files, commands, ' +
          "messages, other apps), write your plan in the chat in one line and wait for the user's yes there.",
        `Then start this again in the background, in the same message as your answer on the board, or you won't hear what they say to it: ${again}`,
      ].join('\n')
const sleep = ms => new Promise(r => setTimeout(r, ms))

for (;;) {
  if (Date.now() > stopAt) {
    console.log('Stopped listening for the Cockpit board after 8 hours. Start it again to go on listening.')
    process.exit(0)
  }
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/agent/wait?label=${encodeURIComponent(label)}&from=${encodeURIComponent(from)}&chat=${encodeURIComponent(chat)}&v=2`, { headers: { 'X-Cockpit': '1', 'X-Cockpit-Key': key() } })
    const j = await r.json()
    if (j?.already) {
      console.log('This chat is already listening for the Cockpit board (another listener is running), so this one stopped. Nothing to do: the one running goes on.')
      process.exit(0)
    }
    if (j?.stopped) {
      console.log("The user pressed Stop listening on the Cockpit board. Don't start listening again unless they ask you to.")
      process.exit(0)
    }
    if (j?.updating) {
      console.log(
        `Cockpit is updating itself to ${j.updating}. It will be back in about a minute. Wait until ` +
          `http://127.0.0.1:${port}/api/health answers with version ${j.updating}, then start this again in the background ` +
          '(the update replaces the Node this listener runs on, so it has to stop).',
      )
      process.exit(0)
    }
    if (j?.ping) {
      // (a comment's wake already says where it is from and which card: said once)
      const about = j.ping.about ? ` (about the card "${j.ping.about}")` : ''
      console.log(/^On the board, the user /.test(j.ping.text) ? j.ping.text : `The user, on the Cockpit board${about}: ${j.ping.text}`)
      console.log(boardReply())
      process.exit(0)
    }
  } catch {
    // Cockpit is closed or restarting: try again in a moment
    await sleep(5000)
  }
}

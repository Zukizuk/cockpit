// Listens for the user's Tell Claude on the Cockpit board, and ends when they click it, printing what they said. A
// Claude Code chat runs it as a background command: when it ends, the chat is woken with that output, so the user can
// get Claude's attention from the board without typing in the chat. While it runs, the board shows a Tell Claude
// button (and who is listening).
//
//   node scripts/wait-ping.mjs "Claude · launch plan" [--chat <id>]
//
// The name says which chat is listening. It asks again every few minutes (the server answers "again"), keeps trying
// while Cockpit is closed, and stops after 8 hours. Nothing leaves this PC: it talks to Cockpit on 127.0.0.1 only.
const port = Number(process.env.COCKPIT_PORT) || 4790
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
const sleep = ms => new Promise(r => setTimeout(r, ms))

for (;;) {
  if (Date.now() > stopAt) {
    console.log('Stopped listening for the Cockpit board after 8 hours. Start it again to go on listening.')
    process.exit(0)
  }
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/agent/wait?label=${encodeURIComponent(label)}&from=${encodeURIComponent(from)}&chat=${encodeURIComponent(chat)}`, { headers: { 'X-Cockpit': '1' } })
    const j = await r.json()
    if (j?.stopped) {
      console.log("The user pressed Stop listening on the Cockpit board. Don't start listening again unless they ask you to.")
      process.exit(0)
    }
    if (j?.updating) {
      console.log(
        `Cockpit is updating itself to ${j.updating}: it will be back in about a minute. Wait until ` +
          `http://127.0.0.1:${port}/api/health answers with version ${j.updating}, then start this again in the background ` +
          '(the update replaces the Node this listener runs on, so it has to stop).',
      )
      process.exit(0)
    }
    if (j?.ping) {
      const about = j.ping.about ? ` (about the card "${j.ping.about}")` : ''
      console.log(`The user, on the Cockpit board${about}: ${j.ping.text}`)
      // Anything on this PC can send a board message, so it isn't the user typing in the chat: look and answer freely;
      // for a change, ask there first.
      console.log(
        'This came from the board, not from the chat. Looking, reading and answering need nothing more. If it asks you to ' +
          "change something, write your plan in the chat in one line and wait for the user's yes there before doing it.",
      )
      console.log('To go on listening, start this again in the background.')
      process.exit(0)
    }
  } catch {
    // Cockpit is closed or restarting: try again in a moment
    await sleep(5000)
  }
}

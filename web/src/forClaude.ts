// When something goes wrong that Cockpit can't put right itself (a retry won't do it), the person isn't left with a raw
// error: what to do is said plainly when it's known (signing Claude Code in), and otherwise the error can be copied,
// ready to give to their own Claude, which can read Cockpit's log on their computer and fix it with them.
import { appVersion } from './lib'

const platform = () => {
  const p = ((navigator as any).userAgentData?.platform || navigator.platform || '').toLowerCase()
  return p.includes('win') ? 'Windows' : p.includes('mac') ? 'macOS' : p.includes('linux') ? 'Linux' : p || 'unknown'
}

/** A sign-in that ran out or was never made (Claude Code's own, apart from the Claude app's), by its error. */
export const isSignInError = (text: string) =>
  /\b401\b|oauth|authenticat|not (logged|signed) in|log ?in again|\/login|invalid api key|invalid bearer|token (is )?(invalid|expired|revoked)|please run .{0,12}login/i.test(text)

/** What to do about a sign-in error, in plain words, for the one answering (Claude Code or Codex). */
export function signInHelp(agent: 'claude' | 'codex' | string = 'claude') {
  const terminal = platform() === 'Windows' ? 'PowerShell (Start, type PowerShell)' : 'Terminal'
  return agent === 'codex'
    ? `Codex needs signing in again. Open ${terminal}, type codex login and press Enter, follow the steps, then send your message again.`
    : `Claude Code (what answers here) has its own sign-in, apart from the Claude app. Open ${terminal}, type claude and press Enter, then type /login and follow the steps. Then send your message again.`
}

/** The error as a message for the person's own Claude: what happened, where, and where Cockpit's log is. */
export function forClaude(error: string, where: string) {
  return [
    "Cockpit showed me an error it couldn't fix by itself. Please help me fix it.",
    `Where: ${where}`,
    `Error: ${error}`,
    `Cockpit ${appVersion() || '(version unknown)'} on ${platform()}.`,
    "Cockpit's log is ~/.cockpit/server.log (the newest lines are at the end): read it to see what went wrong.",
  ].join('\n')
}

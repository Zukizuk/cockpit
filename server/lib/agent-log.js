// What agents did through Cockpit's board tools, so the person can see it (Settings > Agents): each call, which agent,
// and the cards it could see or acted on. The last 200, kept in ~/.cockpit/agent-log.json. Only titles, never contents.
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, writeFileAtomic } from './config.js'

const KEEP = 200
const file = () => path.join(DATA_DIR, 'agent-log.json')

export function readAgentLog() {
  try {
    const list = JSON.parse(fs.readFileSync(file(), 'utf8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

const clip = (s, n = 120) => String(s ?? '').slice(0, n)

/**
 * One call: { agent, tool, what (a line saying what it asked), saw (card titles), refused? }, and for the Activity page
 * to say it plainly: steps (what an act did, card by card: { action, card }), failed ({ action, card, why }: the step it
 * stopped at; the steps after it never ran), and for what the user did: kind (answered, approved, turnedDown, sentPage,
 * told, stopped), subject (the question, plan, page or message) and to (who got it; empty: no one listening yet).
 */
export function logAgentCall({ agent, tool, what, saw, refused, steps, failed, kind, subject, to }, now = Date.now()) {
  const entry = {
    at: now,
    agent: clip(agent, 80),
    tool: clip(tool, 20),
    ...(what ? { what: clip(what, 200) } : {}),
    ...(Array.isArray(saw) && saw.length ? { saw: saw.slice(0, 40).map(t => clip(t)) } : {}),
    ...(refused ? { refused: clip(refused, 200) } : {}),
    ...(Array.isArray(steps) && steps.length ? { steps: steps.slice(0, 12).map(x => ({ action: clip(x?.action, 40), card: clip(x?.card) })) } : {}),
    ...(failed && typeof failed === 'object' ? { failed: { action: clip(failed.action, 40), card: clip(failed.card), why: clip(failed.why, 240) } } : {}),
    ...(kind ? { kind: clip(kind, 20) } : {}),
    ...(subject ? { subject: clip(subject, 400) } : {}),
    ...(to !== undefined ? { to: (Array.isArray(to) ? to : [to]).filter(Boolean).slice(0, 6).map(t => clip(t, 80)) } : {}),
  }
  const list = [...readAgentLog(), entry].slice(-KEEP)
  writeFileAtomic(file(), JSON.stringify(list))
  return entry
}

export function clearAgentLog() {
  writeFileAtomic(file(), '[]')
}

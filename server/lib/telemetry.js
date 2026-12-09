// Anonymous usage counts: on unless you turn them off. A notice says so once (a few minutes after Cockpit first opens),
// with Turn off beside it, and nothing leaves this PC until it has been seen and answered. Turning off forgets
// anything counted. (Someone who said no before stays off.)
//
// What's kept: how many times each feature was used each day, and how often something failed (a fixed list of names,
// below: never an error's text), the Cockpit version, the Windows build and the kind of PC (x64 or arm64), under a
// random id made on this PC. Never what's on your board: no text, titles, links, paths or
// file names. It's sent once a day, as one event per day, to the project's PostHog (EU). "See what's sent" in Settings
// shows the exact data. PostHog is told not to look up where it came from ($geoip_disable): no city or country.
//
// Where it goes is set in package.json ("cockpitTelemetry": { host, key }). With no key (a fork, a dev build without
// one) nothing is counted, nothing is asked and nothing is sent.
import { appPath } from './app-root.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DATA_DIR, VERSION, UserError, writeFileAtomic } from './config.js'

/** The only things ever counted. */
export const EVENTS = new Set([
  'app.open', // Cockpit opened (once a day at most)
  'card.later', 'card.snippets', 'card.tasks', 'card.tracker', 'card.outputs', 'card.note', 'card.item', 'card.command',
  'sticky.new', 'note.title', 'journal.open', 'journal.past',
  'later.link', 'later.note', 'later.done', 'later.star', 'reader.find',
  'item.fullscreen', 'item.compare', 'item.link', 'item.file',
  'snippet.add', 'snippet.copy',
  'quick.open', 'quick.pin',
  'board.tidy', 'board.together', 'board.undo', 'board.lock', 'board.foldall', 'board.menu',
  'palette.open', 'keys.open', 'settings.open', 'feedback.open', 'whatsnew.open',
  'outputs.open', 'mcp.show', 'mcp.snippet',
  'add.pick', 'add.sendto', 'card.folder',
  'dictionary.lookup', 'table.new', 'card.table', 'study.new', 'card.study', 'draft.new', 'card.draft', 'draft.check',
  'board.drawmenu', 'board.section', 'board.arrow', 'board.lineup', 'section.fold', 'section.unfold', 'section.tidy', 'section.remove',
  'card.questions', 'card.chart', 'card.shape', 'card.section',
  'tip.shown', 'tip.used', 'tips.off', 'claude.turnon', 'claude.health',
  'reader.slow', 'reader.failed',
  // something failed: how often, never what or where (the text stays in server.log on this PC)
  'err.server', 'err.client', 'err.chat', 'err.chat.signin', 'err.update', 'err.crash',
])
/** The notice waits this long after Cockpit first opens, so the welcome comes first. */
const ASK_AFTER = 10 * 60_000
const MAX_DAYS = 30

const pkg = JSON.parse(fs.readFileSync(appPath('package.json'), 'utf8'))
/** Where counts go (empty key: telemetry is off for this build). */
// (a dev copy, COCKPIT_DEV, counts nothing unless given a key itself: its clicking about isn't anyone's usage)
export const target = () => ({ host: pkg.cockpitTelemetry?.host || '', key: process.env.COCKPIT_TELEMETRY_KEY ?? (process.env.COCKPIT_DEV ? '' : pkg.cockpitTelemetry?.key) ?? '' })

const file = () => path.join(DATA_DIR, 'telemetry.json')
const today = (d = new Date()) => d.toISOString().slice(0, 10)

export function readState() {
  let s = {}
  try {
    s = JSON.parse(fs.readFileSync(file(), 'utf8')) || {}
  } catch {}
  if (!s.id) {
    s = { id: crypto.randomUUID(), firstSeen: Date.now(), choice: null, days: {} }
    writeState(s)
  }
  return { choice: null, days: {}, ...s }
}

function writeState(s) {
  writeFileAtomic(file(), JSON.stringify(s, null, 1) + '\n')
}

/** What Settings and the one-time question need. */
export function status(now = Date.now()) {
  const s = readState()
  const available = !!target().key
  return { available, choice: s.choice, on: available && s.choice !== 'no', ask: available && s.choice === null && now - s.firstSeen > ASK_AFTER, preview: preview(s), lastSent: s.lastSent || null }
}

/** Yes (the notice's OK, or On in Settings) or no (Turn off). No also forgets anything counted. */
export function choose(choice) {
  if (choice !== 'yes' && choice !== 'no') throw new UserError('Choose yes or no')
  const s = readState()
  s.choice = choice
  if (choice === 'no') s.days = {}
  writeState(s)
  return status()
}

/** One use of a feature (or one failure), counted unless turned off. Unknown names are ignored. */
export function count(event, at = new Date()) {
  if (!EVENTS.has(event) || !target().key) return
  const s = readState()
  if (s.choice === 'no') return
  const day = today(at)
  const d = (s.days[day] ||= {})
  if (event === 'app.open' && d[event]) return
  d[event] = (d[event] || 0) + 1
  writeState(s)
}

/** Exactly what would be sent: one event per finished day. */
export function preview(s = readState(), at = new Date()) {
  const now = today(at)
  return Object.entries(s.days)
    .filter(([day]) => day < now)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-MAX_DAYS)
    .map(([day, counts]) => ({
      event: 'daily_usage',
      distinct_id: s.id,
      timestamp: `${day}T12:00:00Z`,
      properties: { day, ...counts, version: VERSION, windows: os.release(), arch: process.arch, $process_person_profile: false, $geoip_disable: true },
    }))
}

/** Sends finished days (called now and then by the server); forgets them once sent. Only once the notice has been
 * answered: until then they wait on this PC (30 days at most are ever sent). */
export async function sendDue({ post = defaultPost, at = new Date() } = {}) {
  const t = target()
  const s = readState()
  if (s.choice !== 'yes' || !t.key) return { sent: 0 }
  const batch = preview(s, at)
  if (!batch.length) return { sent: 0 }
  await post(`${t.host.replace(/\/$/, '')}/batch/`, { api_key: t.key, batch })
  const fresh = readState()
  for (const e of batch) delete fresh.days[e.properties.day]
  // what went last (shown in Settings, since a sent day is no longer on this PC)
  fresh.lastSent = { at: Date.now(), days: batch.map(e => e.properties.day) }
  writeState(fresh)
  return { sent: batch.length }
}

async function defaultPost(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`telemetry: ${r.status}`)
}

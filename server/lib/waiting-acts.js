// Board changes an agent sent while no Cockpit window was open: kept in a file, in order, and done when one opens
// (server/index.js sends them). The agent hears how each went in its next board call.
// Only changes that still mean the same later may wait: ones that add or edit, on cards named by title.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DATA_DIR, writeFileAtomic } from './config.js'

const FILE = path.join(DATA_DIR, 'waiting-acts.json')
export const WAITS_DAYS = 3
const KEEP = WAITS_DAYS * 86_400_000
const MOST = 50

// (left out on purpose: what only reads or moves the user's view, and what takes away or replaces what is there)
const CAN_WAIT = new Set([
  'addSticky', 'jot', 'show', 'addTable', 'addPage', 'addStudy', 'addDraft', 'addSection', 'drawLayout', 'drawDiagram', 'explainAloud',
  'append', 'setCell', 'addRows', 'addCards', 'setColumnType', 'highlight', 'setCaption', 'setColor', 'comment', 'markText',
  'placeNextTo', 'connectTo', 'moveToSection', 'makeChart', 'add', 'ask', 'propose',
])
// the actions whose arguments name other cards
const NAMES_CARDS = new Set(['addSection', 'placeNextTo', 'connectTo', 'moveToSection', 'addSticky', 'ask', 'propose'])
const isRef = v => typeof v === 'string' && /^c\d+$/.test(v.trim())

/** Why an act can't wait for a window, in words for the agent; '' when it can. */
export function whyNotWait(input) {
  const steps = Array.isArray(input?.steps) ? input.steps : []
  if (!steps.length) return 'There is nothing in it to do.'
  const not = [...new Set(steps.map(s => String(s?.action ?? '')).filter(a => !CAN_WAIT.has(a)))]
  if (not.length) return `Changes that add or edit can wait for it, but ${not.join(', ')} can't: send the rest without ${not.length === 1 ? 'it' : 'them'} and they go in when Cockpit opens.`
  const ref = steps.flatMap(s => [s?.ref, ...(NAMES_CARDS.has(s?.action) && Array.isArray(s?.args) ? s.args.flat() : [])]).find(isRef)
  if (ref) return `This change can wait for it, but "${ref}" may be another card by then: name the card by its title and send it again.`
  return ''
}

function read() {
  let d
  try {
    d = JSON.parse(fs.readFileSync(FILE, 'utf8'))
  } catch {}
  const fresh = x => x && typeof x === 'object' && Date.now() - Date.parse(x.at) < KEEP
  return { waiting: (Array.isArray(d?.waiting) ? d.waiting : []).filter(fresh), told: (Array.isArray(d?.told) ? d.told : []).filter(fresh) }
}
const write = d => {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  writeFileAtomic(FILE, JSON.stringify(d, null, 2))
}
const same = (x, who) => (x.chat && who.chat ? x.chat === who.chat : x.label === who.label)

/** Keeps an act for later, in the order they came (at: when it did). The same one sent again by the same chat is kept once. Returns how many this chat has waiting. */
export function keepAct({ input, agent, label, chat = '', what = '', at = Date.now() }) {
  const d = read()
  const key = JSON.stringify(input)
  if (!d.waiting.some(w => same(w, { label, chat }) && JSON.stringify(w.input) === key)) {
    if (d.waiting.length >= MOST) throw new Error(`${MOST} changes are waiting for Cockpit to open already.`)
    d.waiting.push({ id: crypto.randomUUID(), at: new Date(at).toISOString(), input, agent, label, chat, what })
    d.waiting.sort((x, y) => Date.parse(x.at) - Date.parse(y.at))
    write(d)
  }
  return d.waiting.filter(w => same(w, { label, chat })).length
}
export const anyWaiting = () => read().waiting.length > 0
export const waitingFor = who => read().waiting.filter(w => same(w, who)).length

const entry = (act, why) => ({ id: act.id, at: new Date().toISOString(), label: act.label, chat: act.chat, what: act.what, why: String(why).slice(0, 600) })
/**
 * The next act to do, taken off the list first, so a crash or a closed window can never do it twice. Until actDone says
 * how it went it counts as cut off, so the agent hears of one that Cockpit stopped in the middle of.
 */
export function takeAct() {
  const d = read()
  const next = d.waiting.shift()
  if (!next) return null
  d.told.push(entry(next, 'Cockpit stopped while it was going in. Look at the board before you send it again.'))
  write(d)
  return next
}
/** Put back at the front: the window went before it was sent. */
export function putBack(act) {
  const d = read()
  write({ waiting: [act, ...d.waiting], told: d.told.filter(x => x.id !== act.id) })
}
/** How an act went, kept for its chat's next board call. why: '' when all of it went in. */
export function actDone(act, why = '') {
  const d = read()
  write({ ...d, told: [...d.told.filter(x => x.id !== act.id), entry(act, why)] })
}
/** What a chat should hear about its changes that waited, once. '' when nothing is new. */
export function newsFor(who) {
  const d = read()
  const mine = d.told.filter(x => same(x, who))
  if (!mine.length) return ''
  write({ ...d, told: d.told.filter(x => !mine.includes(x)) })
  const ok = mine.filter(x => !x.why)
  const bad = mine.filter(x => x.why)
  return [
    ok.length ? `Cockpit opened, and your waiting changes went in: ${ok.map(x => x.what).join('; ')}. Don't send them again.` : '',
    ...bad.map(x => `A change of yours that waited for Cockpit to open did not go in whole (${x.what}): ${x.why}`),
  ].filter(Boolean).join(' ')
}

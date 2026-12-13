// The Activity page's rows in plain words: "Claude added rows to Cockpit roadmap", not "did: addRows on Cockpit
// roadmap". What the user did reads the same way, with the question, plan or page on a line of its own.
import type { AgentLogEntry } from '../api'

/** A board action as a few plain words; {card} is the card's title (actions without it are about the board). */
const VERBS: Record<string, string> = {
  read: 'read {card}',
  setCell: 'changed a cell in {card}',
  addRows: 'added rows to {card}',
  setRows: 'rewrote the rows of {card}',
  removeRow: 'removed a row from {card}',
  sortBy: 'sorted {card}',
  setColumnType: 'set a column type in {card}',
  highlight: 'highlighted cells in {card}',
  clearHighlights: 'cleared the highlights in {card}',
  walkThrough: 'walked you through {card}',
  makeChart: 'made a chart from {card}',
  ask: 'asked you a question',
  propose: 'proposed a change for you to approve',
  comment: 'commented on {card}',
  add: 'added to {card}',
  append: 'added to {card}',
  setText: 'rewrote {card}',
  fill: 'filled in {card}',
  complete: 'ticked off a task in {card}',
  reopen: 'reopened a task in {card}',
  rename: 'renamed {card}',
  remove: 'removed {card}',
  fold: 'folded {card}',
  unfold: 'unfolded {card}',
  focus: 'put {card} in focus',
  tuck: 'tucked {card} away',
  bringBack: 'brought {card} back',
  putOnShelf: 'put {card} on the shelf',
  hideContents: 'hid what {card} shows',
  showContents: 'showed what {card} shows',
  moveToSpace: 'moved {card} to another space',
  moveToSection: 'moved {card} into a section',
  placeNextTo: 'moved {card}',
  connectTo: 'drew an arrow from {card}',
  disconnect: 'took an arrow off {card}',
  addPage: 'made a page',
  addNote: 'added a note',
  addStudy: 'made a study card',
  addDraft: 'put a draft on the board',
  setDraft: 'changed {card}',
  addSection: 'added a section',
  addTable: 'made a table',
  drawLayout: 'drew a diagram',
  drawDiagram: 'drew a diagram',
  draw: 'drew on the board',
  tidy: 'tidied the board',
  checkUp: 'checked how Cockpit is doing',
}

const words = (action: string) => action.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()

function say(action: string, card: string, times: number) {
  const v = VERBS[action] ?? (action ? `${words(action)}${card ? ' on {card}' : ''}` : 'did something{card}'.replace('{card}', card ? ' on {card}' : ''))
  return v.replace('{card}', card || 'a card') + (times > 1 ? ` (${times} times)` : '')
}

/** The steps in order, the same action on the same card said once with how many times. */
export function stepsInWords(steps: { action: string; card: string }[]) {
  const out: { action: string; card: string; times: number }[] = []
  for (const s of steps) {
    const last = out.at(-1)
    if (last && last.action === s.action && last.card === s.card) last.times++
    else out.push({ ...s, times: 1 })
  }
  return out.map(s => say(s.action, s.card, s.times))
}

export interface ActivityRow {
  /** who: "Claude", "You" */
  who: string
  /** which chat, in grey: "cockpit" */
  from?: string
  /** what they did, in plain words */
  says: string
  /** the question, plan, page or message itself, or the cards it could see */
  details: string[]
  /** where it went: "to Claude · picks", or that no one was listening */
  to?: string
  /** a step that didn't go through, and why */
  stopped?: string
}

const listOf = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

export function describeActivity(e: AgentLogEntry): ActivityRow {
  const [who, ...rest] = String(e.agent || 'An agent').split(' · ')
  const row: ActivityRow = { who, from: rest.join(' · ') || undefined, says: '', details: [] }
  const to = (e.to?.length ? `to ${listOf(e.to)}` : 'no one was listening yet, so it waits for them') as string
  if (e.refused) return { ...row, says: 'was turned away', details: [e.refused] }
  if (e.tool === 'ping' && e.kind) {
    const subject = String(e.subject || '')
    const lines = subject.split('\n').filter(Boolean)
    switch (e.kind) {
      case 'answered':
        return { ...row, says: lines.length > 1 ? `answered ${lines.length} questions` : 'answered a question', details: lines, to }
      case 'approved':
        return { ...row, says: 'said Do it to a plan', details: lines, to }
      case 'turnedDown':
        return { ...row, says: "said Don't to a plan", details: lines, to }
      case 'sentPage':
        return { ...row, says: 'sent back a page', details: lines, to }
      case 'told':
        return { ...row, says: 'sent a message from the board', details: lines, to }
      case 'heard':
        // (Cockpit's hook in Claude Code handed a chat what waited for it, at its next prompt or turn end)
        return { ...row, says: lines.length > 1 ? `heard ${lines.length} board messages` : 'heard a board message', details: lines }
      case 'stopped':
        return { ...row, says: e.to?.length ? `stopped ${listOf(e.to)} listening` : 'pressed Stop listening (no one was listening)', details: [] }
    }
  }
  if (e.tool === 'act' && (e.steps || e.failed)) {
    const did = stepsInWords(e.steps || [])
    return {
      ...row,
      says: did.length ? listOf(did) : 'tried to change the board',
      details: [],
      ...(e.failed ? { stopped: `${did.length ? 'Then stopped' : 'Stopped'} at "${say(e.failed.action, e.failed.card, 1)}": ${e.failed.why}` } : {}),
    }
  }
  const saw = e.saw?.length ? [`Could see ${e.saw.length === 1 ? e.saw[0] : `${e.saw.length} cards: ${e.saw.slice(0, 6).join(', ')}${e.saw.length > 6 ? '…' : ''}`}`] : []
  if (e.tool === 'query') return { ...row, says: e.what || 'looked for something on the board', details: saw.length ? saw : ['Could see no cards'] }
  if (e.tool === 'snapshot') return { ...row, says: 'looked at the board', details: saw.length ? saw : ['Could see no cards'] }
  // entries logged before these words: their line as it was, without the "did:"
  if (e.tool === 'act') {
    const parts = String(e.what || '').split(', ').map(p => p.match(/^(\w+) on (.*)$/)).filter(Boolean) as RegExpMatchArray[]
    return { ...row, says: parts.length ? listOf(stepsInWords(parts.map(m => ({ action: m[1], card: m[2] })))) : e.what || 'changed the board', details: [] }
  }
  // what the user did, logged before it had a kind: 'answered "…" for X', 'approved "…" for X', 'sent the page "…" to X'
  const old = String(e.what || '').match(/^(answered|approved|turned down|sent the page) "(.*)" (?:for|to) (.*)$/s)
  if (e.tool === 'ping' && old) {
    const [, verb, subject, whom] = old
    const says = { answered: 'answered a question', approved: 'said Do it to a plan', 'turned down': "said Don't to a plan", 'sent the page': 'sent back a page' }[verb]!
    const cut = subject.length >= 60 ? `${subject}…` : subject
    return { ...row, says, details: [cut], to: /^no one/.test(whom) ? 'no one was listening yet, so it waits for them' : `to ${whom.replace(/ \(.*\)$/, '')}` }
  }
  return { ...row, says: e.what || 'used the board', details: [] }
}

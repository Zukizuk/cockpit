// Questions an agent leaves on the board instead of stopping to ask: each with the agent's best guess, which stands
// until the person answers. ~/.cockpit/questions.json. The person types an answer (or takes the guess); the agent
// reads the answers when it next looks. A question taken away is gone (it was only ever a question).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DATA_DIR, UserError, writeFileAtomic } from './config.js'

const file = () => path.join(DATA_DIR, 'questions.json')
const MAX = 200
const MAX_TEXT = 600
const BY = new Set(['Claude', 'An agent', 'you', 'Mira'])
const clean = (s, n = MAX_TEXT) => String(s ?? '').trim().slice(0, n)

function readAll() {
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'))
    return Array.isArray(j?.questions) ? j.questions : []
  } catch {
    return []
  }
}
const save = list => writeFileAtomic(file(), JSON.stringify({ questions: list }, null, 1) + '\n')

/** Every question, oldest first: { id, question, guess?, about?, by, at, answer?, answeredAt? }. */
export const listQuestions = () => readAll()

/** A question's choices, if it has some: 2 to 8 short ones, no two the same. */
function choicesOf(list) {
  const out = []
  for (const c of Array.isArray(list) ? list : []) {
    const t = clean(c, 120)
    if (t && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t)
    if (out.length === 8) break
  }
  return out.length >= 2 ? out : []
}

/** A plan the agent proposes for a change to the board (Approve on the board): the person says Do it or Don't. */
export const PROPOSAL_CHOICES = ['Do it', "Don't"]

export function askQuestion({ question, guess, about, choices, by = 'Claude', kind, space, label, chat }, now = new Date()) {
  const q = clean(question)
  if (!q) throw new UserError(kind === 'proposal' ? 'Write the plan' : 'Write the question')
  const proposal = kind === 'proposal'
  const options = proposal ? PROPOSAL_CHOICES : choicesOf(choices)
  if (proposal) guess = ''
  const list = readAll()
  // the same question asked again while it's still open: the one there stands (its guess and choices brought up to date)
  const open = list.find(x => !x.answeredAt && x.question.toLowerCase() === q.toLowerCase() && (x.kind === 'proposal') === proposal)
  if (open) {
    if (clean(guess)) open.guess = clean(guess)
    if (options.length) open.choices = options
    if (clean(label, 120)) open.label = clean(label, 120)
    if (clean(chat, 80)) open.chat = clean(chat, 80)
    save(list)
    return open
  }
  const item = {
    id: crypto.randomUUID().slice(0, 12),
    question: q,
    ...(clean(guess) ? { guess: clean(guess) } : {}),
    // a few to pick from (the person can still write something else)
    ...(options.length ? { choices: options } : {}),
    ...(clean(about, 200) ? { about: clean(about, 200) } : {}),
    ...(proposal ? { kind: 'proposal' } : {}),
    // the space it was asked in: the Questions card shows that space's questions first
    ...(clean(space, 80) ? { space: clean(space, 80) } : {}),
    // the listening chat that asked it (its answer goes to that chat, not to every one listening)
    ...(clean(label, 120) ? { label: clean(label, 120) } : {}),
    // and which chat that was (two chats in one folder share a label)
    ...(clean(chat, 80) ? { chat: clean(chat, 80) } : {}),
    by: BY.has(by) ? by : 'An agent',
    at: now.toISOString(),
  }
  list.push(item)
  if (list.length > MAX) list.splice(0, list.length - MAX)
  save(list)
  return item
}

/** The person's answer ("" takes it back: the question is open again, its guess standing). */
export function answerQuestion(id, answer, now = new Date()) {
  const list = readAll()
  const q = list.find(x => x.id === id)
  if (!q) throw new UserError('That question is gone', 404)
  const a = clean(answer, 4000)
  if (a) {
    q.answer = a
    q.answeredAt = now.toISOString()
  } else {
    delete q.answer
    delete q.answeredAt
  }
  delete q.told
  save(list)
  return q
}

/** The answer reached a chat that was listening (the card says so: no Tell Claude needed). */
export function markTold(id, who) {
  const list = readAll()
  const q = list.find(x => x.id === id)
  if (!q) return null
  q.told = who
  save(list)
  return q
}

export function removeQuestion(id) {
  const list = readAll()
  const i = list.findIndex(x => x.id === id)
  if (i < 0) throw new UserError('That question is gone', 404)
  list.splice(i, 1)
  save(list)
  return { ok: true }
}

/** A question made elsewhere (the cloud space's sync), kept with the id it has there; one with that id is replaced. */
export function putQuestion(q) {
  const item = {
    id: clean(q?.id, 80),
    question: clean(q?.question),
    ...(clean(q?.guess) ? { guess: clean(q.guess) } : {}),
    ...(choicesOf(q?.choices).length ? { choices: choicesOf(q.choices) } : {}),
    ...(clean(q?.about, 200) ? { about: clean(q.about, 200) } : {}),
    ...(clean(q?.space, 80) ? { space: clean(q.space, 80) } : {}),
    by: BY.has(q?.by) ? q.by : 'An agent',
    at: clean(q?.at, 40) || new Date().toISOString(),
    ...(clean(q?.answer, 4000) ? { answer: clean(q.answer, 4000), answeredAt: clean(q?.answeredAt, 40) || new Date().toISOString() } : {}),
  }
  if (!item.id || !item.question) return null
  const list = readAll()
  const i = list.findIndex(x => x.id === item.id)
  if (i >= 0) list[i] = item
  else list.push(item)
  if (list.length > MAX) list.splice(0, list.length - MAX)
  save(list)
  return item
}

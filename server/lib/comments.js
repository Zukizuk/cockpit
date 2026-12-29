// Comments on cards: a short thread per card, written by the user, by Claude (through Cockpit's board tools)
// or by Mira (in the cloud space).
// ~/.cockpit/comments.json, keyed by the card's id on the board. A card taken off keeps its thread (Undo brings it back).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DATA_DIR, UserError, writeFileAtomic } from './config.js'

const file = () => path.join(DATA_DIR, 'comments.json')
const MAX_TEXT = 4000
const MAX_QUOTE = 600
const MAX_PER_CARD = 200
// (Mira writes from the VPS, through the cloud space)
const BY = new Set(['you', 'Claude', 'Mira'])

function readAll() {
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'))
    return j && typeof j.cards === 'object' && j.cards ? j : { cards: {} }
  } catch {
    return { cards: {} }
  }
}

const save = all => writeFileAtomic(file(), JSON.stringify(all, null, 1) + '\n')
const cardId = c => (typeof c === 'string' && /^[\w.:-]{1,80}$/.test(c) ? c : '')

/** Every card's thread: { cards: { [cardId]: [{ id, by, text, at, quote?, edited? }] } }. */
export const listComments = () => readAll()

/** The words of the card a comment is about (selected, then Comment), as kept: on one line, not too long. */
const quoteOf = q => {
  const t = String(q ?? '').replace(/\s+/g, ' ').trim()
  return t.length > MAX_QUOTE ? `${t.slice(0, MAX_QUOTE - 1)}…` : t
}

/** toClaude: the user sent it to Claude (the comment box's switch), without @Claude in its words. quote: the words of
 *  the card it is about. */
export function addComment({ card, text, by = 'you', toClaude = false, quote = '' }, now = new Date()) {
  const id = cardId(card)
  if (!id) throw new UserError('Which card?')
  const words = String(text ?? '').trim()
  if (!words) throw new UserError('Write something first')
  const all = readAll()
  const thread = (all.cards[id] ||= [])
  const c = { id: crypto.randomUUID().slice(0, 12), by: BY.has(by) ? by : 'you', text: words.slice(0, MAX_TEXT), at: now.toISOString() }
  if (toClaude === true && c.by === 'you') c.to = 'Claude'
  if (quoteOf(quote)) c.quote = quoteOf(quote)
  thread.push(c)
  if (thread.length > MAX_PER_CARD) thread.splice(0, thread.length - MAX_PER_CARD)
  save(all)
  return c
}

/** The user's own comment, written again (Claude's stay as Claude wrote them). */
export function editComment(commentId, text, now = new Date()) {
  const words = String(text ?? '').trim()
  if (!words) throw new UserError('Write something first, or delete the comment')
  const all = readAll()
  for (const thread of Object.values(all.cards)) {
    const c = thread.find(x => x.id === commentId)
    if (!c) continue
    if (c.by !== 'you') throw new UserError("Only your own comments can be changed")
    if (c.text === words.slice(0, MAX_TEXT)) return c
    c.text = words.slice(0, MAX_TEXT)
    c.edited = now.toISOString()
    save(all)
    return c
  }
  throw new UserError('That comment is gone')
}

// the comments deleted last, for the toast's Undo (in memory: Undo is for the next few seconds)
const removed = new Map()

export function removeComment(commentId) {
  const all = readAll()
  for (const [card, thread] of Object.entries(all.cards)) {
    const i = thread.findIndex(c => c.id === commentId)
    if (i < 0) continue
    const [gone] = thread.splice(i, 1)
    removed.set(commentId, { card, comment: gone })
    if (removed.size > 50) removed.delete(removed.keys().next().value)
    if (!thread.length) delete all.cards[card]
    save(all)
    return { ok: true }
  }
  throw new UserError('That comment is gone')
}

/** A comment deleted a moment ago, back in its card's thread, in its place by when it was written. */
export function restoreComment(commentId) {
  const was = removed.get(commentId)
  if (!was) throw new UserError("That comment can't be brought back any more")
  removed.delete(commentId)
  const all = readAll()
  const thread = (all.cards[was.card] ||= [])
  if (!thread.some(c => c.id === commentId)) {
    const next = thread.findIndex(c => c.at > was.comment.at)
    thread.splice(next < 0 ? thread.length : next, 0, was.comment)
    save(all)
  }
  return was.comment
}

/** A card's whole thread put as given (the cloud space's sync); an empty one takes the thread away. */
export function setThread(card, list) {
  const id = cardId(card)
  if (!id) return
  const all = readAll()
  const kept = (Array.isArray(list) ? list : []).slice(-MAX_PER_CARD)
  if (kept.length) all.cards[id] = kept
  else delete all.cards[id]
  save(all)
}

// Recently removed: what was taken off the board, kept 30 days so it comes back as it was, a group with its cards in
// their places, their arrows and captions, after a reload too (Undo forgets on a reload). Removing a card deletes no
// file, so a card here is only where it was and how it looked; a note or table whose file has gone since (an empty
// sticky thrown away) is left out when it comes back.
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, UserError, writeFileAtomic } from './config.js'
import { resolveNote } from './notes.js'

const FILE = () => path.join(DATA_DIR, 'removed.json')
const DAY = 86_400_000
export const KEEP_DAYS = 30
const MAX = 150
// a whole board of cards at most in one; a removal bigger than that is kept without its extra cards
const MAX_CARDS = 2000
const MAX_BYTES = 8_000_000

/** The file's path (storage.js counts what is in it as still used). */
export const removedFile = () => FILE()

function read() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE(), 'utf8'))
    return Array.isArray(d.entries) ? d.entries.filter(e => e && typeof e.id === 'string' && Array.isArray(e.cards)) : []
  } catch {
    return []
  }
}

function write(entries) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  writeFileAtomic(FILE(), JSON.stringify({ entries }) + '\n')
}

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Newest first, older than 30 days dropped, at most MAX, and not over MAX_BYTES in all. */
function trim(entries, now) {
  const kept = entries.filter(e => now - e.at < KEEP_DAYS * DAY).sort((a, b) => b.at - a.at).slice(0, MAX)
  let bytes = 0
  return kept.filter(e => (bytes += JSON.stringify(e).length) <= MAX_BYTES)
}

/** Whether a card's file is still there (notes, tables, drafts, decks live in the notes folder; others aren't files). */
function fileGone(cfg, c) {
  if (!cfg || typeof c.ref !== 'string') return false
  if (!['note', 'table', 'study', 'draft'].includes(c.type)) return false
  try {
    return !fs.existsSync(resolveNote(cfg, c.ref, { anyExt: true }))
  } catch {
    return false
  }
}

/** As Ctrl+K lists them: without the cards themselves, but with every card's title to search by. */
export function listRemoved(cfg, now = Date.now()) {
  return trim(read(), now).flatMap(e => {
    const left = e.cards.filter(c => !fileGone(cfg, c))
    if (!left.length) return []
    const { cards: _c, links: _l, ...rest } = e
    // (keys: each card's kind and ref, so Ctrl+K's Recent leaves out a card that comes back with this one)
    return [{ ...rest, count: left.filter(c => c.type !== 'section').length, groups: left.filter(c => c.type === 'section').length, keys: left.map(c => `${c.type} ${c.ref}`) }]
  })
}

/** One kept removal, whole, for putting back (cards whose file has gone left out). */
export function getRemoved(cfg, id) {
  const e = read().find(x => x.id === id)
  if (!e) throw new UserError('That is no longer in Recently removed', 404)
  return { ...e, cards: e.cards.filter(c => !fileGone(cfg, c)) }
}

/** Keeps a removal: { cards, links, space, label, titles, seen }. */
export function addRemoved(entry, now = Date.now()) {
  const cards = Array.isArray(entry?.cards) ? entry.cards.filter(c => c && typeof c.id === 'string').slice(0, MAX_CARDS) : []
  if (!cards.length) throw new UserError('Nothing to keep')
  const ids = new Set(cards.map(c => c.id))
  const links = (Array.isArray(entry.links) ? entry.links : []).filter(l => l && (ids.has(l.from) || ids.has(l.to))).slice(0, MAX_CARDS * 2)
  const e = {
    id: newId(),
    at: now,
    space: clean(entry.space, 80) || 'main',
    spaceName: clean(entry.spaceName, 80),
    label: clean(entry.label, 120) || 'A card',
    titles: (Array.isArray(entry.titles) ? entry.titles : []).map(t => clean(t, 120)).filter(Boolean).slice(0, 60),
    // every card in it was one agents could see when it went (Claude may bring it back by name)
    ...(entry.seen === true ? { seen: true } : {}),
    ...(entry.by === 'claude' ? { by: 'claude' } : {}),
    cards,
    links,
  }
  write(trim([e, ...read()], now))
  return { id: e.id }
}

/** Gone from the list: put back on the board, or thrown away for good. */
export function dropRemoved(id) {
  const all = read()
  const next = all.filter(e => e.id !== id)
  if (next.length === all.length) throw new UserError('That is no longer in Recently removed', 404)
  write(next)
  return { ok: true }
}

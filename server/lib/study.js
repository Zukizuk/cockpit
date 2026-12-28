// The study card: flashcards and quiz questions Claude makes (or the person types), kept as a .json deck in the notes
// folder's study/. A deck is { title, cards: [{ id, q, a, choices?, hint?, why? }], results: { <card id>: { right, missed,
// last: { right, answer?, at } } } }. The results are what the person got right and wrong, so Claude can read them back.
import fs from 'node:fs'
import path from 'node:path'
import { UserError, writeFileAtomic } from './config.js'
import { notesRoot, resolveNote } from './notes.js'

export const MAX_CARDS = 500
const MAX_TEXT = 2000
const MAX_CHOICE = 300

/** A deck's file from its path relative to the notes folder (a .json under study/). */
export function resolveDeck(cfg, rel) {
  const abs = resolveNote(cfg, rel, { anyExt: true })
  if (path.extname(abs).toLowerCase() !== '.json' || !/^study\//.test(String(rel).replace(/\\/g, '/'))) throw new UserError('Study decks are .json files in study/')
  return abs
}

const safeName = t =>
  String(t || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80) || 'Flashcards'

function freePath(cfg, title) {
  const root = notesRoot(cfg)
  fs.mkdirSync(path.join(root, 'study'), { recursive: true })
  const base = safeName(title)
  for (let i = 1; ; i++) {
    const rel = `study/${i === 1 ? base : `${base} ${i}`}.json`
    if (!fs.existsSync(path.join(root, rel))) return rel
  }
}

const text = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, n)
// a choice and the answer as written: case, spaces, curly quotes, dashes (a minus sign too) and the full stop at the
// end aside. Nothing looser: a quiz that marks the wrong choice right is worse than one sent back to be fixed.
const plain = s =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^["'\s]+|["'\s.!;:,]+$/g, '')
const same = (a, b) => plain(a) === plain(b)

/** One card as kept: a question and its answer, with 2 to 6 choices (the answer among them) when it is a quiz question,
 *  and why, the explanation shown once they have answered. Throws for a card an agent got wrong, so it says what to fix. */
export function tidyCard(c, n) {
  if (!c || typeof c !== 'object') throw new UserError(`Card ${n}: give { q, a }`)
  const q = text(c.q, MAX_TEXT)
  const a = text(c.a, MAX_TEXT)
  if (!q || !a) throw new UserError(`Card ${n}: give both q (the question) and a (the answer)`)
  const out = { q, a }
  if (Array.isArray(c.choices) && c.choices.length) {
    const choices = []
    for (const x of c.choices) {
      const t = text(x, MAX_CHOICE)
      if (t && !choices.some(y => same(y, t))) choices.push(t)
    }
    if (choices.length === 1) throw new UserError(`Card ${n}: a quiz question needs 2 to 6 choices (or none, for a flashcard)`)
    if (choices.length > 6) throw new UserError(`Card ${n}: at most 6 choices`)
    if (choices.length >= 2) {
      const right = choices.find(x => same(x, a))
      if (!right) throw Object.assign(new UserError(`Card ${n}: the choices must include the answer word for word: "${a}" is not one of ${choices.map(x => `"${x}"`).join(', ')}`), { notAChoice: true })
      // kept as its choice reads, so the card marks that choice right
      out.a = right
      out.choices = choices
    }
  }
  const hint = text(c.hint, MAX_TEXT)
  if (hint) out.hint = hint
  const why = text(c.why, MAX_TEXT)
  if (why) out.why = why
  // answered by typing it (a quiz question is answered by picking)
  if (c.write === true && !out.choices) out.write = true
  return out
}

/** Claude's cards, every one checked: one error names all that need fixing, so one retry fixes them (13 Dec 2026: a
 *  deck of 8 came back for card 2, and the retry cut every answer to its choice, losing the explanations). */
function tidyAll(cards) {
  const wrong = []
  let choice = false
  const out = cards.map((c, i) => {
    try {
      return tidyCard(c, i + 1)
    } catch (e) {
      if (!(e instanceof UserError)) throw e
      wrong.push(e.message)
      choice ||= !!e.notAChoice
      return null
    }
  })
  if (choice) wrong.push("A quiz question's a is its right choice as that reads; put the explanation in why, which shows once they have answered.")
  if (wrong.length) throw new UserError(wrong.join('\n'))
  return out
}

/** Cards with ids: ones that have one keep it (their results stay), new ones take the next free number. */
function withIds(cards, known = []) {
  const num = i => Number(/^c(\d+)$/.exec(String(i))?.[1]) || 0
  let next = Math.max(0, ...known.map(num), ...cards.map(c => num(c.id))) + 1
  const used = new Set()
  return cards.map(c => {
    const id = num(c.id) && !used.has(c.id) ? c.id : `c${next++}`
    used.add(id)
    return { ...c, id }
  })
}

function tidyResults(results, cards) {
  const out = {}
  for (const c of cards) {
    const r = results?.[c.id]
    if (!r || typeof r !== 'object') continue
    const last = r.last && typeof r.last === 'object' ? { right: !!r.last.right, ...(r.last.answer ? { answer: text(r.last.answer, MAX_TEXT) } : {}), at: String(r.last.at || '') } : undefined
    out[c.id] = { right: Math.max(0, Number(r.right) || 0), missed: Math.max(0, Number(r.missed) || 0), ...(last ? { last } : {}) }
  }
  return out
}

function readFile(cfg, rel) {
  const abs = resolveDeck(cfg, rel)
  try {
    return { abs, data: JSON.parse(fs.readFileSync(abs, 'utf8')) }
  } catch {
    throw new UserError('That deck is gone (its file was moved or deleted)', 404)
  }
}

export function readDeck(cfg, rel) {
  const { abs, data } = readFile(cfg, rel)
  const cards = (Array.isArray(data.cards) ? data.cards : []).filter(c => c && c.id).slice(0, MAX_CARDS)
  return { path: rel, title: String(data.title || '').trim() || 'Flashcards', cards, results: tidyResults(data.results, cards), mtime: fs.statSync(abs).mtimeMs }
}

function write(cfg, rel, deck) {
  const abs = resolveDeck(cfg, rel)
  writeFileAtomic(abs, JSON.stringify({ title: deck.title, cards: deck.cards, results: deck.results }, null, 2))
}

/** A new deck. Cards given are checked; none given is one blank card the person can type into. */
export function newDeck(cfg, title, cards) {
  const given = Array.isArray(cards) ? cards : []
  if (given.length > MAX_CARDS) throw new UserError(`At most ${MAX_CARDS} cards in a deck`)
  const rel = freePath(cfg, title)
  const tidy = given.length ? withIds(tidyAll(given)) : [{ id: 'c1', q: '', a: '' }]
  write(cfg, rel, { title: String(title || '').trim().slice(0, 120) || 'Flashcards', cards: tidy, results: {} })
  return readDeck(cfg, rel)
}

/** What the person edited: the title and the cards (blank ones are kept while typing). Results of cards still there stay.
 *  `known`: the ids of the cards they had when they began; a card in the deck that isn't one of them came meanwhile (Claude
 *  added it) and is kept, after theirs. */
export function saveDeck(cfg, rel, { title, cards, known }) {
  const was = readDeck(cfg, rel)
  if (!Array.isArray(cards) || cards.length > MAX_CARDS) throw new UserError(`Give 1 to ${MAX_CARDS} cards`)
  const kept = cards.map((c, n) => {
    const q = text(c?.q, MAX_TEXT)
    const a = text(c?.a, MAX_TEXT)
    // a card half typed is kept as typed; it is checked once both sides are there
    const t = q && a ? tidyCard(c, n + 1) : { q, a }
    return { ...(c?.id ? { id: String(c.id) } : {}), ...t }
  })
  const had = new Set(Array.isArray(known) ? known.map(String) : was.cards.map(c => c.id))
  const theirs = new Set(kept.map(c => c.id).filter(Boolean))
  const since = was.cards.filter(c => !had.has(c.id) && !theirs.has(c.id))
  if (kept.length + since.length > MAX_CARDS) throw new UserError(`At most ${MAX_CARDS} cards in a deck`)
  const withId = [...withIds(kept, was.cards.map(c => c.id)), ...since]
  write(cfg, rel, { title: String(title ?? was.title).trim().slice(0, 120) || was.title, cards: withId, results: tidyResults(was.results, withId) })
  return readDeck(cfg, rel)
}

/** Claude adds cards to the end. */
export function addCards(cfg, rel, cards) {
  const was = readDeck(cfg, rel)
  if (!Array.isArray(cards) || !cards.length) throw new UserError('Give the cards: [{ q, a, choices?, hint?, write?, why? }]')
  // a deck still holding only its blank starter card gives it up
  const base = was.cards.length === 1 && !was.cards[0].q && !was.cards[0].a ? [] : was.cards
  if (base.length + cards.length > MAX_CARDS) throw new UserError(`At most ${MAX_CARDS} cards in a deck`)
  // (never the starter's id again: someone may have that card open, being typed in)
  const added = withIds(tidyAll(cards), was.cards.map(c => c.id))
  write(cfg, rel, { title: was.title, cards: [...base, ...added], results: was.results })
  return readDeck(cfg, rel)
}

/** One answer: counted, and kept as the last one. For a quiz question, answer is the choice picked. */
export function recordResult(cfg, rel, id, right, answer) {
  const was = readDeck(cfg, rel)
  if (!was.cards.some(c => c.id === id)) throw new UserError('That card is not in the deck', 404)
  const r = was.results[id] || { right: 0, missed: 0 }
  const results = { ...was.results, [id]: { right: r.right + (right ? 1 : 0), missed: r.missed + (right ? 0 : 1), last: { right: !!right, ...(answer ? { answer: text(answer, MAX_TEXT) } : {}), at: new Date().toISOString() } } }
  write(cfg, rel, { title: was.title, cards: was.cards, results })
  return readDeck(cfg, rel)
}

export function resetResults(cfg, rel) {
  const was = readDeck(cfg, rel)
  write(cfg, rel, { title: was.title, cards: was.cards, results: {} })
  return readDeck(cfg, rel)
}

/** Deleting a deck moves its file to the notes folder's .archive (as tables and notes are): nothing is lost. */
export function archiveDeck(cfg, rel) {
  const abs = resolveDeck(cfg, rel)
  if (!fs.existsSync(abs)) throw new UserError('That deck is gone', 404)
  const root = notesRoot(cfg)
  let target = path.join(root, '.archive', rel)
  if (fs.existsSync(target)) target = target.replace(/(\.json)$/i, `-${Date.now()}$1`)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(abs, target)
  return { archivedTo: path.relative(root, target).split(path.sep).join('/') }
}

/** The decks kept (newest first), to find one again. */
export function listDecks(cfg) {
  const dir = path.join(notesRoot(cfg), 'study')
  let names = []
  try {
    names = fs.readdirSync(dir).filter(n => /\.json$/i.test(n) && !n.startsWith('.'))
  } catch {
    return []
  }
  return names
    .map(n => {
      try {
        const d = readDeck(cfg, `study/${n}`)
        return { path: d.path, title: d.title, mtime: d.mtime, cards: d.cards.length }
      } catch {
        return null
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime)
}

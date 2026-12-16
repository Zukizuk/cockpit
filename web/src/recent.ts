// Cards opened and closed lately, for the + box's "Recent": one click goes back to a card or brings back one taken off.
// Kept in this window's storage (it's this PC's board), newest first, one entry a card.
import type { CardType } from './api'

/** space: the board it was opened or closed on (Ctrl+K puts this board's first) */
export type Recent = { type: CardType; ref: string; at: number; closed?: boolean; space?: string }

const KEY = 'cockpit.recent'
const KEEP = 40
// cards a type and a ref bring back (a section, shape or chart is made of more than its ref; a command card is one-off)
const BACK: ReadonlySet<string> = new Set(['item', 'note', 'outputs', 'tasks', 'tracker', 'later', 'snippets', 'folder', 'table', 'study', 'draft', 'questions'])

export function readRecent(): Recent[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(list) ? list.filter(r => r && BACK.has(r.type) && typeof r.ref === 'string' && typeof r.at === 'number') : []
  } catch {
    return []
  }
}

/** A card was put on the board (closed: taken off it). */
export function noteRecent(type: string, ref: string | undefined, closed = false, space?: string) {
  if (!ref || !BACK.has(type)) return
  const list = [{ type: type as CardType, ref, at: Date.now(), ...(closed ? { closed: true } : {}), ...(space ? { space } : {}) }, ...readRecent().filter(r => !(r.type === type && r.ref === ref))]
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP)))
  } catch {
    // storage full or off: Recent just stays as it was
  }
}

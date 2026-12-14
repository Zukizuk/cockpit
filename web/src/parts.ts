// The parts of a board, for stepping through it part by part (Page Down, the step bar, the map's labels).
//
// A board Claude builds to explain something is often numbered: "1. Start here", "2. How rebate is worked out",
// "5b. How we got here". Those numbers are the parts, whether the numbered thing is a group, a document, a table or
// a heading over a few groups. What sits under a numbered heading (the lanes of a diagram, the months of a timeline)
// is part of it, so one step shows the whole part. Parts go by their numbers; a group nobody numbered comes after
// the part it follows in reading order. A board with no numbers: its groups, in reading order. (14 Dec 2026: on a
// numbered board the map and Page Down went lane by lane and month by month, never part by part.)
export type PartItem = { id: string; x: number; y: number; w: number; h: number; name: string; section: boolean }
export type Part = { ids: string[]; title: string; number?: string }

/** "5b. How we got here" → [5, 'b']; "Sources" → undefined. A number then ".", ")" or ":" and words. */
export const numberOf = (name: string): [number, string] | undefined => {
  const m = /^\s*(\d{1,2})([a-z])?\s*[.):]\s+\S/i.exec(name)
  return m ? [Number(m[1]), (m[2] || '').toLowerCase()] : undefined
}

const before = (a: (number | string)[], b: (number | string)[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? -Infinity
    const y = b[i] ?? -Infinity
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/**
 * The parts of a board from its top-level things (groups not inside another group, cards not in any group), given in
 * reading order (readingOrder in layout.ts). Each part: the ids to show together and its title.
 */
export function partsOf(order: PartItem[]): Part[] {
  const at = new Map(order.map((it, i) => [it.id, i]))
  const numbered = order.filter(it => numberOf(it.name))
  if (!numbered.length) return order.filter(it => it.section).map(it => ({ ids: [it.id], title: it.name }))

  // A numbered card that isn't a group heads what is under it in its column: below its top, from its left edge to
  // the next numbered thing on its row (two parts side by side keep apart).
  const heads = numbered.filter(it => !it.section)
  const columnEnd = (h: PartItem) =>
    Math.min(Infinity, ...numbered.filter(o => o !== h && o.x > h.x && Math.abs(o.y - h.y) < Math.max(200, h.h)).map(o => o.x))
  const ends = new Map(heads.map(h => [h.id, columnEnd(h)]))
  const owner = (it: PartItem) => {
    const mid = it.x + it.w / 2
    const under = heads.filter(h => h.y <= it.y + 10 && it.x >= h.x - 200 && mid < ends.get(h.id)!)
    // the nearest above; one numbered thing between them (a numbered group) cuts it off
    const h = under.sort((a, b) => b.y - a.y)[0]
    if (!h) return undefined
    const cut = numbered.some(o => o !== h && o.section && o.y > h.y && o.y <= it.y && o.x <= mid && o.x + o.w >= mid)
    return cut ? undefined : h
  }

  const parts = new Map<string, Part & { key: (number | string)[] }>()
  for (const it of numbered) {
    const [n, l] = numberOf(it.name)!
    parts.set(it.id, { ids: [it.id], title: it.name, number: `${n}${l}`, key: [n, l, 0, at.get(it.id)!] })
  }
  let last: (number | string)[] = [-1]
  for (const it of order) {
    const own = parts.get(it.id)
    if (own) {
      last = own.key.slice(0, 2)
      continue
    }
    const h = owner(it)
    if (h) parts.get(h.id)!.ids.push(it.id)
    // a group of its own, after the part it follows; a loose card nobody heads isn't a stop (Tab reaches it)
    else if (it.section) parts.set(it.id, { ids: [it.id], title: it.name, key: [...last, 1, at.get(it.id)!] })
  }
  return [...parts.values()].sort((a, b) => before(a.key, b.key)).map(({ key: _key, ...p }) => p)
}

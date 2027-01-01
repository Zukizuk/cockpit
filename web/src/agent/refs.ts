// The refs each chat was told (c12), and what they meant. Cards are numbered anew when the page loads, so a ref a chat
// noted before a reload (an update, a restart) is another card's now: 12 of 17 were, in the audit of 1 Jan 2027. What a
// chat was told is kept here over the reload, so its old ref still means the card it was, by that card's title.
type Told = { load: string; label: string; component: string }
type Comp = { ref?: string; label?: string; component?: string; row?: unknown; offPage?: unknown }
type Step = { ref?: unknown; action?: unknown; args?: unknown[] }

const KEY = 'cockpit.toldRefs'
const CHATS = 12
const REFS = 400
/** this page, since it loaded: a ref told in it still means what it did */
const LOAD = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
export const isRef = (v: unknown): v is string => typeof v === 'string' && /^c\d+$/.test(v)

let chats: Map<string, Map<string, Told>> | null = null
const all = () => {
  if (chats) return chats
  chats = new Map()
  try {
    for (const [chat, refs] of JSON.parse(localStorage.getItem(KEY) || '[]') as [string, [string, string, string, string][]][])
      chats.set(chat, new Map(refs.map(([ref, load, label, component]) => [ref, { load, label, component }])))
  } catch {
    // (nothing kept, or not readable: refs mean what they mean now)
  }
  return chats
}

/** What a call answered: every ref in it, with its name, is now known to that chat. */
export function tellRefs(chat: string, out: unknown) {
  if (!chat) return
  const found = new Map<string, Told>()
  const walk = (v: unknown, deep = 0) => {
    if (!v || typeof v !== 'object' || deep > 6) return
    if (Array.isArray(v)) return v.forEach(x => walk(x, deep + 1))
    const c = v as Comp
    if (isRef(c.ref) && c.label && c.component) found.set(c.ref, { load: LOAD, label: String(c.label), component: c.component })
    for (const x of Object.values(v)) walk(x, deep + 1)
  }
  walk(out)
  if (!found.size) return
  const known = all()
  const mine = known.get(chat) ?? new Map<string, Told>()
  for (const [ref, t] of found) {
    mine.delete(ref)
    mine.set(ref, t)
  }
  known.delete(chat)
  known.set(chat, new Map([...mine].slice(-REFS)))
  while (known.size > CHATS) known.delete(known.keys().next().value!)
  try {
    localStorage.setItem(KEY, JSON.stringify([...known].map(([c, refs]) => [c, [...refs].map(([ref, t]) => [ref, t.load, t.label, t.component])])))
  } catch {
    // (no room, or storage off: an old ref is then only as good as before)
  }
}

/** What a ref meant to this chat before the page was loaded again; undefined when it was told it since, or never. */
export function oldRef(chat: string, ref: unknown): { label: string; component: string } | undefined {
  const t = isRef(ref) ? all().get(chat)?.get(ref) : undefined
  return t && t.load !== LOAD ? t : undefined
}

/**
 * The steps with each card named so that only it is meant: a ref from before the page loaded again is put as the ref
 * that card has now, and a title that is exactly one card's wins over longer ones that hold it ("Made while closed"
 * beside "Note made while closed", which UI SDK turns back as two). `swap` puts an old ref in a step's
 * arguments as the card's title.
 */
export async function clearNames(chat: string, steps: Step[], page: () => Comp[], query: (text: string) => Promise<unknown>, swap: (step: Step, put: (ref: string) => string) => unknown[]): Promise<Step[]> {
  const find = async (label: string, component?: string) => {
    const on = (list: unknown) => (Array.isArray(list) ? (list as Comp[]) : []).filter(c => c?.ref && !c.offPage && (!component || c.component === component))
    const named = (list: Comp[]) => {
      const same = list.filter(c => c.label === label)
      return same.length ? same : list.filter(c => c.label?.toLowerCase() === label.toLowerCase())
    }
    const list = on(page())
    // (the page lists its first 100 parts: on a full board the rest are asked for by name)
    const full = list.length >= 100 || !named(list).length ? [...new Map([...list, ...on(await query(label).catch(() => []))].map(c => [c.ref!, c])).values()] : list
    return { same: named(full), near: full.filter(c => `${c.label ?? ''} ${c.row ?? ''}`.toLowerCase().includes(label.toLowerCase())) }
  }
  const out: Step[] = []
  for (const [i, s] of steps.entries()) {
    let ref = s?.ref
    const old = oldRef(chat, ref)
    if (old) {
      const { same } = await find(old.label, old.component)
      if (same.length !== 1)
        throw new Error(
          `${ref} was "${old.label}" before Cockpit's window loaded again and its cards were numbered anew, and ${same.length ? `${same.length} cards are` : 'no card is'} called that now. Nothing was done: take a fresh snapshot, then use the ref it gives.`,
        )
      ref = same[0].ref
    } else if (typeof ref === 'string' && ref.trim() && !isRef(ref) && !steps.slice(0, i).some(b => b?.ref === ref && /^(remove|rename|setText)$/.test(String(b?.action)))) {
      const { same, near } = await find(ref)
      if (same.length === 1 && near.length > 1) ref = same[0].ref
    }
    const args = Array.isArray(s?.args) ? swap(s, r => oldRef(chat, r)?.label ?? r) : s?.args
    out.push({ ...s, ref, ...(args ? { args } : {}) })
  }
  return out
}

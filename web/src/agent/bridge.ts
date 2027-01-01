// The page's end of Cockpit's board tools: a Claude Code chat calls board_snapshot, board_act or board_query (the MCP
// server), Cockpit's server passes the call to one open window (this one, if it was used last), UI SDK's bridge runs it
// on the components on the board, and the result goes back the same way.
// What an agent may do: read and use the board (spaces, cards, comments), Today, Later and Snippets (agent/*); every
// removal waits for the person to allow it.
// Experimental (spike/ui-sdk-today).
import { createAgent } from '@ui-sdk/react/agent'
import { get, post, type AgentAccess } from '../api'
import { agentView, setAgentAccess } from './view'
import { emit, lastEvent, onEvent } from '../lib'
import { awake } from './awake'
import { clearNames, isRef, tellRefs } from './refs'

type Call = { id: string; client: number; tool: 'snapshot' | 'act' | 'query'; input?: unknown; access?: AgentAccess; agent?: string; /** which chat (each asks on its own: one can be let go ahead) */ chat?: string; /** a chat Cockpit runs itself (the orb's): it sees the space shown only */ orb?: boolean }
/** Puts a question to the person (a toast with a button); true when they press it. */
/** Allowed (true), not answered in time (false), or refused: the person pressed No ('no'). */
/** chat and agent: whose call it is; action: what it would do (a removal can be taken back with Undo) */
export type Ask = (text: string, button?: string, opts?: { strict?: boolean; chat?: string; agent?: string; action?: string }) => Promise<boolean | 'no' | 'later'>

/** The question for the board's askToShare (the space shown, and why), or null when it's shared already. */
let shareQuestion: ((why: string) => string | null) | null = null
export const onShareAsk = (fn: (why: string) => string | null) => {
  shareQuestion = fn
  return () => void (shareQuestion === fn && (shareQuestion = null))
}

// what an agent may reach, and how a removal there is put to the person
const WHERE: Record<string, string> = { 'task-list': 'from Today', board: 'from the board', card: 'from the board', 'later-list': 'from Later', 'snippet-list': 'from Snippets', 'question-list': 'from Questions' }

// What an action that takes a moment made, by action and in step order (Board's look(): the picture's file and what is
// in it; tour(): what the tour holds): it answers "pending" to UI SDK, so its result is put on its step here, once
// the act is done
let later: Record<string, unknown[]> = {}
export const resultLater = (action: string, r: unknown) => void (later[action] ??= []).push(r)
export const lookDone = (r: unknown) => resultLater('look', r)
/** The characters a file name can't hold, which Cockpit turns into spaces when it saves a table, study card or draft. */
const UNSAFE = /[<>:"/\\|?*]/
export const safeName = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()
/** Whether a section is all Claude's (it made the section and every card in it): it takes that back without an Allow. */
let ownSection: (name: string) => boolean = () => false
export const onOwnSection = (f: (name: string) => boolean) => void (ownSection = f)
/** Whether a question or plan still open in Questions is the caller's own: it takes that back without an Allow. */
let ownQuestion: (question: string) => boolean = () => false
export const onOwnQuestion = (f: (question: string) => boolean) => void (ownQuestion = f)
/** What the Allow checks need of a card, by its name, from the board itself: the snapshot lists only the first 100
 *  components, so on a full board the newest cards aren't in it (undefined: no one card by that name). */
export type CardFacts = { madeBy?: string; caption?: string; captionBy?: string; space?: string; kind?: string; section?: string }
/** Whether a card of that title that the agent may see shows that thing (a note's path, a file's id). */
let cardShows: (title: string, ref: string) => boolean = () => true
export const onCardShows = (f: (title: string, ref: string) => boolean) => void (cardShows = f)
let cardFacts: (name: string) => CardFacts | undefined = () => undefined
export const onCardFacts = (f: (name: string) => CardFacts | undefined) => void (cardFacts = f)

/**
 * What an act answers: whether it worked and each step's result (a read() gives its contents there). UI SDK also adds
 * every component's value ("values") and what appeared with its state: the whole board again after each step, which
 * the agent didn't ask for. Those go; what appeared keeps its ref, kind and title, so a new card can be used next.
 */
function trimAct(out: unknown, asked?: { action?: unknown }[]) {
  if (!out || typeof out !== 'object') return out
  const { values: _values, appeared, ...rest } = out as { values?: unknown; appeared?: { ref?: string; component?: string; label?: string }[]; steps?: { result?: unknown }[] }
  const fresh = Array.isArray(appeared) ? appeared.map(a => ({ ref: a.ref, component: a.component, label: a.label })) : []
  // a change that takes a moment (a note, a table) reports through its card's pending and error, which act waits on:
  // a step that comes back "pending" without an error has finished, so it says so (else the agent can't tell)
  const steps = rest.steps
  // a step's "changes" (the components it changed, with their whole value: the board's again, for a focus) go too
  if (Array.isArray(steps))
    rest.steps = steps.map(st => {
      const { changes: _c, ...step } = st as { step?: number; result?: unknown; changes?: unknown; gone?: unknown }
      // going to another space takes the cards shown out of view: they aren't gone, so they aren't listed as gone
      if (step.gone && /^(switchSpace|newSpace|removeSpace)$/.test(String(asked?.[step.step ?? -1]?.action ?? ''))) delete step.gone
      const made = later[String(asked?.[step.step ?? -1]?.action ?? '')]
      if (made?.length) return { ...step, result: made.shift() }
      return step.result === 'pending' ? { ...step, result: 'done' } : step
    })
  return { ...rest, ...(fresh.length ? { appeared: fresh } : {}) }
}

/**
 * What a step that waits for the person would do, in words ("remove "Ideas" from the board"), or null when it doesn't
 * wait. Taking something away is the person's call; so is taking an arrow away, or a caption the user wrote
 * (`theirs`). (Writing over a note, a page or a table, or taking a row out, isn't: it happens, and its toast has Undo.) A card is named by its own label; a list item by the
 * step's argument.
 */
function needsAllow(component: string, action: string, args: unknown[] | undefined, label: unknown, elsewhere = '', theirs = false): string | null {
  const where = WHERE[component]
  if (!where) return null
  const arg = String(args?.[0] ?? '')
  // a card in a space the user isn't looking at says so: they'd take it for one in front of them
  if (action === 'remove') return `remove "${component === 'card' ? String(label) : arg}" ${component === 'card' && elsewhere ? `from the board "${elsewhere}" (not the one you're looking at)` : where}`
  if (component === 'board' && action === 'removeSection')
    return `remove the section "${arg}"${args?.[1] === true || String(args?.[1]) === 'true' ? ' and everything in it' : ' (its cards stay)'}`
  if (component === 'board' && action === 'eraseDrawing') return `erase the drawing ${arg}`
  if (component !== 'card') return null
  const there = elsewhere ? ` in the space "${elsewhere}"` : ''
  // (rewriting a note, a page or a table, or taking a row out, isn't asked first: it happens, and its toast has Undo)
  if (action === 'disconnect') return `take away the arrow between "${String(label)}" and "${arg}"${there}`
  if (action === 'setCaption' && theirs) return `${arg.trim() ? 'rewrite' : 'take off'} your caption on "${String(label)}"${there}`
  return null
}

/**
 * What is on the board now. UI SDK keeps listing a component that left the page ("offPage", with the state it had):
 * on a board, that's a card taken off, which is gone, so it's left out (else an agent sees cards that aren't there).
 */
function onPage<T>(out: T): T {
  return (Array.isArray(out) ? out.filter(c => !(c && typeof c === 'object' && (c as { offPage?: unknown }).offPage)) : out) as T
}

type Part = { component?: string; actions?: string[]; value?: { kind?: string } }
/**
 * board_snapshot with each kind of card's actions said once: the lists were over half its text (13k of 24k characters
 * on a board of 57 cards, 13 Dec 2026), the same list on every card of a kind. A card whose list differs (a document
 * that takes marks, a table) keeps its own. A board_query that finds more than a few cards is told the same way.
 */
export function compactActions<T>(out: T): T {
  if (!Array.isArray(out)) return out
  const cards = (out as Part[]).filter(c => c?.component === 'card' && Array.isArray(c.actions) && c.value?.kind)
  const counts = new Map<string, Map<string, number>>()
  for (const c of cards) {
    const by = counts.get(c.value!.kind!) ?? new Map<string, number>()
    const key = c.actions!.join(',')
    by.set(key, (by.get(key) ?? 0) + 1)
    counts.set(c.value!.kind!, by)
  }
  const usual = new Map<string, string>()
  for (const [kind, by] of counts) {
    const [key, n] = [...by].sort((a, b) => b[1] - a[1])[0]
    if (n > 1) usual.set(kind, key)
  }
  if (!usual.size) return out
  const byKind = Object.fromEntries([...usual].map(([kind, key]) => [kind, key.split(',')]))
  const parts = (out as Part[]).map(c => (c?.component === 'card' && c.value?.kind && usual.get(c.value.kind) === c.actions?.join(',') ? (({ actions: _, ...rest }) => rest)(c) : c))
  const at = parts.findIndex(c => c?.component === 'board') + 1
  parts.splice(at, 0, { component: 'actions', label: 'Actions by kind', value: byKind, note: "What each kind of card can do; a card with its own actions list can do those instead." } as Part)
  return parts as T
}

// Words that say little in a search: left out when a search's words are looked for one by one.
const SMALL = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'at', 'with', 'my', 'our', 'your'])
type QueryInput = { text?: string; within?: string; kind?: string; closed?: boolean; from?: number }
/**
 * board_query. UI SDK's query finds the words as one run, so "Budget 2 review suggestions" found nothing for "Budget 2:
 * review and suggestions" (13 Dec 2026): when the words as written find nothing on the board, what holds every one of
 * them, in any order, is found (UI SDK's query for each word, kept where they all found it).
 */
async function findEvery(query: (input: QueryInput) => Promise<unknown>, input: QueryInput): Promise<unknown> {
  const found = await query(input)
  const here = (list: unknown[]) => list.filter((c): c is { ref: string } => !!c && typeof c === 'object' && typeof (c as { ref?: unknown }).ref === 'string' && !(c as { offPage?: unknown }).offPage)
  if (!input.text || input.within || input.closed || !Array.isArray(found) || here(found).length) return found
  const words = [...new Set(String(input.text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !SMALL.has(w)))]
  if (words.length >= 2) {
    let keep = new Map<string, unknown>()
    for (const [i, w] of words.entries()) {
      const each = await query({ ...input, text: w })
      if (!Array.isArray(each)) break
      const by = new Map<string, unknown>(here(each).map(c => [c.ref, c]))
      keep = i === 0 ? by : new Map([...keep].filter(([ref]) => by.has(ref)))
      if (!keep.size) break
    }
    if (keep.size) return [...keep.values()]
  }
  return (await inTheText(query, input)) ?? found
}

/**
 * The words in what a card says, not only its title: a sticky's body, a page's or a file's text (Cockpit's own search,
 * Ctrl+K's Inside), each hit found again on the page by its title, so only cards the agent may see come back, with the
 * line the words are in. Before, "Julie" in the body of the sticky "Meriplex" found nothing (15 Dec review).
 */
async function inTheText(query: (input: QueryInput) => Promise<unknown>, input: QueryInput): Promise<unknown[] | null> {
  let hits: { title?: string; snippet?: string; ref?: string }[] = []
  try {
    hits = await get<{ title?: string; snippet?: string; ref?: string }[]>(`/api/search?q=${encodeURIComponent(String(input.text))}`)
  } catch {
    return null
  }
  // (Cockpit's search leaves out one-letter words: "Budget 3" mustn't find "Budget 2", so those are looked for here)
  const short = String(input.text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length === 1 && !SMALL.has(w))
  const holds = (h: { title?: string; snippet?: string }) => {
    const said = new Set(`${h.title ?? ''} ${h.snippet ?? ''}`.toLowerCase().split(/[^\p{L}\p{N}]+/u))
    return short.every(w => said.has(w))
  }
  const out = new Map<string, unknown>()
  for (const h of (Array.isArray(hits) ? hits : []).slice(0, 10)) {
    // (the search reads everything kept: a hit in a private note that shares its title with a card on the board is not that
    // card's, and its words stay private)
    if (!h.title || !holds(h) || (h.ref && !cardShows(h.title, h.ref))) continue
    const each = await query({ ...input, text: h.title })
    if (!Array.isArray(each)) continue
    for (const c of each as { ref?: unknown; label?: unknown; component?: unknown; offPage?: unknown }[])
      if (c && typeof c.ref === 'string' && !c.offPage && c.component === 'card' && c.label === h.title && !out.has(c.ref)) out.set(c.ref, { ...c, foundIn: h.snippet })
  }
  return out.size ? [...out.values()] : null
}

let started = false
let me = 0
/** Allows on screen now: what the board does meanwhile is the person's doing. */
let asking = 0
/** Whether an agent's change is being made on the board just now (its Undo steps are told from the person's by this). */
export const agentActing = () => !!current && !asking
/** What an Allow was for: the action, the card and what it's given, so it covers that step and no other. */
const stepKey = (action: unknown, label: unknown, arg: unknown) => JSON.stringify([String(action ?? ''), String(label ?? ''), String(arg ?? '')])
/** The steps of the call running now that the person has already allowed, all at once: how many of each (stepKey). */
let allowed = new Map<string, number>()

/** The last Allow nobody pressed: whether Cockpit's window was out of sight while it waited (for what Claude is told). */
let unanswered: { away: boolean; refused?: boolean; later?: boolean } | null = null
/** The act running now (one at a time), and the calls the agent gave up on while they ran. */
let current: Call | null = null
const cancelled = new Set<string>()
/** The running acts' stops: aborting one ends its waiting step (an Allow, a change still settling) and skips the rest. */
const stops = new Map<string, AbortController>()

/**
 * Edge freezes a page whose window has been in the background a while (sleeping tabs, efficiency mode): it runs
 * nothing until the window is used again. Then an agent's call waits there, unanswered, and its change is made only
 * when the person comes back, long after the agent gave up. A page holding a Web Lock isn't frozen, so the board holds
 * one for as long as it's open. An idle page costs next to nothing awake.
 */
function stayUnfrozen() {
  try {
    void navigator.locks?.request('cockpit-board-tools', () => new Promise<never>(() => {})).catch(() => {})
  } catch {
    // no Web Locks here: the page may be frozen, and a call then waits for the window to be used
  }
}

let snapshot: (() => unknown) | null = null
/** Whether the agent can name a card by this label now (what UI SDK has registered, a moment after the board shows it).
 *  A snapshot lists only the first 100 things on the page: on a busy board a new card isn't in it, so that can't be told
 *  there and the answer is yes (the card is drawn by then; a step naming it finds it by searching). Before, each card
 *  Claude made on a busy board waited the whole 6 s for it, building a snapshot of the page 20 times a second (18 Dec:
 *  a sticky took 12 s, and the board lagged while Claude worked). */
export const hasLabel = (label: string) => {
  try {
    const page = (snapshot?.() ?? []) as { component?: string; label?: string }[]
    return page.some(c => c.component === 'more' || c.label === label)
  } catch {
    return false
  }
}
/** The cards the user has selected, by the titles agents know them by (the board's value says which). */
/** The chat whose call is running now (a page it makes is its own: the page's Send goes back to that chat). */
export const currentCaller = (): { chat: string; label: string } | null => {
  if (!current) return null
  const label = String(current.agent || '')
  // (a call that didn't say which chat comes with its label in place of one: no chat, then)
  const chat = current.chat && current.chat !== label ? String(current.chat) : ''
  return { chat, label }
}
export const selectedTitles = (): string[] => {
  const page = (snapshot?.() ?? []) as { component?: string; value?: { selected?: unknown } }[]
  const sel = page.find(c => c.component === 'board')?.value?.selected
  return Array.isArray(sel) ? sel.map(String) : []
}

// The board each chat works on (by the board's name), kept across a reload of the window: a chat goes on after
// Cockpit updates. Set by the bridge after each call; the pill reads it to show only the chats of the board shown.
const HOMES = 'cockpit.chat-homes'
const homes = new Map<string, string>(
  (() => {
    try {
      return Object.entries(JSON.parse(localStorage.getItem(HOMES) || '{}') as Record<string, string>)
    } catch {
      return []
    }
  })(),
)
const homeWatchers = new Set<() => void>()
/** The board a chat works on (its name), if it has made cards anywhere yet. */
export const homeOf = (chat: string) => (chat ? homes.get(chat) : undefined)
/** Called whenever a chat's board changes; returns the way to stop. */
export const onHomes = (fn: () => void) => {
  homeWatchers.add(fn)
  return () => void homeWatchers.delete(fn)
}
const setHome = (chat: string, space: string) => {
  homes.delete(chat)
  homes.set(chat, space)
  while (homes.size > 50) homes.delete(homes.keys().next().value!)
  try {
    localStorage.setItem(HOMES, JSON.stringify(Object.fromEntries(homes)))
  } catch {}
  for (const f of homeWatchers) f()
}
const forgetHome = (chat: string) => {
  homes.delete(chat)
  for (const f of homeWatchers) f()
}

export function startAgentBridge(asker: Ask) {
  if (started) return
  started = true
  stayUnfrozen()
  const ask = async (text: string, button?: string, opts?: { strict?: boolean; action?: string }): Promise<boolean> => {
    // (the agent gave up on this call, or its chat was stopped: nothing more is asked or done for it)
    if (current && cancelled.has(current.id)) return false
    const away = document.hidden
    asking++
    const said = await asker(text, button, { ...opts, chat: current?.chat, agent: current?.agent }).finally(() => asking--)
    if (said !== true) unanswered = { away: away || document.hidden, refused: said === 'no', later: said === 'later' }
    return said === true
  }
  /** What Claude is told when an Allow went unanswered: why, and what to do. */
  const noAllow = () =>
    unanswered?.refused
      ? "The user pressed No, so nothing was changed. Don't try it again unless they ask for it."
      : unanswered?.later
      ? "Nobody pressed Allow in time, so nothing was changed yet. It now waits in the user's Questions list as your plan, with Do it / Don't: their answer is sent to this chat when it is listening (start wait-ping if it isn't). Make the change only after Do it, and don't ask for it again meanwhile."
      : unanswered?.away
      ? "Nobody pressed Allow: Cockpit's window was minimised or behind others, so the user likely didn't see it (its taskbar button flashed). Nothing was changed. Ask the user in the chat to bring Cockpit up, then try again."
      : 'Nobody pressed Allow in Cockpit within 20 seconds, so nothing was changed. Ask the user in the chat whether they want it, then try again while they watch the board.'
  /** Whether the one card of that title on the page is one Claude made (its madeBy). */
  const madeByClaude = (label: unknown) => {
    const f = cardFacts(String(label ?? ''))
    if (f) return f.madeBy === 'Claude'
    try {
      const same = (agent.snapshot() as { component?: string; label?: string; value?: { madeBy?: string } }[]).filter(c => c.component === 'card' && c.label === String(label ?? ''))
      return same.length === 1 && same[0].value?.madeBy === 'Claude'
    } catch {
      return false
    }
  }
  /** Whether the card of that title has a caption the user wrote (an agent's own says captionBy). */
  const captionTheirs = (label: unknown) => {
    const f = cardFacts(String(label ?? ''))
    if (f) return !!f.caption && !f.captionBy
    try {
      const same = (agent.snapshot() as { component?: string; label?: string; value?: { caption?: string; captionBy?: string } }[]).filter(c => c.component === 'card' && c.label === String(label ?? ''))
      return same.length === 1 && !!same[0].value?.caption && !same[0].value?.captionBy
    } catch {
      return false
    }
  }
  /** The space a card of that title is in, when it isn't the space shown ('' when it is, or can't be told). */
  const spaceElsewhere = (component: string, label: unknown) => {
    if (component !== 'card') return ''
    try {
      const page = agent.snapshot() as { component?: string; label?: string; value?: { space?: string } }[]
      const shown = page.find(c => c.component === 'board')?.value?.space
      const same = page.filter(c => c.component === 'card' && c.label === String(label ?? ''))
      const there = cardFacts(String(label ?? ''))?.space ?? (same.length === 1 ? same[0].value?.space : '')
      return there && shown && there !== shown ? there : ''
    } catch {
      return ''
    }
  }
  const agent = createAgent({
    allow: ({ component, action, args, label }) => {
      if (current && cancelled.has(current.id)) return false
      if (!WHERE[component]) return false
      // Claude asking to see the space shown: the person's Share is the go (strict: "for a minute" never shares)
      if (component === 'board' && action === 'askToShare') {
        const q = shareQuestion?.(String(args?.[0] ?? '').trim())
        return q ? ask(q, 'Share', { strict: true }) : true
      }
      const what = needsAllow(component, action, args, label, spaceElsewhere(component, label), action === 'setCaption' && captionTheirs(label))
      if (!what) return true
      if (component === 'board' && action === 'removeSection' && ownSection(String(args?.[0] ?? ''))) return true
      if (component === 'question-list' && action === 'remove' && ownQuestion(String(args?.[0] ?? ''))) return true
      // a change that waits for the person: the card it's on is framed while they decide (agent/presence.tsx)
      emit('agent-asking', { component, action, label: String(label ?? ''), arg: String(args?.[0] ?? '') })
      // allowed with the rest of its call
      const step = stepKey(action, label, args?.[0])
      const left = allowed.get(step) ?? 0
      if (left > 0) {
        allowed.set(step, left - 1)
        return true
      }
      // a card Claude made itself (its own note, section, shape): it can take it back or redo it without asking (not
      // a caption the user wrote on it)
      if (component === 'card' && action !== 'setCaption' && madeByClaude(label)) return true
      // (only the board's own changes have its Undo: a line taken off Later isn't one of its steps)
      return ask(`Claude wants to ${what}`, undefined, component === 'card' || component === 'board' ? { action } : {})
    },
  })

  snapshot = () => agent.snapshot()

  /**
   * Every ref seen and what it is called: the snapshot lists only the first 100 components, so a card past those (one an
   * earlier call made, "appeared", or one that changed since) is known by its ref from here. Refs are numbered again
   * when the page reloads, and this starts empty again with it. (18 Dec 2026: a tour stop named c130 on a board of 150
   * cards was "No card": its ref was never put as its title.)
   */
  const refLabels = new Map<string, string>()
  const learnRefs = (cs: unknown) => {
    if (Array.isArray(cs)) for (const c of cs as { ref?: string; label?: string }[]) if (c?.ref && c.label) refLabels.set(c.ref, c.label)
  }
  agent.subscribe(ch => learnRefs([ch]))

  /**
   * A card named by its ref (c18) where an action wants another card (placeNextTo, connectTo, focusOn, compare,
   * addSection's cards): put as its title, which is what those take. A ref works for the step's own component already.
   */
  // (a drawing's spec is an object: the cards it names are in around, from, to and at; a tour's stops in card and cards)
  const NAMING = ['around', 'from', 'to', 'at', 'card', 'cards']
  // (what these take is the user's words, never a card: a cell that says "C12" or "c12" stays as written)
  const WORDS = new Set(['setCell', 'addRows', 'setRows', 'addTable', 'addSticky', 'jot', 'append', 'setText', 'comment', 'setCaption', 'rename', 'add'])
  /** The refs in a step's arguments, where a card is named, put as something else. */
  const swapRefs = (v: unknown, put: (ref: string) => string): unknown =>
    Array.isArray(v)
      ? v.map(x => swapRefs(x, put))
      : isRef(v)
        ? put(v)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, NAMING.includes(k) ? swapRefs(x, put) : x]))
          : v
  const withTitles = (input: unknown) => {
    const steps = (input as { steps?: { action?: unknown; args?: unknown[] }[] } | null)?.steps
    if (!Array.isArray(steps)) return input
    const naming = (v: unknown): boolean => (Array.isArray(v) ? v.some(naming) : isRef(v) || (!!v && typeof v === 'object' && NAMING.some(k => naming((v as Record<string, unknown>)[k]))))
    if (!steps.some(s => Array.isArray(s?.args) && !WORDS.has(String(s.action)) && s.args.some(naming))) return input
    learnRefs(agent.snapshot())
    return { ...(input as object), steps: steps.map(s => (Array.isArray(s?.args) && !WORDS.has(String(s.action)) ? { ...s, args: swapRefs(s.args, r => refLabels.get(r) ?? r) as unknown[] } : s)) }
  }
  /**
   * A card named with a character a file name can't hold (a table "Office names: examples" is saved, and shown, as
   * "Office names examples"): named as it shows, unless a card on the page has the name as given.
   */
  const withSafeRefs = (input: unknown) => {
    const steps = (input as { steps?: { ref?: unknown }[] } | null)?.steps
    if (!Array.isArray(steps) || !steps.some(s => typeof s?.ref === 'string' && UNSAFE.test(s.ref))) return input
    const labels = new Set((agent.snapshot() as { label?: string }[]).map(c => c.label))
    return { ...(input as object), steps: steps.map(s => (typeof s?.ref === 'string' && UNSAFE.test(s.ref) && !labels.has(s.ref) ? { ...s, ref: safeName(s.ref) } : s)) }
  }
  /** A step the app refused because nobody pressed Allow: says so, and why, instead of only "refused". */
  const explainRefusal = (out: unknown) => {
    const o = out as { ok?: boolean; error?: { message?: string } } | null
    if (!o || o.ok !== false || !unanswered || !o.error?.message || !/refused/i.test(o.error.message)) return out
    return { ...o, error: { ...o.error, message: `${o.error.message} ${noAllow()}` } }
  }
  /** append or setText on a file it showed (a .md): the file is its own to change, and the card follows it. */
  const withFileWord = (out: unknown) => {
    const o = out as { ok?: boolean; error?: { message?: string } } | null
    const ref = /^card (c\d+) takes no (?:append|setText) now\./.exec(o?.error?.message ?? '')?.[1]
    const label = ref && (refLabels.get(ref) ?? (agent.snapshot() as { ref?: string; label?: string }[]).find(c => c.ref === ref)?.label)
    if (!label || !/file|document|markdown|code|text|sheet/i.test(cardFacts(label)?.kind ?? '')) return out
    return { ...o, error: { ...o!.error, message: `"${label}" shows a file or a link, which the board doesn't write in: change the file itself with your own file tools (read() says where it is), and the card follows. append and setText are for notes, and pages made on the board.` } }
  }
  /** A group named where a card goes ("focus" on "3. Drafts"): said as what it is, with what does work on it. */
  const withGroupWord = (out: unknown) => {
    const o = out as { ok?: boolean; error?: { message?: string } } | null
    const named = /^No component "(.+?)" on the page\. Its labels:/.exec(o?.error?.message ?? '')?.[1]
    const group = named && (boardOf()?.sections ?? []).find(s => s.toLowerCase() === named.toLowerCase())
    if (!group) return out
    const q = JSON.stringify(group)
    return { ...o, error: { ...o!.error, message: `${q} is a group, not a card, so it's an argument of the Board's own actions: focusOn([${q}]), look([${q}]), tidy(${q}), moveSection(${q}, nextTo), foldSection(${q}), tuckSection(${q}), removeSection(${q}).` } }
  }
  /**
   * After a change: what the user now sees that may need fixing, cards on top of each other or sticking out of their
   * section (from the board's own value), so the agent needn't ask the user to look.
   */
  // (setCaption: a pinned caption takes room above its card; makeChart: a chart card comes beside its table)
  const ARRANGING = new Set(['addSection', 'tidy', 'placeNextTo', 'moveToSection', 'fitSection', 'addTable', 'addSticky', 'show', 'addPage', 'bringBack', 'unfold', 'tuckSection', 'foldSection', 'setRows', 'addRows', 'setCaption', 'makeChart'])
  type Comp = { component?: string; ref?: string; label?: string; value?: { overlapping?: string[]; stickingOut?: string[]; section?: string; sections?: string[]; emptySections?: string[]; focus?: string[]; foldedSections?: string[]; tuckedSections?: string[]; space?: string; spaces?: { name: string }[] } }
  const boardOf = () => (agent.snapshot() as Comp[]).find(c => c.component === 'board')?.value
  /**
   * Cards on top of each other inside a group this change touched (a table that grew with addRows over the card under
   * it, one moved in beside another): the group laid out again, as tidy(section) does, before the answer, so the user
   * isn't left to tidy what Claude made (14 Dec 2026). A group the change didn't touch is left as the user arranged it.
   * Answers the groups tidied.
   */
  const tidyTouched = async (out: unknown, steps: unknown, overlapping: string[]) => {
    const comps = agent.snapshot() as Comp[]
    const labelOf = new Map(comps.filter(c => c.ref && c.label).map(c => [c.ref!, c.label!]))
    const sectionOf = new Map(comps.filter(c => c.component === 'card' && c.label && c.value?.section).map(c => [c.label!, c.value!.section!]))
    const touched = new Set<string>()
    const add = (v: unknown) => {
      if (typeof v === 'string') touched.add(labelOf.get(v) ?? v)
      else if (Array.isArray(v)) v.forEach(add)
    }
    for (const s of Array.isArray(steps) ? (steps as { ref?: unknown; args?: unknown }[]) : []) {
      add(s?.ref)
      add(s?.args)
    }
    for (const a of (out as { appeared?: { label?: string }[] } | null)?.appeared ?? []) add(a.label)
    const groups = new Set<string>()
    for (const pair of overlapping) {
      const m = /^"(.*)" and "(.*)"$/.exec(pair)
      if (!m) continue
      // (a card past the snapshot's first 100 components: its section from the board itself)
      const [a, b] = [sectionOf.get(m[1]) ?? cardFacts(m[1])?.section, sectionOf.get(m[2]) ?? cardFacts(m[2])?.section]
      if (a && a === b && (touched.has(a) || touched.has(m[1]) || touched.has(m[2]))) groups.add(a)
    }
    const done: string[] = []
    for (const g of groups) {
      try {
        const r = (await agent.act({ steps: [{ ref: 'Board', action: 'tidy', args: [g] }] } as Parameters<typeof agent.act>[0])) as { ok?: boolean } | null
        if (r?.ok !== false) done.push(g)
      } catch {}
    }
    if (done.length) await new Promise(r => setTimeout(r, 300))
    return done
  }
  /** What the board was before a change, for what the change emptied: the open sections with something in them. A
   *  folded or tucked one isn't counted: what it holds can't be seen, and opening an empty one empties nothing (17 Dec
   *  2026: opening an empty folded group took it off, and the tour stop naming it had nothing to go to). */
  const filledNow = () => {
    const b = boardOf()
    const notOpen = new Set([...(b?.emptySections ?? []), ...(b?.foldedSections ?? []), ...(b?.tuckedSections ?? [])])
    return (b?.sections ?? []).filter(s => !notOpen.has(s))
  }
  /**
   * Sections this change left with nothing in it (every card moved out or taken off): one Claude made is taken off, one
   * the user made is said, so no empty group stays behind (14 Dec 2026: Claude emptied a group and left it there).
   */
  const emptied = async (filled: string[]) => {
    // (in Focus a group's cards are put aside out of sight, or brought beside the cards in focus: not emptied. 18 Dec
    // 2026: Claude turned Focus on, the groups it had made looked empty and were taken off, and Bring back had none.)
    if (boardOf()?.focus) return {}
    const now = boardOf()?.emptySections ?? []
    const gone = now.filter(s => filled.includes(s))
    const removed: string[] = []
    const left: string[] = []
    for (const s of gone) {
      if (!ownSection(s)) {
        left.push(s)
        continue
      }
      try {
        const r = (await agent.act({ steps: [{ ref: 'Board', action: 'removeSection', args: [s] }] } as Parameters<typeof agent.act>[0])) as { ok?: boolean } | null
        ;(r?.ok !== false ? removed : left).push(s)
      } catch {
        left.push(s)
      }
    }
    return {
      ...(removed.length ? { removedEmpty: `${removed.map(s => `"${s}"`).join(', ')} had nothing left in ${removed.length === 1 ? 'it' : 'them'}: taken off.` } : {}),
      ...(left.length ? { emptyNow: `${left.map(s => `"${s}"`).join(', ')} ${left.length === 1 ? 'has' : 'have'} nothing left in ${left.length === 1 ? 'it' : 'them'}: removeSection takes ${left.length === 1 ? 'it' : 'them'} off, unless the user wants ${left.length === 1 ? 'it' : 'them'} kept.` } : {}),
    }
  }
  const withLayout = async (out: unknown, steps: unknown, filled: string[] = []) => {
    const acts = Array.isArray(steps) ? steps.map(s => String((s as { action?: unknown })?.action ?? '')) : []
    if (!acts.some(a => ARRANGING.has(a)) && !filled.length) return out
    // what moved settles first (a new section lays its cards out a moment after it's made; a card is measured once drawn)
    await new Promise(r => setTimeout(r, 300))
    try {
      const empties = filled.length ? await emptied(filled) : {}
      if (Object.keys(empties).length) out = { ...(out as object), layout: empties }
      if (!acts.some(a => ARRANGING.has(a))) return out
      let b = boardOf()
      const tidied = b?.overlapping?.length ? await tidyTouched(out, steps, b.overlapping) : []
      if (tidied.length) b = boardOf()
      const said = { ...empties, ...(tidied.length ? { tidied: `Cards overlapped in ${tidied.map(g => `"${g}"`).join(', ')}: laid out again (tidy).` } : {}) }
      if (!b?.overlapping?.length && !b?.stickingOut?.length) return Object.keys(said).length ? { ...(out as object), layout: said } : out
      return {
        ...(out as object),
        layout: {
          ...said,
          ...(b.overlapping?.length ? { overlapping: b.overlapping } : {}),
          ...(b.stickingOut?.length ? { stickingOut: b.stickingOut } : {}),
          fix: 'tidy(section) lays out what is in a section in rows and fits it; placeNextTo moves one card; tidy() packs the loose cards.',
        },
      }
    } catch {
      return out
    }
  }

  /**
   * A receipt for what the call made: each new card with its space, its section and whether that is the space shown
   * (a card made in another space is out of the user's sight), so the agent needn't look again to know where its work
   * went (13 Dec 2026: a review table went into the space shown, about another topic, and nothing said where).
   */
  const withReceipt = async (out: unknown) => {
    const o = out as { appeared?: { ref?: string; component?: string; label?: string }[] } | null
    const made = o?.appeared?.filter(a => a.component === 'card')
    if (!o || !made?.length) return out
    await new Promise(r => setTimeout(r, 150))
    try {
      const page = agent.snapshot() as { ref?: string; component?: string; label?: string; value?: { kind?: string; space?: string; section?: string } }[]
      const shown = (page.find(c => c.component === 'board')?.value as { space?: string } | undefined)?.space
      const appeared = o.appeared!.map(a => {
        if (a.component !== 'card') return a
        const c = page.find(x => x.ref === a.ref)
        // (past the snapshot's first 100 components on a full board: from the board itself, by its name)
        const v = c?.value ?? cardFacts(String(a.label ?? ''))
        if (!v?.space) return a
        return { ref: a.ref, component: a.component, label: c?.label ?? a.label, kind: v.kind, space: v.space, ...(v.section ? { section: v.section } : {}), spaceShown: !!shown && v.space === shown }
      })
      return { ...o, appeared }
    } catch {
      return out
    }
  }

  /**
   * The board each chat works on: where its last new cards went, or the board it switched to. A chat's new cards go
   * there even when the user has gone to read another board, and the user's view stays put (14 Dec 2026: a chat working
   * on Master Data put each card on Coupa, which he was reading, then moved it). A space named in the step wins, and a
   * switchSpace or newSpace in the call means the chat is choosing for itself. Not for the orb's chat (the space shown).
   */
  // (a real chat id only: with none, the server sends the agent's name in its place, which every caller of that name shares)
  const chatOf = (c: Call) => (c.chat && !c.orb && c.chat !== c.agent ? c.chat : undefined)
  const SPACE_ARG: Record<string, number> = { addSticky: 1, show: 1, addPage: 2, addTable: 2, addStudy: 2, addDraft: 1, tour: 2, drawLayout: 2, drawDiagram: 2 }
  type Step = { ref?: unknown; action?: unknown; args?: unknown[] }
  // (what arranges the whole board shown: with the chat's work on another board, which board was meant can't be told)
  const ARRANGES_SHOWN = new Set(['bringTogether', 'tidy'])
  const toHome = (c: Call, input: unknown): { input: unknown; home?: string; shown?: string; refuse?: string } => {
    const steps = (input as { steps?: Step[] } | null)?.steps
    const chat = chatOf(c)
    const home = chat ? homes.get(chat) : undefined
    if (!home || !Array.isArray(steps) || steps.some(s => s?.action === 'switchSpace' || s?.action === 'newSpace')) return { input }
    const b = boardOf()
    if (!b?.space || b.space === home) return { input }
    // gone, renamed or no longer shared: the space shown, as before
    if (!(b.spaces ?? []).some(s => s.name === home)) {
      forgetHome(chat!)
      return { input }
    }
    // bringTogether or a whole-board tidy while the user reads another board: it would rearrange the board they're on,
    // not the chat's (16 Dec: a chat working on Master Data packed up Coupa, which he was reading). Asked which first
    const whole = steps.find(s => (String(s?.ref ?? '') === 'Board' || refLabels.get(String(s?.ref ?? '')) === 'Board') && ARRANGES_SHOWN.has(String(s?.action ?? '')) && !(Array.isArray(s.args) && s.args.length && String(s.args[0] ?? '').trim()))
    if (whole)
      return {
        input,
        refuse: `${whole.action} arranges the board the user is looking at ("${b.space}"), but this chat's work is on "${home}", so nothing ran. For "${home}": put switchSpace("${home}") before it in the same call (the user's view goes there). For the board the user is on, if that's what they asked: put switchSpace("${b.space}") before it.`,
      }
    let moved = false
    const next = steps.map(s => {
      const at = SPACE_ARG[String(s?.action ?? '')]
      if (at === undefined || (Array.isArray(s.args) && s.args.length > at && s.args[at] != null && String(s.args[at]).trim())) return s
      moved = true
      const args = Array.isArray(s.args) ? [...s.args] : []
      while (args.length < at) args.push(undefined)
      args[at] = home
      return { ...s, args }
    })
    return moved ? { input: { ...(input as object), steps: next }, home, shown: b.space } : { input }
  }
  /**
   * After a call: the chat's board is the one it moved cards to (moveToSpace), else where its new cards went (all on
   * one board), else the one it switched to.
   */
  const noteHome = (c: Call, steps: unknown, out: unknown) => {
    const chat = chatOf(c)
    if (!chat || (out as { ok?: boolean } | null)?.ok === false) return
    const list = Array.isArray(steps) ? (steps as Step[]) : []
    const names = new Set((boardOf()?.spaces ?? []).map(s => s.name))
    const movedTo = list.filter(s => s?.action === 'moveToSpace').map(s => String(s.args?.[0] ?? '').trim()).filter(n => names.has(n)).pop()
    if (movedTo) return setHome(chat, movedTo)
    const made = ((out as { appeared?: { component?: string; space?: string }[] } | null)?.appeared ?? []).filter(a => a.component === 'card' && a.space)
    const spaces = new Set(made.map(a => a.space!))
    if (spaces.size === 1) return setHome(chat, [...spaces][0])
    if (list.some(s => s?.action === 'switchSpace' || s?.action === 'newSpace')) {
      const now = boardOf()?.space
      if (now) setHome(chat, now)
    }
  }

  /**
   * Several steps of one call that would each wait for the person: one question for all of them, before any runs
   * ("Claude wants to do 4 things: …", Allow all). Allowed, they go through; not, the call doesn't run at all. A step
   * named by a ref or title the page doesn't know is left to ask on its own.
   */
  const askAllAtOnce = async (steps: { ref?: unknown; action?: unknown; args?: unknown[] }[]) => {
    allowed = new Map()
    const page = agent.snapshot() as { ref?: string; component?: string; label?: string }[]
    const find = (ref: unknown) => {
      const r = String(ref ?? '')
      return page.find(c => c.ref === r) ?? page.find(c => c.label === r) ?? page.find(c => c.label?.toLowerCase() === r.toLowerCase())
    }
    const asks = steps.flatMap(s => {
      const c = find(s.ref)
      const own = c && ((c.component === 'card' && s.action !== 'setCaption' && madeByClaude(c.label)) || (c.component === 'board' && s.action === 'removeSection' && ownSection(String(s.args?.[0] ?? ''))) || (c.component === 'question-list' && s.action === 'remove' && ownQuestion(String(s.args?.[0] ?? ''))))
      const what = c && !own && needsAllow(String(c.component), String(s.action ?? ''), s.args, c.label, spaceElsewhere(String(c.component), c.label), s.action === 'setCaption' && captionTheirs(c.label))
      return what ? [{ what, action: String(s.action), component: String(c!.component), label: String(c!.label ?? ''), arg: String(s.args?.[0] ?? '') }] : []
    })
    if (asks.length < 2) return true
    for (const a of asks) emit('agent-asking', { component: a.component, action: a.action, label: a.label, arg: a.arg })
    // one per line, each short enough to read at a glance; past six, the rest are counted (the box stays on screen)
    const SHOWN = 6
    const line = (w: string) => {
      const t = `${w[0].toUpperCase()}${w.slice(1)}`
      return t.length > 90 ? `${t.slice(0, 89).trimEnd()}…` : t
    }
    const list = [
      ...asks.slice(0, asks.length > SHOWN + 1 ? SHOWN : asks.length).map((a, i) => `${i + 1}. ${line(a.what)}`),
      ...(asks.length > SHOWN + 1 ? [`…and ${asks.length - SHOWN} more like these`] : []),
    ].join('\n')
    const ok = await ask(`Claude wants to do ${asks.length} things:\n${list}`, 'Allow all', { action: 'several' })
    if (ok)
      for (const a of asks) {
        const step = stepKey(a.action, a.label, a.arg)
        allowed.set(step, (allowed.get(step) ?? 0) + 1)
      }
    return ok
  }
  // the server says which window this is; the one used last answers the board tools
  const here = () => me && document.visibilityState === 'visible' && post('/api/agent/here', { client: me }).catch(() => {})
  onEvent('hello', (d: { client?: number }) => {
    me = Number(d.client) || 0
    here()
  })
  // this window may have been told before the bridge started
  me = Number(lastEvent('hello')?.client) || 0
  here()
  addEventListener('focus', here)
  document.addEventListener('visibilitychange', here)

  // Calls from several agents (two chats) can come at once. What the board shows an agent (its access) is one setting
  // for the whole page, and an act's Allow belongs to the act running, so: a call runs alongside others only when they
  // see the board the same way, and one act at a time. The rest wait their turn, in order.
  const accessOf = (c: Call) => (c.access === 'all' || c.access === 'off' ? c.access : 'shared')
  // (the orb's chat sees the space shown only: a call that sees the board otherwise waits for it, and the other way)
  const seesAs = (c: Call) => `${accessOf(c)}${c.orb ? ':shown' : ''}`
  const running: Call[] = []
  const waiting: Call[] = []
  const canStart = (c: Call) => running.every(r => seesAs(r) === seesAs(c)) && !(c.tool === 'act' && running.some(r => r.tool === 'act'))
  const next = () => {
    for (let i = 0; i < waiting.length; i++) {
      const c = waiting[i]
      if (!canStart(c)) continue
      waiting.splice(i--, 1)
      running.push(c)
      // an orb chat changing the board: its card comes (agent/chatCards.tsx), the first time
      if (c.orb && c.chat && c.tool === 'act' && ((c.input as { steps?: Step[] })?.steps ?? []).some(s => s?.action !== 'read')) emit('orb-acts', { chat: c.chat })
      // the board says an agent is at work (agent/presence.tsx), until the last answer has gone back
      if (running.length === 1) emit('agent-busy', { on: true, tool: c.tool, agent: c.agent || '', chat: chatOf(c) || '' })
      // minimised or behind other windows: the call keeps its pace all the same (agent/awake.ts)
      void awake(() => answer(c)).finally(() => {
        cancelled.delete(c.id)
        running.splice(running.indexOf(c), 1)
        if (!running.length) emit('agent-busy', { on: false })
        next()
      })
    }
  }
  // A call the agent gave up on (it timed out, or its chat was stopped): dropped if it hasn't run yet; if it's running,
  // its Allow (if one is up) is taken back and none of its later steps run.
  onEvent('agent-call-cancel', (d: { id?: string }) => {
    const id = String(d?.id ?? '')
    const i = waiting.findIndex(w => w.id === id)
    if (i >= 0) return void waiting.splice(i, 1)
    if (!running.some(r => r.id === id)) return
    cancelled.add(id)
    stops.get(id)?.abort()
    if (current?.id === id) dispatchEvent(new CustomEvent('cockpit:agent-ask-cancel'))
  })
  onEvent('agent-call', (c: Call) => {
    if (!me || c.client !== me) return
    // (one the page already has, sent again, runs once)
    if (running.some(r => r.id === c.id) || waiting.some(w => w.id === c.id)) return
    waiting.push(c)
    next()
  })
  const answer = async (c: Call) => {
    let output: unknown
    // for the log (Settings > Agents): what it asked, and the cards it could see then (titles only)
    let what = ''
    let saw: string[] = []
    try {
      // the board shows this agent only what its access allows (agent/view.ts)
      await setAgentAccess(accessOf(c), c.agent || '', !!c.orb)
      // the board's agent parts load after the page: a call that comes just after a reload waits a moment for them,
      // instead of finding nothing on the page
      for (let i = 0; i < 50 && !(agent.snapshot() as { component?: string }[]).some(x => x?.component === 'board'); i++)
        await new Promise(r => setTimeout(r, 100))
      saw = agentView().titles
      if (c.tool === 'query') what = `looked for "${String((c.input as { text?: unknown })?.text ?? '').slice(0, 80)}"`
      if (c.tool === 'act') {
        const given = (c.input as { steps?: { ref?: unknown; action?: unknown; args?: unknown[] }[] } | null)?.steps
        if (Array.isArray(given) && given.every(s => s && typeof s === 'object'))
          c.input = { ...(c.input as object), steps: await clearNames(c.chat || '', given, () => agent.snapshot() as { ref?: string }[], async text => agent.query({ text }), (s, put) => (WORDS.has(String(s.action)) ? s.args! : (swapRefs(s.args, put) as unknown[]))) }
        const steps = ((c.input as { steps?: { ref?: unknown; action?: unknown }[] })?.steps || []).slice(0, 5)
        what = steps.map(s => `${String(s.action ?? '')} on ${String(s.ref ?? '')}`).join(', ')
        saw = []
      }
      if (c.tool === 'snapshot') {
        output = compactActions(onPage(agent.snapshot()))
        // the board itself always answers; nothing at all means the page couldn't be read, not an empty board
        if (Array.isArray(output) && !output.some(x => (x as { component?: string })?.component === 'board'))
          output = [{ component: 'note', text: "Cockpit's board couldn't be read just now (the page may be reloading). Nothing is lost: look again in a moment, and don't take this for an empty board." }, ...output]
      }
      else if (c.tool === 'act') {
        const steps = (c.input as { steps?: { ref?: unknown; action?: unknown; args?: unknown[] }[] })?.steps
        current = c
        unanswered = null
        if (Array.isArray(steps) && !(await askAllAtOnce(steps))) output = { ok: false, error: { message: `The user did not allow these changes, so none of the steps ran. ${noAllow()}` }, steps: [] }
        else {
          const stop = new AbortController()
          stops.set(c.id, stop)
          try {
            later = {}
            const filled = filledNow()
            const homed = toHome(c, withTitles(c.input))
            if (homed.refuse) throw new Error(homed.refuse)
            const acted = await agent.act(withSafeRefs(homed.input) as Parameters<typeof agent.act>[0], { signal: stop.signal })
            learnRefs((acted as { appeared?: unknown } | null)?.appeared)
            output = await withReceipt(await withLayout(withFileWord(withGroupWord(explainRefusal(trimAct(acted, steps)))), steps, filled))
            if (homed.home && output && typeof output === 'object')
              output = { ...(output as object), placed: `New cards went to "${homed.home}", the board this chat works on; the user is looking at "${homed.shown}" and stays there. Name a board in the step to put one elsewhere.` }
            noteHome(c, steps, output)
          } finally {
            stops.delete(c.id)
          }
        }
      }
      else if (c.tool === 'query') {
        output = onPage(await findEvery(agent.query, (c.input || {}) as QueryInput))
        // (26 cards found came with 26 lists of what each can do: 9.8k characters, 31 Dec 2026)
        if (Array.isArray(output) && output.filter(x => (x as Part)?.component === 'card').length > 3) output = compactActions(output)
      }
      else output = { error: `No tool ${c.tool}` }
    } catch (e: any) {
      output = { error: e?.message || String(e) }
    } finally {
      // however it ended (a refused act throws): what the board does from here is the person's again, not this agent's
      if (current === c) {
        allowed = new Map()
        current = null
      }
    }
    tellRefs(c.chat || '', output)
    // for the Activity page: the steps that ran, card by card (by title), and the one it stopped at
    let logSteps: { action: string; card: string }[] | undefined
    let failed: { action: string; card: string; why: string } | undefined
    if (c.tool === 'act') {
      const asked = ((c.input as { steps?: { ref?: unknown; action?: unknown }[] })?.steps || []).slice(0, 12)
      let label = new Map<string, string>()
      try {
        label = new Map((agent.snapshot() as { ref?: string; label?: string }[]).filter(x => x.ref && x.label).map(x => [x.ref!, x.label!]))
      } catch {}
      const card = (r: unknown) => label.get(String(r ?? '')) || String(r ?? '')
      const o = output as { ok?: boolean; error?: { step?: number; message?: string } | string; steps?: unknown[] } | null
      const err = o && typeof o === 'object' ? o.error : undefined
      const at = err && typeof err === 'object' && typeof err.step === 'number' ? err.step : err ? 0 : -1
      const ran = at >= 0 ? asked.slice(0, at) : o?.ok === false ? [] : asked
      logSteps = ran.map(s => ({ action: String(s.action ?? ''), card: card(s.ref) }))
      if (at >= 0 || o?.ok === false) {
        const s = asked[Math.max(0, at)]
        failed = { action: String(s?.action ?? ''), card: card(s?.ref), why: String((typeof err === 'object' ? err?.message : err) || 'it did not go through').slice(0, 240) }
      }
    }
    post('/api/agent/result', { id: c.id, output, what, saw, steps: logSteps, failed }).catch(() => {})
  }
}

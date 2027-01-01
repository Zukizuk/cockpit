// What the phone's page knows: the code, the boards on the user's server, and the pieces of them it has fetched. What's
// on the server is scrambled (server/lib/phone.js); it's opened here with the code in the link the computer shows.
// Fetched pieces stay on the phone as they came, still scrambled: what was seen once shows again with no connection.
import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import type { BoardLink, Drawing, ShapeData, StickyColor } from '../src/api'
import { pageTooOld } from './page.ts'

// ---- what the computer sends (server/lib/phone-pack.js) -------------------------------------------------------------

export type CardType = 'item' | 'note' | 'table' | 'chart' | 'draft' | 'study' | 'listen' | 'tour' | 'shape' | 'section'
/** A card. body, blob, pdf, marks, state, pic and assets name pieces, fetched when they're needed. One whose contents are
 *  hidden on the board says only what it is; the rest is under `real`, shown once it's asked for (bareOf, rows.ts). */
export type PhoneCard = {
  id: string
  t: CardType
  title: string
  /** The agent that made it, and when it came or last changed. */
  by?: string
  at?: number
  /** Where it lies (none: no window has put it on the board yet). */
  x?: number
  y?: number
  w?: number
  h?: number
  color?: StickyColor
  /** Its caption. */
  cap?: string
  /** The diagram it's a piece of. */
  dia?: string
  inside?: string
  small?: boolean
  veiled?: boolean
  real?: Partial<PhoneCard>
  /** Its file is gone; or why it can't be shown; or how big it is, when it's too big to send. */
  gone?: boolean
  cant?: string
  big?: number
  /** A shown item's format and source, and which a note, a draft or a chart is. */
  fmt?: string
  src?: string
  kind?: string
  lang?: string
  note?: string
  url?: string
  site?: string
  byline?: string
  /** Its first words. */
  say?: string
  grid?: string[][]
  count?: number
  body?: string
  blob?: string
  mime?: string
  size?: number
  pdf?: string
  pic?: string
  marks?: string
  state?: string
  assets?: Record<string, string>
  cut?: boolean
  /** A chart's numbers are written on it. */
  values?: boolean
  shape?: ShapeData
  stops?: { cards: string[]; say: string; label?: string }[]
  folded?: boolean
  /** Tucked away at the top edge of the board, or in a group that is. */
  away?: boolean
}
export type PhoneIndex = {
  id: string
  name: string
  cards: PhoneCard[]
  links: BoardLink[]
  drawings: Omit<Drawing, 'space'>[]
  stay: { private: number; kinds: Record<string, number> }
}
type Sent = { v?: number; from: string; boards: { id: string; name: string; index: string; cards: number; stopped?: number }[] }
type Devices = { devices?: { id: string; kid: string; at: number; list: string }[] }

// ---- opening what's scrambled ---------------------------------------------------------------------------------------

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** A code as typed, tidied (spaces, dashes, small letters, an O for a 0); '' when it isn't one. */
export function codeOf(typed: string) {
  const c = typed.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return c.length === 16 && [...c].every(x => LETTERS.includes(x)) ? c : ''
}

/** The code in what was pasted or scanned: the code itself, or the link that carries it. */
export const codeIn = (text: string) => codeOf(/[#&?]k=([^&\s]+)/.exec(text)?.[1] ?? text)

type Keys = { kid: string; seal: CryptoKey }
const utf8 = (s: string) => new TextEncoder().encode(s)
/** The code's two keys: one opens pieces; the other, which names them, says which copies this code is for (kid). */
export async function keysOf(code: string): Promise<Keys> {
  const typed = await crypto.subtle.importKey('raw', utf8(code), 'PBKDF2', false, ['deriveBits'])
  const both = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: utf8('cockpit-phone-v1'), iterations: 200_000 }, typed, 512)
  const seal = await crypto.subtle.importKey('raw', both.slice(0, 32), 'AES-GCM', false, ['decrypt'])
  const name = await crypto.subtle.importKey('raw', both.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const kid = [...new Uint8Array(await crypto.subtle.sign('HMAC', name, utf8('kid')))].map(b => b.toString(16).padStart(2, '0')).join('')
  return { kid: kid.slice(0, 12), seal }
}

/** A piece as it was before it was scrambled (seal() in server/lib/phone.js says how it's laid out). */
export async function unseal(keys: Keys, name: string, sealed: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.subarray(0, 12), additionalData: utf8(name) }, keys.seal, sealed.subarray(12)))
  if (plain[0] !== 1) return plain.subarray(1)
  return new Uint8Array(await new Response(new Blob([plain.subarray(1)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

// ---- kept on the phone ----------------------------------------------------------------------------------------------

/** A small thing kept between visits; storage that's blocked is as good as empty. */
export const keptValue = {
  get: (key: string) => {
    try {
      return localStorage.getItem(`cockpit-phone.${key}`) ?? ''
    } catch {
      return ''
    }
  },
  set: (key: string, value: string) => {
    try {
      localStorage.setItem(`cockpit-phone.${key}`, value)
    } catch {
      // kept for this visit only
    }
  },
}
const PIECES = 'cockpit-phone-pieces'
const box = async () => {
  try {
    return await caches.open(PIECES)
  } catch {
    return null
  }
}

// ---- the boards -----------------------------------------------------------------------------------------------------

export type PhoneBoard = { key: string; id: string; name: string; /** the computer it's from */ from: string; at: number; /** its index's piece */ piece: string; /** since when it's no longer kept up to date: an old copy */ stopped?: number; index: PhoneIndex | null }
export type State = {
  code: string
  boards: PhoneBoard[]
  /** Whether the boards are known yet (from this phone's own copies, or asked). */
  ready: boolean
  /** away: the server can't be reached. code: nothing there opens with this code. */
  trouble: '' | 'away' | 'code'
  /** When this page last heard from the server. */
  heardAt: number
}

/** The code comes in the link (#k=…, which no server is ever sent) and is kept; the link keeps it too, so a page added
 *  to the Home Screen, which has storage of its own, opens with it. */
/** Codes another was put in place of here. The Home Screen opens the address it was added with, its old code in it, every
 *  time: that one no longer counts, or the new code would have to be typed again at each opening. */
const leftBehind = () => keptValue.get('codes-before').split(' ').filter(Boolean)
function firstCode() {
  const given = codeOf(new URLSearchParams(location.hash.slice(1)).get('k') ?? '')
  const kept = codeOf(keptValue.get('code'))
  if (!given || (kept && leftBehind().includes(given))) return kept
  keptValue.set('code', given)
  return given
}

let state: State = { code: firstCode(), boards: [], ready: false, trouble: '', heardAt: 0 }
const told = new Set<() => void>()
function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  for (const f of told) f()
}
/** What's known right now (useStore: and whenever that changes). */
export const current = () => state
export const useStore = () => useSyncExternalStore(f => (told.add(f), () => void told.delete(f)), current)

let keys: { code: string; made: Promise<Keys> } | null = null
const myKeys = () => {
  if (keys?.code !== state.code) keys = { code: state.code, made: keysOf(state.code) }
  return keys.made
}

/** Another code, typed in. Says what's wrong with it, if anything: short, when it isn't a whole one; nothing, when it opens
 *  nothing here while the one before does, which then stays. */
export async function enterCode(typed: string): Promise<'' | 'short' | 'nothing'> {
  const code = codeIn(typed)
  if (!code) return 'short'
  if (state.boards.length && !(await opensSome(code))) return 'nothing'
  keptValue.set('codes-before', [...new Set([...leftBehind(), state.code])].filter(c => c && c !== code).slice(-8).join(' '))
  keptValue.set('code', code)
  // (the link carries it again, for Add to Home Screen)
  history.replaceState(history.state, '', `#k=${code}`)
  forgetHeld()
  set({ code, boards: [], ready: false, trouble: '' })
  await look()
  return ''
}
async function opensSome(code: string) {
  try {
    const all = ((await (await fetch('boards.json', { cache: 'no-store' })).json()) as Devices).devices ?? []
    const { kid } = await keysOf(code)
    return all.some(d => d.kid === kid)
  } catch {
    return false
  }
}

const NONE = '{"devices":[]}'
/** The layout of what's sent that this page knows (server/lib/phone-pack.js). */
const KNOWS = 1
let looking: Promise<void> | null = null
/** Asks the server what's there now. One at a time: whoever asks meanwhile gets the same answer. */
export function look() {
  return (looking ??= lookNow().finally(() => (looking = null)))
}
async function lookNow() {
  if (!state.code) return
  for (let tries = 0; ; tries++) {
    let text: string
    try {
      const r = await fetch('boards.json', { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
      if (!r.ok && r.status !== 404) throw new Error(String(r.status))
      text = r.ok ? await r.text() : NONE
    } catch {
      set({ trouble: state.trouble === 'code' ? 'code' : 'away', ready: true })
      return
    }
    try {
      await take(text)
      keptValue.set('boards', text)
      return
    } catch {
      // the computer sent something new just now, and what this answer names is gone already: asked once more
      if (tries) return set({ trouble: 'away', ready: true })
    }
  }
}

/** What the server says is there, opened. */
async function take(text: string, fromHere = false) {
  const all = (JSON.parse(text) as Devices).devices ?? []
  const { kid } = await myKeys()
  const mine = all.filter(d => d.kid === kid && d.list)
  const boards: PhoneBoard[] = []
  for (const d of mine) {
    const sent = await readPiece<Sent>('json', d.list)
    // (a newer Cockpit sent it, in a way this page doesn't know yet)
    if ((sent.v ?? 1) > KNOWS) pageTooOld()
    for (const b of sent.boards) {
      const key = `${d.id}/${b.id}`
      const was = state.boards.find(x => x.key === key)
      // (until its new index is here it shows as it was)
      boards.push({ key, id: b.id, name: b.name, from: sent.from, at: d.at, piece: b.index, index: was?.index ?? null, ...(b.stopped ? { stopped: b.stopped } : {}) })
    }
  }
  const same = boards.length === state.boards.length && boards.every((b, i) => b.key === state.boards[i].key && b.piece === state.boards[i].piece && b.name === state.boards[i].name && b.stopped === state.boards[i].stopped)
  const trouble = !mine.length && all.length ? 'code' : ''
  const heard = fromHere ? {} : { heardAt: Date.now(), trouble: trouble as State['trouble'] }
  // (nothing new: who shows the boards isn't told again, unless the connection came back)
  if (same && state.ready && boards.every(b => b.index)) {
    if (!fromHere) state.trouble === trouble ? (state.heardAt = Date.now()) : set(heard)
    return
  }
  const indexes = await Promise.all(boards.map(b => readPiece<PhoneIndex>('json', b.piece)))
  set({ boards: boards.map((b, i) => ({ ...b, index: indexes[i] })), ready: true, ...heard })
  if (!fromHere) void tidy(mine.map(d => d.list))
}

/** Every piece a card names. */
export const piecesOf = (c: Partial<PhoneCard>): string[] => [c.body, c.blob, c.pdf, c.marks, c.state, c.pic, ...Object.values(c.assets ?? {}), ...(c.real ? piecesOf(c.real) : [])].filter((n): n is string => !!n)

/** What no board needs any more goes off the phone too. */
async function tidy(lists: string[]) {
  const wanted = new Set(lists)
  for (const b of state.boards) {
    wanted.add(b.piece)
    for (const c of b.index?.cards ?? []) for (const n of piecesOf(c)) wanted.add(n)
  }
  const kept = await box()
  for (const r of (await kept?.keys()) ?? []) if (!wanted.has(r.url.split('/').pop()!)) await kept!.delete(r)
}

/** Starts: first what this phone has from the last time, then what's on the server, asked again while it's looked at. */
export async function start() {
  const last = keptValue.get('boards')
  if (state.code && last) await take(last, true).catch(() => {})
  const now = () => document.visibilityState === 'visible' && void look()
  now()
  setInterval(now, 15_000)
  document.addEventListener('visibilitychange', now)
  addEventListener('online', now)
  // (the link opened again in this same tab, with another code: nothing loads by itself then)
  addEventListener('hashchange', () => {
    const given = codeOf(new URLSearchParams(location.hash.slice(1)).get('k') ?? '')
    if (given && given !== state.code) void enterCode(given)
  })
}

// ---- pieces ---------------------------------------------------------------------------------------------------------

/** A piece as it's kept on the server: from this phone if it was here before (`anew`: from the server all the same). */
async function sealedOf(name: string, anew = false) {
  const at = `b/${name}`
  const kept = await box()
  const was = anew ? undefined : await kept?.match(at).catch(() => undefined)
  if (was) return was
  const r = await fetch(at, anew ? { cache: 'reload' } : undefined)
  if (!r.ok) throw Object.assign(new Error(`${r.status}`), { gone: r.status === 404 })
  // (a phone with no room left still shows it)
  await kept?.put(at, r.clone()).catch(() => {})
  return r
}
/** A piece's contents. One that doesn't open was cut short on its way here, or as it was kept: it's fetched again, once. */
async function bytesOf(name: string) {
  const mine = await myKeys()
  const open = async (anew: boolean) => unseal(mine, name, new Uint8Array(await (await sealedOf(name, anew)).arrayBuffer()))
  return open(false).catch(e => {
    if (e.name === 'OperationError') return open(true)
    throw e
  })
}

/** Fetches what a card needs before it's opened, so that it opens at once, and with no connection. */
export async function fetchAhead(cards: PhoneCard[]) {
  if (!(await box())) return
  for (const c of cards) for (const name of piecesOf(c)) if (state.trouble || (await sealedOf(name).then(() => false, () => true))) return
}

/** What a file is, by how it starts: a picture beside a note comes with no word of its own. */
export function mimeOf(b: Uint8Array) {
  const starts = String.fromCharCode(...b.subarray(0, 256))
  if (starts.startsWith('\x89PNG')) return 'image/png'
  if (starts.startsWith('\xff\xd8')) return 'image/jpeg'
  if (starts.startsWith('GIF8')) return 'image/gif'
  if (starts.startsWith('RIFF') && starts.slice(8, 12) === 'WEBP') return 'image/webp'
  if (starts.startsWith('%PDF')) return 'application/pdf'
  if (/^(\xef\xbb\xbf)?\s*<(\?xml|svg|!doctype svg|!--)/i.test(starts)) return 'image/svg+xml'
  return ''
}

type As = 'text' | 'json' | 'url'
/** One piece, opened. Those not looked at for longest go first when there are too many, or too much of them. */
type Held = { value?: unknown; error: string; made: Promise<void>; size: number }
const held = new Map<string, Held>()
const HOLD = 400
const HOLD_BYTES = 90 * 1024 * 1024

/** Where the page draws a file from. A drawing (SVG) can hold a script, and opened on its own from here (the phone's own
 *  "Open image") it would run as this page: it gets an address that's nobody's. */
function addressOf(b: Uint8Array<ArrayBuffer>, type: string) {
  const file = new Blob([b], { type })
  if (!/svg|xml|html/.test(type)) return URL.createObjectURL(file)
  return new Promise<string>((done, bad) => {
    const r = new FileReader()
    r.onload = () => done(r.result as string)
    r.onerror = () => bad(r.error)
    r.readAsDataURL(file)
  })
}

function hold(as: As, name: string, mime = ''): Held {
  const key = `${as} ${name}`
  const was = held.get(key)
  if (was && !was.error) {
    held.delete(key)
    held.set(key, was)
    return was
  }
  const h: Held = { error: '', size: 0, made: Promise.resolve() }
  h.made = bytesOf(name).then(
    async b => {
      h.size = b.length
      if (as === 'url') h.value = await addressOf(b, mime || mimeOf(b))
      else {
        const text = new TextDecoder().decode(b)
        h.value = as === 'json' ? JSON.parse(text) : text
      }
      letGo()
    },
    e => {
      h.error = e.gone ? 'gone' : e.name === 'OperationError' ? 'sealed' : 'away'
      // (the board has changed since: what's there now is asked for)
      if (e.gone) void look()
    },
  )
  held.set(key, h)
  return h
}
function letGo() {
  let size = [...held.values()].reduce((n, h) => n + h.size, 0)
  for (const [key, h] of held) {
    if (held.size <= HOLD && size <= HOLD_BYTES) return
    if (h.value === undefined) continue
    size -= h.size
    held.delete(key)
    // (one still on the screen was drawn already; drawn again, it's opened again)
    if (key.startsWith('url ')) URL.revokeObjectURL(h.value as string)
  }
}
function forgetHeld() {
  for (const [key, h] of held) if (key.startsWith('url ') && h.value) URL.revokeObjectURL(h.value as string)
  held.clear()
}

export async function readPiece<T>(as: As, name: string, mime?: string): Promise<T> {
  const h = hold(as, name, mime)
  await h.made
  if (h.error) throw Object.assign(new Error(h.error), { why: h.error })
  return h.value as T
}

/** What's wrong with a piece, in words. */
export const WHY: Record<string, string> = {
  away: "Your server can't be reached, and this isn't on your phone yet.",
  gone: 'This was just changed on your computer. One moment…',
  sealed: 'This could not be opened. Change the card on your computer, and it comes here again.',
}

/** A piece, opened: nothing until it's here, or why it isn't. One here already is there at the first draw. When a card
 *  changes while it's looked at, the one before stays until the new one is here. */
export function usePiece<T>(as: As, name: string | undefined, mime?: string): { value?: T; error: string } {
  const [, again] = useReducer((n: number) => n + 1, 0)
  const before = useRef<unknown>(undefined)
  const back = useStore().trouble === ''
  useEffect(() => {
    if (!name) return
    let here = true
    const h = hold(as, name, mime)
    if (h.value === undefined) void h.made.then(() => here && again())
    return () => void (here = false)
    // (asked again once the server answers again)
  }, [as, name, mime, back])
  const h = name ? held.get(`${as} ${name}`) : undefined
  const value = h?.value ?? (name ? before.current : undefined)
  useEffect(() => {
    before.current = value
  })
  return { value: value as T | undefined, error: h?.error ?? '' }
}

type Find = (href: string) => string | null
const NO_PICTURES: Find = () => null
/** The pictures a text shows from files beside it, each as an address the page can draw; null until they're here. */
export function useAssets(assets?: Record<string, string>): Find | null {
  const [find, setFind] = useState<Find | null>(() => (assets ? null : NO_PICTURES))
  const key = JSON.stringify(assets ?? {})
  useEffect(() => {
    let here = true
    const all = Object.entries(assets ?? {}).map(async ([href, name]) => [href, await readPiece<string>('url', name).catch(() => '')] as const)
    void Promise.all(all).then(got => {
      const at = new Map(got)
      if (here && at.size) setFind(() => (href: string) => at.get(href) || null)
    })
    return () => void (here = false)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return find
}

// ---- what has been opened -------------------------------------------------------------------------------------------

type Seen = Record<string, { since: number; ids: Record<string, number> }>
const DAY = 24 * 3600_000
const seen: Seen = (() => {
  try {
    return JSON.parse(keptValue.get('seen') || '{}') as Seen
  } catch {
    return {}
  }
})()
const keepSeen = () => keptValue.set('seen', JSON.stringify(seen))
/** On a board seen for the first time, what's older than a day is no news. (When that was is kept at once: what comes
 *  between two visits is news, though nothing was opened on the first.) */
function seenOn(board: string) {
  if (!seen[board]) {
    seen[board] = { since: Date.now() - DAY, ids: {} }
    keepSeen()
  }
  return seen[board]
}

/** Whether an agent made or changed this since it was last opened here. */
export function isNew(board: string, what: { id: string; by?: string; at: number }) {
  const s = seenOn(board)
  return !!what.by && what.at > Math.max(s.since, s.ids[what.id] ?? 0)
}
/** These were opened (all there is on the board: nothing older is kept). */
export function markSeen(board: string, opened: { id: string; at: number }[], all: { id: string }[]) {
  const s = seenOn(board)
  const on = new Set(all.map(x => x.id))
  for (const id of Object.keys(s.ids)) if (!on.has(id)) delete s.ids[id]
  let changed = false
  for (const x of opened) if ((s.ids[x.id] ?? 0) < x.at) (s.ids[x.id] = x.at), (changed = true)
  if (!changed) return
  keepSeen()
  set({})
}

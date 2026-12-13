// One stack for everything that can open over the board (the rules on the board's "Overlay state rules" table).
// Each surface says what layer it is on when it opens and leaves when it closes; from that alone:
//   - the newest on the highest layer is on top (layer first, then the order they opened in);
//   - the keys go to the top surface that takes keys, else to the board (a text field keeps its own typing);
//   - Esc closes the top surface only, one per press (a surface that handles Esc itself, as Radix's do, is left to);
//   - closing puts focus back where it was before it opened, else on the board;
//   - a modal surface makes the board and every surface under it inert;
//   - <body data-top data-keys> say which is on top and which has the keys (for CSS and the tests).
// Instead of each surface checking a list of the others ("is a dialog, a menu, full screen or a tour open?").

export type Layer = 'chrome' | 'panel' | 'full' | 'dialog' | 'menu' | 'notice'
export const LAYERS: Layer[] = ['chrome', 'panel', 'full', 'dialog', 'menu', 'notice']
const RANK: Record<Layer, number> = { chrome: 1, panel: 2, full: 3, dialog: 4, menu: 5, notice: 6 }

export type Surface = {
  id: string
  layer: Layer
  /** It takes the keys while it is the top surface that does (the board's single keys wait). 'bare': only keys with no
   *  Ctrl, Alt or ⌘ (a tour's arrows and letters); the board keeps its Ctrl ones (undo, zoom) and ? for the list of keys. */
  keys?: boolean | 'bare'
  /** Esc: a function the stack calls to close it; 'own' when it closes on Esc itself; none: Esc passes it by. */
  esc?: (() => void) | 'own'
  /** Covers the board: the board and every surface under it are inert while it's open. */
  modal?: boolean
  /** Where it is on the page (for focus, inert, and which surface a text field belongs to). */
  el?: () => Element | null
}
type Entry = Surface & { order: number; back: Element | null }

let stack: Entry[] = []
let seq = 0
const watchers = new Set<() => void>()

/** Every open surface, bottom to top. */
export const surfaces = (): readonly Entry[] => [...stack].sort((a, b) => RANK[a.layer] - RANK[b.layer] || a.order - b.order)
export const topSurface = (keep: (e: Entry) => boolean = e => e.layer !== 'notice') => surfaces().filter(keep).at(-1)
/** The surface that has the keys, if any (none: the board has them). */
export const keysOwner = () => topSurface(e => !!e.keys)
/** The board has this key: nothing has the keys, or what has them takes only bare keys and this is a combination. */
export const boardHasKeys = (combo = false) => {
  const owner = keysOwner()
  return !owner || (owner.keys === 'bare' && combo)
}
/** Open, by its id or an id's start ('comments:' for any comment thread). */
export const isOpen = (id: string) => stack.some(e => e.id === id || (id.endsWith(':') && e.id.startsWith(id)))
export const hasKeys = (id: string) => keysOwner()?.id === id
/** Nothing open closes on Esc: the board's own Esc (zoomed in, focus, the map) can have it. */
export const escFree = () => !topSurface(e => !!e.esc)

const editable = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el?.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor')
}
const inside = (e: Entry | undefined, t: EventTarget | null) => {
  const el = e?.el?.()
  return !!el && t instanceof Node && el.contains(t)
}

/** Which surface an Esc pressed at this target closes: the top one; typed in a text field, the surface the field is in
 *  (the chat line being typed in folds, even with a tour opened over it), and none for a field on the board itself. */
export function escTarget(target: EventTarget | null): Entry | undefined {
  const top = topSurface(e => !!e.esc)
  if (!top) return undefined
  if (editable(target) && top.el && !inside(top, target)) return [...surfaces()].reverse().find(e => !!e.esc && inside(e, target))
  return top
}

export function openSurface(s: Surface) {
  const was = stack.find(e => e.id === s.id)
  stack = stack.filter(e => e.id !== s.id)
  const active = typeof document === 'undefined' ? null : document.activeElement
  stack.push({ ...s, order: was?.order ?? ++seq, back: was?.back ?? (active && active !== document.body ? active : null) })
  sync()
}

/** Changes what an open surface says about itself (its layer, keys or Esc), keeping its place. */
export function updateSurface(id: string, s: Partial<Omit<Surface, 'id'>>) {
  const e = stack.find(x => x.id === id)
  if (!e) return
  const changed = (['layer', 'keys', 'modal'] as const).some(k => k in s && s[k] !== e[k])
  Object.assign(e, s)
  if (changed) sync()
}

export function closeSurface(id: string, { restore = true } = {}) {
  const gone = stack.find(e => e.id === id)
  if (!gone) return
  stack = stack.filter(e => e !== gone)
  sync()
  if (restore && typeof document !== 'undefined') {
    let left: Element | null = null
    queueMicrotask(() => {
      giveFocusBack(gone)
      left = document.activeElement
    })
    // and once more when what slides out has gone, if the focus was still in it and went with it (not when a click
    // elsewhere put it on the page: a click on the empty board leaves focus on <body>, and that's where it stays)
    setTimeout(() => {
      const now = document.activeElement
      if (left && left !== document.body && !left.isConnected && (!now || now === document.body) && !stack.some(e => e.id === id)) giveFocusBack(gone)
    }, 400)
  }
}

/** Focus back where it was when the surface opened, if it was lost with it (Radix puts its own back first). */
function giveFocusBack(gone: Entry) {
  const now = document.activeElement
  const lost = !now || now === document.body || !now.isConnected || inside(gone, now)
  if (!lost) return
  const back = gone.back as HTMLElement | null
  if (back?.isConnected && !back.closest('[inert]') && back.getClientRects().length) return back.focus({ preventScroll: true })
  const board = document.querySelector<HTMLElement>('.react-flow')
  if (board && !board.closest('[inert]')) {
    if (!board.hasAttribute('tabindex')) board.setAttribute('tabindex', '-1')
    board.focus({ preventScroll: true })
  }
}

export function watchSurfaces(fn: () => void) {
  watchers.add(fn)
  return () => void watchers.delete(fn)
}

// ---- what the stack shows on the page ---------------------------------------------------------------------------
const madeInert = new Set<Element>()
function sync() {
  if (typeof document === 'undefined') return void watchers.forEach(f => f())
  const all = surfaces()
  const top = topSurface()
  document.body.dataset.top = top?.id ?? 'board'
  document.body.dataset.keys = keysOwner()?.id ?? 'board'
  // the topmost modal surface: the board and what's under it stop taking clicks, focus and the reader's attention
  const modalAt = all.findLastIndex(e => e.modal)
  const under = new Set<Element>()
  if (modalAt >= 0) {
    const modal = all[modalAt].el?.()
    const below = [document.querySelector('.react-flow'), ...all.slice(0, modalAt).map(e => e.el?.())]
    for (const el of below) if (el && !(modal && (el.contains(modal) || modal.contains(el)))) under.add(el)
  }
  for (const el of madeInert) if (!under.has(el)) (el.removeAttribute('inert'), madeInert.delete(el))
  for (const el of under) if (!el.hasAttribute('inert')) (el.setAttribute('inert', ''), madeInert.add(el))
  watchers.forEach(f => f())
}

// ---- Esc: one listener for every surface ----------------------------------------------------------------------
// Where the key bubbles up to the window, after what's inside the top surface has had it: a field or a list in it that
// uses Esc itself (a word's suggestions, text being typed on a picture) stops it there. Radix's menus and dialogs close
// on Esc themselves, and are 'own' here. (Not preventDefault: a note's editor marks Esc as used and full screen must
// still close.) Else the top surface closes, and nothing after it has the key: the board's own Esc (leaving draw mode,
// letting go of the selection) only comes when nothing is open.
if (typeof window !== 'undefined') {
  const close = (e: KeyboardEvent) => {
    const t = escTarget(e.target)
    if (!t || t.esc === 'own' || !t.esc) return
    e.preventDefault()
    e.stopImmediatePropagation()
    ;(window as any).cockpitLastEsc = t.id
    t.esc()
  }
  // Focus on a card of the board (where a click on a card leaves it), not in a field: the board never gets that Esc
  // while something over it closes on Esc (React Flow would blur the card and let go of the selection: two things for
  // one press, and focus lost on <body>)
  addEventListener(
    'keydown',
    e => {
      if (e.key !== 'Escape' || e.isComposing || editable(e.target)) return
      if (!(e.target instanceof Element) || !e.target.closest('.react-flow')) return
      // (a surface on the board itself, a card's walk-through: what's inside it has the key first, as anywhere else)
      if (inside(escTarget(e.target), e.target)) return
      close(e)
    },
    true,
  )
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing) return
    close(e)
  })
  // for the tests and for looking at it in the console: the stack, bottom to top
  // (hit: what's at the middle of the surface is the surface itself, not something drawn over it)
  ;(window as any).cockpitLayers = () =>
    surfaces().map(({ id, layer, keys, modal, el }) => {
      const box = el?.()?.getBoundingClientRect()
      const at = box && box.width && box.height ? document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) : null
      return { id, layer, keys: keys || false, modal: !!modal, focused: !!el?.()?.contains(document.activeElement), hit: box && box.width ? !!at && !!el?.()?.contains(at) : null, covering: at && !el?.()?.contains(at) ? String((at as HTMLElement).className || at.tagName).slice(0, 60) : '' }
    })
}

/** For the unit tests: starts empty. */
export function resetSurfaces() {
  stack = []
  seq = 0
  sync()
}

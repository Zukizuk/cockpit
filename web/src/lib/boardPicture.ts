// A part of the board as a picture: some cards (a section and what's in it, say) and the arrows between them, cut out of
// the board as they look on screen, at 2x, on the board's colour. html-to-image draws the page's own elements into the
// picture, so cards look as they do (fonts, colours, tables, shapes). A page card runs sealed off, where the picture
// can't see: the page sends a copy of itself as it looks now, drawn in its place (pageStandIns). For the clipboard:
// start it from the click itself (copyPng takes the promise).
import { toSvg } from 'html-to-image'

export type Box = { x: number; y: number; w: number; h: number }

const LEAVE_OUT = ['draw-outline', 'react-flow__resize-control', 'react-flow__handle', 'react-flow__nodesselection', 'card-comments', 'rz-line', 'rz-handle', 'agent-frame', 'chart-hit', 'chart-tip']

const LOOK = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'opacity', 'font-size', 'font-family', 'font-weight'] as const

/** A chart's marks take their colours from the page's stylesheet, which the picture doesn't carry: for the moment of the
 *  picture, each mark's look is written on it as well (the stylesheet still wins on screen); the returned function puts
 *  them back. */
function holdSvgLooks(viewport: HTMLElement, cards: Set<string>, arrows: Set<string>) {
  const undo: (() => void)[] = []
  const held = [...viewport.querySelectorAll<HTMLElement>('.react-flow__node')].filter(n => cards.has(n.dataset.id ?? ''))
  const lines = [...viewport.querySelectorAll<SVGElement>('.react-flow__edge')].filter(e => arrows.has(e.getAttribute('data-id') ?? e.getAttribute('data-testid')?.replace(/^rf__edge-/, '') ?? ''))
  for (const part of [...held, ...lines]) {
    for (const el of part.querySelectorAll<SVGElement>(part instanceof SVGElement ? '*' : 'svg *')) {
      const cs = getComputedStyle(el)
      for (const k of LOOK) {
        const v = cs.getPropertyValue(k)
        if (!v) continue
        const was = el.getAttribute(k)
        el.setAttribute(k, v)
        undo.push(() => (was === null ? el.removeAttribute(k) : el.setAttribute(k, was)))
      }
    }
  }
  return () => undo.forEach(u => u())
}

// html-to-image copies every computed property of every element into its copy (660 here, 180 of them variables): on a
// board of 130 cards that held the page still for 45 s and more, and the browser offered to close it. So the styles are
// worked out here first, a slice at a time with the page free in between, keeping only what differs from the element's
// parent or from a bare element of its kind (what the copy would get anyway); while html-to-image runs, getComputedStyle
// gives it that text as cssText, which it takes whole. An element missed here (made meanwhile) is copied its own way.

// what doesn't change a still picture
const SKIP = /^(animation|transition|scroll-|overscroll|cursor|pointer-events|user-select|-webkit-user|will-change|caret|touch-action|speak|view-transition|interactivity|timeline|anchor|position-try|position-anchor|-webkit-tap|app-region|field-sizing|interpolate-size|reading-|orphans|widows|break-|page$|-webkit-locale)/
let props: string[] | undefined
const propsOf = () => (props ??= [...getComputedStyle(document.documentElement)].filter(p => !p.startsWith('--') && !SKIP.test(p)))
// the page's variables: on the root, and on each svg (a shape's fill is var(--shape-…) in the path's own style, which
// the picture copies as it is)
let vars: string[] | undefined
const varsOf = () => (vars ??= [...getComputedStyle(document.documentElement)].filter(p => p.startsWith('--')))
// always written: a bare element's value hangs on another property (a border's width is 0 when it has no style; the
// border's colour is the text's), or on the box (sizes, places), so being the same as the bare one says nothing
const ALWAYS = /^(display|width|height|min-width|min-height|min-inline-size|min-block-size|transform-origin|perspective-origin|top|left|right|bottom|border-.*-(width|color)|outline-(width|color)|column-rule-(width|color)|text-decoration-color|text-emphasis-color|caret-color|-webkit-text-(fill|stroke)-color)$/

let sandbox: HTMLIFrameElement | undefined
const bare = new Map<string, string[]>()
function defaultsOf(el: Element): string[] {
  const key = `${el.namespaceURI} ${el.localName}`
  let d = bare.get(key)
  if (d) return d
  if (!sandbox?.isConnected) {
    sandbox = document.createElement('iframe')
    sandbox.setAttribute('aria-hidden', 'true')
    sandbox.tabIndex = -1
    sandbox.style.cssText = 'position:fixed;left:-10000px;top:0;width:10px;height:10px;border:0;pointer-events:none'
    document.body.append(sandbox)
    // (standards mode, as the picture is: a blank frame is in quirks mode, where a text box sizes another way)
    sandbox.contentDocument!.open()
    sandbox.contentDocument!.write('<!DOCTYPE html><html><head></head><body></body></html>')
    sandbox.contentDocument!.close()
  }
  const doc = sandbox.contentDocument!
  const one = doc.createElementNS(el.namespaceURI, el.localName)
  doc.body.append(one)
  const cs = sandbox.contentWindow!.getComputedStyle(one)
  d = propsOf().map(p => cs.getPropertyValue(p))
  one.remove()
  bare.set(key, d)
  return d
}

const pause = () => new Promise<void>(r => setTimeout(r, 0))

/** Each element html-to-image will copy (the root, and what the filter keeps; an svg whole; a page frame's body in the
 *  frame's place), with the style text to give it. */
async function prepareStyles(root: Element, keep: (el: Element) => boolean): Promise<WeakMap<Element, string>> {
  const out = new WeakMap<Element, string>()
  const list = propsOf()
  const always = list.map(p => ALWAYS.test(p))
  const stack: [Element, string[] | null][] = [[root, null]]
  let slice = performance.now()
  while (stack.length) {
    const [el, parent] = stack.pop()!
    if (performance.now() - slice > 12) (await pause(), (slice = performance.now()))
    const cs = (el.ownerDocument.defaultView ?? window).getComputedStyle(el)
    const d = defaultsOf(el)
    const vals: string[] = new Array(list.length)
    let text = ''
    for (let i = 0; i < list.length; i++) {
      const p = list[i]
      let v = cs.getPropertyValue(p)
      vals[i] = v
      if (!always[i] && v === d[i] && (!parent || v === parent[i])) continue
      // as html-to-image does: text a touch smaller, so a line doesn't wrap in the picture that didn't on screen
      if (p === 'font-size' && v.endsWith('px')) v = `${Math.floor(parseFloat(v)) - 0.1}px`
      text += `${p}:${v}${cs.getPropertyPriority(p) ? ' !important' : ''};`
    }
    if (el === root || el.localName === 'svg') for (const p of varsOf()) text += `${p}:${cs.getPropertyValue(p)};`
    out.set(el, text)
    if (el.localName === 'svg') continue
    const kids = el instanceof HTMLIFrameElement ? (el.contentDocument?.body ? [el.contentDocument.body] : []) : [...el.children]
    for (let i = kids.length - 1; i >= 0; i--) if (keep(kids[i])) stack.push([kids[i], vals])
  }
  return out
}

// while a picture is drawn, getComputedStyle answers html-to-image from what was worked out (two pictures at once each
// find their own)
const drawing = new Set<WeakMap<Element, string>>()
let real: typeof window.getComputedStyle | undefined
function lend(styles: WeakMap<Element, string>) {
  drawing.add(styles)
  if (real) return
  const own = (real = window.getComputedStyle)
  window.getComputedStyle = function (el: Element, pseudo?: string | null) {
    const s = own.call(window, el, pseudo)
    if (pseudo) return s
    let text: string | undefined
    for (const m of drawing) if ((text = m.get(el)) !== undefined) break
    if (text === undefined) return s
    const t = text
    return new Proxy(s, { get: (o, k) => (k === 'cssText' ? t : (v => (typeof v === 'function' ? v.bind(o) : v))(Reflect.get(o, k))) })
  } as typeof window.getComputedStyle
}
function giveBack(styles: WeakMap<Element, string>) {
  drawing.delete(styles)
  if (!drawing.size && real) (window.getComputedStyle = real), (real = undefined)
}

let asked = 0
/** A sealed page's copy of itself as it looks now (its keeper answers, server/lib/pages.js), or '' when it doesn't. */
function snapshotOf(frame: HTMLIFrameElement): Promise<string> {
  const win = frame.contentWindow
  if (!win) return Promise.resolve('')
  const n = ++asked
  return new Promise(resolve => {
    const done = (html: string) => {
      removeEventListener('message', on)
      clearTimeout(t)
      resolve(html)
    }
    const on = (e: MessageEvent) => {
      if (e.source === win && e.data?.cockpitPage === 'snapshot' && e.data.n === n) done(typeof e.data.html === 'string' ? e.data.html : '')
    }
    const t = setTimeout(() => done(''), 1500)
    addEventListener('message', on)
    win.postMessage({ cockpitPage: 'snapshot', n }, '*')
  })
}

/** Each sealed page in the picture, swapped for a frame the picture can see into, holding the page's copy of itself
 *  (no scripts run in it: it can't reach Cockpit); the returned function puts the pages back. */
async function pageStandIns(viewport: HTMLElement, keep: (el: Element) => boolean): Promise<() => void> {
  const kept = (f: Element) => {
    for (let n: Element | null = f; n && n !== viewport; n = n.parentElement) if (!keep(n)) return false
    return true
  }
  const frames = [...viewport.querySelectorAll<HTMLIFrameElement>('iframe')].filter(f => {
    try {
      if (f.contentDocument?.body) return false
    } catch {}
    return kept(f)
  })
  const undo: (() => void)[] = []
  await Promise.all(
    frames.map(async f => {
      const html = await snapshotOf(f)
      if (!html) return
      const s = document.createElement('iframe')
      s.setAttribute('sandbox', 'allow-same-origin')
      s.setAttribute('aria-hidden', 'true')
      s.tabIndex = -1
      s.className = f.className
      s.style.cssText = `${f.style.cssText};width:${f.offsetWidth}px;height:${f.offsetHeight}px`
      await new Promise<void>(r => {
        const t = setTimeout(r, 2500)
        s.onload = () => (clearTimeout(t), r())
        s.srcdoc = html
        f.after(s)
      })
      const was = f.style.display
      f.style.display = 'none'
      undo.push(() => {
        s.remove()
        f.style.display = was
      })
    }),
  )
  return () => undo.forEach(u => u())
}

const after = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
// (Safari's engine, the Mac app's window too; Chrome and Edge name it as well, with their own name beside it)
const WEBKIT = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent)

/**
 * The picture's svg, painted. WebKit paints one without the images in it the first time, and with them once it has had
 * a moment: pictures on the board came out as empty cards on the Mac (1 Jan 2027). There it's painted again until two in
 * a row are the same (three times at least, 2 s at most).
 */
async function paint(svg: string, width: number, height: number, ratio: number, bg: string): Promise<Blob | null> {
  const img = new Image()
  await new Promise<void>((ok, no) => {
    img.onload = () => ok()
    img.onerror = () => no(new Error("Couldn't make the picture"))
    img.src = svg
  })
  await img.decode().catch(() => {})
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const ctx = canvas.getContext('2d')!
  const draw = () => {
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  }
  draw()
  if (WEBKIT) {
    const small = document.createElement('canvas')
    small.width = small.height = 96
    const look = small.getContext('2d', { willReadFrequently: true })!
    const mark = () => (look.drawImage(canvas, 0, 0, 96, 96), look.getImageData(0, 0, 96, 96).data.join())
    const from = performance.now()
    for (let n = 1, was = mark(); performance.now() - from < 2000; n++) {
      await after(60)
      draw()
      const now = mark()
      if (now === was && n >= 2) break
      was = now
    }
  }
  return new Promise(r => canvas.toBlob(r, 'image/png'))
}

/** What is still easing in is put where it ends up. A window behind others, or minimised, draws no frames, so a card made
 *  meanwhile stays at the start of its ease, which is unseen: an agent's look at its own work came back black (the Mac,
 *  30 Dec 2026). What goes round for ever is left going. */
function settle(viewport: HTMLElement) {
  for (const a of viewport.getAnimations?.({ subtree: true }) ?? []) {
    try {
      if (Number.isFinite(Number(a.effect?.getComputedTiming().endTime))) a.finish()
    } catch {
      // (one that can't be ended: the picture has it as it is)
    }
  }
}

/** The cards (by id) and the arrows between them, in the board's box given, as a PNG. drawings: only these drawings
 *  (by id; none given: every drawing in the box); maxSide: the picture's longest side at most this many pixels. */
export async function boardPicture(cards: Set<string>, arrows: Set<string>, box: Box, opts: { drawings?: Set<string>; maxSide?: number; pad?: number } = {}): Promise<Blob> {
  const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')
  if (!viewport) throw new Error('The board is not showing')
  const pad = opts.pad ?? 24
  const width = Math.ceil(box.w + pad * 2)
  const height = Math.ceil(box.h + pad * 2)
  const bg = getComputedStyle(document.querySelector('.react-flow') ?? document.body).backgroundColor
  // (a very big part is drawn smaller, so the picture stays a size a chat takes)
  const pixelRatio = opts.maxSide ? Math.min(2, opts.maxSide / Math.max(width, height)) : Math.max(0.5, Math.min(2, 6000 / Math.max(width, height)))
  const keep = (el: Element) => {
    const cl = el.classList
    if (!cl) return true
    const drawing = el.getAttribute?.('data-drawing')
    if (drawing && opts.drawings) return opts.drawings.has(drawing)
    // (an arrow's words are drawn in a layer of their own, apart from its line)
    const arrow = el.getAttribute?.('data-arrow')
    if (arrow) return arrows.has(arrow)
    if (cl.contains('react-flow__node')) return cards.has((el as HTMLElement).dataset.id ?? '')
    // (each arrow's line is in an svg of its own, and an svg is copied whole: the svg is what is kept or left out)
    const line = cl.contains('react-flow__edge') ? el : el.localName === 'svg' ? el.querySelector(':scope > .react-flow__edge') : null
    if (line) {
      const id = line.getAttribute('data-id') ?? line.getAttribute('data-testid')?.replace(/^rf__edge-/, '') ?? ''
      return arrows.has(id)
    }
    return !LEAVE_OUT.some(c => cl.contains(c))
  }
  settle(viewport)
  const pagesBack = await pageStandIns(viewport, keep)
  const styles = await prepareStyles(viewport, keep).catch(e => {
    pagesBack()
    throw e
  })
  const svgBack = holdSvgLooks(viewport, cards, arrows)
  const putBack = () => (svgBack(), pagesBack())
  lend(styles)
  const back = bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : '#161616'
  // html-to-image copies what's in a frame twice over (the frame's body with all in it, then all in it again), and a
  // page came out drawn twice, one under the other: what comes a second time is left out
  const once = new WeakSet<Node>()
  const again = (n: Node) => {
    if (n.ownerDocument === document || n.parentNode !== n.ownerDocument?.body) return false
    if (once.has(n)) return true
    once.add(n)
    return false
  }
  const svg = await toSvg(viewport, {
    width,
    height,
    backgroundColor: back,
    style: { transform: `translate(${pad - box.x}px, ${pad - box.y}px) scale(1)`, transformOrigin: '0 0' },
    // (only the standard properties, for what is copied its own way: an element made meanwhile, a ::before)
    includeStyleProperties: propsOf(),
    filter: el => !again(el) && keep(el as Element),
  }).finally(() => (giveBack(styles), putBack()))
  const blob = await paint(svg, width, height, pixelRatio, back)
  if (!blob) throw new Error("Couldn't make the picture")
  return blob
}

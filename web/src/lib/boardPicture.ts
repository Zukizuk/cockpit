// A part of the board as a picture: some cards (a section and what's in it, say) and the arrows between them, cut out of
// the board as they look on screen, at 2x, on the board's colour. html-to-image draws the page's own elements into the
// picture, so cards look as they do (fonts, colours, tables, shapes); what can't be drawn (a page in a frame) is left
// blank. For the clipboard: start it from the click itself (copyPng takes the promise).
import { toBlob } from 'html-to-image'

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
  const putBack = holdSvgLooks(viewport, cards, arrows)
  const blob = await toBlob(viewport, {
    width,
    height,
    pixelRatio,
    backgroundColor: bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : '#161616',
    style: { transform: `translate(${pad - box.x}px, ${pad - box.y}px) scale(1)`, transformOrigin: '0 0' },
    filter: el => {
      const cl = (el as Element).classList
      if (!cl) return true
      const drawing = (el as Element).getAttribute?.('data-drawing')
      if (drawing && opts.drawings) return opts.drawings.has(drawing)
      if (cl.contains('react-flow__node')) return cards.has((el as HTMLElement).dataset.id ?? '')
      if (cl.contains('react-flow__edge')) {
        const id = (el as Element).getAttribute('data-id') ?? (el as Element).getAttribute('data-testid')?.replace(/^rf__edge-/, '') ?? ''
        return arrows.has(id)
      }
      return !LEAVE_OUT.some(c => cl.contains(c))
    },
  }).finally(putBack)
  if (!blob) throw new Error("Couldn't make the picture")
  return blob
}

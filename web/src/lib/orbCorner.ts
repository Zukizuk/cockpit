// Where the orb sits: any corner of the window, top-left (under the space switcher) unless it was dragged elsewhere.
// Let go, it goes to the corner nearest the pointer; a drag starts only once the pointer has moved a little, so a
// click on the orb is still a click.
export const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const
export type Corner = (typeof CORNERS)[number]

/** The corner of a w × h window nearest to (x, y). */
export const nearestCorner = (x: number, y: number, w: number, h: number): Corner => `${y < h / 2 ? 'top' : 'bottom'}-${x < w / 2 ? 'left' : 'right'}`

/** A kept corner, or top-left when there's none (or what was kept isn't one). */
export const cornerOf = (v: unknown): Corner => (CORNERS.includes(v as Corner) ? (v as Corner) : 'top-left')

/** How far the pointer moves before a press on the orb becomes a drag. */
const DRAG_FROM = 6
export const isDrag = (x0: number, y0: number, x: number, y: number) => Math.hypot(x - x0, y - y0) >= DRAG_FROM

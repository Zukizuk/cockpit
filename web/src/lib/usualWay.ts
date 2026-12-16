// Opens things the way you usually do: read a few in a row in Cockpit (from Later or Quick access) and a click on the
// next one reads it in Cockpit too, instead of the browser or its own program; opening one outside on purpose goes
// back to that. Kept in this browser, per place.
const KEY = 'cockpit.usualWay'
const ENOUGH = 3
type Place = 'later' | 'pins'

const read = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}')
  } catch {
    return {}
  }
}
const write = (v: Record<string, number>) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(v))
  } catch {}
}

/** One more read in Cockpit from here. */
export const readHere = (place: Place) => write({ ...read(), [place]: Math.min((read()[place] || 0) + 1, 99) })
/** Opened outside on purpose: a click opens outside again. */
export const openedOutside = (place: Place) => write({ ...read(), [place]: 0 })
/** Whether a click here reads in Cockpit now. */
export const readsHere = (place: Place) => (read()[place] || 0) >= ENOUGH

// What each page on the board shows now, as its own script last said it (server/lib/pages.js): the words on the user's
// screen, which for a page drawn by a script are not in its file. Read by an agent's read() of the page's card.
const shows = new Map<string, string>()
export const pageShows = (id: string) => shows.get(id)
export const setPageShows = (id: string, text: unknown) => void (typeof text === 'string' && shows.set(id, text.slice(0, 20_000)))

const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
/** Whether what a page shows has words its file's text hasn't (so an agent is told both only when they differ). */
export function saysMore(live: string, file: string): boolean {
  const known = new Set(wordsOf(file))
  return wordsOf(live).some(w => !known.has(w))
}

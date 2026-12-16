// What a full-screen page is opened to find (Ctrl+K's "Inside": the words searched for), taken once by the page.
let want = { key: '', q: '' }
/** The next time `key` (item:<id> or note:<path>) opens full screen, it finds `q`. */
export const openAt = (key: string, q: string) => void (want = { key, q })
/** The words `key` was opened to find, once ('' when none). */
export function takeOpenAt(key: string) {
  if (want.key !== key) return ''
  const q = want.q
  want = { key: '', q: '' }
  return q
}

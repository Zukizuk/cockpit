// A draft card's text, on its own (tested without a browser): what Claude changed, word by word, and a draft written as
// text (one caught from a chat's reply) split into its fields.

export type DraftFields = { to: string; subject: string; body: string }

export type Piece = { t: string; k: 'same' | 'add' | 'del' }
const MAX_DIFF = 2500

/** The words of a and b lined up: kept, added, taken out (null for a text too long to compare). */
export function wordDiff(a: string, b: string): Piece[] | null {
  const A = a.split(/(\s+)/).filter(Boolean)
  const B = b.split(/(\s+)/).filter(Boolean)
  // the same start and end are kept as they are; only the middle is compared
  let s = 0
  while (s < A.length && s < B.length && A[s] === B[s]) s++
  let e = 0
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++
  const a2 = A.slice(s, A.length - e)
  const b2 = B.slice(s, B.length - e)
  if (a2.length > MAX_DIFF || b2.length > MAX_DIFF) return null
  const n = a2.length
  const m = b2.length
  const L = new Int32Array((n + 1) * (m + 1))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) L[i * (m + 1) + j] = a2[i] === b2[j] ? L[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(L[(i + 1) * (m + 1) + j], L[i * (m + 1) + j + 1])
  const mid: Piece[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a2[i] === b2[j]) {
      mid.push({ t: a2[i++], k: 'same' })
      j++
    } else if (L[(i + 1) * (m + 1) + j] >= L[i * (m + 1) + j + 1]) mid.push({ t: a2[i++], k: 'del' })
    else mid.push({ t: b2[j++], k: 'add' })
  }
  while (i < n) mid.push({ t: a2[i++], k: 'del' })
  while (j < m) mid.push({ t: b2[j++], k: 'add' })
  const all: Piece[] = [...A.slice(0, s).map(t => ({ t, k: 'same' as const })), ...mid, ...A.slice(A.length - e).map(t => ({ t, k: 'same' as const }))]
  // pieces of one kind in a row become one
  const merged: Piece[] = []
  for (const p of all) {
    const last = merged[merged.length - 1]
    if (last && last.k === p.k) last.t += p.t
    else merged.push({ ...p })
  }
  return merged
}

/** A draft written as text (one caught from a chat's reply): "To:" and "Subject:" lines at its top become those fields. */
export function draftFromText(text: string): Partial<DraftFields> {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: Partial<DraftFields> = {}
  let i = 0
  for (; i < Math.min(lines.length, 6); i++) {
    const m = /^\s*\**\s*(to|subject)\s*\**\s*:\s*\**\s*(.*?)\s*\**\s*$/i.exec(lines[i])
    if (m) out[m[1].toLowerCase() as 'to' | 'subject'] = m[2]
    else if (lines[i].trim()) break
  }
  out.body = lines.slice(i).join('\n').replace(/^\n+/, '')
  return out
}

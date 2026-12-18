// What a tour says, split as it is said: the window (web/src/tour.ts) and Cockpit (tour-voice.js, which makes the audio)
// use this one file, so a sentence made into audio here is the one the window asks for.

/** Splits words to say into sentences (a line is one too), each kept as written. */
export function sentencesOf(text) {
  const out = []
  for (const line of String(text ?? '').split(/\n+/)) {
    const parts = line.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)\s*/g) ?? []
    let carry = ''
    for (const p of parts) {
      const s = carry + p
      // (an abbreviation or a number doesn't end a sentence: "e.g. this", "3.5 days")
      if (/\b(e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|No|approx)\.\s*$/i.test(s) || /\d\.$/.test(s.trim())) {
        carry = s
        continue
      }
      carry = ''
      if (s.trim()) out.push(s.trim())
    }
    if (carry.trim()) out.push(carry.trim())
  }
  return out.length ? out : [String(text ?? '').trim()]
}

/** What the voice says for some words: Markdown marks and arrows aren't read out. */
export const spoken = s =>
  String(s)
    .replace(/[*_`#>]/g, '')
    .replace(/→/g, ' to ')
    .replace(/\s+/g, ' ')
    .trim()

/** Every sentence a tour says, as said (its stops in order). */
export const tourSentences = stops => (Array.isArray(stops) ? stops : []).flatMap(s => sentencesOf(s?.say ?? '').map(spoken)).filter(Boolean)

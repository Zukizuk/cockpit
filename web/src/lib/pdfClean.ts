// A PDF's words as pdf.js hands them over can hold U+FFFD (the replacement character) where a font has no way to say
// what a glyph is: most often a dash, or a curly quote or apostrophe (a ToUnicode map that gives up, or a lone half of
// a surrogate pair). pdf.js gives no glyph name to go by, so the character is put back from its neighbours, the way
// a reader would: a range of numbers or a spaced dash is an en dash, an apostrophe sits inside a word, a quote opens or
// closes one. Tested on its own (test/pdf-clean.test.js).

const BAD = '�'
const L = '\\p{L}'
const N = '\\p{N}'

/** Text from pdf.js with each U+FFFD (and each lone surrogate, which becomes one when it is sent on) put right. */
export function cleanPdfText(text: string): string {
  // a lone half of a surrogate pair is as good as U+FFFD: the first thing to meet it as bytes turns it into one
  let s = text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, BAD)
  if (!s.includes(BAD)) return s
  const re = (p: string, f: string) => (s = s.replace(new RegExp(p, 'gu'), f))
  re(`(${N})\\s?${BAD}\\s?(?=${N})`, '$1–') // 1990 - 1995, pp. 3 - 9
  re(`(?<=\\s)${BAD}+(?=\\s)`, '–') // a dash on its own between words
  re(`(?<=${L})${BAD}(?=(?:s|t|d|m|ll|re|ve)\\b)`, '’') // don't, it's
  re(`(?<=${L})${BAD}(?=${L})`, '-') // a hyphen inside a compound
  re(`(?<=^|[\\s(\\[])${BAD}(?=[${'\\p{L}\\p{N}'}])`, '“') // an opening quote
  re(`(?<=[\\p{L}\\p{N}.,;:!?)])${BAD}(?=$|[\\s.,;:!?)\\]])`, '”') // a closing quote
  return s
}

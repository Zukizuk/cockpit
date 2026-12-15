// A PDF's words read by pdf.js with U+FFFD where a dash (or quote) had no mapping (web/src/lib/pdfClean.ts), tested on
// its own: Node runs the TypeScript file as it is. A dash came back as U+FFFD in a PDF read (3 Dec 2026).
import test from 'node:test'
import assert from 'node:assert/strict'

const { cleanPdfText } = await import('../web/src/lib/pdfClean.ts')

test('a PDF read puts back the dash that came as U+FFFD', () => {
  assert.equal(cleanPdfText('Revenue 2019�2021 grew'), 'Revenue 2019–2021 grew')
  assert.equal(cleanPdfText('Pages 3 � 9'), 'Pages 3–9')
  assert.equal(cleanPdfText('Terms � payment due'), 'Terms – payment due')
  assert.equal(cleanPdfText('well�known'), 'well-known')
  assert.equal(cleanPdfText('it�s here'), 'it’s here')
  assert.equal(cleanPdfText('He said �yes�.'), 'He said “yes”.')
})

test('a PDF read leaves clean text alone and turns a lone surrogate into no stray character in the middle of a word', () => {
  assert.equal(cleanPdfText('plain – text — “ok” 😀'), 'plain – text — “ok” 😀')
  assert.ok(!cleanPdfText('a\uD83Db 5\uDE00').includes('\uD83D'))
})

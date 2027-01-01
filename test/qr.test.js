// The code a phone's camera reads (web/src/lib/qr.ts), tested on its own: Node runs the TypeScript file as it is.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

const { qrOf, qrPath } = await import('../web/src/lib/qr.ts')

/** How much each size takes at its middle level of repair, as the standard says (ISO 18004), and the code that fills it
 *  (each read right by the Mac's own code reader on 1 Jan 2027: another here is another code, to be read again). */
const SIZES = [
  [14, '583b94f96e02'],
  [26, '5a1f801669d7'],
  [42, '4a623552101d'],
  [62, '719b0b3f2cc6'],
  [84, '38b71f176325'],
  [106, '6e6479bb8061'],
  [122, '903b17903ddf'],
  [152, '5e80643487d4'],
  [180, 'bbf1a95276da'],
  [213, 'ca41f6ad117b'],
]
const text = n => 'https://a-server.example.ts.net:4790/#k='.repeat(6).slice(0, n)
const sizeOf = rows => (rows.length - 17) / 4

test('qr: the smallest code a text fits in, up to ten sizes, each as it was when a camera read it', () => {
  SIZES.forEach(([room, sum], i) => {
    const rows = qrOf(text(room))
    assert.equal(sizeOf(rows), i + 1, `${room} letters fit size ${i + 1}`)
    assert.ok(rows.every(r => r.length === rows.length))
    assert.equal(crypto.createHash('sha1').update(rows.map(r => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 12), sum, `size ${i + 1}`)
    if (i < 9) assert.equal(sizeOf(qrOf(text(room + 1))), i + 2, 'one more needs the next')
  })
  assert.throws(() => qrOf(text(214)), /Too long/)
  assert.equal(sizeOf(qrOf('é'.repeat(8))), 2, 'letters that take two bytes count as two')
})

test('qr: drawn as one path: the same squares, with the light edge a camera needs', () => {
  const rows = qrOf(text(53))
  const { path, side } = qrPath(text(53))
  assert.equal(side, rows.length + 8)
  const drawn = rows.map(r => r.map(() => false))
  for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) for (let i = 0; i < w; i++) drawn[y - 4][x - 4 + i] = true
  assert.deepEqual(drawn, rows)
})

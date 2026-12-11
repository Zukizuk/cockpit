// A card's caption as the server keeps it (server/lib/board.js): words for people about the card, cleaned and capped,
// with its pin and who wrote it, kept through a save; a section or a shape takes none.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-captions-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
const { captionOf, saveBoard, readBoard } = await import('../server/lib/board.js')

test('captions: words cleaned and capped; a pin and who wrote it kept, nothing else', () => {
  assert.equal(captionOf(null), null)
  assert.equal(captionOf('words'), null, 'a caption is { text }, not a plain string')
  assert.equal(captionOf({ text: 7 }), null)
  assert.equal(captionOf({ text: '  \n  ' }), null, 'no words: no caption')
  assert.deepEqual(captionOf({ text: '  Where the numbers come from\r\nThe Q3 export.  ' }), { text: 'Where the numbers come from\nThe Q3 export.' })
  assert.deepEqual(captionOf({ text: 'Read it top down', pin: true, by: ' Claude ', extra: 1 }), { text: 'Read it top down', pin: true, by: 'Claude' })
  assert.deepEqual(captionOf({ text: 'x', pin: 'yes', by: '   ' }), { text: 'x' }, 'only pin: true pins; a blank by is nobody')
  assert.equal(captionOf({ text: 'y'.repeat(5000) }).text.length, 2000)
  assert.equal(captionOf({ text: 'x', by: 'b'.repeat(80) }).by.length, 40)
})

test('captions: kept through a save on a card; dropped on a section, a shape, or with no words', () => {
  saveBoard({
    cards: [
      { id: 'n1', type: 'note', ref: 'notes/plan.md', x: 0, y: 0, w: 300, h: 280, caption: { text: 'What we agreed on Monday', pin: true } },
      { id: 'i1', type: 'item', ref: 'e1', x: 400, y: 0, w: 300, h: 200, caption: { text: 'The signed copy\nPages 3 to 5 matter.', by: 'Claude' } },
      { id: 's1', type: 'section', ref: 'section:1', x: -40, y: -40, w: 900, h: 400, title: 'Work', caption: { text: 'Not on a section' } },
      { id: 'sh1', type: 'shape', ref: 'shape:1', x: 0, y: 500, w: 200, h: 100, shape: { kind: 'rect', text: 'Step' }, caption: { text: 'Not on a shape' } },
      { id: 'n2', type: 'note', ref: 'notes/other.md', x: 800, y: 0, w: 300, h: 280, caption: { text: '   ' } },
    ],
    viewport: null,
  })
  const byId = Object.fromEntries(readBoard().cards.map(c => [c.id, c]))
  assert.deepEqual(Object.keys(byId).sort(), ['i1', 'n1', 'n2', 's1', 'sh1'], 'every card is kept')
  assert.deepEqual(byId.n1.caption, { text: 'What we agreed on Monday', pin: true })
  assert.deepEqual(byId.i1.caption, { text: 'The signed copy\nPages 3 to 5 matter.', by: 'Claude' })
  for (const id of ['s1', 'sh1', 'n2']) assert.equal(byId[id].caption, undefined, `${id} has no caption`)
})

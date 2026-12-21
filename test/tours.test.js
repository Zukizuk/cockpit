// A tour as the server keeps it (server/lib/board.js): its stops cleaned, bad ones dropped, and kept through a save.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-tours-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
const { tourOf, tourPointOf, saveBoard, readBoard } = await import('../server/lib/board.js')

test('tours: a point is a passage, cells, a chart label or an area, cleaned', () => {
  assert.deepEqual(tourPointOf({ text: '  Late payments\n carry  interest ' }), { text: 'Late payments carry interest' })
  assert.deepEqual(tourPointOf({ cells: ' b3:c3 ' }), { cells: 'B3:C3' })
  assert.deepEqual(tourPointOf({ cells: 'C5' }), { cells: 'C5' })
  assert.equal(tourPointOf({ cells: 'not cells' }), null)
  assert.deepEqual(tourPointOf({ at: ' Training ', series: 'Spent' }), { at: 'Training', series: 'Spent' })
  assert.deepEqual(tourPointOf({ at: 'Training', series: '  ' }), { at: 'Training' })
  // an area is fractions of the picture, kept inside it
  assert.deepEqual(tourPointOf({ area: [0.5, 0.5, 0.25, 0.25] }), { area: [0.5, 0.5, 0.25, 0.25] })
  const clipped = tourPointOf({ area: [0.8, 0.9, 0.5, 0.5] })
  assert.ok(Math.abs(clipped.area[2] - 0.2) < 1e-9 && Math.abs(clipped.area[3] - 0.1) < 1e-9, 'an area running off the picture ends at its edge')
  assert.equal(tourPointOf({ area: [0.1, 0.1, 0, 0.2] }), null, 'no width: no area')
  assert.equal(tourPointOf({ area: [1, 2, 3] }), null)
  assert.equal(tourPointOf('words'), null, 'a plain string is read by the board before it is kept')
  assert.equal(tourPointOf(null), null)
})

test('tours: stops need cards and words; ids kept once; the rest dropped', () => {
  assert.equal(tourOf(null), null)
  assert.equal(tourOf({ stops: [] }), null, 'no stops: no tour')
  assert.equal(tourOf({ stops: [{ cards: ['a'], say: '  ' }, { cards: [], say: 'Hi' }] }), null, 'every stop empty: no tour')
  // a tour the user made to present keeps stops with no words (they talk to it themselves)
  assert.deepEqual(tourOf({ by: 'you', stops: [{ cards: ['a'], say: '' }, { cards: ['b'], say: 'Then this' }] }), {
    stops: [{ cards: ['a'], say: '' }, { cards: ['b'], say: 'Then this' }],
    by: 'you',
  })
  // the tour that plays after it is kept (Then play, 21 Dec: it was dropped, and forgotten at the next reload)
  assert.equal(tourOf({ next: 'tour-2', stops: [{ cards: ['a'], say: 'Hi' }] }).next, 'tour-2')
  assert.equal(tourOf({ next: 7, stops: [{ cards: ['a'], say: 'Hi' }] }).next, undefined, 'only a card id')
  // a stop that opens a document's walk-through keeps saying so (only a real true)
  assert.deepEqual(tourOf({ stops: [{ cards: ['a'], say: 'Go through it.', walk: true }, { cards: ['b'], say: 'Then this', walk: 'yes' }] }).stops, [
    { cards: ['a'], say: 'Go through it.', walk: true },
    { cards: ['b'], say: 'Then this' },
  ])
  const t = tourOf({
    by: ' Claude ',
    stops: [
      { cards: ['a', 'a', 'b', 7], say: ' First this.\r\nThen that. ', label: '  A   and B ', point: { cells: 'a1' } },
      { cards: ['c'], say: '' },
      { cards: ['c'], say: 'Last.', point: { nonsense: true } },
    ],
  })
  assert.deepEqual(t, {
    stops: [
      { cards: ['a', 'b'], say: 'First this.\nThen that.', label: 'A and B', point: { cells: 'A1' } },
      { cards: ['c'], say: 'Last.' },
    ],
    by: 'Claude',
  })
  // at most 40 stops, 12 cards a stop, 1,200 characters said
  const many = tourOf({ stops: Array.from({ length: 60 }, (_, i) => ({ cards: Array.from({ length: 20 }, (_, j) => `c${i}-${j}`), say: 'x'.repeat(2000) })) })
  assert.equal(many.stops.length, 40)
  assert.equal(many.stops[0].cards.length, 12)
  assert.equal(many.stops[0].say.length, 1200)
})

test('tours: a tour card keeps its tour and title through a save; one without a tour is dropped', () => {
  const tour = { stops: [{ cards: ['n1'], say: 'This is the plan.', point: { text: 'the plan' } }], by: 'Claude' }
  saveBoard({
    cards: [
      { id: 'n1', type: 'note', ref: 'stickies/a.md', x: 0, y: 0, w: 300, h: 280 },
      { id: 'tour:1', type: 'tour', ref: 'tour:1', x: 400, y: 0, w: 400, h: 440, title: '  The plan  ', tour },
      { id: 'tour:2', type: 'tour', ref: 'tour:2', x: 900, y: 0, w: 400, h: 440, title: 'Broken', tour: { stops: [] } },
    ],
    viewport: null,
  })
  const cards = readBoard().cards
  assert.deepEqual(cards.map(c => c.id), ['n1', 'tour:1'])
  const kept = cards.find(c => c.id === 'tour:1')
  assert.equal(kept.title, 'The plan')
  assert.deepEqual(kept.tour, tour)
})

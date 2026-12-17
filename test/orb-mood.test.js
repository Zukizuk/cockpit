// What the orb's face shows (web/src/lib/orbMood.ts): one mood at a time, the most pressing first. New: done, a happy
// look for a moment after an answer lands, before it goes back to resting.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { orbMood, DONE_FOR, turnEnd, answeredAt } = await import('../web/src/lib/orbMood.ts')

const at = 100_000
const calm = { off: false, needsYou: false, waking: false, speaking: false, stepping: false, working: false, listening: false, answeredAt: 0, now: at }

test('orb mood: resting when nothing is going on', () => {
  assert.equal(orbMood(calm), 'idle')
})

test('orb mood: done for a moment after an answer lands, then resting', () => {
  assert.equal(orbMood({ ...calm, answeredAt: at }), 'done')
  assert.equal(orbMood({ ...calm, answeredAt: at - DONE_FOR + 1 }), 'done')
  assert.equal(orbMood({ ...calm, answeredAt: at - DONE_FOR }), 'idle')
})

test('orb mood: done gives way to anything more pressing', () => {
  const justAnswered = { ...calm, answeredAt: at }
  assert.equal(orbMood({ ...justAnswered, off: true }), 'off')
  assert.equal(orbMood({ ...justAnswered, needsYou: true }), 'attention')
  assert.equal(orbMood({ ...justAnswered, working: true }), 'thinking')
  assert.equal(orbMood({ ...justAnswered, working: true, waking: true }), 'waking')
  assert.equal(orbMood({ ...justAnswered, working: true, speaking: true }), 'speaking')
  assert.equal(orbMood({ ...justAnswered, working: true, stepping: true }), 'working')
  // typing to it straight after: it listens
  assert.equal(orbMood({ ...justAnswered, listening: true }), 'listening')
})

test('orb mood: the order it has always had', () => {
  assert.equal(orbMood({ ...calm, off: true, needsYou: true }), 'off')
  assert.equal(orbMood({ ...calm, needsYou: true, working: true, waking: true }), 'attention')
  assert.equal(orbMood({ ...calm, working: true, waking: true, speaking: true }), 'waking')
  assert.equal(orbMood({ ...calm, working: true, speaking: true, stepping: true }), 'speaking')
  assert.equal(orbMood({ ...calm, working: true, stepping: true }), 'working')
  assert.equal(orbMood({ ...calm, working: true }), 'thinking')
  assert.equal(orbMood({ ...calm, listening: true }), 'listening')
})

test('orb mood: done is timed from when the turn ends here, not from when the answer began', () => {
  // a reply that streamed for 10 s: its text item is 10 s old when the turn ends, and done still shows
  const started = at - 10_000
  let ended = turnEnd(false, true, 0, started)
  assert.equal(ended, 0, 'still working: no end yet')
  ended = turnEnd(true, true, ended, at - 1)
  assert.equal(ended, 0)
  ended = turnEnd(true, false, ended, at)
  assert.equal(ended, at, 'working stopped: the turn ended now')
  assert.equal(orbMood({ ...calm, answeredAt: answeredAt(ended, true, false) }), 'done')
  // later renders keep that end, and done passes
  ended = turnEnd(false, false, ended, at + DONE_FOR)
  assert.equal(ended, at)
  assert.equal(orbMood({ ...calm, now: at + DONE_FOR, answeredAt: answeredAt(ended, true, false) }), 'idle')
})

test('orb mood: no done after a turn that ended in an error or with nothing said, nor on a page opened after it', () => {
  assert.equal(answeredAt(at, true, true), 0)
  assert.equal(answeredAt(at, false, false), 0)
  // opened after the turn: it never saw it working
  assert.equal(turnEnd(false, false, 0, at), 0)
  assert.equal(orbMood({ ...calm, answeredAt: answeredAt(0, true, false) }), 'idle')
})

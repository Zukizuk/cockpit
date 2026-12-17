// What the orb's face shows (web/src/lib/orbMood.ts): one mood at a time, the most pressing first. New: done, a happy
// look for a moment after an answer lands, before it goes back to resting.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { orbMood, DONE_FOR } = await import('../web/src/lib/orbMood.ts')

const at = 100_000
const calm = { off: false, needsYou: false, waking: false, speaking: false, stepping: false, working: false, listening: false, answeredAt: 0, now: at }

test('orb mood: resting when nothing is going on', () => {
  assert.equal(orbMood(calm), 'idle')
})

test('orb mood: done for a moment after an answer lands, then resting', () => {
  assert.equal(orbMood({ ...calm, answeredAt: at }), 'done')
  assert.equal(orbMood({ ...calm, answeredAt: at - DONE_FOR + 1 }), 'done')
  assert.equal(orbMood({ ...calm, answeredAt: at - DONE_FOR }), 'idle')
  assert.ok(DONE_FOR >= 1500 && DONE_FOR <= 4000, 'long enough to see, short enough not to linger')
})

test('orb mood: done gives way to anything more pressing', () => {
  const justAnswered = { ...calm, answeredAt: at }
  assert.equal(orbMood({ ...justAnswered, off: true }), 'off')
  assert.equal(orbMood({ ...justAnswered, needsYou: true }), 'attention')
  assert.equal(orbMood({ ...justAnswered, working: true }), 'thinking')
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

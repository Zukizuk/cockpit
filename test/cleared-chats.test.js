// Which chat a space opens with (web/src/lib/clearedChats.ts): its newest, unless that one was cleared away. New: a
// cleared chat came back after a reload, as it was still the newest.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { clearedFrom, markCleared, unmarkCleared, chatToOpen } = await import('../web/src/lib/clearedChats.ts')

// newest first, as the server lists them
const chats = [
  { id: 'c3', space: 'trip', updatedAt: 300 },
  { id: 'c2', updatedAt: 200 },
  { id: 'c1', space: 'main', updatedAt: 100 },
]

test('cleared chats: with nothing cleared, a space opens its newest chat (one with no space is Main\'s)', () => {
  assert.equal(chatToOpen(chats, 'main', {})?.id, 'c2')
  assert.equal(chatToOpen(chats, 'trip', {})?.id, 'c3')
  assert.equal(chatToOpen(chats, 'empty', {}), undefined)
})

const [trip, newest, older] = chats

test('cleared chats: a cleared chat is not opened again, nor an older one in its place', () => {
  assert.equal(chatToOpen(chats, 'main', markCleared({}, newest, 250)), undefined)
  // cleared in the same millisecond as its last word
  assert.equal(chatToOpen(chats, 'main', markCleared({}, newest, 200)), undefined)
  // an older one was open and cleared: the newest doesn't take its place
  assert.equal(chatToOpen(chats, 'main', markCleared({}, older, 250)), undefined)
})

test('cleared chats: one with something newer in it since the clear is opened', () => {
  assert.equal(chatToOpen(chats, 'main', markCleared({}, newest, 150))?.id, 'c2')
})

test('cleared chats: each space is its own', () => {
  const cleared = markCleared({}, newest, 999)
  assert.equal(chatToOpen(chats, 'trip', cleared)?.id, 'c3')
  assert.deepEqual(markCleared(cleared, trip, 5), { main: { id: 'c2', at: 999 }, trip: { id: 'c3', at: 5 } })
  assert.deepEqual(cleared, { main: { id: 'c2', at: 999 } }, 'what was passed in is left as it was')
})

test('cleared chats: opening it from Past chats brings it back; opening another chat does not', () => {
  const cleared = markCleared({}, newest, 999)
  assert.equal(chatToOpen(chats, 'main', unmarkCleared(cleared, newest))?.id, 'c2')
  assert.equal(chatToOpen(chats, 'main', unmarkCleared(cleared, older)), undefined)
})

test('cleared chats: what was kept but makes no sense clears nothing', () => {
  for (const v of [undefined, null, 'x', 7, [1, 2], { main: 'yesterday' }, { main: null }, { main: { id: 'c2', at: NaN } }, { main: { at: 5 } }]) assert.deepEqual(clearedFrom(v), {})
  assert.deepEqual(clearedFrom({ main: { id: 'c2', at: 5 }, trip: 'x' }), { main: { id: 'c2', at: 5 } })
})

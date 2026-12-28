// Drafts the user and Claude write together (server/lib/drafts.js): Claude changes one only on what it last read, its
// change is kept beside the draft to mark until kept or undone, and Check it is noted for the chat. And the card's text
// (web/src/lib/draftText.ts): what Claude changed, word by word, and a draft caught as text split into its fields.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as drafts from '../server/lib/drafts.js'

const t = await import('../web/src/lib/draftText.ts')

const cfg = { notesDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-drafts-')) }
const fieldsOf = d => ({ to: d.to, subject: d.subject, body: d.body })

test('drafts: Claude makes one; the user edits; a change on an older read is turned back with what is there now', () => {
  const d = drafts.newDraft(cfg, { to: 'sarah.mills@example.com', subject: 'Security review', body: 'Hi Sarah,\n\nThursday?\n\nTom', by: 'claude', madeFor: { label: 'Claude · work', chat: 'c1' } })
  assert.match(d.path, /^messages\/Security review\.json$/)
  assert.equal(d.title, 'Security review')
  assert.deepEqual(d.madeFor, { label: 'Claude · work', chat: 'c1' })
  assert.equal(d.rev, 1)
  const read = fieldsOf(d)
  const mine = drafts.saveDraft(cfg, d.path, { body: 'Hi Sarah,\n\nThursday at 10?\n\nTom' })
  assert.equal(mine.rev, 2)
  assert.equal(mine.by, 'you')
  assert.throws(() => drafts.claudeChange(cfg, d.path, { body: 'Hi, Thursday? Tom' }, read), e => e.status === 409 && /changed the draft since you read it[^]*Thursday at 10\?/.test(e.message))
  assert.equal(drafts.readDraft(cfg, d.path).body, 'Hi Sarah,\n\nThursday at 10?\n\nTom', "the user's words stay")
  assert.throws(() => drafts.claudeChange(cfg, d.path, { body: 'x' }), /Read the draft first/)
})

test('drafts: Claude\'s change is marked against what the user had, kept or undone; typing keeps it', () => {
  const d = drafts.newDraft(cfg, { to: 'Tom', subject: 'Badges', body: 'Bring the badge list.', by: 'claude' })
  const c1 = drafts.claudeChange(cfg, d.path, { body: 'Please bring the badge list.' }, fieldsOf(d))
  assert.equal(c1.by, 'claude')
  assert.equal(c1.before.body, 'Bring the badge list.')
  // a second change before the first is kept still marks against what the user last had
  const c2 = drafts.claudeChange(cfg, d.path, { subject: 'Badge list' }, fieldsOf(c1))
  assert.equal(c2.before.body, 'Bring the badge list.')
  assert.equal(c2.before.subject, 'Badges')
  assert.equal(c2.title, 'Badge list')
  const undone = drafts.settleChange(cfg, d.path, true)
  assert.deepEqual(fieldsOf(undone), { to: 'Tom', subject: 'Badges', body: 'Bring the badge list.' })
  assert.equal(undone.before, undefined)
  const c3 = drafts.claudeChange(cfg, d.path, { body: 'Bring it, please.' }, fieldsOf(undone))
  const kept = drafts.settleChange(cfg, d.path, false)
  assert.equal(kept.body, 'Bring it, please.')
  assert.equal(kept.before, undefined)
  drafts.claudeChange(cfg, d.path, { body: 'Bring it.' }, fieldsOf(kept))
  const typed = drafts.saveDraft(cfg, d.path, { body: 'Bring it now.' })
  // words kept as a page closed, sent again later: refused once the draft has moved on, taken on the one they were typed on
  assert.throws(() => drafts.saveDraft(cfg, d.path, { body: 'Old words', baseRev: typed.rev - 1 }), /Changed since/)
  assert.equal(drafts.readDraft(cfg, d.path).body, 'Bring it now.')
  assert.equal(drafts.saveDraft(cfg, d.path, { body: 'Bring it now.', baseRev: typed.rev }).rev, typed.rev)
  assert.equal(typed.before, undefined, 'typing in it keeps the change')
  assert.ok(c3.rev < typed.rev)
})

test('drafts: a message has no subject; Check it is noted, then told once; deleting archives it', () => {
  const m = drafts.newDraft(cfg, { kind: 'message', to: '#security', subject: 'ignored', body: 'Review moved to Thursday.' })
  assert.equal(m.kind, 'message')
  assert.equal(m.subject, '')
  assert.equal(m.title, 'Message to #security')
  const asked = drafts.askCheck(cfg, m.path, 'Make it shorter')
  assert.deepEqual([asked.check.note, asked.check.told], ['Make it shorter', undefined])
  assert.match(drafts.checkText(asked), /pressed Check it on your draft "Message to #security": "Make it shorter"[^]*setDraft/)
  assert.equal(drafts.checkTold(cfg, m.path, 'Claude · work').check.told, 'Claude · work')
  // a change from Claude settles the check
  const c = drafts.claudeChange(cfg, m.path, { body: 'Moved to Thursday.' }, fieldsOf(asked))
  assert.equal(c.check, undefined)
  const r = drafts.archiveDraft(cfg, m.path)
  assert.match(r.archivedTo, /^\.archive\/messages\//)
  assert.ok(!drafts.listDrafts(cfg).some(d => d.path === m.path))
  assert.throws(() => drafts.readDraft(cfg, '../outside.json'), /Not a note path|messages\//)
  assert.throws(() => drafts.readDraft(cfg, 'study/deck.json'), /messages\//, 'only files in messages/')
})

test('draft text: what Claude changed, word by word', () => {
  assert.deepEqual(t.wordDiff('Can we move it?', 'Could we please move it?'), [
    { t: 'Can', k: 'del' },
    { t: 'Could', k: 'add' },
    { t: ' we', k: 'same' },
    { t: ' please', k: 'add' },
    { t: ' move it?', k: 'same' },
  ])
  assert.deepEqual(t.wordDiff('same', 'same'), [{ t: 'same', k: 'same' }])
  assert.equal(t.wordDiff('a '.repeat(3000), 'b '.repeat(3000)), null, 'too long to compare')
})

test('draft text: a draft caught as text gives its To and Subject lines as fields', () => {
  assert.deepEqual(t.draftFromText('To: sarah.mills@example.com\n**Subject:** Security review\n\nHi Sarah,\nThursday?'), { to: 'sarah.mills@example.com', subject: 'Security review', body: 'Hi Sarah,\nThursday?' })
  assert.deepEqual(t.draftFromText('Hi Sarah,\nSubject: not a header here'), { body: 'Hi Sarah,\nSubject: not a header here' })
})

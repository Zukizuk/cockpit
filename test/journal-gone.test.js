// Journal sync: a note missing for one scan is not lost; gone has no duplicates; what went up is noted at once.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-jgone-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
const { loadConfig } = await import('../server/lib/config.js')
const sync = await import('../server/lib/journal-sync.js')
const cfg = { ...loadConfig(), notesDir: path.join(T, 'notes') }
const jdir = path.join(cfg.notesDir, 'journal')
fs.mkdirSync(jdir, { recursive: true })

const kokoro = new Map()
let n = 0
const call = async req => {
  if (req.op === 'list') return { entries: [...kokoro.values()].map(e => ({ ...e })) }
  return {
    results: req.entries.map(e => {
      const id = e.id || `e${++n}`
      const next = { created: '2026-11-17T09:00:00+00:00', media: 0, id, title: e.title, text: e.text, rev: `r${++n}` }
      kokoro.set(id, next)
      return { status: 200, entry: { ...next } }
    }),
  }
}

test('journal sync: a note missing for one scan comes back and keeps syncing; missing twice it is let go, once in gone', async () => {
  const file = path.join(jdir, '2026-11-20.md')
  fs.writeFileSync(file, '# A day\n\nfirst\n')
  await sync.sync(cfg, { call })
  const id = [...kokoro.keys()][0]
  const held = fs.readFileSync(file, 'utf8')
  fs.rmSync(file) // moved for a moment
  let r = await sync.sync(cfg, { call })
  assert.equal(r.pulled, 0, 'not pulled back as new')
  assert.deepEqual(sync.readState().gone, [], 'not gone yet')
  fs.writeFileSync(file, held.replace('first', 'second')) // it is back, edited
  r = await sync.sync(cfg, { call })
  assert.equal(r.pushed, 1, 'still synced')
  assert.equal(kokoro.get(id).text, 'second')
  assert.equal(sync.readState().files['journal/2026-11-20.md'].missed, undefined)
  // really archived: missing twice in a row
  fs.rmSync(file)
  await sync.sync(cfg, { call })
  await sync.sync(cfg, { call })
  await sync.sync(cfg, { call })
  assert.deepEqual(sync.readState().gone, [id], 'once, however many scans after')
  assert.ok(!fs.existsSync(file), 'and not brought back')
})

test('journal sync: one entry Kokoro refuses stops none of the others, and none is sent twice; more than 60 go in batches (28 Dec)', async () => {
  const names = Array.from({ length: 130 }, (_, i) => `batch-${String(i).padStart(3, '0')}.md`)
  for (const n of names) fs.writeFileSync(path.join(jdir, n), `# ${n}\n\nwords of ${n}\n`)
  fs.writeFileSync(path.join(jdir, 'batch-001.md'), `# Too long\n\n${'x'.repeat(50_001)}\n`)
  const sent = []
  const strict = async req => {
    if (req.op === 'list') return call(req)
    if (req.entries.length > 60) return { error: 'send 1 to 60 entries' }
    sent.push(...req.entries.map(e => e.title))
    const ok = req.entries.filter(e => e.title !== 'batch-007.md')
    const { results } = await call({ ...req, entries: ok })
    return { results: req.entries.map(e => (e.title === 'batch-007.md' ? { status: 400, error: 'bad entry' } : results.shift())) }
  }
  await assert.rejects(sync.sync(cfg, { call: strict }), /batch-001\.md: over 50,000 characters.*batch-007\.md: bad entry.*The rest is synced/)
  assert.equal(sent.length, 129, 'all but the one too long')
  const had = kokoro.size
  sent.length = 0
  await assert.rejects(sync.sync(cfg, { call: strict }), /batch-007/)
  assert.deepEqual(sent, ['batch-007.md'], 'only the refused one again')
  assert.equal(kokoro.size, had, 'nothing twice')
  for (const n of names) fs.rmSync(path.join(jdir, n))
})

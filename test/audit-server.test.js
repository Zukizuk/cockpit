// What the audit of 28 Dec found in the server's smaller parts, each with the case that showed it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-audit-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, 'data')
const { loadConfig } = await import('../server/lib/config.js')
const cfg = { ...loadConfig(), notesDir: path.join(T, 'notes') }

test('snippets: a password made secret is not left in its title', { skip: process.platform !== 'win32' }, async () => {
  const s = await import('../server/lib/snippets.js')
  const a = await s.addSnippet({ text: 'my long passphrase 1234', secret: false })
  assert.equal(a.title, 'my long passphrase 1234')
  const b = await s.updateSnippet(a.id, { secret: true })
  assert.equal(b.title, 'Secret')
  assert.ok(!fs.readFileSync(path.join(process.env.COCKPIT_DATA, 'snippets', `${a.id}.json`), 'utf8').includes('passphrase'))
  assert.equal(await s.snippetText(a.id), 'my long passphrase 1234')
  const c = await s.addSnippet({ text: 'another one', title: 'Router', secret: false })
  assert.equal((await s.updateSnippet(c.id, { secret: true })).title, 'Router', 'a name given stays')
  assert.deepEqual(fs.readdirSync(process.env.COCKPIT_DATA).filter(n => n.endsWith('.tmp')), [])
})

test('pages: words picked in a page keep every letter; a </body> in a script is not the end of the page', async () => {
  const { withKeeper } = await import('../server/lib/pages.js')
  const out = withKeeper('<html><head></head><body><script>const t = "</body>"; run()</script><p>End</p></body></html>', { note: true })
  assert.ok(out.includes("replace(/\\s+/g, ' ')"), 'spaces, not the letter s')
  assert.ok(!out.includes('replace(/s+/g'))
  assert.ok(out.includes('const t = "</body>"; run()</script><p>End</p>'), 'the script is whole')
})

test('note refs: what is written on Kokoro under the notes it was sent with comes back', async () => {
  const { withNotes, withoutNotes } = await import('../server/lib/note-refs.js')
  fs.mkdirSync(path.join(cfg.notesDir, 'stickies'), { recursive: true })
  fs.writeFileSync(path.join(cfg.notesDir, 'stickies', 'a.md'), 'The thought')
  const page = 'Today\n\nSee [A](note:stickies/a.md).\n'
  const sent = withNotes(cfg, page)
  assert.match(sent, /The thought/)
  assert.equal(withoutNotes(sent), page)
  assert.equal(withoutNotes(`${sent}\nAdded on the phone\n`), `${page}\nAdded on the phone\n`)
  assert.equal(withoutNotes(sent.replace(/\n\(End of.*\n/, '\n')), page, 'one sent before')
})

test('reader: a page is read in the charset it says it is in', async () => {
  const { pageText } = await import('../server/lib/reader.js')
  const latin = Buffer.from('<html><head><meta charset="windows-1252"></head><body>caf\xe9 \x80 5</body></html>', 'latin1')
  assert.match(pageText(latin, 'text/html'), /café € 5/)
  assert.match(pageText(Buffer.from('caf\xe9', 'latin1'), 'text/html; charset=ISO-8859-1'), /café/)
  assert.match(pageText(Buffer.from('café'), 'text/html'), /café/)
  assert.match(pageText(Buffer.from('café'), 'text/html; charset=nonsense'), /café/)
})

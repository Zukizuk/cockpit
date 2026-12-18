// The website's "Every kind of card" list is the app's ? list (web/src/cardKinds.ts), word for word, and every card
// type the board keeps has a kind there.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const kinds = readFileSync(new URL('../web/src/cardKinds.ts', import.meta.url), 'utf8')
const site = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8')
const unesc = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

test('card kinds: the site lists the same kinds, in the same words, as the app', () => {
  const app = [...kinds.matchAll(/\{ name: (['"])(.*?)\1, what: (['"])(.*?)\3/g)].map(m => [m[2], m[4]])
  const block = site.match(/<!--card-kinds-->([\s\S]*?)<!--\/card-kinds-->/)?.[1] ?? ''
  const web = [...block.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(m => [unesc(m[1]), unesc(m[2])])
  assert.ok(app.length >= 20)
  assert.deepEqual(web, app)
})

test('card kinds: every card type the board keeps is in the list', () => {
  const board = readFileSync(new URL('../server/lib/board.js', import.meta.url), 'utf8')
  const types = JSON.parse(board.match(/const TYPES = new Set\((\[.*?\])\)/)[1].replace(/'/g, '"'))
  // a card type and the kind (by name) that stands for it; item is files, pictures, links and pages
  const named = { item: 'File', note: 'Sticky note', outputs: 'Outputs', tasks: "Today's tasks", tracker: 'Tracker', command: 'Command', later: 'Later', snippets: 'Snippets', folder: 'Folder', table: 'Table', study: 'Study', draft: 'Draft', section: 'Group', questions: 'Questions', chart: 'Chart', shape: 'Diagram', tour: 'Tour', listen: 'Listen', chat: 'Chat' }
  for (const t of types) {
    assert.ok(named[t], `card type "${t}" needs a kind in web/src/cardKinds.ts (and this test's map)`)
    assert.ok(kinds.includes(`name: ${named[t].includes("'") ? `"${named[t]}"` : `'${named[t]}'`}`), `no kind named ${named[t]}`)
  }
})

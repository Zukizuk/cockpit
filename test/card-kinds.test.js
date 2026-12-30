// The docs page's lists (site/docs.html) are the app's ? list, word for word: the kinds of card (web/src/cardKinds.ts)
// and the shortcuts (web/src/views/KeysDialog.tsx). Every card type the board keeps has a kind there.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const kinds = readFileSync(new URL('../web/src/cardKinds.ts', import.meta.url), 'utf8')
const site = readFileSync(new URL('../site/docs.html', import.meta.url), 'utf8')
const unesc = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

test('card kinds: the site lists the same kinds, in the same words, as the app', () => {
  const app = [...kinds.matchAll(/\{ name: (['"])(.*?)\1, what: (['"])(.*?)\3/g)].map(m => [m[2], m[4]])
  const block = site.match(/<!--card-kinds-->([\s\S]*?)<!--\/card-kinds-->/)?.[1] ?? ''
  const web = [...block.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(m => [unesc(m[1]), unesc(m[2])])
  assert.ok(app.length >= 20)
  assert.deepEqual(web, app)
})

test('shortcuts: the docs page lists the same keys, in the same words, as the app', () => {
  const dialog = readFileSync(new URL('../web/src/views/KeysDialog.tsx', import.meta.url), 'utf8')
  const strings = s => [...s.matchAll(/(['"])(.*?)\1/g)].map(m => m[2])
  const tabs = dialog.slice(dialog.indexOf('export const KEY_TABS'), dialog.indexOf("{ id: 'kinds'"))
  // (a tab's title is on a line of its own)
  const app = tabs.split(/^ {4}title: /m).slice(1).map(t => ({
    title: strings(t)[0],
    // Ctrl Alt K is Windows' only, and the docs' list is for every computer
    keys: [...t.matchAll(/\{ keys: \[(.*?)\], what: (['"])(.*?)\2/g)].map(m => [strings(m[1]).join(' '), m[3]]).filter(([k]) => k !== 'Ctrl Alt K'),
  }))
  const block = site.match(/<!--keys-->([\s\S]*?)<!--\/keys-->/)?.[1] ?? ''
  const web = block.split('<h3>').slice(1).map(t => ({
    title: t.slice(0, t.indexOf('<')),
    keys: [...t.matchAll(/<tr><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/g)].map(m => [[...m[1].matchAll(/<span class="kbd">(.*?)<\/span>/g)].map(k => unesc(k[1])).join(' '), unesc(m[2])]),
  }))
  assert.ok(app.length >= 6 && app.every(t => t.keys.length))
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

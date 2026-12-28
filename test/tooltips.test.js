// Hover text in the app is Cockpit's own (components/Tip.tsx), never the browser's title= box.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'src')

/** Where a plain HTML tag has a title= of its own: [{ tag, line, text }]. (A component's title is its own prop.) */
function titles(code) {
  const out = []
  for (const m of code.matchAll(/<([a-z][a-z0-9]*)(?=\s)/g)) {
    let depth = 0
    for (let i = m.index + m[0].length; i < code.length; i++) {
      const c = code[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (depth === 0 && c === '>') break
      else if (depth === 0 && /^\stitle=/.test(code.slice(i, i + 7))) {
        out.push({ tag: m[1], line: code.slice(0, i).split('\n').length + (c === '\n' ? 1 : 0), text: code.slice(i + 1, i + 40).split('\n')[0] })
        break
      }
    }
  }
  return out
}

test('hover text: no native title= on a plain tag', () => {
  assert.equal(titles('<button\n  onClick={() => a > b}\n  title="x">').length, 1)
  assert.equal(titles('<Card title="x"><p className="a">title="x"</p></Card>').length, 0)
  const found = []
  for (const f of fs.readdirSync(src, { recursive: true })) {
    if (!f.endsWith('.tsx')) continue
    for (const t of titles(fs.readFileSync(path.join(src, f), 'utf8'))) {
      if (t.tag === 'iframe') continue // a frame's name for screen readers, not hover text
      if (t.text.startsWith('title={formula ?')) continue // a table's cell: Tip would remake the box while you type in it
      if (t.tag === 'img' && f.endsWith('Markdown.tsx')) continue // a note's own ![](… "title")
      found.push(`${f}:${t.line} <${t.tag} ${t.text}`)
    }
  }
  assert.deepEqual(found, [], 'use <Tip label="…"> instead')
})

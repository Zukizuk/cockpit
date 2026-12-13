// The website's changelog page: CHANGELOG.md's released versions turned into HTML at build time.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { changelogHtml, fillChangelog, inline, parseChangelog } from '../site/src/changelog.ts'

const MD = `# What's new in Cockpit

Newest first.

## Coming next

**Fixed**
- Not released yet.

## 13 December 2026 (version 0.2.76)

**New**
- **Tours:** Claude shows you round. Press \`P\` to pause.
  - A sub point with [a link](https://example.com/a?b=1&c=2).
- Second <thing> & more.

**Fixed**
- A fix.

## 18 November 2026 (evening)

- No label here.

## 17 November 2026

**New**
`

test('parses dated sections only, with their labels, items and sub-items', () => {
  const e = parseChangelog(MD)
  assert.deepEqual(e.map((x) => [x.date, x.version, x.note]), [['2026-12-13', '0.2.76', ''], ['2026-11-18', '', 'evening']])
  assert.deepEqual(e[0].groups.map((g) => [g.label, g.items.length]), [['New', 2], ['Fixed', 1]])
  assert.deepEqual(e[0].groups[0].items[0].sub, ['A sub point with [a link](https://example.com/a?b=1&c=2).'])
  assert.equal(e[1].groups[0].label, '')
})

test('inline Markdown: bold, code and http links; everything else escaped', () => {
  assert.equal(inline('**Tours:** press `<P>`'), '<b>Tours:</b> press <code>&lt;P&gt;</code>')
  assert.equal(inline('[a](https://x.io/?a=1&b=2)'), '<a href="https://x.io/?a=1&amp;b=2">a</a>')
  assert.equal(inline('[a](javascript:alert(1))'), '[a](javascript:alert(1))')
  assert.equal(inline('<img onerror=x> & "q"'), '&lt;img onerror=x&gt; &amp; &quot;q&quot;')
  assert.equal(inline('GITHUB_TOKEN_X stays'), 'GITHUB_TOKEN_X stays')
})

test('the HTML has one linkable article per version, and nothing unreleased', () => {
  const html = changelogHtml(parseChangelog(MD))
  assert.match(html, /<article class="cl-entry" id="v0\.2\.76">/)
  assert.match(html, /<h2><a href="#v0\.2\.76">Version 0\.2\.76<\/a><\/h2><p>13 December 2026<\/p>/)
  assert.match(html, /<h3 class="cl-new">New<\/h3>/)
  assert.match(html, /Second &lt;thing&gt; &amp; more\./)
  assert.match(html, /id="d2026-11-18-evening"/)
  assert.doesNotMatch(html, /Not released yet/)
})

test('fills the marker, falls back to a GitHub link, and fails without the marker', () => {
  const page = '<main><!--changelog-->old<!--/changelog--></main>'
  assert.match(fillChangelog(page, MD), /^<main><!--changelog--><article/)
  assert.match(fillChangelog(page, null), /github\.com\/Zukizuk\/cockpit\/blob\/main\/CHANGELOG\.md/)
  assert.throws(() => fillChangelog('<main></main>', MD), /missing marker/)
})

test("the repository's own CHANGELOG.md parses: every released version is there, newest first", () => {
  const md = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
  const e = parseChangelog(md)
  const versions = [...md.matchAll(/^## \d{1,2} [A-Z][a-z]+ \d{4} \(version (\d+\.\d+\.\d+)\)/gm)].map((m) => m[1])
  assert.deepEqual(e.filter((x) => x.version).map((x) => x.version), versions)
  for (const x of e) assert.ok(x.groups.every((g) => g.items.length), `${x.version || x.date} has an empty group`)
})

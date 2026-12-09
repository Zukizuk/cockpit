// The website's release markup: filled in at build time, and again in the browser when GitHub has a newer release.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fillPage, filesHtml, changesHtml, heroMetaHtml, MARKERS } from '../site/src/render.ts'
import { isNewer } from '../site/src/release.ts'

const R = {
  version: '0.2.64',
  date: '2026-12-09',
  notesUrl: 'https://github.com/Zukizuk/cockpit/releases/tag/v0.2.64',
  downloads: {
    mac: [{ label: 'Apple silicon', ext: '.zip', url: 'https://github.com/Zukizuk/cockpit/releases/download/v0.2.64/Cockpit-0.2.64-mac-arm64.zip' }],
    win: [{ label: 'See all downloads', ext: '', url: 'https://github.com/Zukizuk/cockpit/releases/latest' }],
    linux: [{ label: 'x64', ext: '.tar.gz', url: 'https://github.com/Zukizuk/cockpit/releases/download/v0.2.64/Cockpit-0.2.64-linux-x64.tar.gz' }],
  },
  changes: [{ version: '0.2.64', date: '2026-12-09', text: 'Tabs & <cards> "move".' }],
}

test('a file link names its kind, and a link with no kind has no empty tag', () => {
  assert.equal(filesHtml(R.downloads.mac), '<a href="https://github.com/Zukizuk/cockpit/releases/download/v0.2.64/Cockpit-0.2.64-mac-arm64.zip" data-label="Apple silicon">Apple silicon <small>.zip</small></a>')
  assert.equal(filesHtml(R.downloads.win), '<a href="https://github.com/Zukizuk/cockpit/releases/latest" data-label="See all downloads">See all downloads</a>')
})

test('changes are escaped, with a short date', () => {
  assert.equal(changesHtml(R.changes), '<article><div class="v"><b>0.2.64</b><span>9 Dec</span></div><p>Tabs &amp; &lt;cards&gt; &quot;move&quot;.</p></article>')
})

test('the hero line has the version, the long date and the notes link', () => {
  assert.equal(heroMetaHtml(R), 'Version 0.2.64, 9 December 2026. <a href="https://github.com/Zukizuk/cockpit/releases/tag/v0.2.64" aria-label="Release notes for version 0.2.64">Release notes</a>')
  assert.equal(heroMetaHtml({ ...R, date: '' }), 'Version 0.2.64. <a href="https://github.com/Zukizuk/cockpit/releases/tag/v0.2.64" aria-label="Release notes for version 0.2.64">Release notes</a>')
})

test('fillPage fills every marker, keeping the markers so the browser can find them', () => {
  const page = MARKERS.map((m) => `<p>${m.open}old${m.close}</p>`).join('\n')
  const out = fillPage(page, R)
  assert.ok(!out.includes('old'), out)
  assert.ok(out.includes('Version 0.2.64, 9 December 2026.'))
  assert.ok(out.includes('data-label="x64"'))
  for (const m of MARKERS) assert.ok(out.includes(m.open) && out.includes(m.close))
})

test('fillPage refuses a page with a marker missing, so a typo fails the build', () => {
  assert.throws(() => fillPage('<p>nothing</p>', R), /missing marker/)
})

test('isNewer compares versions as numbers', () => {
  assert.equal(isNewer('0.2.65', '0.2.64'), true)
  assert.equal(isNewer('0.10.0', '0.9.9'), true)
  assert.equal(isNewer('1.0.0', '0.99.99'), true)
  assert.equal(isNewer('0.2.64', '0.2.64'), false)
  assert.equal(isNewer('0.2.63', '0.2.64'), false)
  assert.equal(isNewer('junk', '0.2.64'), false)
})

test('isNewer says no to anything that is not a plain version', () => {
  for (const bad of [null, undefined, 1, {}, '1.2', '1.2.3.4', ' 1.2.3', 'v1.2.3', '1.2.3-beta']) {
    assert.equal(isNewer(bad, '0.2.64'), false, String(bad))
    assert.equal(isNewer('9.9.9', bad), false, String(bad))
  }
})

test('text from GitHub cannot break out of the markup', () => {
  const evil = '"><img src=x onerror=alert(1)>'
  const links = filesHtml([{ label: evil, ext: evil, url: `https://x.example/${evil}` }])
  assert.ok(!links.includes('<img'), links)
  assert.ok(!links.includes('" onerror'), links)
  assert.equal(links.match(/"/g).length, 4, links) // only the quotes around href and data-label
  const meta = heroMetaHtml({ ...R, version: evil, notesUrl: `https://x.example/${evil}` })
  assert.ok(!meta.includes('<img'), meta)
  assert.equal(meta.match(/"/g).length, 4, meta) // only the quotes around href and aria-label
})

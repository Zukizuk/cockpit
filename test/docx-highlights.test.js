// Word's own highlighting (the marker pen in Word) is kept in the preview, a colour each
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import { docxToHtml } from '../server/lib/office-parse.js'

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const run = (text, color) => `<w:r>${color ? `<w:rPr><w:highlight w:val="${color}"/></w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`

test('a .docx keeps its highlighted passages, each in its colour', async () => {
  const z = new JSZip()
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body><w:p>${run('Plain words, then ')}${run('the answer', 'yellow')}${run(' and ')}${run('a gap', 'green')}${run(' and ')}${run('dark', 'darkBlue')}</w:p></w:body></w:document>`)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-docx-'))
  const file = path.join(dir, 'Marked.docx')
  fs.writeFileSync(file, await z.generateAsync({ type: 'nodebuffer' }))
  const html = await docxToHtml(file)
  assert.match(html, /<mark class="wh-yellow">the answer<\/mark>/)
  assert.match(html, /<mark class="wh-green">a gap<\/mark>/)
  assert.match(html, /<mark class="wh-darkblue">dark<\/mark>/)
  assert.match(html, /Plain words, then /)
  assert.doesNotMatch(html, /<mark[^>]*>Plain/)
})

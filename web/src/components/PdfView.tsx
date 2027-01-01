// A PDF drawn by pdf.js rather than the browser's own viewer, for a PDF Claude marks or walks through: each page is a
// picture (canvas) with its words laid over it as real, transparent text (pdf.js's text layer), so the passages can be
// found and lit up like a Word file's. A PDF with no marks keeps the browser's viewer (zoom, find, print).
// pdf.js is loaded only when a PDF is drawn this way, or read for Claude (pdfText).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { cleanPdfText } from '../lib/pdfClean'

type PdfJs = typeof import('pdfjs-dist')
let lib: Promise<PdfJs> | null = null
const pdfjs = () =>
  (lib ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([m, worker]) => {
    m.GlobalWorkerOptions.workerSrc = worker.default
    return m
  }))

// (one copy of each file, whoever draws or reads it: its card, full screen, and read() for Claude)
const docs = new Map<string, Promise<PDFDocumentProxy>>()
const open = (url: string) => {
  let d = docs.get(url)
  if (!d) {
    d = pdfjs().then(m => m.getDocument({ url, fontExtraProperties: true }).promise)
    d.catch(() => docs.delete(url))
    docs.set(url, d)
    // (a changed file has a new ?v=: the old copies go)
    if (docs.size > 12) docs.delete(docs.keys().next().value as string)
  }
  return d
}

/** A PDF's words for Claude, page by page ("## Page 2"), up to `max` characters; '' for a scan with no text in it. */
export async function pdfText(url: string, max = 20_000): Promise<{ text: string; truncated: boolean }> {
  const doc = await open(url)
  const parts: string[] = []
  let size = 0
  for (let p = 1; p <= doc.numPages && size < max; p++) {
    const page = await doc.getPage(p)
    const tc = await page.getTextContent()
    let line = ''
    const lines: string[] = []
    for (const it of tc.items) {
      if (!('str' in it)) continue
      line += it.str
      if (it.hasEOL) {
        lines.push(line)
        line = ''
      }
    }
    if (line) lines.push(line)
    // (a glyph pdf.js can't map, a dash most often, comes as U+FFFD: put back from its neighbours)
    const words = cleanPdfText(lines.map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'))
    if (!words) continue
    const part = `## Page ${p}\n${words}`
    parts.push(part)
    size += part.length
  }
  const text = parts.join('\n\n')
  if (text.length <= max) return { text, truncated: false }
  // (not through the middle of a surrogate pair, which would be sent on as U+FFFD)
  const cut = /[\uD800-\uDBFF]/.test(text[max - 1] ?? '') ? max - 1 : max
  return { text: `${text.slice(0, cut)}…`, truncated: true }
}

/** The words over a page are laid out in "serif" or "sans-serif", stretched to the line's length, so within a line a
 * letter can sit most of a letter from the one drawn (a mark started one letter late, 20 Dec). Where the computer has the
 * PDF's own font (by name: Georgia, Arial, Times New Roman), its words are laid out in that. Called once the page is
 * drawn, when its fonts' names are known (opened with fontExtraProperties for that); the text stays the same nodes, so what's marked stays marked. */
async function ownFonts(page: PDFPageProxy, spans: HTMLElement[]) {
  const items = (await page.getTextContent()).items.filter(it => 'str' in it) as { str: string; fontName: string }[]
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx || items.length !== spans.length) return
  const wide = (font: string) => {
    ctx.font = `100px ${font}`
    return ctx.measureText('mmmmmmmmllli').width
  }
  // (a name no font here answers to leaves its words as they were laid out)
  const known = new Map<string, boolean>()
  const here = (name: string) => known.get(name) ?? (known.set(name, ['monospace', 'serif'].some(f => wide(`"${name}", ${f}`) !== wide(f))), known.get(name)!)
  spans.forEach((span, i) => {
    const { str, fontName } = items[i]
    const scale = Number(span.style.getPropertyValue('--scale-x'))
    if (span.dataset.own || !scale || !page.commonObjs.has(fontName)) return
    // ("ABCDEF+Arial-BoldItalicMT": Arial, bold, italic)
    const [family, style = ''] = String((page.commonObjs.get(fontName) as { name?: string } | null)?.name ?? '').replace(/^[A-Z]{6}\+/, '').split(/[-,]/)
    const base = family.replace(/(PS)?MT$|PS$/, '')
    const name = base.replace(/([a-z])(?=[A-Z])/g, '$1 ')
    if (!/^[A-Za-z]+$/.test(base) || !here(name)) return
    const before = span.style.fontFamily || 'sans-serif'
    const own = `"${name}", ${before}`
    const weight = /bold/i.test(style) ? 'bold ' : ''
    const slant = /italic|oblique/i.test(style) ? 'italic ' : ''
    ctx.font = `100px ${before}`
    const was = ctx.measureText(str).width
    ctx.font = `${slant}${weight}100px ${own}`
    const is = ctx.measureText(str).width
    if (!was || !is) return
    span.dataset.own = '1'
    span.style.fontFamily = own
    span.style.fontWeight = weight.trim()
    span.style.fontStyle = slant.trim()
    // (a justified line is wider by its spaces alone: given to them, the letters stay where they're drawn)
    const spaces = str.split(' ').length - 1
    const extra = spaces ? (scale * was - is) / spaces : 0
    const justified = extra > 0 && extra < 100
    span.style.wordSpacing = justified ? `${extra / 100}em` : ''
    span.style.setProperty('--scale-x', String(justified ? 1 : (scale * was) / is))
  })
}

/** At most this many pages get their words laid out (a passage is found only on a page whose words are there). */
const MAX_PAGES = 300

/** A canvas can't be bigger than this on an iPhone (it would stay blank). */
const MAX_PIXELS = 16_000_000

/** One page: its words at once (to be found), its picture once it's near the view. `lean` (a phone, with little memory):
 *  a page far from the view gives its picture back, and (unless `allWords`: passages are looked for in it) has its words
 *  laid out only when it's near. `sharp`: how much closer it's being looked at. */
function Page({ page, width, lean, allWords, sharp, onWords }: { page: PDFPageProxy; width: number; lean: boolean; allWords: boolean; sharp: number; onWords: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const base = page.getViewport({ scale: 1 })
  const scale = width / base.width
  const viewport = page.getViewport({ scale })
  // the words' spans, once laid out (a new promise for each size the page is drawn at)
  const spans = useMemo(() => {
    let done: (s: HTMLElement[]) => void = () => {}
    const ready = new Promise<HTMLElement[]>(r => (done = r))
    return { ready, done }
  }, [page, scale]) // eslint-disable-line react-hooks/exhaustive-deps

  const laysWords = near || !lean || allWords
  useEffect(() => {
    const el = words.current
    if (!el || !laysWords) return
    let layer: { cancel(): void } | null = null
    let gone = false
    pdfjs().then(m => {
      if (gone) return
      el.replaceChildren()
      const t = new m.TextLayer({ textContentSource: page.streamTextContent(), container: el, viewport })
      layer = t
      t.render()
        .then(() => spans.done(t.textDivs))
        .catch(() => {})
        .finally(() => !gone && onWords())
    })
    return () => {
      gone = true
      layer?.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, scale, laysWords])

  useEffect(() => {
    const el = box.current
    if (!el || (near && !lean)) return
    const io = new IntersectionObserver(rs => (lean ? setNear(rs[rs.length - 1].isIntersecting) : rs.some(r => r.isIntersecting) && setNear(true)), { rootMargin: '800px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near, lean])

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    if (!near) {
      if (lean) c.width = c.height = 0
      return
    }
    const most = lean ? Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)) : Infinity
    const v = page.getViewport({ scale: scale * Math.min(Math.min(window.devicePixelRatio || 1, 2) * sharp, most) })
    // (drawn again sharper, the one there stays until the new one is done)
    const to = lean && c.width ? document.createElement('canvas') : c
    to.width = Math.floor(v.width)
    to.height = Math.floor(v.height)
    const task = page.render({ canvas: to, canvasContext: to.getContext('2d')!, viewport: v })
    let gone = false
    task.promise
      .then(() => {
        if (gone || to === c) return
        c.width = to.width
        c.height = to.height
        c.getContext('2d')!.drawImage(to, 0, 0)
        to.width = to.height = 0
      })
      .then(() => spans.ready)
      .then(divs => (gone ? undefined : ownFonts(page, divs)))
      .catch(() => {})
    return () => {
      gone = true
      task.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, page, scale, spans, lean, sharp])

  return (
    <div ref={box} className="pdf-page" style={{ width: viewport.width, height: viewport.height, ['--total-scale-factor' as string]: scale }}>
      <canvas ref={canvas} aria-hidden="true" />
      <div ref={words} className="textLayer" />
    </div>
  )
}

/** The PDF at `url`, its pages one under the other, as wide as there's room for (up to `maxWidth`). `lean`, `allWords`
 *  and `sharp`: see Page. */
export function PdfView({ url, maxWidth = 900, lean = false, allWords = false, sharp = 1 }: { url: string; maxWidth?: number; lean?: boolean; allWords?: boolean; sharp?: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [pages, setPages] = useState<PDFPageProxy[] | null>(null)
  const [more, setMore] = useState(0)
  const [error, setError] = useState('')
  // pages whose words are laid out: until all are, the view says it's loading (marks aren't reported missing meanwhile)
  const [laid, setLaid] = useState(0)

  useEffect(() => {
    let gone = false
    setPages(null)
    setError('')
    setLaid(0)
    open(url)
      .then(async doc => {
        const n = Math.min(doc.numPages, MAX_PAGES)
        const all = await Promise.all(Array.from({ length: n }, (_, i) => doc.getPage(i + 1)))
        if (gone) return
        setPages(all)
        setMore(doc.numPages - n)
      })
      .catch((e: unknown) => !gone && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      gone = true
    }
  }, [url])

  // (laid out again at a new width)
  useEffect(() => setLaid(0), [width])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.min(maxWidth, Math.floor(el.clientWidth))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [maxWidth])

  return (
    <div ref={box} className="pdf-view" data-loading={!error && (!pages || ((!lean || allWords) && laid < pages.length)) ? '' : undefined}>
      {error ? (
        <p className="pdf-note" data-no-marks>
          This PDF couldn't be drawn: {error}
        </p>
      ) : !pages ? (
        <p className="pdf-note" data-no-marks>
          Opening the PDF…
        </p>
      ) : (
        width > 0 && pages.map(p => <Page key={p.pageNumber} page={p} width={width} lean={lean} allWords={allWords} sharp={sharp} onWords={() => setLaid(n => n + 1)} />)
      )}
      {more > 0 && (
        <p className="pdf-note" data-no-marks>
          {more} more pages aren't shown here: open the file to see them.
        </p>
      )}
    </div>
  )
}

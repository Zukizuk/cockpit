// A PDF drawn by pdf.js rather than the browser's own viewer, for a PDF Claude marks or walks through: each page is a
// picture (canvas) with its words laid over it as real, transparent text (pdf.js's text layer), so the passages can be
// found and lit up like a Word file's. A PDF with no marks keeps the browser's viewer (zoom, find, print).
// pdf.js is loaded only when a PDF is drawn this way, or read for Claude (pdfText).
import { useEffect, useRef, useState } from 'react'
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
    d = pdfjs().then(m => m.getDocument({ url }).promise)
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

/** At most this many pages get their words laid out (a passage is found only on a page whose words are there). */
const MAX_PAGES = 300

/** One page: its words at once (to be found), its picture once it's near the view. */
function Page({ page, width, onWords }: { page: PDFPageProxy; width: number; onWords: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const base = page.getViewport({ scale: 1 })
  const scale = width / base.width
  const viewport = page.getViewport({ scale })

  useEffect(() => {
    const el = words.current
    if (!el) return
    let layer: { cancel(): void } | null = null
    let gone = false
    pdfjs().then(m => {
      if (gone) return
      el.replaceChildren()
      const t = new m.TextLayer({ textContentSource: page.streamTextContent(), container: el, viewport })
      layer = t
      t.render()
        .catch(() => {})
        .finally(() => !gone && onWords())
    })
    return () => {
      gone = true
      layer?.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, scale])

  useEffect(() => {
    const el = box.current
    if (!el || near) return
    const io = new IntersectionObserver(rs => rs.some(r => r.isIntersecting) && setNear(true), { rootMargin: '800px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near])

  useEffect(() => {
    const c = canvas.current
    if (!near || !c) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const v = page.getViewport({ scale: scale * dpr })
    c.width = Math.floor(v.width)
    c.height = Math.floor(v.height)
    const task = page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: v })
    task.promise.catch(() => {})
    return () => task.cancel()
  }, [near, page, scale])

  return (
    <div ref={box} className="pdf-page" style={{ width: viewport.width, height: viewport.height, ['--total-scale-factor' as string]: scale }}>
      <canvas ref={canvas} aria-hidden="true" />
      <div ref={words} className="textLayer" />
    </div>
  )
}

/** The PDF at `url`, its pages one under the other, as wide as there's room for (up to `maxWidth`). */
export function PdfView({ url, maxWidth = 900 }: { url: string; maxWidth?: number }) {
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
    <div ref={box} className="pdf-view" data-loading={!error && (!pages || laid < pages.length) ? '' : undefined}>
      {error ? (
        <p className="pdf-note" data-no-marks>
          This PDF couldn't be drawn: {error}
        </p>
      ) : !pages ? (
        <p className="pdf-note" data-no-marks>
          Opening the PDF…
        </p>
      ) : (
        width > 0 && pages.map(p => <Page key={p.pageNumber} page={p} width={width} onWords={() => setLaid(n => n + 1)} />)
      )}
      {more > 0 && (
        <p className="pdf-note" data-no-marks>
          {more} more pages aren't shown here: open the file to see them.
        </p>
      )}
    </div>
  )
}

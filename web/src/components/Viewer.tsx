// Draws one item, whatever it is, in a card on the board or full screen: articles, markdown, code, tables,
// Word, Excel, PowerPoint, images, PDF, HTML, media. What can't be drawn gets a big "open it in its own program".
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import {
  AppWindow, FileCode2, FileSpreadsheet, FileText, FileType2, Film, Globe, Image as ImageIcon, NotebookText, Presentation, SquareSplitHorizontal,
  type LucideIcon,
} from 'lucide-react'
import { get, post, type ShownEntry, type ShownRead } from '../api'
import { copy } from '../lib'
import { CompareView } from './Compare'
import { Markdown, highlightIn } from './Markdown'
import { CodeView, CsvView, DiffView, JsonView } from './Views'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Marked } from './Marked'
import { PdfView } from './PdfView'
import { useDrawsPdf } from '../tour'
import { Tip } from './Tip'
import { useMediaPlace } from '../lib/mediaPlace'

export const basename = (p: string) => p.split(/[\\/]/).pop() || p

/** A path as you'd say it: the home folder as ~ (C:\Users\me\projects\x becomes ~\projects\x). */
export const tidyPath = (p: string) => p.replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/i, '~')

/** The folder a file is in, tidied: what a card's subtitle shows. */
export const folderOf = (p: string) => tidyPath(p.replace(/[\\/][^\\/]*$/, ''))

/** Where a file or folder is, in a few words: the two folders it's in ("Coupa › Savings Tracker"), not the whole path. */
export function placeOf(p: string) {
  const parts = tidyPath(p).split(/[\\/]/).filter(Boolean)
  parts.pop()
  return parts
    .slice(-2)
    .map(x => (x === '~' ? 'Home' : x))
    .join(' › ')
}

export function kindLabel(e: ShownEntry) {
  if (e.format === 'article' || e.format === 'link') return 'Article'
  if (e.kind === 'compare') return 'Compare'
  if (e.kind === 'content') return 'Write-up'
  const labels: Record<string, string> = {
    markdown: 'Document', code: 'Code', csv: 'Table', json: 'JSON', image: 'Image', pdf: 'PDF', html: 'Web page', diff: 'Diff',
    video: 'Video', audio: 'Audio', docx: 'Word', sheet: 'Excel', slides: 'PowerPoint', text: 'Text',
  }
  return labels[e.format] || 'File'
}

export function iconFor(e: Pick<ShownEntry, 'format' | 'kind'>): LucideIcon {
  if (e.kind === 'link' || e.format === 'article' || e.format === 'html') return Globe
  if (e.kind === 'compare') return SquareSplitHorizontal
  const map: Record<string, LucideIcon> = {
    markdown: NotebookText, code: FileCode2, json: FileCode2, diff: FileCode2, csv: FileSpreadsheet, sheet: FileSpreadsheet,
    docx: FileType2, slides: Presentation, image: ImageIcon, video: Film, audio: Film, pdf: FileText, text: FileText,
  }
  return map[e.format] || FileText
}

/** Where a relative path inside a file points, as an absolute path next to it. */
function joinPath(file: string, rel: string) {
  const sep = file.includes('\\') ? '\\' : '/'
  const cut = Math.max(file.lastIndexOf('\\'), file.lastIndexOf('/'))
  return file.slice(0, cut) + sep + rel.replace(/[\\/]/g, sep)
}

function SafeHtml({ html, className }: { html: string; className?: string }) {
  const ref = useRef<HTMLElement>(null)
  const clean = useMemo(() => DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'input', 'button'] }), [html])
  useEffect(() => {
    if (ref.current) highlightIn(ref.current)
  }, [clean])
  return <article ref={ref} className={cn('md', className)} dangerouslySetInnerHTML={{ __html: clean }} />
}

/**
 * Shows its children once it is near the screen (a board of web pages and PDFs would load them all at once), and keeps
 * them for good after that: a page's state matters more than the memory. Until then, a box of the same size stands in.
 */
function Near({ className, children }: { className: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = box.current
    if (near || !el) return
    const io = new IntersectionObserver(rs => rs.some(r => r.isIntersecting) && setNear(true), { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near])
  return near ? <>{children}</> : <div ref={box} className={className} aria-hidden="true" />
}

/** A frame on the board far out of view (well past the screen's edge) is hidden, not taken off: it keeps running, with
 *  its scroll and what's typed in it, but is no longer drawn. Each frame on a board is a layer of its own, and every
 *  card over one becomes a layer too, so a board of pages panned slowly (217 layers with 12 pages, 44 with them hidden).
 *  An attribute, not a class: Claude's picture of a card copies the frame's classes onto its stand-in. */
export function useFarFrame(frame: React.RefObject<HTMLIFrameElement | null>) {
  useEffect(() => {
    const el = frame.current
    if (!el || typeof IntersectionObserver === 'undefined' || !el.closest('.react-flow__node')) return
    const io = new IntersectionObserver(rs => rs.forEach(r => el.toggleAttribute('data-far', !r.isIntersecting)), { rootMargin: '600px' })
    io.observe(el)
    return () => (io.disconnect(), el.removeAttribute('data-far'))
  }, [frame])
}

function BoardFrame(props: React.IframeHTMLAttributes<HTMLIFrameElement>) {
  const ref = useRef<HTMLIFrameElement>(null)
  useFarFrame(ref)
  return <iframe ref={ref} {...props} />
}

/** Rows drawn at first; the rest of a sheet's first 500 on request (a wide sheet is thousands of cells). */
const FIRST_ROWS = 150

/** A workbook: one sheet at a time. Only the open sheet's rows come with the item; another loads when picked. */
function SheetView({ read, onSheet }: { read: ShownRead; onSheet?: (at: number) => void }) {
  const [sheets, setSheets] = useState(read.sheets || [])
  // the sheet you had open in it, by name, if it is still there
  const first = () => Math.max(0, keptSheet(read) ?? read.sheet ?? 0)
  const [at, setAt] = useState(first)
  const [all, setAll] = useState(false)
  const [loading, setLoading] = useState(false)
  const shownId = useRef(read.entry.id)
  // The card reads the file again whenever it looks changed (Excel's AutoSave, or a synced OneDrive folder, touch it
  // every few seconds). The same workbook keeps the sheet that's open and the rows already drawn, so nothing empties
  // and the scroll stays where it was; the fresh rows replace them quietly when they come (below).
  const stale = useRef(new Set<number>())
  useEffect(() => {
    const same = shownId.current === read.entry.id
    shownId.current = read.entry.id
    if (!same) {
      stale.current.clear()
      setSheets(read.sheets || [])
      setAt(first())
      return
    }
    setSheets(prev =>
      (read.sheets || []).map((s, j) => {
        if (s.rows) return s
        const before = prev.find(x => x.name === s.name)?.rows
        if (before) stale.current.add(j)
        return before ? { ...s, rows: before } : s
      }),
    )
  }, [read])
  const open = Math.min(at, Math.max(0, sheets.length - 1))
  const missing = !!sheets[open] && !sheets[open].rows
  useEffect(() => onSheet?.(open), [open]) // eslint-disable-line react-hooks/exhaustive-deps
  // the open sheet's rows, read again after the file changed: swapped in when they come, the old ones shown meanwhile
  useEffect(() => {
    if (!stale.current.has(open)) return
    stale.current.delete(open)
    const id = read.entry.id
    get<ShownRead>(`/api/shown/${id}?sheet=${open}`)
      .then(r => {
        const rows = r.sheets?.[open]?.rows
        if (rows && shownId.current === id) setSheets(ss => ss.map((s, j) => (j === open ? { ...s, rows } : s)))
      })
      .catch(() => {})
  }, [sheets, open, read.entry.id])
  useEffect(() => {
    if (!missing) return
    let live = true
    setLoading(true)
    get<ShownRead>(`/api/shown/${read.entry.id}?sheet=${open}`)
      .then(r => live && setSheets(ss => ss.map((s, j) => (j === open ? { ...s, rows: r.sheets?.[open]?.rows || [] } : s))))
      .catch(() => live && setSheets(ss => ss.map((s, j) => (j === open ? { ...s, rows: [] } : s))))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [missing, open, read.entry.id])
  // the rest of the workbook loads quietly once the open sheet is drawn, so switching sheets is instant
  const allLoaded = sheets.every(s => s.rows)
  useEffect(() => {
    if (missing || allLoaded) return
    let live = true
    const t = setTimeout(async () => {
      for (let i = 0; i < sheets.length && live; i++) {
        if (sheets[i].rows) continue
        try {
          const r = await get<ShownRead>(`/api/shown/${read.entry.id}?sheet=${i}`)
          if (live) setSheets(ss => ss.map((s, j) => (j === i && !s.rows ? { ...s, rows: r.sheets?.[i]?.rows || [] } : s)))
        } catch {
          return
        }
        await new Promise(res => setTimeout(res, 60))
      }
    }, 400)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, allLoaded, read.entry.id])
  // the tab shows as picked at once; the (possibly large) table follows without holding up the click
  const [picked, setPicked] = useState(at)
  useEffect(() => setPicked(at), [at])
  const pick = (i: number) => {
    setPicked(i)
    keepSheet(read.entry.path, sheets[i].name)
    startTransition(() => {
      setAt(i)
      setAll(false)
    })
  }
  const sheet = sheets[open]
  const root = useRef<HTMLDivElement>(null)
  const cells = useSheetCells(read.entry.path, sheet?.name || '')
  const loaded = sheet?.rows
  const drawn = useMemo(() => (all ? loaded || [] : (loaded || []).slice(0, FIRST_ROWS)), [loaded, all])
  const value = cells.picked ? (drawn[cells.picked[0]]?.[cells.picked[1]] ?? '') : ''
  const copied = useCopyCell(root, value)
  if (!sheet) return <p className="text-muted-foreground">This workbook is empty.</p>
  const rows = sheet.rows || []
  return (
    <div ref={root} className="flex h-full min-h-0 flex-col gap-2">
      {sheets.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {sheets.map((s, i) => (
            <button
              key={s.name}
              onClick={() => pick(i)}
              className={cn('h-7 rounded-md px-2.5 text-[13px] text-muted-foreground transition-[background-color,color] duration-150 hover:bg-ink/5 hover:text-foreground', i === picked && 'bg-ink/10 text-foreground')}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      {cells.picked && (
        <div className="sheet-cellbar">
          <span className="sheet-cellbar-at">
            {colName(cells.picked[1])}
            {cells.picked[0] + 1}
          </span>
          <span className="sheet-cellbar-value">{value}</span>
          {copied && <span className="sheet-cellbar-at ml-auto" role="status">Copied</span>}
        </div>
      )}
      <div className="table-scroll min-h-0 flex-1" data-sheet={cells.scope}>
        <style>{cells.css}</style>
        {loading && !sheet.rows && <p className="p-2 text-[13px] text-muted-foreground">Opening {sheet.name}…</p>}
        <SheetTable rows={drawn} cols={sheet.cols} onPick={cells.pick} onResize={cells.resize} onFit={c => cells.fit(c, drawn)} />
      </div>
      {drawn.length < rows.length && (
        <button type="button" className="w-fit text-[12.5px] text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setAll(true)}>
          Show {(rows.length - drawn.length).toLocaleString()} more rows
        </button>
      )}
      {drawn.length === rows.length && sheet.total > rows.length && (
        <p className="text-[12.5px] text-muted-foreground">
          First {rows.length.toLocaleString()} of {sheet.total.toLocaleString()} rows. Open it in Excel for the rest.
        </p>
      )}
    </div>
  )
}

/** A column's letters, as Excel names them: A..Z, AA.. */
function colName(i: number) {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

const OPEN_KEY = 'cockpit.sheet.open'
/** The sheet last picked in a workbook (kept per file, in this window's storage), as Excel opens on the one you left. */
function keptSheet(read: ShownRead): number | null {
  try {
    const name = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}')[read.entry.path]
    const i = (read.sheets || []).findIndex(s => s.name === name)
    return i < 0 ? null : i
  } catch {
    return null
  }
}
function keepSheet(file: string, name: string) {
  try {
    const { [file]: _, ...rest } = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}')
    localStorage.setItem(OPEN_KEY, JSON.stringify(Object.fromEntries([...Object.entries(rest).slice(-199), [file, name]])))
  } catch {}
}

/** Ctrl+C copies the cell picked, if the sheet is where you last clicked and no words are selected. True just after. */
function useCopyCell(root: React.RefObject<HTMLElement | null>, value: string) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    setCopied(false)
    if (!value) return
    let here = true // (picked by a click in it, just now)
    let t = 0
    const down = (e: PointerEvent) => void (here = !!root.current?.contains(e.target as Node))
    const key = (e: KeyboardEvent) => {
      if (!here || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'c') return
      if (getSelection()?.toString() || document.activeElement?.closest('input, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      void copy(value).then(ok => {
        setCopied(ok)
        t = window.setTimeout(() => setCopied(false), 1500)
      })
    }
    addEventListener('pointerdown', down, true)
    addEventListener('keydown', key, true)
    return () => {
      clearTimeout(t)
      removeEventListener('pointerdown', down, true)
      removeEventListener('keydown', key, true)
    }
  }, [root, value])
  return copied
}

const WIDTHS_KEY = 'cockpit.sheet.widths'
const FIT_MAX = 1200
let measurer: CanvasRenderingContext2D | null = null

/**
 * A sheet's column widths (dragged or fitted; kept per file and sheet) and the cell picked to read in full. Both are
 * drawn by a style rule rather than on each cell, so a drag doesn't redraw thousands of cells.
 */
function useSheetCells(file: string, sheetName: string) {
  const key = `${file}|${sheetName}`
  const [widths, setWidths] = useState<Record<number, number>>({})
  const [picked, setPicked] = useState<[number, number] | null>(null)
  useEffect(() => {
    setPicked(null)
    try {
      setWidths(JSON.parse(localStorage.getItem(WIDTHS_KEY) || '{}')[key] || {})
    } catch {
      setWidths({})
    }
  }, [key])
  const save = useCallback(
    (w: Record<number, number>) => {
      try {
        const all = JSON.parse(localStorage.getItem(WIDTHS_KEY) || '{}')
        all[key] = w
        localStorage.setItem(WIDTHS_KEY, JSON.stringify(all))
      } catch {}
    },
    [key],
  )
  const resize = useCallback(
    (c: number, w: number, done: boolean) =>
      setWidths(prev => {
        const next = { ...prev, [c]: Math.max(36, Math.round(w)) }
        if (done) save(next)
        return next
      }),
    [save],
  )
  const fit = useCallback(
    (c: number, rows: string[][]) => {
      measurer ||= document.createElement('canvas').getContext('2d')
      if (!measurer) return
      measurer.font = `12.5px ${getComputedStyle(document.body).fontFamily}`
      let w = measurer.measureText(colName(c)).width
      for (const r of rows) if (r[c]) w = Math.max(w, measurer.measureText(r[c]).width)
      resize(c, Math.min(FIT_MAX, w + 26), true)
    },
    [resize],
  )
  const pick = useCallback((r: number, c: number) => setPicked(p => (p && p[0] === r && p[1] === c ? null : [r, c])), [])
  const scope = useMemo(() => 's' + Math.random().toString(36).slice(2, 8), [])
  // nth-child counts the row-number column first
  const css =
    Object.entries(widths)
      .map(([c, w]) => `[data-sheet=${scope}] tr > :nth-child(${+c + 2}){width:${w}px;min-width:${w}px;max-width:${w}px}`)
      .join('') +
    (picked ? `[data-sheet=${scope}] tbody tr:nth-child(${picked[0] + 1}) > td:nth-child(${picked[1] + 2}){box-shadow:inset 0 0 0 2px var(--color-primary)}` : '')
  return { scope, css, picked, pick, resize, fit }
}

const NUM = /^-?[\d,. ]+%?$/
/**
 * One sheet's cells, drawn again only when the rows themselves change. Column letters on top: drag a column's edge to
 * widen it, double-click the edge to fit its longest value; click a cell to read all of it above the table.
 */
const SheetTable = memo(function SheetTable({
  rows,
  cols,
  onPick,
  onResize,
  onFit,
}: {
  rows: string[][]
  cols: number
  onPick: (r: number, c: number) => void
  onResize: (c: number, w: number, done: boolean) => void
  onFit: (c: number) => void
}) {
  const drag = (e: React.PointerEvent, c: number) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const th = (e.currentTarget as HTMLElement).parentElement!
    const x0 = e.clientX
    const w0 = th.getBoundingClientRect().width
    const move = (ev: PointerEvent) => onResize(c, w0 + ev.clientX - x0, false)
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('col-resizing')
      if (ev.clientX !== x0) onResize(c, w0 + ev.clientX - x0, true)
    }
    document.body.classList.add('col-resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <table
      className="data sheet"
      onClick={e => {
        const td = (e.target as HTMLElement).closest('td')
        const tr = td?.parentElement as HTMLTableRowElement | undefined
        if (!td || !tr || td.cellIndex < 1 || tr.parentElement?.tagName !== 'TBODY') return
        if (window.getSelection()?.toString()) return
        onPick(tr.sectionRowIndex, td.cellIndex - 1)
      }}
    >
      <thead>
        <tr>
          <th className="rownum" />
          {Array.from({ length: cols }, (_, c) => (
            <th key={c} className="colhead">
              {colName(c)}
              <Tip label="Drag to widen. Double-click to fit.">
                <span className="col-grip" onPointerDown={e => drag(e, c)} onDoubleClick={() => onFit(c)} />
              </Tip>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td className="rownum">{i + 1}</td>
            {Array.from({ length: cols }, (_, c) => (
              <td key={c} className={NUM.test(r[c] || '') ? 'num' : ''}>
                {r[c] ?? ''}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
})

function SlidesText({ slides }: { slides: NonNullable<ShownRead['slides']> }) {
  if (!slides.length) return <p className="text-muted-foreground">No slides with text.</p>
  return (
    <div className="grid gap-3">
      {slides.map(s => (
        <section key={s.n} className="rounded-xl bg-ink/[0.035] p-4 shadow-[0_0_0_1px_oklch(1_0_0/0.08)]">
          <div className="mb-1 text-[12px] text-muted-foreground">Slide {s.n}</div>
          {s.lines.length ? (
            <>
              <h3 className="mb-1 text-[16px] font-semibold">{s.lines[0]}</h3>
              {s.lines.slice(1).map((l, i) => (
                <p key={i} className="text-[14px] leading-relaxed text-foreground/85">
                  {l}
                </p>
              ))}
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">(no text)</p>
          )}
        </section>
      ))}
      <p className="text-[12.5px] text-muted-foreground">The text of each slide.</p>
    </div>
  )
}

/**
 * A deck as it looks (its PDF, made by PowerPoint or LibreOffice the first time and kept), with its text a click away.
 * Without either program, or if making it fails, it stays on the text and says why.
 */
function SlidesView({ id, v, slides }: { id: string; v: number; slides: NonNullable<ShownRead['slides']> }) {
  const [mode, setMode] = useState<'slides' | 'text'>('slides')
  const [state, setState] = useState<{ busy?: boolean; ready?: boolean; error?: string }>({ busy: true })
  useEffect(() => {
    let live = true
    setState({ busy: true })
    post(`/api/shown/${id}/slides`, {}).then(
      () => live && setState({ ready: true }),
      (e: Error) => {
        if (!live) return
        setState({ error: e.message })
        setMode('text')
      },
    )
    return () => {
      live = false
    }
  }, [id, v])
  return (
    <div className="slides-view">
      <div className="slides-switch" role="tablist" aria-label="Show the deck">
        {(['slides', 'text'] as const).map(m => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} className={cn(mode === m && 'on')} onClick={() => setMode(m)}>
            {m === 'slides' ? 'Slides' : 'Text'}
          </button>
        ))}
      </div>
      {mode === 'text' ? (
        <div className="min-h-0 flex-1 overflow-auto">
          {state.error && <p className="mb-3 text-[12.5px] text-muted-foreground">{state.error}</p>}
          <SlidesText slides={slides} />
        </div>
      ) : state.ready ? (
        <Near className="frame">
          <BoardFrame className="frame" src={`/api/shown/${id}/slides.pdf?v=${Math.round(v)}#navpanes=0&view=FitH`} title="Slides" />
        </Near>
      ) : state.error ? (
        <p className="text-[13px] text-muted-foreground">{state.error}</p>
      ) : (
        <p className="text-[13px] text-muted-foreground">Making the slides… a few seconds the first time.</p>
      )}
    </div>
  )
}

export function OpenNatively({ what, onOpen, note }: { what: string; onOpen: () => void; note?: string }) {
  return (
    <div className="grid h-full min-h-[160px] place-content-center justify-items-center gap-3 text-center">
      <AppWindow className="size-8 text-muted-foreground" strokeWidth={1.5} />
      <p className="max-w-[340px] text-[14px] text-muted-foreground">{note || `Cockpit can't draw this ${what}.`}</p>
      <Button onClick={onOpen} className="active:scale-[0.96] transition-[scale,background-color] duration-150">
        Open in its own program
      </Button>
    </div>
  )
}

export interface ViewerProps {
  read: ShownRead
  /** In a card: tighter type, frames fill the card. Full screen: reading sizes. */
  compact?: boolean
  /** Passages marked in it, as they are now (the read is kept a while; marks change under it) */
  marks?: ShownEntry['marks']
  onOpenNative: () => void
  onOpenPath?: (entry: ShownEntry) => void
  onReadAgain?: () => void
  /** The sheet of a workbook whose tab is open (from 0), as it is picked: "Chart this" reads it. */
  onSheet?: (at: number) => void
  /** An image finished loading: a card uses it to take the image's shape. */
  onImageLoad?: (img: HTMLImageElement) => void
  /** a video's size known (or an audio player drawn): the card fits it */
  onMediaLoad?: (el: HTMLVideoElement | HTMLAudioElement) => void
  /** a card's video double-clicked: full screen */
  onFullScreen?: () => void
}

/** How a page's Send went (server: sendPage): to a chat Cockpit runs, to a chat listening, waiting for one, or no telling whose. */
type PageSent = { how: 'chat' | 'listening' | 'waiting' | 'unknown'; when?: string; to: string[]; label?: string; line: string }

/** What the page says under its Send button once the board has it. */
async function sentWords(r: PageSent): Promise<string> {
  const who = r.label || 'Claude'
  if (r.how === 'chat') return r.when === 'now' ? `Sent: ${who} is on it.` : `Sent: ${who} gets it as soon as it finishes what it's doing.`
  if (r.how === 'listening') return `Sent to ${r.to.join(', ')}.`
  // nobody to wake: the line to say in that chat, copied when the browser lets it
  let copied = false
  try {
    await navigator.clipboard.writeText(r.line)
    copied = true
  } catch {
    // (no clipboard here: the line is on the page to copy by hand)
  }
  const tell = copied ? 'A line to paste in its chat is copied.' : `To tell it now, say in its chat: "${r.line}"`
  if (r.how === 'unknown') return `Saved. Cockpit doesn't know which chat made this page (it's older than Send). ${tell}`
  return `Saved. ${who} isn't listening right now: it gets this the next time it looks at the board. ${tell}`
}

/** What each page last said, whichever of its frames said it (the card's, full screen's), so a frame opened later starts from it. */
const latestPage = new Map<string, Record<string, unknown>>()
/** Which page each frame's window holds. A page's last save comes as its frame goes (full screen closed just after
 * typing): by then that frame's own listener is gone, so saves are taken here, by one listener that stays. */
const pageWindows = new WeakMap<object, string>()
/** The pages shown here so far: a frame already gone has no window to know it by, so its last save names its page. */
const pageIds = new Set<string>()
/** When each page's latest save was last changed in its frame: an older one coming in late is not kept. */
const latestAt = new Map<string, number>()
let takingSaves = false
function takeSaves() {
  if (takingSaves) return
  takingSaves = true
  addEventListener('message', (m: MessageEvent) => {
    const id = m.source ? pageWindows.get(m.source) : typeof m.data?.id === 'string' && pageIds.has(m.data.id) ? m.data.id : undefined
    if (!id || !m.data || m.data.cockpitPage !== 'save' || !m.data.state || typeof m.data.state !== 'object') return
    const at = Number(m.data.at) || 0
    if (at < (latestAt.get(id) ?? 0)) return
    latestAt.set(id, at)
    latestPage.set(id, m.data.state)
    post(`/api/shown/${id}`, { pageState: m.data.state }).catch(() => {})
    // the same page open in its other frame (the card and full screen): it shows what was just typed there
    dispatchEvent(new CustomEvent('cockpit:page-sync', { detail: { id, state: m.data.state, at, from: m.source } }))
  })
}

/**
 * A page on the board that keeps what's typed in it. The page runs sealed off (no origin of its own); the server puts
 * a small script in it (server/lib/pages.js) that says hello when it's loaded, gets back what was kept, and tells this
 * frame what's in its fields as they change. This frame keeps that with the page's entry (pageState).
 */
function PageFrame({ id, src, title, state }: { id: string; src: string; title: string; state?: Record<string, unknown> }) {
  const frame = useRef<HTMLIFrameElement>(null)
  useFarFrame(frame)
  // the latest: what the page last said (here or in its other frame), else what the entry came with
  const kept = useRef(latestPage.get(id) || state || {})
  const saved = useRef(false)
  // until the page says hello (or its load ends), the frame says it's loading: a page waiting on the web looks blank
  const [loading, setLoading] = useState(true)
  useEffect(() => setLoading(true), [src])
  // another page in the same frame starts clean: the last page's kept fields never go to this one
  useEffect(() => {
    saved.current = false
    kept.current = latestPage.get(id) || state || {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useEffect(() => {
    if (!saved.current) kept.current = latestPage.get(id) || state || {}
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = (m: MessageEvent) => {
      const win = frame.current?.contentWindow
      if (!win || m.source !== win || !m.data || typeof m.data !== 'object') return
      if (m.data.cockpitPage === 'hello') {
        setLoading(false)
        win.postMessage({ cockpitPage: 'state', state: kept.current, id }, '*')
      }
      else if (m.data.cockpitPage === 'save' && m.data.state && typeof m.data.state === 'object') {
        kept.current = m.data.state
        saved.current = true
        // (kept, sent to the server and shown in its other frame by takeSaves)
      }
      // Send on the page: what's in it goes back to the chat that made it; the page says how that went
      else if (m.data.cockpitPage === 'send') {
        if (m.data.state && typeof m.data.state === 'object') {
          kept.current = m.data.state
          saved.current = true
        }
        const say = (text: string) => win.postMessage({ cockpitPage: 'sent', text }, '*')
        post<PageSent>(`/api/shown/${id}/send`, { state: m.data.state })
          .then(async r => say(await sentWords(r)))
          .catch(e => say(`Couldn't send: ${e?.message || e}. Try again.`))
      }
      // a picture pasted in the page: on the board, to the right of the page's card
      else if (m.data.cockpitPage === 'pasteImage' && m.data.file instanceof Blob) {
        const r = frame.current?.getBoundingClientRect()
        const file = m.data.file instanceof File ? m.data.file : new File([m.data.file], 'Pasted picture.png', { type: m.data.file.type || 'image/png' })
        dispatchEvent(new CustomEvent('cockpit:paste-image', { detail: { file, x: r ? r.right + 40 : innerWidth / 2, y: r ? r.top : innerHeight / 2 } }))
      }
      // words selected in the page (pages.js): SelectComment shows its Comment button above them, as on any card
      else if (m.data.cockpitPage === 'selection') {
        const f = frame.current
        if (!f) return
        const r = f.getBoundingClientRect()
        const at = m.data.rect as { left: number; right: number; top: number } | null
        const text = typeof m.data.text === 'string' ? m.data.text : ''
        dispatchEvent(new CustomEvent('cockpit:frame-selection', { detail: { frame: f, quote: text, rect: at && text ? { left: r.left + at.left, right: r.left + at.right, top: r.top + at.top } : null } }))
      }
      // a wheel the page couldn't use (pages.js): it moves the board, as over any card (App.tsx)
      else if (m.data.cockpitPage === 'pan') {
        if (!frame.current?.closest('.react-flow__node')) return
        dispatchEvent(new CustomEvent('cockpit:frame-pan', { detail: { dx: Number(m.data.dx) || 0, dy: Number(m.data.dy) || 0 } }))
      }
      // a zoom over the page (which can't reach the board's own handlers): the board zooms, round the page's middle
      else if (m.data.cockpitPage === 'zoom') {
        // (open full screen, nothing zooms: the window's own zoom is still kept off)
        if (!frame.current?.closest('.react-flow__node')) return
        const r = frame.current.getBoundingClientRect()
        const detail = { deltaY: Number(m.data.deltaY) || 0, key: typeof m.data.key === 'string' ? m.data.key : '', x: r.left + r.width / 2, y: r.top + r.height / 2 }
        dispatchEvent(new CustomEvent('cockpit:frame-zoom', { detail }))
      }
    }
    addEventListener('message', on)
    // Claude filled in some of its boxes (the card's fill): kept here too, so a reload doesn't put the old ones back
    const fill = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; fields: Record<string, unknown> }>).detail
      if (d?.id !== id) return
      const k = kept.current as { fields?: Record<string, unknown> }
      kept.current = { ...k, fields: { ...(k.fields || {}), ...d.fields } }
      frame.current?.contentWindow?.postMessage({ cockpitPage: 'fill', fields: d.fields }, '*')
    }
    addEventListener('cockpit:page-fill', fill)
    const sync = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; state: Record<string, unknown>; at: number; from: Window }>).detail
      const win = frame.current?.contentWindow
      if (d?.id !== id || !win || d.from === win) return
      kept.current = d.state
      saved.current = true
      win.postMessage({ cockpitPage: 'sync', state: d.state, at: d.at }, '*')
    }
    addEventListener('cockpit:page-sync', sync)
    takeSaves()
    pageIds.add(id)
    if (frame.current?.contentWindow) pageWindows.set(frame.current.contentWindow, id)
    return () => {
      removeEventListener('message', on)
      removeEventListener('cockpit:page-fill', fill)
      removeEventListener('cockpit:page-sync', sync)
    }
  }, [id])
  return <iframe ref={frame} className={cn('frame white', loading && 'loading')} src={src} title={title} onLoad={() => setLoading(false)} aria-busy={loading} />
}

/** A picture, fitted to its card. When it is really bigger than shown, a click shows it at actual size, with the spot
 *  clicked still under the pointer (scroll to see the rest), and the next click fits it again. */
function ImageView({ src, alt, onLoad }: { src: string; alt: string; onLoad?: (img: HTMLImageElement) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const [fit, setFit] = useState(true)
  // a picture already at its own size (or near enough that a click would seem to do nothing) has nothing to zoom to
  const [bigger, setBigger] = useState(false)
  const measure = useCallback(() => {
    const i = img.current
    if (i && fit) setBigger(i.clientWidth > 0 && i.naturalWidth > i.clientWidth * 1.05)
  }, [fit])
  useEffect(() => {
    const seen = new ResizeObserver(measure)
    seen.observe(img.current!)
    return () => seen.disconnect()
  }, [measure])
  // the spot clicked: where in the picture (0 to 1), and where in the box
  const spot = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const at = spot.current
    const b = box.current
    const i = img.current
    spot.current = null
    if (fit || !at || !b || !i) return
    b.scrollLeft = at.fx * i.offsetWidth - at.x
    b.scrollTop = at.fy * i.offsetHeight - at.y
  }, [fit])
  const click = (ev: React.MouseEvent) => {
    if (fit && !bigger) return
    const b = box.current!.getBoundingClientRect()
    const i = img.current!.getBoundingClientRect()
    const scale = b.width / box.current!.offsetWidth || 1 // (the board's own zoom)
    const part = (v: number) => Math.min(1, Math.max(0, v))
    spot.current = { fx: part((ev.clientX - i.left) / i.width), fy: part((ev.clientY - i.top) / i.height), x: (ev.clientX - b.left) / scale, y: (ev.clientY - b.top) / scale }
    setFit(!fit)
  }
  return (
    <Tip label={!fit ? 'Fit' : bigger ? 'Actual size' : undefined}>
      <div ref={box} className={cn('image-view', fit && 'fit', fit && bigger && 'bigger')} onClick={click}>
        <img
          ref={img}
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={ev => {
            onLoad?.(ev.currentTarget)
            measure()
          }}
        />
      </div>
    </Tip>
  )
}

/** How much of a video's bottom edge is its controls (a double-click there is on a button or the timeline). */
const CONTROLS = 64

/** A video. On a card, a double-click opens it full screen (the Mac app's window did nothing on one, and other browsers
 *  made the video alone fill the screen). Full screen, it carries on from where its card was, which stops, so one video
 *  is never playing twice; closed, the card is where you got to. */
function VideoView({ src, compact, onLoad, onFullScreen }: { src: string; compact?: boolean; onLoad?: (el: HTMLVideoElement) => void; onFullScreen?: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  useMediaPlace(video, src)
  useEffect(() => {
    const v = video.current
    if (compact || !v) return
    const card = [...document.querySelectorAll<HTMLVideoElement>('.react-flow video')].find(x => x.getAttribute('src')?.split('?')[0] === src.split('?')[0])
    if (!card) return
    const playing = !card.paused && !card.ended
    card.pause()
    // (Chrome plays or pauses a clicked video 0.3 s later, so the first click of the double-click would start it again)
    const stay = () => card.pause()
    card.addEventListener('play', stay)
    const start = () => {
      if (!card.ended && card.readyState >= 1) v.currentTime = card.currentTime
      if (playing) v.play().catch(() => {})
    }
    if (v.readyState >= 1) start()
    else v.addEventListener('loadedmetadata', start, { once: true })
    return () => {
      v.removeEventListener('loadedmetadata', start)
      card.removeEventListener('play', stay)
      if (v.readyState >= 1) card.currentTime = v.currentTime
    }
  }, [src, compact])
  const wasPaused = useRef(true)
  /** On the picture, not on its controls. */
  const opens = (ev: React.MouseEvent<HTMLVideoElement>) => {
    if (!compact || !onFullScreen) return false
    const r = ev.currentTarget.getBoundingClientRect()
    const zoom = r.width / ev.currentTarget.offsetWidth || 1 // (the board's own)
    return r.bottom - ev.clientY >= CONTROLS * zoom
  }
  return (
    <div className="media-view">
      <video
        ref={video}
        className="media"
        src={src}
        controls
        preload="metadata"
        onLoadedMetadata={ev => onLoad?.(ev.currentTarget)}
        // (on their way down: Chrome's own controls would take the second click, and fill the screen with the video alone.
        // The first one played or paused it: put back as it was)
        onClickCapture={ev => {
          if (!opens(ev)) return
          const v = ev.currentTarget
          if (ev.detail === 1) wasPaused.current = v.paused
          if (ev.detail !== 2) return
          ev.preventDefault()
          ev.stopPropagation()
          if (wasPaused.current) v.pause()
          else v.play().catch(() => {})
        }}
        onDoubleClickCapture={ev => {
          if (!opens(ev)) return
          ev.preventDefault()
          ev.stopPropagation()
          onFullScreen!()
        }}
        onKeyDown={ev => {
          // clicked, it has the arrows: 5 seconds back or on (the Mac app's window has no keys of its own for it)
          if (compact || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return
          ev.preventDefault()
          const v = ev.currentTarget
          v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + (ev.key === 'ArrowRight' ? 5 : -5)))
        }}
      />
    </div>
  )
}

function AudioView({ src, onLoad }: { src: string; onLoad?: (el: HTMLMediaElement) => void }) {
  const audio = useRef<HTMLAudioElement>(null)
  useMediaPlace(audio, src)
  return (
    <div className="media-view is-audio">
      <audio ref={audio} className="media" src={src} controls preload="metadata" onLoadedMetadata={ev => onLoad?.(ev.currentTarget)} />
    </div>
  )
}

export function Viewer({ read, compact, marks: liveMarks, onOpenNative, onOpenPath, onReadAgain, onImageLoad, onMediaLoad, onFullScreen, onSheet }: ViewerProps) {
  const e = read.entry
  const text = read.text ?? ''
  // a tour pointing into this PDF: drawn by pdf.js for the stop, as a marked one is
  const toured = useDrawsPdf(e.id)
  const fileUrl = e.path ? `/api/shown/${e.id}/files/${encodeURIComponent(basename(e.path))}?v=${Math.round(read.mtime)}` : ''
  const resolveAsset = useCallback((href: string) => `/api/shown/${e.id}/files/${href.split('/').map(encodeURIComponent).join('/')}`, [e.id])
  const onLocalLink = useCallback(
    async (href: string) => {
      if (e.kind !== 'file') return
      const rel = decodeURIComponent(href.split('#')[0].split('?')[0])
      if (!rel) return
      try {
        onOpenPath?.(await post<ShownEntry>('/api/shown', { path: joinPath(e.path, rel) }))
      } catch {
        // a link to nothing
      }
    },
    [e, onOpenPath],
  )

  if (!read.exists) return <p className="text-muted-foreground">The file is no longer at {e.path}.</p>
  if (read.previewError) return <OpenNatively what="file" note={read.previewError} onOpen={onOpenNative} />
  const md = cn(compact && 'md-compact')

  switch (e.format) {
    case 'article':
      return (
        <Marked id={e.id} marks={liveMarks ?? e.marks} compact={compact}>
          <SafeHtml html={text} className={cn('article', md)} />
        </Marked>
      )
    case 'link':
      return (
        <div className="grid gap-3">
          <p className="text-muted-foreground">
            {e.readingAt && !e.readError && Date.now() - Date.parse(e.readingAt) < 120_000
              ? 'Still getting the page… it shows here in a moment.'
              : e.readError || 'This page could not be read here.'}
          </p>
          <div className="flex gap-2">
            <Button asChild>
              <a href={e.url} target="_blank" rel="noopener noreferrer">
                Open in the browser
              </a>
            </Button>
            {onReadAgain && (
              <Button variant="ghost" onClick={onReadAgain}>
                Try again
              </Button>
            )}
          </div>
        </div>
      )
    case 'docx':
      return (
        <Marked id={e.id} marks={liveMarks ?? e.marks} compact={compact}>
          <SafeHtml html={read.html || ''} className={cn('docx', md)} />
        </Marked>
      )
    case 'sheet':
      return <SheetView read={read} onSheet={onSheet} />
    case 'slides':
      return <SlidesView id={e.id} v={read.mtime || 0} slides={read.slides || []} />
    case 'compare':
      return <CompareView before={text} after={read.text2 ?? ''} leftName={basename(e.path)} rightName={basename(e.path2 || '')} />
    case 'markdown':
      return (
        <Marked id={e.id} marks={liveMarks ?? e.marks} compact={compact}>
          <Markdown text={text} className={md} resolveAsset={e.kind === 'file' ? resolveAsset : undefined} onLocalLink={onLocalLink} />
        </Marked>
      )
    case 'mermaid':
      return <Markdown text={'```mermaid\n' + text + '\n```'} className={md} />
    case 'code':
      return (
        <Marked id={e.id} marks={liveMarks ?? e.marks} compact={compact}>
          <CodeView text={text} language={e.language} />
        </Marked>
      )
    case 'text':
      return (
        <Marked id={e.id} marks={liveMarks ?? e.marks} compact={compact}>
          <CodeView text={text} language="plaintext" />
        </Marked>
      )
    case 'json':
      return <JsonView text={text} />
    case 'csv':
      return (
        <Marked id={e.id} marks={liveMarks ?? e.marks} compact={compact}>
          <CsvView text={text} path={e.path} />
        </Marked>
      )
    case 'diff':
      return (
        <Marked id={e.id} marks={liveMarks ?? e.marks} compact={compact}>
          <DiffView text={text} />
        </Marked>
      )
    case 'image':
      return (
        <ImageView src={fileUrl} alt={e.title} onLoad={onImageLoad} />
      )
    case 'pdf': {
      // marked by Claude: drawn by pdf.js, its words found and lit up; else the browser's own viewer
      const marks = liveMarks ?? e.marks
      if (marks?.length)
        return (
          <Marked id={e.id} marks={marks} compact={compact}>
            <PdfView url={fileUrl} />
          </Marked>
        )
      if (toured) return <PdfView url={fileUrl} />
      return (
        <Near className="frame">
          <BoardFrame className="frame" src={fileUrl} title={e.title} />
        </Near>
      )
    }
    case 'html':
      // sandboxed by the server's CSP header: scripts run, Cockpit stays out of reach; what's typed is kept
      return (
        <Near className="frame white">
          <PageFrame id={e.id} src={fileUrl} title={e.title} state={e.pageState} />
        </Near>
      )
    case 'video':
      return <VideoView src={fileUrl} compact={compact} onLoad={onMediaLoad} onFullScreen={onFullScreen} />
    case 'audio':
      return <AudioView src={fileUrl} onLoad={onMediaLoad} />
    default:
      return <OpenNatively what="kind of file" onOpen={onOpenNative} />
  }
}

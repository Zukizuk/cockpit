// A card's contents, full screen: each kind drawn to be read on a phone.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createTwoFilesPatch } from 'diff'
import { Check, CircleSlash, Copy, ExternalLink, EyeOff, MonitorUp, Play, Square, WifiOff, X } from 'lucide-react'
import { Markdown, mermaidSvg } from '../src/components/Markdown'
import { PdfView } from '../src/components/PdfView'
import { SafeHtml } from '../src/components/SafeHtml'
import { CodeView, DiffView, JsonView, guessDelimiter, parseCsv } from '../src/components/Views'
import { ChartFace } from '../src/lib/chart'
import { display } from '../src/lib/tableFormat'
import { cn } from '../src/lib/utils'
import { Thumb, kindOf, useChart, type TableBody } from './Faces'
import { Grid } from './Grid'
import { Laid, laidOut } from './Laid'
import { PageView, type PageLook } from './PageView'
import { Passages } from './Passages'
import type { Row } from './rows'
import { say } from './toast'
import { WHY, useAssets, usePiece, type PhoneCard } from './store'
import { Zoom } from './Zoom'
import './clean'

export type ViewProps = {
  row: Row
  /** This is the card being looked at (the ones either side are ready, out of sight). */
  here: boolean
  /** Shows what's hidden on the board. */
  onBare: () => void
  /** A finger going sideways over something that keeps its own touches (an agent's page). */
  onSwipe: (dx: number, ms?: number) => void
  onLook: (id: string, look: PageLook | null) => void
  /** Opens other cards of this board over this one. */
  onOpen: (ids: string[], at: number) => void
  find: (id: string) => Row | undefined
}

// ---- what every kind is laid in --------------------------------------------------------------------------------------

function Caption({ text, strip = false }: { text?: string; strip?: boolean }) {
  const [all, setAll] = useState(false)
  if (!text) return null
  if (!strip) return <Markdown text={text} className="cap" onBoard />
  return (
    <div className={cn('cap-strip', all && 'is-all')} onClick={() => setAll(!all)}>
      <Markdown text={text} onBoard />
    </div>
  )
}

/** Text and the like: it scrolls, the caption over it. */
function Read({ c, className, children, scroller }: { c: PhoneCard; className?: string; children: ReactNode; scroller?: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={scroller} className="leaf-scroll">
      <div className={cn('leaf-in', className)}>
        <Caption text={c.cap} />
        {children}
      </div>
    </div>
  )
}
/** What fills the screen: the caption in a strip under it. */
const Stage = ({ c, children }: { c: PhoneCard; children: ReactNode }) => (
  <div className="leaf-stage">
    <div className="stage">{children}</div>
    <Caption text={c.cap} strip />
  </div>
)
function Sorry({ icon: Icon = CircleSlash, children }: { icon?: typeof CircleSlash; children: ReactNode }) {
  return (
    <div className="sorry">
      <Icon strokeWidth={1.5} />
      <p>{children}</p>
    </div>
  )
}
/** Whether the card was taken off the board while it was open. */
const Left = createContext(false)
/** A piece that isn't here: still coming, or why not. */
function Wait({ error }: { error?: string }) {
  const left = useContext(Left)
  if (!error) return <div className="wait" aria-label="Opening" />
  return <Sorry icon={error === 'away' ? WifiOff : CircleSlash}>{error === 'gone' && left ? 'This is no longer on the board.' : WHY[error]}</Sorry>
}

const elsewhere = () => say('That one is on your computer')

// ---- documents ------------------------------------------------------------------------------------------------------

function Text({ c, here, className, breaks }: { c: PhoneCard; here: boolean; className?: string; breaks?: boolean }) {
  const { value, error } = usePiece<string>('text', c.body)
  const find = useAssets(c.assets)
  // (the words at once; its pictures as soon as they're here)
  const asset = useCallback((href: string) => (find ? find(href) : null), [find])
  const scroller = useRef<HTMLDivElement>(null)
  if (value === undefined) return <Wait error={error} />
  return (
    <div className={cn('leaf-fill', className)}>
      <Read c={c} scroller={scroller}>
        <Passages marks={c.marks} scroller={scroller} here={here}>
          {value.trim() ? <Markdown text={value} resolveAsset={asset} breaks={breaks} onLocalLink={elsewhere} onNoteLink={elsewhere} /> : <p className="quiet">Nothing written yet.</p>}
        </Passages>
        {c.cut && <p className="quiet">Only its start is here: it's a very long file.</p>}
      </Read>
    </div>
  )
}

function Html({ c, here, kind }: { c: PhoneCard; here: boolean; kind: string }) {
  const { value, error } = usePiece<string>('text', c.body)
  const scroller = useRef<HTMLDivElement>(null)
  if (value === undefined) return <Wait error={error} />
  return (
    <Read c={c} scroller={scroller}>
      {kind === 'article' && (
        <header className="article-head">
          <p>{[c.site, c.byline].filter(Boolean).join(' · ')}</p>
          <h1>{c.title}</h1>
        </header>
      )}
      <Passages marks={c.marks} scroller={scroller} here={here}>
        <SafeHtml html={value} className={kind} />
      </Passages>
    </Read>
  )
}

/** Text that isn't prose: code, data, changes. */
function Raw({ c, here }: { c: PhoneCard; here: boolean }) {
  const { value, error } = usePiece<string>('text', c.body)
  const scroller = useRef<HTMLDivElement>(null)
  const csv = useMemo(() => (c.fmt === 'csv' && value !== undefined ? parseCsv(value, guessDelimiter(value, c.title)) : null), [c.fmt, c.title, value])
  if (value === undefined) return <Wait error={error} />
  return (
    <Read c={c} scroller={scroller} className={csv ? 'is-grid' : 'is-raw'}>
      <Passages marks={c.marks} scroller={scroller} here={here}>
        {csv ? <Grid rows={csv.rows} /> : c.fmt === 'json' ? <JsonView text={value} /> : c.fmt === 'diff' ? <DiffView text={value} /> : <CodeView text={value} language={c.fmt === 'text' ? 'plaintext' : c.lang} />}
      </Passages>
      {(c.cut || csv?.more) && <p className="quiet">Only its start is here: it's a very long file.</p>}
    </Read>
  )
}

function Compare({ c }: { c: PhoneCard }) {
  const { value, error } = usePiece<{ left: string; right: string; names: string[] }>('json', c.body)
  const patch = useMemo(() => value && createTwoFilesPatch(value.names[0], value.names[1], value.left, value.right, '', '', { context: 3 }), [value])
  if (!value || patch === undefined) return <Wait error={error} />
  return (
    <Read c={c} className="is-raw">
      <p className="quiet">
        {value.names[0]} → {value.names[1]}
      </p>
      {/@@/.test(patch) ? <DiffView text={patch} /> : <p>They are the same.</p>}
    </Read>
  )
}

/** How much closer the whole page is being looked at (two fingers, the phone's own way). */
export function useClose() {
  const [k, setK] = useState(1)
  useEffect(() => {
    const v = visualViewport
    if (!v) return
    let t = 0
    const on = () => {
      clearTimeout(t)
      // (in halves, once the fingers are off: a page is drawn again at each)
      t = window.setTimeout(() => setK(Math.min(3, Math.max(1, Math.round(v.scale * 2) / 2))), 250)
    }
    v.addEventListener('resize', on)
    return () => {
      clearTimeout(t)
      v.removeEventListener('resize', on)
    }
  }, [])
  return k
}

function Pdf({ c, piece, here }: { c: PhoneCard; piece: string; here: boolean }) {
  const { value: url, error } = usePiece<string>('url', piece, 'application/pdf')
  const scroller = useRef<HTMLDivElement>(null)
  const sharp = useClose()
  if (!url) return <Wait error={error} />
  return (
    <Read c={c} scroller={scroller} className="is-pdf">
      <Passages marks={c.marks} scroller={scroller} here={here}>
        <PdfView url={url} lean allWords={!!c.marks} sharp={here ? sharp : 1} />
      </Passages>
    </Read>
  )
}

/** A deck: its slides as they look, when the computer has made them; else the words on each. */
function Slides({ c, here }: { c: PhoneCard; here: boolean }) {
  const { value, error } = usePiece<{ slides: { n: number; lines: string[] }[] }>('json', c.pdf ? undefined : c.body)
  if (c.pdf) return <Pdf c={c} piece={c.pdf} here={here} />
  if (!value) return <Wait error={error} />
  return (
    <Read c={c}>
      <p className="quiet">The words on each slide. Open it once on your computer and its slides show here as they look.</p>
      {value.slides.map(s => (
        <section key={s.n} className="slide-words">
          <small>Slide {s.n}</small>
          {s.lines.length ? s.lines.map((l, i) => (i ? <p key={i}>{l}</p> : <h3 key={i}>{l}</h3>)) : <p className="quiet">No words on it.</p>}
        </section>
      ))}
    </Read>
  )
}

function Workbook({ c }: { c: PhoneCard }) {
  const { value, error } = usePiece<{ sheets: { name: string; total: number; cols: number; rows: string[][] }[]; more: number }>('json', c.body)
  const [at, setAt] = useState(0)
  if (!value) return <Wait error={error} />
  const sheet = value.sheets[Math.min(at, value.sheets.length - 1)]
  if (!sheet) return <Sorry>This workbook is empty.</Sorry>
  return (
    <Read c={c} className="is-grid">
      {value.sheets.length > 1 && (
        <div className="tabs" role="tablist" aria-label="Sheets">
          {value.sheets.map((s, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      {sheet.rows.length ? <Grid key={sheet.name} rows={sheet.rows} plain /> : <p className="quiet">This sheet is empty.</p>}
      {sheet.total > sheet.rows.length && (
        <p className="quiet">
          The first {sheet.rows.length.toLocaleString()} of {sheet.total.toLocaleString()} rows.
        </p>
      )}
      {value.more > 0 && <p className="quiet">{value.more} more sheets are on your computer.</p>}
    </Read>
  )
}

// ---- what fills the screen ------------------------------------------------------------------------------------------

function Page({ c, onSwipe, onLook }: { c: PhoneCard } & Pick<ViewProps, 'onSwipe' | 'onLook'>) {
  const { value: html, error } = usePiece<string>('text', c.body)
  const { value: state, error: lost } = usePiece<object>('json', c.state)
  if (html === undefined || (c.state && !state && !lost)) return <Wait error={error} />
  return (
    <Stage c={c}>
      <PageView id={c.id} html={html} title={c.title} state={state} boardWide={c.w ?? 1100} onSwipe={onSwipe} onLook={onLook} />
    </Stage>
  )
}

function Picture({ c }: { c: PhoneCard }) {
  const { value: src, error } = usePiece<string>('url', c.blob ?? c.pic, c.blob ? c.mime : undefined)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [broken, setBroken] = useState(false)
  if (!src) return <Wait error={error} />
  if (broken) return <Sorry>This picture can't be shown here.</Sorry>
  const img = <img src={src} alt={c.title} draggable={false} onError={() => setBroken(true)} onLoad={e => !size && setSize({ w: e.currentTarget.naturalWidth || 800, h: e.currentTarget.naturalHeight || 600 })} />
  return (
    <Stage c={c}>
      {size ? (
        <Zoom w={size.w} h={size.h} wide={size.h > size.w * 2.4} most={1.5} label={c.title} className="is-picture">
          {img}
        </Zoom>
      ) : (
        <div className="measuring">{img}</div>
      )}
    </Stage>
  )
}

function Mermaid({ c }: { c: PhoneCard }) {
  const { value: text, error } = usePiece<string>('text', c.body)
  const [drawn, setDrawn] = useState<{ svg: string; w: number; h: number } | null | 'bad'>(null)
  useEffect(() => {
    if (text === undefined) return
    let here = true
    mermaidSvg(text).then(
      svg => {
        const box = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)
        if (here) setDrawn({ svg, w: Number(box?.[3]) || 800, h: Number(box?.[4]) || 600 })
      },
      () => here && setDrawn('bad'),
    )
    return () => void (here = false)
  }, [text])
  if (text === undefined || !drawn) return <Wait error={error} />
  // (its text has an error: shown as text, as on the board)
  if (drawn === 'bad') return <Read c={c} className="is-raw"><CodeView text={text} language="plaintext" /></Read>
  return (
    <Stage c={c}>
      <Zoom w={drawn.w} h={drawn.h} most={1.6} label={c.title} className="is-mermaid">
        <div dangerouslySetInnerHTML={{ __html: drawn.svg }} />
      </Zoom>
    </Stage>
  )
}

function Diagram({ row }: { row: Row }) {
  const layout = useMemo(() => laidOut(row.all!), [row])
  return (
    <Stage c={row.card}>
      <Zoom w={layout.w} h={layout.h} most={1.3} label={row.title}>
        <Laid layout={layout} links={row.links ?? []} />
      </Zoom>
    </Stage>
  )
}

function Media({ c, here }: { c: PhoneCard; here: boolean }) {
  const { value: src, error } = usePiece<string>('url', c.blob, c.mime)
  const el = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  useEffect(() => {
    if (!here) el.current?.pause()
  }, [here])
  if (!src) return <Wait error={error} />
  return (
    <Stage c={c}>
      <div className="player">{c.fmt === 'video' ? <video ref={el} src={src} controls playsInline preload="metadata" /> : <audio ref={el} src={src} controls preload="metadata" />}</div>
    </Stage>
  )
}

// ---- the board's own cards ------------------------------------------------------------------------------------------

function TableCard({ c }: { c: PhoneCard }) {
  const { value, error } = usePiece<TableBody>('json', c.body)
  if (!value) return <Wait error={error} />
  return (
    <Read c={c} className="is-grid">
      <Grid rows={value.rows} meta={value.meta} />
    </Read>
  )
}

function ChartCard({ c }: { c: PhoneCard }) {
  const { chart, kind, error } = useChart(c)
  const plot = useRef<HTMLDivElement>(null)
  const numbers = useMemo(() => chart && [['', ...chart.series.map(s => s.name)], ...chart.labels.map((l, i) => [display(l, chart.labelSet).text, ...chart.series.map(s => (s.values[i] === null ? '' : display(String(s.values[i]), s.set).text))])], [chart])
  if (chart === undefined) return <Wait error={error} />
  if (!chart || !numbers) return <Sorry>There is nothing to draw yet: its table has no numbers here.</Sorry>
  return (
    <Read c={c} className="is-raw">
      <div className={cn('chart-view', kind === 'pie' && 'is-pie')}>
        <ChartFace chart={chart} kind={kind} values={!!c.values} title={c.title} plot={plot} />
      </div>
      <h2 className="under">Its numbers</h2>
      <Grid rows={numbers} />
    </Read>
  )
}

function Draft({ c }: { c: PhoneCard }) {
  const { value: d, error } = usePiece<{ kind: string; to: string; subject: string; body: string }>('json', c.body)
  if (!d) return <Wait error={error} />
  const copy = () => navigator.clipboard.writeText(d.body).then(() => say('Copied'), () => say("It couldn't be copied"))
  return (
    <Read c={c}>
      <dl className="draft-to">
        {d.to && (
          <div>
            <dt>To</dt>
            <dd>{d.to}</dd>
          </div>
        )}
        {d.subject && (
          <div>
            <dt>Subject</dt>
            <dd>{d.subject}</dd>
          </div>
        )}
      </dl>
      <p className="draft-words">{d.body}</p>
      <button type="button" className="wide-btn" onClick={copy}>
        <Copy strokeWidth={1.75} /> Copy the message
      </button>
    </Read>
  )
}

type StudyCard = { q: string; a: string; choices?: string[]; hint?: string; why?: string }
/** One question at a time; nothing of how it went is kept. */
function Study({ c }: { c: PhoneCard }) {
  const { value, error } = usePiece<{ cards: StudyCard[] }>('json', c.body)
  const [asked, setAt] = useState(0)
  const [shown, setShown] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [hint, setHint] = useState(false)
  if (!value) return <Wait error={error} />
  // (cards can go from it on the computer while it's open here)
  const at = Math.min(asked, value.cards.length - 1)
  const card = value.cards[at]
  if (!card) return <Sorry>There are no cards in this deck yet.</Sorry>
  const go = (to: number) => {
    setAt(to)
    setShown(false)
    setPicked(null)
    setHint(false)
  }
  const quiz = !!card.choices?.length
  const done = quiz ? picked !== null : shown
  return (
    <Read c={c} className="quiz">
      <p className="quiet">
        {at + 1} of {value.cards.length}
      </p>
      <Markdown text={card.q} className="quiz-q" />
      {card.hint && !done && (hint ? <p className="quiet">{card.hint}</p> : <button type="button" className="link-btn" onClick={() => setHint(true)}>Show a hint</button>)}
      {quiz ? (
        <div className="quiz-choices">
          {card.choices!.map(x => {
            const right = x === card.a
            return (
              <button key={x} type="button" disabled={picked !== null} className={cn(picked !== null && right && 'is-right', picked === x && !right && 'is-wrong')} onClick={() => setPicked(x)}>
                <span>{x}</span>
                {picked !== null && right && <Check strokeWidth={2.25} aria-label="Right" />}
                {picked === x && !right && <X strokeWidth={2.25} aria-label="Not this one" />}
              </button>
            )
          })}
        </div>
      ) : shown ? (
        <Markdown text={card.a} className="quiz-a" />
      ) : (
        <button type="button" className="wide-btn" onClick={() => setShown(true)}>
          Show the answer
        </button>
      )}
      {done && card.why && <Markdown text={card.why} className="quiz-why" />}
      <nav className="two">
        <button type="button" className="wide-btn" disabled={at === 0} onClick={() => go(at - 1)}>
          Back
        </button>
        <button type="button" className="wide-btn" disabled={at === value.cards.length - 1} onClick={() => go(at + 1)}>
          Next
        </button>
      </nav>
    </Read>
  )
}

/** Something written to be heard: read here, or aloud in the phone's own voice. */
function Listen({ c, here }: { c: PhoneCard; here: boolean }) {
  const { value, error } = usePiece<{ parts: { title?: string; say: string }[] }>('json', c.body)
  const [now, setNow] = useState<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const voice = typeof speechSynthesis !== 'undefined'
  useEffect(() => {
    if (!here) setNow(null)
  }, [here])
  useEffect(() => {
    if (now === null || !value || !voice) return
    const part = value.parts[now]
    // (said a sentence at a time: a long one stops half way on some phones)
    const lines = [part.title, ...(part.say.match(/[^.!?\n]+[.!?]*\s*/g) ?? [part.say])].filter((l): l is string => !!l?.trim())
    let stopped = false
    const next = (i: number) => {
      if (stopped) return
      if (i >= lines.length) return setNow(now + 1 < value.parts.length ? now + 1 : null)
      const u = new SpeechSynthesisUtterance(lines[i].replace(/[*_`#]/g, ''))
      u.onend = () => next(i + 1)
      u.onerror = () => !stopped && setNow(null)
      speechSynthesis.speak(u)
    }
    speechSynthesis.cancel()
    next(0)
    list.current?.children[now]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return () => {
      stopped = true
      speechSynthesis.cancel()
    }
  }, [now, value, voice])
  if (!value) return <Wait error={error} />
  return (
    <Read c={c}>
      {voice && (
        <button type="button" className="wide-btn is-main" onClick={() => setNow(now === null ? 0 : null)}>
          {now === null ? <Play strokeWidth={1.75} /> : <Square strokeWidth={1.75} />}
          {now === null ? 'Read it aloud' : 'Stop'}
        </button>
      )}
      <div ref={list} className="listen">
        {value.parts.map((p, i) => (
          <section key={i} className={cn(now === i && 'is-now')} onClick={voice ? () => setNow(i) : undefined}>
            {p.title && <h3>{p.title}</h3>}
            <Markdown text={p.say} breaks />
          </section>
        ))}
      </div>
    </Read>
  )
}

/** A tour of the board: what is said at each stop, and its cards to open. */
function Tour({ c, find, onOpen }: { c: PhoneCard } & Pick<ViewProps, 'find' | 'onOpen'>) {
  return (
    <Read c={c}>
      <ol className="tour">
        {(c.stops ?? []).map((s, i) => {
          const rows = s.cards.map(find).filter((r): r is Row => !!r)
          return (
            <li key={i}>
              {s.label && <h3>{s.label}</h3>}
              <Markdown text={s.say} breaks />
              {[...new Map(rows.map(r => [r.id, r])).values()].map((r, j, all) => (
                <button key={r.id} type="button" className="stop-card" onClick={() => onOpen(all.map(x => x.id), j)}>
                  <Thumb row={r} />
                  <span>
                    <b>{r.title}</b>
                    <small>{kindOf(r.card, !!r.all)}</small>
                  </span>
                </button>
              ))}
            </li>
          )
        })}
      </ol>
    </Read>
  )
}

function Link({ c }: { c: PhoneCard }) {
  return (
    <Read c={c} className="link-view">
      {c.site && <p className="quiet">{c.site}</p>}
      <h2>{c.title}</h2>
      {c.say && <p>{c.say}</p>}
      <a className="wide-btn is-main" href={c.url} target="_blank" rel="noopener noreferrer">
        <ExternalLink strokeWidth={1.75} /> Open the page
      </a>
    </Read>
  )
}

// ---- which one ------------------------------------------------------------------------------------------------------

const size = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)

export const View = (p: ViewProps) => (
  <Left.Provider value={!!p.row.left}>
    <Contents {...p} />
  </Left.Provider>
)
function Contents(p: ViewProps) {
  const { row, here } = p
  const c = row.card
  if (row.all) return <Diagram row={row} />
  if (c.veiled)
    return (
      <div className="sorry">
        <EyeOff strokeWidth={1.5} />
        <p>Hidden on your board.</p>
        <button type="button" className="wide-btn" onClick={p.onBare}>
          Show it
        </button>
      </div>
    )
  if (c.gone) return <Sorry>Its file is gone from your computer.</Sorry>
  if (c.cant) return <Sorry>{c.cant}</Sorry>
  if (c.big && !c.blob) return <Sorry icon={MonitorUp}>At {size(c.big)} it's too big to send. It opens on your computer.</Sorry>
  switch (c.t) {
    case 'note':
      return <Text c={c} here={here} breaks={c.kind === 'sticky'} className={c.kind === 'sticky' ? cn('is-paper', `paper-${c.color ?? 'ink'}`) : undefined} />
    case 'table':
      return <TableCard c={c} />
    case 'chart':
      return <ChartCard c={c} />
    case 'draft':
      return <Draft c={c} />
    case 'study':
      return <Study c={c} />
    case 'listen':
      return <Listen c={c} here={here} />
    case 'tour':
      return <Tour c={c} find={p.find} onOpen={p.onOpen} />
  }
  switch (c.fmt) {
    case 'html':
      return <Page c={c} onSwipe={p.onSwipe} onLook={p.onLook} />
    case 'image':
      return <Picture c={c} />
    case 'pdf':
      return c.blob ? <Pdf c={c} piece={c.blob} here={here} /> : <Sorry>This PDF can't be shown here.</Sorry>
    case 'slides':
      return <Slides c={c} here={here} />
    case 'video':
    case 'audio':
      return <Media c={c} here={here} />
    case 'docx':
      return <Html c={c} here={here} kind="docx" />
    case 'article':
      return <Html c={c} here={here} kind="article" />
    case 'sheet':
      return <Workbook c={c} />
    case 'compare':
      return <Compare c={c} />
    case 'markdown':
      return <Text c={c} here={here} />
    case 'mermaid':
      return <Mermaid c={c} />
    case 'link':
      return <Link c={c} />
    case 'code':
    case 'text':
    case 'json':
    case 'csv':
    case 'diff':
      return <Raw c={c} here={here} />
  }
  return <Sorry>This kind of card opens on your computer.</Sorry>
}

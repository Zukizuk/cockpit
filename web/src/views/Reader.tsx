// Full screen for one card, or two side by side to compare: the board stays behind, blurred, and Esc brings it back.
// Side by side, each half is the same page as one card full screen (its own bar, its own scrolling, notes still
// editable), with a divider to drag, scrolling together on request, and the differences between the two as text.
import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, useStore } from '@xyflow/react'
import { Archive, ArrowLeftRight, BookOpen, BookOpenText, ChevronLeft, ChevronRight, Code2, Columns2, Copy, Diff, ExternalLink, Link2, MessageSquare, MoreVertical, NotebookPen, Pencil, Pin, RefreshCw, Search, SquareSplitHorizontal, Star, X } from 'lucide-react'
import { editorLabel, get, keepRead, lastRead, openOutside, post, track, type ShownRead } from '../api'
import { ago, emit, useEvent } from '../lib'
import { boxOf, inSection, opensFull, sectionOf, spaceOf, useBoard, type CardNode, type Expanded, type Shown } from '../board'
import { readingOrder } from '../layout'
import { hasKeys } from '../layers'
import { memoNodes } from '../flowMemo'
import { useItemActions } from '../cards/ItemCard'
import { CardComments } from '../cards/CardComments'
import { agentAndSpaceActions, IconButton, inGroups, type CardAction } from '../cards/CardShell'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { NotePane, noteKind, noteTitle, useNote, type NoteMode } from '../components/NotePane'
import { dayOf, todayPage, useJournalSync } from '../journal'
import { Viewer, basename, placeOf } from '../components/Viewer'
import { iconFor, kindLabel } from '../lib/kinds'
import { CompareView } from '../components/Compare'
import { FindInPage } from '../components/FindInPage'
import { takeOpenAt } from '../lib/openAt'
import { useWalk } from '../marks'
import { useTourRun } from '../tour'
import { isPath, isUrl, unquote } from './paste'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from '@/components/ui/command'
import { cn } from '@/lib/utils'
import { useSurface } from '../useSurface'
import { useReadingPlace } from '../lib/readingPlace'
import { Tip } from '../components/Tip'

/** What this page is to the full screen around it: one of two sides, or the only one. */
type SideCtl = { close: () => void; replace: (t: Shown) => void; compare?: () => void; /** come to with the arrows, not opened: a note leaves them the keys until it's clicked */ stepped?: boolean }
const SideContext = createContext<SideCtl | null>(null)
const same = (a: Shown, b: Shown) => a.type === b.type && a.ref === b.ref

// a version picked in Compare with… opens straight on its differences (read once, by the side by side it opens)
let diffNext = false
const takeDiffNext = () => {
  const was = diffNext
  diffNext = false
  return was
}
/** A name without what tells its versions apart (report_v2 final.docx, report (1).docx: "report"). */
export function versionStem(name: string) {
  let s = name.toLowerCase().replace(/\.[a-z0-9]{1,5}$/, '').trim()
  for (let i = 0; i < 4; i++) s = s.replace(/[\s._-]*(\(\d+\)|copy|final|draft|old|new|latest|edited|v\s?\d+(\.\d+)*|rev\s?\d+|\d{4}[-_.]?\d{2}[-_.]?\d{2}|\d+)$/, '').trim()
  return s.replace(/[^a-z0-9]+/g, '')
}

/** The cards ← and → go through from this one, in reading order (as Tab does on the board): the ones selected with it;
 *  else what's in its section; else every card here that opens full screen. None for something with no card. */
function cardsFrom(t: Shown, nodes: CardNode[], space: string): string[] {
  const here = nodes.filter(n => !n.hidden && !n.data.tucked && spaceOf(n) === space)
  const is = (n: CardNode) => n.type === t.type && n.data.ref === t.ref
  const from = here.find(n => is(n) && n.selected) ?? here.find(is)
  if (!from) return []
  const picked = here.filter(n => n.selected && opensFull(n))
  const section = sectionOf(from, here)
  const among = picked.length > 1 && picked.includes(from) ? picked : here.filter(n => opensFull(n) && (!section || inSection(section, n)))
  // (the same file on two cards is gone past once)
  const seen = new Set([`${from.type}:${from.data.ref}`])
  const once = among.filter(n => n === from || (!seen.has(`${n.type}:${n.data.ref}`) && seen.add(`${n.type}:${n.data.ref}`)))
  return readingOrder(once.map(n => ({ ...boxOf(n), id: n.id }))).map(b => b.id)
}

/** What was last clicked in full screen scrolls sideways (a picture at actual size, a wide sheet): the arrows are its. */
function scrollsSideways(el: Element | null) {
  if (!el?.isConnected) return false
  for (let x: Element | null = el; x && !x.classList.contains('reader'); x = x.parentElement)
    if (x.scrollWidth > x.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(x).overflowX)) return true
  return false
}

/** Going from card to card without leaving full screen: ← and →, or the small bar at the bottom. */
function useSteps(target: Expanded) {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  // set as it opens and kept while it's open, so the order doesn't change under you
  // (stepped: the card the arrows came to; shown: the one showing; moved: gone on from the one it opened on)
  const walk = useRef<{ ids: string[]; stepped?: string; shown?: string; moved?: boolean } | null>(null)
  const nodeAt = (id: string) => rf.getNode(id)
  const indexIn = (ids: string[]) => ids.findIndex(id => nodeAt(id)?.type === target?.type && nodeAt(id)?.data.ref === target?.ref)
  // (a link followed to something else: from that one, if it has a card)
  if (target && !(walk.current && indexIn(walk.current.ids) >= 0)) walk.current = { ids: cardsFrom(target, rf.getNodes(), board.space), moved: walk.current?.moved }
  // (put away, moved to another board or its contents hidden since: gone past, but for the one showing)
  const still = (id: string) => {
    const n = nodeAt(id)
    return !!n && ((n.type === target?.type && n.data.ref === target?.ref) || (!n.hidden && !n.data.tucked && !n.data.veiled && spaceOf(n) === board.space))
  }
  const ids = target ? walk.current!.ids.filter(still) : []
  const at = indexIn(ids)
  if (target && at >= 0) walk.current!.shown = ids[at]
  const tour = useTourRun()
  // one at a time: not side by side, nor over a tour (it waits, and its arrows are its stops')
  const on = !!target && !target.beside && at >= 0 && ids.length > 1 && !(tour && !tour.offered)
  const go = (by: 1 | -1) => {
    // (asked for now, not as last drawn: a card may have been put away since)
    const left = on ? walk.current!.ids.filter(still) : []
    const n = nodeAt(left[indexIn(left) + by] ?? '')
    if (!n) return
    walk.current!.stepped = n.id
    walk.current!.moved = true
    board.expand({ type: n.type as Shown['type'], ref: n.data.ref }, { passing: true })
  }
  const now = useRef(go)
  now.current = go
  useEffect(() => {
    if (!on) return
    let clicked: Element | null = null
    const onDown = (e: PointerEvent) => void (clicked = e.target instanceof Element ? e.target : null)
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) return
      if (!hasKeys('full')) return
      // what's being written in, watched or scrolled sideways keeps its arrows
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"], .cm-editor, video, audio, [role="tab"]')) return
      if (scrollsSideways(clicked)) return
      e.preventDefault()
      now.current(e.key === 'ArrowRight' ? 1 : -1)
    }
    addEventListener('pointerdown', onDown, true)
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('pointerdown', onDown, true)
      removeEventListener('keydown', onKey)
    }
  }, [on])
  // closed: the board is on the card you got to, not the one you started from
  const open = !!target
  useEffect(() => {
    if (open) return
    const last = walk.current?.moved ? walk.current.shown : undefined
    walk.current = null
    if (last && rf.getNode(last)) emit('card-select', { id: last })
  }, [open, rf])
  return { on, at, count: ids.length, go, stepped: at >= 0 && walk.current?.stepped === ids[at] }
}

export function Reader() {
  const board = useBoard()
  const target = board.expanded
  const [picking, setPicking] = useState(false)
  // on the overlay stack: full view covers the board (inert under it), has the keys, and Esc closes it
  useSurface('full', !!target, { layer: 'full', keys: true, modal: true, esc: () => board.expand(null), el: () => document.querySelector('.reader') })
  useEffect(() => {
    if (!target) setPicking(false)
  }, [target])
  // a class on body while it's open (the orb rests): a body:has(.reader) rule searched the whole board on every frame
  // of the orb's animation
  const open = !!target
  useEffect(() => {
    if (!open) return
    document.body.classList.add('reader-open')
    return () => document.body.classList.remove('reader-open')
  }, [open])
  const steps = useSteps(target)
  // another card, a fresh page: from its top (or where you were in it: useReadingPlace, after this), not from however far
  // down the last one was, which also counted as that far read
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = 0
  }, [target?.type, target?.ref])
  if (!target) return null
  const main: Shown = { type: target.type, ref: target.ref }
  if (target.beside) return <Split left={main} right={target.beside} />
  return (
    // (a click beside the page leaves it open: Esc or the close button closes it)
    <div ref={box} className={cn('reader', steps.on && 'has-steps')} role="dialog" aria-modal="true">
      <SideContext.Provider value={{ close: () => board.expand(null), replace: t => board.expand(t), compare: () => setPicking(true), stepped: steps.stepped }}>
        <Page t={main} />
      </SideContext.Provider>
      {steps.on && (
        <div className="compare-bar reader-steps glass" role="toolbar" aria-label="Card to card">
          <IconButton icon={ChevronLeft} label="Previous card (←)" onClick={() => steps.go(-1)} disabled={steps.at === 0} />
          <span className="reader-steps-at" aria-live="polite">{`${steps.at + 1} of ${steps.count}`}</span>
          <IconButton icon={ChevronRight} label="Next card (→)" onClick={() => steps.go(1)} disabled={steps.at === steps.count - 1} />
        </div>
      )}
      <ComparePicker open={picking} onClose={() => setPicking(false)} exclude={main} onPick={t => board.expand({ ...main, beside: t })} />
    </div>
  )
}

function Page({ t }: { t: Shown }) {
  // (keyed: another item or note is a fresh page, never the old one's state with new words arriving)
  return t.type === 'item' ? <ItemPage key={`item:${t.ref}`} id={t.ref} /> : <NotePage key={`note:${t.ref}`} path={t.ref} />
}

const FRAC_KEY = 'cockpit.compare.split'
const LINK_KEY = 'cockpit.compare.linked'
const readFrac = () => {
  try {
    const f = Number(localStorage.getItem(FRAC_KEY))
    return f >= 0.2 && f <= 0.8 ? f : 0.5
  } catch {
    return 0.5
  }
}

/** Two pages side by side. */
function Split({ left, right }: { left: Shown; right: Shown }) {
  const board = useBoard()
  const [frac, setFrac] = useState(readFrac)
  const [linked, setLinked] = useState(() => {
    try {
      return localStorage.getItem(LINK_KEY) === '1'
    } catch {
      return false
    }
  })
  const [diff, setDiff] = useState(takeDiffNext)
  const [picking, setPicking] = useState<'left' | 'right' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const L = useRef<HTMLDivElement>(null)
  const R = useRef<HTMLDivElement>(null)
  // (a side given another page: from its top)
  useLayoutEffect(() => void (L.current && (L.current.scrollTop = 0)), [left.type, left.ref])
  useLayoutEffect(() => void (R.current && (R.current.scrollTop = 0)), [right.type, right.ref])
  const show = (l: Shown | null, r: Shown | null) => board.expand(l && r ? { ...l, beside: r } : l || r)
  const toggleLinked = () =>
    setLinked(v => {
      try {
        localStorage.setItem(LINK_KEY, v ? '0' : '1')
      } catch {}
      return !v
    })

  // scrolling together: the other side follows to the same point of its own length (so two versions of one document,
  // one a little longer, stay level); the side being scrolled leads until it stops
  useEffect(() => {
    const a = L.current
    const b = R.current
    if (!linked || diff || !a || !b) return
    let lead: HTMLElement | null = null
    let until = 0
    const follow = (from: HTMLElement, to: HTMLElement) => () => {
      const now = performance.now()
      if (lead && lead !== from && now < until) return
      lead = from
      until = now + 120
      const max = from.scrollHeight - from.clientHeight
      to.scrollTop = (max > 0 ? from.scrollTop / max : 0) * (to.scrollHeight - to.clientHeight)
    }
    const fa = follow(a, b)
    const fb = follow(b, a)
    a.addEventListener('scroll', fa, { passive: true })
    b.addEventListener('scroll', fb, { passive: true })
    return () => {
      a.removeEventListener('scroll', fa)
      b.removeEventListener('scroll', fb)
    }
  }, [linked, diff, left.ref, right.ref])

  const drag = (e: React.PointerEvent) => {
    if (e.button !== 0 || !box.current) return
    e.preventDefault()
    const rect = box.current.getBoundingClientRect()
    let f = frac
    const move = (ev: PointerEvent) => setFrac((f = Math.min(0.8, Math.max(0.2, (ev.clientX - rect.left) / rect.width))))
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      document.body.classList.remove('col-resizing')
      try {
        localStorage.setItem(FRAC_KEY, String(f))
      } catch {}
    }
    document.body.classList.add('col-resizing')
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }
  const even = () => {
    setFrac(0.5)
    try {
      localStorage.setItem(FRAC_KEY, '0.5')
    } catch {}
  }

  return (
    <div className="reader is-split" role="dialog" aria-modal="true" aria-label="Side by side">
      {diff ? (
        <div className="reader-side">
          <Differences left={left} right={right} onClose={() => setDiff(false)} />
        </div>
      ) : (
        <div ref={box} className="reader-halves">
          <div ref={L} className="reader-side" style={{ flexBasis: `${frac * 100}%` }}>
            <SideContext.Provider value={{ close: () => show(null, right), replace: t => (same(t, right) ? show(right, left) : show(t, right)), compare: () => setPicking('left') }}>
              <Page t={left} />
            </SideContext.Provider>
          </div>
          <div className="reader-divider" role="separator" aria-orientation="vertical" aria-label="Drag to make one side wider. Double-click to make them even." onPointerDown={drag} onDoubleClick={even} />
          <div ref={R} className="reader-side flex-1">
            <SideContext.Provider value={{ close: () => show(left, null), replace: t => (same(t, left) ? show(right, left) : show(left, t)), compare: () => setPicking('right') }}>
              <Page t={right} />
            </SideContext.Provider>
          </div>
        </div>
      )}
      <div className="compare-bar glass" role="toolbar" aria-label="Side by side">
        <IconButton icon={ArrowLeftRight} label="Swap sides" onClick={() => show(right, left)} />
        <IconButton icon={Link2} label={linked ? 'Scrolling together. Click to scroll each on its own' : 'Scroll both together'} onClick={toggleLinked} active={linked} />
        <IconButton icon={Diff} label={diff ? 'Back to the two pages' : 'Show the differences'} onClick={() => setDiff(d => !d)} active={diff} />
        <span className="mx-1 h-5 w-px bg-ink/10" />
        <IconButton icon={X} label="Close both (Esc)" onClick={() => board.expand(null)} />
      </div>
      <ComparePicker
        open={!!picking}
        onClose={() => setPicking(null)}
        exclude={picking === 'left' ? right : left}
        onPick={t => (picking === 'left' ? show(t, right) : show(left, t))}
        replacing
      />
    </div>
  )
}

/** The text of what's on a side, for showing the differences: a note as written, a file or page as its text. */
function textOf(r: ShownRead): string | null {
  if (r.entry.format === 'compare') return null
  if (typeof r.text === 'string') return r.text
  if (r.html) {
    const doc = new DOMParser().parseFromString(r.html, 'text/html')
    return [...doc.body.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, pre, tr')]
      .filter(e => e.tagName === 'TR' || !e.closest('tr, li li'))
      .map(e => (e.tagName === 'TR' ? [...e.children].map(c => c.textContent?.trim() || '').join('\t') : e.textContent?.trim() || ''))
      .join('\n')
  }
  if (r.sheets) {
    const s = r.sheets[r.sheet ?? 0]
    return s?.rows ? s.rows.map(row => row.join('\t')).join('\n') : null
  }
  if (r.slides) return r.slides.map(s => [`Slide ${s.n}`, ...s.lines].join('\n')).join('\n\n')
  return null
}

function NoteText({ path, onText }: { path: string; onText: (t: string | null) => void }) {
  const note = useNote(path)
  useEffect(() => onText(note.status === 'loading' ? null : note.text), [note.text, note.status, onText])
  return null
}

function ItemText({ id, onText }: { id: string; onText: (t: string | null, title?: string) => void }) {
  useEffect(() => {
    get<ShownRead>(`/api/shown/${id}`).then(
      r => onText(textOf(r) ?? '\u0000', r.entry.title),
      () => onText('\u0000'),
    )
  }, [id, onText])
  return null
}

function useTitle(t: Shown) {
  const board = useBoard()
  if (t.type === 'item') return board.items.find(e => e.id === t.ref)?.title || 'File'
  const n = board.notes?.notes.find(x => x.path === t.ref)
  return n?.given || n?.title || noteKind(t.ref)
}

/** The two sides' text, line against line. */
function Differences({ left, right, onClose }: { left: Shown; right: Shown; onClose: () => void }) {
  const [a, setA] = useState<string | null>(null)
  const [b, setB] = useState<string | null>(null)
  const onA = useCallback((t: string | null) => setA(t), [])
  const onB = useCallback((t: string | null) => setB(t), [])
  const la = useTitle(left)
  const lb = useTitle(right)
  // \0 marks a side that has no text (a picture, a video, a PDF)
  const none = [a === '\u0000' && la, b === '\u0000' && lb].filter(Boolean)
  return (
    <div className="reader-page wide">
      {left.type === 'note' ? <NoteText path={left.ref} onText={onA} /> : <ItemText id={left.ref} onText={onA} />}
      {right.type === 'note' ? <NoteText path={right.ref} onText={onB} /> : <ItemText id={right.ref} onText={onB} />}
      <header className="reader-bar glass">
        <div className="min-w-0 flex-1">
          <div className="text-[11.5px] text-muted-foreground">Differences</div>
          <div className="truncate text-[14px] font-medium">
            {la} <span className="text-muted-foreground">and</span> {lb}
          </div>
        </div>
        <IconButton icon={Columns2} label="Back to the two pages" onClick={onClose} />
      </header>
      <div className="reader-body">
        {none.length ? (
          <p className="text-[14px] text-muted-foreground">{none.join(' and ')} has no text to compare line by line. The two pages side by side are the way to compare it.</p>
        ) : a === null || b === null ? (
          <p className="text-[13.5px] text-muted-foreground">Reading both…</p>
        ) : (
          <CompareView before={a} after={b} leftName={la} rightName={lb} tags={['Left', 'Right']} />
        )}
      </div>
    </div>
  )
}

// the files and notes on the board in a space, once for each change of the cards (not on every frame of a pan)
const filesOnBoard = memoNodes<string, string>((nodes, space) =>
  JSON.stringify(nodes.filter(n => (n.type === 'item' || n.type === 'note') && spaceOf(n) === space).map(n => [n.type, n.data.ref])),
)

/** Picks what goes on the other side: a card on this board, anything kept, a note, or a pasted path or link. */
function ComparePicker({ open, onClose, exclude, onPick, replacing }: { open: boolean; onClose: () => void; exclude: Shown; onPick: (t: Shown) => void; replacing?: boolean }) {
  const board = useBoard()
  const [q, setQ] = useState('')
  useEffect(() => {
    if (open) setQ('')
  }, [open])
  // (only while it is open: a closed one looks at no cards)
  const key = useStore(s => (open ? filesOnBoard(s.nodes, board.space) : '[]'))
  const onBoard = useMemo(() => (JSON.parse(key) as [Shown['type'], string][]).map(([type, ref]) => ({ type, ref })).filter(t => !same(t, exclude)), [key, exclude])
  const titleOf = (t: Shown) => {
    if (t.type === 'item') return board.items.find(e => e.id === t.ref)?.title || 'File'
    const n = board.notes?.notes.find(x => x.path === t.ref)
    return n?.given || n?.title || n?.excerpt?.split('\n')[0] || noteKind(t.ref)
  }
  const pick = (t: Shown) => {
    onClose()
    onPick(t)
  }
  const value = q.trim()
  const pasted = isUrl(value) || isPath(value)
  const openPasted = async () => {
    onClose()
    try {
      const e = await post<{ id: string }>('/api/shown', isUrl(value) ? { url: value } : { path: unquote(value) })
      onPick({ type: 'item', ref: e.id })
    } catch (err: any) {
      board.toast(err.message)
    }
  }
  const notes = (board.notes?.notes || []).filter(n => !(exclude.type === 'note' && exclude.ref === n.path)).slice(0, 60)
  // the other versions of this one (report_v1 for report_v2), first, and they open on the differences
  const nameOf = (t: Shown) => {
    if (t.type === 'note') return titleOf(t)
    const e = board.items.find(x => x.id === t.ref)
    return e?.kind === 'file' && e.path ? basename(e.path) : e?.title || ''
  }
  const versions = useMemo(() => {
    if (!open) return []
    const mine = versionStem(nameOf(exclude))
    if (mine.length < 3) return []
    const all: Shown[] = [...board.items.map(e => ({ type: 'item' as const, ref: e.id })), ...(board.notes?.notes || []).map(n => ({ type: 'note' as const, ref: n.path }))]
    return all.filter(t => !same(t, exclude) && versionStem(nameOf(t)) === mine).slice(0, 4)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, exclude, board.items, board.notes])
  return (
    <CommandDialog open={open} onOpenChange={o => !o && onClose()} title={replacing ? 'Put something else on this side' : 'Compare with…'} description="A card on this board, anything kept, a note, or a path or link to paste" className="palette" showCloseButton={false}>
      <CommandInput value={q} onValueChange={setQ} placeholder={replacing ? 'Put something else on this side…' : 'Compare with a card, note, path or link'} />
      <CommandList>
        <CommandEmpty>Nothing by that name.</CommandEmpty>
        {pasted && (
          <CommandGroup heading="Pasted">
            <CommandItem forceMount value={`__open ${value}`} onSelect={openPasted}>
              <SquareSplitHorizontal strokeWidth={1.5} />
              <span className="truncate">{value}</span>
            </CommandItem>
          </CommandGroup>
        )}
        {versions.length > 0 && !replacing && (
          <CommandGroup heading="Other versions">
            {versions.map(t => (
              <CommandItem key={`v${t.type}${t.ref}`} value={`version ${t.type} ${t.ref} ${nameOf(t)}`} onSelect={() => ((diffNext = true), pick(t))}>
                <Diff strokeWidth={1.5} />
                <span className="truncate">{nameOf(t)}</span>
                <CommandShortcut>Opens on the differences</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {onBoard.length > 0 && (
          <CommandGroup heading="On this board">
            {onBoard.map(t => {
              const e = t.type === 'item' ? board.items.find(x => x.id === t.ref) : null
              const Icon = e ? iconFor(e) : NotebookPen
              return (
                <CommandItem key={`b${t.type}${t.ref}`} value={`board ${t.type} ${t.ref} ${titleOf(t)}`} onSelect={() => pick(t)}>
                  <Icon strokeWidth={1.5} />
                  <span className="truncate">{titleOf(t)}</span>
                  <CommandShortcut>{e ? kindLabel(e) : noteKind(t.ref)}</CommandShortcut>
                </CommandItem>
              )
            })}
          </CommandGroup>
        )}
        {board.items.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Kept">
              {board.items
                .filter(e => !(exclude.type === 'item' && exclude.ref === e.id))
                .slice(0, 80)
                .map(e => {
                  const Icon = iconFor(e)
                  return (
                    <CommandItem key={e.id} value={`item ${e.id} ${e.title}`} keywords={[e.path, e.url || '', e.siteName || '']} onSelect={() => pick({ type: 'item', ref: e.id })}>
                      <Icon strokeWidth={1.5} />
                      <span className="truncate">{e.title}</span>
                      <CommandShortcut>
                        {kindLabel(e)} · {ago(e.shownAt || e.createdAt)}
                      </CommandShortcut>
                    </CommandItem>
                  )
                })}
            </CommandGroup>
          </>
        )}
        {notes.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Notes">
              {notes.map(n => (
                <CommandItem key={n.path} value={`note ${n.path} ${n.title}`} keywords={[n.excerpt || '']} onSelect={() => pick({ type: 'note', ref: n.path })}>
                  {n.folder === 'journal' ? <BookOpenText strokeWidth={1.5} /> : <NotebookPen strokeWidth={1.5} />}
                  <span className="truncate">{n.title}</span>
                  <CommandShortcut>{ago(n.mtime)}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  )
}

/** Full screen, the card's ⋮ menu: what this page does; then, when it's a card on this board, Comment, agents and
 * spaces; and last, taking it off the board. Fold, focus, tuck and lock are about the board, so they stay there. */
function useMenu(t: Shown, own: CardAction[], end: CardAction[] = []): CardAction[] {
  const board = useBoard()
  const id = useCardId(t)
  const mark = useStore(s => (id ? (s.nodes.find(n => n.id === id)?.data as CardNode['data'] | undefined)?.agents : undefined))
  const card: CardAction[][] = id
    ? [
        [
          {
            label: 'Comment',
            icon: MessageSquare,
            // its thread opens under the bar's comments button, full screen stays (it used to close full screen and open the
            // thread on the board, with the box not ready to type in)
            run: () => setTimeout(() => emit('comments-open', { id, inReader: true, focus: true })),
          },
        ],
        ...agentAndSpaceActions(board, () => [id], id, mark),
      ]
    : []
  return inGroups([own, ...card, [...end, { label: 'Remove from board', icon: X, run: () => board.removeCard(id!), hidden: !id }]])
}

/** The card on this space's board that shows what's full screen, if there is one. */
function useCardId(t: Shown) {
  const board = useBoard()
  return useStore(s => s.nodes.find(n => n.type === t.type && (n.data as CardNode['data']).ref === t.ref && spaceOf(n as CardNode) === board.space)?.id)
}

/** ⋮ on the bar; a right-click on the bar opens the same menu. */
function MoreMenu({ actions, open, onOpenChange }: { actions: CardAction[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  if (!actions.length) return null
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Tip label="More"><button
          type="button"
          aria-label="More"
          className="icon-btn grid size-7 place-items-center rounded-md text-muted-foreground outline-none transition-[background-color,color,scale] duration-150 ease-(--ease-out) hover:bg-ink/[0.07] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.96] data-[state=open]:bg-ink/10 data-[state=open]:text-foreground"
        >
          <MoreVertical className="size-[15px]" strokeWidth={1.75} />
        </button></Tip>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-60"
        // what was picked already put focus somewhere (Comment's box): it stays there, not back on ⋮
        onCloseAutoFocus={e => {
          const at = document.activeElement
          if (at && at !== document.body && !at.closest('[role=menu]')) e.preventDefault()
        }}
      >
        {actions.map((a, i) => {
          const item = (b: CardAction, sep: boolean) => (
            <Fragment key={b.label}>
              {sep && <DropdownMenuSeparator />}
              <DropdownMenuItem variant={b.danger ? 'destructive' : 'default'} onSelect={() => b.run()}>
                <b.icon strokeWidth={1.75} />
                {b.label}
                {b.keys && <DropdownMenuShortcut>{b.keys}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            </Fragment>
          )
          if (!a.sub) return item(a, !!a.gap)
          // a side menu (other boards): where the first of its items is
          if (actions.findIndex(b => b.sub === a.sub) !== i) return null
          return (
            <Fragment key={`sub:${a.sub}`}>
              {a.gap && <DropdownMenuSeparator />}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <a.icon strokeWidth={1.75} />
                  {a.sub}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-52">{actions.filter(b => b.sub === a.sub).map((b, j) => item(b, !!b.gap && j > 0))}</DropdownMenuSubContent>
              </DropdownMenuSub>
            </Fragment>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Bar({ kicker, title, menu, cardId, children }: { kicker: string; title: string; menu?: CardAction[]; cardId?: string; children: React.ReactNode }) {
  const board = useBoard()
  const side = useContext(SideContext)
  const split = !!board.expanded?.beside
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <header
      className="reader-bar glass"
      data-card-id={cardId}
      onContextMenu={e => {
        if (!menu?.length) return
        e.preventDefault()
        setMenuOpen(true)
      }}
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11.5px] text-muted-foreground">{kicker}</div>
        <div className="truncate text-[14px] font-medium">{title}</div>
      </div>
      <div className="flex items-center gap-0.5">
        {children}
        {side?.compare && (
          <>
            <span className="mx-1 h-5 w-px bg-ink/10" />
            <IconButton icon={SquareSplitHorizontal} label={split ? 'Put something else on this side' : 'Compare with… (side by side)'} onClick={side.compare} />
          </>
        )}
        {cardId && <CardComments nodeId={cardId} inReader />}
        {menu && <MoreMenu actions={menu} open={menuOpen} onOpenChange={setMenuOpen} />}
        <IconButton icon={X} label={split ? 'Close this side' : 'Close (Esc)'} onClick={() => (side ? side.close() : board.expand(null))} />
      </div>
    </header>
  )
}

function ItemPage({ id }: { id: string }) {
  const board = useBoard()
  const side = useContext(SideContext)
  const split = !!board.expanded?.beside
  // what its card already drew, at once (read again just after, for anything newer); else it's read now
  const [read, setRead] = useState<ShownRead | null>(() => lastRead(id))
  // while there's nothing to show yet: how it's going (opening, slow, or what went wrong), never a blank page
  const [wait, setWait] = useState<{ slow?: boolean; error?: string }>({})
  const hasRead = useRef(!!read)
  hasRead.current = !!read
  // (only the latest load counts: a slow older answer doesn't land on top of a newer one)
  const loadSeq = useRef(0)
  const load = useCallback(() => {
    const mine = ++loadSeq.current
    setWait({})
    const slow = setTimeout(() => {
      if (mine !== loadSeq.current) return
      setWait(w => (w.error ? w : { slow: true }))
      track('reader.slow')
    }, 6000)
    return get<ShownRead>(`/api/shown/${id}`)
      .then(
        r => {
          if (mine !== loadSeq.current) return
          keepRead(id, r)
          setRead(r)
        },
        e => {
          if (mine !== loadSeq.current) return
          setWait({ error: e.message })
          track('reader.failed')
          // (with nothing drawn the page says it; over what's drawn, a toast does)
          if (hasRead.current) board.toast(e.message)
        },
      )
      .finally(() => clearTimeout(slow))
  }, [id, board])
  useEffect(() => {
    load()
  }, [load])
  // a link saved a moment ago may still be loading in the background: show the article as soon as it's in
  useEvent('shown', () => {
    if (read?.entry.format === 'link' && read.entry.readingAt) load()
  })
  const { native, readAgain, actions, onSheet } = useItemActions(read, load)
  // the bar's buttons: every action, though side by side there's room for fewer (the ones that open it elsewhere stay)
  const onBar = actions.filter(a => !a.hidden).slice(0, split ? 3 : undefined)

  // Find in the page (Ctrl+F): only where the text is Cockpit's own (a web page, PDF or video in a frame finds its own)
  const page = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  // a long document or article opens where you stopped reading it (not a PDF, page or deck: they scroll inside a frame)
  const placeable = !!read && !['pdf', 'html', 'slides', 'image', 'video'].includes(read.entry.format)
  // opened from Ctrl+K's Inside: it opens on the words searched for (found, as Ctrl+F would), not where you stopped
  const [seek] = useState(() => takeOpenAt(`item:${id}`))
  useReadingPlace(`item:${id}`, read?.mtime, page, placeable && !seek, (text, top) => board.toast(text, { label: 'Start from the top', run: top, ms: 6000 }))
  // something on Later read to the end: closing it asks "Done?" (Done hides in menus otherwise), Pocket-style
  const toEnd = useRef(false)
  const latest = useRef({ read, board })
  latest.current = { read, board }
  useEffect(() => {
    const el = page.current?.closest<HTMLElement>('.reader-side, .reader')
    if (!placeable || !el) return
    const look = () => {
      const max = el.scrollHeight - el.clientHeight
      if (max > el.clientHeight * 0.5 && el.scrollTop / max > 0.92) toEnd.current = true
    }
    el.addEventListener('scroll', look, { passive: true })
    return () => el.removeEventListener('scroll', look)
  }, [placeable])
  useEffect(
    () => () => {
      const { read: r, board: b } = latest.current
      const later = r?.entry.later
      if (!toEnd.current || (later !== 'todo' && later !== 'reading')) return
      b.toast(`Done with ${r!.entry.title}?`, { label: 'Done', ms: 10_000, run: () => (b.setLater(id, 'done'), b.toast('Marked done')), second: { label: 'Keep', run: () => b.toast('Kept on Later') } })
    },
    [id],
  )
  const [finding, setFinding] = useState(0) // 0 closed; each Ctrl+F counts up, to put the cursor back in the box
  useEffect(() => {
    if (seek && read && !['pdf', 'html', 'video', 'audio', 'image', 'link'].includes(read.entry.format)) setFinding(f => f || 1)
  }, [seek, read])
  const findable = !!read && !['pdf', 'html', 'video', 'audio', 'image', 'link'].includes(read.entry.format)
  const find = useCallback(() => {
    if (!finding) track('reader.find')
    setFinding(n => n + 1)
  }, [finding])
  useEffect(() => {
    if (!findable) return
    const onKey = (ev: KeyboardEvent) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== 'f') return
      const me = page.current
      if (!me) return
      // side by side: the side being worked in or pointed at; else the left one
      const sides = [...document.querySelectorAll('.reader-page')]
      const busy = document.activeElement?.closest('.reader-page')
      const mine = busy ? busy === me : me.matches(':hover') || (!sides.some(s => s.matches(':hover')) && sides[0] === me)
      if (!mine) return
      ev.preventDefault()
      find()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [findable, find])

  const starred = !!read?.entry.starred
  const star = () => {
    if (!read) return
    board.setStarred(read.entry.id, !starred)
    // shown at once (the list reloads on its own)
    setRead({ ...read, entry: { ...read.entry, starred: !starred } })
    if (!starred) board.toast('Added to favourites (the star tab on Later)')
  }

  const cardId = useCardId({ type: 'item', ref: id })
  // the ⋮ menu holds only what the bar hasn't a button for
  const menu = useMenu(
    { type: 'item', ref: id },
    [...actions.filter(a => !onBar.includes(a)), { label: 'Find in the page', icon: Search, run: find, keys: 'Ctrl+F', hidden: !findable }],
  )
  if (!read)
    return (
      <div ref={page} className="reader-page">
        <Bar kicker="" title={board.items.find(x => x.id === id)?.title ?? ''}>
          {null}
        </Bar>
        <div className="reader-body">
          <div className="reader-wait" role="status">
            <p>{wait.error ? `It didn't open: ${wait.error}` : wait.slow ? 'Still opening… a big file can take a few seconds the first time.' : 'Opening…'}</p>
            {(wait.error || wait.slow) && (
              <button type="button" className="reader-wait-btn" onClick={() => void load()}>
                Try again
              </button>
            )}
          </div>
        </div>
      </div>
    )
  const e = read.entry
  const wide = ['compare', 'csv', 'code', 'text', 'json', 'pdf', 'html', 'image', 'diff', 'video', 'sheet'].includes(e.format)
  return (
    <div ref={page} className={cn('reader-page', wide && 'wide')}>
      <Bar kicker={[kindLabel(e), e.kind === 'link' ? e.siteName : e.kind === 'file' ? placeOf(e.path) : e.from, ago(e.shownAt || e.createdAt)].filter(Boolean).join(' · ')} title={e.title} menu={menu} cardId={cardId}>
        {(e.kind === 'link' || e.kind === 'file') && (
          <IconButton icon={Star} label={starred ? 'A favourite: click to take the star off' : 'Add to favourites'} onClick={star} active={starred} className={cn(starred && 'reader-star-on')} />
        )}
        {onBar.map(a => (
          <IconButton key={a.label} icon={a.icon} label={a.label} onClick={a.run} />
        ))}
      </Bar>
      {finding > 0 && findable && <FindInPage root={body} wake={finding} initial={seek} onClose={() => setFinding(0)} />}
      <div ref={body} className={cn('reader-body', ['pdf', 'html', 'slides'].includes(e.format) && 'tall')}>
        {e.kind === 'link' && e.format === 'article' && (
          <>
            <h1 className="reader-title">{e.title}</h1>
            <p className="mb-8 text-[13.5px] text-muted-foreground">
              {[e.siteName, e.byline, e.words ? `${Math.max(1, Math.round(e.words / 230))} min read` : ''].filter(Boolean).join(' · ')}
            </p>
          </>
        )}
        <Viewer read={read} onSheet={onSheet} marks={board.items.find(x => x.id === read.entry.id)?.marks} onOpenNative={() => native('default')} onOpenPath={n => (side ? side.replace({ type: 'item', ref: n.id }) : board.expand({ type: 'item', ref: n.id }))} onReadAgain={readAgain} />
      </div>
    </div>
  )
}

function NotePage({ path }: { path: string }) {
  const board = useBoard()
  const side = useContext(SideContext)
  const note = useNote(path)
  const journal = useJournalSync(path.startsWith('journal/'))
  // an earlier journal day opens to read; Write is one click away
  const [mode, setMode] = useState<NoteMode>(() => (dayOf(path) && dayOf(path) < dayOf(todayPage()) ? 'read' : 'write'))
  const walking = useWalk(path) !== undefined
  const title = board.notes?.notes.find(n => n.path === path)?.given || noteTitle(note.text, path)
  const cardId = useCardId({ type: 'note', ref: path })
  // a long note opens where you stopped reading it
  const notePage = useRef<HTMLDivElement>(null)
  // opened from Ctrl+K's Inside: the words searched for are found and shown, not where you stopped
  const [seek] = useState(() => takeOpenAt(`note:${path}`))
  useReadingPlace(`note:${path}`, undefined, notePage, note.text != null && !seek, (text, top) => board.toast(text, { label: 'Start from the top', run: top, ms: 6000 }))
  const ready = note.text != null
  useEffect(() => {
    if (!seek || !ready) return
    // (the browser's own find selects the words in the note and scrolls them into view; the first of them is enough
    // when they're apart)
    const t = setTimeout(() => {
      const w = window as unknown as { find?: (s: string, cs?: boolean, back?: boolean, wrap?: boolean) => boolean }
      if (!w.find?.(seek, false, false, true)) w.find?.(seek.split(/\s+/)[0], false, false, true)
    }, 350)
    return () => clearTimeout(t)
  }, [seek, ready])
  const archive = async () => {
    try {
      await note.settle()
      await post('/api/notes/archive', { path })
    } catch (e: any) {
      return board.toast(e.message)
    }
    // its card goes too, as when it's archived from the card
    if (cardId) board.removeCard(cardId, { quiet: true })
    if (side) side.close()
    else board.expand(null)
    board.toast('Archived (kept in .archive)')
  }
  const menu = useMenu(
    { type: 'note', ref: path },
    [
      { label: 'Copy the text', icon: Copy, run: () => board.copy(note.text.trim(), 'Copied'), hidden: !note.text.trim() },
      { label: 'Pin to Quick access', icon: Pin, run: () => board.pin({ note: path, title }) },
      {
        label: editorLabel(board.prefs.editor),
        icon: board.prefs.editor === 'vscode' ? Code2 : ExternalLink,
        run: () => note.save().then(() => openOutside({ kind: 'note', path, how: 'editor' })).catch(e => board.toast(e.message)),
      },
    ],
    [{ label: 'Archive note', icon: Archive, danger: true, run: archive }],
  )
  return (
    <div ref={notePage} className={cn('reader-page', mode === 'split' && 'wide')}>
      <Bar kicker={[noteKind(path), note.statusText, journal.text].filter(Boolean).join(' · ')} title={title} menu={menu} cardId={cardId}>
        {journal.enabled && (
          <IconButton icon={RefreshCw} label="Sync with Kokoro now" onClick={() => note.save().then(journal.syncNow).then(board.toast)} active={journal.sync?.syncing} />
        )}
        <IconButton icon={Pencil} label="Write" onClick={() => setMode('write')} active={mode === 'write'} />
        <IconButton icon={Columns2} label="Write and read side by side" onClick={() => setMode('split')} active={mode === 'split'} />
        <IconButton icon={BookOpen} label="Read" onClick={() => setMode('read')} active={mode === 'read'} />
        <IconButton icon={Archive} label="Archive note" onClick={archive} />
      </Bar>
      <div className="reader-body">
        {/* walked through: read as it's drawn (the marks are in the words drawn, and the keys go to the walk) */}
        <NotePane path={path} mode={walking ? 'read' : mode} note={note} autoFocus={!board.expanded?.beside && !walking && !side?.stepped} />
      </div>
    </div>
  )
}

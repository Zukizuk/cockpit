// The Table extra (Settings > Add-ons): a small grid on the board, kept as a .csv in the notes folder's tables/, so it
// opens in Excel too. Type in a cell; Tab and Enter move along (and add a row at the end); a block copied from Excel
// pastes across the cells; Copy gives it back for Excel. The first row is the header. Claude can make a table, read it
// and fill it in, see the cells selected, and walk the person through cells step by step.
//
// Each column can have a type (Number, Currency, Date, Choice, Checkbox) and highlight rules, kept beside the .csv:
// the cells stay plain for Excel; only how they show changes.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, type NodeProps } from '@xyflow/react'
import { ArrowDownAZ, ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, ArrowUpZA, CalendarDays, ChartColumn, ChevronDown, Coins, Copy, Eraser, ExternalLink, Filter, FilterX, Hash, Heading, MessageCircleQuestion, Paintbrush, Plus, SquareCheck, Table2, Trash2, X } from 'lucide-react'
import { ApiError, get, openOutside, post, put, putLeaving, type TableData } from '../api'
import { mergeCells } from '../lib/tableMerge'
import { useBoardActions, useBoardData, type BoardActions, type CardNode } from '../board'
import { onEvent } from '../lib'
import { nobodyListening } from '../agent/nobody'
import { CardShell, type CardAction } from './CardShell'
import { TitleButton, TitleInput } from './NoteCard'
import { ColumnPanel } from './ColumnPanel'
import { cn } from '@/lib/utils'
import { escFree } from '../layers'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { evaluate, hasFormulas, insertColumn, insertRow, isTotalRow, removeColumn, removeRow, shiftRows, type TableMove } from '../lib/formula'
import { block, cellName, cellRefsIn, colLetters, display, emptyMeta, guessColumns, inRange, isTicked, numberIn, metaDrop, metaInsert, rangeName, rowShadeFor, settingOf, shadeFor, stored, withSetting, type ColumnSetting, type Range, type TableMeta } from '../lib/tableFormat'
import { GUIDE_COLORS, tableLive, tablesRead, useTableLive, type GuideStep } from '../lib/tableLive'
import { useListening } from '../agent/presence'
import { chartsFollow, newChart, newGroupChart } from './ChartCard'
import { Tip } from '../components/Tip'

type Board = Pick<BoardActions, 'addCard' | 'toast'>

/** Text that is a table: lines with tabs (copied from Excel), or several lines of commas or pipes. */
export function looksTabular(text: string) {
  const lines = text.trim().split(/\r?\n/)
  if (lines.some(l => l.includes('\t'))) return true
  if (lines.length < 2) return false
  return lines.every(l => /\|/.test(l)) || lines.every(l => l.split(',').length >= 2)
}

/** Rows from pasted text: Excel's tabs, a Markdown table, or commas. */
export function rowsFromText(text: string): string[][] {
  const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n')
  if (lines.some(l => l.includes('\t'))) return lines.map(l => l.split('\t'))
  if (lines.every(l => /\|/.test(l)))
    return lines
      .filter(l => !/^\s*\|?\s*:?-{2,}/.test(l))
      .map(l =>
        l
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map(c => c.trim()),
      )
  return lines.map(l => l.split(',').map(c => c.trim()))
}

const even = (rows: string[][]) => {
  const w = Math.max(1, ...rows.map(r => r.length))
  return rows.map(r => [...r, ...Array(w - r.length).fill('')])
}

/** Tab-separated, as Excel copies and pastes. */
const toTsv = (rows: string[][]) => rows.map(r => r.map(c => c.replace(/[\t\n]/g, ' ')).join('\t')).join('\n')

/** Numbers as numbers ("9" before "10", "1,200", "€30" and "GH₵ 50" too), the rest as words; empty cells always last. */
export function compareCells(a: string, b: string) {
  if (!a.trim() || !b.trim()) return !a.trim() && !b.trim() ? 0 : !a.trim() ? 1 : -1
  const x = numberIn(a)
  const y = numberIn(b)
  if (x !== null && y !== null) return x - y
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}
/** The rows under the header in order of one column (A to Z, or Z to A); the header stays on top, ties keep their order. */
export function sortRows(rows: string[][], col: number, desc = false, values?: string[][]) {
  const [head, ...body] = rows
  // a formula's cell sorts by its result (values: what each cell shows)
  const shows = (i: number) => (values?.[i + 1] ?? body[i])[col] ?? ''
  const all = body.map((r, i) => ({ r, i, v: shows(i) }))
  // total rows (=SUM over a range) stay under the rest, in their order
  const totals = all.filter(x => isTotalRow(x.r))
  const sorted = all
    .filter(x => !isTotalRow(x.r))
    .sort((p, q) => {
      const empty = !p.v.trim() || !q.v.trim()
      const c = compareCells(p.v, q.v)
      return (empty || !desc ? c : -c) || p.i - q.i
    })
  // a row's own formulas (=B2*C2) follow it to where it went
  return [head, ...[...sorted, ...totals].map((x, to) => x.r.map(cell => shiftRows(cell, to - x.i)))]
}
/** Whether a row passes the filters (a word or part of one per column, any case); a row still empty always does. */
export function passes(row: string[], filters: string[]) {
  if (row.every(c => !c.trim())) return true
  return filters.every((f, c) => !f.trim() || (row[c] ?? '').toLowerCase().includes(f.trim().toLowerCase()))
}
const filterKey = (ref: string) => `cockpit-table-filter:${ref}`
const todayIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const multi = (g?: Range) => !!g && (g.r0 !== g.r1 || g.c0 !== g.c1)

/** A new table on the board (rows given, or a header and two empty rows); resolves to its card's id. */
export async function newTable(board: Board, { title, rows }: { title?: string; rows?: string[][] } = {}) {
  try {
    const t = await post<TableData>('/api/tables/new', { title: title || 'Table', rows })
    return board.addCard('table', t.path)
  } catch (e: any) {
    board.toast(e.message)
  }
}

/** The line of a walk-through step, its cell names ("B2", "D2:D7") written in the colour of the cells they point at. */
function GuideLine({ step }: { step: GuideStep }) {
  const refs = cellRefsIn(step.say)
  const out: React.ReactNode[] = []
  let at = 0
  refs.forEach((ref, k) => {
    out.push(step.say.slice(at, ref.at))
    const i = step.cells.findIndex(g => inRange(g, ref.range.r0, ref.range.c0) && inRange(g, ref.range.r1, ref.range.c1))
    out.push(
      <b key={k} className={cn('tbl-guide-ref', i >= 0 && `guide-text-${(i % GUIDE_COLORS) + 1}`)}>
        {ref.text}
      </b>,
    )
    at = ref.at + ref.text.length
  })
  out.push(step.say.slice(at))
  return <p className="tbl-guide-say">{out}</p>
}

const TYPE_ICON = { number: Hash, currency: Coins, date: CalendarDays, choice: ChevronDown, checkbox: SquareCheck } as const

export function TableCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const rf = useReactFlow<CardNode>()
  const focusing = useBoardData(d => d.focusing)
  const listening = useListening()
  const [t, setT] = useState<TableData | null>(null)
  const [err, setErr] = useState('')
  const [naming, setNaming] = useState(false)
  const [fresh] = useState(() => !!data.born && Date.now() - data.born < 2500)
  const rowsRef = useRef<string[][]>([])
  const metaRef = useRef<TableMeta>(emptyMeta())
  const mtime = useRef(0)
  const baseRows = useRef<string[][]>([]) // the rows as last read or saved: what a merge compares against
  const dirty = useRef(false)
  const metaDirty = useRef(false)
  const timer = useRef<number>(0)
  const grid = useRef<HTMLTableElement>(null)
  const tabFrom = useRef<number | null>(null)
  const live = useTableLive(data.ref)
  const sel = live.selection
  const guide = live.guide
  const step = guide?.steps[guide.at]
  const anchor = useRef<{ r: number; c: number } | null>(null)
  const dragging = useRef(false)

  const load = useCallback(async () => {
    try {
      const r = await get<TableData>(`/api/tables?p=${encodeURIComponent(data.ref)}`)
      tablesRead.set(data.ref, r)
      mtime.current = r.mtime
      rowsRef.current = r.rows
      baseRows.current = r.rows
      metaRef.current = r.meta ?? emptyMeta()
      dirty.current = false
      metaDirty.current = false
      setT(r)
      setErr('')
    } catch (e: any) {
      setErr(e.message)
    }
  }, [data.ref])
  useEffect(() => {
    load()
  }, [load])
  // F2 on the board, with this card selected
  useEffect(() => onEvent('note-rename', (d: { id?: string }) => d.id === id && setNaming(true)), [id])

  // Saving: one save at a time (each from the time the last one gave back). Changed elsewhere meanwhile (an agent, or
  // another window): what was typed here is merged into that cell by cell and saved again, never thrown away; a save
  // that fails is tried again, the typing kept.
  const saving = useRef<Promise<void> | null>(null)
  const save = useCallback(async (): Promise<void> => {
    window.clearTimeout(timer.current)
    if (saving.current) await saving.current
    if (!dirty.current && !metaDirty.current) return
    const withMeta = metaDirty.current
    const rows = rowsRef.current
    dirty.current = false
    metaDirty.current = false
    const run = (async () => {
      try {
        tablesRead.delete(data.ref)
        const r = await put<{ mtime: number }>('/api/tables', { path: data.ref, rows, baseMtime: mtime.current, ...(withMeta ? { meta: metaRef.current } : {}) })
        mtime.current = r.mtime
        baseRows.current = rows
      } catch (e: any) {
        if (withMeta) metaDirty.current = true
        if (e instanceof ApiError && e.status === 409) {
          try {
            const theirs = await get<TableData>(`/api/tables?p=${encodeURIComponent(data.ref)}`)
            const merged = even(mergeCells(baseRows.current, rowsRef.current, theirs.rows))
            mtime.current = theirs.mtime
            baseRows.current = theirs.rows
            rowsRef.current = merged
            dirty.current = true
            // (its columns' settings, unless they were changed here too)
            if (!metaDirty.current) metaRef.current = theirs.meta ?? emptyMeta()
            setT(x => (x ? { ...x, rows: merged, meta: metaRef.current } : x))
            board.toast('This table was changed elsewhere too. Both kept')
          } catch (e2: any) {
            dirty.current = true
            board.toast(e2.message)
          }
        } else {
          dirty.current = true
          board.toast(`${e.message}. Trying again`)
        }
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => void saveRef.current(), e instanceof ApiError && e.status === 409 ? 50 : 3000)
      }
    })()
    saving.current = run
    await run
    saving.current = null
  }, [data.ref, board])
  const saveRef = useRef(save)
  saveRef.current = save

  // about to be renamed by an agent: what was typed is saved first
  useEffect(() => onEvent('table-flush', (d: { path?: string; wait?: Promise<unknown>[] }) => void (d.path === data.ref && d.wait?.push(save()))), [data.ref, save])
  // written elsewhere (Claude, or Cockpit in another window): read it again, unless this is our own save
  useEffect(
    () =>
      onEvent('tables', (d: { path?: string; to?: string }) => {
        if (d.path !== data.ref) return
        if (d.to) {
          tableLive.move(data.ref, d.to)
          return board.retarget(id, d.to)
        }
        get<TableData>(`/api/tables?p=${encodeURIComponent(data.ref)}`)
          .then(r => {
            // (typing waiting to be saved: its save finds the change and merges it)
            if (Math.abs(r.mtime - mtime.current) <= 1 || dirty.current || metaDirty.current || saving.current) return
            mtime.current = r.mtime
            rowsRef.current = r.rows
            baseRows.current = r.rows
            metaRef.current = r.meta ?? emptyMeta()
            setT(r)
          })
          .catch(() => {})
      }),
    [data.ref, id, board],
  )
  // anything typed is saved when the card is left, or the page goes
  useEffect(() => {
    const flush = () => void saveRef.current()
    // (nothing can be waited for then, a save still out neither: its time is about to change, so this one goes without)
    const leave = () => {
      if (!dirty.current && !metaDirty.current) return
      const body = { path: data.ref, rows: rowsRef.current, ...(saving.current ? {} : { baseMtime: mtime.current }), ...(metaDirty.current ? { meta: metaRef.current } : {}) }
      dirty.current = metaDirty.current = false
      putLeaving('/api/tables', body, { baseMtime: mtime.current })
    }
    addEventListener('pagehide', leave)
    return () => {
      removeEventListener('pagehide', leave)
      flush()
    }
  }, [data.ref])

  const change = (rows: string[][], meta?: TableMeta) => {
    rowsRef.current = even(rows)
    dirty.current = true
    if (meta) {
      metaRef.current = meta
      metaDirty.current = true
    }
    setT(x => (x ? { ...x, rows: rowsRef.current, meta: metaRef.current } : x))
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(save, 600)
  }
  const meta = t?.meta ?? emptyMeta()
  const setColumn = (c: number, s: ColumnSetting | null) => change(rowsRef.current, withSetting(metaRef.current, c, s))

  // at once when the cell is there (typing goes on straight away); a row just added is there after it's drawn
  const focusCell = (r: number, c: number) => {
    const go = () => {
      const el = grid.current?.querySelector<HTMLInputElement>(`[data-cell="${r}:${c}"]`)
      el?.focus()
      if (el instanceof HTMLInputElement && el.type === 'text') el.select()
      return !!el
    }
    if (!go()) requestAnimationFrame(go)
  }
  // a blank table just added takes the cursor; one that came filled in (Claude's, or pasted) doesn't take keys
  // meant for something else
  useEffect(() => {
    if (fresh && t && t.rows.slice(1).every(r => r.every(c => !c.trim()))) focusCell(0, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh, !!t])

  const rows = useMemo(() => t?.rows || [], [t?.rows])
  const cols = rows[0]?.length || 0
  // formulas (=SUM(B2:B7)): each cell shows its result, and its formula while it's being edited
  const values = useMemo(() => (hasFormulas(rows) ? evaluate(rows) : null), [rows])
  const shows = (r: number) => (values ? values[r].map(x => x.value) : rows[r])
  const [editing, setEditing] = useState<string | null>(null)
  const today = todayIso()

  // Filter: a box under each heading; only the rows that match are shown (the file keeps them all). Kept for this
  // table on this PC until cleared.
  const [filters, setFilters] = useState<string[] | null>(() => {
    try {
      const f = JSON.parse(localStorage.getItem(filterKey(data.ref)) || 'null')
      return Array.isArray(f) ? f.map(String) : null
    } catch {
      return null
    }
  })
  useEffect(() => {
    try {
      if (filters) localStorage.setItem(filterKey(data.ref), JSON.stringify(filters))
      else localStorage.removeItem(filterKey(data.ref))
    } catch {}
  }, [filters, data.ref])
  const filtering = !!filters && filters.some(f => f.trim())
  const shown = rows.map((_, r) => r === 0 || !filters || passes(shows(r), filters))
  const shownCount = shown.filter((s, r) => r > 0 && s).length
  // cells selected: what they add up to, as Excel's status bar says (the header and hidden rows left out)
  const stats = (() => {
    if (!sel || !multi(sel)) return null
    let count = 0
    const nums: number[] = []
    const syms = new Set<string>()
    for (let r = Math.max(1, sel.r0); r <= sel.r1; r++) {
      if (!shown[r]) continue
      const row = shows(r) ?? []
      for (let c = sel.c0; c <= sel.c1; c++) {
        const v = String(row[c] ?? '').trim()
        if (!v) continue
        count++
        const n = numberIn(v)
        if (n === null) continue
        nums.push(n)
        const set = settingOf(metaRef.current, c)
        syms.add(set?.type === 'currency' ? set.symbol || '€' : '')
      }
    }
    if (!count) return null
    const money = syms.size === 1 && [...syms][0] ? { type: 'currency' as const, symbol: [...syms][0] } : null
    const say = (n: number) => (money ? display(String(Math.round(n * 100) / 100), money).text : n.toLocaleString('en-US', { maximumFractionDigits: 2 }))
    const sum = nums.reduce((a, n) => a + n, 0)
    return { count, numbers: nums.length, sum: say(sum), average: nums.length ? say(sum / nums.length) : '', min: nums.length ? say(Math.min(...nums)) : '', max: nums.length ? say(Math.max(...nums)) : '' }
  })()
  const openFilter = () => {
    setFilters(f => f ?? Array(cols).fill(''))
    requestAnimationFrame(() => grid.current?.querySelector<HTMLInputElement>('input[data-filter="0"]')?.focus())
  }
  const setFilter = (c: number, v: string) => setFilters(f => Array.from({ length: cols }, (_, j) => (j === c ? v : (f?.[j] ?? ''))))
  /** The next row shown, up or down from r (the header, row 0, is always shown). */
  const nextShown = (r: number, step: 1 | -1) => {
    for (let i = r + step; i >= 0 && i < rows.length; i += step) if (shown[i]) return i
    return -1
  }
  /** A change that takes cells away or moves them all, said with an Undo: the rows, the columns' settings, the filter and
   *  the charts as they were. (Ctrl+Z is the board's own, and knows nothing of what's in a table.) Once something has
   *  been typed or come in since, Undo would take that back too: it says so instead. */
  const undoable = (say: string, run: () => (() => void) | void) => {
    const was = { rows: rowsRef.current, meta: metaRef.current, filters }
    const chartsBack = run()
    const now = rowsRef.current
    board.toast(say, {
      label: 'Undo',
      run: () => {
        if (rowsRef.current !== now) return board.toast('The table has changed since, so it stays as it is')
        change(was.rows, was.meta)
        setFilters(was.filters)
        chartsBack?.()
      },
    })
  }
  const sortBy = (c: number, desc = false) =>
    undoable(`Sorted by ${rows[0]?.[c]?.trim() || `column ${c + 1}`}, ${desc ? 'Z to A' : 'A to Z'}`, () => change(sortRows(rows, c, desc, values?.map(r => r.map(x => x.value)))))
  const set = (r: number, c: number, v: string) => change(rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)))
  // rows and columns put in or taken out: formulas, charts of the table and the filter boxes keep to their cells
  const moved = (m: TableMove) => {
    const chartsBack = chartsFollow(board, rf.getNodes(), data.ref, rows, m)
    if (m.axis === 'col') setFilters(f => f && (m.n > 0 ? [...f.slice(0, m.at), '', ...f.slice(m.at)] : f.filter((_, i) => i !== m.at)))
    return chartsBack
  }
  const addRow = (at = rows.length) => (change(insertRow(rows, at)), moved({ axis: 'row', at, n: 1 }))
  const addCol = () => change(rows.map((row, i) => [...row, i === 0 ? `Column ${cols + 1}` : '']))
  const dropRow = (r: number) => rows.length > 1 && undoable('Row deleted', () => (change(removeRow(rows, r)), moved({ axis: 'row', at: r, n: -1 })))
  const dropCol = (c: number) => cols > 1 && undoable(`${rows[0]?.[c]?.trim() || `Column ${c + 1}`} deleted`, () => (change(removeColumn(rows, c), metaDrop(metaRef.current, c)), moved({ axis: 'col', at: c, n: -1 })))

  /** A block's cells emptied: never the header, nor a row the filter hides (the person can't see it go). */
  const emptyBlock = (g: Range) => {
    const gone = (r: number, c: number) => r >= Math.max(1, g.r0) && r <= g.r1 && shown[r] && c >= g.c0 && c <= g.c1
    if (!rows.some((row, r) => row.some((v, c) => v && gone(r, c)))) return
    undoable(`${rangeName(g)} emptied`, () => change(rows.map((row, r) => row.map((v, c) => (gone(r, c) ? '' : v)))))
  }

  // ---- selecting a block of cells: a drag across them, or Shift+click; Claude sees it too ----
  const select = (g: Range | undefined) => tableLive.set(data.ref, { selection: g })
  useEffect(() => {
    const up = () => (dragging.current = false)
    addEventListener('mouseup', up)
    return () => removeEventListener('mouseup', up)
  }, [])
  // the block stays while the person answers Claude about it (the Questions card, Tell Claude, another card): only a
  // click on empty board or in another table lets it go (and Esc)
  useEffect(() => {
    if (!sel) return
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement
      const otherTable = !!el.closest?.('.tbl-grid') && !grid.current?.contains(el)
      // (the cards sit inside the board: empty board is the board outside any card, arrow or panel)
      const emptyBoard = !!el.closest?.('.react-flow') && !el.closest?.('.react-flow__node, .react-flow__edge, .react-flow__panel')
      if (!otherTable && !emptyBoard) return
      anchor.current = null
      select(undefined)
    }
    addEventListener('pointerdown', away, true)
    return () => removeEventListener('pointerdown', away, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!sel, data.ref])
  // with a block selected (no cell being typed in): Ctrl+C copies it for Excel, Delete empties it, Esc lets it go
  useEffect(() => {
    if (!multi(sel)) return
    const key = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null
      if (el && el.closest('input, textarea, select, [contenteditable="true"]')) return
      const g = sel!
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'c') {
        // (the rows a filter hides are left out, as they are of the sum shown)
        const out = rows.flatMap((_, r) => (r >= g.r0 && r <= g.r1 && shown[r] ? [shows(r).slice(g.c0, g.c1 + 1).map((v, j) => display(v, r ? settingOf(meta, g.c0 + j) : null).text)] : []))
        board.copy(toTsv(out), `Copied ${rangeName(g)}. Paste it into Excel`)
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        emptyBlock(g)
      } else if (e.key === 'Escape' && escFree()) select(undefined)
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  })
  const pressCell = (e: React.MouseEvent, r: number, c: number) => {
    if (e.button !== 0) return
    if (e.shiftKey && anchor.current) {
      e.preventDefault()
      ;(document.activeElement as HTMLElement | null)?.blur()
      return select(block(anchor.current, { r, c }))
    }
    anchor.current = { r, c }
    dragging.current = true
    select(block(anchor.current, anchor.current))
  }
  const overCell = (e: React.MouseEvent, r: number, c: number) => {
    const a = anchor.current
    if (!dragging.current || !(e.buttons & 1) || !a || (a.r === r && a.c === c)) return
    e.preventDefault()
    ;(document.activeElement as HTMLElement | null)?.blur()
    select(block(a, { r, c }))
  }

  // ---- a walk-through: the cells of each step lit, scrolled into view ----
  useEffect(() => {
    const g = step?.cells[0]
    if (g) grid.current?.querySelector(`[data-cell="${g.r0}:${g.c0}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [step])
  // a walk-through is a mode of its own: the table in Focus, the rest folded aside, until Done (Focus the person had
  // on already is left as it was)
  const guideFocused = useRef(false)
  useEffect(() => {
    if (guide && !focusing) {
      guideFocused.current = true
      board.toggleFocus(id)
    } else if (!guide && guideFocused.current) {
      guideFocused.current = false
      if (focusing) board.toggleFocus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!guide])
  const guideAt = (r: number, c: number) => (step ? step.cells.findIndex(g => inRange(g, r, c)) : -1)
  const goTo = (at: number) => guide && tableLive.set(data.ref, { guide: at >= guide.steps.length ? undefined : { ...guide, at: Math.max(0, at) } })

  const onKey = (e: React.KeyboardEvent<HTMLElement>, r: number, c: number) => {
    e.stopPropagation()
    if (e.key === 'Tab') {
      e.preventDefault()
      tabFrom.current ??= c
      if (e.shiftKey) return c > 0 ? focusCell(r, c - 1) : r > 0 && focusCell(r - 1, cols - 1)
      if (c < cols - 1) return focusCell(r, c + 1)
      tabFrom.current = 0
      const below = nextShown(r, 1)
      if (below < 0) {
        addRow()
        return focusCell(rows.length, 0)
      }
      return focusCell(below, 0)
    }
    // Enter goes down; after Tab, Tab, Enter it goes back to the column the row was started in (as Excel does)
    const from = tabFrom.current
    if (/^(Enter|Arrow|Escape)/.test(e.key)) tabFrom.current = null
    if (e.key === 'Enter') {
      e.preventDefault()
      if (e.shiftKey) return r > 0 && focusCell(nextShown(r, -1), c)
      const below = nextShown(r, 1)
      if (below < 0) {
        addRow()
        return focusCell(rows.length, from ?? c)
      }
      return focusCell(below, from ?? c)
    }
    // (a dropdown's own arrows choose; Alt+Down opens it)
    if (e.currentTarget instanceof HTMLSelectElement && /^Arrow(Up|Down)$/.test(e.key)) return
    if (e.key === 'ArrowDown' && nextShown(r, 1) > 0) return e.preventDefault(), focusCell(nextShown(r, 1), c)
    if (e.key === 'ArrowUp' && r > 0) return e.preventDefault(), focusCell(nextShown(r, -1), c)
    if (e.key === 'Escape') {
      e.currentTarget.blur()
      save()
    }
  }

  // a block copied from Excel (or a Markdown table) fills the cells from this one, adding rows and columns as needed
  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>, r: number, c: number) => {
    const text = e.clipboardData.getData('text/plain')
    if (!text.includes('\t') && !text.includes('\n')) return
    e.preventDefault()
    const block = rowsFromText(text)
    const next = rows.map(row => [...row])
    block.forEach((line, i) => {
      next[r + i] ??= Array(cols).fill('')
      line.forEach((v, j) => (next[r + i][c + j] = v))
    })
    const put = () => (change(next), next.length > rows.length ? moved({ axis: 'row', at: rows.length, n: next.length - rows.length }) : undefined)
    // (over cells with something in them: said, with an Undo)
    if (block.some((line, i) => line.some((_, j) => rows[r + i]?.[c + j]?.trim()))) undoable('Pasted over what was there', put)
    else put()
  }

  const copy = () => board.copy(toTsv(rows), 'Copied. Paste it into Excel')
  const keepTitle = async (v: string | null) => {
    setNaming(false)
    if (v === null || !v.trim() || v.trim() === t?.title) return
    try {
      await save()
      const r = await post<TableData>('/api/tables/rename', { path: data.ref, title: v })
      tableLive.move(data.ref, r.path)
      board.retarget(id, r.path)
    } catch (e: any) {
      board.toast(e.message)
    }
  }

  // the column whose settings are open (Format this column…), by its heading
  const [formatCol, setFormatColState] = useState<number | null>(null)
  const formatAt = useRef(0)
  const setFormatCol = (c: number | null) => {
    if (c !== null) formatAt.current = Date.now()
    setFormatColState(c)
  }
  const headingOf = (c: number) => grid.current?.querySelector(`[data-cell="0:${c}"]`)?.closest('td')

  // Ask Claude about this: a chat listening for the board is woken with the cells named
  const ask = async (g: Range) => {
    const cellText = rows[g.r0]?.[g.c0] ?? ''
    const formula = !multi(g) && cellText.startsWith('=')
    const what = multi(g) ? `cells ${rangeName(g)}` : `cell ${rangeName(g)}${formula ? ` (${cellText})` : cellText ? ` ("${cellText.slice(0, 80)}")` : ' (empty)'}`
    // a formula or a block: how it works; one plain cell: what it is, and anything worth knowing about it
    const asking = multi(g) || formula ? 'walk me through how it works' : 'tell me about it'
    try {
      const text = `About ${what} in the table "${title}": ${asking}, on the board.`
      const r = await post<{ told: string[]; at: string }>('/api/agent/ping', { text, about: title })
      if (r.told.length) board.toast('Asked Claude. It will walk you through it')
      else nobodyListening(board.toast, { text, about: title, at: r.at })
    } catch (e: any) {
      board.toast(e.message)
    }
  }

  // what was right-clicked: a cell's menu is only about it, its row and its column (the card's own menu is the title's)
  const [at, setAt] = useState<{ r: number; c: number } | null>(null)
  const insertCol = (at: number) => (change(insertColumn(rows, at, `Column ${cols + 1}`), metaInsert(metaRef.current, at)), moved({ axis: 'col', at, n: 1 }))
  const colName = (c: number) => rows[0]?.[c]?.trim() || `column ${c + 1}`
  const block_ = at && sel && multi(sel) && inRange(sel, at.r, at.c) ? sel : null
  const repeats = (c: number) => {
    const seen = new Set<string>()
    for (const row of rows.slice(1)) {
      const v = String(row[c] ?? '').trim()
      if (!v) continue
      if (seen.has(v)) return true
      seen.add(v)
    }
    return false
  }
  const formulaAt = !!at && !!rows[at.r]?.[at.c]?.startsWith('=')
  const cellActions: CardAction[] = at
    ? [
        { label: `Make a chart of ${block_ ? rangeName(block_) : ''}`, icon: ChartColumn, run: () => block_ && newChart(board, id, data.ref, block_), context: true, hidden: !block_ },
        // a column whose values repeat (a team, a category, a month): a chart of the numbers added up for each
        { label: `Chart totals by ${colName(at.c)}`, icon: ChartColumn, run: () => newGroupChart(board, id, data.ref, rows, at.c, metaRef.current), context: true, hidden: !!block_ || !repeats(at.c) },
        { label: 'Ask Claude about this', icon: MessageCircleQuestion, run: () => ask(block_ ?? block(at, at)), context: true, hidden: !listening.length },
        { label: `Sort by ${colName(at.c)}, A to Z`, icon: ArrowDownAZ, run: () => sortBy(at.c), context: true, hidden: rows.length < 3, gap: !!block_ || (!!listening.length && formulaAt) },
        { label: `Sort by ${colName(at.c)}, Z to A`, icon: ArrowUpZA, run: () => sortBy(at.c, true), context: true, hidden: rows.length < 3 },
        { label: filters ? `Filter ${colName(at.c)}` : 'Filter rows', icon: Filter, run: () => (openFilter(), requestAnimationFrame(() => grid.current?.querySelector<HTMLInputElement>(`input[data-filter="${at.c}"]`)?.focus())), context: true },
        { label: 'Format this column…', icon: Paintbrush, run: () => setFormatCol(at.c), context: true },
        { label: 'Insert a row above', icon: ArrowUpToLine, run: () => addRow(Math.max(1, at.r)), context: true, hidden: at.r === 0, gap: true },
        { label: 'Insert a row below', icon: ArrowDownToLine, run: () => addRow(at.r + 1), context: true },
        { label: 'Insert a column left', icon: ArrowLeftToLine, run: () => insertCol(at.c), context: true },
        { label: 'Insert a column right', icon: ArrowRightToLine, run: () => insertCol(at.c + 1), context: true },
        { label: `Empty ${block_ ? rangeName(block_) : ''}`, icon: Eraser, run: () => block_ && emptyBlock(block_), context: true, danger: true, gap: true, hidden: !block_ },
        { label: 'Delete this row', icon: Trash2, run: () => dropRow(at.r), context: true, danger: true, gap: !block_, hidden: !!block_ || at.r === 0 || rows.length <= 2 },
        { label: `Delete ${colName(at.c)}`, icon: Trash2, run: () => dropCol(at.c), context: true, danger: true, gap: !block_ && (at.r === 0 || rows.length <= 2), hidden: !!block_ || cols <= 1 },
      ]
    : []

  const actions: CardAction[] = [
    ...cellActions,
    { label: 'Rename', icon: Heading, run: () => setNaming(true), keys: 'F2' },
    { label: 'Copy the table', icon: Copy, run: copy },
    { label: 'Open in Excel', icon: ExternalLink, run: () => save().then(() => openOutside({ kind: 'table', path: data.ref, how: 'default' })).catch(e => board.toast(e.message)), more: true },
    // (under More: a cell's own menu filters by its column, and the filter row is on the table once open)
    { label: 'Filter rows', icon: Filter, run: openFilter, hidden: !!filters, more: true },
    { label: 'Clear the filter', icon: FilterX, run: () => setFilters(null), hidden: !filters },
    {
      label: 'Delete table',
      icon: Trash2,
      danger: true,
      gap: true,
      run: async () => {
        try {
          await save()
          await post('/api/tables/archive', { path: data.ref })
          board.removeCard(id, { quiet: true })
          board.toast('Table deleted (kept in the .archive of your notes folder)')
        } catch (e: any) {
          board.toast(e.message)
        }
      },
    },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del' },
  ]

  // a column with no type set: what its cells most likely are (numbers to the right, TRUE / FALSE as boxes)
  const guessed = useMemo(() => guessColumns(rows), [rows])
  /** One cell: as its column's type has it (a box to tick, a dropdown, a number to the right), tinted by its rules. */
  const cell = (r: number, c: number, v: string) => {
    const key = `${r}:${c}`
    const setting = r > 0 ? (settingOf(meta, c) ?? guessed[c] ?? null) : null
    // a total row (=SUM over the column) is plain text: no box to tick, no dropdown
    const type = r > 0 && isTotalRow(rows[r]) && (setting?.type === 'checkbox' || setting?.type === 'choice') ? 'text' : (setting?.type ?? 'text')
    const value = values ? values[r][c].value : v
    const formula = !!values && v.startsWith('=') && v.length > 1
    // a blank first heading over row names, as an agent's comparison table has, stays blank, not "Column 1"
    const cornerOverNames = r === 0 && c === 0 && rows[0].slice(1).some(Boolean)
    const common = {
      'data-cell': key,
      'aria-label': r === 0 ? `Column ${c + 1} heading` : `${rows[0][c] || `Column ${c + 1}`}, row ${r}`,
      onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => onKey(e, r, c),
      onFocus: () => {
        setEditing(key)
        if (!dragging.current && !(sel && multi(sel) && inRange(sel, r, c))) {
          anchor.current = { r, c }
          select(block(anchor.current, anchor.current))
        }
      },
      onBlur: () => setEditing(e => (e === key ? null : e)),
    }
    if (type === 'checkbox' && !formula)
      return (
        <label className="tbl-check">
          <input type="checkbox" {...common} checked={isTicked(v)} onChange={e => set(r, c, e.target.checked ? 'TRUE' : 'FALSE')} />
        </label>
      )
    if (type === 'choice' && !formula) {
      const options = setting?.options ?? []
      return (
        <select {...common} className="tbl-choice" value={v} onChange={e => set(r, c, e.target.value)}>
          <option value="" />
          {v && !options.includes(v) && <option value={v}>{v}</option>}
          {options.map(o => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      )
    }
    const shows = display(value, setting)
    return (
      <input
        {...common}
        value={editing === key ? v : shows.text}
        // (the browser's own box, not Tip: Tip would remake the box you type in as the formula's "=" is typed)
        title={formula ? v : undefined}
        className={cn(formula && 'is-formula', values?.[r][c].error && 'is-error', shows.right && 'is-number')}
        placeholder={r === 0 && !cornerOverNames ? `Column ${c + 1}` : ''}
        spellCheck={false}
        onChange={e => set(r, c, e.target.value)}
        onBlur={e => {
          common.onBlur()
          // a date typed any way (3 Dec, 3/12/2026) is kept as Excel reads it
          if (type === 'date' && !formula) {
            const kept = stored(e.target.value, setting)
            if (kept !== e.target.value) set(r, c, kept)
          }
        }}
        onPaste={e => onPaste(e, r, c)}
        onMouseDown={() => (tabFrom.current = null)}
      />
    )
  }

  const title = t?.title || data.ref.split('/').pop()?.replace(/\.csv$/i, '') || 'Table'
  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={Table2}
      title={err ? <span className="text-destructive">{err}</span> : naming ? <TitleInput value={title} onDone={keepTitle} /> : <TitleButton title={title} empty="Table" always onName={() => setNaming(true)} />}
      subtitle={data.folded && t ? `${Math.max(0, t.rows.length - 1)} ${t.rows.length === 2 ? 'row' : 'rows'} · folded` : undefined}
      hug
      bare
      onMenuButton={() => setAt(null)}
      onContext={e => {
        const cellKey = (e.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell
        const hit = cellKey ? { r: Number(cellKey.split(':')[0]), c: Number(cellKey.split(':')[1]) } : null
        // a right-click outside the block picks that one cell, as in Excel
        if (hit && !(sel && inRange(sel, hit.r, hit.c))) select(block(hit, hit))
        setAt(hit)
      }}
      actions={actions}
      bodyClassName="table-body"
    >
      {t && (
        <div className="tbl-free">
          {filters && (
            <div className="tbl-filter-note">
              <span>{filtering ? `Showing ${shownCount} of ${rows.length - 1} rows` : 'Type in a box to show only the rows that match'}</span>
              <button type="button" onClick={() => setFilters(null)}>
                Clear the filter
              </button>
            </div>
          )}
          <div className={cn('tbl-grid', multi(sel) && 'is-picking')}>
            <table ref={grid} className="tbl" onBlur={e => !e.currentTarget.contains(e.relatedTarget as Node) && save()}>
              <tbody>
                {/* the cells' names, as in Excel: a letter over each column, a number beside each row (a click picks it all) */}
                <tr className="tbl-letters">
                  <td className="tbl-corner" />
                  {rows[0]?.map((_, c) => (
                    <td key={c}>
                      <Tip label={`Select column ${colLetters(c)}`}>
                        <button type="button" tabIndex={-1} aria-label={`Select column ${colLetters(c)}`} onClick={() => ((anchor.current = { r: 0, c }), select({ r0: 0, c0: c, r1: rows.length - 1, c1: c }))}>
                          {colLetters(c)}
                        </button>
                      </Tip>
                    </td>
                  ))}
                </tr>
                {rows.map((row, r) => (
                  <Fragment key={r}>
                    {r === 1 && filters && (
                      <tr className="tbl-filter">
                        <td className="tbl-num" />
                        {rows[0].map((h, c) => (
                          <td key={c}>
                            <input
                              data-filter={c}
                              value={filters[c] ?? ''}
                              placeholder="Filter rows"
                              aria-label={`Filter ${h.trim() || `column ${c + 1}`}`}
                              spellCheck={false}
                              onChange={e => setFilter(c, e.target.value)}
                              onKeyDown={e => {
                                e.stopPropagation()
                                if (e.key === 'Escape') setFilters(null)
                              }}
                            />
                          </td>
                        ))}
                      </tr>
                    )}
                    {shown[r] && (
                      <tr className={cn(r === 0 && 'tbl-head')}>
                        <td className="tbl-num">
                          <Tip label={`Select row ${r + 1}`} side="left">
                            <button type="button" tabIndex={-1} aria-label={`Select row ${r + 1}`} onClick={() => ((anchor.current = { r, c: 0 }), select({ r0: r, c0: 0, r1: r, c1: cols - 1 }))}>
                              {r + 1}
                            </button>
                          </Tip>
                        </td>
                        {row.map((v, c) => {
                          const setting = settingOf(meta, c)
                          // (a total row, =SUM over the column, is no item: the rules leave it out)
                          const item = r > 0 && !isTotalRow(row)
                          // its own rule first, else a whole-row rule the row meets in another column
                          const shade = item ? (shadeFor(setting, values ? values[r][c].value : v, today) ?? rowShadeFor(meta, k => (values ? values[r][k].value : row[k]) ?? '', today)) : undefined
                          const g = guideAt(r, c)
                          const Icon = r === 0 && setting?.type && setting.type !== 'text' ? TYPE_ICON[setting.type] : null
                          return (
                            <td
                              key={c}
                              data-at={cellName(r, c)}
                              className={cn(multi(sel) && inRange(sel!, r, c) && 'is-sel', shade && `shade-${shade}`, g >= 0 && `guide-${(g % GUIDE_COLORS) + 1}`, r === 0 && setting?.type && setting.type !== 'text' && 'has-type')}
                              onMouseDown={e => pressCell(e, r, c)}
                              onMouseEnter={e => overCell(e, r, c)}
                            >
                              {r === 0 && setting?.type && setting.type !== 'text' && (
                                <span className="tbl-type">{Icon && <Icon className="size-3" strokeWidth={2} />}</span>
                              )}
                              {cell(r, c, v)}
                              {r === 0 && cols > 1 && (
                                <Tip label="Delete this column">
                                  <button type="button" className="tbl-drop-col" aria-label={`Delete ${colName(c)}`} onClick={() => dropCol(c)}>
                                    <X className="size-3" strokeWidth={2} />
                                  </button>
                                </Tip>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {stats && !guide && (
            <div className="tbl-stats" aria-label="The selected cells" data-testid="tbl-stats">
              {stats.numbers > 0 && (
                <>
                  <span>
                    Sum <b>{stats.sum}</b>
                  </span>
                  <span>
                    Average <b>{stats.average}</b>
                  </span>
                  {stats.numbers > 1 && (
                    <span className="tbl-stats-more">
                      Min <b>{stats.min}</b> · Max <b>{stats.max}</b>
                    </span>
                  )}
                </>
              )}
              <span>
                Count <b>{stats.count}</b>
              </span>
            </div>
          )}
          {/* Claude's walk-through: the step's line, its cell names in their cells' colours */}
          {guide && step && (
            <div className="tbl-guide" role="group" aria-label={`${guide.by}'s walk-through`}>
              <div className="tbl-guide-top">
                <span>
                  {guide.by} · step {guide.at + 1} of {guide.steps.length}
                </span>
                <Tip label="End the walk-through"><button type="button" aria-label="End the walk-through" onClick={() => tableLive.set(data.ref, { guide: undefined })}>
                  <X className="size-3.5" strokeWidth={2} />
                </button></Tip>
              </div>
              <GuideLine step={step} />
              <div className="tbl-guide-nav">
                <button type="button" disabled={guide.at === 0} onClick={() => goTo(guide.at - 1)}>
                  Back
                </button>
                <button type="button" className="is-main" onClick={() => goTo(guide.at + 1)}>
                  {guide.at + 1 < guide.steps.length ? 'Next' : 'Done'}
                </button>
              </div>
            </div>
          )}
          {/* a column and a row are added from the table's own edges */}
          <Tip label="Add a column"><button type="button" className="tbl-edge tbl-edge-col" aria-label="Add a column" onClick={addCol}>
            <Plus className="size-3.5" strokeWidth={2} />
          </button></Tip>
          <Tip label="Add a row"><button type="button" className="tbl-edge tbl-edge-row" aria-label="Add a row" onClick={() => (addRow(), focusCell(rows.length, 0))}>
            <Plus className="size-3.5" strokeWidth={2} />
          </button></Tip>
          <Popover open={formatCol !== null && formatCol < cols} onOpenChange={o => !o && setFormatCol(null)}>
            <PopoverAnchor virtualRef={{ current: { getBoundingClientRect: () => headingOf(formatCol ?? 0)?.getBoundingClientRect() ?? new DOMRect() } }} />
            <PopoverContent
              align="start"
              className="w-72"
              onOpenAutoFocus={e => e.preventDefault()}
              // the menu it was opened from gives the cursor back to the cell as it closes: that isn't leaving the panel.
              // It closes on a click outside it, its X, or Esc (and a click in the first moments is the menu's own)
              onFocusOutside={e => e.preventDefault()}
              onPointerDownOutside={e => Date.now() - formatAt.current < 400 && e.preventDefault()}
            >
              {formatCol !== null && (
                <ColumnPanel
                  key={formatCol}
                  name={colName(formatCol)}
                  setting={settingOf(meta, formatCol)}
                  values={rows.slice(1).map(r => r[formatCol] ?? '')}
                  onChange={s => setColumn(formatCol, s)}
                  onClose={() => setFormatCol(null)}
                />
              )}
            </PopoverContent>
          </Popover>
        </div>
      )}
    </CardShell>
  )
}

// A table to read on a small screen: what its cells work out to, shown as their columns are set on the board (money,
// dates, ticks, choices, highlights). Its headings and first column stay in sight; a tap on a row shows all of it.
import { memo, useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import { totalRows, valuesOf } from '../src/lib/formula'
import { colLetters, display, guessColumns, isTicked, rowShadeFor, settingOf, shadeFor, type ColumnSetting, type TableMeta } from '../src/lib/tableFormat'
import { cn } from '../src/lib/utils'
import { Sheet } from './Sheet'

/** Rows drawn at first; the rest are a tap away (a long table is thousands of cells). */
const FIRST = 150

const today = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function Value({ v, set }: { v: string; set: ColumnSetting | null | undefined }) {
  if (set?.type === 'checkbox')
    return (
      <span className={cn('tick', isTicked(v) && 'is-on')} role="img" aria-label={isTicked(v) ? 'Ticked' : 'Not ticked'}>
        {isTicked(v) && <Check strokeWidth={3} />}
      </span>
    )
  const shown = display(v, set).text
  return set?.type === 'choice' && v.trim() ? <span className="pill">{shown}</span> : <>{shown}</>
}

/**
 * `rows` as written (a formula as its text), the first one the headings; `all`: the whole table, when `rows` is only its
 * start. `small`: as it lies on the board, nothing to tap. `plain`: a sheet of a workbook, whose first row is a row like
 * the others: it's named by column letters and row numbers, as in Excel.
 */
export const Grid = memo(function Grid({ rows, meta, all = rows, small = false, plain = false }: { rows: string[][]; meta?: TableMeta | null; all?: string[][]; small?: boolean; plain?: boolean }) {
  const [whole, setWhole] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const values = useMemo(() => (plain ? all : valuesOf(all)), [all, plain])
  const wide = useMemo(() => Math.max(1, ...rows.map(r => r.length)), [rows])
  const sets = useMemo(() => {
    const guessed = guessColumns(all)
    return Array.from({ length: wide }, (_, c) => settingOf(meta, c) ?? guessed[c])
  }, [all, meta, wide])
  const totals = useMemo(() => (plain ? new Set<number>() : totalRows(all)), [all, plain])
  const now = useMemo(today, [all])
  const cols = Array.from({ length: wide }, (_, c) => c)
  // (a total, and a workbook's cells, are plain text: no tick, no choice)
  const boxed = (c: number) => sets[c]?.type === 'checkbox' || sets[c]?.type === 'choice'
  const first = plain ? 0 : 1
  const shown = rows.slice(first, whole || small ? undefined : first + FIRST)
  const headOf = (c: number) => (plain ? colLetters(c) : rows[0]?.[c]?.trim() || colLetters(c))
  const body = (
    <table className={cn('grid-table', small && 'is-small', plain && 'is-plain', wide > 2 && !small && 'has-first')}>
      <thead>
        <tr>
          {plain && <th className="grid-n" />}
          {cols.map(c => (
            <th key={c} scope="col" className={cn(sets[c]?.type !== 'checkbox' && display('1', sets[c]).right && !plain && 'is-right')}>
              {plain ? colLetters(c) : (rows[0]?.[c] ?? '')}
            </th>
          ))}
        </tr>
      </thead>
      <tbody onClick={small ? undefined : e => {
        const tr = (e.target as HTMLElement).closest('tr')
        if (tr && !getSelection()?.toString()) setOpen(tr.sectionRowIndex + first)
      }}>
        {shown.map((_, i) => {
          const r = i + first
          const row = values[r] ?? []
          const total = totals.has(r)
          const rowShade = total ? undefined : rowShadeFor(meta, c => row[c] ?? '', now)
          return (
            <tr key={r} className={cn(total && 'is-total')}>
              {plain && <td className="grid-n">{r + 1}</td>}
              {cols.map(c => {
                const shade = total ? undefined : (shadeFor(settingOf(meta, c), row[c] ?? '', now) ?? rowShade)
                return (
                  <td key={c} className={cn(display(row[c] ?? '', sets[c]).right && 'is-right', shade && `shade-${shade}`)}>
                    <div>
                      <Value v={row[c] ?? ''} set={boxed(c) && (plain || total) ? null : sets[c]} />
                    </div>
                  </td>
                )
              })}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
  if (small) return body
  return (
    <>
      <div className="grid-scroll">{body}</div>
      {shown.length < rows.length - first && (
        <button type="button" className="more" onClick={() => setWhole(true)}>
          Show {(rows.length - first - shown.length).toLocaleString()} more rows
        </button>
      )}
      {open !== null && (
        <Sheet label={`Row ${plain ? open + 1 : open}`} onClose={() => setOpen(null)}>
          <dl className="row-all">
            {cols.map(c => (values[open]?.[c] ?? '') !== '' && (
              <div key={c}>
                <dt>{headOf(c)}</dt>
                <dd>
                  <Value v={values[open][c]} set={boxed(c) && (plain || totals.has(open)) ? null : sets[c]} />
                </dd>
              </div>
            ))}
          </dl>
        </Sheet>
      )}
    </>
  )
})

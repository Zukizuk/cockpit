// A table column's own settings, by its heading: its type (how its cells show) and its highlight rules (which cells
// are tinted). Opened from a cell's menu, Format this column…; each change shows at once and is kept beside the table.
import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { SHADES, SYMBOLS, TYPES, WHENS, ruleText, type ColumnSetting, type ColumnType, type Shade, type When } from '../lib/tableFormat'
import { cn } from '@/lib/utils'
import { Tip } from '../components/Tip'

export function ColumnPanel({ name, setting, values, onChange, onClose }: { name: string; setting: ColumnSetting | null; values: string[]; onChange: (s: ColumnSetting) => void; onClose: () => void }) {
  const s: ColumnSetting = setting ?? {}
  const type = s.type ?? 'text'
  const [when, setWhen] = useState<When>(type === 'date' ? 'overdue' : type === 'checkbox' ? 'ticked' : type === 'number' || type === 'currency' ? 'above' : 'equals')
  const [value, setValue] = useState('')
  const [shade, setShade] = useState<Shade>('red')
  const [wholeRow, setWholeRow] = useState(false)
  const needsValue = !!WHENS.find(w => w.when === when)?.value
  const setType = (t: ColumnType) => {
    const next: ColumnSetting = { ...s, type: t }
    if (t === 'currency') next.symbol = s.symbol || '€'
    else delete next.symbol
    // a list of choices starts from what the column already holds
    if (t === 'choice' && !s.options?.length) next.options = [...new Set(values.map(v => v.trim()).filter(Boolean))].slice(0, 30)
    if (t !== 'choice') delete next.options
    if (t === 'text') delete next.type
    onChange(next)
  }
  const add = () => {
    if (needsValue && !value.trim()) return
    onChange({ ...s, rules: [...(s.rules ?? []), { when, ...(needsValue ? { value: value.trim() } : {}), color: shade, ...(wholeRow ? { row: true } : {}) }] })
    setValue('')
  }
  return (
    <div
      className="col-panel"
      // the board's own keys (Delete, letters for tools) stay out while typing here
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose()
      }}
    >
      <div className="col-panel-head">
        <span>Format {name}</span>
        <button type="button" aria-label="Close" onClick={onClose}>
          <X className="size-3.5" strokeWidth={2} />
        </button>
      </div>

      <div className="col-panel-label">Type</div>
      <div className="col-types" role="radiogroup" aria-label="Column type">
        {TYPES.map(t => (
          <button key={t.type} type="button" role="radio" aria-checked={type === t.type} className={cn(type === t.type && 'is-on')} onClick={() => setType(t.type)}>
            {t.label}
          </button>
        ))}
      </div>
      {type === 'currency' && (
        <div className="col-types col-symbols" role="radiogroup" aria-label="Currency">
          {SYMBOLS.map(sym => (
            <button key={sym} type="button" role="radio" aria-checked={(s.symbol || '€') === sym} className={cn((s.symbol || '€') === sym && 'is-on')} onClick={() => onChange({ ...s, symbol: sym })}>
              {sym}
            </button>
          ))}
        </div>
      )}
      {type === 'choice' && (
        <label className="col-choices">
          <span className="col-panel-label">Choices, one a line</span>
          <textarea
            rows={Math.min(6, Math.max(3, (s.options?.length ?? 0) + 1))}
            defaultValue={(s.options ?? []).join('\n')}
            onBlur={e => onChange({ ...s, options: e.target.value.split('\n').map(o => o.trim()).filter(Boolean) })}
          />
        </label>
      )}

      <div className="col-panel-label">Highlight cells (or their rows) that…</div>
      {!!s.rules?.length && (
        <ul className="col-rules">
          {s.rules.map((r, i) => (
            <li key={i}>
              <span className={cn('col-swatch', `shade-${r.color}`)} />
              <span>{ruleText(r)}</span>
              <button type="button" aria-label={`Stop highlighting cells that ${ruleText(r)}`} onClick={() => onChange({ ...s, rules: s.rules!.filter((_, j) => j !== i) })}>
                <X className="size-3" strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="col-rule-new"
        onSubmit={e => {
          e.preventDefault()
          add()
        }}
      >
        <select aria-label="When" value={when} onChange={e => setWhen(e.target.value as When)}>
          {WHENS.map(w => (
            <option key={w.when} value={w.when}>
              {w.label}
            </option>
          ))}
        </select>
        {needsValue && <input aria-label="Value" value={value} onChange={e => setValue(e.target.value)} placeholder={type === 'date' ? '2026-12-31' : 'Enter a value'} />}
        <div className="col-shades" role="radiogroup" aria-label="Colour">
          {SHADES.map(c => (
            <Tip label={c} key={c}><button type="button" role="radio" aria-checked={shade === c} aria-label={c} className={cn('col-swatch', `shade-${c}`, shade === c && 'is-on')} onClick={() => setShade(c)} /></Tip>
          ))}
        </div>
        <Tip label="Colour the whole row, not only this cell"><label className="col-row">
          <input type="checkbox" checked={wholeRow} onChange={e => setWholeRow(e.target.checked)} />
          Whole row
        </label></Tip>
        <button type="submit" className="col-add" disabled={needsValue && !value.trim()}>
          <Plus className="size-3.5" strokeWidth={2} /> Add
        </button>
      </form>
    </div>
  )
}

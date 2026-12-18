import { useMemo, useState } from 'react'
import { useStore } from '@xyflow/react'
import { Check, ChevronUp } from 'lucide-react'
import { useBoard, type CardNode } from '../board'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tip } from '@/components/Tip'
import { cn } from '@/lib/utils'

/** Focus's bar: what Focus put aside, in a list that opens from it (a group's cards under its name, a diagram as one
 * line); a click on one brings it beside the cards in focus, again puts it back. Then Bring everything back. */
export function FocusBar() {
  const board = useBoard()
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState('')
  // (recounted when the cards change: what is aside, what was brought beside)
  const key = useStore(s => (board.focusing ? board.focusAside(s.nodes as CardNode[]).map(e => `${e.id}${e.beside ? '+' : ''}`).join(',') : ''))
  // (and again each time the list opens: a card's name can come after the card, a new note's from its file)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entries = useMemo(() => (board.focusing ? board.focusAside() : []), [key, board.focusing, open])
  if (!board.focusing) return null
  const q = find.trim().toLowerCase()
  const shown = q ? entries.filter(e => e.name.toLowerCase().includes(q) || e.group.toLowerCase().includes(q)) : entries
  const groups = [...new Set(shown.map(e => e.group))]
  const beside = entries.filter(e => e.beside).length
  return (
    <div className="focus-bar glass whitespace-nowrap" role="status">
      <span className="text-muted-foreground">Focus</span>
      {entries.length > 0 && (
        <Popover open={open} onOpenChange={o => (setOpen(o), o || setFind(''))}>
          <Tip label="The other cards, out of sight while Focus is on: bring one beside the cards in focus">
            <PopoverTrigger asChild>
              <button type="button" className="focus-bar-btn">
                Put aside · {entries.length - beside}
                {beside > 0 && <span className="text-muted-foreground">({beside} beside)</span>}
                <ChevronUp className={cn('size-3.5 transition-transform duration-150', !open && 'rotate-180')} strokeWidth={2} />
              </button>
            </PopoverTrigger>
          </Tip>
          <PopoverContent side="top" align="center" className="focus-aside w-80" aria-label="Put aside">
            <div className="focus-aside-head">Click one to bring it beside; again to put it back</div>
            {entries.length > 10 && (
              <input className="focus-aside-find" placeholder="Find a card" value={find} onChange={e => setFind(e.target.value)} autoFocus aria-label="Find a card put aside" />
            )}
            <div className="focus-aside-list">
              {groups.map(g => (
                <div key={g || ' '} role="group" aria-label={g || 'In no group'}>
                  {(g || groups.length > 1) && <div className="focus-aside-group">{g || 'In no group'}</div>}
                  {shown
                    .filter(e => e.group === g)
                    .map(e => (
                      <button key={e.id} type="button" className={cn('focus-aside-item', e.beside && 'is-beside')} aria-pressed={e.beside} onClick={() => board.bringBeside(e.id)}>
                        <span className="truncate">{e.name}</span>
                        {e.diagram && <span className="focus-aside-tag">diagram</span>}
                        {e.beside && <Check className="ml-auto size-3.5 shrink-0" strokeWidth={2} aria-label="beside" />}
                      </button>
                    ))}
                </div>
              ))}
              {!shown.length && <div className="focus-aside-none">No card put aside is called that</div>}
            </div>
          </PopoverContent>
        </Popover>
      )}
      <button type="button" onClick={() => board.toggleFocus()} className="focus-bar-btn">
        Bring everything back
      </button>
    </div>
  )
}

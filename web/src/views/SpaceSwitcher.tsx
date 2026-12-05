// The space you're in, at the top left: click for the others, a new one, rename or remove. Double-click renames.
// The space can be shared with agents (all its cards) or private (none of them, whatever else says).
// [ and ] step through them, Alt+1 to 9 jumps to one, S opens this list (App's keys).
import { useEffect, useRef, useState } from 'react'
import { Bot, Check, ChevronDown, Cloud, CopyPlus, Layers, Pencil, Plus, RefreshCw, ShieldOff, Trash2 } from 'lucide-react'
import { get } from '../api'
import { useBoard } from '../board'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { emit, onEvent } from '../lib'
import { useCommitOnce } from '../lib/useCommitOnce'

export function SpaceSwitcher() {
  const board = useBoard()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // Enter (the form) and the blur after it are one rename; Escape cancels it
  const once = useCommitOnce()
  const startEdit = () => {
    once.begin()
    setEditing(true)
  }
  const current = board.spaces.find(s => s.id === board.space) ?? board.spaces[0]

  useEffect(() => onEvent('spaces-open', () => setOpen(true)), [])
  useEffect(() => onEvent('spaces-rename', startEdit), [])
  useEffect(() => {
    if (editing) requestAnimationFrame(() => input.current?.select())
  }, [editing])

  if (editing)
    return (
      <form
        className="space-switch glass"
        onSubmit={e => {
          e.preventDefault()
          once.commit(() => {
            board.renameSpace(current.id, input.current?.value || current.name)
            setEditing(false)
          })
        }}
      >
        <Layers className="size-[15px] shrink-0 opacity-70" strokeWidth={1.75} />
        <input
          ref={input}
          defaultValue={current.name}
          maxLength={40}
          aria-label="Space name"
          className="space-name-input"
          onBlur={e => {
            const v = e.target.value || current.name
            once.commit(() => {
              board.renameSpace(current.id, v)
              setEditing(false)
            })
          }}
          onKeyDown={e => {
            if (e.key !== 'Escape') return
            e.stopPropagation()
            once.cancel()
            setEditing(false)
          }}
        />
      </form>
    )

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="space-switch glass" aria-label={`Space: ${current.name}. Change space`} onDoubleClick={startEdit}>
          <Layers className="size-[15px] shrink-0 opacity-70" strokeWidth={1.75} />
          <span className="truncate">{current.name}</span>
          {current.cloud && <Cloud className="size-[13px] shrink-0 opacity-60" strokeWidth={1.75} aria-label="kept on the VPS too" />}
          {current.agents === 'shared' && <Bot className="size-[13px] shrink-0 opacity-60" strokeWidth={1.75} aria-label="shared with agents" />}
          {current.agents === 'private' && <ShieldOff className="size-[13px] shrink-0 opacity-60" strokeWidth={1.75} aria-label="private from agents" />}
          <ChevronDown className="size-[14px] shrink-0 opacity-60" strokeWidth={1.75} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-60">
        {board.spaces.map((s, i) => (
          <DropdownMenuItem key={s.id} onSelect={() => board.switchSpace(s.id)}>
            <Check className={s.id === board.space ? '' : 'invisible'} strokeWidth={1.75} />
            <span className="truncate">{s.name}</span>
            {s.cloud && <Cloud className="opacity-50" strokeWidth={1.75} />}
            {s.agents === 'shared' && <Bot className="opacity-50" strokeWidth={1.75} />}
            {s.agents === 'private' && <ShieldOff className="opacity-50" strokeWidth={1.75} />}
            {i < 9 && <DropdownMenuShortcut>Alt {i + 1}</DropdownMenuShortcut>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => board.newSpace()}>
          <Plus strokeWidth={1.75} />
          New space
        </DropdownMenuItem>
        {/* the Cloud space extra: one space whose cards are kept on the VPS too */}
        {board.prefs.extras.cloud && !board.spaces.some(s => s.cloud) && (
          <DropdownMenuItem
            onSelect={async () => {
              const st = await get<{ host: string }>('/api/cloud').catch(() => ({ host: '' }))
              if (!st.host) {
                board.toast('Connect the cloud space first: Settings > Extras > Cloud space')
                return board.setSettingsOpen(true)
              }
              board.newSpace('Cloud', { cloud: true })
              board.toast('The cloud space: its cards are kept on the VPS too')
            }}
          >
            <Cloud strokeWidth={1.75} />
            New cloud space
          </DropdownMenuItem>
        )}
        {current.cloud && board.prefs.extras.cloud && (
          <DropdownMenuItem onSelect={() => emit('cloud-sync-now')}>
            <RefreshCw strokeWidth={1.75} />
            Sync now with the VPS
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => setTimeout(startEdit, 50)}>
          <Pencil strokeWidth={1.75} />
          Rename this space
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void board.duplicateSpace(current.id)}>
          <CopyPlus strokeWidth={1.75} />
          Duplicate this space
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            const on = current.agents === 'shared'
            board.setSpaceAgents(current.id, on ? null : 'shared')
            board.toast(on ? `${current.name} isn't shared with agents` : `${current.name} is shared with agents: Claude can read its cards`)
          }}
        >
          <Bot strokeWidth={1.75} />
          {current.agents === 'shared' ? 'Stop sharing with agents' : 'Share with agents'}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            const on = current.agents === 'private'
            board.setSpaceAgents(current.id, on ? null : 'private')
            board.toast(on ? `${current.name} isn't private any more` : `${current.name} is private: agents never see its cards`)
          }}
        >
          <ShieldOff strokeWidth={1.75} />
          {current.agents === 'private' ? 'Not private any more' : 'Private from agents'}
        </DropdownMenuItem>
        {current.id !== 'main' && (
          <DropdownMenuItem
            onSelect={() =>
              board.toast(`Remove ${current.name}? Its cards go to Main.`, { label: 'Remove', ms: 6000, run: () => board.deleteSpace(current.id) })
            }
          >
            <Trash2 strokeWidth={1.75} />
            Remove this space
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

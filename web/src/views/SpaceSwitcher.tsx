// The space you're in, at the top left: click for the others, a new one, rename or remove. Double-click renames.
// The space can be shared with agents (all its cards) or private (none of them, whatever else says). With a server of
// the user's own connected (Settings > Add-ons), it can be shown on their phone too.
// [ and ] step through them, Alt+1 to 9 jumps to one, S opens this list (App's keys).
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { Bot, Check, ChevronDown, Cloud, CloudOff, CopyPlus, Layers, Pencil, Plus, RefreshCw, ShieldOff, Smartphone, Star, Trash2 } from 'lucide-react'
import { get, post, type PhoneStatus } from '../api'
import { useReactFlow } from '@xyflow/react'
import { spaceOf, useBoard, type CardNode } from '../board'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { emit, onEvent } from '../lib'
import { dropPhoneCopy, openPhoneSettings, phoneSays, stoppedOn, usePhone } from '../lib/phone'
import { useCommitOnce } from '../lib/useCommitOnce'
import { Tip } from '../components/Tip'

export function SpaceSwitcher() {
  const board = useBoard()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const rf = useReactFlow<CardNode>()
  // (looked at as the menu opens: tucked and folded cards count too)
  const empty = open && !rf.getNodes().some(n => spaceOf(n) === board.space)
  const input = useRef<HTMLInputElement>(null)
  // Enter (the form) and the blur after it are one rename; Escape cancels it
  const once = useCommitOnce()
  const startEdit = () => {
    once.begin()
    setEditing(true)
  }
  const current = board.spaces.find(s => s.id === board.space) ?? board.spaces[0]
  // the cloud space's syncing is its add-on (Settings > Add-ons): off, the space and its cards stay, and it says it's paused
  const synced = board.prefs.extras.cloud
  const { phone } = usePhone()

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
          aria-label="Board name"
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
        <button type="button" className="space-switch glass" aria-label={`Board: ${current.name}. Change board`} onDoubleClick={startEdit}>
          <Layers className="size-[15px] shrink-0 opacity-70" strokeWidth={1.75} />
          <span className="truncate">{current.name}</span>
          {current.cloud && <CloudMark synced={synced} className="size-[13px] shrink-0 opacity-60" />}
          {current.phone && phone && <PhoneMark phone={phone} id={current.id} className="size-[13px] shrink-0 opacity-60" />}
          {current.agents === 'shared' && <Bot className="size-[13px] shrink-0 opacity-60" strokeWidth={1.75} aria-label="shared with agents" />}
          {current.agents === 'private' && <ShieldOff className="size-[13px] shrink-0 opacity-60" strokeWidth={1.75} aria-label="private from agents" />}
          <ChevronDown className="size-[14px] shrink-0 opacity-60" strokeWidth={1.75} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-60 max-h-[min(var(--radix-dropdown-menu-content-available-height),32rem)]">
        {board.spaces.map((s, i) => (
          <DropdownMenuItem key={s.id} onSelect={() => board.switchSpace(s.id)}>
            <Check className={s.id === board.space ? '' : 'invisible'} strokeWidth={1.75} />
            <span className="truncate">{s.name}</span>
            {s.cloud && <CloudMark synced={synced} className="opacity-50" />}
            {s.phone && phone && <PhoneMark phone={phone} id={s.id} className="opacity-50" />}
            {s.agents === 'shared' && <Bot className="opacity-50" strokeWidth={1.75} />}
            {s.agents === 'private' && <ShieldOff className="opacity-50" strokeWidth={1.75} />}
            {/* starred: a card's menu offers it first when moving the card (a click here stars it, without going there) */}
            <Tip label={s.starred ? 'Starred. Offered first when you move a card. Click to unstar' : 'Star it: offered first when you move a card'}><button
              type="button"
              className={cn('space-star', s.starred && 'is-on')}
              aria-label={s.starred ? `Unstar ${s.name}` : `Star ${s.name}`}
              aria-pressed={!!s.starred}
              onClick={e => {
                e.preventDefault()
                e.stopPropagation()
                board.starSpace(s.id, !s.starred)
              }}
            >
              <Star strokeWidth={1.75} />
            </button></Tip>
            {i < 9 && <DropdownMenuShortcut>Alt {i + 1}</DropdownMenuShortcut>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {/* a new board opens with its name box ready (type, Enter; Esc keeps "Board 3"), once the menu has closed and
            handed focus back (it would take it from the box) */}
        <DropdownMenuItem
          onSelect={() => {
            board.newSpace()
            setTimeout(startEdit, 160)
          }}
        >
          <Plus strokeWidth={1.75} />
          New board
        </DropdownMenuItem>
        {/* the Cloud space extra: one space whose cards are kept on the VPS too */}
        {board.prefs.extras.cloud && !board.spaces.some(s => s.cloud) && (
          <DropdownMenuItem
            onSelect={async () => {
              const st = await get<{ host: string }>('/api/cloud').catch(() => ({ host: '' }))
              if (!st.host) {
                board.toast('Connect the cloud space first: Settings > Add-ons > Cloud space')
                return board.setSettingsOpen(true)
              }
              board.newSpace('Cloud', { cloud: true })
              board.toast('The cloud space keeps its cards on the VPS too')
            }}
          >
            <Cloud strokeWidth={1.75} />
            New cloud space
          </DropdownMenuItem>
        )}
        {/* the cloud space with its add-on off: its cards stay here, its syncing waits; one click turns it on again */}
        {current.cloud && !synced && (
          <DropdownMenuItem
            onSelect={async () => {
              await post('/api/config', { extras: { cloud: true } })
              await Promise.resolve(board.reloadPrefs())
              board.toast('Syncing with the VPS again')
            }}
          >
            <RefreshCw strokeWidth={1.75} />
            Syncing is paused: turn it on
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
          Rename this board
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void board.duplicateSpace(current.id)}>
          <CopyPlus strokeWidth={1.75} />
          Duplicate this board
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* one switch (it was two: Share with agents, Private from agents) */}
        <DropdownMenuItem
          onSelect={() => {
            const on = current.agents === 'shared'
            board.setSpaceAgents(current.id, on ? null : 'shared')
            board.toast(on ? `Agents don't see ${current.name} now, only cards you select or let them see` : `Agents can see the cards on ${current.name} now`)
          }}
        >
          {current.agents === 'shared' ? <ShieldOff strokeWidth={1.75} /> : <Bot strokeWidth={1.75} />}
          {current.agents === 'shared' ? 'Stop letting agents see this' : 'Let agents see this'}
        </DropdownMenuItem>
        {/* copied to the user's own server for their phone, and only the boards they choose: no line until one is connected */}
        {phone && (
          <DropdownMenuItem
            onSelect={() => {
              board.setSpacePhone(current.id, !current.phone)
              const { id, name } = current
              if (current.phone && phone.boards.some(b => b.id === id && b.there)) board.toast(`${name} stops updating on your phone. The copy there is marked as old`, { label: 'Delete the copy', run: () => void dropPhoneCopy(board, id, name) })
              else if (current.phone) board.toast(`${name} isn't going to your phone any more`)
              // (the first one ever: how the phone opens it)
              else if (!phone.sentAt) board.toast(`${current.name} is going to your phone`, { label: 'Open it there', run: () => openPhoneSettings(board) })
              else board.toast(`${current.name} is going to your phone, and stays up to date there`)
            }}
          >
            <Smartphone strokeWidth={1.75} />
            {current.phone ? 'Stop updating on my phone' : stoppedOn(phone, current.id) ? 'Update on my phone again' : 'Show on my phone'}
          </DropdownMenuItem>
        )}
        {/* two ways: its cards kept (in Main) or taken off with it; either is one Undo away */}
        {/* (nothing on it: nothing to choose) */}
        {current.id !== 'main' && empty && (
          <DropdownMenuItem onSelect={() => board.deleteSpace(current.id)}>
            <Trash2 strokeWidth={1.75} />
            Remove this board
          </DropdownMenuItem>
        )}
        {current.id !== 'main' && !empty && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Trash2 strokeWidth={1.75} />
              Remove this board
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem onSelect={() => board.deleteSpace(current.id)}>Move its cards to Main</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => board.deleteSpace(current.id, { withCards: true })}>
                Remove its cards too
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The cloud space's mark: a cloud while it syncs with the VPS, a crossed-out one while its add-on is off (paused). */
function CloudMark({ synced, className }: { synced: boolean; className?: string }) {
  const say = synced ? 'kept on the VPS too' : 'Cloud space paused: syncing with the VPS is off (Settings > Add-ons)'
  const Icon = synced ? Cloud : CloudOff
  return (
    <Tip label={say}><span className="inline-flex">
      <Icon className={className} strokeWidth={1.75} aria-label={say} />
    </span></Tip>
  )
}

/** A board that's on the phone too: whether it's there yet, or what's in its way (then the mark is amber). */
function PhoneMark({ phone, id, className }: { phone: PhoneStatus; id: string; className?: string }) {
  const { say, bad } = phoneSays(phone, id)
  return (
    <Tip label={say}><span className="inline-flex">
      <Smartphone className={cn(className, bad && 'text-amber-500 opacity-100')} strokeWidth={1.75} aria-label={say} />
    </span></Tip>
  )
}

// A link in something you're reading (an article, a note, a page of text) asks what to do with it, instead of leaving
// Cockpit at once: read it here (beside what you're reading), put it on the board, keep it for later, open it in the
// browser, or copy it. Ctrl+click (⌘ on a Mac) still opens it in the browser straight away.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, Clock, Copy, ExternalLink, LayoutDashboard, type LucideIcon } from 'lucide-react'
import { post, type ShownEntry } from '../api'
import { useBoard } from '../board'
import { useSurface } from '../useSurface'
import { Tip } from '../components/Tip'

type Open = { url: string; title: string; x: number; y: number }

/** Where reading happens: a link inside these asks (links in Cockpit's own menus and settings don't). */
export const READING = '.md, .article, .docx'

export function LinkMenu() {
  const board = useBoard()
  const [open, setOpen] = useState<Open | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  // on the overlay stack: a menu with the keys; Esc closes it (its own listener has it first)
  useSurface('link-menu', !!open, { layer: 'menu', keys: true, esc: () => setOpen(null), el: () => menu.current })

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !/^https?:\/\//i.test(a.href) || a.origin === location.origin || e.defaultPrevented) return
      if (!a.closest(READING) || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      e.stopPropagation()
      const title = (a.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120)
      setOpen({ url: a.href, title: title && title !== a.href ? title : new URL(a.href).hostname, x: e.clientX, y: e.clientY })
    }
    addEventListener('click', onClick, true)
    return () => removeEventListener('click', onClick, true)
  }, [])

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => !menu.current?.contains(e.target as Node) && setOpen(null)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(null))
    addEventListener('pointerdown', away, true)
    addEventListener('keydown', key, true)
    requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('button')?.focus())
    return () => {
      removeEventListener('pointerdown', away, true)
      removeEventListener('keydown', key, true)
    }
  }, [open])

  if (!open) return null
  const { url, title } = open
  const reading = board.expanded
  // read here: beside what's open, so the two read side by side (or on its own, when nothing is)
  const readHere = async () => {
    board.toast('Reading the page…')
    try {
      const e = await post<ShownEntry>('/api/shown', { url, title })
      board.expand(reading ? { type: reading.type, ref: reading.ref, beside: { type: 'item', ref: e.id } } : { type: 'item', ref: e.id })
    } catch (err: any) {
      board.toast(err.message)
    }
  }
  const items: [LucideIcon, string, () => unknown][] = [
    [BookOpen, reading ? 'Read it beside this' : 'Read it here', readHere],
    [LayoutDashboard, 'Put it on the board', () => board.putOnBoard({ kind: 'link', target: url, title }).then(() => board.toast(`"${title}" is on the board`))],
    [Clock, 'Save for later', () => board.saveLater({ url, title })],
    [ExternalLink, 'Open in the browser', () => board.openLink(url)],
    [Copy, 'Copy the link', () => board.copy(url, 'The link')],
  ]
  // kept on screen: it opens down and right of the click, or up and left where there's no room
  const W = 230
  const H = 44 + items.length * 32
  const left = Math.min(open.x, innerWidth - W - 8)
  const top = open.y + H > innerHeight - 8 ? Math.max(8, open.y - H) : open.y + 6
  // (on the page itself, so it shows over the full-screen reader too)
  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={`The link ${title}`}
      className="fixed z-[60] w-[230px] rounded-lg bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
      style={{ left, top }}
      onKeyDown={e => {
        const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          buttons[(at + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
        }
      }}
    >
      <Tip label={url}><p className="truncate px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
        {title}
      </p></Tip>
      {items.map(([Icon, label, run]) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-accent focus-visible:bg-accent"
          onClick={() => {
            setOpen(null)
            void run()
          }}
        >
          <Icon className="size-3.5 text-muted-foreground" />
          {label}
        </button>
      ))}
    </div>,
    document.body,
  )
}

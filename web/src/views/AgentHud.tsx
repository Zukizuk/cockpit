// The agent lives under the space switcher: a small orb with eyes, always there, breathing. Click it, or press Enter on
// the board, and the bubble becomes the chat: it glides onto the edge of a solid panel and grows, the conversation under
// it (oldest first) and the box to type in at the bottom. The panel stays open after you send, with what the agent is
// doing in plain words; Esc, a click on the board, or a while with nobody in it folds it back into the orb. Folded,
// beside the orb you see only what the agent is doing, with an icon that pops for each kind of work (looking at the
// board, arranging cards, writing, reading files…), then its whole answer slides in at once (its words never stream in
// there: only the open conversation shows them as they come), stays long enough to read, and goes. Right-click the orb
// for who answers, each one's model and the folder (the same as Settings > Agents); the folder icon in the header picks
// the folder too. Tab (anywhere in the open panel but on a button) switches this message to the next agent that can
// answer. Beside the orb there are no boxes: words carry a halo of the board's colour, on a light frosted haze.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, useStore } from '@xyflow/react'
import { ArrowUp, Brain, Eraser, Eye, FilePen, FileText, Folder, Globe, ListTodo, Move, Paperclip, PenLine, Sparkles, Square, Terminal, X, type LucideIcon } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { get, post, type ChatSettings } from '../api'
import { useBoard, type AgentAsk } from '../board'
import { pickedOf } from '../flowMemo'
import { selectedTitles } from '../agent/bridge'
import { viewJump } from './Navigator'
import { ago, onEvent } from '../lib'
import { forClaude, isSignInError, signInHelp } from '../forClaude'
import { cn } from '@/lib/utils'
import { boardHasKeys } from '../layers'
import { useSurface } from '../useSurface'
import { orbPlain } from '../lib/orbAnswer'
import { OrbAnswer } from './OrbAnswer'
import { quickStarts, type StartKind } from '../lib/quickStarts'
import { CORNERS, cornerOf, isDrag, nearestCorner, type Corner } from '../lib/orbCorner'
import { answeredAt, DONE_FOR, orbMood, turnEnd } from '../lib/orbMood'
import { chatToOpen, clearedFrom, markCleared, spaceOfChat, unmarkCleared } from '../lib/clearedChats'
import { Tip } from '../components/Tip'

type AgentId = 'claude' | 'codex'
type Item = { kind: 'you' | 'text' | 'tool' | 'note' | 'error'; text: string; agent?: AgentId; at: number; about?: string[] }
/** space: the board space it was started in (none: an older chat, taken as Main's) */
type ChatSummary = { id: string; title: string; updatedAt: number; state: string; last?: string; space?: string }
type Turn = { agent: AgentId; model?: string; at: number; first: number; text: number; done: number }
type Chat = {
  id: string
  agent: AgentId
  cwd: string
  space?: string
  edit: boolean
  title: string
  state: 'working' | 'ready' | 'stopped' | 'failed'
  awake?: number
  sessions?: Partial<Record<AgentId, string>>
  updatedAt: number
  items: Item[]
  turns?: Turn[]
}
type AgentInfo = { id: AgentId; name: string; found: boolean; signedIn: boolean; problem: string }

const NAMES: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex' }
const CORNER_NAMES: Record<Corner, string> = { 'top-left': 'Top left', 'top-right': 'Top right', 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right' }
const ORDER: AgentId[] = ['claude', 'codex']
/** How long "Chat cleared" offers its Undo. */
const UNDO_FOR = 6_000
/** How long the open panel waits, with nothing going on and nobody in it, before it folds by itself. */
const FOLDS_AFTER = 12_000
/** How long a step's words stay beside the orb before "thinking" comes back. */
const STEP_STAYS = 4_000
const KEY = 'cockpit.hud'
const remembered = (): { open?: string; draft?: string; corner?: string; cleared?: unknown } => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}')
  } catch {
    return {}
  }
}
const remember = (patch: Record<string, unknown>) => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...remembered(), ...patch }))
  } catch {
    // only for now
  }
}
/** Notes a chat as cleared away now, or as back. */
const rememberCleared = (chat: { id: string; space?: string }, away: boolean) => {
  const cleared = clearedFrom(remembered().cleared)
  remember({ cleared: away ? markCleared(cleared, chat, Date.now()) : unmarkCleared(cleared, chat) })
}
/** A turn's last answer in words (Copy and Put on the board go under it only). */
const lastText = (said: Item[]) => [...said].reverse().find(m => m.kind === 'text')
const newer = (cur: Chat | null, c: Chat, fromEvent: boolean) => (!cur || cur.id !== c.id || (fromEvent ? c.updatedAt >= cur.updatedAt : c.updatedAt > cur.updatedAt) ? c : cur)

/** Markdown as plain words (see orbAnswer.ts). */
export const plain = orbPlain


const MAKE = new Set(['addSticky', 'addTable', 'addPage', 'addSection', 'addRows', 'jot', 'show', 'draw', 'makeChart', 'newSpace', 'ask', 'propose', 'addLink'])
const ARRANGE = new Set([
  'tidy',
  'placeNextTo',
  'moveToSection',
  'moveToSpace',
  'fitSection',
  'connectTo',
  'focusOn',
  'fold',
  'unfold',
  'tuck',
  'putOnShelf',
  'foldSection',
  'tuckSection',
  'sortBy',
  'compare',
  'bringBack',
  'switchSpace',
  'putSectionOnShelf',
])
const WRITE = new Set(['setText', 'append', 'setCell', 'setRows', 'rename', 'renameSpace', 'setColor', 'highlight', 'setColumnType', 'walkThrough', 'comment', 'setSectionTitle'])
const REMOVE = new Set(['remove', 'removeSection', 'removeRow', 'eraseDrawing', 'disconnect', 'clearHighlights'])

/**
 * What a step is, in plain words with an icon, from its one line ("board_act: tidy c3, addSticky",
 * "Read: C:/x/plan.md", "run: npm test"): the kind of work, not the tool's name.
 */
export function activity(line: string): { icon: LucideIcon; words: string } {
  const [tool, rest = ''] = line.split(/:\s(.*)/s)
  const t = tool.toLowerCase()
  if (t === 'board_snapshot' || t === 'board_query') return { icon: Eye, words: 'looking at the board' }
  if (t === 'board_act') {
    const actions = rest.split(',').map(s => s.trim().split(' ')[0])
    if (actions.some(a => REMOVE.has(a))) return { icon: Eraser, words: 'taking cards off' }
    if (actions.some(a => MAKE.has(a))) return { icon: Sparkles, words: 'making cards' }
    if (actions.some(a => WRITE.has(a))) return { icon: PenLine, words: 'writing on the board' }
    if (actions.some(a => ARRANGE.has(a))) return { icon: Move, words: 'arranging cards' }
    if (actions.every(a => a === 'read')) return { icon: Eye, words: 'reading cards' }
    return { icon: Move, words: 'working on the board' }
  }
  if (/^(read|grep|glob|ls|notebookread)$/.test(t)) return { icon: FileText, words: 'reading files' }
  if (/^(edit|write|multiedit|notebookedit)$/.test(t) || t.startsWith('changed')) return { icon: FilePen, words: 'editing files' }
  if (/^(websearch|webfetch|web search)$/.test(t)) return { icon: Globe, words: 'searching the web' }
  if (/^(bash|run|powershell)$/.test(t)) return { icon: Terminal, words: 'running a command' }
  if (/^(todowrite|task)$/.test(t)) return { icon: ListTodo, words: 'planning' }
  return { icon: Brain, words: 'working' }
}

/** How long an answer takes to read, at a relaxed pace (and a glance away): 10 s to 45 s. */
export const readingTime = (text: string) => Math.min(45_000, Math.max(10_000, 4_000 + plain(text).split(/\s+/).length * 330))

/** Whether an answer waits on the person: it ends with a question. */
export const asks = (text: string) => /\?\s*$/.test(plain(text))

export function AgentHud() {
  const board = useBoard()
  const space = board.spaces.find(s => s.id === board.space)?.name || ''
  const spaceNow = useRef(board.space)
  spaceNow.current = board.space
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const [chat, setChat] = useState<Chat | null>(null)
  const [agents, setAgents] = useState<AgentInfo[] | null>(null)
  const [settings, setSettings] = useState<ChatSettings | null>(null)
  const [models, setModels] = useState<Record<AgentId, { id: string; name: string }[]> | null>(null)
  const [homeFolder, setHomeFolder] = useState('')
  // a folder picked while a chat is open: the next message starts a new chat there (a session stays in its folder)
  const [newChatNext, setNewChatNext] = useState(false)
  // a change of its agent's waiting for your Allow: asked here, beside the orb, not in a toast at the bottom
  // (a small queue: a second ask waits behind the first instead of replacing it)
  const [pending, setPending] = useState<AgentAsk[]>([])
  const asking = pending[0] ?? null
  const workingNow = useRef(false)
  const rf = useReactFlow()
  // the cards a message is about: the ones selected when the line opened (× drops them)
  const [about, setAbout] = useState<string[]>([])
  // what the quick starts are picked from, read as the line opens: the kinds of the cards selected, how many are shown
  const [startsFor, setStartsFor] = useState<{ selected: StartKind[]; cards: number }>({ selected: [], cards: 0 })
  const startsContext = () => {
    const shown = rf.getNodes().filter(n => !n.hidden && n.type !== 'section' && n.type !== 'tour')
    const kind = (t?: string): StartKind => (t === 'table' ? 'table' : t === 'note' ? 'note' : t === 'chart' ? 'chart' : t === 'item' ? 'file' : 'other')
    return { selected: shown.filter(n => n.selected).map(n => kind(n.type)), cards: shown.length }
  }
  // the pointer on the whisper holds it until this time (a timestamp, never forever: the whisper can vanish under the pointer)
  const [holdUntil, setHoldUntil] = useState(0)
  const [pastChats, setPastChats] = useState<ChatSummary[] | null>(null)
  // the turn just done: the cards it touched (Show me) and where the board's undo stood before and after it (Undo)
  // the chat just cleared away, while its Undo shows (before: what was kept of earlier clears, for Undo to put back)
  const [cleared, setCleared] = useState<{ chat: Chat; before: unknown } | null>(null)
  const [lastTurn, setLastTurn] = useState<{ id: string; touched: string[]; from: number; to: number } | null>(null)
  const turnNow = useRef<{ id: string; touched: Set<string>; from: number } | null>(null)
  const [agent, setAgent] = useState<AgentId>('claude')
  const [text, setText] = useState(remembered().draft || '')
  const textNow = useRef(text)
  textNow.current = text
  const [err, setErr] = useState('')
  const [now, setNow] = useState(Date.now())
  const touched = useRef(Date.now())
  const [seenAt, setSeenAt] = useState(Date.now())
  const box = useRef<HTMLTextAreaElement>(null)
  // the open conversation, and whether it keeps to its newest message (until it's scrolled up)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const anySelected = useStore(st => pickedOf(st.nodes).count > 0)
  const touch = () => (touched.current = Date.now())

  // who answers comes from Settings > Agents (read again each time the line opens, so a change there shows at once)
  // (an agent picked with Tab stays picked for the next message, through clicks on the board and back: until it's sent)
  const tabbed = useRef<AgentId | null>(null)
  const loadSettings = () =>
    get<{ chat?: ChatSettings }>('/api/config').then(
      c => {
        if (!c.chat) return
        setSettings(c.chat)
        setAgent(tabbed.current ?? c.chat.agent)
      },
      () => {},
    )
  useEffect(() => {
    // (a failed ask says nothing about the agents: the orb stays lit, and the next ask, on focus or a turn's end, says)
    get<AgentInfo[]>('/api/chats/agents').then(setAgents, () => {})
    get<Record<AgentId, { id: string; name: string }[]>>('/api/chats/models').then(setModels, () => {})
    get<{ default: string }>('/api/chats/folder').then(
      r => setHomeFolder(r.default),
      () => {},
    )
    void loadSettings()
    // (the chat it opens with: the newest of the space shown, below, whichever window it was in)
  }, [])
  // a chat changed; one started or working in another window is followed here too
  // (but only taken over when this window's chat is new and empty: never the conversation someone has open or is typing)
  useEffect(
    () =>
      onEvent('chat', (c: Chat) =>
        setChat(cur => {
          if (cur && cur.id === c.id) return newer(cur, c, true)
          const fresh = (!cur || cur.items.length === 0) && !textNow.current.trim()
          return fresh && c.state === 'working' && (!cur || cur.state !== 'working') ? c : cur
        }),
      ),
    [],
  )

  // Chats belong to the space they were started in: another space shown, its own newest chat shows (or a new one
  // starts there). A chat still working stays till it's done, and nothing typed is lost (the draft isn't the chat's).
  const chatNow = useRef(chat)
  chatNow.current = chat
  useEffect(() => {
    const cur = chatNow.current
    if (cur && (spaceOfChat(cur) === board.space || cur.state === 'working')) return
    let gone = false
    get<ChatSummary[]>('/api/chats').then(
      list => {
        if (gone) return
        const mine = chatToOpen(list, board.space, clearedFrom(remembered().cleared))
        if (!mine) return setChat(null), setNewChatNext(false), setLastTurn(null)
        get<Chat>(`/api/chats/${mine.id}`).then(
          c => {
            if (gone || spaceNow.current !== spaceOfChat(c)) return
            setChat(c)
            setNewChatNext(false)
            setLastTurn(null)
          },
          () => {},
        )
      },
      () => {},
    )
    return () => void (gone = true)
  }, [board.space])

  // where the orb sits: a corner, dragged there or picked in its menu (kept, so it's there after a reload)
  const [corner, setCorner] = useState<Corner>(() => cornerOf(remembered().corner))
  const [dragAt, setDragAt] = useState<{ x: number; y: number } | null>(null)
  const press = useRef<{ x: number; y: number; id: number; dragging: boolean } | null>(null)
  const justDragged = useRef(false)
  const orbEl = useRef<HTMLButtonElement>(null)
  /** Puts the orb in a corner; from (where it was let go) it glides there, unless motion is turned down. */
  const moveTo = (c: Corner, from?: DOMRect) => {
    setCorner(c)
    remember({ corner: c })
    if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    requestAnimationFrame(() => {
      const to = orbEl.current?.getBoundingClientRect()
      if (to) orbEl.current?.animate([{ translate: `${from.left - to.left}px ${from.top - to.top}px` }, { translate: '0 0' }], { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
    })
  }
  const endDrag = (e: React.PointerEvent | null, drop: boolean) => {
    const p = press.current
    press.current = null
    if (!p?.dragging) return
    // the click that follows the release isn't a click on the orb; when none follows (a cancel), it lapses. Ended by
    // Esc, the button is still down: the click its release makes is held off until the next press
    justDragged.current = true
    if (e) setTimeout(() => (justDragged.current = false), 0)
    const from = orbEl.current?.getBoundingClientRect()
    setDragAt(null)
    if (drop && e) moveTo(nearestCorner(e.clientX, e.clientY, innerWidth, innerHeight), from)
  }
  // while dragging, pages on cards (frames) let the pointer through: Chrome gives a frame under the pointer its release
  // even though the orb holds the pointer, and the drag never ended
  useEffect(() => {
    document.body.classList.toggle('orb-dragging', !!dragAt)
    return () => document.body.classList.remove('orb-dragging')
  }, [!!dragAt])
  // Esc while dragging: it goes back where it was (heard first, in the capture phase, so the board's own Esc doesn't
  // also act on it)
  useEffect(() => {
    if (!dragAt) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      endDrag(null, false)
    }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [!!dragAt])

  // open, the orb sits on the panel's edge, bigger; folded, in its corner: it glides between the two
  const glideFrom = useRef<DOMRect | null>(null)
  useLayoutEffect(() => {
    const el = orbEl.current
    const from = glideFrom.current
    glideFrom.current = null
    if (!el || !from || press.current?.dragging || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const to = el.getBoundingClientRect()
    const dx = from.left + from.width / 2 - (to.left + to.width / 2)
    const dy = from.top + from.height / 2 - (to.top + to.height / 2)
    const size = getComputedStyle(el).scale
    el.animate([{ translate: `${dx}px ${dy}px`, scale: from.width / el.offsetWidth }, { translate: '0 0', scale: size === 'none' ? 1 : size }], { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }, [open])

  const openNow = useRef(open)
  openNow.current = open
  const show = () => {
    if (!openNow.current) glideFrom.current = orbEl.current?.getBoundingClientRect() ?? null
    // cards selected on the board: the message is about them
    if (!open) {
      setAbout(anySelected ? selectedTitles() : [])
      setStartsFor(startsContext())
    }
    setHover(false)
    setHoldUntil(0)
    setOpen(true)
    setSeenAt(Date.now())
    touch()
    void loadSettings()
    requestAnimationFrame(() => box.current?.focus())
  }
  const fold = () => {
    if (open) glideFrom.current = orbEl.current?.getBoundingClientRect() ?? null
    // the pointer may be over the panel as it goes: no leave comes, so nothing stays held or hovered
    setHover(false)
    setHoldUntil(0)
    setOpen(false)
    setSeenAt(Date.now())
  }
  // on the overlay stack: a side panel; Esc folds it away (keeping what's half typed)
  useSurface('chat', open, { layer: 'panel', esc: fold, el: () => document.querySelector('.orb-panel') })
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      // (what's over the board has the keys, full screen or a dialog: Enter there never opens the chat under it)
      // (and Enter on a button that has the focus, a tour card's Play reached with Tab, presses the button)
      const inField = el?.closest?.('input, textarea, [contenteditable=true], button, a[href], [role="button"], [role="switch"], [role="checkbox"], [role="menuitem"], summary') || !boardHasKeys()
      if (e.key === 'Enter' && !inField && !e.ctrlKey && !e.altKey && !e.metaKey && !anySelected) {
        e.preventDefault()
        show()
      } else if (e.key === 'Tab' && open && !e.ctrlKey && !e.altKey && !e.metaKey) {
        // Tab is "the next agent" anywhere in the open line, not only in its text box: after a click on the hint or a
        // button, focus is on the page or the panel, and Tab would otherwise walk off onto the board's cards
        // (on one of the panel's own buttons, a quick start or Copy say, Tab moves on as anywhere: they're reached that way)
        const now = document.activeElement as HTMLElement | null
        if (!now || now === document.body || (now.closest?.('.orb-panel') && !now.closest('button, [tabindex]'))) {
          e.preventDefault()
          switchAgent(e.shiftKey)
        }
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  // back to the board (a click or drag anywhere else): it folds away, keeping what's half typed
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement
      if (!el.closest?.('.orb, .orb-panel, .orb-whisper, .toast, [role=menu]')) fold()
    }
    addEventListener('pointerdown', away, true)
    return () => removeEventListener('pointerdown', away, true)
  }, [open])

  const items = chat?.items || []
  const working = chat?.state === 'working'
  workingNow.current = working
  // who is signed in, asked again when a turn ends and when the window comes back (the user may have signed in
  // in a terminal meanwhile): the orb's colour comes back without a restart
  useEffect(() => {
    if (working) return
    const ask = () => get<AgentInfo[]>('/api/chats/agents').then(setAgents, () => {})
    void ask()
    addEventListener('focus', ask)
    return () => removeEventListener('focus', ask)
  }, [working])
  useEffect(() => {
    const on = (e: Event) => {
      const ask = (e as CustomEvent<AgentAsk>).detail
      if (!workingNow.current) return
      ask.claimed = true
      // (asked in the open chat, or beside the orb: both show it)
      setPending(cur => (cur.includes(ask) ? cur : [...cur, ask]))
      setHoldUntil(0)
    }
    const off = (e: Event) => setPending(cur => cur.filter(a => a !== (e as CustomEvent<AgentAsk>).detail))
    addEventListener('cockpit:agent-ask', on)
    addEventListener('cockpit:agent-ask-done', off)
    return () => {
      removeEventListener('cockpit:agent-ask', on)
      removeEventListener('cockpit:agent-ask-done', off)
    }
  }, [])
  // the turn ended (stopped, failed): nothing is waiting any more
  useEffect(() => {
    if (!working) for (const a of pending) a.deny()
  }, [working, pending])
  // a turn: what it touched on the board (not what it only read), and the undo history before and after it
  useEffect(() => onEvent('agent-touch', (d: { id: string; verb: string }) => void (d.verb !== 'reading' && turnNow.current?.touched.add(d.id))), [])
  // the chat whose turn is being tracked (so two working chats, switched between, each get their own turn)
  const trackedChat = useRef<string | null>(null)
  useEffect(() => {
    const id = working && chat ? chat.id : null
    if (trackedChat.current !== id) {
      // the turn that was running (it ended, or another chat came to the front) is closed first
      if (trackedChat.current) {
        const t = turnNow.current
        if (t) setLastTurn({ id: t.id, touched: [...t.touched], from: t.from, to: board.undoDepth() })
        turnNow.current = null
        // done while Cockpit was out of sight: its taskbar button flashes
        if (!id && document.hidden) post('/api/agent/attention').catch(() => {})
      }
      if (id) {
        turnNow.current = { id, touched: new Set(), from: board.undoDepth() }
        setLastTurn(null)
      }
    }
    trackedChat.current = id
  }, [working, chat?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const showMe = () => {
    if (!lastTurn?.touched.length) return
    const ids = lastTurn.touched.filter(id => rf.getNode(id) && !rf.getNode(id)!.hidden)
    if (!ids.length) return
    viewJump()
    void rf.fitView({ nodes: ids.map(id => ({ id })), duration: 450, padding: 0.25, maxZoom: 1 })
  }
  const undoTurn = () => {
    if (!lastTurn) return
    if (board.undoDepth() !== lastTurn.to) return board.toast("The board has changed since. Ctrl+Z takes back one change at a time")
    if (board.undoBack(lastTurn.from)) {
      board.toast(`Took back what ${NAMES[chat?.agent ?? agent]} added, moved or took off (text it wrote stays)`)
      setLastTurn(null)
    }
  }
  const loadPast = () =>
    void get<ChatSummary[]>('/api/chats').then(
      l => setPastChats(l),
      () => setPastChats([]),
    )
  const openChat = (id: string) =>
    void get<Chat>(`/api/chats/${id}`).then(
      c => {
        rememberCleared(c, false)
        setCleared(null)
        setChat(c)
        setNewChatNext(false)
        setLastTurn(null)
        remember({ open: c.id })
        show()
      },
      (e: Error) => setErr(e.message),
    )
  // a chat's card on the board: Open the chat opens it here
  useEffect(() => onEvent('open-chat', ({ id }: { id: string }) => openChat(id)))
  const lastYouIdx = items.map(i => i.kind).lastIndexOf('you')
  const you = items[lastYouIdx]
  const turnItems = items.slice(lastYouIdx + 1)
  const said = [...turnItems].reverse().find(i => i.kind === 'text')
  const failed = [...turnItems].reverse().find(i => i.kind === 'error')
  const step = [...turnItems].reverse().find(i => i.kind === 'tool')
  const who = working ? chat!.agent : agent
  const info = agents?.find(a => a.id === agent)
  const ready = !agents || (!!info && info.found && info.signedIn)
  // Tab goes round every agent that can answer here (installed and signed in), in order; Shift+Tab goes back
  const usable = ORDER.filter(a => !agents || agents.some(x => x.id === a && x.found && x.signedIn))
  const nextAgent = (back = false) => {
    const list = usable.length ? usable : ORDER
    const i = list.indexOf(agent)
    return list[(i + (back ? -1 : 1) + list.length) % list.length]
  }
  const switchAgent = (back = false) => {
    const to = nextAgent(back)
    tabbed.current = to === settings?.agent ? null : to
    setAgent(to)
    box.current?.focus()
  }
  const lastWordsAt = Math.max(said?.at ?? 0, failed?.at ?? 0)
  const waitsOnYou = !working && !!(failed || (said && asks(said.text))) && lastWordsAt > seenAt

  // speaking: its words are still coming in (they grew a moment ago)
  const saidLen = useRef({ len: 0, at: 0 })
  if (said && said.text.length !== saidLen.current.len) saidLen.current = { len: said.text.length, at: Date.now() }
  const speaking = working && now - saidLen.current.at < 1200

  const lastAt = items.length ? items[items.length - 1].at : 0
  const alive = working || open || now - lastAt < 45_000 || waitsOnYou
  useEffect(() => {
    if (!alive) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [alive])
  useEffect(() => setNow(Date.now()), [lastAt])
  useEffect(() => {
    if (open) touch()
  }, [lastAt, open, working])
  // open with nothing going on and nobody in it: folds after a while by itself
  const busyHere = hover || (focused && !!text.trim())
  // (an answer that came in while it was open stays its reading time)
  const foldsAfter = said && lastWordsAt > seenAt ? Math.max(FOLDS_AFTER, readingTime(said.text)) : FOLDS_AFTER
  // (on one of its buttons, Copy say: someone is in it)
  const onPanel = () => document.activeElement !== box.current && !!document.activeElement?.closest('.orb-panel')
  useEffect(() => {
    if (open && !working && !waitsOnYou && !busyHere && !cleared && !onPanel() && now - touched.current > foldsAfter) fold()
  }, [now, open, working, waitsOnYou, busyHere, !!cleared])

  // what it's doing, in plain words: waking up (nothing back yet), a step, replying, thinking
  const waking = working && !chat?.awake && turnItems.length === 0 && !chat?.sessions?.[chat.agent]
  const stepNow = working && step && now - step.at < STEP_STAYS ? activity(step.text) : null
  // a long turn says how long it's been, so it doesn't look stuck
  const took = working && you ? Math.floor((now - you.at) / 1000) : 0
  const doing = waking ? { icon: Brain, words: 'waking up' } : speaking ? { icon: PenLine, words: 'replying' } : (stepNow ?? (working ? { icon: Brain, words: 'thinking' } : null))
  // done: a happy look for a moment after a turn ends with an answer (not one that ended in an error)
  const wasWorking = useRef(working)
  const endedAt = useRef(0)
  endedAt.current = turnEnd(wasWorking.current, working, endedAt.current, Date.now())
  wasWorking.current = working
  const doneAt = answeredAt(endedAt.current, !!said, !!failed)
  // in the open chat its question is there to read, so it needn't call for you; and its happy look comes before
  // listening, until you type
  const listening = open && focused && (!!text.trim() || now - doneAt >= DONE_FOR)
  const mood = orbMood({ off: !!agents && !ready, needsYou: !!asking || (waitsOnYou && !open), waking, speaking, stepping: !!stepNow, working, listening, answeredAt: doneAt, now })
  // what the orb's name says of its state when there's no doing words beside it
  const moodWords = mood === 'attention' ? ': needs you' : mood === 'off' ? ': not installed or not signed in' : ''

  // the answer, once given: slides in beside the orb, stays its reading time (or until seen, if it waits on you), goes
  // (what it said after your last message: by place, not by time, as an answer can come in the same millisecond)
  const answer = !working && said ? said : null
  const answerLeft = answer ? answer.at + readingTime(answer.text) - now : 0
  // the pointer on it holds it (to reach Show me or Undo), and a moment after it leaves
  const left = Math.max(answerLeft, holdUntil - now)
  const showAnswer = !open && answer && (waitsOnYou || (lastWordsAt > seenAt - 1 && left > 0))
  const answerFade = waitsOnYou ? 1 : Math.max(0, Math.min(1, left / 1200))
  const showError = !open && failed && waitsOnYou
  // the orb wears the colour of whoever is speaking: the one working, or the one whose answer is showing
  const face: AgentId = working ? chat!.agent : (showAnswer || showError) && chat ? (answer?.agent ?? failed?.agent ?? chat.agent) : agent

  const catchUp = (id: string) =>
    void get<Chat>(`/api/chats/${id}`).then(
      c => setChat(cur => newer(cur, c, true)),
      () => {},
    )
  const send = async () => {
    const t = text.trim()
    if (!t) return
    if (working) return setErr(`${NAMES[chat!.agent]} is still working. Stop it first (■ beside the box)`)
    setErr('')
    setText('')
    remember({ draft: '' })
    // sent: the panel stays open, at its newest message
    setCleared(null)
    setStartsFor(s => ({ ...s, selected: [] }))
    follow.current = true
    touch()
    box.current?.focus()
    try {
      const c = chat && !newChatNext ? await post<Chat>(`/api/chats/${chat.id}/send`, { text: t, agent, space, about }) : await post<Chat>('/api/chats', { agent, text: t, space, spaceId: board.space, about })
      setAbout([])
      setNewChatNext(false)
      setChat(cur => newer(cur, c, false))
      remember({ open: c.id })
      catchUp(c.id)
      // the next message goes to the one set in Settings again (Tab was for this one)
      tabbed.current = null
      if (settings) setAgent(settings.agent)
    } catch (e: any) {
      setErr(e.message)
      // back in the line, unless something new was typed meanwhile (that stays); the agent chosen stays too
      setText(cur => {
        const back = cur.trim() ? cur : t
        remember({ draft: back })
        return back
      })
      show()
    }
  }
  const stop = () => chat && post(`/api/chats/${chat.id}/stop`).catch((e: Error) => setErr(e.message))
  // Clear chat: an empty conversation, at once. The chat stays in Past chats, and Undo opens it again
  const clearChat = () => {
    if (!chat || working) return
    setCleared({ chat, before: remembered().cleared })
    rememberCleared(chat, true)
    setChat(null)
    setNewChatNext(false)
    setLastTurn(null)
    setErr('')
    remember({ open: '' })
    touch()
    // (from the orb's menu while folded: the chat opens, so its Undo is in view)
    if (open) box.current?.focus()
    else show()
  }
  const undoClear = () => {
    if (!cleared) return
    follow.current = true
    setChat(cleared.chat)
    setCleared(null)
    remember({ open: cleared.chat.id, cleared: cleared.before })
    touch()
    box.current?.focus()
  }
  useEffect(() => {
    if (!cleared) return
    // (held while the pointer or the focus is on it: never gone from under a press)
    const t = setInterval(() => document.querySelector('.orb-undo:is(:hover, :focus-within)') || setCleared(null), UNDO_FOR)
    return () => clearInterval(t)
  }, [cleared])
  useEffect(() => setCleared(null), [board.space])
  const type = (t: string) => {
    setText(t)
    remember({ draft: t })
    touch()
  }

  // the box grows, a chip or Undo comes under the conversation: it still ends at its newest message
  useEffect(() => {
    const el = log.current
    if (!open || !el) return
    const seen = new ResizeObserver(() => follow.current && (el.scrollTop = el.scrollHeight))
    seen.observe(el)
    return () => seen.disconnect()
  }, [open, chat?.id])
  // Stop goes back to Send when the turn ends: the focus goes to the box, not onto a button that does nothing
  useLayoutEffect(() => {
    if (!working && document.activeElement?.matches('.orb-send')) box.current?.focus()
  }, [working])

  // the same settings as Settings > Agents, from the orb's menu and the line
  const saveChat = async (patch: Partial<Omit<ChatSettings, 'models'>> & { models?: Partial<ChatSettings['models']> }) => {
    try {
      const c = await post<{ chat?: ChatSettings }>('/api/config', { chat: patch })
      if (c.chat) {
        setSettings(c.chat)
        if (patch.agent) tabbed.current = null
        setAgent(tabbed.current ?? c.chat.agent)
      }
      return c.chat
    } catch (e: any) {
      setErr(e.message)
    }
  }
  const folderNow = chat && !newChatNext ? chat.cwd : settings?.cwd || homeFolder
  const useFolder = async (cwd: string) => {
    const saved = await saveChat({ cwd })
    if (saved && chat) setNewChatNext((saved.cwd || homeFolder) !== chat.cwd)
  }
  const chooseFolder = async () => {
    try {
      const r = await post<{ path?: string }>('/api/chats/folder', { at: folderNow })
      if (r.path) await useFolder(r.path)
    } catch (e: any) {
      setErr(e.message)
    }
  }
  const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p

  // the conversation, oldest turn first; within a turn, in the order it happened (you, what it did, what it said)
  const turns = useMemo(() => {
    const out: { you?: Item; did: string[]; said: Item[]; at: number }[] = []
    for (const m of items) {
      if (m.kind === 'you' || !out.length) out.push({ you: m.kind === 'you' ? m : undefined, did: [], said: [], at: m.at })
      const t = out[out.length - 1]
      if (m.kind === 'tool') t.did.push(activity(m.text).words)
      else if (m.kind === 'text' || m.kind === 'error' || m.kind === 'note') t.said.push(m)
    }
    return out
  }, [items])
  // the open conversation stays at its newest message as words come in, unless it was scrolled up
  useLayoutEffect(() => {
    if (open) follow.current = true
  }, [open, chat?.id])
  useLayoutEffect(() => {
    if (open && follow.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [open, items, working, lastTurn])
  const copyAnswer = (t: string) => void board.copy(t, 'Copied the answer')
  // a sticky note brought into view, with the answer's Markdown, shown formatted (no cursor in it: it isn't being written)
  const putAnswer = async (t: string) => {
    if (await board.newSticky(t.trim(), { background: true })) board.toast('Put on the board')
  }
  const DoingIcon = doing?.icon
  // the turn just done: Show me and Undo, beside the orb and under the answer in the open chat
  const turnButtons = !working && lastTurn && lastTurn.id === chat?.id && (lastTurn.touched.length > 0 || lastTurn.to > lastTurn.from) && (
    <>
      {lastTurn.touched.length > 0 && (
        <Tip label="Brings the cards it changed into view"><button type="button" onClick={showMe}>
          Show me
        </button></Tip>
      )}
      {lastTurn.to > lastTurn.from && (
        <Tip label="Takes back the cards it added, moved or took off (text it wrote stays)"><button type="button" onClick={undoTurn}>
          Undo
        </button></Tip>
      )}
    </>
  )
  // the pending ask (first of the queue), in the whisper and also in the open panel: nobody is left unable to answer
  const askView = asking && (
    <span className="orb-ask" onClick={e => e.stopPropagation()}>
      <span className="orb-words is-ask">
        {asking.text.replace(/^Claude wants/, `${NAMES[who]} wants`)}
        {pending.length > 1 ? ` (${pending.length - 1} more waiting)` : ''}
      </span>
      <span className="orb-ask-buttons">
        <button type="button" className="orb-allow" onClick={asking.allow}>
          {asking.button}
        </button>
        {!asking.strict && (
          <Tip label="This chat stops asking before it changes things (sharing is still asked); each change says so, with Undo"><button type="button" onClick={asking.goAhead}>
            Don't ask again
          </button></Tip>
        )}
        <button type="button" onClick={asking.deny}>
          No
        </button>
      </span>
    </span>
  )

  return (
    <>
      <ContextMenu onOpenChange={o => o && loadPast()}>
        <ContextMenuTrigger asChild>
          <Tip label={open ? 'Fold away (Esc)' : `Talk to ${NAMES[agent]} (Enter). Drag it to another corner, or right-click for Move to`}><button
            ref={orbEl}
            type="button"
            className={cn('orb', `is-${mood}`, `is-${face}`, `at-${corner}`, open && 'is-open', dragAt && 'is-dragging')}
            style={dragAt ? { left: dragAt.x - 18, top: dragAt.y - 18, right: 'auto', bottom: 'auto' } : undefined}
            aria-label={`${NAMES[who]}${doing ? `: ${doing.words}` : moodWords}. ${open ? 'Fold away' : 'Talk (Enter)'}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onPointerDown={e => {
              if (e.button !== 0) return
              justDragged.current = false
              press.current = { x: e.clientX, y: e.clientY, id: e.pointerId, dragging: false }
              // held from the press: a quick drag leaves the small orb before it counts as one, and its moves must still come here
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={e => {
              const p = press.current
              if (!p || p.id !== e.pointerId) return
              // the button let go without a pointerup (another button still down: the browser sends a move instead)
              if (!(e.buttons & 1)) return endDrag(e, true)
              if (!p.dragging) {
                if (!isDrag(p.x, p.y, e.clientX, e.clientY)) return
                p.dragging = true
                if (open) fold()
              }
              setDragAt({ x: e.clientX, y: e.clientY })
            }}
            onPointerUp={e => endDrag(e, true)}
            onPointerCancel={e => endDrag(e, false)}
            onClick={() => {
              // the click that ends a drag isn't a click on the orb
              if (justDragged.current) return void (justDragged.current = false)
              if (open) fold()
              else show()
            }}
          >
            <span className="orb-glow" />
            <span className="orb-body" />
            <span className="orb-eyes">
              <i />
              <i />
            </span>
          </button></Tip>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-56" aria-label="The chat">
          <ContextMenuLabel>Answers</ContextMenuLabel>
          <ContextMenuRadioGroup value={settings?.agent ?? agent} onValueChange={v => void saveChat({ agent: v as AgentId })}>
            {ORDER.map(a => (
              <ContextMenuRadioItem key={a} value={a}>
                {NAMES[a]}
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
          <ContextMenuSeparator />
          {ORDER.map(a => (
            <ContextMenuSub key={a}>
              <ContextMenuSubTrigger>
                {NAMES[a]}'s model
                <span className="ml-auto pl-3 text-xs text-muted-foreground">{models?.[a]?.find(m => m.id === (settings?.models[a] || ''))?.name || 'Default'}</span>
              </ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuRadioGroup value={settings?.models[a] || ''} onValueChange={v => void saveChat({ models: { [a]: v } })}>
                  {(models?.[a] || [{ id: '', name: 'Default' }]).map(m => (
                    <ContextMenuRadioItem key={m.id} value={m.id}>
                      {m.name}
                    </ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
          ))}
          <ContextMenuSeparator />
          <Tip label={folderNow}><ContextMenuLabel className="truncate font-normal text-muted-foreground">
            Works in {folderName(folderNow) || 'Cockpit'}
          </ContextMenuLabel></Tip>
          <ContextMenuItem onSelect={() => void chooseFolder()}>Choose a folder…</ContextMenuItem>
          {!!settings?.cwd && <ContextMenuItem onSelect={() => void useFolder('')}>Back to the Cockpit folder</ContextMenuItem>}
          <ContextMenuSeparator />
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              Move to
              <span className="ml-auto pl-3 text-xs text-muted-foreground">{CORNER_NAMES[corner]}</span>
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuRadioGroup value={corner} onValueChange={v => moveTo(cornerOf(v))}>
                {CORNERS.map(c => (
                  <ContextMenuRadioItem key={c} value={c}>
                    {CORNER_NAMES[c]}
                  </ContextMenuRadioItem>
                ))}
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!chat || working} onSelect={clearChat}>
            Clear chat
          </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger disabled={!pastChats?.length}>Past chats</ContextMenuSubTrigger>
          <ContextMenuSubContent className="max-w-80">
            {/* this space's chats first; another space's opens with its space */}
            {(pastChats || []).filter(p => spaceOfChat(p) === board.space).slice(0, 12).map(p => (
              <ContextMenuItem key={p.id} onSelect={() => openChat(p.id)} className={cn(p.id === chat?.id && 'font-medium')}>
                <span className="min-w-0 flex-1 truncate">{p.title || 'Untitled'}</span>
                <span className="pl-3 text-xs text-muted-foreground">{ago(p.updatedAt)}</span>
              </ContextMenuItem>
            ))}
            {(pastChats || []).some(p => spaceOfChat(p) !== board.space) && (
              <>
                <ContextMenuSeparator />
                <ContextMenuLabel className="text-xs font-normal text-muted-foreground">On other boards</ContextMenuLabel>
                {(pastChats || []).filter(p => spaceOfChat(p) !== board.space && board.spaces.some(s => s.id === spaceOfChat(p))).slice(0, 8).map(p => (
                  <ContextMenuItem key={p.id} onSelect={() => (board.switchSpace(spaceOfChat(p)), openChat(p.id))}>
                    <span className="min-w-0 flex-1 truncate">{p.title || 'Untitled'}</span>
                    <span className="pl-3 text-xs text-muted-foreground">{board.spaces.find(s => s.id === spaceOfChat(p))?.name}</span>
                  </ContextMenuItem>
                ))}
              </>
            )}
          </ContextMenuSubContent>
        </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>

      {!open && !dragAt && (asking || doing || showAnswer || showError) && (
        <div
          className={cn('orb-whisper', `is-${face}`, `at-${corner}`)}
          onClick={show}
          onMouseEnter={() => setHoldUntil(Date.now() + 30_000)}
          onMouseLeave={() => setHoldUntil(Date.now() + 2500)}
          role="status"
          aria-live="polite"
        >
          {askView}
          {!asking && doing && DoingIcon && (
            <span className="orb-doing">
              <span key={`icon:${step?.at ?? doing.words}`} className="orb-doing-icon">
                <DoingIcon className="size-3.5" strokeWidth={2} />
              </span>
              <span key={`words:${doing.words}`} className="orb-doing-words">
                {NAMES[who]} is {doing.words}
              </span>
              {took >= 10 && <span className="orb-took">{took} s</span>}
              <Tip label="Stop"><button
                type="button"
                className="orb-stop"
                aria-label="Stop"
                onClick={e => {
                  e.stopPropagation()
                  void stop()
                }}
              >
                <Square className="size-2.5" fill="currentColor" />
              </button></Tip>
            </span>
          )}
          {showAnswer && (
            <span key={answer!.at} className="orb-words is-answer" style={{ opacity: answerFade }}>
              {plain(answer!.text)}
            </span>
          )}
          {showAnswer && turnButtons && (
            <span className="orb-ask-buttons" style={{ opacity: answerFade }} onClick={e => e.stopPropagation()}>
              {turnButtons}
            </span>
          )}
          {showError && (
            <span className="orb-words is-error">
              {isSignInError(failed!.text) ? signInHelp(failed!.agent ?? who) : plain(failed!.text).slice(0, 180)}
            </span>
          )}
        </div>
      )}

      {open && (
        <div
          className={cn('orb-panel', `is-${agent}`, `at-${corner}`)}
          role="region"
          aria-label={`Chat with ${NAMES[agent]}`}
          onMouseEnter={() => (setHover(true), touch())}
          onMouseLeave={() => (setHover(false), touch())}
          onMouseUp={e => {
            // a click on the panel's words (not a button, not a drag to select text) keeps you typing: back to the box
            const el = e.target as HTMLElement
            if (el.closest('button, a, textarea, input, [role=menu]') || String(getSelection() ?? '')) return
            box.current?.focus()
          }}
        >
          <div
            className="orb-head"
            onKeyDown={e => {
              if (e.key === 'ArrowDown') (e.preventDefault(), box.current?.focus())
            }}
          >
            <Tip label={`${NAMES[agent]} answers this message. The usual one is set in Settings > Agents${usable.length > 1 ? '; click, or Tab, for the next agent' : ''}.`}>
              {usable.length > 1 ? (
                <button type="button" className="orb-who" aria-label={`${NAMES[agent]} answers. Ask ${NAMES[nextAgent()]} instead`} onClick={() => switchAgent()}>
                  {NAMES[agent]}
                </button>
              ) : (
                <span className="orb-who">{NAMES[agent]}</span>
              )}
            </Tip>
            <Tip label={`Works in ${folderNow || 'the Cockpit folder'}${newChatNext ? ' (your next message starts a new chat there)' : ''}. Click to choose another.`}><button
              type="button"
              className="orb-tool"
              onClick={() => void chooseFolder()}
              aria-label="Choose the folder it works in"
            >
              <Folder className="size-4" strokeWidth={1.75} />
            </button></Tip>
            {chat && (
              <Tip label="An empty chat. This one stays in Past chats (right-click the orb)"><button type="button" className="orb-tool" disabled={working} onClick={clearChat}>
                <Eraser className="size-4" strokeWidth={1.75} /> Clear chat
              </button></Tip>
            )}
          </div>
          <div
            key={chat?.id ?? 'new'}
            ref={log}
            className="orb-log"
            role="log"
            aria-label="The conversation"
            onScroll={e => {
              const el = e.currentTarget
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
              touch()
            }}
          >
            {turns.length === 0 && (
              <p className="orb-hint orb-keys">
                <span>
                  <kbd>Enter</kbd> send
                </span>
                <span>
                  <kbd>Shift</kbd>+<kbd>Enter</kbd> new line
                </span>
                {usable.length > 1 && (
                  <span>
                    <kbd>Tab</kbd> ask {NAMES[nextAgent()]} instead
                  </span>
                )}
                <span>
                  <kbd>↑</kbd> buttons at the top
                </span>
                <span>
                  <kbd>Esc</kbd> close
                </span>
              </p>
            )}
            {turns.map((t, i) => (
              <div key={t.at + ':' + i} className="orb-turn">
                {t.you && (
                  <p className="orb-you">
                    {t.you.about?.length ? <span className="orb-you-about">About {t.you.about.map(a => `"${a}"`).join(', ')}: </span> : null}
                    {t.you.text}
                  </p>
                )}
                {t.did.length > 0 && <p className="orb-steps">{[...new Set(t.did)].slice(0, 5).join(' · ')}</p>}
                {t.said.map((m, j) =>
                  m.kind === 'error' ? (
                    // an error: what to do when it's known (a sign-in), and always a way to hand it to their own Claude
                    <div key={j} className="orb-said is-error">
                      <p>{plain(m.text)}</p>
                      {isSignInError(m.text) && <p className="orb-fix">{signInHelp(m.agent ?? who)}</p>}
                      <Tip label="Copies the error with what Claude needs to fix it. Paste it to Claude (the app or Claude Code)"><button
                        type="button"
                        className="orb-fix-copy"
                        onClick={() => board.copy(forClaude(m.text, `the chat on Cockpit's board (${NAMES[m.agent ?? who]} answering)`), 'Copied. Paste it to Claude, and it can fix it with you')}
                      >
                        Copy for Claude
                      </button></Tip>
                    </div>
                  ) : (
                    <div key={j} className={cn('orb-said', m.kind === 'note' && 'is-note', m.agent && `is-${m.agent}`)}>
                      {m.kind === 'text' && <span className="orb-said-who">{NAMES[m.agent ?? who]}</span>}
                      {m.kind === 'text' ? (
                        // (the newest turn's answer is still coming while the chat works: no Copy or Put on the board yet)
                        <OrbAnswer text={m.text} done={!(working && i === turns.length - 1)} actions={m === lastText(t.said)} onCopy={copyAnswer} onPut={putAnswer} />
                      ) : (
                        plain(m.text)
                      )}
                    </div>
                  ),
                )}
              </div>
            ))}
            {turnButtons && <span className="orb-ask-buttons">{turnButtons}</span>}
          </div>
          <div className="orb-foot">
            <div role="status" className="orb-now">
              {/* (said once a turn; each step is only shown, or a screen reader would never stop) */}
              {working && <span className="sr-only">{NAMES[who]} is working</span>}
              {doing && DoingIcon && !asking && (
                <span className="orb-doing" aria-hidden>
                  <DoingIcon className="size-3.5" strokeWidth={2} />
                  <span>
                    {NAMES[who]} is {doing.words}
                  </span>
                  {took >= 10 && (
                    <span className="orb-took">{took} s</span>
                  )}
                </span>
              )}
              {cleared && (
                <span className="orb-undo">
                  Chat cleared
                  <button type="button" onClick={undoClear}>
                    Undo
                  </button>
                </span>
              )}
            </div>
            {askView && <div role="alert">{askView}</div>}
            {about.length > 0 && (
              <div className="orb-about" aria-label="The cards this message is about">
                {about.slice(0, about.length > 4 ? 3 : 4).map((t, i) => (
                  <Tip label={t} key={`${i}:${t}`}><span className="orb-chip">
                    <Paperclip className="size-3" strokeWidth={2} />
                    <span className="orb-chip-name">{t || 'Untitled'}</span>
                    <Tip label="Not about this card"><button type="button" onClick={() => setAbout(a => a.filter((_, j) => j !== i))} aria-label={`Not about "${t}"`}>
                      <X className="size-3" strokeWidth={2} />
                    </button></Tip>
                  </span></Tip>
                ))}
                {about.length > 4 && (
                  <Tip label={about.slice(3).join('\n')}><span className="orb-chip is-more">
                    +{about.length - 3} more
                    <Tip label="Not about these"><button type="button" onClick={() => setAbout(a => a.slice(0, 3))} aria-label="Not about the others">
                      <X className="size-3" strokeWidth={2} />
                    </button></Tip>
                  </span></Tip>
                )}
              </div>
            )}
            {!text.trim() && !working && !asking && (turns.length === 0 || startsFor.selected.length > 0) && (
              <div
                className="orb-starts"
                role="group"
                aria-label="Quick starts"
                onKeyDown={e => {
                  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button')]
                  const at = all.indexOf(document.activeElement as HTMLElement)
                  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
                  if (e.key === 'ArrowUp') return void (e.preventDefault(), box.current?.focus())
                  if (!step || at < 0) return
                  e.preventDefault()
                  all[Math.min(all.length - 1, Math.max(0, at + step))]?.focus()
                }}
              >
                {quickStarts(startsFor).map(q => (
                  <Tip label={q.prompt.trim()} key={q.label}><button
                    type="button"
                    onClick={() => {
                      // into the line, to send as it is (Enter) or finish first
                      type(q.prompt)
                      requestAnimationFrame(() => {
                        const el = box.current
                        el?.focus()
                        el?.setSelectionRange(q.prompt.length, q.prompt.length)
                      })
                    }}
                  >
                    {q.label}
                  </button></Tip>
                ))}
              </div>
            )}
            {err && <p className="orb-err" role="alert">{err}</p>}
            {newChatNext && <p className="orb-hint">Your next message starts a new chat in {folderName(folderNow)}.</p>}
            <div className="orb-input">
              <textarea
                ref={box}
                rows={1}
                value={text}
                spellCheck={false}
                placeholder={!ready ? info?.problem || '' : chat ? `Tell ${NAMES[agent]}` : `Ask ${NAMES[agent]} anything about ${space ? `"${space}"` : 'the board'}`}
                aria-label={`Message to ${NAMES[agent]}`}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onChange={e => type(e.target.value)}
                onKeyDown={e => {
                  // (Tab, the next agent, is the window's: see the key handler above)
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void send()
                  }
                  // from an empty box: ↓ to what it asks, the quick starts (← → go along them), or Stop while it works; ↑ to Undo or the header (Tab can't go
                  // there: here it is the next agent)
                  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !text) {
                    const first = (...places: string[]) => places.map(at => document.querySelector<HTMLElement>(at)).find(Boolean)
                    const to = e.key === 'ArrowDown' ? first('.orb-foot .orb-ask button', '.orb-starts button', '.orb-send:not(:disabled)') : first('.orb-undo button', '.orb-head button')
                    if (to) (e.preventDefault(), to.focus())
                  }
                }}
              />
              {text && (
                <Tip label="Empty the box"><button type="button" className="orb-tool" aria-label="Empty the box" onClick={() => (type(''), box.current?.focus())}>
                  <X className="size-4" strokeWidth={2} />
                </button></Tip>
              )}
              {working ? (
                <Tip label="Stop"><button type="button" className="orb-send" aria-label="Stop" onClick={() => (void stop(), box.current?.focus())}>
                  <Square className="size-3" fill="currentColor" />
                </button></Tip>
              ) : (
                <Tip label="Send (Enter)"><button type="button" className="orb-send" aria-label="Send" disabled={!text.trim()} onClick={() => void send()}>
                  <ArrowUp className="size-4" strokeWidth={2.25} />
                </button></Tip>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

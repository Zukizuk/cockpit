// The floating chat: talk to Claude or Codex beside the board. A round button in the bottom-right corner opens a panel
// above it; a new chat picks the agent and the folder it works in, then each message runs a turn of that agent (its
// own CLI, on the person's own plan: server/lib/agent-chats.js). What it says and the tools it uses stream in. It can
// see and move the cards the person shares, through Cockpit's board tools; files only change with Can edit ticked.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, FolderOpen, MessagesSquare, Plus, Square, Wrench, X } from 'lucide-react'
import { get, post } from '../api'
import { useBoard } from '../board'
import { ago, onEvent } from '../lib'
import { Markdown } from '../components/Markdown'
import { IconButton } from '../cards/CardShell'
import { cn } from '@/lib/utils'

type Item = { kind: 'you' | 'text' | 'tool' | 'note' | 'error'; text: string; at: number }
export type Chat = { id: string; agent: 'claude' | 'codex'; cwd: string; edit: boolean; title: string; state: 'working' | 'ready' | 'stopped' | 'failed'; error?: string; updatedAt: number; items: Item[] }
type ChatSummary = Omit<Chat, 'items'> & { last: string }
type AgentInfo = { id: 'claude' | 'codex'; name: string; found: boolean; signedIn: boolean; boardTools: boolean; problem: string }

const NAMES = { claude: 'Claude', codex: 'Codex' }
const KEY = 'cockpit.chat'
const remembered = (): { agent?: 'claude' | 'codex'; cwd?: string; open?: string } => {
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
    // only for this session
  }
}
const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p
/**
 * The newer of two copies of a chat: a quick agent can finish (and say so on the event stream) before the answer to
 * the request that started it arrives, which must not take the chat back to "working".
 */
const newer = (cur: Chat | null, c: Chat, fromEvent: boolean) => (!cur || cur.id !== c.id || (fromEvent ? c.updatedAt >= cur.updatedAt : c.updatedAt > cur.updatedAt) ? c : cur)

export function AgentChatButton() {
  const [open, setOpen] = useState(false)
  const [working, setWorking] = useState(0)
  useEffect(() => onEvent('chat-panel', (d: { open?: boolean }) => setOpen(o => d.open ?? !o)), [])
  // how many chats are working now (shown on the button while the panel is closed)
  useEffect(() => {
    const busy = new Set<string>()
    get<ChatSummary[]>('/api/chats').then(l => {
      l.filter(c => c.state === 'working').forEach(c => busy.add(c.id))
      setWorking(busy.size)
    }, () => {})
    return onEvent('chat', (c: Chat) => {
      if (c.state === 'working') busy.add(c.id)
      else busy.delete(c.id)
      setWorking(busy.size)
    })
  }, [])
  return (
    <>
      <div className="corner-pill corner-round glass">
        <button type="button" className={cn('corner-btn chat-btn', open && 'is-on')} aria-label="Chat with an agent" title="Chat with Claude or Codex" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          <MessagesSquare className="size-[16px]" strokeWidth={1.75} />
          {working > 0 && <span className="chat-btn-dot" aria-label={`${working} working`} />}
        </button>
      </div>
      {open && <AgentChatPanel onClose={() => setOpen(false)} />}
    </>
  )
}

function AgentChatPanel({ onClose }: { onClose: () => void }) {
  const board = useBoard()
  const space = board.spaces.find(s => s.id === board.space)?.name || ''
  const [agents, setAgents] = useState<AgentInfo[] | null>(null)
  const [list, setList] = useState<ChatSummary[]>([])
  const [chat, setChat] = useState<Chat | null>(null)
  const [agent, setAgent] = useState<'claude' | 'codex'>(remembered().agent || 'claude')
  const [cwd, setCwd] = useState(remembered().cwd || '')
  const [edit, setEdit] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [picking, setPicking] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    get<AgentInfo[]>('/api/chats/agents').then(setAgents, () => setAgents([]))
    get<ChatSummary[]>('/api/chats').then(l => {
      setList(l)
      const last = remembered().open
      if (last && l.some(c => c.id === last)) get<Chat>(`/api/chats/${last}`).then(setChat, () => {})
    }, () => {})
  }, [])
  // what the agent says, as it says it
  useEffect(
    () =>
      onEvent('chat', (c: Chat) => {
        setChat(cur => (cur && cur.id === c.id ? newer(cur, c, true) : cur))
        setList(l => [{ ...c, last: [...c.items].reverse().find(i => i.kind === 'text' || i.kind === 'you')?.text.slice(0, 140) || '' }, ...l.filter(x => x.id !== c.id)])
      }),
    [],
  )
  // Esc closes
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !picking && onClose()
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [onClose, picking])
  // the newest at the bottom, in view
  const count = chat?.items.length ?? 0
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [count, chat?.id])
  useEffect(() => box.current?.focus(), [chat?.id])

  const info = agents?.find(a => a.id === (chat?.agent ?? agent))
  const ready = !!info && info.found && info.signedIn
  const working = chat?.state === 'working'

  // (what came on the event stream before the panel knew of this chat, or of this turn, is read once more)
  const catchUp = (id: string) => void get<Chat>(`/api/chats/${id}`).then(c => setChat(cur => newer(cur, c, true)), () => {})
  const sendIt = async () => {
    const t = text.trim()
    if (!t || busy || working) return
    setBusy(true)
    setErr('')
    try {
      if (!chat) {
        const c = await post<Chat>('/api/chats', { agent, cwd, text: t, edit, space })
        setChat(cur => newer(cur, c, false))
        remember({ agent, cwd: c.cwd, open: c.id })
        catchUp(c.id)
      } else {
        const c = await post<Chat>(`/api/chats/${chat.id}/send`, { text: t, edit, space })
        setChat(cur => newer(cur, c, false))
        catchUp(c.id)
      }
      setText('')
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }
  const stop = () => chat && post(`/api/chats/${chat.id}/stop`).catch((e: Error) => setErr(e.message))
  const newChat = () => {
    setChat(null)
    setEdit(false)
    setErr('')
    remember({ open: '' })
  }
  const openChat = (id: string) => {
    get<Chat>(`/api/chats/${id}`).then(c => {
      setChat(c)
      setEdit(c.edit)
      remember({ open: c.id })
    }, (e: Error) => setErr(e.message))
  }
  const chooseFolder = async () => {
    setPicking(true)
    try {
      const r = await post<{ path?: string; cancelled?: boolean }>('/api/chats/folder', { at: cwd })
      if (r.path) {
        setCwd(r.path)
        remember({ cwd: r.path })
      }
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setPicking(false)
    }
  }
  const recent = useMemo(() => list.slice(0, 12), [list])

  return (
    <aside className="chat-panel glass" aria-label="Chat with an agent">
      <div className="chat-head">
        <MessagesSquare className="size-4 shrink-0" strokeWidth={1.75} />
        <ChatPicker chat={chat} list={recent} onOpen={openChat} onNew={newChat} />
        <IconButton icon={Plus} label="New chat" onClick={newChat} />
        <IconButton icon={X} label="Close the chat (Esc)" onClick={onClose} />
      </div>

      {!chat && (
        <div className="chat-setup">
          <div className="chat-agents" role="radiogroup" aria-label="Agent">
            {(agents || [
              { id: 'claude', name: 'Claude' },
              { id: 'codex', name: 'Codex' },
            ] as AgentInfo[]).map(a => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={agent === a.id}
                className={cn('chat-agent', agent === a.id && 'is-on')}
                onClick={() => {
                  setAgent(a.id)
                  remember({ agent: a.id })
                }}
              >
                {a.name}
                {agents && (!a.found || !a.signedIn) && <span className="chat-agent-off"> · {!a.found ? 'not installed' : 'not signed in'}</span>}
              </button>
            ))}
          </div>
          <button type="button" className="chat-folder" onClick={chooseFolder} title={cwd || 'Your home folder'}>
            <FolderOpen className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{cwd ? folderName(cwd) : 'Home folder'}</span>
            <span className="chat-folder-change">{picking ? 'Choosing…' : 'Change'}</span>
          </button>
        </div>
      )}

      <div className="chat-body" ref={scroller}>
        {!chat ? (
          <div className="chat-empty">
            <p>
              Ask {NAMES[agent]} to work on your board: “put these notes in a section”, “line up the tables in the cloud space”, “sum up what's shared”.
            </p>
            <p className="chat-empty-small">It sees the cards you share and works in the folder above. It reads files there; it changes them only if you tick Can edit.</p>
            {info && !ready && <p className="chat-problem">{info.problem}</p>}
            {info && ready && !info.boardTools && (
              <p className="chat-problem">
                {info.name} doesn't have the board tools yet, so it can't see or move cards: Settings → {info.id === 'claude' ? 'Claude Code' : 'Agents'} → Connect, then start a new chat.
              </p>
            )}
          </div>
        ) : (
          chat.items.map((m, i) => <Message key={i} m={m} />)
        )}
        {working && (
          <div className="chat-working">
            <span className="chat-dots" aria-hidden />
            {NAMES[chat!.agent]} is working…
          </div>
        )}
      </div>

      {err && <p className="chat-err">{err}</p>}
      <div className="chat-compose">
        <textarea
          ref={box}
          rows={2}
          value={text}
          placeholder={chat ? `Reply to ${NAMES[chat.agent]}` : `Ask ${NAMES[agent]}`}
          aria-label="Message"
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void sendIt()
            }
          }}
        />
        {working ? (
          <button type="button" className="chat-send is-stop" aria-label="Stop" title="Stop" onClick={stop}>
            <Square className="size-3.5" strokeWidth={2} fill="currentColor" />
          </button>
        ) : (
          <button type="button" className="chat-send" aria-label="Send" title="Send (Enter)" disabled={!text.trim() || busy || (!chat && !ready)} onClick={sendIt}>
            <ArrowUp className="size-4" strokeWidth={2} />
          </button>
        )}
      </div>
      <div className="chat-foot">
        <span className="truncate" title={chat?.cwd || cwd}>
          {chat ? `${NAMES[chat.agent]} · ${folderName(chat.cwd)}` : space ? `On the ${space} space` : ''}
        </span>
        <label className="chat-edit" title="Let it change files in the folder (off: it only reads them)">
          <input type="checkbox" checked={edit} onChange={e => setEdit(e.target.checked)} />
          Can edit
        </label>
      </div>
    </aside>
  )
}

function ChatPicker({ chat, list, onOpen, onNew }: { chat: Chat | null; list: ChatSummary[]; onOpen: (id: string) => void; onNew: () => void }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest?.('.chat-picker') && setOpen(false)
    addEventListener('pointerdown', away, true)
    return () => removeEventListener('pointerdown', away, true)
  }, [open])
  return (
    <div className="chat-picker">
      <button type="button" className="chat-picker-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="truncate">{chat ? chat.title : 'New chat'}</span>
        <ChevronDown className="size-3.5 shrink-0" strokeWidth={1.75} />
      </button>
      {open && (
        <ul className="chat-picker-list glass" role="listbox" aria-label="Chats">
          <li>
            <button
              type="button"
              onClick={() => {
                onNew()
                setOpen(false)
              }}
            >
              <Plus className="size-3.5" strokeWidth={1.75} /> New chat
            </button>
          </li>
          {list.map(c => (
            <li key={c.id}>
              <button
                type="button"
                className={cn(chat?.id === c.id && 'is-on')}
                onClick={() => {
                  onOpen(c.id)
                  setOpen(false)
                }}
              >
                <span className="truncate">{c.title}</span>
                <span className="chat-picker-meta">
                  {NAMES[c.agent]} · {c.state === 'working' ? 'working' : ago(c.updatedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Message({ m }: { m: Item }) {
  if (m.kind === 'you') return <div className="chat-you">{m.text}</div>
  if (m.kind === 'tool')
    return (
      <div className="chat-tool">
        <Wrench className="size-3 shrink-0" strokeWidth={1.75} />
        <span className="truncate" title={m.text}>
          {m.text}
        </span>
      </div>
    )
  if (m.kind === 'note') return <div className="chat-note">{m.text}</div>
  if (m.kind === 'error') return <div className="chat-error">{m.text}</div>
  return (
    <div className="chat-text">
      <Markdown text={m.text} />
    </div>
  )
}

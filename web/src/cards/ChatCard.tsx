// A chat on the board: one of the chats Cockpit runs itself (the orb's), as a card that follows it live. It says what
// was asked, what the chat is doing now (its last step), Stop while it works, and its answer once it's done; Open the
// chat opens the conversation by the orb. Made by itself when a chat first changes the board (agent/chatCards.tsx), so
// with two or three chats at once each one's progress and result stay in sight, beside what it made.
import { useEffect, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { Loader2, MessageSquare, MessagesSquare, Square, X } from 'lucide-react'
import { get, post } from '../api'
import { useBoardActions, type CardNode } from '../board'
import { ago, emit, onEvent } from '../lib'
import { CardShell, type CardAction } from './CardShell'
import { Markdown } from '../components/Markdown'
import { cn } from '@/lib/utils'

type Item = { kind: 'you' | 'text' | 'tool' | 'note' | 'error'; text: string; agent?: string; at: number }
export type ChatLive = { id: string; agent: 'claude' | 'codex'; title: string; state: 'working' | 'ready' | 'stopped' | 'failed'; updatedAt: number; items: Item[] }

export const chatIdOf = (ref: string) => ref.replace(/^chat:/, '')
const NAMES = { claude: 'Claude', codex: 'Codex' }

/** What a chat's card shows: the last question, the steps since, the answer (the text after the last step). */
export function chatParts(c: ChatLive | null) {
  const items = c?.items ?? []
  const lastYou = items.map(i => i.kind).lastIndexOf('you')
  const turn = items.slice(lastYou + 1)
  const steps = turn.filter(i => i.kind === 'tool')
  const answer = turn.filter(i => i.kind === 'text').map(i => i.text).join('\n\n').trim()
  const error = turn.filter(i => i.kind === 'error').pop()?.text ?? ''
  return { asked: lastYou >= 0 ? items[lastYou].text : '', steps, step: steps[steps.length - 1]?.text ?? '', answer, error }
}

export function ChatCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const chatId = chatIdOf(data.ref)
  const [chat, setChat] = useState<ChatLive | null>(null)
  const [gone, setGone] = useState(false)
  const [, tick] = useState(0)
  useEffect(() => {
    let live = true
    get<ChatLive>(`/api/chats/${chatId}`).then(
      // (asked for before the chat's latest news came, answered after: the news stays)
      c => live && setChat(cur => (cur && cur.updatedAt > c.updatedAt ? cur : c)),
      () => live && setGone(true),
    )
    const off = onEvent('chat', (c: ChatLive) => {
      if (c.id === chatId) setChat(c)
    })
    return () => {
      live = false
      off()
    }
  }, [chatId])
  // "done 2 min ago" kept current
  useEffect(() => {
    const t = setInterval(() => tick(x => x + 1), 30_000)
    return () => clearInterval(t)
  }, [])
  const { asked, steps, step, answer, error } = chatParts(chat)
  const working = chat?.state === 'working'
  const name = chat ? NAMES[chat.agent] ?? 'Claude' : 'Claude'
  const stop = () => void post(`/api/chats/${chatId}/stop`).catch((e: Error) => board.toast(e.message))
  const open = () => emit('open-chat', { id: chatId })
  const status = gone
    ? 'This chat is gone'
    : !chat
      ? 'Loading…'
      : working
        ? `${name} is working · ${steps.length} step${steps.length === 1 ? '' : 's'}`
        : chat.state === 'stopped'
          ? `Stopped · ${ago(chat.updatedAt)}`
          : chat.state === 'failed'
            ? `Failed · ${ago(chat.updatedAt)}`
            : `Done · ${ago(chat.updatedAt)}`
  const actions: CardAction[] = [
    { label: 'Stop', icon: Square, run: stop, hidden: !working },
    { label: 'Open the chat', icon: MessagesSquare, run: open, hidden: gone },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del', gap: true },
  ]
  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={MessageSquare}
      title={<span className="truncate">{chat?.title || data.title || 'Chat'}</span>}
      subtitle={status}
      actions={actions}
      bodyClassName="chat-card-body"
    >
      <div className={cn('chat-card', working && 'is-working')} aria-label={`Chat with ${name}`}>
        {asked && (
          <p className="chat-card-asked">
            <span>You asked</span> {asked}
          </p>
        )}
        {working ? (
          <div className="chat-card-step" role="status" aria-live="polite">
            <Loader2 className="size-3.5 shrink-0 animate-spin" strokeWidth={2} />
            <span className="truncate">{step || 'Thinking…'}</span>
            <button type="button" className="chat-card-stop nodrag" onClick={stop}>
              <Square className="size-3" strokeWidth={2.25} /> Stop
            </button>
          </div>
        ) : error && !answer ? (
          <p className="chat-card-error">{error}</p>
        ) : null}
        {answer && (
          <div className="chat-card-answer nodrag nowheel" aria-label="Its answer">
            <Markdown text={answer} className="md md-compact" />
          </div>
        )}
        {!working && !answer && !error && chat && <p className="chat-card-empty">{chat.state === 'stopped' ? 'Stopped before it answered.' : 'No answer yet.'}</p>}
        {!gone && (
          <button type="button" className="chat-card-open nodrag" onClick={open}>
            <MessagesSquare className="size-3.5" strokeWidth={1.75} /> Open the chat
          </button>
        )}
      </div>
    </CardShell>
  )
}

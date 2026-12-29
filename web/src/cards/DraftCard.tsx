// A draft card: an email or a message (Slack, Teams) the person and Claude write together. Claude puts it on the board
// (addDraft) instead of in the chat; both change the one draft in place. What the person types is saved as they go;
// Claude changes it only on what it last read (its read() gives what's typed, saved or not), and its change is marked
// on the card until the person keeps it, undoes it or types in it. Check it sends it back to the chat that made it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { Check, Copy, Mail, MessageSquare, Send, SquarePen, Trash2, Undo2, X } from 'lucide-react'
import { ApiError, get, post, put, putLeaving, type DraftData } from '../api'
import { useBoardActions, type BoardActions, type CardNode } from '../board'
import { copy, onEvent } from '../lib'
import { nobodyListening } from '../agent/nobody'
import { CardShell, type CardAction } from './CardShell'
import { cn } from '@/lib/utils'
import { wordDiff, type DraftFields } from '../lib/draftText'
import { Tip } from '../components/Tip'
export { draftFromText } from '../lib/draftText'
export type { DraftFields }

/** A new draft on the board; resolves to its card's id. */
export async function newDraft(board: Pick<BoardActions, 'addCard'>, d: Partial<DraftFields> & { kind?: 'email' | 'message'; by?: 'claude'; madeFor?: { label: string; chat: string } } = {}, opts?: Parameters<BoardActions['addCard']>[2]) {
  const made = await post<DraftData>('/api/drafts/new', d)
  return { id: board.addCard('draft', made.path, opts), draft: made }
}

// The draft cards on the board, by their file: what's on them now (typed, saved or not), to save what's typed before
// Claude changes it, and to hold the typing while it does.
type Live = { now: () => DraftFields & { kind: DraftData['kind']; rev: number }; flush: () => Promise<void>; lock: (on: boolean) => void }
const live = new Map<string, Live>()
/** What a draft card shows now, typing included (null: not on the board in this window). */
export const draftNow = (ref: string) => live.get(ref)?.now() ?? null
/** Saves what's typed in a draft card now (before Claude changes it), and holds the typing while Claude writes. */
export async function draftHold(ref: string, on: boolean) {
  const l = live.get(ref)
  if (!l) return
  l.lock(on)
  if (on) await l.flush()
}

const fieldsOf = (d: DraftData): DraftFields => ({ to: d.to, subject: d.subject, body: d.body })
const sameFields = (a: DraftFields, b: DraftFields) => a.to === b.to && a.subject === b.subject && a.body === b.body

/** The draft as text to paste: the subject on its own line first for an email. */
const asText = (d: DraftFields, kind: DraftData['kind']) => (kind === 'email' && d.subject ? `Subject: ${d.subject}\n\n${d.body}` : d.body)

function openInMail(d: DraftFields) {
  const q = [d.subject && `subject=${encodeURIComponent(d.subject)}`, d.body && `body=${encodeURIComponent(d.body)}`].filter(Boolean).join('&')
  const a = document.createElement('a')
  a.href = `mailto:${d.to.split(/[;,]\s*/).map(x => encodeURIComponent(x.trim())).filter(Boolean).join(',')}${q ? `?${q}` : ''}`
  a.click()
}

export function DraftCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const ref = data.ref
  const [d, setD] = useState<DraftData | null>(null)
  const [err, setErr] = useState('')
  const [f, setF] = useState<DraftFields>({ to: '', subject: '', body: '' })
  const [dirty, setDirty] = useState(false)
  const [locked, setLocked] = useState(false)
  const [editing, setEditing] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  // the latest of each, for the registry and the save timer (no stale closures)
  const cur = useRef({ d, f, dirty })
  cur.current = { d, f, dirty }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const saving = useRef<Promise<void> | null>(null)

  // the draft as it was when typing began (its version, and what it said): what a save is made on
  const base = useRef<{ rev: number; f: DraftFields } | null>(null)

  const load = useCallback(async () => {
    try {
      const got = await get<DraftData>(`/api/drafts?p=${encodeURIComponent(ref)}`)
      setErr('')
      setD(was => {
        // (an answer older than what's shown is dropped; what's being typed is never written over)
        if (was && got.rev < was.rev) return was
        if (!cur.current.dirty) {
          setF(fieldsOf(got))
          base.current = { rev: got.rev, f: fieldsOf(got) }
        }
        return got
      })
    } catch (e: any) {
      setErr(e.message)
    }
  }, [ref])
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => onEvent('drafts', (e: { path?: string; rev?: number }) => e.path === ref && (!e.rev || e.rev !== cur.current.d?.rev) && load()), [ref, load])

  const [failed, setFailed] = useState(false)
  const failing = useRef(failed)
  failing.current = failed
  const save = useCallback(async () => {
    clearTimeout(timer.current)
    if (saving.current) await saving.current
    const { f: now, d: was, dirty: changed } = cur.current
    if (!changed || !was) return
    const run = (async () => {
      try {
        const got = await put<DraftData>('/api/drafts', { path: ref, ...now, ...(base.current ? { baseRev: base.current.rev } : {}) })
        base.current = { rev: got.rev, f: fieldsOf(got) }
        setFailed(false)
        setD(got)
        // typed on while it saved: still to save
        if (sameFields(cur.current.f, now)) setDirty(false)
        else timer.current = setTimeout(() => void save(), 600)
      } catch (e: any) {
        if (!(e instanceof ApiError && e.status === 409)) {
          // (refused for good, the file gone say: said, not tried again)
          if (e instanceof ApiError && e.status >= 400 && e.status < 500) return board.toast(e.message)
          // no answer from the server: tried again till it takes it, said once
          if (!failing.current) board.toast(`${e.message}. Trying again`)
          setFailed(true)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => void save(), 3000)
          return
        }
        // changed elsewhere while it was typed in: the fields typed in stay as typed, the others are as they are now
        try {
          const got = await get<DraftData>(`/api/drafts?p=${encodeURIComponent(ref)}`)
          const theirs = fieldsOf(got)
          const was = base.current?.f ?? theirs
          const both = { ...theirs }
          for (const k of Object.keys(theirs) as (keyof DraftFields)[]) if (cur.current.f[k] !== was[k]) both[k] = cur.current.f[k]
          base.current = { rev: got.rev, f: theirs }
          setD(got)
          setF(both)
          board.toast('This draft was changed elsewhere too. What you typed is kept')
          timer.current = setTimeout(() => void save(), 50)
        } catch (e2: any) {
          board.toast(e2.message)
        }
      }
    })()
    saving.current = run
    await run
    saving.current = null
  }, [ref, board])
  const change = (patch: Partial<DraftFields>) => {
    setF(x => ({ ...x, ...patch }))
    setDirty(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), 600)
  }
  // (what's typed and not yet saved goes when the card leaves the board or the page closes)
  useEffect(() => () => void (cur.current.dirty && save()), [save])
  useEffect(() => {
    const leave = () => void (cur.current.dirty && cur.current.d && putLeaving('/api/drafts', { path: ref, ...cur.current.f }, { baseRev: base.current?.rev ?? cur.current.d.rev }))
    addEventListener('pagehide', leave)
    return () => removeEventListener('pagehide', leave)
  }, [ref])

  useEffect(() => {
    live.set(ref, {
      now: () => ({ ...cur.current.f, kind: cur.current.d?.kind ?? 'email', rev: cur.current.d?.rev ?? 0 }),
      flush: () => save(),
      lock: on => setLocked(on),
    })
    return () => void live.delete(ref)
  }, [ref, save])

  const marked = !!d?.before && d.by === 'claude' && !dirty
  // Claude's change shown word by word until it is kept, undone or typed over
  const pieces = useMemo(() => (marked && d?.before ? wordDiff(d.before.body, d.body) : null), [marked, d])
  useEffect(() => {
    if (!marked) return
    setEditing(false)
    setSaid('')
  }, [marked, d?.rev])

  const settle = async (undo: boolean) => {
    try {
      const got = await post<DraftData>(`/api/drafts/${undo ? 'undo' : 'keep'}`, { path: ref })
      base.current = { rev: got.rev, f: fieldsOf(got) }
      setD(got)
      setF(fieldsOf(got))
      setDirty(false)
    } catch (e: any) {
      board.toast(e.message)
    }
  }
  const checkIt = async (note: string) => {
    setAsking(null)
    try {
      await save()
      const r = await post<{ how: string; when?: string; to: string[]; label: string; at: string }>('/api/drafts/check', { path: ref, note })
      const who = r.to.join(', ') || r.label || 'Claude'
      setSaid(r.how === 'chat' ? (r.when === 'now' ? `${who} is looking at it` : `${who} looks once it's done`) : r.how === 'listening' ? `Sent to ${who}` : r.label ? `${r.label} isn't listening. It gets this with its next board call` : 'No chat is listening now')
      if (r.how === 'waiting') nobodyListening(board.toast, { text: note.trim() ? `Check this draft: ${note.trim()}` : 'Check this draft', about: d?.title || 'Draft', at: r.at, draft: ref })
    } catch (e: any) {
      board.toast(e.message)
    }
  }
  const doCopy = async () => {
    if (!d) return
    await save()
    board.toast((await copy(asText(f, d.kind))) ? 'Copied' : 'The browser blocked copying')
  }

  const kind = d?.kind ?? 'email'
  const actions: CardAction[] = [
    { label: 'Copy', icon: Copy, run: doCopy },
    { label: 'Open in mail', icon: Mail, run: () => openInMail(f), hidden: kind !== 'email' },
    { label: 'Ask Claude to check it', icon: Send, run: () => setAsking('') },
    { label: kind === 'email' ? 'Make it a message' : 'Make it an email', icon: kind === 'email' ? MessageSquare : Mail, run: () => put<DraftData>('/api/drafts', { path: ref, kind: kind === 'email' ? 'message' : 'email' }).then(setD, (e: Error) => board.toast(e.message)), more: true },
    {
      label: 'Delete draft',
      icon: Trash2,
      danger: true,
      gap: true,
      run: async () => {
        try {
          await post('/api/drafts/archive', { path: ref })
          board.removeCard(id, { quiet: true })
          board.toast('Draft deleted (kept in the .archive of your notes folder)')
        } catch (e: any) {
          board.toast(e.message)
        }
      },
    },
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), keys: 'Del' },
  ]

  const was = marked ? d!.before! : null
  const waiting = d?.check && !d.check.told
  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={kind === 'email' ? Mail : MessageSquare}
      title={err ? <span className="text-destructive">{err}</span> : <span className="truncate">{d?.title ?? ''}</span>}
      subtitle={d ? (kind === 'email' ? 'Email draft' : 'Message draft') : undefined}
      actions={actions}
      bodyClassName="draft-body"
    >
      {d && (
        <div className={cn('draft', locked && 'is-locked')} aria-busy={locked}>
          {marked && (
            <div className="draft-changed" role="status">
              <span>Claude changed this</span>
              <button type="button" className="draft-chip is-primary" onClick={() => settle(false)}>
                <Check className="size-3.5" strokeWidth={2} /> Keep
              </button>
              <button type="button" className="draft-chip" onClick={() => settle(true)}>
                <Undo2 className="size-3.5" strokeWidth={2} /> Undo
              </button>
            </div>
          )}
          {/* To and Subject: the labels in a column as wide as the longest, each set beside its words */}
          <div className="draft-head">
          <label className="draft-field">
            <span>To</span>
            <input className="draft-input nodrag" aria-label="To" value={f.to} readOnly={locked} placeholder={kind === 'email' ? 'name@example.com' : 'Who or which channel'} onChange={e => change({ to: e.target.value })} onBlur={() => void save()} />
          </label>
          {was && was.to !== f.to && <div className="draft-was">was: {was.to || '(empty)'}</div>}
          {kind === 'email' && (
            <>
              <label className="draft-field">
                <span>Subject</span>
                <input className="draft-input nodrag" aria-label="Subject" value={f.subject} readOnly={locked} placeholder="Subject" onChange={e => change({ subject: e.target.value })} onBlur={() => void save()} />
              </label>
              {was && was.subject !== f.subject && <div className="draft-was">was: {was.subject || '(empty)'}</div>}
            </>
          )}
          </div>
          {marked && pieces && !editing ? (
            // what Claude changed: added words lit, taken-out words struck through; a click goes back to typing
            <Tip label="Click to edit"><div className="draft-text draft-marks nodrag nowheel" role="textbox" aria-label="Body" aria-readonly tabIndex={0} onClick={() => setEditing(true)} onKeyDown={e => e.key === 'Enter' && setEditing(true)}>
              {pieces.map((p, i) => (p.k === 'same' ? <span key={i}>{p.t}</span> : p.k === 'add' ? <ins key={i}>{p.t}</ins> : <del key={i}>{p.t}</del>))}
            </div></Tip>
          ) : (
            <textarea className="draft-text nodrag nowheel" aria-label="Body" value={f.body} readOnly={locked} autoFocus={editing} placeholder={kind === 'email' ? 'Write the email…' : 'Write the message…'} onChange={e => change({ body: e.target.value })} onBlur={() => void save()} />
          )}
          {asking !== null ? (
            <form
              className="draft-ask"
              onSubmit={e => {
                e.preventDefault()
                void checkIt(asking)
              }}
            >
              <input className="draft-input nodrag" autoFocus aria-label="What should Claude look at?" placeholder="Ask Claude to check something" value={asking} onChange={e => setAsking(e.target.value)} onKeyDown={e => e.key === 'Escape' && setAsking(null)} />
              <button type="submit" className="draft-chip is-primary">
                <Send className="size-3.5" strokeWidth={2} /> Send
              </button>
              <button type="button" className="draft-chip is-icon" aria-label="Don't send" onClick={() => setAsking(null)}>
                <X className="size-3.5" strokeWidth={2} />
              </button>
            </form>
          ) : (
            <div className="draft-foot">
              <span className="draft-say" aria-live="polite">
                {locked ? 'Claude is writing…' : said || (waiting ? `Waiting for ${d.madeFor?.label || 'Claude'} to look` : dirty ? (failed ? 'Not saved yet. Trying again…' : 'Saving…') : d.check?.told ? 'Claude has it' : '')}
              </span>
              <Tip label={kind === 'email' ? 'Copy the subject and the body' : 'Copy the message'}><button type="button" className="draft-chip" onClick={doCopy}>
                <Copy className="size-3.5" strokeWidth={2} /> Copy
              </button></Tip>
              {kind === 'email' && (
                <Tip label="Open it in your mail app, to send from there"><button type="button" className="draft-chip" onClick={() => void save().then(() => openInMail(cur.current.f))}>
                  <Mail className="size-3.5" strokeWidth={2} /> Open in mail
                </button></Tip>
              )}
              <Tip label="Ask Claude to look at it again (your edits are in it)"><button type="button" className="draft-chip is-primary" onClick={() => setAsking('')}>
                <SquarePen className="size-3.5" strokeWidth={2} /> Check it
              </button></Tip>
            </div>
          )}
        </div>
      )}
    </CardShell>
  )
}

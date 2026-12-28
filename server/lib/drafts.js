// The draft card: an email or a message (Slack, Teams) that the person and Claude write together on the board. Claude
// puts it there (addDraft) instead of in the chat; both edit the one draft in place, no second version. Kept as a .json
// in the notes folder's messages/: { kind, to, subject, body, madeFor?, rev, before?, by, at, check? }.
// - rev goes up with every change, whoever made it.
// - by is who made the last change ('you' or 'claude'); before is the draft as it was before Claude's last change, so
//   the card can mark what Claude changed until the person keeps it, undoes it or types in it.
// - Claude changes it only on the text it last read: a change made on an older read is turned back with what is there
//   now, so the person's edits are never written over.
// - check: the person pressed Check it (with what to look at, if they said); it goes to the chat that made the draft.
import fs from 'node:fs'
import path from 'node:path'
import { UserError, writeFileAtomic } from './config.js'
import { notesRoot, resolveNote } from './notes.js'

const MAX_TO = 1000
const MAX_SUBJECT = 300
const MAX_BODY = 50_000
const MAX_NOTE = 2000
export const KINDS = ['email', 'message']

export function resolveDraft(cfg, rel) {
  const abs = resolveNote(cfg, rel, { anyExt: true })
  if (path.extname(abs).toLowerCase() !== '.json' || !/^messages\//.test(String(rel).replace(/\\/g, '/'))) throw new UserError('Drafts are .json files in messages/')
  return abs
}

const safeName = t =>
  String(t || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 70) || 'Draft'

function freePath(cfg, name) {
  const root = notesRoot(cfg)
  fs.mkdirSync(path.join(root, 'messages'), { recursive: true })
  const base = safeName(name)
  for (let i = 1; ; i++) {
    const rel = `messages/${i === 1 ? base : `${base} ${i}`}.json`
    if (!fs.existsSync(path.join(root, rel))) return rel
  }
}

const line = (v, n) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n)
const text = v => String(v ?? '').replace(/\r\n?/g, '\n').slice(0, MAX_BODY)
const kindOf = k => (KINDS.includes(String(k)) ? String(k) : 'email')
const fields = d => ({ to: d.to, subject: d.subject, body: d.body })

/** What a draft is called: its subject, else who it's to, else its first words. */
export function draftTitle(d) {
  if (d.subject?.trim()) return d.subject.trim()
  const first = (d.body || '').split('\n').map(l => l.trim()).find(Boolean) || ''
  const what = d.kind === 'message' ? 'Message' : 'Email'
  if (d.to?.trim()) return `${what} to ${d.to.trim()}`
  return first ? (first.length > 60 ? `${first.slice(0, 59)}…` : first) : `${what} draft`
}

function readFile(cfg, rel) {
  const abs = resolveDraft(cfg, rel)
  try {
    return { abs, data: JSON.parse(fs.readFileSync(abs, 'utf8')) }
  } catch {
    throw new UserError('That draft is gone (its file was moved or deleted)', 404)
  }
}

export function readDraft(cfg, rel) {
  const { abs, data } = readFile(cfg, rel)
  const d = {
    path: rel,
    kind: kindOf(data.kind),
    to: line(data.to, MAX_TO),
    subject: line(data.subject, MAX_SUBJECT),
    body: text(data.body),
    rev: Math.max(1, Number(data.rev) || 1),
    by: data.by === 'claude' ? 'claude' : 'you',
    at: String(data.at || ''),
    ...(data.madeFor && typeof data.madeFor === 'object' ? { madeFor: { label: String(data.madeFor.label || ''), chat: String(data.madeFor.chat || '') } } : {}),
    ...(data.before && typeof data.before === 'object' ? { before: { to: line(data.before.to, MAX_TO), subject: line(data.before.subject, MAX_SUBJECT), body: text(data.before.body) } } : {}),
    ...(data.check && typeof data.check === 'object' ? { check: { at: String(data.check.at || ''), ...(data.check.note ? { note: String(data.check.note).slice(0, MAX_NOTE) } : {}), ...(data.check.told ? { told: String(data.check.told) } : {}) } } : {}),
    mtime: fs.statSync(abs).mtimeMs,
  }
  return { ...d, title: draftTitle(d) }
}

function write(cfg, rel, d) {
  const abs = resolveDraft(cfg, rel)
  const keep = {
    kind: d.kind,
    to: d.to,
    subject: d.subject,
    body: d.body,
    rev: d.rev,
    by: d.by,
    at: new Date().toISOString(),
    ...(d.madeFor ? { madeFor: d.madeFor } : {}),
    ...(d.before ? { before: d.before } : {}),
    ...(d.check ? { check: d.check } : {}),
  }
  writeFileAtomic(abs, JSON.stringify(keep, null, 2))
}

/** A new draft. by: who made it ('claude' when an agent did, with madeFor its chat, so Check it goes back to it). */
export function newDraft(cfg, { kind, to, subject, body, by, madeFor } = {}) {
  const d = { kind: kindOf(kind), to: line(to, MAX_TO), subject: kindOf(kind) === 'message' ? '' : line(subject, MAX_SUBJECT), body: text(body) }
  if (by === 'claude' && !d.body.trim() && !d.subject) throw new UserError('Give the draft its body (and subject, for an email)')
  const rel = freePath(cfg, d.subject || (d.to ? `${d.kind === 'message' ? 'Message' : 'Email'} to ${d.to}` : 'Draft'))
  const who = madeFor && typeof madeFor === 'object' && (madeFor.label || madeFor.chat) ? { madeFor: { label: line(madeFor.label, 120), chat: line(madeFor.chat, 80) } } : {}
  write(cfg, rel, { ...d, rev: 1, by: by === 'claude' ? 'claude' : 'you', ...who })
  return readDraft(cfg, rel)
}

/** The person's edit (only the fields given change). It keeps Claude's marked change as kept: the marks go. */
export function saveDraft(cfg, rel, patch = {}) {
  const was = readDraft(cfg, rel)
  // (words kept as a page closed, sent again at the next start: only on the draft they were typed on)
  if (patch.baseRev !== undefined && patch.baseRev !== was.rev) throw new UserError('Changed since', 409)
  const next = {
    ...was,
    ...(patch.to !== undefined ? { to: line(patch.to, MAX_TO) } : {}),
    ...(patch.subject !== undefined && was.kind === 'email' ? { subject: line(patch.subject, MAX_SUBJECT) } : {}),
    ...(patch.body !== undefined ? { body: text(patch.body) } : {}),
    ...(patch.kind !== undefined ? { kind: kindOf(patch.kind) } : {}),
  }
  const same = next.to === was.to && next.subject === was.subject && next.body === was.body && next.kind === was.kind
  if (same) return was
  write(cfg, rel, { ...next, rev: was.rev + 1, by: 'you', before: undefined })
  return readDraft(cfg, rel)
}

const differs = (a, b) => ['to', 'subject', 'body'].some(k => String(a?.[k] ?? '') !== String(b?.[k] ?? ''))

/**
 * Claude's change, in place. read: the draft as Claude last read it ({ to, subject, body }); if the person has changed
 * it since, nothing is written and the error gives what is there now, to make the change on. What was there before is
 * kept (before), so the card marks what Claude changed.
 */
export function claudeChange(cfg, rel, change = {}, read) {
  const was = readDraft(cfg, rel)
  if (!read || typeof read !== 'object') throw new UserError('Read the draft first (read()), as the user may have changed it')
  if (differs(was, read)) {
    const now = JSON.stringify(fields(was))
    throw new UserError(`The user changed the draft since you read it, so nothing was written. Make your change on what is there now: ${now.length > 6000 ? `${now.slice(0, 6000)}…` : now}`, 409)
  }
  const next = {
    ...was,
    ...(change.to !== undefined ? { to: line(change.to, MAX_TO) } : {}),
    ...(change.subject !== undefined && was.kind === 'email' ? { subject: line(change.subject, MAX_SUBJECT) } : {}),
    ...(change.body !== undefined ? { body: text(change.body) } : {}),
  }
  if (!differs(was, next)) return was
  // (a change on top of one the person hasn't kept yet marks both against what they last had)
  const before = was.by === 'claude' && was.before ? was.before : fields(was)
  write(cfg, rel, { ...next, rev: was.rev + 1, by: 'claude', before, check: undefined })
  return readDraft(cfg, rel)
}

/** The person keeps Claude's change (the marks go), or undoes it (back to what it was before). */
export function settleChange(cfg, rel, undo) {
  const was = readDraft(cfg, rel)
  if (!was.before) return was
  const next = undo ? { ...was, ...was.before } : was
  write(cfg, rel, { ...next, rev: was.rev + 1, by: 'you', before: undefined })
  return readDraft(cfg, rel)
}

/** Check it: the person asks the chat that made the draft to look at it again (what to look at, if they said). */
export function askCheck(cfg, rel, note) {
  const was = readDraft(cfg, rel)
  const n = String(note ?? '').trim().slice(0, MAX_NOTE)
  write(cfg, rel, { ...was, check: { at: new Date().toISOString(), ...(n ? { note: n } : {}) } })
  return readDraft(cfg, rel)
}

/** The chat has been told (by its listener, its own turn, or its next board call): not told again. */
export function checkTold(cfg, rel, who) {
  const was = readDraft(cfg, rel)
  if (!was.check) return was
  write(cfg, rel, { ...was, check: { ...was.check, told: String(who || 'told') } })
  return readDraft(cfg, rel)
}

/** Deleting a draft moves its file to the notes folder's .archive: nothing is lost. */
export function archiveDraft(cfg, rel) {
  const abs = resolveDraft(cfg, rel)
  if (!fs.existsSync(abs)) throw new UserError('That draft is gone', 404)
  const root = notesRoot(cfg)
  let target = path.join(root, '.archive', rel)
  if (fs.existsSync(target)) target = target.replace(/(\.json)$/i, `-${Date.now()}$1`)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(abs, target)
  return { archivedTo: path.relative(root, target).split(path.sep).join('/') }
}

/** The drafts kept, newest first. */
export function listDrafts(cfg) {
  const dir = path.join(notesRoot(cfg), 'messages')
  let names = []
  try {
    names = fs.readdirSync(dir).filter(n => /\.json$/i.test(n) && !n.startsWith('.'))
  } catch {
    return []
  }
  return names
    .map(n => {
      try {
        return readDraft(cfg, `messages/${n}`)
      } catch {
        return null
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime)
}

/** What Check it tells the chat. */
export function checkText(d) {
  return (
    `On the Cockpit board, the user pressed Check it on your draft "${d.title}"` +
    (d.check?.note ? `: "${d.check.note}"` : '') +
    `. Read the draft's card ("${d.title}") first: their edits are in it. Then change it in place with the card's setDraft({ to?, subject?, body? }) (never a second draft), and say what you changed in a comment on the card.`
  )
}

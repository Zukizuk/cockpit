import type { Theme } from './theme'
import { linux, mac } from './platform'
// Talking to Cockpit's local server. Every change carries X-Cockpit: 1, which the server requires.

export class ApiError extends Error {
  status: number
  /** What the server answered with the error (a refused board save: the board as it is now). */
  data: any
  /** The technical words behind a plain message (what the server said, where), for Details and Copy for Claude. */
  details: string
  constructor(message: string, status: number, data: any = null, details = '') {
    super(message)
    this.status = status
    this.data = data
    this.details = details
  }
}

/** Said in place of a server error people can't act on (a 500, an answer that isn't JSON); its words stay in details. */
export const SOMETHING_WRONG = "Something went wrong. Try again. If it keeps happening, open Details to see why."


// GETs of one address asked for at once (the board, Settings and the orb all asking for the config as the page
// starts) share one request; each caller still gets its own copy of the answer
const inFlight = new Map<string, Promise<{ ok: boolean; status: number; text: string }>>()
// the page is going (closed, reloaded): what is saved now must outlive it. (keepalive carries at most 64 KB)
let leaving = false
if (typeof window !== 'undefined') {
  addEventListener('pagehide', () => (leaving = true))
  addEventListener('pageshow', () => (leaving = false))
}
const send = (method: string, url: string, body?: unknown) => {
  const text = body === undefined ? undefined : JSON.stringify(body)
  return fetch(url, {
    method,
    keepalive: leaving && !!text && text.length < 20_000,
    headers: method === 'GET' ? {} : { 'X-Cockpit': '1', 'Content-Type': 'application/json' },
    body: text,
  }).then(async res => ({ ok: res.ok, status: res.status, text: await res.text() }))
}

/** A read (GET changes nothing) that failed for a moment (Cockpit restarting, a slow disk: no answer, or a 500) is
 * asked again twice, 0.4 s then 1.2 s later, before anyone is told. Changes are never sent twice. */
const sendGet = async (url: string) => {
  for (let i = 0; ; i++) {
    try {
      const r = await send('GET', url)
      if (r.status < 500 || i >= 2) return r
    } catch (e) {
      if (i >= 2) throw e
    }
    await new Promise(r => setTimeout(r, i ? 1200 : 400))
  }
}

const failures = new Set<(error: string, where: string) => void>()
const recent: { at: number; error: string; where: string }[] = []
/** The last few errors the server didn't expect, in this window (for Claude's check-up). */
export const recentFailures = () => [...recent]
/** Hears each error the server didn't expect (a 500: written in its log) and each answer that isn't JSON, with the
 * request it came from. */
export function onFailure(fn: (error: string, where: string) => void) {
  failures.add(fn)
  return () => void failures.delete(fn)
}

/** Kept for the check-up, and said to whoever listens, so the person can hand it on. */
function unexpected(error: string, where: string) {
  recent.push({ at: Date.now(), error, where })
  if (recent.length > 8) recent.shift()
  for (const f of failures) f(error, where)
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let got = method === 'GET' ? inFlight.get(url) : undefined
  if (!got) {
    got = method === 'GET' ? sendGet(url) : send(method, url, body)
    if (method === 'GET') {
      inFlight.set(url, got)
      const done = () => inFlight.get(url) === got && inFlight.delete(url)
      got.then(done, done)
    }
  }
  const res = await got.catch((e: Error) => {
    throw new ApiError("Cockpit isn't answering. Is it still running?", 0, null, `${method} ${url.split('?')[0]}: ${e.message}`)
  })
  const text = res.text
  let data: any = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    const error = `the server answered ${res.status} with something that isn't JSON: ${text.slice(0, 200)}`
    const where = `${method} ${url.split('?')[0]}`
    unexpected(error, where)
    throw new ApiError(SOMETHING_WRONG, res.status, null, `${where}: ${error}`)
  }
  if (!res.ok) {
    // something the server didn't expect (it's in its log)
    if (res.status >= 500) {
      const error = data?.error || `HTTP ${res.status}`
      const where = `${method} ${url.split('?')[0]}`
      unexpected(error, where)
      throw new ApiError(SOMETHING_WRONG, res.status, data, `${where}: ${error}`)
    }
    throw new ApiError(data?.error || `HTTP ${res.status}`, res.status, data)
  }
  return data as T
}

export const get = <T,>(url: string) => request<T>('GET', url)
export const post = <T,>(url: string, body: unknown = {}) => request<T>('POST', url, body)
export const put = <T,>(url: string, body: unknown = {}) => request<T>('PUT', url, body)

/** What was typed as the page went, kept in this browser until the next start. */
const KEPT = 'cockpit.leaving'
type Kept = { url: string; body: object; at: number }
const keptNow = (): Kept[] => {
  try {
    const k = JSON.parse(localStorage.getItem(KEPT) || '[]')
    return Array.isArray(k) ? k : []
  } catch {
    return []
  }
}
const keep = (list: Kept[]) => {
  try {
    if (list.length) localStorage.setItem(KEPT, JSON.stringify(list.slice(-20)))
    else localStorage.removeItem(KEPT)
  } catch {
    // no room, or none allowed: the send below is all there is
  }
}
/**
 * A save as the page goes. The browser drops such a request now and then (about 1 in 10 on a busy PC, 28 Dec), and
 * nobody is there to see it: so it is kept too, with the version it was typed on (typedOn), and sent again as the next
 * page starts. The server refuses it then if the first one came, or if someone has changed it since.
 */
export function putLeaving(url: string, body: object, typedOn: object) {
  keepLeaving(url, { ...body, ...typedOn })
  put(url, body).catch(() => {})
}
export const keepLeaving = (url: string, body: object) => keep([...keptNow(), { url, body, at: Date.now() }])
/** At the start, before anything is read: what the last page may not have got through. */
export async function sendKept() {
  const list = keptNow()
  if (!list.length) return
  keep([])
  for (const k of list) {
    if (!(Date.now() - k.at < 7 * 86_400_000)) continue
    // (Cockpit not answering yet: kept for the next start. Refused: it is there already, or changed since)
    await put(k.url, k.body).catch((e: ApiError) => (!e.status || e.status >= 500) && keep([...keptNow(), k]))
  }
}

export type Format = 'markdown' | 'html' | 'code' | 'text' | 'diff' | 'json' | 'csv' | 'mermaid' | 'image' | 'pdf' | 'video' | 'audio' | 'binary' | 'article' | 'link' | 'compare' | 'docx' | 'sheet' | 'slides'

/** Something kept to copy (see server/lib/snippets.js). A secret's text never comes with the list. */
export interface Snippet {
  id: string
  title: string
  secret: boolean
  language: string
  length: number
  lines: number
  preview: string
  createdAt: number
  expiresAt: number | null
  /** The choice that set expiresAt. */
  keep: SnippetKeep
  from: string
}
export type SnippetKeep = 'day' | 'week' | 'month' | 'forever'

/** Something pinned: opened often, kept one click away (see server/lib/pinned.js). */
export interface Pin {
  id: string
  kind: 'file' | 'folder' | 'link' | 'note'
  target: string
  title: string
  group: string
  opens: number
  lastOpened?: number
  addedAt: number
  missing?: boolean
  /** Cockpit can show it itself (a page, a note, a file it has a viewer for). */
  viewable?: boolean
}
/** Opened 3+ times in two weeks and not pinned: Quick access shows it by itself (see server/lib/usage.js). */
export interface Often {
  key: string
  kind: 'file' | 'folder' | 'link' | 'note'
  target: string
  title: string
  opens: number
  /** Different days it was opened on, in the last two weeks. */
  days: number
  lastOpened: number
  inCockpit: boolean
  viewable?: boolean
  /** The kept item it was read from, if any (so one already on the board isn't offered again). */
  shownId?: string
}
export interface PinnedList {
  items: Pin[]
  groups: string[]
  often: Often[]
}
export type PinInput = { path?: string; url?: string; note?: string; title?: string; group?: string }

export interface ShownEntry {
  /** What's typed in a page on the board (fields and what the page keeps itself), kept by the board for it. */
  pageState?: Record<string, unknown>
  /** Passages Claude marked in a document (Word, article, markdown), in reading order, each with an optional note. */
  marks?: { text: string; note?: string }[]
  /** An image drawn on: the image it started from (kept; one that lives in Cockpit is removed 30 days after the edit). */
  original?: { path: string; cockpit?: boolean; at: string; editedAt: string }
  id: string
  kind: 'file' | 'content' | 'link' | 'compare'
  path: string
  path2?: string
  url?: string
  siteName?: string
  byline?: string
  excerpt?: string
  image?: string
  words?: number
  readError?: string
  tags?: string[]
  format: Format
  language?: string
  title: string
  note?: string
  from?: string
  createdAt: string
  /** When it was last shown (a file shown again keeps its item). */
  shownAt?: string
  seen?: boolean
  pinned?: boolean
  hidden?: boolean
  /** A favourite (the star): on the Later card's Favourites tab. */
  starred?: boolean
  starredAt?: string
  /** On the Later list: to check, being read, or done. */
  later?: LaterState
  laterAt?: string
  doneAt?: string
  /** A saved link whose page is still being read in the background. */
  readingAt?: string
  /** Named after its address until the page gives it a name (or it is named by hand). */
  autoTitle?: boolean
}

export type LaterState = 'todo' | 'reading' | 'done'

export interface FileState {
  exists: boolean
  size: number
  mtime: number
}

/**
 * The last read of each item a card drew (its card and its full screen read the same thing): full screen starts from
 * it, so what the card already shows is there at once, never a blank page while the same read is made again.
 */
const lastReads = new Map<string, ShownRead>()
export const keepRead = (id: string, r: ShownRead) => {
  lastReads.delete(id)
  lastReads.set(id, r)
  // (a few dozen, newest kept: a workbook's rows can be large)
  if (lastReads.size > 40) lastReads.delete(lastReads.keys().next().value!)
}
export const lastRead = (id: string) => lastReads.get(id) ?? null

/**
 * Read ahead what is about to be opened (as instant.page and Rauch's "predict behaviour" do): a row hovered or
 * highlighted for a moment is read now, so its full screen or card opens already drawn. A read changes nothing; one at
 * a time, and never one already read.
 */
let warming = ''
export const warmRead = (id: string) => {
  if (!id || lastReads.has(id) || warming) return
  warming = id
  get<ShownRead>(`/api/shown/${id}`)
    .then(r => keepRead(id, r), () => {})
    .finally(() => (warming = ''))
}
/** Pointer handlers for a row: read ahead after 200 ms on it (passing over on the way somewhere else reads nothing). */
export const warmOnHover = (id: string | undefined) => {
  let t = 0
  return id
    ? { onPointerEnter: () => void (t = window.setTimeout(() => warmRead(id), 200)), onPointerLeave: () => clearTimeout(t) }
    : {}
}

export interface ShownRead extends FileState {
  entry: ShownEntry
  text?: string
  text2?: string
  /** Word, as HTML. */
  html?: string
  /** Spreadsheets: every sheet's name and size, with the first rows of one (`sheet`); the others load on demand. */
  sheets?: { name: string; rows?: string[][]; total: number; cols: number }[]
  /** Which sheet's rows came with it. */
  sheet?: number
  /** PowerPoint: each slide's text, line by line. */
  slides?: { n: number; lines: string[] }[]
  previewError?: string
  truncated?: boolean
}

export interface NoteInfo {
  path: string
  name: string
  folder: string
  title: string
  /** A title given by hand (empty when none). */
  given?: string
  mtime: number
  size: number
  excerpt?: string
  /** Passages Claude marked in it, with their notes (its walk-through). */
  marks?: { text: string; note?: string }[]
}

export interface NotesList {
  root: string
  notes: NoteInfo[]
  today: string
}

export interface NoteRead {
  path: string
  text: string
  mtime: number
}

export interface NoteSaved {
  path: string
  mtime: number
  conflict?: boolean
  text?: string
}

export interface Project {
  id: string
  title: string
  inShort: string
  updated: string
  mtime: number
  status: string
}

export interface ProjectRead {
  id: string
  path: string
  text: string
  mtime: number
}

export type SessionState = 'your-turn' | 'question' | 'working' | 'quiet'

export interface Session {
  key: string
  id: string
  title: string
  cwd: string
  project: string
  entrypoint: string
  /** Started by a scheduled task rather than by me. */
  automatic: boolean
  lastActivity: number
  size: number
  state: SessionState
  lastPrompt: string
  lastReply: string
  asking: string
}

export interface Message {
  role: 'user' | 'assistant' | 'tool-result'
  text?: string
  tools?: { name: string; summary: string }[]
  at?: string
  count?: number
  isError?: boolean
}

export interface SessionRead extends Session {
  messages: Message[]
}

export interface TrackerItem {
  id: string
  type: 'todo' | 'waiting' | 'check' | 'decided'
  title: string
  date?: string
  you: boolean
  blocker: string
  who: string
  note: string
  tags: string[]
  about: string
  where: string
}

export interface Tracker {
  name: string
  file: string
  ok: boolean
  error?: string
  open: TrackerItem[]
  counts: { yours: number; todo: number; waiting: number; check: number; suggested: number }
}

export interface Task {
  id: string
  content: string
  description: string
  projectId: string
  projectName: string
  priority: number
  labels: string[]
  due: { day: string; when: string; hasTime: boolean; string: string; recurring: boolean } | null
  overdue: boolean
  url: string
}

export interface TodoState {
  configured: boolean
  tasks: Task[]
  fetchedAt?: number
  error?: string
}

export type ChatSettings = { agent: 'claude' | 'codex'; models: { claude: string; codex: string }; cwd: string; allTools: boolean }
export interface Config {
  notesDir: string
  hubDir: string
  claudeProjectsDir: string
  trackerConfig: string
  trackers: string[]
  hiddenTrackers: string[]
  scanTrackers: boolean
  /** Extras turned on in Settings > Add-ons (each off until then). */
  extras?: Extras
  /** What each agent may see on the board (Settings > Agents). */
  agentAccess?: Record<AgentName, AgentAccess>
  /** Connect also asks Claude Code not to read Cockpit's files or call its API directly. */
  agentFence?: boolean
  /** The chat with agents (the orb): who answers, each one's model ('' its own setting), the folder, all tools or the board's. */
  chat?: ChatSettings
  sessionsDays: number
  hasTodoistToken: boolean
  dataDir: string
  port: number
  version: string
  mcpScript: string
  /** A new sticky note's paper. */
  stickyColor: StickyColor
  /** A caption's paper: auto is white on a dark board, black on a light one. */
  captionColor?: CaptionColor
  /** Single-letter shortcuts on the board. */
  singleKeys: boolean
  tips?: boolean
  /** files no card has used for 30 days put away by themselves, daily */
  tidyStorage?: boolean
  inView?: InView
  /** Space Tidy leaves between cards. */
  tidyGap: number
  /** Where CHANGELOG.md is (What's new). */
  changelog: string
  /** The program "Open in editor" uses. */
  editor: Editor
  /** Where Cockpit's code lives (Send feedback opens an issue there). */
  repository: string
  /** The Windows build, for feedback (on a Mac, the Darwin version). */
  windows: string
  /** Light, dark, or as Windows is set. */
  theme: Theme
  /** An installed copy looks for a newer release about once a day. */
  updates: boolean
}

/** Updates (an installed copy only): what's running, the latest release, and whether an update is under way. */
/** Whether Cockpit is connected to Claude Code (Settings > Claude Code). yes: to this copy; other: to another copy. */
export interface ClaudeLink {
  hook: 'yes' | 'other' | 'no'
  /** the board-messages hook (each prompt and turn end): what the user sent on the board reaches the chat */
  messages?: 'yes' | 'other' | 'no'
  tools: 'yes' | 'other' | 'no'
  /** Claude Code's deny rules for Cockpit's notes and data folders are in its settings */
  fence?: 'yes' | 'no'
  /** when a chat's outputs last came in (by any way), 0 if never */
  lastOutput: number
  /** Claude Code's command was found */
  claude: boolean
  /** the command that registers the board tools by hand */
  command: string
  problems?: string[]
}

export interface UpdateStatus {
  installed: boolean
  /** installed (Windows) or from a release on a Mac or Linux: Install runs the update from here */
  canUpdate?: boolean
  /** a Mac copy installed from a release: updated by running the install line again */
  macApp?: boolean
  /** a Linux copy installed from a release: updated with the install line, like a Mac's */
  linuxApp?: boolean
  enabled: boolean
  current: string
  latest: { version: string; page: string; zip: string; size: number; sha256: string } | null
  available: boolean
  /** downloaded ahead and checked: Restart to update installs it at once */
  ready?: boolean
  checkedAt: number
  busy: '' | 'downloading' | 'installing'
  /** while installing: unzipping, waiting for Windows to start the installer, or the installer running */
  step?: 'unzip' | 'start' | 'install'
  /** while downloading: bytes come so far, of how many; which try */
  progress?: { received: number; total: number; attempt: number }
  error: string
}

/** Where a note or text file opens outside Cockpit (Settings). */
export type Editor = 'notepad' | 'vscode' | 'default'
export const EDITORS: { value: Editor; label: string }[] = [
  // 'notepad' is TextEdit on a Mac
  { value: 'notepad', label: mac ? 'TextEdit' : linux ? 'Text Editor' : 'Notepad' },
  { value: 'vscode', label: 'VS Code' },
  { value: 'default', label: 'Default app' },
]
/** The menu line for opening in the chosen editor. */
export const editorLabel = (e: Editor) => (e === 'notepad' ? (mac ? 'Open in TextEdit' : linux ? 'Open in Text Editor' : 'Open in Notepad') : e === 'vscode' ? 'Open in VS Code' : 'Open in its own program')

export const openOutside = (body: { kind: 'shown' | 'note' | 'table' | 'notes-folder' | 'output' | 'path'; id?: string; path?: string; index?: number | string; side?: 'left' | 'right'; how?: 'default' | 'reveal' | 'vscode' | 'notepad' | 'editor' }) =>
  post<{ ok: true }>('/api/open', body)

export type OutputKind = 'file' | 'link' | 'draft' | 'command' | 'prompt'

export interface OutputItem {
  kind: OutputKind
  label: string
  target: string
  text: string
  detail: string
  /** Stable row id (rows move down as newer turns arrive). */
  id: string
  /** When the turn that made it ended. */
  at: string
}

export interface Changes {
  repo: boolean
  source: 'working' | 'untracked' | 'commit' | 'none'
  label: string
  diff: string
  added: number
  removed: number
}

/** What one Claude turn made, as its deliverables tray listed it. */
export interface OutputGroup {
  id: string
  createdAt: string
  updatedAt: string
  /** When the group was last looked at: turns after it are new. */
  seenAt?: string | null
  from: string
  project: string
  /** The chat's folder: where its commands run unless another is given. */
  cwd?: string
  seen: boolean
  items: OutputItem[]
}

export type Extras = { dictionary: boolean; tables: boolean; journal: boolean; cloud: boolean; trackers: boolean; outputs: boolean; inView: boolean }
/** The Always in view add-on: thoughts it goes round, and whether the open tasks go round with them. */
export type InView = { lines: string[]; tasks: boolean }

/** A table (the Table extra): a .csv in the notes folder's tables/; the first row is the header. */
export interface TableData {
  path: string
  title: string
  rows: string[][]
  /** each column's type and highlight rules (kept beside the .csv) */
  meta?: import('./lib/tableFormat').TableMeta
  mtime: number
}

/** A study card's deck: flashcards and quiz questions (choices: 2 to 6, the answer among them), and how the person did. */
export interface StudyCardData {
  id: string
  q: string
  a: string
  choices?: string[]
  hint?: string
  /** the explanation, shown once they have answered (a stays short: the choice, or what a typed answer must match) */
  why?: string
  /** answered by typing (a card without choices) */
  write?: boolean
}
export interface StudyDeck {
  path: string
  title: string
  cards: StudyCardData[]
  /** by card id: times right, times missed, and the last answer */
  results: Record<string, { right: number; missed: number; last?: { right: boolean; answer?: string; at: string } }>
  mtime: number
}

/** A draft card: an email or a message the person and Claude write together (one draft, changed in place). */
export interface DraftData {
  path: string
  title: string
  kind: 'email' | 'message'
  to: string
  subject: string
  body: string
  /** goes up with every change, whoever made it */
  rev: number
  /** who made the last change */
  by: 'you' | 'claude'
  at: string
  /** the chat that made it: Check it goes back to it */
  madeFor?: { label: string; chat: string }
  /** the draft before Claude's last change, while the person hasn't kept or undone it (the card marks the change) */
  before?: { to: string; subject: string; body: string }
  /** Check it pressed (told: the chat has it) */
  check?: { at: string; note?: string; told?: string }
  mtime: number
}

/** One word's meanings (the Dictionary extra): by part of speech, each [definition, examples, same, opposite]. */
export interface DictEntry {
  w: string
  ipa?: string
  m: [string, [string, string[], string[], string[]][]][]
}
export interface DictResult {
  word: string
  entries: DictEntry[]
  /** a form ("ran") looked up as the word it comes from ("run") */
  from?: string[]
}

export type CardType = 'item' | 'note' | 'outputs' | 'tasks' | 'tracker' | 'command' | 'later' | 'snippets' | 'folder' | 'table' | 'study' | 'draft' | 'section' | 'questions' | 'chart' | 'shape' | 'tour' | 'listen' | 'chat'

/** Where a tour stop points inside its card: some of its words (a document, a note, a shape), cells of a table, a bar,
 *  point or slice of a chart (its label), or a part of a picture (x, y, w, h as fractions of its width and height). */
export type TourPoint = { text: string } | { cells: string } | { at: string; series?: string } | { area: [x: number, y: number, w: number, h: number] }
/** A stop on a tour: the card or cards it shows (by id), what is said there, and what it points at. */
export type TourStop = { cards: string[]; say: string; point?: TourPoint; /** its cards' titles when the tour was made */ label?: string; /** a marked document: its walk-through opens, and the tour waits for it */ walk?: boolean }
/** A tour of the board, kept in its card: the stops in order, and who made it ("Claude"). */
export type TourData = { stops: TourStop[]; by?: string; /** the tour card that plays after this one (in the same space) */ next?: string }
/** An explanation to listen to, kept in its card: its parts in order (each a title and what is said), and who made it. */
export type ListenPart = { say: string; title?: string }
export type ListenData = { parts: ListenPart[]; by?: string }

/** A diagram shape's outline (text: words with no box, for a heading). The Claude whiteboard's kinds, so agents write what they know. */
export type ShapeKind = 'rect' | 'rounded' | 'pill' | 'ellipse' | 'diamond' | 'hexagon' | 'parallelogram' | 'database' | 'document' | 'cloud' | 'person' | 'text'
export const SHAPE_KINDS: ShapeKind[] = ['rounded', 'rect', 'pill', 'ellipse', 'diamond', 'hexagon', 'parallelogram', 'database', 'document', 'cloud', 'person', 'text']
/** A shape's fill: the whiteboard's set. */
export type ShapeColor = 'white' | 'yellow' | 'peach' | 'pink' | 'green' | 'blue' | 'purple'
export const SHAPE_COLORS: ShapeColor[] = ['white', 'yellow', 'peach', 'pink', 'green', 'blue', 'purple']
/** Ink for words, outlines and arrows. */
export type InkColor = 'ink' | 'orange' | 'blue' | 'green' | 'purple' | 'red'
export const INK_COLORS: InkColor[] = ['ink', 'orange', 'blue', 'green', 'purple', 'red']
export type TextSize = 'small' | 'body' | 'large' | 'title' | 'huge'
/** A diagram shape: a block with words (**bold**, *italic*, "- " bullets), alone or in a section, joined by arrows. */
export interface ShapeData {
  kind: ShapeKind
  text: string
  /** Its fill (left out: white; a text has none). */
  color?: ShapeColor
  /** An outline in an ink colour (left out: a faint one). */
  outline?: InkColor
  /** No fill, only its outline. */
  hollow?: boolean
  align?: 'left' | 'center' | 'right'
  size?: TextSize
  /** A text's colour. */
  ink?: InkColor
}

/** A task on the Today card's own list (when Todoist isn't connected). */
export interface LocalTask {
  id: string
  content: string
  createdAt: string
  /** The day it was ticked off ('' while open). */
  doneOn: string
}

/** One thing in a folder, for the folder card. */
export interface FolderEntry {
  name: string
  path: string
  dir: boolean
  size: number
  mtime: number
  format: string
}

export interface FolderList {
  path: string
  name: string
  entries: FolderEntry[]
  more: number
}

/** Where a group was left off: put away at `at`, `card` the one in it last worked on. */
export type LeftOff = { at: number; card?: string }

/** On the shelf since `at`; back in the tray on `until` (ms), if set. */
export type Shelf = { at: number; until?: number }

/** A card's caption: words about it for people (what it is, where it comes from, how to read it), not a conversation
 *  (that's its comments). Its first line shows on a tab above the card; a click opens the rest; pinned, it stays open.
 *  by: the agent that wrote it (left out: the user did). */
export type Caption = { text: string; pin?: boolean; by?: string }
/** How long a caption can be: a few lines about the card, not a document (that's a note or a page). */
export const CAPTION_MAX = 2000

export interface BoardCard {
  id: string
  type: CardType
  /** The item id, note path, output group id or tracker name the card shows. */
  ref: string
  x: number
  y: number
  w: number
  /** The open height, also while folded. */
  h: number
  folded?: boolean
  /** Locked in place: not moved by hand or by Tidy, not resized, not deleted by the Delete key. */
  locked?: boolean
  /** A sticky note's paper. */
  color?: StickyColor
  /** A card that fits its content (Snippets) was given a height by hand: it keeps that height. */
  sized?: boolean
  /** The space it's in (Main when left out). */
  space?: string
  /** Tucked away: a tab at the top edge of the screen until brought back to where it was. */
  tucked?: boolean
  /** Put away on the shelf (tucked, listed on the shelf, not at the top): when, and the day it comes back if set. */
  shelf?: Shelf
  /** Held by a section that's folded or tucked away (its id): hidden where it was until the section opens again. */
  inside?: string
  /** One of the cards of a diagram drawn at once (its id): Tidy and Bring together move them as one piece. */
  diagram?: string
  /** Its contents hidden (blurred), as when sharing the screen. */
  veiled?: boolean
  /** back from the shelf on its day (when): tagged on the board until the user touches it */
  back?: number
  /** A group put away (tucked or on the shelf): when, and the card in it last worked on, said when it comes back. */
  left?: LeftOff
  /** Shared with agents, or private (agents never see it); left out: as its space and Settings say. */
  agents?: AgentMark
  /** Made by an agent: its name ("Claude"), so a later chat knows which cards are its own. */
  madeBy?: string
  /** A section's or a tour's title (a section is an area on the board; the cards whose middle is in it are in it). */
  title?: string
  /** A diagram shape: its outline, fill and words. */
  shape?: ShapeData
  /** A tour: its stops. */
  tour?: TourData
  /** An explanation to listen to: its parts. */
  listen?: ListenData
  /** Words about the card for people: the first line on a tab above it, the rest a click away. */
  caption?: Caption
  /** When it came on the board and last changed (ms): kept by the server (none: there before it kept them). */
  added?: number
  changed?: number
}

/** A card or space shared with agents, or kept from them. */
export type AgentMark = 'shared' | 'private'
/** What an agent may see on the board: nothing, what's shared with agents, or everything that isn't private. */
export type AgentAccess = 'off' | 'shared' | 'all'
export type AgentName = 'claude-code' | 'other'

/** One call an agent made with the board tools (Settings > Agents). */
export interface AgentLogEntry {
  at: number
  agent: string
  tool: string
  what?: string
  saw?: string[]
  refused?: string
  /** what an act did, card by card */
  steps?: { action: string; card: string }[]
  /** the step it stopped at (the ones after it never ran) */
  failed?: { action: string; card: string; why: string }
  /** what the user did: answered, approved, turnedDown, sentPage, told, stopped */
  kind?: string
  subject?: string
  to?: string[]
}

/** A board of its own: cards in other spaces stay saved, out of view. Each keeps where its view was. */
export interface Space {
  id: string
  name: string
  viewport?: { x: number; y: number; zoom: number } | null
  /** Its cards shared with agents, or all of them private. */
  agents?: AgentMark
  /** The cloud space: its cards are kept on the VPS too (the Cloud space extra). */
  cloud?: boolean
  /** Starred: offered first when moving a card to another board. */
  starred?: boolean
  /** When it was last gone to (ms): with none starred, the most recent are offered first. */
  seen?: number
  /** Shown on the user's phone: copied to their own server, and kept up to date there while this is on (Settings > Add-ons > Boards on my phone). */
  phone?: boolean
}

/** Boards on the phone: the user's server they are copied to, which are there, and how the last time went. */
export interface PhoneStatus {
  /** user@host; '' while none is connected (and then nothing else is here) */
  host: string
  /** what opens the boards on the phone: typed there, or carried by the link */
  code: string
  /** where the phone finds them ('' while the server doesn't show them yet), and the same with the code in it */
  address: string
  link: string
  /** what to run on the server: once to let this computer in, and the one line that shows the folder to the phone */
  setup: string
  serve: string
  sentAt: number
  /** stopped: since when it's no longer kept up to date, its copy still there; leaving: that copy is being deleted */
  boards: { id: string; name: string; there: boolean; cards: number; stopped?: number; leaving?: boolean }[]
  sending: { done: number; total: number } | null
  error: string
  /** the error is that the server doesn't know this computer's key yet */
  refused: boolean
}

/** A comment on a card: the user's, Claude's, or Mira's (from the VPS, in the cloud space). */
export interface CardComment {
  id: string
  by: 'you' | 'Claude' | 'Mira'
  text: string
  at: string
  /** sent to Claude with the comment box's switch (no @Claude in its words) */
  to?: 'Claude'
  /** the words of the card it is about (selected, then Comment) */
  quote?: string
  /** when the user wrote it again */
  edited?: string
}

export type CaptionColor = 'auto' | 'yellow' | 'green' | 'pink' | 'blue'
export type StickyColor = 'yellow' | 'green' | 'pink' | 'orange' | 'ink'

/** A question an agent left on the board, with its best guess, which stands until the person answers. */
export interface Question {
  id: string
  question: string
  guess?: string
  /** a plan for a change to the board (Approve on the board): answered Do it or Don't */
  kind?: 'proposal'
  /** the card it's about, by title */
  about?: string
  /** a few answers to pick from (something else can still be written) */
  choices?: string[]
  by: string
  at: string
  answer?: string
  answeredAt?: string
  /** the space it was asked in (its id) */
  space?: string
  /** the chats the answer went straight to (listening when it was given) */
  told?: string
  /** the chat that asked it (its name, and which chat it was) */
  label?: string
  chat?: string
}

export type Side = 'top' | 'right' | 'bottom' | 'left'

/** An arrow from one card to another. It shows only while both are on the board (same space, not tucked away). */
export interface BoardLink {
  id: string
  from: string
  to: string
  /** The side of each card it leaves and reaches (left out: whichever faces the other card). */
  fromSide?: Side
  toSide?: Side
  label?: string
  dash?: boolean
  /** Arrowheads: at the `to` end (left out), at both ends, or none (a plain line). */
  heads?: 'both' | 'none'
  /** Its colour (left out: the board's ink). */
  color?: InkColor
}

export type DrawColor = 'ink' | 'red' | 'orange' | 'green' | 'blue'

/** A pen stroke, a box or some text drawn on the board itself (flow coordinates), shown only in the space it was drawn in. */
export interface Drawing {
  id: string
  kind: 'pen' | 'box' | 'text'
  space: string
  color: DrawColor
  points?: [number, number][]
  rect?: { x: number; y: number; w: number; h: number }
  /** A text: where its top-left is, and the words (line breaks kept). */
  at?: { x: number; y: number }
  text?: string
  /** Drawn by Claude, as with a card. */
  madeBy?: 'Claude'
}

export interface Board {
  /** The version saved (each save adds one); a save names the one it started from as baseRev. */
  rev?: number
  /** When the board began keeping when each card came on it (ms): cards without one were there before. */
  since?: number
  baseRev?: number
  cards: BoardCard[]
  viewport: { x: number; y: number; zoom: number } | null
  spaces?: Space[]
  /** The space shown now. */
  space?: string
  links?: BoardLink[]
  drawings?: Drawing[]
}

export type Shell = 'pwsh' | 'bash'

export interface RunInfo {
  command: string
  cwd: string
  shell: Shell
  shells: Record<Shell, boolean>
}

export interface RunView {
  id: string
  shell: Shell
  cwd: string
  command: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  code: number | null
  startedAt: number
  endedAt: number
  truncated: boolean
  /** Output since the offset asked for. */
  out: string
  offset: number
}

/** Counts one use of a feature (or a failure) for the anonymous usage counts (the server ignores it if they're off). */
export const track = (event: string) => {
  post('/api/telemetry/count', { event }).catch(() => {})
}

/** Chrome's "ResizeObserver loop completed with undelivered notifications": a layout took two passes. Harmless, and
 * the board's resizing cards set it off in bursts, so it isn't counted as an error. */
const harmless = (message: string) => /^ResizeObserver loop/.test(message)

/** Where an error came from: the first line of its stack that names a file, or the file and line the browser gives,
 * without this page's address. */
export function errorPlace(stack: string | undefined, file?: string, line?: number, col?: number) {
  const at = (stack || '').split('\n').find(l => /:\d+:\d+\)?\s*$/.test(l))
  const place = at ? at.trim().replace(/^at\s+/, '') : file ? `${file}:${line ?? 0}:${col ?? 0}` : ''
  return place.replace(location.origin, '')
}

/** Errors in the page itself: what and where goes in server.log on this PC (and Claude's check-up), only the count
 * anywhere else. At most 10 a session, so a loop can't flood the log or the count. */
export function countPageErrors() {
  let n = 0
  const report = (message: string, where: string) => {
    if (harmless(message) || n++ >= 10) return
    recent.push({ at: Date.now(), error: message, where: `page ${where}`.trim() })
    if (recent.length > 8) recent.shift()
    send('POST', '/api/telemetry/page-error', { message, where }).catch(() => {})
  }
  window.addEventListener('error', e => report(e.message || String(e.error ?? 'Error'), errorPlace(e.error?.stack, e.filename, e.lineno, e.colno)))
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason
    report(r instanceof Error ? `${r.name}: ${r.message}` : String(r), errorPlace(r instanceof Error ? r.stack : undefined))
  })
}

export interface TelemetryStatus {
  available: boolean
  choice: 'yes' | 'no' | null
  /** Counting: on unless turned off. */
  on: boolean
  /** The one-time notice is due. */
  ask: boolean
  /** Exactly what would be sent next. */
  preview: unknown[]
  /** The last batch sent: when, and which days. */
  lastSent: { at: number; days: string[] } | null
}

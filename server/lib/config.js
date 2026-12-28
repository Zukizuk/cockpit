// Where everything lives, and the settings file (~/.cockpit/config.json). Environment variables override the
// locations so tests can point the whole app at a temporary folder.
import { appPath } from './app-root.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const HOST = '127.0.0.1'
export const PORT = Number(process.env.COCKPIT_PORT) || 4790
export const HOME = process.env.COCKPIT_HOME || os.homedir()
export const DATA_DIR = process.env.COCKPIT_DATA || path.join(HOME, '.cockpit')
export const CONFIG_FILE = path.join(DATA_DIR, 'config.json')
/** What changed in Cockpit, newest first (read in the app from Settings or the + box). */
export const CHANGELOG = appPath('CHANGELOG.md')
const PKG = (() => {
  try {
    return JSON.parse(fs.readFileSync(appPath('package.json'), 'utf8'))
  } catch {
    return {}
  }
})()
/** Cockpit's version (package.json). */
export const VERSION = PKG.version || '0.0.0'
/** Where Cockpit's code lives (feedback opens an issue there); a fork sets its own in package.json. */
export const REPOSITORY = String(PKG.repository?.url || PKG.repository || '').replace(/^git[+]/, '').replace(/[.]git$/, '')

/** How the board behaves, set in Settings. */
export const STICKY_COLORS = ['ink', 'yellow', 'orange', 'pink', 'green']
/** A caption's paper: auto is white on a dark board and black on a light one. */
export const CAPTION_COLORS = ['auto', 'yellow', 'green', 'pink', 'blue']
export const TIDY_GAPS = [12, 24, 40]
/** Where "Open in editor" opens a note or text file: Notepad, VS Code, or the file's default program. */
export const EDITORS = ['notepad', 'vscode', 'default']
/** Light, dark, or whatever Windows is set to. */
export const THEMES = ['system', 'dark', 'light']
/** The Always in view thoughts as kept: up to 20, each one line of up to 200 characters, none twice; tasks on unless false. */
export const inViewOf = v => {
  const lines = []
  for (const x of Array.isArray(v?.lines) ? v.lines : []) {
    const t = String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (t && !lines.includes(t) && lines.length < 20) lines.push(t)
  }
  return { lines, tasks: v?.tasks !== false }
}
/** The extras there are (Settings > Add-ons). */
export const EXTRAS = ['dictionary', 'tables', 'journal', 'cloud', 'trackers', 'outputs', 'inView']
/**
 * What an agent may see on the board through Cockpit's board tools: nothing, only what's shared with agents (cards
 * selected or shared, shared spaces, cards an agent made), or every card that isn't private.
 */
export const AGENT_ACCESS = ['off', 'shared', 'all']
/** The agents told apart: Claude Code (its MCP server runs with CLAUDECODE set), and any other. */
export const AGENTS = ['claude-code', 'other']

/** A voice pack voice's id (af_heart, bm_george), or empty. */
const TOUR_VOICE = /^([a-z]{2}_[a-z]{2,20})?$/

export function defaults() {
  return {
    // its own folder, so Cockpit never mixes with notes kept elsewhere (set another one in Settings)
    notesDir: path.join(HOME, 'Documents', 'Cockpit'),
    hubDir: path.join(HOME, 'hub'),
    claudeProjectsDir: path.join(HOME, '.claude', 'projects'),
    trackerConfig: path.join(HOME, '.claude', 'mods-data', 'tracker', 'config.json'),
    /** Extra tracker.json files (or folders holding one) beyond the hub's and the tracker mod's config (both optional Claude Code integrations). */
    trackers: [],
    /** Trackers taken off the list by hand: not read, and not added back by a chat or the scan. */
    hiddenTrackers: [],
    todoistToken: '',
    /** Sessions active within this many days are listed. */
    sessionsDays: 3,
    /** user@host of Kokoro (an optional self-hosted journal service) for the journal sync; empty turns the sync off. */
    kokoroHost: '',
    /** A new sticky note's paper (each note can still be given its own). */
    stickyColor: 'ink',
    /** A caption's paper (auto: white on a dark board, black on a light one). */
    captionColor: 'auto',
    /** Claude's tours in a natural voice (the voice pack): which of its voices (the window's choice, '' when tours
     *  speak in another), and whether Cockpit makes every tour's audio by itself, on every board (off: only when asked). */
    tourVoice: { voice: '', ahead: false },
    /** Single-letter shortcuts on the board (N, L, T…); off leaves only Ctrl combinations. */
    singleKeys: true,
    /** Now and then a short tip in the top right (a few, each once); off: none. */
    tips: true,
    /** Files Cockpit keeps that no card has used for 30 days are put away in the archive by themselves, daily. */
    tidyStorage: true,
    /** Space Tidy leaves between cards. */
    tidyGap: 24,
    /** The program "Open in editor" uses (Notepad is on every Windows machine). */
    editor: 'notepad',
    /** Light, dark, or as Windows is set (the default). */
    theme: 'system',
    /** An installed copy looks for a newer release about once a day. */
    updates: true,
    /** Look through Projects, Desktop and synced folders for tracker.json files (off: only the ones listed). */
    scanTrackers: false,
    /** Extras: special things the person turns on themselves (Settings > Add-ons); each is off until then. */
    extras: { dictionary: false, tables: true, journal: false, cloud: false, trackers: false, outputs: false, inView: false },
    /** The Always in view add-on: the thoughts it goes round, and whether the open tasks go round with them. */
    inView: { lines: [], tasks: true },
    /** What each agent may see on the board (Settings > Agents). */
    agentAccess: { 'claude-code': 'shared', other: 'shared' },
    /** Connect also asks Claude Code not to read Cockpit's files or call its API directly (deny rules). */
    agentFence: true,
    /**
     * The chat with agents (the orb): who answers by default, the model each uses ('' is the agent's own setting), the
     * folder a new chat works in ('' is the Cockpit folder in the home folder), and whether it brings all of the person's own MCP tools (off:
     * only Cockpit's board tools, which starts Claude far quicker than loading every server it has).
     */
    chat: { agent: 'claude', models: { claude: '', codex: '' }, cwd: '', allTools: false },
  }
}

const PATH_KEYS = ['notesDir', 'hubDir', 'claudeProjectsDir', 'trackerConfig']

// The settings file is read for nearly every request: it's kept, and read again only when its size or time changed
// (another program writing it). A save here keeps what it wrote straight away: two saves in a row can leave the file
// the same size with the same time.
let rawKept = null // { stamp, raw }
function writeConfigFile(raw) {
  writeFileAtomic(CONFIG_FILE, JSON.stringify(raw, null, 2) + '\n')
  try {
    const st = fs.statSync(CONFIG_FILE)
    rawKept = { stamp: `${st.mtimeMs}:${st.size}`, raw: structuredClone(raw) }
  } catch {
    rawKept = null
  }
}
/** Why the settings file can't be read, when it is there and can't be ('' when it can, or there is none). */
let unreadable = ''
export function readRawConfig() {
  try {
    const st = fs.statSync(CONFIG_FILE)
    const stamp = `${st.mtimeMs}:${st.size}`
    if (rawKept?.stamp !== stamp) {
      // (Notepad and PowerShell can put a mark at its start that JSON doesn't allow)
      const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''))
      rawKept = { stamp, raw: raw && typeof raw === 'object' ? raw : {} }
    }
    unreadable = ''
    // (a copy: saveConfig changes what it's given)
    return structuredClone(rawKept.raw)
  } catch (e) {
    // none yet: the defaults. One that's there but can't be read (a typo in it, another program holding it): what was
    // last read, while Cockpit runs
    unreadable = e.code === 'ENOENT' ? '' : e.message
    if (!unreadable) rawKept = null
    return rawKept ? structuredClone(rawKept.raw) : {}
  }
}
/** The settings file as it is, to change and write back: never over one that couldn't be read (all in it would go). */
function rawToChange() {
  const raw = readRawConfig()
  if (unreadable) throw new UserError(`Not saved: Cockpit can't read its settings file, so it left it as it is. Fix it, or move it away to start afresh: ${CONFIG_FILE} (${unreadable})`)
  return raw
}

export function loadConfig() {
  const raw = readRawConfig()
  const cfg = defaults()
  for (const k of PATH_KEYS) if (typeof raw[k] === 'string' && raw[k].trim()) cfg[k] = raw[k].trim()
  if (typeof raw.todoistToken === 'string') cfg.todoistToken = raw.todoistToken.trim()
  if (Array.isArray(raw.trackers)) cfg.trackers = raw.trackers.filter(t => typeof t === 'string' && t.trim()).map(t => t.trim())
  if (Array.isArray(raw.hiddenTrackers)) cfg.hiddenTrackers = raw.hiddenTrackers.filter(t => typeof t === 'string' && t.trim()).map(t => t.trim())
  if (typeof raw.kokoroHost === 'string') cfg.kokoroHost = raw.kokoroHost.trim()
  const days = Number(raw.sessionsDays)
  if (Number.isFinite(days) && days >= 1 && days <= 30) cfg.sessionsDays = days
  if (STICKY_COLORS.includes(raw.stickyColor)) cfg.stickyColor = raw.stickyColor
  if (CAPTION_COLORS.includes(raw.captionColor)) cfg.captionColor = raw.captionColor
  if (typeof raw.singleKeys === 'boolean') cfg.singleKeys = raw.singleKeys
  if (typeof raw.tips === 'boolean') cfg.tips = raw.tips
  if (typeof raw.tidyStorage === 'boolean') cfg.tidyStorage = raw.tidyStorage
  if (TIDY_GAPS.includes(raw.tidyGap)) cfg.tidyGap = raw.tidyGap
  if (EDITORS.includes(raw.editor)) cfg.editor = raw.editor
  if (THEMES.includes(raw.theme)) cfg.theme = raw.theme
  if (typeof raw.updates === 'boolean') cfg.updates = raw.updates
  if (typeof raw.scanTrackers === 'boolean') cfg.scanTrackers = raw.scanTrackers
  for (const k of EXTRAS) if (typeof raw.extras?.[k] === 'boolean') cfg.extras[k] = raw.extras[k]
  for (const k of AGENTS) if (AGENT_ACCESS.includes(raw.agentAccess?.[k])) cfg.agentAccess[k] = raw.agentAccess[k]
  if (typeof raw.agentFence === 'boolean') cfg.agentFence = raw.agentFence
  if (raw.tourVoice && typeof raw.tourVoice === 'object') {
    if (typeof raw.tourVoice.voice === 'string' && TOUR_VOICE.test(raw.tourVoice.voice)) cfg.tourVoice.voice = raw.tourVoice.voice
    if (typeof raw.tourVoice.ahead === 'boolean') cfg.tourVoice.ahead = raw.tourVoice.ahead
  }
  if (raw.inView && typeof raw.inView === 'object') cfg.inView = inViewOf(raw.inView)
  if (raw.chat && typeof raw.chat === 'object') {
    if (CHAT_AGENTS.includes(raw.chat.agent)) cfg.chat.agent = raw.chat.agent
    for (const a of CHAT_AGENTS) if (typeof raw.chat.models?.[a] === 'string' && MODEL_ID.test(raw.chat.models[a])) cfg.chat.models[a] = raw.chat.models[a]
    if (typeof raw.chat.cwd === 'string' && (!raw.chat.cwd || path.isAbsolute(raw.chat.cwd))) cfg.chat.cwd = raw.chat.cwd
    if (typeof raw.chat.allTools === 'boolean') cfg.chat.allTools = raw.chat.allTools
  }
  return cfg
}

const CHAT_AGENTS = ['claude', 'codex']
const MODEL_ID = /^[\w.:\[\]-]{0,80}$/

/**
 * The journal became an extra in 0.2.6, off for new installs. Someone who already keeps one (pages in the journal
 * folder, or the Kokoro sync set up) keeps it on. Decided once, the first time this version starts, and written down
 * so it never flips by itself later.
 */
export function settleJournalExtra() {
  const raw = readRawConfig()
  if (typeof raw.extras?.journal === 'boolean') return raw.extras.journal
  if (unreadable) return false
  const cfg = loadConfig()
  let used = Boolean(cfg.kokoroHost)
  try {
    used ||= fs.readdirSync(path.join(cfg.notesDir, 'journal')).some(n => /\.md$/i.test(n))
  } catch {}
  raw.extras = typeof raw.extras === 'object' && raw.extras ? raw.extras : {}
  raw.extras.journal = used
  writeConfigFile(raw)
  return used
}

/** Applies only the settings the app may change, checked; returns the new config. */
export function saveConfig(patch) {
  const raw = rawToChange()
  for (const k of PATH_KEYS) {
    if (typeof patch[k] === 'string' && patch[k].trim()) {
      if (!path.isAbsolute(patch[k].trim())) throw new UserError(`${k} must be an absolute path`)
      raw[k] = patch[k].trim()
    }
  }
  if (typeof patch.todoistToken === 'string') raw.todoistToken = patch.todoistToken.trim()
  if (Array.isArray(patch.trackers)) raw.trackers = patch.trackers.filter(t => typeof t === 'string' && t.trim()).map(t => t.trim())
  if (Array.isArray(patch.hiddenTrackers)) raw.hiddenTrackers = patch.hiddenTrackers.filter(t => typeof t === 'string' && t.trim()).map(t => t.trim()).slice(-200)
  if (patch.sessionsDays !== undefined) {
    const d = Number(patch.sessionsDays)
    if (!Number.isFinite(d) || d < 1 || d > 30) throw new UserError('sessionsDays must be between 1 and 30')
    raw.sessionsDays = d
  }
  if (patch.stickyColor !== undefined) {
    if (!STICKY_COLORS.includes(patch.stickyColor)) throw new UserError(`stickyColor is one of ${STICKY_COLORS.join(', ')}`)
    raw.stickyColor = patch.stickyColor
  }
  if (patch.captionColor !== undefined) {
    if (!CAPTION_COLORS.includes(patch.captionColor)) throw new UserError(`captionColor is one of ${CAPTION_COLORS.join(', ')}`)
    raw.captionColor = patch.captionColor
  }
  if (patch.tidyStorage !== undefined) {
    if (typeof patch.tidyStorage !== 'boolean') throw new UserError('tidyStorage is true or false')
    raw.tidyStorage = patch.tidyStorage
  }
  if (patch.singleKeys !== undefined) {
    if (typeof patch.singleKeys !== 'boolean') throw new UserError('singleKeys is true or false')
    raw.singleKeys = patch.singleKeys
  }
  if (patch.tips !== undefined) {
    if (typeof patch.tips !== 'boolean') throw new UserError('tips is true or false')
    raw.tips = patch.tips
  }
  if (patch.tidyGap !== undefined) {
    if (!TIDY_GAPS.includes(patch.tidyGap)) throw new UserError(`tidyGap is one of ${TIDY_GAPS.join(', ')}`)
    raw.tidyGap = patch.tidyGap
  }
  if (patch.scanTrackers !== undefined) {
    if (typeof patch.scanTrackers !== 'boolean') throw new UserError('scanTrackers is true or false')
    raw.scanTrackers = patch.scanTrackers
  }
  if (patch.updates !== undefined) {
    if (typeof patch.updates !== 'boolean') throw new UserError('updates is true or false')
    raw.updates = patch.updates
  }
  if (patch.extras !== undefined) {
    if (!patch.extras || typeof patch.extras !== 'object') throw new UserError('extras is an object')
    raw.extras = typeof raw.extras === 'object' && raw.extras ? raw.extras : {}
    for (const [k, v] of Object.entries(patch.extras)) {
      if (!EXTRAS.includes(k) || typeof v !== 'boolean') throw new UserError(`extras are ${EXTRAS.join(', ')}, each true or false`)
      raw.extras[k] = v
    }
  }
  if (patch.inView !== undefined) {
    if (!patch.inView || typeof patch.inView !== 'object') throw new UserError('inView is { lines, tasks }')
    if (patch.inView.lines !== undefined && !Array.isArray(patch.inView.lines)) throw new UserError('inView.lines is a list of thoughts')
    raw.inView = inViewOf({ ...inViewOf(raw.inView || {}), ...patch.inView })
  }
  if (patch.agentAccess !== undefined) {
    if (!patch.agentAccess || typeof patch.agentAccess !== 'object') throw new UserError('agentAccess is an object')
    raw.agentAccess = typeof raw.agentAccess === 'object' && raw.agentAccess ? raw.agentAccess : {}
    for (const [k, v] of Object.entries(patch.agentAccess)) {
      if (!AGENTS.includes(k) || !AGENT_ACCESS.includes(v)) throw new UserError(`agentAccess: ${AGENTS.join(', ')}, each one of ${AGENT_ACCESS.join(', ')}`)
      raw.agentAccess[k] = v
    }
  }
  if (patch.agentFence !== undefined) {
    if (typeof patch.agentFence !== 'boolean') throw new UserError('agentFence is true or false')
    raw.agentFence = patch.agentFence
  }
  if (patch.chat !== undefined) {
    const c = patch.chat
    if (!c || typeof c !== 'object') throw new UserError('chat is an object')
    raw.chat = typeof raw.chat === 'object' && raw.chat ? raw.chat : {}
    if (c.agent !== undefined) {
      if (!CHAT_AGENTS.includes(c.agent)) throw new UserError('chat.agent is claude or codex')
      raw.chat.agent = c.agent
    }
    if (c.models !== undefined) {
      if (!c.models || typeof c.models !== 'object') throw new UserError('chat.models is an object')
      raw.chat.models = typeof raw.chat.models === 'object' && raw.chat.models ? raw.chat.models : {}
      for (const [a, m] of Object.entries(c.models)) {
        if (!CHAT_AGENTS.includes(a) || typeof m !== 'string' || !MODEL_ID.test(m)) throw new UserError('chat.models: a model id for claude or codex')
        raw.chat.models[a] = m
      }
    }
    if (c.cwd !== undefined) {
      if (typeof c.cwd !== 'string' || (c.cwd && !path.isAbsolute(c.cwd))) throw new UserError('chat.cwd is a full path, or empty for the Cockpit folder')
      raw.chat.cwd = c.cwd
    }
    if (c.allTools !== undefined) {
      if (typeof c.allTools !== 'boolean') throw new UserError('chat.allTools is true or false')
      raw.chat.allTools = c.allTools
    }
  }
  if (patch.tourVoice !== undefined) {
    const t = patch.tourVoice
    if (!t || typeof t !== 'object') throw new UserError('tourVoice is { voice, ahead }')
    raw.tourVoice = typeof raw.tourVoice === 'object' && raw.tourVoice ? raw.tourVoice : {}
    if (t.voice !== undefined) {
      if (typeof t.voice !== 'string' || !TOUR_VOICE.test(t.voice)) throw new UserError("tourVoice.voice is a voice pack voice's id (af_heart), or empty")
      raw.tourVoice.voice = t.voice
    }
    if (t.ahead !== undefined) {
      if (typeof t.ahead !== 'boolean') throw new UserError('tourVoice.ahead is true or false')
      raw.tourVoice.ahead = t.ahead
    }
  }
  if (patch.theme !== undefined) {
    if (!THEMES.includes(patch.theme)) throw new UserError(`theme is one of ${THEMES.join(', ')}`)
    raw.theme = patch.theme
  }
  if (patch.editor !== undefined) {
    if (!EDITORS.includes(patch.editor)) throw new UserError(`editor is one of ${EDITORS.join(', ')}`)
    raw.editor = patch.editor
  }
  writeConfigFile(raw)
  return loadConfig()
}

/** The config as the browser may see it: never the token itself. */
export function publicConfig(cfg) {
  const { todoistToken, ...rest } = cfg
  return { ...rest, hasTodoistToken: Boolean(todoistToken), dataDir: DATA_DIR, port: PORT, version: VERSION, changelog: CHANGELOG, repository: REPOSITORY, windows: os.release() }
}

export function writeFileAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, data)
  // On Windows, a rename over a file something else has open for a moment (a virus scan, the search indexer, another
  // reader) fails with EPERM, EACCES or EBUSY: try again a few times, a little later each time, before giving up
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(tmp, file)
    } catch (e) {
      if (i >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) {
        fs.rmSync(tmp, { force: true })
        throw e
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (i + 1))
    }
  }
}

/** True when target is root or inside it (case-insensitive on Windows, as path.relative is there). */
export function within(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** An error whose message is safe and useful to show the person (sent as 400). */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

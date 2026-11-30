// Cockpit's board tools (show, snippet and the board: the MCP server in server/mcp.js) in the other agents people use,
// not only Claude Code: Codex, Gemini CLI, Antigravity, Cursor, VS Code, the Claude app, Grok, Windsurf and OpenCode.
// Each keeps its MCP servers in a config file of its own; Connect writes Cockpit's entry there (the rest of the file
// is left as it was), Disconnect takes it out. Nothing is written unless the person asks, from Settings.
import { appPath } from './app-root.js'
import fs from 'node:fs'
import path from 'node:path'
import { HOME, UserError, writeFileAtomic } from './config.js'

const MCP = appPath('server', 'mcp.js')
const NAME = 'cockpit'

// where an app keeps its settings: %APPDATA% on Windows, Application Support on a Mac, ~/.config on Linux (from the
// home folder, so tests can use a home of their own)
const appData = (...p) =>
  process.platform === 'win32'
    ? path.join(HOME, 'AppData', 'Roaming', ...p)
    : process.platform === 'darwin'
      ? path.join(HOME, 'Library', 'Application Support', ...p)
      : path.join(HOME, '.config', ...p)

/**
 * The agents Cockpit can connect, each with its config file and the form of its entry: json (a "mcpServers" object,
 * or "servers" for VS Code, "mcp" for OpenCode) or toml (a [mcp_servers.cockpit] table). One entry per settings file:
 * `also` names every app that reads that file (the ChatGPT desktop app runs Codex and shares its settings), so a
 * person sees one row, not three that all change the same file. Installed = the file's folder is there.
 */
export const HARNESSES = [
  { id: 'codex', name: 'Codex and ChatGPT', also: 'Codex CLI, the ChatGPT desktop app and the Codex IDE extension', kind: 'toml', file: () => path.join(process.env.CODEX_HOME && !process.env.COCKPIT_HOME ? process.env.CODEX_HOME : path.join(HOME, '.codex'), 'config.toml') },
  { id: 'gemini', name: 'Gemini CLI', also: 'Gemini CLI and Gemini Code Assist', kind: 'json', key: 'mcpServers', file: () => path.join(HOME, '.gemini', 'settings.json') },
  { id: 'antigravity', name: 'Antigravity', kind: 'json', key: 'mcpServers', file: () => path.join(HOME, '.gemini', 'antigravity', 'mcp_config.json') },
  { id: 'cursor', name: 'Cursor', kind: 'json', key: 'mcpServers', file: () => path.join(HOME, '.cursor', 'mcp.json') },
  { id: 'vscode', name: 'VS Code', also: 'GitHub Copilot chat in VS Code', kind: 'json', key: 'servers', stdioType: true, file: () => appData('Code', 'User', 'mcp.json') },
  { id: 'claude-app', name: 'Claude app chat', also: "The Claude desktop app's Chat tab (its Code tab is Claude Code)", kind: 'json', key: 'mcpServers', file: () => appData('Claude', 'claude_desktop_config.json') },
  { id: 'grok', name: 'Grok CLI', kind: 'toml', file: () => path.join(HOME, '.grok', 'config.toml') },
  { id: 'windsurf', name: 'Windsurf', kind: 'json', key: 'mcpServers', file: () => path.join(HOME, '.codeium', 'windsurf', 'mcp_config.json') },
  { id: 'opencode', name: 'OpenCode', kind: 'json', key: 'mcp', opencode: true, file: () => path.join(HOME, '.config', 'opencode', 'opencode.json') },
]

const byId = id => {
  const h = HARNESSES.find(x => x.id === id)
  if (!h) throw new UserError(`No agent called ${id}`)
  return h
}
const sameFile = (a, b) => path.resolve(String(a || '')).toLowerCase() === path.resolve(String(b || '')).toLowerCase()

// ---- JSON configs ---------------------------------------------------------------------------------------------

function readJsonConfig(file) {
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return {}
  }
  if (!text.trim()) return {}
  try {
    const j = JSON.parse(text)
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object')
    return j
  } catch {
    // (VS Code's allows comments: rather than lose them, nothing is written)
    throw new UserError(`${file} isn't plain JSON (comments, or a typo), so Cockpit didn't change it. Add Cockpit there by hand: command "${process.execPath}", argument "${MCP}"`)
  }
}

function jsonEntry(h) {
  if (h.opencode) return { type: 'local', command: [process.execPath, MCP], enabled: true }
  return { ...(h.stdioType ? { type: 'stdio' } : {}), command: process.execPath, args: [MCP] }
}

const argsOf = entry => (Array.isArray(entry?.command) ? entry.command.slice(1) : entry?.args || [])

// ---- TOML configs (Codex, Grok): a [mcp_servers.cockpit] table, written and taken out as text ------------------

const TABLE = /^\s*\[\s*mcp_servers\.(?:cockpit|"cockpit")\s*(?:\.[^\]]*)?\]\s*$/
const ANY_TABLE = /^\s*\[/

/** The file without Cockpit's table (and its sub-tables), and that table's lines. */
function splitToml(text) {
  const kept = []
  const ours = []
  let inOurs = false
  for (const line of text.split(/\r?\n/)) {
    if (ANY_TABLE.test(line)) inOurs = TABLE.test(line)
    ;(inOurs ? ours : kept).push(line)
  }
  return { kept: kept.join('\n').replace(/\n{3,}$/, '\n\n'), ours: ours.join('\n') }
}

// a TOML basic string is written as JSON writes a string (backslashes and quotes escaped)
const tomlString = s => JSON.stringify(String(s))
const tomlTable = () => `[mcp_servers.${NAME}]\ncommand = ${tomlString(process.execPath)}\nargs = [${tomlString(MCP)}]\n`

// ---- status, connect, disconnect -------------------------------------------------------------------------------

/** One agent: installed (its folder is there), and connected: yes (to this Cockpit), other (another copy), or no. */
function statusOf(h) {
  const file = h.file()
  const installed = fs.existsSync(path.dirname(file))
  let connected = 'no'
  let problem = ''
  try {
    if (h.kind === 'toml') {
      const { ours } = splitToml(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')
      if (ours.trim()) connected = ours.includes(tomlString(MCP)) || ours.toLowerCase().includes(MCP.toLowerCase()) ? 'yes' : 'other'
    } else {
      const entry = readJsonConfig(file)[h.key]?.[NAME]
      if (entry) connected = argsOf(entry).some(a => sameFile(a, MCP)) ? 'yes' : 'other'
    }
  } catch (e) {
    problem = e.message
  }
  return { id: h.id, name: h.name, ...(h.also ? { also: h.also } : {}), file, installed, connected, ...(problem ? { problem } : {}) }
}

export const harnessStatus = () => HARNESSES.map(statusOf)

/** Writes Cockpit's entry into the agent's config (replacing an older one); the rest of the file stays as it was. */
export function connectHarness(id) {
  const h = byId(id)
  const file = h.file()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (h.kind === 'toml') {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    const { kept } = splitToml(text)
    const body = kept.trimEnd()
    writeFileAtomic(file, `${body ? body + '\n\n' : ''}${tomlTable()}`)
  } else {
    const j = readJsonConfig(file)
    const box = j[h.key] && typeof j[h.key] === 'object' && !Array.isArray(j[h.key]) ? j[h.key] : {}
    j[h.key] = { ...box, [NAME]: jsonEntry(h) }
    writeFileAtomic(file, JSON.stringify(j, null, 2) + '\n')
  }
  return statusOf(h)
}

/** Takes Cockpit's entry out of the agent's config, leaving everything else. */
export function disconnectHarness(id) {
  const h = byId(id)
  const file = h.file()
  if (!fs.existsSync(file)) return statusOf(h)
  if (h.kind === 'toml') {
    const { kept, ours } = splitToml(fs.readFileSync(file, 'utf8'))
    if (ours.trim()) writeFileAtomic(file, kept.trimEnd() + '\n')
  } else {
    const j = readJsonConfig(file)
    if (j[h.key]?.[NAME]) {
      delete j[h.key][NAME]
      writeFileAtomic(file, JSON.stringify(j, null, 2) + '\n')
    }
  }
  return statusOf(h)
}

/** What an MCP client calls itself (initialize's clientInfo.name), as people know it. */
export function harnessLabel(clientName) {
  const n = String(clientName || '').toLowerCase()
  if (!n) return ''
  if (n.includes('codex')) return 'Codex'
  if (n.includes('antigravity')) return 'Antigravity'
  if (n.includes('gemini')) return 'Gemini'
  if (n.includes('cursor')) return 'Cursor'
  if (n.includes('windsurf') || n.includes('codeium')) return 'Windsurf'
  if (n.includes('opencode')) return 'OpenCode'
  if (n.includes('grok')) return 'Grok'
  if (n.includes('visual studio code') || n === 'vscode' || n.includes('copilot')) return 'VS Code'
  if (n.includes('claude')) return 'Claude'
  return String(clientName).slice(0, 40)
}

// Connects Cockpit to Claude Code, or takes it away again, for the installer, the uninstaller and `npm run setup`:
//
//   node claude-setup.mjs add-hook --node <node.exe> [--settings <file>]     Outputs (a Stop hook) and board messages
//                                                                            (UserPromptSubmit and Stop) in settings.json
//   node claude-setup.mjs remove-hook [--only <folder>] [--settings <file>]  takes Cockpit's hook out (only one
//                                                                            that runs from <folder>, with --only)
//   node claude-setup.mjs has-hook [--settings <file>]                       prints yes or no
//
// Only Cockpit's own hooks are ever touched (found by their scripts, server/claude/outputs-hook.js and board-hook.js); the rest of
// settings.json stays as it was, and the old file is kept beside it as settings.json.cockpit-backup.
// The MCP server (the show and snippet tools) is added with Claude Code's own `claude mcp add` instead.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const HOOK = path.resolve(here, '..', 'server', 'claude', 'outputs-hook.js')
const BOARD_HOOK = path.resolve(here, '..', 'server', 'claude', 'board-hook.js')
const ours = cmd => /(outputs|board)-hook\.js/i.test(String(cmd || '')) && /cockpit/i.test(String(cmd || ''))
const isBoardHook = cmd => /board-hook\.js/i.test(String(cmd || '')) && /cockpit/i.test(String(cmd || ''))
const fwd = p => p.replace(/\\/g, '/')

export function readSettings(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'))
    return s && typeof s === 'object' ? s : {}
  } catch (e) {
    if (e.code === 'ENOENT') return {}
    throw new Error(`${file} isn't valid JSON, so it was left alone (${e.message})`)
  }
}

export function write(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.cockpit-backup')
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n')
  fs.renameSync(tmp, file)
}

// the events Cockpit's hooks run on: Stop (what the turn made, when it ends; and what the user sent on the board while
// it worked), PostToolUse for show_widget (a drawing goes to Cockpit the moment it's drawn, not when the turn ends) and
// UserPromptSubmit (what waited on the board comes with the prompt)
const EVENTS = ['Stop', 'PostToolUse', 'UserPromptSubmit']
export const DRAWING_MATCHER = '.*show_widget'

/** The settings without Cockpit's hooks (other hooks, and everything else, kept). */
export function withoutHook(settings, only = '') {
  const mine = cmd => ours(cmd) && (!only || fwd(String(cmd)).toLowerCase().includes(fwd(only).toLowerCase()))
  const s = structuredClone(settings)
  for (const ev of EVENTS) {
    const groups = s.hooks?.[ev]
    if (!Array.isArray(groups)) continue
    const kept = groups
      .map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !mine(h.command)) }))
      .filter(g => g.hooks.length)
    if (kept.length) s.hooks[ev] = kept
    else delete s.hooks[ev]
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks
  return s
}

/** The settings with Cockpit's hook, once (an older one is replaced, e.g. after Cockpit moved). */
export function withHook(settings, node) {
  const s = withoutHook(settings)
  s.hooks ||= {}
  s.hooks.Stop ||= []
  const command = `"${fwd(node)}" "${fwd(HOOK)}"`
  s.hooks.Stop.push({ hooks: [{ type: 'command', command, timeout: 20 }] })
  s.hooks.PostToolUse ||= []
  s.hooks.PostToolUse.push({ matcher: DRAWING_MATCHER, hooks: [{ type: 'command', command, timeout: 10 }] })
  const board = `"${fwd(node)}" "${fwd(BOARD_HOOK)}"`
  s.hooks.Stop.push({ hooks: [{ type: 'command', command: board, timeout: 10 }] })
  s.hooks.UserPromptSubmit ||= []
  s.hooks.UserPromptSubmit.push({ hooks: [{ type: 'command', command: board, timeout: 10 }] })
  return s
}

export const hasHook = settings => (settings.hooks?.Stop || []).some(g => (g.hooks || []).some(h => ours(h.command) && !isBoardHook(h.command)))
/** Whether board messages reach chats through the hook (added in 0.2.78; Connect adds it). */
export const hasBoardHook = settings => (settings.hooks?.UserPromptSubmit || []).some(g => (g.hooks || []).some(h => isBoardHook(h.command)))
/** Whether Cockpit's hook also runs as each drawing is made (added in 0.2.43; Connect, or the update, adds it). */
export const hasDrawingHook = settings => (settings.hooks?.PostToolUse || []).some(g => (g.hooks || []).some(h => ours(h.command)))

const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [, , action, ...rest] = process.argv
  const arg = name => {
    const i = rest.indexOf(name)
    return i >= 0 ? rest[i + 1] : undefined
  }
  const file = arg('--settings') || path.join(os.homedir(), '.claude', 'settings.json')
  try {
    const settings = readSettings(file)
    if (action === 'add-hook') {
      const node = arg('--node') || process.execPath
      write(file, withHook(settings, node))
      console.log('added')
    } else if (action === 'remove-hook') {
      const after = withoutHook(settings, arg('--only') || '')
      if (JSON.stringify(after) !== JSON.stringify(settings)) write(file, after)
      console.log('removed')
    } else if (action === 'has-hook') {
      console.log(hasHook(settings) ? 'yes' : 'no')
    } else {
      console.error('usage: claude-setup.mjs add-hook --node <node.exe> | remove-hook | has-hook [--settings <file>]')
      process.exit(2)
    }
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}

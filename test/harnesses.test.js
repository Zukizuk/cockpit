// Cockpit's board tools in other agents (server/lib/harnesses.js): Connect writes Cockpit's MCP entry into each
// agent's own config (JSON or TOML) and leaves the rest as it was; Disconnect takes only that entry out.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-harnesses-'))
process.env.COCKPIT_HOME = T
process.env.COCKPIT_DATA = path.join(T, '.cockpit')
const h = await import('../server/lib/harnesses.js')
const fileOf = id => h.HARNESSES.find(x => x.id === id).file()
const statusOf = id => h.harnessStatus().find(x => x.id === id)
const write = (file, text) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text))

test('harnesses: not installed until its folder is there; Connect writes the entry and keeps the other servers (JSON)', () => {
  assert.equal(statusOf('cursor').installed, false)
  const file = fileOf('cursor')
  write(file, JSON.stringify({ mcpServers: { github: { command: 'npx', args: ['gh'] } }, other: 1 }))
  assert.deepEqual([statusOf('cursor').installed, statusOf('cursor').connected], [true, 'no'])
  assert.equal(h.connectHarness('cursor').connected, 'yes')
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(j.mcpServers.github, { command: 'npx', args: ['gh'] }, 'the others stay')
  assert.equal(j.other, 1)
  assert.equal(j.mcpServers.cockpit.command, process.execPath)
  assert.match(j.mcpServers.cockpit.args[0], /server[\\/]mcp\.js$/)

  // another copy of Cockpit: said so, and Connect again points it here
  j.mcpServers.cockpit.args = ['/somewhere/else/server/mcp.js']
  fs.writeFileSync(file, JSON.stringify(j))
  assert.equal(statusOf('cursor').connected, 'other')
  assert.equal(h.connectHarness('cursor').connected, 'yes')

  assert.equal(h.disconnectHarness('cursor').connected, 'no')
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers), ['github'], 'only Cockpit taken out')
})

test('harnesses: an empty config file is fine; VS Code gets type stdio under servers; OpenCode its own form', () => {
  write(fileOf('antigravity'), '')
  assert.equal(h.connectHarness('antigravity').connected, 'yes')
  assert.ok(JSON.parse(fs.readFileSync(fileOf('antigravity'), 'utf8')).mcpServers.cockpit)

  write(fileOf('vscode'), JSON.stringify({ servers: { playwright: { type: 'stdio', command: 'npx' } }, inputs: [] }))
  h.connectHarness('vscode')
  const v = JSON.parse(fs.readFileSync(fileOf('vscode'), 'utf8'))
  assert.equal(v.servers.cockpit.type, 'stdio')
  assert.ok(v.servers.playwright)
  assert.deepEqual(v.inputs, [])

  write(fileOf('opencode'), JSON.stringify({ $schema: 'https://opencode.ai/config.json' }))
  assert.equal(h.connectHarness('opencode').connected, 'yes')
  const o = JSON.parse(fs.readFileSync(fileOf('opencode'), 'utf8')).mcp.cockpit
  assert.deepEqual([o.type, o.enabled, o.command[0]], ['local', true, process.execPath])
})

test('harnesses: a config with comments is left alone, with how to add Cockpit by hand', () => {
  const file = fileOf('gemini')
  write(file, '{\n  // mine\n  "mcpServers": {}\n}\n')
  assert.throws(() => h.connectHarness('gemini'), /isn't plain JSON.*by hand/)
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  // mine\n  "mcpServers": {}\n}\n', 'untouched')
  assert.match(statusOf('gemini').problem, /isn't plain JSON/)
})

test('harnesses: TOML (Codex, Grok): a [mcp_servers.cockpit] table added, replaced and taken out; the rest stays', () => {
  const file = fileOf('codex')
  const before = 'model = "gpt-5"\n\n[mcp_servers.node_repl]\ncommand = "node"\nargs = ["repl.js"]\n\n[mcp_servers.node_repl.env]\nA = "1"\n'
  write(file, before)
  assert.equal(statusOf('codex').connected, 'no')
  assert.equal(h.connectHarness('codex').connected, 'yes')
  let text = fs.readFileSync(file, 'utf8')
  assert.ok(text.startsWith(before.trimEnd()), 'what was there stays, in order')
  assert.match(text, /\[mcp_servers\.cockpit\]\ncommand = ".+"\nargs = \[".+mcp\.js"\]\n$/)
  // a Windows path's backslashes are escaped, as TOML's basic strings need
  if (process.platform === 'win32') assert.match(text, /command = "[A-Za-z]:\\\\/)

  // a table after Cockpit's stays when Cockpit's is replaced or taken out
  fs.writeFileSync(file, text.replace(/args = \[.*\]\n$/, 'args = ["/old/server/mcp.js"]\n') + '\n[profiles.fast]\nmodel = "o4"\n')
  assert.equal(statusOf('codex').connected, 'other')
  h.connectHarness('codex')
  text = fs.readFileSync(file, 'utf8')
  assert.equal((text.match(/\[mcp_servers\.cockpit\]/g) || []).length, 1, 'one table, not two')
  assert.match(text, /\[profiles\.fast\]\nmodel = "o4"/)
  assert.doesNotMatch(text, /\/old\/server/)

  assert.equal(h.disconnectHarness('codex').connected, 'no')
  text = fs.readFileSync(file, 'utf8')
  assert.doesNotMatch(text, /cockpit/)
  assert.match(text, /\[mcp_servers\.node_repl\.env\]\nA = "1"/)
  assert.match(text, /\[profiles\.fast\]/)
})

test('harnesses: a board call names the agent it came from', () => {
  assert.equal(h.harnessLabel('codex-mcp-client'), 'Codex')
  assert.equal(h.harnessLabel('gemini-cli-mcp-client'), 'Gemini')
  assert.equal(h.harnessLabel('antigravity'), 'Antigravity')
  assert.equal(h.harnessLabel('Visual Studio Code'), 'VS Code')
  assert.equal(h.harnessLabel('cursor-vscode'), 'Cursor')
  assert.equal(h.harnessLabel(''), '')
  assert.equal(h.harnessLabel('some-new-agent'), 'some-new-agent')
  assert.match(statusOf('codex').also, /ChatGPT desktop app/, 'one row for the settings file Codex and the ChatGPT app share')
})

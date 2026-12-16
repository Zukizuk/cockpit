// The Claude Code side of Cockpit: the Outputs hook (what a turn made) and adding or removing it in settings.json.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { lastTurn, run, turnItems } from '../server/claude/outputs-hook.js'
import { hasBoardHook, hasDrawingHook, hasHook, withHook, withoutHook } from '../scripts/claude-setup.mjs'
import { answerFor, listenCommand, viewLine } from '../server/claude/board-hook.js'

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-claude-'))
after(() => fs.rmSync(T, { recursive: true, force: true }))
const line = o => JSON.stringify(o)
const at = s => new Date(Date.now() - s * 1000).toISOString()

function transcript(file, report) {
  const lines = [
    line({ type: 'user', message: { content: 'an earlier prompt' }, timestamp: at(600) }),
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'C:/old/before.md' } }] }, timestamp: at(590) }),
    line({ type: 'user', message: { content: [{ type: 'text', text: 'write the report and draft the email' }] }, timestamp: at(60) }),
    line({ type: 'assistant', message: { content: [{ type: 'text', text: 'On it.' }, { type: 'tool_use', name: 'Write', input: { file_path: report } }] }, timestamp: at(50) }),
    line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] }, timestamp: at(49) }),
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] }, timestamp: at(40) }),
    line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'C:/agent/scratch.md' } }] }, timestamp: at(39) }),
    line({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'text',
            text: 'Done. Here is the email:\n\n> Hi team, the report is ready. Thanks!\n\nRun it again with:\n\n```powershell\nnpm test\n```\n\nSee https://github.com/Zukizuk/cockpit for more.',
          },
        ],
      },
      timestamp: at(30),
    }),
  ]
  fs.writeFileSync(file, lines.join('\n') + '\n{"type":"assist') // a half-written last line, as while Claude is still writing
}

test('the Outputs hook reads the last turn: files written, the draft, the command and the link', async () => {
  // a real project folder: files in temp folders are scratch work, never listed
  const report = 'C:/work/acme/report.md'
  const file = path.join(T, 'chat.jsonl')
  transcript(file, report)

  const turn = lastTurn(fs.readFileSync(file, 'utf8').split('\n'))
  assert.deepEqual(turn.touched, [report], 'only this turn, only the main chat (not the earlier turn, not a subagent)')
  assert.match(turn.reply, /^Done\./, 'the reply is the text after the last tool call')

  const items = turnItems(turn, { cwd: T })
  assert.deepEqual(items.map(i => i.kind), ['draft', 'command', 'file', 'link'])
  assert.equal(items.find(i => i.kind === 'command').text, 'npm test')
  assert.match(items.find(i => i.kind === 'draft').text, /report is ready/)

  const data = path.join(T, '.cockpit')
  fs.mkdirSync(data)
  const name = await run({ transcript_path: file, session_id: 's1', cwd: 'C:/work/acme' }, { data })
  const req = JSON.parse(fs.readFileSync(path.join(data, 'inbox', name), 'utf8'))
  assert.equal(req.outputs.from, 'Claude · acme')
  assert.equal(req.outputs.session, 's1')
  assert.equal(req.outputs.items.length, 4)
  assert.deepEqual(fs.readdirSync(path.join(data, 'inbox')).filter(n => n.endsWith('.tmp')), [], 'no half-written file left')

  assert.equal(await run({ transcript_path: file }, { data: '' }), null, 'Cockpit not set up on this PC: nothing written')
})

test('Claude Code settings: Cockpit adds its own hook once and removes only that, keeping everything else', () => {
  const theirs = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [] }] } }
  const once = withHook(theirs, 'C:\\Program Files\\Cockpit\\runtime\\node.exe')
  const twice = withHook(once, 'D:\\Cockpit\\runtime\\node.exe')
  assert.ok(hasHook(twice))
  assert.equal(twice.hooks.Stop.length, 3, 'their hook and our two (Outputs, board messages): adding again replaces, never doubles')
  assert.match(twice.hooks.Stop[1].hooks[0].command, /^"D:\/Cockpit\/runtime\/node\.exe" ".*cockpit.*outputs-hook\.js"$/i)
  const back = withoutHook(twice)
  assert.deepEqual(back, theirs, 'taking it out leaves their settings exactly as they were')
  assert.deepEqual(withoutHook({ hooks: { Stop: once.hooks.Stop.slice(1) } }), {}, 'an empty hooks block is tidied away')
  assert.equal(hasHook({}), false)
})

test('board messages: Connect adds the hook on each prompt and turn end, once, and takes it out with the rest', () => {
  const theirs = { hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } }
  const once = withHook(withHook(theirs, 'C:/n/node.exe'), 'C:/m/node.exe')
  assert.ok(hasBoardHook(once))
  assert.equal(once.hooks.UserPromptSubmit.length, 2, 'theirs and ours, never doubled')
  assert.match(once.hooks.UserPromptSubmit[1].hooks[0].command, /^"C:\/m\/node\.exe" ".*cockpit.*board-hook\.js"$/i)
  assert.equal(once.hooks.Stop.filter(g => /board-hook/.test(g.hooks[0].command)).length, 1, 'and on the turn end, once')
  assert.ok(hasHook(once), 'the Outputs hook is still told apart')
  assert.equal(hasHook({ hooks: { Stop: once.hooks.Stop.filter(g => /board-hook/.test(g.hooks[0].command)) } }), false, 'the board hook alone is not the Outputs hook')
  assert.deepEqual(withoutHook(once), theirs)
  assert.equal(hasBoardHook({}), false)
})

test('board messages: what the hook says at a prompt and at a turn end', () => {
  const who = { label: 'Claude · demo', chat: 'run-9' }
  assert.equal(answerFor('UserPromptSubmit', { messages: [], open: 0 }, who), '', 'nothing waiting: nothing said')
  const p = JSON.parse(answerFor('UserPromptSubmit', { messages: ['The user, on the Cockpit board: add a total'] }, who))
  assert.equal(p.hookSpecificOutput.hookEventName, 'UserPromptSubmit')
  assert.match(p.hookSpecificOutput.additionalContext, /add a total[\s\S]*not from the chat/)
  const s = JSON.parse(answerFor('Stop', { messages: ['a', 'b'] }, who))
  assert.equal(s.decision, 'block', 'what came in while it worked keeps the turn going')
  assert.match(s.reason, /\(2\)/)
  const ask = JSON.parse(answerFor('Stop', { messages: [], open: 1, listening: false }, who))
  assert.match(ask.reason, /nothing is listening/)
  assert.ok(ask.reason.includes(listenCommand(who.label, who.chat)), 'with the very command to listen')
  assert.match(listenCommand(who.label, who.chat), /wait-ping\.mjs" "Claude · demo" --chat run-9$/)
  assert.equal(answerFor('Stop', { messages: [], open: 1, listening: false }, { ...who, stopHookActive: true }), '', 'asked once a turn')
  assert.equal(answerFor('Stop', { messages: [], open: 1, listening: true }, who), '', 'already listening')
  assert.equal(answerFor('Stop', { messages: [], open: 1, listening: false, stopped: true }, who), '', 'never after Stop listening')
  assert.equal(answerFor('Stop', null, who), '', 'Cockpit said nothing')
})

test('a drawing shown in the chat (show_widget) goes to Outputs as its code', async () => {
  const file = path.join(T, 'drawing.jsonl')
  const code = '<h2 class="sr-only">Two notes</h2><div style="color:var(--text-primary)">Post ideas</div>'
  fs.writeFileSync(
    file,
    [
      line({ type: 'user', message: { content: [{ type: 'text', text: 'draw the two fold styles' }] }, timestamp: at(30) }),
      line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__visualize__read_me', input: {} }] }, timestamp: at(25) }),
      line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__visualize__show_widget', input: { title: 'sticky_note_fold_styles', widget_code: code } }] }, timestamp: at(20) }),
      line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Here they are.' }] }, timestamp: at(10) }),
    ].join('\n') + '\n',
  )
  const data = path.join(T, '.cockpit-drawing')
  fs.mkdirSync(data)
  const name = await run({ transcript_path: file, session_id: 's2', cwd: 'C:/work/acme' }, { data })
  const [item] = JSON.parse(fs.readFileSync(path.join(data, 'inbox', name), 'utf8')).outputs.items
  assert.deepEqual(item, { kind: 'drawing', label: 'sticky_note_fold_styles', text: code }, 'sent as its code: Cockpit keeps it as a page')
})

test('a drawing reaches Cockpit as it is made: the PostToolUse hook on show_widget, without waiting for the turn', async () => {
  const data = path.join(T, '.cockpit-now')
  fs.mkdirSync(data)
  const code = '<div>Agents page</div>'
  const input = { hook_event_name: 'PostToolUse', session_id: 's3', cwd: 'C:/work/acme', tool_name: 'mcp__visualize__show_widget', tool_input: { title: 'agents_page', widget_code: code } }
  const name = await run(input, { data })
  const req = JSON.parse(fs.readFileSync(path.join(data, 'inbox', name), 'utf8'))
  assert.equal(req.outputs.session, 's3', 'the same chat group the turn adds to, so it is listed once')
  assert.deepEqual(req.outputs.items, [{ kind: 'drawing', label: 'agents_page', text: code }])
  assert.equal(await run({ ...input, tool_name: 'Write' }, { data }), null, 'another tool: nothing')
})

test('Claude Code settings: the drawing hook goes in and out with the Outputs hook', () => {
  const once = withHook({ hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'lint' }] }] } }, 'C:/n/node.exe')
  assert.ok(hasDrawingHook(once))
  assert.equal(once.hooks.PostToolUse.length, 2, 'theirs and ours')
  assert.equal(once.hooks.PostToolUse[1].matcher, '.*show_widget')
  assert.ok(new RegExp(once.hooks.PostToolUse[1].matcher).test('mcp__visualize__show_widget'))
  assert.equal(withHook(once, 'C:/n/node.exe').hooks.PostToolUse.length, 2, 'never doubled')
  assert.deepEqual(withoutHook(once), { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'lint' }] }] } })
  assert.equal(hasDrawingHook({ hooks: { Stop: once.hooks.Stop } }), false)
})

test("the board hook says what the user has selected or open full screen with each prompt, and nothing when nothing is", () => {
  const who = { label: 'Claude · x', chat: 'run-1' }
  assert.equal(viewLine({ space: 'Work', selected: [], full: '' }), '', 'nothing selected: no line')
  assert.equal(answerFor('UserPromptSubmit', { messages: [], view: { space: 'Work', selected: [], full: '' } }, who), '')
  const one = JSON.parse(answerFor('UserPromptSubmit', { messages: [], view: { space: 'Work', selected: ['Ideas', 'Plan'], full: '' } }, who))
  assert.match(one.hookSpecificOutput.additionalContext, /on the board "Work"; selected: "Ideas", "Plan"/)
  const full = viewLine({ space: '', selected: [], full: 'Report.pdf' })
  assert.match(full, /open full screen: "Report.pdf"/)
  assert.doesNotMatch(full, /on the board/, 'a private board is not named')
  // with board messages too: both, the messages first
  const both = JSON.parse(answerFor('UserPromptSubmit', { messages: ['The user, on the Cockpit board: hi'], view: { space: 'Work', selected: ['Ideas'] } }, who))
  assert.match(both.hookSpecificOutput.additionalContext, /hi[\s\S]*selected: "Ideas"/)
  // never at a turn's end
  assert.equal(answerFor('Stop', { messages: [], view: { space: 'Work', selected: ['Ideas'] } }, who), '')
})

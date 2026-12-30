# Connecting agents

How Cockpit connects to Claude Code and other agents, and what each may see.

## With Claude Code

Cockpit has an MCP server with six tools:

- `show`: puts a file, a web page, two files side by side, or written content (Markdown, HTML, code, a diagram)
  on your board, so you read long answers in a window of their own, not in the chat.
- `snippet`: leaves something you'll copy (a command, a connection string, a key) in Snippets instead of the chat.
- `board_snapshot` and `board_query`: read the cards you share.
- `board_act`: adds and changes cards: pages, tables, charts, diagrams, comments and tours.
- `board_guide`: tells the agent how to use the others well.

**Outputs** (an add-on: turn it on in Settings → Add-ons) lists what each Claude Code turn made, one group per chat: the files it wrote or edited, files its reply
names that changed during the turn, drafts, commands and links. A small Claude Code hook (`server/claude/outputs-hook.js`,
a Stop hook in `~/.claude/settings.json`) does this. It reads only the end of the chat's transcript, writes to
Cockpit's inbox, and never blocks Claude.

The installer offers to connect both. To do it by hand:

```powershell
claude mcp add --scope user cockpit -- "$env:LOCALAPPDATA\Programs\Cockpit\runtime\node.exe" "$env:LOCALAPPDATA\Programs\Cockpit\app\server\mcp.js"
```

```powershell
& "$env:LOCALAPPDATA\Programs\Cockpit\runtime\node.exe" "$env:LOCALAPPDATA\Programs\Cockpit\app\scripts\claude-setup.mjs" add-hook --node "$env:LOCALAPPDATA\Programs\Cockpit\runtime\node.exe"
```

`remove-hook` takes the hook out again.

Connect also adds two rules to Claude Code's settings (`permissions.deny`), so Claude Code doesn't read your notes
folder or Cockpit's data folder (`~/.cockpit`) directly. It gets what you share through the board tools instead.
Settings → Agents turns them off. They stop Claude Code's own file tools and the common shell commands; on Windows,
Claude Code doesn't sandbox the commands it runs, so a command that reads files another way still could. They guard against accidental reads, not a determined command.

With Outputs on, its button appears in the dock once something has arrived. Any other program or agent can add to it too, by
writing a JSON file to `%USERPROFILE%\.cockpit\inbox\`:

```json
{
  "outputs": {
    "from": "Claude",
    "session": "chat-id",
    "cwd": "C:\\path\\to\\project",
    "items": [
      { "kind": "file", "target": "C:\\path\\to\\report.md", "label": "report.md" },
      { "kind": "link", "target": "https://example.com" },
      { "kind": "command", "text": "npm test", "label": "Run the tests" }
    ]
  }
}
```

`kind` is one of `file`, `link`, `draft`, `command` or `prompt`. The same folder takes `{ "path": "…" }`,
`{ "url": "…" }` or `{ "left": "…", "right": "…" }` to open one thing straight away.

## With your other agents

The same board tools (show, snippet and the board) work in the other agents you use. **Settings → Agents** lists
the agents on this computer, one row per settings file: Claude Code, Codex and ChatGPT (the Codex CLI, the ChatGPT
desktop app and the Codex IDE extension share one), Gemini CLI, Antigravity, Cursor, VS Code, the Claude app's chat,
Grok, Windsurf and OpenCode; the ones not installed are folded away. **Connect** (or **Connect all**) adds Cockpit to
that agent's own MCP settings and leaves the rest of them as they are. Agents inside WSL aren't listed. Restart the agent, or start a new chat, to use the tools. What each may see on the board is
the **Other agents** setting, and their changes on the board are named after them. A settings file with comments in
it is left alone, with what to add by hand. Outputs (what each turn made) and Claude's listening stay Claude Code's
for now.

### Chat with an agent from the board

The round chat button in the bottom-right corner opens a chat with **Claude** or **Codex**: pick the agent and the
folder it works in, then ask ("line up the tables on this board", "sum up what's shared"). It answers as it works,
takes follow-ups, and stops with Stop. It sees and moves the cards you share; it reads files in its folder and changes
them only with **Can edit** ticked. Cockpit runs the CLI you installed and signed in to, on your own plan, through the
official SDKs (`@anthropic-ai/claude-agent-sdk`, `@openai/codex-sdk`), as T3 Code does; it never handles a key.
Sign Claude's CLI in once with `claude auth login` (the Claude app's sign-in is separate); Codex uses `codex login`,
and needs **Connect** in Settings → Agents to use the board. Chats are kept in `~\.cockpit\chats`.

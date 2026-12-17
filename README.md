# Cockpit

> **Beta.** Cockpit works day to day, and it's still changing fast. Things may move between versions; your
> notes and files stay yours. Problems and ideas: [open an issue](https://github.com/Zukizuk/cockpit/issues).

A board your AI works on. Claude (or Codex, Gemini CLI, Cursor and other agents) puts its work next to your chat as
pages, tables, charts and diagrams, and can walk you through it as a tour. You change what's wrong in a click and hit
Send. Your links to read later, files, sticky notes and snippets sit on the same board. Paste a link or a file path anywhere and it becomes a card you can read,
move, resize and put beside anything else.

It runs on your computer only (a small local server on `127.0.0.1`) and opens in its own window. It supports Windows 10 and 11,
macOS 13 or later (Apple silicon or Intel), and Linux.

![Cockpit's board](docs/screenshot.png)

## Install

Download Cockpit for your computer:

[![Download for Windows](https://img.shields.io/badge/Download-Windows-0078D4?style=for-the-badge&logo=windows&logoColor=white)](../../releases/latest/download/Cockpit-Setup.exe)
[![Download for Mac (Apple silicon)](https://img.shields.io/badge/Download-Mac_(Apple_silicon)-111111?style=for-the-badge&logo=apple&logoColor=white)](../../releases/latest/download/Cockpit-mac-arm64.zip)
[![Download for Mac (Intel)](https://img.shields.io/badge/Download-Mac_(Intel)-555555?style=for-the-badge&logo=apple&logoColor=white)](../../releases/latest/download/Cockpit-mac-x64.zip)
[![Download for Linux](https://img.shields.io/badge/Download-Linux_(x64)-E95420?style=for-the-badge&logo=linux&logoColor=white)](../../releases/latest/download/Cockpit-linux-x64.tar.gz)

- **Windows:** run `Cockpit-Setup.exe`. It isn't signed yet, so Windows may say it protected your PC. Click
  **More info**, then **Run anyway**.
- **Mac:** unzip it and double-click **Install.command**. The first time, macOS says it can't check it. Open
  **System Settings → Privacy & Security** and click **Open Anyway**.
- **Linux:** unpack it and run `Cockpit/install.sh` (on an arm64 computer, use `Cockpit-linux-arm64.tar.gz` from the
  [latest release](../../releases/latest)).

Updates install themselves from **Settings → Updates** on all three.

### On Windows

The quickest way: open PowerShell (Windows key, type PowerShell, Enter), paste this line and press Enter.

```powershell
irm https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.ps1 | iex
```

It downloads the latest release, checks it against the checksum GitHub publishes, and runs the installer, without
Windows stopping to check each file as it does for a zip downloaded in the browser.

Or with the installer: download `Cockpit-Setup-<version>.exe` from the [latest release](../../releases/latest) and
run it. No admin rights needed. It isn't signed, so Windows may say it protected your PC. Click **More info**, then
**Run anyway**. Its checkboxes choose whether Cockpit starts at login, gets the
<kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>K</kbd> hotkey, is in Explorer's Send to, and connects to Claude Code. Remove it
in Settings > Apps.

Or by hand:

1. Download `Cockpit-<version>-win-x64.zip` from the [latest release](../../releases/latest).
2. Unzip it and double-click **Install.cmd**. No admin rights needed. Cockpit brings its own Node, so there's nothing
   else to install.
3. Open **Cockpit** from the Start menu, or press <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>K</kbd> from anywhere.

Each way puts Cockpit in `%LOCALAPPDATA%\Programs\Cockpit`, starts it at login, adds it to Explorer's Send to,
and (if you use Claude Code) offers to connect the two. To remove Cockpit, run **Uninstall.cmd** in that folder (or
use Settings > Apps if you installed with Setup); your notes and board are kept.

**Updates:** Cockpit checks GitHub for a new release about once a day. When there is one, a dot appears on the
Settings button; **Settings → Updates → Update now** downloads it, checks it against the checksum GitHub publishes,
and installs it. Your notes and board stay as they are. You can turn the daily check off in the same place.

Windows may warn that the installer is from an unknown publisher because the release isn't code-signed yet. Choose
**More info → Run anyway**, or build it yourself (see [Develop](#develop)).

### On a Mac

Open Terminal (Spotlight: Terminal), paste this line and press Return.

```bash
curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash
```

It downloads the latest release for your Mac, checks it against the checksum GitHub publishes, and runs the installer.
Cockpit isn't notarised by Apple, so the installer takes off the mark macOS puts on downloads, rather than macOS asking
about it when Cockpit opens.

Or by hand:

1. Download the zip for your Mac from the [latest release](../../releases/latest): `Cockpit-<version>-mac-arm64.zip`
   for Apple silicon (M1 and later), `Cockpit-<version>-mac-x64.zip` for Intel.
2. Unzip it and double-click **Install.command**. It isn't signed, so the first time macOS says it can't check it:
   open **System Settings → Privacy & Security** and click **Open Anyway**. No admin rights needed, and Cockpit
   brings its own Node.
3. Open **Cockpit** from Launchpad or Spotlight, or keep it in the Dock.

Either way puts Cockpit.app in `~/Applications`, starts its server at login, and (if you use Claude Code) offers to
connect the two. Keep Cockpit.app where it is, since its login start points there (to put it somewhere else, run
the installer again with `--dir <folder>`). Closing Cockpit's window keeps the board running for Claude;
<kbd>⌘</kbd> <kbd>Q</kbd> quits it. To update, press **Install** in **Settings → Updates** (it runs the same line for you), or run the line again yourself. To remove Cockpit, run
`~/Applications/Cockpit.app/Contents/Resources/uninstall.sh` in Terminal; your notes and board are kept.

### On Linux

Open a terminal, paste the same line and press Enter.

```bash
curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash
```

It downloads the latest release for your computer (x64 or arm64), checks it against the checksum GitHub publishes,
and installs Cockpit for you alone, no sudo needed, in `~/.local/share/cockpit`, with its own Node. It needs `curl`
and `python3`, which most Linux systems have.

Or by hand: download `Cockpit-<version>-linux-x64.tar.gz` (or `-linux-arm64`) from the
[latest release](../../releases/latest), unpack it and run `Cockpit/install.sh`.

Either way adds Cockpit to your app menu and a `cockpit` command, starts its server at login (a systemd user
service, or your desktop's autostart), adds **Send to Cockpit** to the right-click menu in Files (under Scripts),
and (if you use Claude Code) offers to connect the two. Cockpit opens in a window of its own when Edge, Chrome,
Chromium or Brave is installed, otherwise in your default browser. Choose files uses your desktop's file dialog
(zenity or kdialog), and pasting files copied in your file manager needs `wl-paste` (Wayland) or `xclip` (X11). To
update, press **Install** in **Settings → Updates**, or run the same line again. To remove Cockpit, run `~/.local/share/cockpit/uninstall.sh`; your notes and board
are kept. There's no Ctrl+Alt+K on Linux yet. Set a keyboard shortcut to `cockpit` in your desktop's settings.

## What it does

- **Tours.** Ask Claude for a tour and it walks you round what it made, one stop at a time: it circles the cells or
  lines it means, reads its note aloud and waits for Next. To present yourself, select a few cards and press **Tour**.
  A presentation clicker works, <kbd>L</kbd> is a laser dot, <kbd>D</kbd> a pen whose ink fades, <kbd>H</kbd> hides
  the words until you're ready, and <kbd>F</kbd> opens a stop full screen and brings you back to it.
- **What Claude makes for you.** Plans as tables you tick, charts it circles while it explains, a draft email or
  Slack message you both edit, flashcards and quizzes from your notes, walk-throughs of a PDF or Word file with the
  passages that matter highlighted, and diagrams as cards and arrows you can move. Each one is a card you keep.
- **Tables that add up.** Formulas as in Excel (`=SUM(B2:B7)`), the sum and average of the cells you select, filters,
  sorting, paste to and from Excel or Google Sheets, and **Make a chart**. Saved as .csv files.
- **Paste anything.** It lands where your mouse is: a link or an image becomes a card, a file path opens as one
  (Markdown, code, CSV, JSON, diffs, images, PDF, audio and video, and Word, Excel and PowerPoint previews), and a
  key or password goes into Snippets, encrypted. **Later** (to check, reading, done) keeps links to read another time:
  Ctrl+Shift+V pastes a link straight there, and a card's menu keeps it on Later without taking it off the board.
- **Spaces and comments.** Several boards to switch between, and a comment thread on any card.
- **Claude on your board.** From a Claude Code chat, Claude reads the cards you share with it, comments back, draws
  arrows between them, and adds tasks, notes, links and snippets; anything it takes away waits for your Allow. It sees only what you share:
  cards you select or share (right-click: Share with agents) and shared spaces. A card or space kept private never
  shows. Settings → Agents sets this per agent and lists what agents looked at. While Claude is at work, a frame round
  each card it reads or changes says so. It also sees what you have drawn on the board (a loop round three cards is
  "these three") and can draw a box round cards, a line between two, or a label beside one.
- **Bring in files from Windows.** Right-click files or folders in Explorer and choose **Send to → Cockpit**, or
  pick **Choose files…** in the + box for Windows' own Open dialog. A folder becomes a card with its files as a tree.
  Something sent while Cockpit is closed is there when you open it.
- **Sticky notes** (<kbd>N</kbd>): click and type. Five colours, a title if you want one. They're plain text
  files in your notes folder.
- **Snippets** (<kbd>C</kbd>): things you copy often, one click each. Secrets are encrypted on disk with Windows'
  own data protection (on a Mac, with a key kept in your Keychain) and hidden until revealed.
- **Quick access** (<kbd>Q</kbd>): your pins, plus what you open most. Its pin keeps it open beside the board.
  Drag a row from it (or from Later, Outputs or a folder card) onto the board to make it a card.
- **Today** (<kbd>T</kbd>): a simple to-do list on this PC, or today's Todoist tasks once you add your Todoist token
  in Settings.
- **Folders**: paste a folder's path and it's a card with its files as a tree; click a file to open it beside it.
- **Add-ons** (Settings → Add-ons, each off until you turn it on): a **Dictionary** that works offline (press
  <kbd>D</kbd>, or select a word anywhere and press <kbd>Ctrl</kbd> <kbd>D</kbd> to see its meaning beside it), and a
  **Journal** (<kbd>J</kbd>), one page a day: the card always shows today, earlier days are a click back and stay
  read-only until you unlock them, and `[[` refers to one of your notes.
- **Arrows**: drag from the dot on a card's side to another card. Double-click an arrow to label it; right-click it
  for heads, dashes and which way it points.
- **Sections**: a titled area that the cards in it move with. Right-click the board for one, or select cards and
  press <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>G</kbd>.
- **Drawing on the board** (<kbd>B</kbd>): a pen, boxes, words (the Text tool, <kbd>T</kbd>) and an eraser, in five
  colours, behind the cards, one set per space. Outside draw mode, click a drawing to pick it (Shift adds more), drag
  it, <kbd>Delete</kbd> it, or right-click for its colour, Duplicate and **Copy as a picture** (also <kbd>Ctrl</kbd>
  <kbd>C</kbd>). Double-click a text to write it again. Draw a loop or box round some cards and Cockpit offers to
  make a section of them.
- **Tuck away and the shelf**: tuck a card or section away as a tab at the top for now, or put it on the shelf
  (bottom-left corner) for a week or two, until a day you pick: on that day it comes back to the tabs at the top.
  Anything you take off the board waits in **Recently removed** for 30 days.
- **Pages that remember**: a page on the board (one Claude makes, a drawing from a chat, any HTML file) keeps what
  you type, pick or tick in it. Ask Claude for a checklist, a calculator or a planner and it lands as one.
- **The board**: drag, resize, fold, lock in place (<kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd>), tidy
  (<kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>T</kbd>), undo (<kbd>Ctrl</kbd> <kbd>Z</kbd>). Right-click the board for
  the rest, <kbd>Ctrl</kbd> <kbd>K</kbd> to add or find anything, <kbd>?</kbd> for every shortcut.

## With Claude Code

Cockpit has an MCP server with two tools:

- `show`: puts a file, a web page, two files side by side, or written content (Markdown, HTML, code, a diagram)
  on your board, so you read long answers in a window of their own, not in the chat.
- `snippet`: leaves something you'll copy (a command, a connection string, a key) in Snippets instead of the chat.

**Outputs** lists what each Claude Code turn made, one group per chat: the files it wrote or edited, files its reply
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

The Outputs button appears in the dock once something has arrived. Any other program or agent can add to it too, by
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
folder it works in, then ask ("line up the tables in this space", "sum up what's shared"). It answers as it works,
takes follow-ups, and stops with Stop. It sees and moves the cards you share; it reads files in its folder and changes
them only with **Can edit** ticked. Cockpit runs the CLI you installed and signed in to, on your own plan, through the
official SDKs (`@anthropic-ai/claude-agent-sdk`, `@openai/codex-sdk`), as T3 Code does; it never handles a key.
Sign Claude's CLI in once with `claude auth login` (the Claude app's sign-in is separate); Codex uses `codex login`,
and needs **Connect** in Settings → Agents to use the board. Chats are kept in `~\.cockpit\chats`.

## Where your things are

| What | Where |
| --- | --- |
| Notes, sticky notes, the journal, drafts | `Documents\Cockpit` (change it in Settings) |
| The board, settings, kept pages, snippets | `%USERPROFILE%\.cockpit` (a copy of the board is kept each day in `backups`) |
| The app | `%LOCALAPPDATA%\Programs\Cockpit` |

Notes are plain Markdown files, so any editor (and any agent) can read them.

## Privacy and safety

- The server listens on `127.0.0.1` only and refuses other hosts, other sites' origins and cross-site requests.
  Every change needs a custom header that a web page can't send.
- Only your own account can use it. Other people signed in to the same computer share `127.0.0.1`, so every request
  needs Cockpit's key: Claude's tools read it from `.cockpit\api.key` (only your account can read that file), and a
  window gets it as a cookie its scripts can't read, after the server checks that the window's program runs as you.
- Secrets you keep in Snippets are encrypted with a key locked to your account (Windows' DPAPI, the macOS Keychain),
  and written over before they're deleted, whether you delete them or their time runs out. A program running as you
  could still unlock them: Snippets is a place to copy from, not a password manager.
- Nothing else is sent anywhere unless you ask for it: a link you save is fetched to read it, your Todoist token goes
  only to `api.todoist.com`, and the daily update check asks GitHub for the latest release (nothing about you goes
  with it; turn it off in Settings).
- HTML you open runs in a sandbox with no access to Cockpit.
- **Usage counts are on unless you turn them off.** Cockpit counts how often features are used and how often
  something fails (a count, never the error's text), and sends those counts once a day with the version, the Windows
  build and the kind of PC, under a random id. It never sends what's on your board. A notice says so a few minutes after
  Cockpit first opens, with Turn off beside it, and nothing is sent until it's answered; turning off forgets anything
  counted. Settings → Privacy shows exactly what's sent and turns it off. A build with no key in `package.json`
  (`cockpitTelemetry`), such as a fork, never counts or sends. The code is `server/lib/telemetry.js`.
- See [SECURITY.md](SECURITY.md) to report a problem.

## Optional integrations

These are off until you set them up:

- **Todoist**: paste your API token in Settings.
- **Trackers**: `tracker.json` files from the tracker mod for Claude Code. One a Claude Code chat works in is added
  by itself (through the Outputs hook); Settings → Claude Code lists them, takes one off, and can look through
  Projects, Desktop and synced folders for more.
- **Journal sync over SSH** (`kokoroHost` in `.cockpit\config.json`): swaps journal pages with a self-hosted
  journal service through a restricted SSH key. See `server/lib/journal-sync.js` and `scripts/kokoro-gate.py`.

## Develop

You need Node 20 or later, and Windows or macOS.

```powershell
git clone https://github.com/Zukizuk/cockpit.git
```

```powershell
cd cockpit; npm install
```

```powershell
npm run setup
```

`npm run setup` builds the app and runs your clone the way an installed copy runs: Start menu entry, server at
login, <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>K</kbd>, and optionally the Claude Code connection.

On a Mac, run `npm run setup:mac` instead. It puts Cockpit.app in `~/Applications` (open it from Launchpad or
Spotlight, or keep it in the Dock), starts the server at login, and optionally connects Claude Code. Cockpit.app is a
Mac app of its own, built with the Mac's Swift compiler (`xcode-select --install` if you haven't got it; without it,
Cockpit opens in a Chrome or Edge window instead). Closing its window keeps the board open for Claude; quit it with
<kbd>⌘</kbd> <kbd>Q</kbd>. Undo it with `scripts/mac/install-startup.sh --remove` and by moving Cockpit.app to the Bin.
`COCKPIT_E2E_BROWSER=webkit npm run test:e2e` runs the browser tests in WebKit, the engine of its window.

| Command | What it does |
| --- | --- |
| `npm start` | runs the server on <http://127.0.0.1:4790> |
| `npm run dev` | the web app with hot reload (talks to the running server) |
| `npm run build` | builds the web app into `web/dist`, which the server serves |
| `npm test` | server tests, against a temporary home folder |
| `npm run test:e2e` | browser tests: the board in Edge against a throwaway Cockpit (after `npm run build`) |
| `npm run test:e2e:fast` | the same in 3 parts side by side (about half the time; `-- 2` for 2 parts on a slower machine) |
| `npm run typecheck` | type-checks the web app |
| `npm run package` | builds the release zip in `release/` |

To try changes without touching your own board, run a second server with its own folders:

```powershell
$env:COCKPIT_PORT=4799; $env:COCKPIT_HOME="$env:TEMP\cockpit-test"; $env:COCKPIT_DATA="$env:TEMP\cockpit-test\.cockpit"; npm start
```

- `server/`: Node with no framework. `index.js` is the API; `lib/` has one module per feature; `mcp.js` is the MCP
  server.
- `web/`: React, Vite, Tailwind, shadcn/ui and React Flow (the board).
- `scripts/`: the launcher, the login start, the <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>K</kbd> helper (C#, built
  with Windows' own compiler), and the installer. `scripts/mac/` has the Mac app (`Cockpit.swift`, built by
  `make-app.sh`) and the login start; `scripts/package-mac.mjs` (`npm run package:mac`) builds the Mac release, with
  the installer from `scripts/package/`.
- `site/`: the website, a single page built with Vite and nothing else. It has its own `package.json`, so the app's
  build and size don't change. See [site/README.md](site/README.md).

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

[MIT](LICENSE). The Dictionary's word list (`server/data/dictionary.bin`) is built from Open English WordNet
(CC BY 4.0) and the CMU Pronouncing Dictionary (BSD); see [server/data/NOTICE.md](server/data/NOTICE.md).

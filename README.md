# Cockpit

**Review your agent's work in clicks, not paragraphs.**

Claude puts its findings, plans and drafts on a board. Tick, edit or comment, then hit Send. Free, open source, runs on
your computer.

![A security review on Cockpit's board: six findings, each with a severity to change and a tick, a Send to Claude button, and the reviewed file beside it](docs/screenshot.png)

[See a review in a chat and on a board, side by side](https://cockpit-three-inky.vercel.app/#chat) (33 s) · [Download](#install) · [Docs](https://cockpit-three-inky.vercel.app/docs)

> **Beta.** Cockpit works day to day, and it's still changing fast. Things may move between versions; your
> notes and files stay yours. Problems and ideas: [open an issue](https://github.com/Zukizuk/cockpit/issues).

## What it's for

**Answering a long list from your agent.** In a chat you type "1: yes, 2: no, 3: change it to…". On the board you tick,
edit or comment on each finding, and press Send on the page Claude made. Your answers go back together.

**Understanding something without reading all of it.** Ask for a tour. Claude goes stop by stop through code, a table, a
chart, a PDF or a Word file, circles what it means, reads its note aloud and waits for Next.

**Coming back a week later.** Comments stay with their card. Put a group on the shelf until a day you pick, and it comes
back as it was, arrows and all. Notes are Markdown files and tables are .csv files, so any editor can open them.

Sticky notes, snippets, a to-do list for today, links to read later and a few add-ons sit on the same board. See
[everything it does](docs/features.md).

## Install

[![Download for Windows](https://img.shields.io/badge/Download-Windows-0078D4?style=for-the-badge&logo=windows&logoColor=white)](../../releases/latest/download/Cockpit-Setup.exe)
[![Download for Mac (Apple silicon)](https://img.shields.io/badge/Download-Mac_(Apple_silicon)-111111?style=for-the-badge&logo=apple&logoColor=white)](../../releases/latest/download/Cockpit-mac-arm64.zip)
[![Download for Mac (Intel)](https://img.shields.io/badge/Download-Mac_(Intel)-555555?style=for-the-badge&logo=apple&logoColor=white)](../../releases/latest/download/Cockpit-mac-x64.zip)
[![Download for Linux](https://img.shields.io/badge/Download-Linux_(x64)-E95420?style=for-the-badge&logo=linux&logoColor=white)](../../releases/latest/download/Cockpit-linux-x64.tar.gz)

The quickest way is one line in a terminal. It checks the download against the checksum GitHub publishes. When it asks
to connect Claude Code, say yes.

On Windows 10 or 11, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.ps1 | iex
```

On macOS 13 or later (Apple silicon or Intel) or Linux, in a terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash
```

Cockpit isn't code-signed yet, so a file you download yourself may be stopped once:

- **Windows:** run `Cockpit-Setup.exe`, then **More info → Run anyway**.
- **Mac:** unzip it, double-click **Install.command**, then **System Settings → Privacy & Security → Open Anyway**.
- **Linux:** unpack it and run `Cockpit/install.sh`.

Updates install from **Settings → Updates**. [More on installing, updating and removing it](docs/install.md).

## Try it

In Claude Code, on a branch you're working on:

```text
Review this branch for security issues and put the findings on the board.
```

Change what you disagree with, press Send, and Claude carries on from your answers. If that chat isn't listening to the
board, tell it you've sent them.

## Agents

Works with Claude Code, Codex, Gemini CLI, Cursor, VS Code, Windsurf, OpenCode, Antigravity, Grok, and the Claude and
ChatGPT desktop apps. **Settings → Agents** connects each one and sets what it may see. You can also chat with Claude or
Codex from the board, on your own plan. Only Claude Code can hear the board straight away for now; other agents see what
you sent the next time they look at it. [How agents connect](docs/connecting-agents.md).

## Privacy and safety

- Your board, notes and files are kept on your computer. There's no account and no Cockpit cloud.
- **What an agent reads goes to its company.** Cards you share with Claude, Codex or another agent are sent to the
  company that runs it, as anything in your chat with it is. At first an agent sees only the cards you select or share.
  A card you keep private is never shown to one.
- The server listens on `127.0.0.1` only and refuses other hosts, other sites' origins and cross-site requests.
  Every change needs a custom header that a web page can't send.
- Only your own account can use it. Other people signed in to the same computer share `127.0.0.1`, so every request
  needs Cockpit's key: Claude's tools read it from `.cockpit\api.key` (only your account can read that file), and a
  window gets it as a cookie its scripts can't read, after the server checks that the window's program runs as you.
- Secrets you keep in Snippets are encrypted with a key locked to your account (Windows' DPAPI, the macOS Keychain),
  and written over before they're deleted, whether you delete them or their time runs out. A program running as you
  could still unlock them: Snippets is a place to copy from, not a password manager.
- Little else leaves your computer: a link you save is fetched to read it, your Todoist token goes
  only to `api.todoist.com`, and the daily update check asks GitHub for the latest release (nothing about you goes
  with it; turn it off in Settings). A page Claude draws with icons loads an icon font from jsDelivr, and the natural
  voices for tours are downloaded once if you ask for them.
- HTML you open runs in a sandbox with no access to Cockpit.
- **Usage counts are sent only if you say Yes.** A few minutes after Cockpit first opens, it asks once whether to share
  how often features are used and how often something fails (a count, never the error's text). With a Yes, those counts
  go once a day to PostHog in the EU, with the version, the system build and the kind of computer, under a random id. It
  never sends what's on your board. Settings → Privacy shows exactly what's sent and turns it off, which forgets
  anything counted. A build with no key in `package.json` (`cockpitTelemetry`), such as a fork, never counts or sends.
  The code is `server/lib/telemetry.js`.
- See [SECURITY.md](SECURITY.md) to report a problem.

## Where your things are

| What | Where |
| --- | --- |
| Notes, sticky notes, the journal, drafts | `Documents\Cockpit` (change it in Settings) |
| The board, settings, kept pages, snippets | `%USERPROFILE%\.cockpit` (a copy of the board is kept each day in `backups`) |
| The app | `%LOCALAPPDATA%\Programs\Cockpit` |

Notes are plain Markdown files, so any editor (and any agent) can read them.

## Optional integrations

These are off until you set them up:

- **Todoist**: paste your API token in Settings.
- **Trackers**: `tracker.json` files from the tracker mod for Claude Code. One a Claude Code chat works in is added
  by itself (through the Outputs hook); Settings → Claude Code lists them, takes one off, and can look through
  Projects, Desktop and synced folders for more.
- **Journal sync over SSH** (`kokoroHost` in `.cockpit\config.json`): swaps journal pages with a self-hosted
  journal service through a restricted SSH key. See `server/lib/journal-sync.js` and `scripts/kokoro-gate.py`.

## Develop

You need Node 22 or later, on Windows, macOS or Linux.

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
- `site/`: the website (home, docs and changelog), built with Vite and nothing else. It has its own `package.json`, so the app's
  build and size don't change. See [site/README.md](site/README.md).

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

[MIT](LICENSE). The Dictionary's word list (`server/data/dictionary.bin`) is built from Open English WordNet
(CC BY 4.0) and the CMU Pronouncing Dictionary (BSD); see [server/data/NOTICE.md](server/data/NOTICE.md).

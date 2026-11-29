# A cloud space: a space whose cards live on the VPS (plan, 29 Nov)

A space of its own, beside Work and Personal, marked with a cloud. Its cards are kept on the VPS, so a Claude session
running there can read and change them; Cockpit on the PC shows them and changes them too. The other spaces stay on the
PC, as now: nothing of theirs goes up.

## How it connects (as the journal does)

- **The PC reaches out, never the other way.** Cockpit talks to the VPS over SSH with its own key, restricted in
  `authorized_keys` to one script (`cockpit-cloud gate`, like `kokoro-gate.py`): no shell, no forwarding. The gate does a
  short list of things: list the cards, read one, save one (with its revision), and the same for comments and questions.
  Nothing on the VPS can reach Cockpit or the rest of the board.
- **Where the cards live on the VPS:** `~/services/cockpit-cloud/` (a board file for the layout, a note per sticky as
  `.md`, a table per `.csv`, as Cockpit keeps them on the PC).
- **VPS Claude sessions** use a small MCP server on the VPS (`cockpit-cloud`), with the board actions that make sense
  there: read, add a sticky note, append, add a table, setCell / addRows, comment, ask a question with choices.

## Syncing

- While the cloud space is open in Cockpit: it pulls every minute or so, and pushes a change a moment after it's made.
- Not open: nothing runs (no background work, as you chose for the journal); it catches up when you open it.
- Each card has a revision. A card changed in both places keeps both (the other as a copy), as the journal does.

## What goes in it, at first

Sticky notes, tables (with their column types and highlights), comments, and questions. Not files, folders or links
from the PC (they point at things only the PC has), and not drawings yet.

## What it can't do

It isn't live: a VPS Claude doesn't see you select cells, can't walk you through a table step by step, and isn't woken by
your comment the moment you write it (it sees it on its next look, within the minute). That needs a live connection
between the two (a tunnel), which this plan avoids on purpose.

## Steps

1. On the VPS: the store and the gate, with a key for Cockpit. Tested: shell and forwarding refused.
2. In Cockpit: a cloud space (made from the space menu), its cards from the gate, saved back, synced as above.
3. On the VPS: the `cockpit-cloud` MCP server, added to the Claude Code there.
4. Questions and comments both ways; then see whether drawings are worth it.

## Decided (29 Nov, Marzuk)

- A new store on the VPS (~/services/cockpit-cloud), not Kokoro's desk.
- One cloud space to start.
- While it's open, Cockpit pulls about every minute; closed, nothing runs.

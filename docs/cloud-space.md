# A cloud space: a space whose cards live on the VPS (plan, 29 Nov)

A space of its own, beside Work and Personal, marked with a cloud. Its cards are kept on the VPS, so a Claude session
running there can read and change them; Cockpit on the PC shows them and changes them too. The other spaces stay on the
PC, as now. Nothing of theirs goes up.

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

- While the cloud space is open in Cockpit, it pulls every minute or so, and pushes a change a moment after it's made.
- When it isn't open, nothing runs (no background work, as you chose for the journal), and it catches up when you open it.
- Each card has a revision. A card changed in both places keeps both (the other as a copy), as the journal does.

## What goes in it, at first

Sticky notes, tables (with their column types and highlights), comments, and questions. Not files, folders or links
from the PC (they point at things only the PC has), and not drawings yet.

## What it can't do

It isn't live. A VPS Claude doesn't see you select cells, can't walk you through a table step by step, and isn't woken by
your comment the moment you write it (it sees it on its next look, within the minute). That needs a live connection
between the two (a tunnel), which this plan avoids on purpose.

## Steps

1. On the VPS: the store and the gate, with a key for Cockpit. Tested: shell and forwarding refused.
2. In Cockpit: a cloud space (made from the space menu), its cards from the gate, saved back, synced as above.
3. On the VPS: the `cockpit-cloud` MCP server, added to the Claude Code there.
4. Questions and comments both ways; then see whether drawings are worth it.

## What's on the VPS already (the vps session, 29 Nov)

- Claude sessions there run as zuki, with python3 3.12 and no node on the host, so the gate and the MCP server are Python stdlib.
- MCP servers are user scope in ~/.claude.json (only mira today).
- Kokoro already has a Board in Cockpit's card shapes (22 Nov): store /srv/hermes/data/desk/cockpit (shown, outputs,
  board.json, an inbox drained every 2 s), fed by Mira, research cards and Kokoro chats; backed up nightly.
- ~/services has no off-box backup. Don't write into /srv/hermes/data directly; leave the journal gate alone.
- Runbooks: /srv/shared/.platform (add a section for the new service, key and gate). Back up a file before editing it.

## Kokoro's Board, read closely (the vps session, 29 Nov)

- It only pins and shows. Every card points at a shown entry (written text, a file, a link, a live widget),
  written once. No notes or tables to edit, no sections, comments or questions; no revisions, no conflict check.
- Outside changes go through the desk API on 127.0.0.1:8095 (add, pin, place, unpin) or its inbox; the store belongs to
  hermes, so a gate run as zuki must use the API, not the files.
- Proposed instead: a new editable layer inside Kokoro, desk/cockpit/space/ (board.json, notes/*.md, tables/*.csv +
  .json, threads/*.json, each with rev and updated), save-with-rev (409, keep both) on the desk like the journal; the
  gate calls the desk. Wins: nightly backup, Mira can reference it, the phone sees it, one board. Cost: a medium change
  in mira-desk (Python), a desk rebuild; Kokoro's own UI only if edits should show on #board too.

## Decided (29 Nov, Marzuk)

- The goal: a cloud version of the local board, where he gets work done the same way. If Kokoro's Board is the right
  base for it, build on it (being checked: what it holds, how outside changes get in).

- A new store on the VPS (~/services/cockpit-cloud), not Kokoro's desk.
- One cloud space to start.
- While it's open, Cockpit pulls about every minute; closed, nothing runs.

## Decided too (29 Nov, Marzuk)

- Inside Kokoro, as a new editable layer (not the pins). Cockpit only for now, with Kokoro's own #board page unchanged.
- The vps session builds the VPS side (desk layer and API, the gate and its key, the MCP server); this session builds
  Cockpit's side. Both build to the contract below.

## The contract

**Store** (Kokoro desk, `desk/cockpit/space/`, written only by the desk): `layout.json` (rev, cards), `notes/<id>.md`,
`tables/<id>.csv` + `tables/<id>.json` (title, column settings), `threads/<id>.json` (comments on a card),
`questions.json`. Every note, table, thread and the layout carry `rev` (an integer, +1 per save), `updated` (ISO) and
`by` ("you", "Claude", "Claude (VPS)", "Mira"). Removing archives (`space/.archive/`), never deletes.

**Cards in the layout:** `{id, type: "note" | "table" | "section" | "pin", x, y, w, h, folded?, color? (note),
title? (section), ref? (pin: a shown entry id, so Kokoro's existing pins can sit in the space too)}`.

**Gate** (Cockpit's own key, `restrict,command=` running `~/services/cockpit-cloud/gate.py`, as zuki; it calls the desk
API, never the files). One JSON request on stdin, one JSON answer on stdout, ASCII-only:

- `{"op": "list"}` returns `{"layout": {rev, cards}, "notes": [{id, text, color, rev, updated, by}], "tables": [{id, title,
  rows, meta, rev, updated, by}], "threads": {cardId: {rev, comments: [{id, by, text, at}]}}, "questions": [{id,
  question, guess?, choices?, about?, by, at, answer?, answeredAt?}]}`
- `{"op": "save", "items": [...]}` returns `{"results": [{"status": 200 | 409 | 400, "item"?: saved, "current"?: theirs}]}`.
  Each item: `{"kind": "note" | "table" | "layout" | "comment" | "question" | "answer" | "remove", "id"?, "rev"?, ...its
  fields}`. No id: a new one. A rev that isn't the current one: 409 with `current`; Cockpit then keeps both (its own
  saved as a copy beside it). Limits as the journal gate: 8 MB in, 60 items, 50 000 characters a note, 500 x 30 a table.

**MCP server for VPS Claude** (`cockpit-cloud`, stdio, Python stdlib, user scope in ~/.claude.json): `cloud_read`
(the whole space, as `list`), `cloud_act(steps)` with addNote(text, color?), append(note, text), addTable(title, rows),
setCell(table, row, column, text), addRows(table, rows), comment(card, text), ask(question, guess?, choices?, about?),
names by a card's title or id. Its writes carry `by: "Claude (VPS)"`.

**Cockpit** (this session): a cloud space made from the space menu, its key made by Cockpit (`~/.cockpit/cloud/key`,
the public half shown to add to the VPS), its cards from `list` while the space is shown (about every minute), saves
pushed a moment after a change, 409 kept as a copy, and local Claude's board tools working on it as on any space.

## Status (29 Nov, late)

- VPS side (the vps session): live. Desk API, gate (~/services/cockpit-cloud/gate.py), MCP cockpit-cloud for Claude there, runbook in /srv/shared/.platform/hermes.md. Cockpit's key is line 4 of zuki's authorized_keys.
- Live gate checked from the PC: 9/9 against the contract, cleaned up after.
- Cockpit side: committed locally, not released. server/lib/cloud.js (sync, stand-in), web/src/cloud.tsx (CloudSync), Settings > Extras > Cloud space, New cloud space in the space menu. Unit tests test/cloud.test.js; e2e on the stand-in.
- Not done yet: comments and questions both ways (threads, questions.json), drawings, Kokoro's own view.

# The bubble is the chat

Design for the orb's chat panel, written against 0.2.109.

## Why

- The open panel is hard to read: its background is 38% solid with faded edges, so cards show through the words.
- The line you type in has no box around it, no Send button and no way to empty it in one click.
- Clear the chat only shows after five messages, at the far end of the chat. Before that there is a small +.
- A cleared chat comes back. After a reload or a change of space, Cockpit opens the space's newest chat, which is the
  one just cleared.

The panel should be solid and plain to read, and look like Cockpit and nothing else.

## What you see

```
   ( o o )
 +--         ------------------------+
 |        Claude     [folder] [Clear]|   header, tinted with the agent's colour
 +-----------------------------------+
 |              What's due this week?|   oldest at the top, newest at the bottom
 | Two things are due this week: ... |
 |                                   |
 | [quick starts / cards it's about] |
 | +-------------------------------+ |
 | | Move the demo to Friday  x  ^ | |   x empties the box, ^ sends
 | +-------------------------------+ |
 +-----------------------------------+
```

**The orb.** The same orb button, not a second one. When the chat opens it glides to the top left edge of the panel and
grows to about 56px. When the chat folds it glides back to its corner. Its faces, right-click menu and click to fold
stay. Dragging it still folds the panel first.

**The panel.** Solid card colour, a hairline edge and the usual shadow, with no blur, fade or text halo. About 420px
wide, on the side the orb's corner is on. The layout is the same in all four corners. Under 720px it takes the width of
the window, less a small margin.

**The header.** Flat tint of the agent's colour. The agent's name is a button that switches agent, as Tab does. The
folder button moves here from the line. Clear chat replaces both the + and the button at the end.

**The messages.** They read downwards, oldest first. The panel opens at the newest and follows an answer as it comes in,
unless you have scrolled up. Tables, code, Copy and Put on the board stay as they are.

**The message box.** A real box with a clear focus edge, growing as you type. × shows only when there is text, empties
the box and its saved draft, and keeps the cursor there. Send is off while the box is empty. While the agent works, Send
becomes Stop.

## How it behaves

**Clear chat**

- Shows whenever there is a chat, and is off while the agent works (stop it first).
- Clears at once, with no question. "Chat cleared, Undo" shows above the box for 6 seconds.
- The chat stays in Past chats, as now. Undo opens it again.
- It stays cleared after a reload or a change of space. Opening it from Past chats, or Undo, brings it back.
- A half-typed message is kept. × is for that.
- The orb's menu says Clear chat where it said New chat, so there is one name for one thing.

**After sending.** Today the panel folds as soon as you send, and the answer shows beside the orb.
Now it stays open, so you see the orb think and the answer arrive. A click on the board or Esc still folds it, and
then the answer shows beside the orb as today.
Show me and Undo for what a turn did come under its answer too, and an Allow is asked in the open chat without folding it.

**Keyboard**

- Enter, Shift+Enter, Tab for the next agent and Esc stay as they are.
- Tab in the box switches agent, so it can't reach the header. New: ↑ from an empty box goes to the header's buttons.
  ↓ goes to what the agent asks, the quick starts, or Stop while it works.

**Access**

- Every button has a name and a visible focus ring. "Chat cleared" is announced.
- Text and buttons meet WCAG AA contrast in both themes and both agents' colours.
- With reduced motion the orb changes place without gliding.

## Kept

Asks to allow a change, cards a message is about, quick starts, errors with Copy for Claude, the note about a new
folder, Past chats, corners, and the words beside the orb when the chat is folded.

## Not in this change

- The cloud and agent icons: separate work.
- Deleting a past chat for good: it needs a new server route.
- Dragging part of an answer onto the board, lighting up a card named in an answer, and a sweep animation on Clear.

## Approaches

| | For | Against |
|---|---|---|
| Side panel | Easiest to read | Covers the most board, looks like any chat app |
| **The bubble is the chat (picked)** | Solid, and the orb's faces stay in view | Covers some board while open |
| Bar and cards | Shows the most board | Long chats are hard to follow |

For the orb, moving the one button was chosen over drawing a second in the header: its moods, menu and drag then need no
copy.

## Where it changes

- `web/src/views/AgentHud.tsx`: header, message order, box, Clear and Undo, staying open. The header and the box
  stay in this file, beside the state they use.
- `web/src/styles.css`: the `.orb-panel` rules, using the existing theme colours. The per-corner fades go.
- A small tested helper in `web/src/lib/` for which chats are cleared. For each space it keeps which
  chat was last cleared, and when, in the browser's storage, beside the draft.
- No change to the server.
- `CHANGELOG.md`: a line under Improved and one under Fixed (a cleared chat coming back).

## Tests

- **Unit:** a cleared chat isn't reopened; a newer chat in the space is; Undo and Past chats bring it back; each space is
  separate; storage that is empty or unreadable clears nothing.
- **End to end:** Clear shows after one message; Undo; still cleared after a reload; × empties the box and its draft;
  Send becomes Stop; ↑ reaches the header. Tests that expect the panel to fold on sending, or the button named "Clear
  the chat", are updated.
- **By eye:** four corners, both themes, both agents, at 390, 768, 1280 and 1440px, and with reduced motion.

## Done when

You can read every message over a full board, clear the box or the chat in one click, and a cleared chat stays cleared.

# Board drawings: select, text, sections, and Claude

28 Nov 2026, from Marzuk's try of 0.2.24: a drawing on the board could not be selected, removed, copied or seen by
Claude. He asked for all of the below.

Today (web/src/draw.tsx, board.tsx, server/lib/board.js): pen strokes and boxes, five colours, an eraser, per space,
behind the cards, Undo per stroke, "Clear the drawings in this space" on the board menu. Outside draw mode (B) a
drawing can't be touched at all, and Claude's snapshot only says `drawings: 2`.

Rules that hold throughout: menus fit what was clicked and show nothing an on-screen button already does
(docs/menu-review.md); every change is one Undo; drawings stay behind the cards and never get in the way of moving a card.

## 1. Select, move, delete, recolour, copy (outside draw mode)

- **Click** on a drawing's line (or a text's words, or a box's outline) on empty board selects it. Hit test with
  `touches()` (draw.tsx) at about 6 screen pixels; a card on top wins, as today. Click on empty board elsewhere, or
  Esc, clears it. Shift+click adds or removes one. Selecting a drawing clears selected cards, and the other way round.
- A selected drawing shows a thin dashed outline round its bounds, in the accent colour.
- **Drag** a selected drawing to move it (pen points, box rect, text position all shift). One Undo.
- **Delete / Backspace** removes the selected drawings. One Undo. No Allow needed, because it's the user's own action.
- **Right-click** a drawing: a menu with, in order: the five colour swatches in one row (current one ticked),
  "Make a section of the N cards in it" (only when it's a closed shape with cards inside, see 3), "Edit the text"
  (text only), "Duplicate" (Ctrl+D; the copy lands 24 px down and right, selected), "Copy as a picture",
  then "Remove" (Del shown). With several drawings selected, the same menu acts on all ("Remove these N").
- **Copy as a picture** (also Ctrl+C with drawings selected): puts a PNG of the selected drawings on the clipboard, drawn
  at 2x on the board's background colour with 16 px margin, as the image card's "Copy the picture" does
  (reuse its clipboard code). Toast "Copied the drawing".
- Draw mode keeps working as now. In draw mode the pointer draws and doesn't select.

## 2. Text on the board (a new drawing kind)

Plain words written straight on the board, for labelling an area or a group, with no card round them. A sticky note
stays the way to keep real content; text is a label.

- Data: `{ id, kind: 'text', space, color, at: { x, y }, text }` (flow coordinates, top-left of the text; text up to
  2,000 characters, line breaks kept). Saved by `drawingsOf` (server/lib/board.js) like the others.
- Draw mode gets a **Text** tool (Type icon, key T while in draw mode) between Box and Eraser. Click on the board:
  a text box opens there, in the chosen colour; type; Enter is a new line; Esc or a click elsewhere finishes. Empty text
  is dropped. One Undo per text written.
- Shown behind the cards like the other drawings, in the board's UI font, 18 flow px (it scales with zoom), line
  height 1.3, `white-space: pre`, no background.
- Outside draw mode: **double-click** a text drawing (or its menu's "Edit the text") edits it in place. Select, move,
  recolour, delete, duplicate and copy as for any drawing. The eraser removes a text it touches (its bounds).
- Bounds of a text: measure it once rendered (or estimate 0.55 × size per character × longest line, 1.3 × size per
  line) so hit tests, the selection outline and Claude's bounds agree.

## 3. A loop round cards becomes a section

- A **closed shape** is a box, or a pen stroke whose end is within max(24 screen px, 10% of the stroke's larger side)
  of its start. The cards "in it" are the visible cards in this space whose centre lies inside it (point in polygon for
  a stroke, inside the rect for a box), not counting sections, and not cards already in a section.
- When the user finishes such a shape in draw mode and it has 1 or more cards in it, a small pill appears by the
  shape's end point: "Make a section of these N cards" with an ×. It goes away on the next stroke, on Done or Esc, or
  after 8 seconds.
- Clicking it: `addSection({ around: those cards })` (the title box opens for typing, as today), and the drawing is
  removed. Both are one Undo.
- The drawing's right-click menu offers the same, any time later.

## 4. Claude sees and makes drawings (board tools)

In the snapshot's Board value (web/src/agent/boardAgent.tsx), `drawings` becomes a list for the space shown, in the
order drawn, each:

- `ref` ("d1", "d2", … stable for the drawing's life, like card refs), `kind` (pen, box, text), `color`;
- `shape`: "loop" (closed pen stroke), "line" (open), "box", or "text"; `text` for text;
- `bounds` { x, y, w, h } rounded;
- `around`: titles of the visible cards inside it (closed shapes only, rule in 3);
- for a line: `from` and `to`, the visible card nearest each end when within 60 px of it;
- `near`: the visible card nearest it when nothing above names one.

Only cards Claude may see are ever named (the same visibility rules as the rest of the snapshot). Drawings in a space
only count when that space's cards would be listed.

New Board actions:
- `draw(spec)`: `{ shape: 'box', around: [cards], color? }` draws a box 16 px round those cards;
  `{ shape: 'line', from: card, to: card, color? }` a straight stroke between their nearest edges;
  `{ shape: 'text', text, at: card, side?: 'above'|'below'|'left'|'right', color? }` writes text beside a card
  (above if no side). Returns the new drawing's ref. Marked madeBy Claude like cards.
- `eraseDrawing(ref)`: removes it; waits for the user's Allow, as every removal does.
- `drawingToSection(ref, title?)`: does 3's section, for a closed shape.

Describe all of this in the board tools' description (server/mcp.js), in its own plain style, next to the Pictures
paragraph, and drop "you can't see them or draw any".

## Also

- Undo/Redo cover every new change. Moving or recolouring several drawings is one Undo.
- CHANGELOG "Coming next" (New and Improved), README where drawing is described.
- Tests: unit (drawingsOf keeps a text, drops a bad one; closed-shape rule; point in polygon), browser (select and
  Delete, drag to move, recolour from the menu, Duplicate, a text written and edited, a loop round two cards offering
  and making a section, Claude's snapshot listing a loop with `around`, Claude's draw and eraseDrawing with Allow).

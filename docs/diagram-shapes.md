# Diagram shapes: boards Claude draws like a whiteboard

Marzuk, 1 Dec: "I didn't want a section shaded. I want shapes", meaning boxes with a fill, bold title and bullets that can
stand alone or sit in a section, joined by arrows, so Claude can draw an architecture diagram or a plan on the board
the way it does on the Claude whiteboard (his "Fabric Platform Standard" board) and in FigJam. Today Claude falls back
to an HTML page, which can't be moved, joined or edited piece by piece.

## The deeper version (his prompt, run on this task)

**1. What a top professional would do that wasn't asked for**
- One object model, not two layers. In FigJam, tldraw and the Claude whiteboard a shape is an object like any other:
  selectable, movable, in a section, an arrow's end. In Cockpit that means a shape is a **card** (a React Flow node),
  not a drawing: it then gets sections, arrows (`connectTo`), Tidy, Undo, sharing, comments and Claude's view of it
  for free. The pen/box drawing layer stays for marking up.
- Agents write the format they already know. Claude is already trained, by the whiteboard type's instructions, to
  write `{type: "shape" | "container" | "text" | "arrow", x, y, w, h, kind, color, text}`. Cockpit takes **that same
  format** in one call (`drawDiagram(elements)`), relative to a spot on the board, instead of inventing its own.
- Layout rules are part of the tool, not left to hope. The whiteboard's rules (24 between neighbours, 64 where an arrow
  runs, 144 for a labelled one; a title and a 10-word takeaway first; at most four colours; one strong colour on what
  matters; centres aligned; a section's contents 24 inside it) go in the tool description, and the board checks the
  result (overlaps, text cut off, arrows crossing blocks) and says so, as it already does for cards.
- Editing by people: double-click a shape to type in it; a small toolbar (kind, colour, outline) like a sticky note's.

**2. The source material**
- The Fabric Platform Standard board's own 32 elements (read 1 Dec): 4 sections 330 × 596 at x 0 / 394 / 788 / 1220,
  rounded blocks 282 × 128 placed 24 inside with 140 between rows, text `**Title**` then `- bullets`, left aligned,
  colours white / green / yellow, arrows from section to section (right side to left side), and a dashed terracotta arrow
  from bottom side to bottom side labelled "gaps found update the standard".
- The whiteboard type's instructions: the element format, kinds (rect, rounded, ellipse, diamond, pill, hexagon,
  parallelogram, database, queue, document, cloud, person), colours, text sizes, arrow sides, heads, dash, bends.
- Cockpit's existing pieces: sections, `connectTo` arrows with labels and dashes, sticky notes, the layout report.

**3. Methods and tools**
- React Flow custom node `shape` (SVG outline per kind, fill tint by colour, markdown-lite text: bold, italic,
  bullets), sized by w/h, in sections by the existing `inside`/section logic.
- Arrows: Cockpit's existing edges (sides, label, dash, heads) between any cards, so shape to section works too.
- `board_act` Board action `drawDiagram(elements, at?)`: the whiteboard format, ids local to the call (e1, e2) mapped
  to new cards; containers become sections; written back to front in one Undo.
- Reuse over reinvent: no tldraw (as I last knew, its SDK shows a watermark unless you buy a licence key; not checked
  today) and no Excalidraw canvas inside the board (a second canvas with its own objects). React Flow nodes keep one
  board; the reuse is the whiteboard's format and rules, which Claude already knows.
- Server: a shape is stored like a sticky note (a small file with its text) or inline in board.json; decide when
  building (inline is simpler; a file keeps it searchable and syncable to the cloud space like notes).

**4. What, other than us, shows the result is right**
- The Fabric Platform Standard board itself as the reference: its 32 elements fed to `drawDiagram` must render in
  Cockpit looking like the screenshot (same columns, blocks, arrows, loop label), checked side by side by screenshot.
- The board's own layout check: no overlaps, no text cut off, no arrow through a block, nothing sticking out of a
  section, after `drawDiagram`.
- An e2e test that draws that diagram, moves a section (its shapes come along), edits a shape's text, and undoes.
- Three fresh asks to Claude in the orb ("architecture diagram of Cockpit", "a launch plan", "our team's org chart"),
  judged by Marzuk against the whiteboard: would he have to fix it by hand?

## The prompt, rewritten to ask for exactly that

> Add diagram shapes to Cockpit's board, as cards, so Claude can draw architecture diagrams, plans and org charts the
> way the Claude whiteboard does. A shape is a React Flow node of a new type `shape`: kind (rect, rounded, ellipse,
> diamond, pill, hexagon, parallelogram, database, document, cloud, person), w, h, a fill colour from the whiteboard's
> set (yellow, peach, pink, green, blue, purple, white), optional outline, and text with **bold**, *italic* and
> `- bullets`, left or centred. It can stand alone or sit in a section, be joined by Cockpit's arrows (sides, label,
> dash), be typed into by double-click, recoloured from a small toolbar, and undone.
> Give agents `drawDiagram(elements, at?)` on Board, taking the Claude whiteboard's element format (shape, container,
> text, arrow; ids local to the call), placing it at `at` or in open ground, as one Undo, and reporting overlaps, cut-off
> text and arrows through blocks. Put the whiteboard's layout rules in its description.
> It is right when: the Fabric Platform Standard board's 32 elements, fed to drawDiagram, look like its screenshot; the
> layout check finds nothing; an e2e test draws, moves, edits and undoes it; and three diagrams Claude draws from one
> line each need no fixing by hand. The shaded drawing boxes from 1 Dec go: shapes replace them.

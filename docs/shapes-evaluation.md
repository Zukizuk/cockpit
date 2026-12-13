# A box with words: how it should work on the board

5 December 2026 · branch `try/shapes` (local, not committed)

**Decided: A + C.** The Box tool makes a shape on empty board (over or round cards, or with Shift, it stays an
outline drawing), and a drawn box's menu has Make it a shape. Variant B and the switch were dropped. The acceptance
tests below now live in `test/e2e/board.e2e.mjs`.

## What the evidence says

- **Your drawing is two unrelated things.** On the board, d1 is a drawn box and d2 is a text drawing laid over it. Nothing links them, so they can't be centred, filled or connected, and they don't move or resize together.
- **Every tool we compared has one text per shape, centred both ways by default.**
  - Excalidraw stores it as a separate text bound to its box.
  - tldraw, Miro and PowerPoint store it as a property of the shape.
  - Free text dropped on a shape stays separate in tldraw (tried by hand). Excalidraw binds it only when the text tool clicks near the shape's centre.
- **Shapes grow to fit their words** in Excalidraw (tried by hand) and tldraw (source). PowerPoint offers growing as an option. Cockpit cuts the words off (`overflow: hidden`).
- **Bold:** tldraw (Ctrl+B, tried), Miro, FigJam and PowerPoint have it. Excalidraw has none. Cockpit has `**bold**`.
- **What agents make** (61 eval boards, 118 shapes):
  - Kinds: 104 rounded, 14 words-only titles.
  - Fills: only white (71) and green (33).
  - Words: 19 characters at the median, 56 at most; 22 run over several lines.
  - Never bold, bullets or alignment.
  - 99 of 106 arrows touch a shape.
  - Agents drew nothing with the pen or box tools.
- **Contrast** (WCAG, 4.5:1 needed):
  - Shape text #1d1d1b passes on all 7 fills, 10.6 to 15.1:1. The fills are the same in light and dark.
  - Coloured text inks (orange, blue, green, purple, red) fail on every fill (1.9 to 3.5:1) and on the light board (2.7 to 3.5:1). They pass only on the dark board (5.0 to 6.4:1).

## The model: one shape, one optional text

- **What it holds:**
  - kind (12 outlines)
  - fill (7, or outline only)
  - outline ink
  - one text, which may be empty, with **bold**, *italic*, `- bullets` and links
  - left / centre / right
  - text size
- **Sizing:**
  - The shape is the size you draw it.
  - The words wrap inside it.
  - When the words need more room, the shape grows taller; it never cuts them off.
  - Making it narrower re-wraps the words, and it can't be made shorter than they are.
- **Fill and alignment live on the shape.** With one text, there's one place for them.
- **Same object for people and agents:**
  - A shape you make is a `shape` card, like Claude's.
  - Claude sees it with its words (when shared or selected) and can change its fill (`setColor`) and its words (`setText` / `append`).
- **Editing states:**
  - **Idle to Selected:** click. You get handles to resize, dots on each side to drag an arrow from, and the right-click menu.
  - **Selected to Editing the words:** double-click, or "Edit the words".
  - **Editing to Idle:** Ctrl+Enter or a click away keeps the words; Esc drops the changes.
  - **A shape just made by hand opens straight into Editing.** Left empty, it stays an empty shape.

### Deliberately not supported

- **Several texts in one shape.** Use two shapes, or a section with a title.
- **Top or bottom placement.** Words sit in the middle; no agent used anything else.
- **Coloured words on a fill.** Measured: every ink fails 4.5:1 on every fill. Coloured words stay for words-only shapes on the dark board.
- **Rotation and mixed font sizes in one shape.**

### Your existing drawn boxes with text on top

- They stay drawings. Nothing converts silently.
- Variant C adds **Make it a shape** to a drawn box's right-click menu. It turns the box and the texts inside it into one shape with those words, in one Undo.

## Three variants to try (behind a switch)

Open the dev board with `?try=shapes`. The switch sits at the top middle.

- **A · Box tool draws a shape.**
  - In draw mode (B), the Box tool makes a shape card the size you drag, ready to type.
  - A box drawn round cards still offers "Make a section".
- **B · Add a shape.**
  - A "New shape" button in the dock and "Shape here" on the board's right-click menu.
  - The drawing tools are unchanged.
- **C · Convert.**
  - Draw as now. A drawn box offers "Make it a shape", next to the box and in its right-click menu, and takes the words written inside it.
- **All three:**
  - Words are never cut off. The shape grows to fit them.
  - Double-click editing no longer closes by itself. React Flow was focusing the card just after the double-click. That was a bug and is fixed here.

## Acceptance criteria (Playwright: `test/e2e/shapes.e2e.mjs`)

These are run with `COCKPIT_TRY_SHAPES=box|add|convert`. Results: **A 8/8, B 8/8, C 9/9 passing.**

1. A box that says X: made by hand, saved as one shape card with its words, not marked as made by an agent.
2. Centred both ways without doing anything (within 6 px).
3. Fill it green from the right-click menu.
4. A bold line: `**words**` shows bold.
5. Connect it to another box by dragging from its side.
6. Resize it narrower: the words wrap and nothing is cut off.
7. Claude's snapshot shows the hand-made shape with its words, and Claude's `setColor` fills it.
8. The words read 4.5:1 or better on all 7 fills, in light and dark.
9. (C) A drawn box with text written in it becomes one shape with those words, and the drawings go.

## A short test with 3 to 5 people who haven't used the drawing tools

- **Who:**
  - 3 to 5 people who use Miro, FigJam or PowerPoint, and none who have drawn on Cockpit.
  - Give each person a different order of variants (A-B-C, B-C-A, C-A-B) so learning doesn't favour one.
- **Setup:** the dev build, an empty space, screen and voice recorded. Say nothing about where things are.
- **Tasks, read aloud one at a time:**
  1. "Put a box on the board that says *Ship it*."
  2. "Make it green."
  3. "Make the second line bold."
  4. "Add another box and point an arrow from the first to it."
  5. "Make the first box narrower."
  6. "There's a box with words drawn over it: make it one thing you can colour."
- **Measure per task:**
  - finished or not
  - time
  - wrong clicks before the right one
  - where they looked first
  - a 1 to 5 "how easy" after each task
- **Pass mark:** task 1 done unaided in under 30 s by at least 4 of 5 people. Pick the variant with the most unaided task-1 finishes; break ties on time.
- **Ask at the end:** "Was there anything you expected to be able to do and couldn't?"

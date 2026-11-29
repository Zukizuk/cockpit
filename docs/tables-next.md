# Tables: Claude sees and points, column types, highlights, charts (29 Nov)

The table stays a .csv (Excel still opens it). What a .csv can't hold, a column's type and its highlight rules, goes in a
small file beside it: `tables/.cockpit/<name>.json`, moved with the table when it is renamed or deleted.

## 1. Claude sees what is selected

- Drag across cells, or Shift+click, to select a block; it is tinted. The cell being typed in is a selection of one.
- Ctrl+C with a block selected copies it for Excel. Esc or a click elsewhere lets it go.
- Claude sees it: the table card's value says `selection: "B2:C4"`, and read() gives those cells (and what they show).

## 2. Claude walks you through cells

- A table card's `walkThrough(steps)`: each step lights cells and says a line, `{ cells: "B2" | ["B2", "C2"] | "B2:B7", say }`.
- Each range in a step has its own colour, and a cell named in the line ("B2") is written in that colour too, so
  "B2 times C2 gives D2" reads like the cells it points at.
- A bar under the table: "Step 2 of 4", the line, Back, Next, Done. Claude's call returns at once; the card's value
  says which step the person is on.
- Teaching: "how does this formula work", "why is this total wrong", "what changed": Claude reads the cells and walks
  through them. The cell menu of a formula offers **Ask Claude about this** (to a chat listening for the board).

## 3. Column types

Text (as now), Number, Currency (€, $, £, GH₵), Date, Choice (a list), Checkbox.

- What is stored stays plain for Excel: numbers as typed, dates as 2026-11-29, a checkbox as TRUE or FALSE.
- Shown: numbers right-aligned with thousands; currency with its sign and 2 decimals; a date as 29 Nov 2026 (typed
  any way, 3 Dec or 3/12/2026, and kept as 2026-12-03); a choice as a dropdown; a checkbox as a box. A total row
  (=SUM over the column) stays plain.
- Set from a cell's menu, **Format this column…**, a small panel by the heading. Claude: `setColumnType(column, type, options?)`.

## 4. Highlight rules

- Per column: above, below, equal to, contains, empty, before today (overdue), ticked. A colour: red, orange, yellow,
  green, blue. A cell that matches is tinted.
- In the same **Format this column…** panel. Claude: `highlight(column, when, value?, color?)`, `clearHighlights(column?)`.

## 5. A chart from cells

- Select a block (labels in its first column, numbers in the others) and pick **Make a chart** in the menu: a chart
  card beside the table, bar, line or pie, that follows the table as it changes.
- Claude: a table card's `makeChart(range, kind?)`.
- The chart card's ref is `<table path>#<range>|<kind>`, so it is kept like any card.

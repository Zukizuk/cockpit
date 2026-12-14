# Getting around the board: plan for review (1 Dec)

Marzuk: an easy way to focus on something and bring everything back; dragging cards with long titles is annoying;
keyboard and other ways to move between things on a board (his Work space) before the big release.

## What's there today
- Focus mode (other cards fold into a column on the left) only from a card's menu, out by a "Bring everything back"
  bar. No key for it.
- Space opens a card full screen; 0 shows everything; [ and ] change space; Ctrl+K finds anything kept.
- No way to go from card to card with the keyboard, and no way back to where you were looking.
- Tables and notes: the title in the header is a button that starts renaming on one click. A long title fills the
  header, so grabbing it to drag often renames instead. That's the annoyance.

## The plan (eight pieces, in the order I'd build them)

1. **Zoom to a card, and back (Z).** Select a card, press **Z**. The view glides to fill the screen with it, and nothing
   else changes. **Z** again, **Esc** or **Backspace** glides back to exactly where you were. Same for several cards or
   a section. (FigJam and Miro use Shift+2 for this; Shift+2 works too.)
2. **Focus mode on a key (Shift+Z).** Today's Focus (others folded aside) from the keyboard; Shift+Z or Esc brings
   everything back. The bar stays as it is.
3. **Back and forward through where you've looked (Alt+← / Alt+→).** Every jump (Z, a search hit, a link, an agent's
   Show me, 0) remembers the view before it, like a browser. Also two small ← → buttons by the zoom controls.
4. **Card to card with the keyboard.** With a card selected:
   - **Tab / Shift+Tab**: the next / previous card in reading order (rows top to bottom, left to right: Tidy's own
     order), selected, with the view following only when it's off screen.
   - **Arrow keys**: the nearest card in that direction (as a TV remote moves between tiles).
   - **Ctrl+arrows**: nudge the selected card 20 px (Shift: 100 px), one Undo per run of presses.
   - **Enter** still writes in it, **Space** still opens it full screen.
   - Nothing selected: Tab picks the card nearest the middle of the screen.
5. **Go to a card by name (G).** A small box like Ctrl+K, but only the cards and sections on this space: type a few
   letters, Enter zooms to it (Z's zoom, so Z or Esc comes back). Sections are listed with what's in them.
6. **Part to part (Page Down / Page Up).** Zooms to the next / previous part, like slides, with a step bar (‹ ›, the
   list of parts, a part's number jumps, Esc back). Parts (web/src/parts.ts): the board's numbered titles in number
   order, a numbered heading with the groups under it; no numbers, its groups in reading order. The map (M) names only
   the parts. Home shows everything. (Section to section until 14 Dec 2026.)
7. **Dragging a long title.**
   - The title no longer renames on one click. A click (or a drag) on it selects and moves the card. Rename with
     **F2**, the menu's Rename, or a click on the title of a card that's **already selected** (as files are renamed in
     Explorer).
   - **Alt+drag anywhere on a card** moves it, even over its body (a table's cells, a page).
8. **A map of the board (M), optional.** React Flow's own MiniMap in a corner: the whole space small, a click jumps
   there. Off by default; M shows or hides it. (Reused, not built.)

The keys dialog (?) gets a **Getting around** group with all of these, and the first time someone uses Space, Z or
Tab a toast says the way back ("Esc to go back").

## Keys this takes, and what they did before
Z, Shift+Z, G, M: unused today. Tab and arrows: unused on the board (cards keep them while you type in one).
Alt+← / →: unused. Page Up/Down, Home: unused. Shift+2: unused. Backspace: only deletes picked drawings; it goes
back only when nothing is picked.

## How it's checked
- e2e: Z zooms to a table and Esc returns to the same view; Tab walks three cards in reading order; an arrow picks the
  card to the right; Ctrl+→ nudges and one Undo puts it back; G finds a card by a word of its title; Alt+← returns
  after a G jump; a drag on a long table title moves the card and doesn't open renaming; a click on the title of a
  selected table does rename.
- Marzuk on his Work space: get from one card to another and back without the mouse.

## Not in this round (say if you want them)
- Presentation mode (sections as full-screen slides with the board hidden).
- Saved views ("bookmarks" of a spot on the board).
- Keys you can rebind.

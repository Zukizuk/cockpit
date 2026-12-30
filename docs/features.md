# What Cockpit does

The full list. The [README](../README.md) has the short version, and the [docs page](https://cockpit-three-inky.vercel.app/docs) has every kind of card and shortcut.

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
- **Boards and comments.** Several boards to switch between, and a comment thread on any card.
- **Claude on your board.** From a Claude Code chat, Claude reads the cards you share with it, comments back, draws
  arrows between them, and adds tasks, notes, links and snippets; anything it takes away waits for your Allow. It sees only what you share:
  cards you select or share (right-click: Share with agents) and shared boards. A card or board kept private never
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
- **Groups**: a titled area that the cards in it move with. Right-click the board for one, or select cards and
  press <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>G</kbd>.
- **Drawing on the board** (<kbd>B</kbd>): a pen, boxes, words (the Text tool, <kbd>T</kbd>) and an eraser, in five
  colours, behind the cards, one set per board. Outside draw mode, click a drawing to pick it (Shift adds more), drag
  it, <kbd>Delete</kbd> it, or right-click for its colour, Duplicate and **Copy as a picture** (also <kbd>Ctrl</kbd>
  <kbd>C</kbd>). Double-click a text to write it again. Draw a loop or box round some cards and Cockpit offers to
  make a group of them.
- **Tuck away and the shelf**: tuck a card or group away as a tab at the top for now, or put it on the shelf
  (bottom-left corner) for a week or two, until a day you pick: on that day it comes back to the tabs at the top.
  Anything you take off the board waits in **Recently removed** for 30 days.
- **Pages that remember**: a page on the board (one Claude makes, a drawing from a chat, any HTML file) keeps what
  you type, pick or tick in it. Ask Claude for a checklist, a calculator or a planner and it lands as one.
- **The board**: drag, resize, fold, lock in place (<kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd>), tidy
  (<kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>T</kbd>), undo (<kbd>Ctrl</kbd> <kbd>Z</kbd>). Right-click the board for
  the rest, <kbd>Ctrl</kbd> <kbd>K</kbd> to add or find anything, <kbd>?</kbd> for every shortcut.

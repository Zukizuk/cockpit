// Every kind of card on a board, in plain words: the "Kinds of card" tab of the ? list, and (copied, kept the same by
// test/card-kinds.test.js) the "Kinds of card" part of the website's docs page. One line each; `more` is the hover hint.
// 18 Dec 2026: he had lost count of them.
export type CardKind = { name: string; what: string; more?: string }

export const CARD_KINDS: CardKind[] = [
  { name: 'Sticky note', what: 'Write anything', more: 'N adds one; Markdown, colours, a title (F2)' },
  { name: 'File', what: 'Any file on your computer', more: 'PDF, Word, Excel, PowerPoint, code, video; Space reads it full screen' },
  { name: 'Picture', what: 'Draw on it and mark it up', more: 'Paste or drop one; Save as a file (More) puts a copy in Downloads' },
  { name: 'Link', what: 'A web page', more: 'Paste a link; it opens in the card' },
  { name: 'Page', what: 'A page Claude writes', more: 'Reports and explanations, numbered, readable full screen' },
  { name: 'Table', what: 'Rows and columns', more: 'Checkbox columns, copy to Excel, menus on a cell, row or column' },
  { name: 'Chart', what: 'Numbers as bars, lines or a pie', more: 'From a table, a CSV or a workbook' },
  { name: 'Diagram', what: 'Boxes, shapes and arrows', more: 'An architecture, a flow, an org chart, a roadmap' },
  { name: 'Group', what: 'Cards kept together', more: 'Fold it, move it whole, focus it, drop one group in another' },
  { name: 'Study', what: 'Flashcards and quizzes', more: 'Revision you can test yourself on' },
  { name: 'Draft', what: 'An email or message', more: 'You and Claude both write in it' },
  { name: 'Tour', what: 'Claude walks you through it', more: 'Stop by stop, with a voice; arrow keys or a clicker' },
  { name: 'Listen', what: 'Claude explains it aloud', more: 'Audio to play here or download for your phone' },
  { name: 'Chat', what: 'A chat with the orb, as a card', more: 'What was asked, the step it is on, Stop, its answer' },
  { name: 'Questions', what: "Claude's questions for you", more: 'Its guess waits in grey; type over it or keep it' },
  { name: 'Command', what: 'A command ready to run', more: 'See it whole, press Run, watch the output' },
  { name: 'Folder', what: 'A folder as a tree', more: 'A file opens as a card beside it' },
  { name: 'Snippets', what: 'Things to copy', more: 'Commands, queries and keys, one click to copy' },
  { name: "Today's tasks", what: 'What to do today', more: 'T opens it' },
  { name: 'Later', what: 'Links to read later', more: 'L opens it; Ctrl+Shift+V pastes a link straight in' },
  { name: 'Outputs', what: 'What a chat made', more: 'Files it changed, with their changes (an add-on)' },
  { name: 'Tracker', what: "A project's tracker", more: 'Its open items, from the tracker add-on for Claude Code' },
]

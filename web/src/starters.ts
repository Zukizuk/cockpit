// Starter boards: an empty space offers a few one-click starts, so nobody faces a blank board. Each lays out a few
// ready cards round the middle of the screen (a table already formatted, a note, a chart), all yours to change.
import { post, put, type StudyDeck, type TableData } from './api'
import type { BoardActions } from './board'
import { newGroupChart } from './cards/ChartCard'
import type { TableMeta } from './lib/tableFormat'

export type Starter = 'week' | 'budget' | 'kickoff' | 'study'
type Board = Pick<BoardActions, 'addCard' | 'newSticky' | 'toast' | 'reloadPrefs'>
type At = { x: number; y: number }

export const STARTERS: { id: Starter; title: string; what: string }[] = [
  { id: 'week', title: 'Weekly plan', what: 'A day-by-day table to tick off, and a note' },
  { id: 'budget', title: 'Budget', what: 'Costs by category, with a chart that follows' },
  { id: 'kickoff', title: 'Project kickoff', what: 'Goal, risks, and who does what by when' },
  { id: 'study', title: 'Study', what: 'A revision plan and flashcards to quiz yourself' },
]

/** A table on the board, its columns set (a date, money, a checkbox, choices). */
async function table(board: Board, title: string, rows: string[][], meta: TableMeta, at: At) {
  const t = await post<TableData>('/api/tables/new', { title, rows })
  await put('/api/tables', { path: t.path, rows, meta })
  const id = board.addCard('table', t.path, { at })
  return { id, path: t.path }
}

export async function startWith(board: Board, tablesOn: boolean, which: Starter, middle: At) {
  try {
    if (!tablesOn) {
      await post('/api/config', { extras: { tables: true } })
      await Promise.resolve(board.reloadPrefs())
    }
    const left = { x: middle.x - 420, y: middle.y - 200 }
    const right = { x: middle.x + 160, y: middle.y - 200 }
    if (which === 'week') {
      const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
      await table(board, 'This week', [['Day', 'Plan', 'Done'], ...days.map(d => [d, '', ''])], { columns: [null, null, { type: 'checkbox' }] }, left)
      await board.newSticky('Notes for the week\n- What matters most\n- Who to follow up with', { at: right })
    } else if (which === 'budget') {
      const rows = [['Item', 'Category', 'Cost', 'Paid'], ['Rent', 'Home', '1200', ''], ['Groceries', 'Food', '320', ''], ['Internet', 'Home', '60', ''], ['Bus pass', 'Travel', '90', ''], ['Eating out', 'Food', '140', '']]
      const t = await table(board, 'Budget', rows, { columns: [null, { type: 'choice', options: ['Home', 'Food', 'Travel', 'Other'] }, { type: 'currency' }, { type: 'checkbox' }] }, left)
      newGroupChart(board, t.id, t.path, rows, 1, { columns: [null, { type: 'choice' }, { type: 'currency' }, { type: 'checkbox' }] })
      await board.newSticky('Change the rows to yours\n- Select costs to see their sum\n- The chart follows the table', { at: { x: left.x, y: left.y + 330 } })
    } else if (which === 'kickoff') {
      await board.newSticky('Goal\n- What done looks like\n- By when', { at: { x: left.x, y: left.y } })
      await board.newSticky('Risks\n- What could go wrong\n- What we do about it', { at: { x: left.x, y: left.y + 310 } })
      await table(
        board,
        'Who does what',
        [['Task', 'Owner', 'Due', 'Status'], ['Agree the scope', '', '', 'To do'], ['First draft', '', '', 'To do'], ['Review', '', '', 'To do']],
        { columns: [null, null, { type: 'date' }, { type: 'choice', options: ['To do', 'Doing', 'Done'], rules: [{ when: 'equals', value: 'Done', color: 'green', row: true }] }] },
        { x: middle.x - 80, y: left.y },
      )
    } else {
      await table(board, 'Revision plan', [['Topic', 'Date', 'Done'], ['', '', ''], ['', '', ''], ['', '', '']], { columns: [null, { type: 'date' }, { type: 'checkbox' }] }, left)
      const d = await post<StudyDeck>('/api/study/new', {
        title: 'Flashcards',
        cards: [
          { q: 'Click the card to flip it', a: 'Then mark it Got it or Missed it' },
          { q: 'Who can add cards here?', a: 'You, or Claude', choices: ['You, or Claude', 'Only you', 'Nobody'] },
        ],
      })
      board.addCard('study', d.path, { at: right })
    }
  } catch (e: any) {
    board.toast(e?.message || "Couldn't lay it out")
  }
}

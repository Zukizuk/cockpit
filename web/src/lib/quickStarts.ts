// Quick starts under the orb's line: a few one-click starts, picked by simple rules from what's selected and how much
// is on the board shown. No AI call: the same board gives the same starts. A click puts its message in the line (one
// that needs finishing ends in a space, ready for the rest); Enter sends it, as anything typed.

/** What a selected card is, as far as the starts care. */
export type StartKind = 'table' | 'note' | 'chart' | 'file' | 'other'
export type QuickStart = { label: string; prompt: string }

const s = (label: string, prompt: string): QuickStart => ({ label, prompt })
const EXPLAIN = s('Explain it', 'Explain what this card says, in a few plain sentences')

/** The starts for this board: selected (the kinds of the cards selected), cards (how many are on the board shown). */
export function quickStarts({ selected, cards }: { selected: StartKind[]; cards: number }): QuickStart[] {
  if (selected.length > 1)
    return [s('Compare these', 'Compare these cards: what they share and where they differ'), s('Sum them up', 'Sum up these cards in a short sticky note'), s('Group them', 'Put these cards in a section with a good name')]
  if (selected.length === 1) {
    const kind = selected[0]
    if (kind === 'table') return [s('Chart this', 'Make a chart of this table'), s('Sum it up', 'Sum up what this table shows in a few lines'), EXPLAIN]
    if (kind === 'note') return [s('Sum it up', 'Sum up this note in a few lines'), s('Make a checklist', 'Turn this note into a checklist'), EXPLAIN]
    if (kind === 'file') return [s('Sum it up', 'Sum up this file in a few lines'), s('Key points', 'List the key points of this file'), EXPLAIN]
    if (kind === 'chart') return [s('What does it show?', 'What does this chart show? Point out anything that stands out'), EXPLAIN]
    return [s('Sum it up', 'Sum up this card in a few lines'), EXPLAIN]
  }
  if (cards === 0) return [s('Plan something', 'Help me make a plan for '), s('Draw a diagram', 'Draw a diagram of '), s('Make a table', 'Make a table of ')]
  const out = [s("What's here?", "What's on this board? Sum it up in a few lines"), s('Tidy the board', 'Tidy this board so related cards sit together')]
  if (cards >= 5) out.push(s('Group by topic', 'Group the cards on this board into sections by topic'))
  return out
}

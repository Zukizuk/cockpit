// An answer in the orb's conversation, keeping its shape: once it's whole, a table, a list, code or headings show
// formatted (as a sticky note shows them; while it's still coming, plain words, so nothing is redrawn at each word),
// plain words stay plain. Under a turn's last answer, Copy puts its Markdown on the clipboard and Put on the board
// makes it a sticky note.
import { Copy, StickyNote } from 'lucide-react'
import { Markdown } from '../components/Markdown'
import { hasMarkdownBlocks } from '../lib/markdownBlocks'
import { orbPlain } from '../lib/orbAnswer'
import { Tip } from '../components/Tip'

/** done: the answer is whole; actions: Copy and Put on the board under it (the turn's last answer, once whole). */
export function OrbAnswer({ text, done, actions, onCopy, onPut }: { text: string; done: boolean; actions: boolean; onCopy: (text: string) => void; onPut: (text: string) => void }) {
  const formatted = done && hasMarkdownBlocks(text)
  return (
    <>
      {formatted ? (
        // (a wide table or code scrolls sideways: the box takes the focus, so keys scroll it too)
        <div className="orb-md-wrap" role="region" aria-label="The answer, formatted" tabIndex={0}>
          <Markdown text={text} className="orb-md md-compact" onBoard />
        </div>
      ) : (
        <span className="orb-said-text">{orbPlain(text)}</span>
      )}
      {actions && done && text.trim() && (
        <span className="orb-said-actions">
          <Tip label="Copies the answer as Markdown"><button type="button" onClick={() => onCopy(text)}>
            <Copy className="size-3" strokeWidth={2} aria-hidden />
            Copy
          </button></Tip>
          <Tip label="Makes the answer a sticky note on the board"><button type="button" onClick={() => onPut(text)}>
            <StickyNote className="size-3" strokeWidth={2} aria-hidden />
            Put on the board
          </button></Tip>
        </span>
      )}
    </>
  )
}

// An answer in the orb's conversation, keeping its shape: a table, a list, code or headings show formatted (as a
// sticky note shows them), plain words stay plain. Once the answer is whole, Copy puts its Markdown on the clipboard and
// Put on the board makes it a sticky note where you're looking.
import { Copy, StickyNote } from 'lucide-react'
import { Markdown } from '../components/Markdown'
import { hasMarkdownBlocks } from '../lib/markdownBlocks'
import { orbPlain } from '../lib/orbAnswer'

export function OrbAnswer({ text, done, onCopy, onPut }: { text: string; done: boolean; onCopy: (text: string) => void; onPut: (text: string) => void }) {
  const formatted = hasMarkdownBlocks(text)
  return (
    <>
      {formatted ? <Markdown text={text} className="orb-md md-compact" onBoard /> : <span className="orb-said-text">{orbPlain(text)}</span>}
      {done && text.trim() && (
        <span className="orb-said-actions">
          <button type="button" onClick={() => onCopy(text)} title="Copies the answer as Markdown">
            <Copy className="size-3" strokeWidth={2} aria-hidden />
            Copy
          </button>
          <button type="button" onClick={() => onPut(text)} title="Makes the answer a sticky note on the board">
            <StickyNote className="size-3" strokeWidth={2} aria-hidden />
            Put on the board
          </button>
        </span>
      )}
    </>
  )
}

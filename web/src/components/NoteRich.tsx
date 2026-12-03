// What a sticky note with Markdown in it (a table, a heading, a list, code) shows until it's written in: formatted, as
// Read shows other notes. Each block knows where it starts in the text, so a click on one brings the editor with the
// cursor there. A selection, a link or a copy button is not a click to write. No CodeMirror here, as with NoteLite.
import { useId, useMemo, useRef } from 'react'
import { Markdown } from './Markdown'
import { markdownBlocks } from '../lib/markdownBlocks'
import './note-lite.css'

/** How far the mouse may move between press and release for it to count as a click, not a drag or a selection. */
const STILL = 4

interface Props {
  text: string
  resolveAsset: (href: string) => string | null
  onNoteLink: (path: string) => void
  /** Bring the editor, with the cursor at this character. */
  onWake: (at: number) => void
}

export function NoteRich({ text, resolveAsset, onNoteLink, onWake }: Props) {
  const blocks = useMemo(() => markdownBlocks(text), [text])
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const hint = useId()
  const end = text.replace(/\r\n?/g, '\n').length
  return (
    <div className="editor is-rich">
      <div
        className="note-rich"
        tabIndex={0}
        role="document"
        aria-label="Sticky note"
        aria-describedby={hint}
        onMouseDown={e => {
          if (e.button === 0) downAt.current = { x: e.clientX, y: e.clientY }
        }}
        onMouseLeave={() => (downAt.current = null)}
        onClick={e => {
          const d = downAt.current
          downAt.current = null
          if (e.button !== 0) return
          if ((e.target as HTMLElement).closest('a, button, input, summary')) return
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > STILL) return
          if (getSelection()?.isCollapsed === false) return
          const block = (e.target as HTMLElement).closest<HTMLElement>('[data-from]')
          onWake(block && e.currentTarget.contains(block) ? Number(block.dataset.from) : end)
        }}
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.target !== e.currentTarget) return
          e.preventDefault()
          onWake(end)
        }}
      >
        <span id={hint} className="sr-only">
          Formatted. Press Enter or click to write in it.
        </span>
        {blocks.map(b => (
          <div key={b.from} className="note-rich-block" data-from={b.from}>
            <Markdown text={b.raw} className="md-compact" breaks onBoard resolveAsset={resolveAsset} onNoteLink={onNoteLink} />
          </div>
        ))}
      </div>
    </div>
  )
}

// What a note shows until it's being written in: its text as plain lines, laid out like the editor's (no CodeMirror
// per card, so a board of notes opens fast). A click, a Tab onto it, or typing on the selected card brings the editor.
import { useMemo, useRef } from 'react'
import './note-lite.css'

/** Where in the text a click landed (the line it's in, plus the character in that line), or the end if unsure. */
function offsetAt(e: React.MouseEvent, text: string): number {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null }
  let node: Node | null = null
  let off = 0
  const pos = doc.caretPositionFromPoint?.(e.clientX, e.clientY)
  if (pos) {
    node = pos.offsetNode
    off = pos.offset
  } else {
    const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY)
    if (r) {
      node = r.startContainer
      off = r.startOffset
    }
  }
  const line = node && ((node.nodeType === 3 ? node.parentElement : (node as HTMLElement))?.closest('[data-from]') as HTMLElement | null)
  if (!line || !e.currentTarget.contains(line)) return text.length
  const from = Number(line.dataset.from)
  // a click inside the line's one text node counts characters; one on the line itself is its start or its end
  const inLine = node!.nodeType === 3 ? off : off > 0 ? (line.textContent || '').length : 0
  return Math.min(text.length, from + inLine)
}

const MAX_LINES = 2000

export function NoteLite({ text, placeholder, onWake }: { text: string; placeholder: string; onWake: (at: number) => void }) {
  const downAt = useRef<number | null>(null)
  const lines = useMemo(() => {
    let from = 0
    return text
      .split('\n')
      .slice(0, MAX_LINES)
      .map(t => {
        const l = { t, from, h: /^#{1,6}(?=\s)/.exec(t)?.[0].length ?? 0 }
        from += t.length + 1
        return l
      })
  }, [text])
  return (
    <div className="editor is-lite">
      {/* Anywhere in the writing area, as with the editor (under the last line too: the cursor goes to the end). Where
          the mouse went down is kept (focus stays put meanwhile), and the editor comes on the click: swapped any
          sooner, the click would find nothing under it, and the board picks a card on that click */}
      <div
        className="cm-editor"
        onMouseDown={e => {
          if (e.button !== 0) return
          e.preventDefault()
          downAt.current = offsetAt(e, text)
        }}
        onClick={e => {
          if (e.button !== 0) return
          onWake(downAt.current ?? offsetAt(e, text))
          downAt.current = null
        }}
      >
        <div className="cm-scroller">
          <div className="cm-content" tabIndex={0} onFocus={() => onWake(text.length)}>
            {text ? (
              lines.map(l => (
                <div key={l.from} className={`cm-line${l.h ? ` h${Math.min(l.h, 4)}` : ''}`} data-from={l.from}>
                  {l.t || <br />}
                </div>
              ))
            ) : (
              <div className="cm-line">
                <span className="cm-placeholder">{placeholder}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

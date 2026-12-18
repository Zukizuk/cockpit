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
  // (a piece of a line, or the line itself: each says where in the text it starts)
  const line = node && ((node.nodeType === 3 ? node.parentElement : (node as HTMLElement))?.closest('[data-from]') as HTMLElement | null)
  if (!line || !e.currentTarget.contains(line)) return text.length
  const from = Number(line.dataset.from)
  // a click inside a piece's one text node counts characters; one on the line itself is its start or its end
  const inLine = node!.nodeType === 3 ? off : off > 0 ? (line.textContent || '').length : 0
  return Math.min(text.length, from + inLine)
}

const MAX_LINES = 2000

// A line drawn as it reads: **bold**, *italic*, `code`, a heading's #s and a list's "- " shown, their marks hidden
// (agents write notes in markdown: the eval of 2 Dec 2026 showed stickies full of **). Each piece of text carries
// where it starts in the note, so a click still lands the cursor on the right character.
const INLINE = /(\*\*|__)(?=\S)(.+?)(?<=\S)\1|(\*|_)(?=[^\s*_])([^*_]+?)(?<=[^\s*_])\3(?![*_\w])|`([^`\n]+)`/g
function Pieces({ t, from }: { t: string; from: number }) {
  const out: React.ReactNode[] = []
  let at = 0
  const text = (s: string, start: number, cls?: string) =>
    s && out.push(<span key={start} data-from={from + start} className={cls}>{s}</span>)
  const mark = (s: string, start: number) => out.push(<span key={`m${start}`} className="lite-mark">{s}</span>)
  const head = /^(#{1,6} |\s*[-*+] (?!\[)|\s*[-*+] \[[ xX]\] )/.exec(t)?.[0] ?? ''
  if (head) {
    if (/^#/.test(head)) mark(head, 0)
    else if (/\[[ xX]\]/.test(head)) text(head, 0)
    else {
      out.push(<span key="b" className="lite-bullet" data-from={from + head.length}>{head.replace(/[-*+] $/, '• ')}</span>)
    }
    at = head.length
  }
  INLINE.lastIndex = at
  let m: RegExpExecArray | null
  while ((m = INLINE.exec(t))) {
    text(t.slice(at, m.index), at)
    const [whole] = m
    if (m[1]) {
      mark(m[1], m.index)
      text(m[2], m.index + m[1].length, 'lite-strong')
      mark(m[1], m.index + whole.length - m[1].length)
    } else if (m[3]) {
      mark(m[3], m.index)
      text(m[4], m.index + 1, 'lite-em')
      mark(m[3], m.index + whole.length - 1)
    } else {
      mark('`', m.index)
      text(m[5], m.index + 1, 'lite-code')
      mark('`', m.index + whole.length - 1)
    }
    at = m.index + whole.length
  }
  text(t.slice(at), at)
  return <>{out}</>
}

export function NoteLite({ text, placeholder, onWake }: { text: string; placeholder: string; onWake: (at: number, to?: number) => void }) {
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
          // (dragged across some words: the editor comes with them selected)
          const up = offsetAt(e, text)
          const from = downAt.current ?? up
          if (up !== from) onWake(from, up)
          else onWake(from)
          downAt.current = null
        }}
      >
        <div className="cm-scroller">
          <div className="cm-content" tabIndex={0} onFocus={() => onWake(text.length)}>
            {text ? (
              lines.map(l => (
                <div key={l.from} className={`cm-line${l.h ? ` h${Math.min(l.h, 4)}` : ''}`} data-from={l.from}>
                  {l.t ? <Pieces t={l.t} from={l.from} /> : <br />}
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

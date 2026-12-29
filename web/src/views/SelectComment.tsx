// Words selected on a card (or in a card open full screen): a Comment button just above them. It opens that card's
// comments with the words quoted over the box, so the comment says what it is about (Claude gets the words with it),
// as a comment on a passage in a document does.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { MessageSquare } from 'lucide-react'
import { EditorView } from '@codemirror/view'
import { emit } from '../lib'

type Picked = { card: string; inReader: boolean; quote: string; x: number; y: number; /** words in a page's frame: it is told to let them go */ frame?: HTMLIFrameElement; /** when the page told of them */ at?: number }

/** Where the words are: the card (or the card open full screen) an element is in. */
function cardOf(start: Element, end: Element): { card: string; inReader: boolean } | null {
  if (start.closest('input, textarea, .comment-pop, [role=dialog][data-state], [role=menu], .doc-guide')) return null
  const page = start.closest('.reader-page')
  if (page) {
    // full screen: the card is the one its bar comments on (both ends on the same page)
    if (end.closest('.reader-page') !== page) return null
    const card = page.querySelector<HTMLElement>('[data-card-id]')?.dataset.cardId ?? ''
    return card ? { card, inReader: true } : null
  }
  const node = start.closest<HTMLElement>('.react-flow__node')
  if (!node || end.closest('.react-flow__node') !== node || node.classList.contains('react-flow__node-section')) return null
  return node.dataset.id ? { card: node.dataset.id, inReader: false } : null
}
const place = (r: { left: number; right: number; top: number }) => ({ x: Math.min(Math.max((r.left + r.right) / 2, 60), window.innerWidth - 60), y: Math.max(r.top, 48) })
/** The words picked in a note being written (CodeMirror keeps its own selection), as read: its marks taken off. */
function pickedInEditor(): Picked | null {
  const ed = document.activeElement?.closest<HTMLElement>('.cm-editor')
  const view = ed && EditorView.findFromDOM(ed)
  if (!ed || !view) return null
  const { from, to } = view.state.selection.main
  if (from === to) return null
  const quote = view.state
    .sliceDoc(from, to)
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, '')
    .replace(/(\*\*|__|\*|_|`|~~)(?=\S)|(?<=\S)(\*\*|__|\*|_|`|~~)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (quote.length < 2) return null
  const where = cardOf(ed, ed)
  const a = view.coordsAtPos(from)
  const b = view.coordsAtPos(to)
  if (!where || !a || !b) return null
  return { ...where, quote, ...place({ left: Math.min(a.left, b.left), right: a.top === b.top ? b.right : Math.max(a.right, b.right, a.left + 200), top: Math.min(a.top, b.top) }) }
}

/** The card the selection is in, and the words: nothing when it is in a box being typed in, or in the comments. */
function picked(): Picked | null {
  const inEditor = pickedInEditor()
  if (inEditor) return inEditor
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null
  const quote = sel.toString().replace(/\s+/g, ' ').trim()
  if (quote.length < 2) return null
  const range = sel.getRangeAt(0)
  const at = (n: Node | null) => (n instanceof Element ? n : n?.parentElement) ?? null
  const start = at(range.startContainer)
  const end = at(range.endContainer)
  if (!start || !end) return null
  const where = cardOf(start, end)
  if (!where) return null
  const r = range.getBoundingClientRect()
  if (!r.width && !r.height) return null
  return { ...where, quote, ...place(r) }
}

export function SelectComment() {
  const [p, setP] = useState<Picked | null>(null)
  useEffect(() => {
    let t = 0
    let u = 0
    // shown once the selecting is done (the button let go, or Shift and an arrow), gone when the words are
    // (looked at again a little later: a note woken by the drag brings its editor, with the words selected, just after)
    const look = () => {
      window.clearTimeout(t)
      const from = performance.now()
      // (a click on the board, outside the page, lets a page's words go too; words picked in the page since that click,
      // the one that woke the page say, stay)
      const see = () => setP(was => picked() ?? (was?.frame && (was.at ?? 0) > from ? was : null))
      t = window.setTimeout(() => {
        see()
        if (!picked()) t = window.setTimeout(see, 350)
      }, 120)
    }
    // (gone when the words are: CodeMirror's own selection, or the page's)
    const changed = () => {
      window.clearTimeout(u)
      u = window.setTimeout(() => setP(was => (was && !was.frame && !picked() ? null : was)), 60)
    }
    const away = () => setP(null)
    // Esc lets the words go (once the note has let go of the cursor: Esc in the find box, say, leaves it in the note)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      window.setTimeout(() => {
        if (document.activeElement?.closest('input, textarea, [contenteditable="true"], .cm-editor')) return
        setP(was => {
          was?.frame?.contentWindow?.postMessage({ cockpitPage: 'unselect' }, '*')
          return null
        })
        const sel = window.getSelection()
        const el = (n: Node | null | undefined) => (n instanceof Element ? n : n?.parentElement)
        const [start, end] = [el(sel?.anchorNode), el(sel?.focusNode)]
        if (!sel || sel.isCollapsed || !start || !end || !cardOf(start, end)) return
        // (the note's editor keeps its own selection, and would show it again when next written in)
        const ed = start.closest<HTMLElement>('.cm-editor')
        const view = ed && EditorView.findFromDOM(ed)
        if (view) view.dispatch({ selection: { anchor: view.state.selection.main.head } })
        sel.removeAllRanges()
      }, 0)
    }
    // words selected in a page (its frame tells Viewer, which tells this): the same button, above them
    const fromFrame = (e: Event) => {
      const d = (e as CustomEvent<{ frame: HTMLIFrameElement; quote: string; rect: { left: number; right: number; top: number } | null }>).detail
      const where = d?.frame && cardOf(d.frame, d.frame)
      const quote = (d?.quote || '').trim()
      setP(was => (where && d.rect && quote.length >= 2 ? { ...where, quote, frame: d.frame, at: performance.now(), ...place(d.rect) } : was?.frame === d?.frame ? null : was))
    }
    window.addEventListener('cockpit:frame-selection', fromFrame)
    // (in the capture: a card may keep its mouseup to itself)
    document.addEventListener('mouseup', look, true)
    document.addEventListener('keyup', look, true)
    document.addEventListener('keydown', esc, true)
    document.addEventListener('selectionchange', changed)
    window.addEventListener('wheel', away, { passive: true })
    window.addEventListener('resize', away)
    return () => {
      window.clearTimeout(t)
      window.clearTimeout(u)
      document.removeEventListener('mouseup', look, true)
      document.removeEventListener('keyup', look, true)
      document.removeEventListener('keydown', esc, true)
      document.removeEventListener('selectionchange', changed)
      window.removeEventListener('wheel', away)
      window.removeEventListener('resize', away)
      window.removeEventListener('cockpit:frame-selection', fromFrame)
    }
  }, [])
  if (!p) return null
  return createPortal(
    <button
      type="button"
      className="select-comment nodrag nopan"
      style={{ left: p.x, top: p.y }}
      // (the words stay selected while it is pressed)
      onMouseDown={e => e.preventDefault()}
      onMouseUp={e => e.stopPropagation()}
      onClick={() => {
        emit('comments-open', { id: p.card, quote: p.quote, inReader: p.inReader })
        window.getSelection()?.removeAllRanges()
        p.frame?.contentWindow?.postMessage({ cockpitPage: 'unselect' }, '*')
        setP(null)
      }}
    >
      <MessageSquare className="size-[13px]" strokeWidth={1.9} />
      Comment
    </button>,
    document.body,
  )
}

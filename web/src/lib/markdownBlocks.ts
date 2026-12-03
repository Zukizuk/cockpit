// A sticky note with Markdown in it (a table, a heading, a list, code) shows it formatted until it's written in. It is
// shown block by block, each knowing where it starts in the text, so a click on one puts the cursor there.
import { Marked } from 'marked'

export interface MdBlock {
  /** Where the block starts, counted as the editor counts (a Windows line ending is one character). */
  from: number
  raw: string
}

const FORMATTED = new Set(['table', 'heading', 'list', 'code', 'blockquote', 'hr'])
// a quick look before reading it properly: most sticky notes are a few plain lines
const MAYBE = /^ {0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|```|~~~|\||([-*_])(\s*\2){2,}\s*$)/m

const lexer = new Marked({ gfm: true })
/** Longer than this, a sticky note shows as plain lines: it's read again as it changes, and a board shows many. */
const LONGEST = 50_000

/** Its tokens, or none when it can't be read safely (marked recurses: quotes nested thousands deep run out of stack). */
function tokensOf(src: string) {
  try {
    return lexer.lexer(src)
  } catch {
    return null
  }
}

/** The note's blocks (paragraphs, tables, lists…), with where each starts. */
export function markdownBlocks(text: string): MdBlock[] {
  const src = text.replace(/\r\n?/g, '\n')
  const blocks: MdBlock[] = []
  let at = 0
  const tokens = tokensOf(src)
  if (!tokens) return [{ from: 0, raw: src }]
  for (const token of tokens) {
    const from = src.indexOf(token.raw, at)
    const start = from < 0 ? at : from
    at = start + token.raw.length
    if (token.type !== 'space') blocks.push({ from: start, raw: token.raw })
  }
  return blocks
}

/** Has it anything that reads differently formatted: a table, a heading, a list, code, a quote or a rule. */
export function hasMarkdownBlocks(text: string): boolean {
  if (text.length > LONGEST || !MAYBE.test(text)) return false
  // (an indented line is code to Markdown, but in a sticky note it's only indented: fenced code counts)
  const tokens = tokensOf(text.replace(/\r\n?/g, '\n'))
  return !!tokens?.some(t => FORMATTED.has(t.type) && !(t.type === 'code' && t.codeBlockStyle === 'indented'))
}

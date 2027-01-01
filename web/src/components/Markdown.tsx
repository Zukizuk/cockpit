// Markdown, rendered the way it should read: GitHub-style (tables, task lists), sanitised, code highlighted,
// mermaid diagrams drawn, front matter shown as a small block, relative images and links resolved by the caller.
import { useEffect, useMemo, useRef } from 'react'
import { Marked } from 'marked'
import DOMPurify from 'dompurify'
import { isLight } from '../theme'
import { notePathOf } from '../noteRefs'
// Only the languages people paste are bundled (the full "common" set is 150 KB more); the rest show as plain code
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import json from 'highlight.js/lib/languages/json'
import python from 'highlight.js/lib/languages/python'
import bash from 'highlight.js/lib/languages/bash'
import powershell from 'highlight.js/lib/languages/powershell'
import dos from 'highlight.js/lib/languages/dos'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import sql from 'highlight.js/lib/languages/sql'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import markdown from 'highlight.js/lib/languages/markdown'
import yaml from 'highlight.js/lib/languages/yaml'
import java from 'highlight.js/lib/languages/java'
import csharp from 'highlight.js/lib/languages/csharp'
import go from 'highlight.js/lib/languages/go'
import rust from 'highlight.js/lib/languages/rust'
import diff from 'highlight.js/lib/languages/diff'
import ini from 'highlight.js/lib/languages/ini'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import plaintext from 'highlight.js/lib/languages/plaintext'

for (const [name, lang] of Object.entries({ javascript, typescript, json, python, bash, powershell, dos, dockerfile, sql, xml, css, markdown, yaml, java, csharp, go, rust, diff, ini, c, cpp, plaintext })) hljs.registerLanguage(name, lang)
hljs.configure({ ignoreUnescapedHTML: true })

export { hljs }

const isRelative = (href: string) => !!href && !/^([a-z][a-z0-9+.-]*:|#|\/\/|\/)/i.test(href)

DOMPurify.addHook('afterSanitizeAttributes', node => {
  // a picture beside the text, in a picture's own way of writing or as raw HTML: where it is, whoever shows the text says
  if (node.tagName === 'IMG') {
    const src = node.getAttribute('src') || ''
    const at = isRelative(src) && assetFor?.(src)
    if (at) node.setAttribute('src', at)
  }
  // on the board, nothing is fetched from the web by itself (raw HTML's pictures, video posters and the like too)
  // (and of form parts only a checklist's ticks stay, which can't be changed there)
  if (!webPictures && node.tagName === 'INPUT') {
    if (node.getAttribute('type') !== 'checkbox') return void node.parentNode?.removeChild(node)
    node.setAttribute('disabled', '')
  }
  if (!webPictures)
    for (const attr of ['src', 'srcset', 'poster', 'background']) {
      const v = node.getAttribute(attr)
      if (v && (attr === 'srcset' ? /(^|[\s,])(https?:)?\/\//i.test(v) : isWeb(v))) node.removeAttribute(attr)
    }
  if (node.tagName === 'A') {
    const href = node.getAttribute('href') || ''
    if (!href || href.startsWith('#')) return
    if (isRelative(href)) node.setAttribute('data-local', href)
    else {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    }
  }
})

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

function frontMatter(text: string) {
  const m = /^---\r?\n([\s\S]{0,4000}?)\r?\n---\r?\n?/.exec(text)
  if (!m) return text
  return `\`\`\`yaml\n${m[1]}\n\`\`\`\n\n${text.slice(m[0].length)}`
}

// One parser for each kind, made once (a board can show many notes, each several blocks). What a call needs of its
// own (where a note's pictures are, whether pictures from the web may load) is set just for that call: parsing is
// synchronous, so no other call can come between.
let assetFor: ((href: string) => string | null) | undefined
let webPictures = true

const isWeb = (src: string) => /^(https?:)?\/\//i.test(src)

function makeMarked(breaks: boolean) {
  const marked = new Marked({ gfm: true, breaks })
  marked.use({
    renderer: {
      // a link to another note (a journal page referring to a sticky note): opens the note in Cockpit
      link({ href, tokens }) {
        const note = notePathOf(href || '')
        if (!note) return false
        return `<a href="#" class="note-ref" data-note="${escapeAttr(note)}">${this.parser.parseInline(tokens)}</a>`
      },
      image({ href, title, text: alt }) {
        const src = href || ''
        // (on the board, a picture from the web would load by itself, saying to that site the note was seen: a link)
        if (!webPictures && isWeb(src)) return `<a href="${escapeAttr(src)}">Picture: ${escapeAttr(alt || src)}</a>`
        return `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt || '')}"${title ? ` title="${escapeAttr(title)}"` : ''} loading="lazy">`
      },
    },
  })
  return marked
}
const parsers = { lines: makeMarked(false), breaks: makeMarked(true) }

export interface RenderOptions {
  /** Each line break in the text is one on the page too (a sticky note is written line by line). */
  breaks?: boolean
  /** Shown on the board without being opened (a sticky note): pictures from the web are links, and no styles or
   *  form parts in raw HTML, which could cover the board. */
  onBoard?: boolean
}

export function renderMarkdown(text: string, resolveAsset?: (href: string) => string | null, { breaks = false, onBoard = false }: RenderOptions = {}) {
  assetFor = resolveAsset
  webPictures = !onBoard
  try {
    const raw = parsers[breaks ? 'breaks' : 'lines'].parse(frontMatter(text), { async: false }) as string
    return DOMPurify.sanitize(raw, {
      ADD_ATTR: ['target', 'data-local', 'data-note'],
      ...(onBoard
        ? { FORBID_ATTR: ['style'], FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe', 'video', 'audio', 'source', 'picture', 'object', 'embed'] }
        : {}),
    })
  } finally {
    assetFor = undefined
    webPictures = true
  }
}

let mermaidLoad: Promise<any> | null = null
// Cockpit is dark only.
const dark = () => !isLight()

/** A mermaid diagram as a picture (SVG text); throws when its text has an error. */
export async function mermaidSvg(text: string): Promise<string> {
  mermaidLoad ??= import('mermaid').then(m => m.default)
  const mermaid = await mermaidLoad
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark() ? 'dark' : 'default', fontFamily: 'inherit' })
  return (await mermaid.render(`m${Math.random().toString(36).slice(2)}`, text)).svg
}

async function drawMermaid(blocks: HTMLElement[]) {
  for (const code of blocks) {
    const pre = code.closest('pre')
    if (!pre || !pre.isConnected) continue
    try {
      const svg = await mermaidSvg(code.textContent || '')
      const div = document.createElement('div')
      div.className = 'mermaid-diagram'
      div.innerHTML = svg
      pre.replaceWith(div)
    } catch {
      pre.classList.add('mermaid-error')
      pre.title = 'This diagram has an error, so it is shown as text'
    }
  }
}

export function highlightIn(el: HTMLElement) {
  el.querySelectorAll<HTMLElement>('pre code').forEach(block => {
    const lang = [...block.classList].find(c => c.startsWith('language-'))?.slice(9)
    if (lang === 'mermaid') return
    if (lang && !hljs.getLanguage(lang)) {
      block.classList.remove(`language-${lang}`)
      block.classList.add('language-plaintext')
    }
    if ((block.textContent || '').length < 200_000) hljs.highlightElement(block)
  })
  el.querySelectorAll<HTMLElement>('pre').forEach(pre => {
    if (pre.querySelector('.copy-code')) return
    const btn = document.createElement('button')
    btn.className = 'copy-code'
    btn.type = 'button'
    btn.textContent = 'Copy'
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pre.querySelector('code')?.textContent || pre.textContent || '')
        btn.textContent = 'Copied'
        setTimeout(() => (btn.textContent = 'Copy'), 1200)
      } catch {
        btn.textContent = 'Blocked'
      }
    })
    pre.appendChild(btn)
  })
}

interface Props {
  text: string
  resolveAsset?: (href: string) => string | null
  onLocalLink?: (href: string) => void
  /** A link to another note was clicked. */
  onNoteLink?: (path: string) => void
  className?: string
  /** Each line break in the text is one on the page too. */
  breaks?: boolean
  /** Shown on the board without being opened (see RenderOptions). */
  onBoard?: boolean
}

export function Markdown({ text, resolveAsset, onLocalLink, onNoteLink, className, breaks, onBoard }: Props) {
  const html = useMemo(() => renderMarkdown(text, resolveAsset, { breaks, onBoard }), [text, resolveAsset, breaks, onBoard])
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    highlightIn(el)
    const diagrams = [...el.querySelectorAll<HTMLElement>('pre code.language-mermaid')]
    if (diagrams.length) drawMermaid(diagrams)
  }, [html])

  return (
    <article
      ref={ref}
      className={`md ${className || ''}`}
      onClick={e => {
        const ref = (e.target as HTMLElement).closest('a[data-note]') as HTMLAnchorElement | null
        if (ref) {
          e.preventDefault()
          onNoteLink?.(ref.getAttribute('data-note') || '')
          return
        }
        const a = (e.target as HTMLElement).closest('a[data-local]') as HTMLAnchorElement | null
        if (!a) return
        // (a link to a file beside the note: never followed by the page itself, which would leave the board)
        e.preventDefault()
        onLocalLink?.(a.getAttribute('data-local') || '')
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

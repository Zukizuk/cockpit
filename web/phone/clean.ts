// What's written on a card never has this page ask the server for anything by name: a picture that wasn't sent would tell
// the server what it's called. (Cards are cleaned by DOMPurify before they're drawn: components/Markdown.tsx, SafeHtml.tsx.)
import DOMPurify from 'dompurify'

const isElsewhere = (v: string) => /^\s*(https?:|data:|blob:|\/\/)/i.test(v)
DOMPurify.addHook('afterSanitizeAttributes', node => {
  for (const attr of ['src', 'poster', 'background']) {
    const v = node.getAttribute(attr)
    if (v && !isElsewhere(v)) node.removeAttribute(attr)
  }
  if (node.getAttribute('srcset')?.split(/,\s+/).some(v => !isElsewhere(v))) node.removeAttribute('srcset')
  if (/url\(\s*["']?(?!\s*(https?:|data:|blob:|\/\/|#))/i.test(node.getAttribute('style') ?? '')) node.removeAttribute('style')
})

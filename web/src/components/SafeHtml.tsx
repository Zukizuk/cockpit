// HTML made from a file (a Word document, a saved article), cleaned and with its code coloured: the board's viewer and
// the phone's page both show it.
import { useEffect, useMemo, useRef } from 'react'
import DOMPurify from 'dompurify'
import { cn } from '@/lib/utils'
import { highlightIn } from './Markdown'

export function SafeHtml({ html, className }: { html: string; className?: string }) {
  const ref = useRef<HTMLElement>(null)
  const clean = useMemo(() => DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'input', 'button'] }), [html])
  useEffect(() => {
    if (ref.current) highlightIn(ref.current)
  }, [clean])
  return <article ref={ref} className={cn('md', className)} dangerouslySetInnerHTML={{ __html: clean }} />
}

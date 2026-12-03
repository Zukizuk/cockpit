// What's new: every version, newest first, each with its New / Improved / Fixed, in a dialog (like the Claude app's),
// instead of the GitHub release page or the raw CHANGELOG.md. An update that's waiting shows on top, with what it
// brings, before it's installed. Versions come in a few at a time as you scroll.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Bug, Download, Sparkles, TrendingUp, type LucideIcon } from 'lucide-react'
import { get } from '../api'
import { useBoard } from '../board'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

type Kind = 'new' | 'improved' | 'fixed'
type Release = { title: string; version: string; date: string; groups: { kind: Kind; items: string[] }[]; notes: string[]; ahead?: boolean }
type WhatsNewData = { current: string; latest: { version: string; page: string } | null; aheadError?: string; versions: Release[] }

const KIND: Record<Kind, { label: string; icon: LucideIcon }> = {
  new: { label: 'New', icon: Sparkles },
  improved: { label: 'Improved', icon: TrendingUp },
  fixed: { label: 'Fixed', icon: Bug },
}
const STEP = 4

/** **bold**, `code` and [links](https://…) in a line of the changelog */
function Inline({ text, onLink }: { text: string; onLink: (url: string) => void }) {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:[^)\s]+)\)/g
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > at) out.push(text.slice(at, m.index))
    if (m[1]) out.push(<strong key={m.index}>{m[1]}</strong>)
    else if (m[2]) out.push(<code key={m.index}>{m[2]}</code>)
    else
      out.push(
        <a key={m.index} href={m[4]} onClick={e => (e.preventDefault(), onLink(m[4]))}>
          {m[3]}
        </a>,
      )
    at = m.index! + m[0].length
  }
  if (at < text.length) out.push(text.slice(at))
  return <>{out}</>
}

export function WhatsNew() {
  const board = useBoard()
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<WhatsNewData | null>(null)
  const [err, setErr] = useState('')
  const [shown, setShown] = useState(STEP)
  const more = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const show = () => {
      setOpen(true)
      setShown(STEP)
      setErr('')
      get<WhatsNewData>('/api/whats-new').then(setData, (e: Error) => setErr(e.message))
    }
    addEventListener('cockpit:whats-new', show)
    return () => removeEventListener('cockpit:whats-new', show)
  }, [])

  // the next few versions as the end of the list comes into view
  const total = data?.versions.length ?? 0
  useEffect(() => {
    const el = more.current
    if (!open || !el || shown >= total) return
    const io = new IntersectionObserver(es => es.some(e => e.isIntersecting) && setShown(n => n + STEP), { rootMargin: '240px' })
    io.observe(el)
    return () => io.disconnect()
  }, [open, shown, total, data])

  const ahead = data?.versions.filter(r => r.ahead) ?? []
  const install = () => {
    setOpen(false)
    board.setSettingsOpen(true)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="glass-panel whats-new flex max-h-[min(780px,calc(100vh-48px))] flex-col gap-0 p-0 sm:max-w-[620px]">
        <DialogHeader className="border-b border-ink/10 px-6 pt-6 pb-4">
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-[var(--wn-new)]" strokeWidth={2} />
            What's new in Cockpit
          </DialogTitle>
          <DialogDescription>
            {data ? (
              data.latest && ahead.length ? (
                <>
                  You're on {data.current}. {data.latest.version} is ready to install: what it brings is at the top.
                </>
              ) : (
                <>You're on {data.current}, the latest.</>
              )
            ) : (
              'Every version, the newest first.'
            )}
          </DialogDescription>
          {data?.latest && ahead.length > 0 && (
            <Button size="sm" className="mt-3 w-fit gap-1.5" onClick={install}>
              <Download className="size-3.5" strokeWidth={2} />
              Install {data.latest.version}
            </Button>
          )}
          {data?.latest && !ahead.length && data.aheadError && (
            <p className="mt-2 text-[12.5px] text-muted-foreground">
              {data.latest.version} is ready to install, but what it brings couldn't be read ({data.aheadError}).{' '}
              <button type="button" className="underline underline-offset-2" onClick={() => board.openLink(data.latest!.page)}>
                See it on GitHub
              </button>
            </p>
          )}
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5" role="list" aria-label="Versions, the newest first">
          {err && <p className="text-[13px] text-destructive">Couldn't read the changelog: {err}</p>}
          {!data && !err && (
            <div className="space-y-3" aria-hidden>
              {[0, 1, 2].map(i => (
                <div key={i} className="h-20 animate-pulse rounded-lg bg-ink/5" />
              ))}
            </div>
          )}
          {data?.versions.slice(0, shown).map((r, i) => (
            <Fragment key={r.title}>
              {i > 0 && r.ahead !== data.versions[i - 1].ahead && <div className="wn-divider">Installed</div>}
              <section role="listitem" className={cn('wn-release', r.ahead && 'is-ahead')} aria-label={r.version ? `Version ${r.version}` : r.date}>
                <header className="wn-head">
                  <span className="wn-version">{r.version || r.date}</span>
                  {r.version && <span className="wn-date">{r.date}</span>}
                  {r.ahead && <span className="wn-badge is-ahead">Not installed yet</span>}
                  {!r.ahead && r.version === data.current && <span className="wn-badge">You have this</span>}
                </header>
                {r.notes.map((n, j) => (
                  <p key={j} className="wn-note">
                    <Inline text={n} onLink={board.openLink} />
                  </p>
                ))}
                {r.groups
                  .filter(g => g.items.length)
                  .map(g => {
                    const K = KIND[g.kind]
                    return (
                      <div key={g.kind} className={cn('wn-group', `is-${g.kind}`)}>
                        <h4>
                          <K.icon className="size-3" strokeWidth={2.25} />
                          {K.label}
                        </h4>
                        <ul>
                          {g.items.map((t, j) => (
                            <li key={j}>
                              <Inline text={t} onLink={board.openLink} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )
                  })}
              </section>
            </Fragment>
          ))}
          {data && shown < total && (
            <div ref={more} className="py-3 text-center">
              <button type="button" className="text-[12.5px] text-muted-foreground hover:text-foreground" onClick={() => setShown(n => n + STEP)}>
                Older versions…
              </button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

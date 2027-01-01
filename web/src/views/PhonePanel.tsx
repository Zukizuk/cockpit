// Settings > Add-ons > Boards on my phone: the user's own server their boards are copied to for the phone. No switch to
// turn on: a server is connected here once, and which boards go is chosen on each board's menu (SpaceSwitcher). It shows
// one step at a time: the server, letting Cockpit in, showing the folder to the phone, then the code to scan.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { get, post, type PhoneStatus } from '../api'
import { useBoard } from '../board'
import { ago, useData } from '../lib'
import { dropPhoneCopy, wasAsked } from '../lib/phone'
import { qrPath } from '../lib/qr'
import { computer } from '../platform'

const FIELD = 'h-8 min-w-0 flex-1 rounded-md bg-ink/[0.05] px-2.5 text-[13px] outline-none focus:ring-2 focus:ring-ring'
const QUIET = 'text-[12.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline'
/** What opens at the foot of the panel is scrolled to. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' })

export function PhonePanel({ phone, reload }: { phone: PhoneStatus | null; reload: () => Promise<void> }) {
  const board = useBoard()
  const row = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState('')
  const [bad, setBad] = useState('')
  // (come here from "Open it there", after the first board went: the code is what's wanted)
  const [scan, setScan] = useState(false)
  useEffect(() => {
    if (!wasAsked()) return
    setScan(true)
    requestAnimationFrame(() => row.current?.scrollIntoView({ block: 'center' }))
  }, [])

  /** Asks the server for something; what's wrong is said here. Answers whether it went well. */
  const run = async (what: string, path: string, body: object = {}) => {
    setBusy(what)
    setBad('')
    try {
      await post(path, body)
      await reload()
      return true
    } catch (e: any) {
      setBad(e.message)
      return false
    } finally {
      setBusy('')
    }
  }
  const test = () => run('test', '/api/phone/check')

  return (
    <div ref={row} className={cn('extra-row', phone?.address && !phone.error && 'is-on')}>
      <span className="extra-icon">
        <Smartphone className="size-[18px]" strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1">
        <span className="text-[13.5px] font-medium">Boards on my phone</span>
        <p className="mt-1 text-[12.5px] text-muted-foreground">
          See a board on your phone, even while this {computer} is off. Only the boards you choose go: they are copied to your server, locked, and your phone has the code that opens them.
        </p>
        <p className="mt-1.5 text-[12.5px]">
          {phone?.address ? "Choose them on each board's menu (its name, top left): Show on my phone." : 'It needs a server you reach with SSH, and Tailscale on it and on your phone.'}
        </p>
        <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5 rounded-lg bg-ink/[0.04] p-3">
          {!phone ? (
            <Connect busy={busy === 'connect'} onConnect={host => run('connect', '/api/phone/setup', { host })} />
          ) : phone.refused ? (
            <SetUp
              key="setup"
              say={<>{phone.host} doesn't let Cockpit in yet. Press Set it up: a terminal window opens, and your server asks for your password there. That's all you do.</>}
              about="It makes an account on your server that can only take in your boards, apart from your own, and shows them to your own devices over Tailscale. To run it on the server yourself, copy this there, then press Test."
              text={phone.setup}
              run={run}
              busy={busy}
            />
          ) : phone.error ? (
            <div className="grid min-w-0 gap-2 text-[12.5px]">
              <p className="break-words text-destructive">{phone.error}</p>
              <p className="text-muted-foreground">It's tried again by itself.{phone.sentAt ? ` Until then your phone shows your boards as they were ${ago(phone.sentAt)}.` : ''}</p>
              <Button size="sm" variant="secondary" className="justify-self-start" disabled={!!busy} onClick={test}>
                {busy === 'test' ? 'Trying…' : 'Try now'}
              </Button>
            </div>
          ) : !phone.address ? (
            <SetUp
              key="serve"
              say={<>{phone.host} lets Cockpit in. One thing is left: it doesn't show the folder to your phone yet. Press Set it up, and type your password in the window that opens.</>}
              about="To run it on the server yourself, copy this there, then press Test."
              text={phone.serve}
              run={run}
              busy={busy}
            />
          ) : (
            <p className="text-[12.5px] text-muted-foreground">
              <span className="text-emerald-500">●</span> Connected to {phone.host}.{' '}
              {phone.sending?.total ? `Sending: ${Math.round((phone.sending.done / phone.sending.total) * 100)}%` : phone.sentAt ? `Last sent ${ago(phone.sentAt)}.` : ''}
            </p>
          )}
          {phone && !phone.refused && <Boards phone={phone} />}
          {phone?.link && phone.boards.some(b => b.there) && (scan ? <Scan phone={phone} /> : (
            <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setScan(true)}>
              Open it on my phone
            </Button>
          ))}
          {phone && <Below phone={phone} busy={busy} run={run} onMove={() => setBad('')} onLetGo={() => board.spaces.forEach(s => s.phone && board.setSpacePhone(s.id, false))} />}
          {/* (what was just asked for and went wrong, under it; how the last send went is above) */}
          {bad && (
            <p ref={intoView} className="text-[12.5px] break-words text-destructive" role="alert">
              {bad}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

/** The server, as user@host (the cloud space's, when there is one: it's likely the same). */
function Connect({ busy, onConnect }: { busy: boolean; onConnect: (host: string) => void }) {
  const cloud = useData(() => get<{ host: string }>('/api/cloud'), [])
  const [typed, setTyped] = useState<string | null>(null)
  const host = (typed ?? cloud.data?.host ?? '').trim()
  return (
    <form
      className="flex min-w-0 gap-2"
      onSubmit={e => {
        e.preventDefault()
        if (host && !busy) onConnect(host)
      }}
    >
      <input className={FIELD} placeholder="user@host of your server" value={typed ?? cloud.data?.host ?? ''} onChange={e => setTyped(e.target.value)} aria-label="Your server, as user@host" spellCheck={false} autoCapitalize="off" />
      <Button size="sm" disabled={!host || busy}>
        {busy ? 'Connecting…' : 'Connect'}
      </Button>
    </form>
  )
}

/** Something to be done on the server. Cockpit does it in a terminal window, where the server asks for the password
 *  (scripts/phone-setup.mjs, which has Cockpit look when it's done: this panel then goes on by itself). What it runs can
 *  be read, and run by hand instead. */
function SetUp({ say, about, text, run, busy }: { say: React.ReactNode; about: string; text: string; run: (what: string, path: string) => Promise<boolean>; busy: string }) {
  const board = useBoard()
  const [opened, setOpened] = useState(false)
  const [reading, setReading] = useState(false)
  return (
    <div ref={intoView} className="grid min-w-0 gap-2">
      <p className="text-[12.5px]">{opened ? 'A terminal window is open: type your password there when your server asks. This goes on by itself once it is done.' : say}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button size="sm" variant={opened ? 'secondary' : 'default'} disabled={!!busy} onClick={async () => setOpened(await run('open', '/api/phone/run'))}>
          {opened ? 'Open it again' : 'Set it up'}
        </Button>
        <button type="button" className={QUIET} aria-expanded={reading} onClick={() => setReading(!reading)}>
          {reading ? 'Hide what it runs' : 'See what it runs'}
        </button>
      </div>
      {reading && (
        <>
          <p className="text-[12.5px] text-muted-foreground">{about}</p>
          <code tabIndex={0} className="block max-h-28 overflow-y-auto rounded bg-ink/[0.05] px-2 py-1.5 text-[11px] break-all whitespace-pre-wrap">
            {text}
          </code>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => board.copy(text, 'Copied what to run on your server')}>
              Copy it
            </Button>
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => run('test', '/api/phone/check')}>
              {busy === 'test' ? 'Testing…' : 'Test'}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

/** The boards on the phone, each with what can be done about it: one no longer kept up to date is still there, as it was. */
function Boards({ phone }: { phone: PhoneStatus }) {
  const board = useBoard()
  if (!phone.boards.length)
    return phone.address ? <p className="text-[12.5px]">No board is on your phone yet.</p> : null
  return (
    <ul className="grid">
      {phone.boards.map(b => (
        <li key={b.id} className="flex min-h-9 items-center gap-3 border-b border-ink/[0.06] last:border-0">
          <span className="min-w-0 flex-1 truncate text-[13px]">{b.name}</span>
          <span className="shrink-0 text-[12px] text-muted-foreground">
            {b.leaving ? (phone.error ? 'Not deleted yet' : 'Being deleted') : b.stopped ? <span className="text-amber-600 dark:text-amber-400">Old copy, stopped {ago(b.stopped)}</span> : !b.there ? (phone.error ? 'Not there yet' : 'On its way') : b.cards === 1 ? '1 card' : `${b.cards} cards`}
          </span>
          {b.stopped ? (
            <span className="flex shrink-0">
              <Button size="sm" variant="ghost" aria-label={`Update ${b.name} on my phone again`} onClick={() => board.setSpacePhone(b.id, true)}>
                Update again
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Delete the copy of ${b.name} on my phone`} onClick={() => void dropPhoneCopy(board, b.id, b.name)}>
                Delete
              </Button>
            </span>
          ) : !b.leaving && (
            <Button size="sm" variant="ghost" aria-label={`Stop updating ${b.name} on my phone`} onClick={() => board.setSpacePhone(b.id, false)}>
              Stop updating
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** The code to scan. Shown when it's asked for: whoever scans it has what opens the boards. */
function Scan({ phone }: { phone: PhoneStatus }) {
  const board = useBoard()
  const qr = useMemo(() => qrPath(phone.link), [phone.link])
  return (
    <div ref={intoView} className="flex flex-wrap items-start gap-4 pt-1">
      <svg viewBox={`0 0 ${qr.side} ${qr.side}`} className="size-40 shrink-0 rounded-lg bg-white" shapeRendering="crispEdges" role="img" aria-label="The code for your phone's camera">
        <path d={qr.path} fill="#000" />
      </svg>
      <div className="grid min-w-52 flex-1 gap-2 text-[12.5px]">
        <p>Point your phone's camera at it, and open the link. Tailscale has to be on there.</p>
        <p>On an iPhone, press Share, then Add to Home Screen (it may be under View More): from then on it opens like an app.</p>
        <p className="text-muted-foreground [overflow-wrap:anywhere]">
          Cockpit on your Home Screen asks for the code? Press Scan the code there, and point it here. Or copy it: <span className="font-mono whitespace-nowrap text-foreground">{phone.code}</span>
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <button type="button" className={QUIET} onClick={() => board.copy(phone.code, 'Copied the code. It opens your boards: keep it to yourself')}>
            Copy the code
          </button>
          <button type="button" className={QUIET} onClick={() => board.copy(phone.link, 'Copied the link. It opens your boards: keep it to yourself')}>
            Copy the link
          </button>
        </div>
      </div>
    </div>
  )
}

/** The seldom used: the boards of another computer on the same phone, and letting go of the server. */
function Below({ phone, busy, run, onMove, onLetGo }: { phone: PhoneStatus; busy: string; run: (what: string, path: string, body?: object) => Promise<boolean>; onMove: () => void; onLetGo: () => void }) {
  const [open, setOpenTo] = useState<'' | 'code' | 'sure' | 'stuck'>('')
  const setOpen = (to: typeof open) => {
    setOpenTo(to)
    onMove()
  }
  const [code, setCode] = useState('')
  const there = phone.boards.some(b => b.there)
  const letGo = async (anyway: boolean) => {
    if (await run('forget', '/api/phone/forget', { anyway })) onLetGo()
    else setOpenTo('stuck')
  }
  if (open === 'code')
    return (
      <form
        ref={intoView}
        className="grid gap-2"
        onSubmit={async e => {
          e.preventDefault()
          if (code.trim() && (await run('code', '/api/phone/code', { code }))) setOpen('')
        }}
      >
        <p className="text-[12.5px]">Your phone can show the boards of both your computers, side by side. The computers don't get each other's boards. On the other one, press Open it on my phone here in Settings, and type the code it shows:{phone.boards.some(b => b.stopped) ? ' Old copies from this one are deleted.' : ''}</p>
        <div className="flex gap-2">
          <input className={cn(FIELD, 'font-mono')} placeholder={phone.code.replace(/[^-]/g, 'X')} value={code} onChange={e => setCode(e.target.value)} aria-label="The code of your other computer" spellCheck={false} autoFocus />
          <Button size="sm" disabled={!code.trim() || !!busy}>
            Use it
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen('')}>
            Cancel
          </Button>
        </div>
      </form>
    )
  if (open)
    return (
      <div ref={intoView} className="grid gap-2">
        <p className="text-[12.5px]">
          {open === 'stuck'
            ? 'Disconnected anyway, the copies stay there, locked, until you delete the folder yourself (/srv/cockpit-phone).'
            : there
              ? "Your boards' copies are deleted from the server, and your phone can't open them any more. Your boards stay here as they are."
              : 'Nothing of yours is on it.'}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => letGo(open === 'stuck')}>
            {busy === 'forget' ? 'Disconnecting…' : open === 'stuck' ? 'Disconnect anyway' : 'Disconnect'}
          </Button>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setOpen('')}>
            Keep it
          </Button>
        </div>
      </div>
    )
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {phone.address && (
        <button type="button" className={QUIET} onClick={() => setOpen('code')}>
          I use Cockpit on another computer too
        </button>
      )}
      <button type="button" className={QUIET} onClick={() => setOpen('sure')}>
        {there ? 'Disconnect' : 'Use another server'}
      </button>
    </div>
  )
}

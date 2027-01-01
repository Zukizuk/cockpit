// A board that's no longer kept up to date: what's here is a copy of how it was. It's said wherever something of it shows,
// and looks the part: a striped band, its name and its pictures without their colour.
import { useEffect, useState } from 'react'
import { History } from 'lucide-react'
import { sinceOf } from './words'

/** At the top of the board: since when, and what that means. */
export const OldNotice = ({ since, now }: { since: number; now: number }) => (
  <p className="old-notice">
    <History strokeWidth={1.75} aria-hidden />
    <span>
      <b>Old copy. It stopped updating {sinceOf(since, now)}.</b> What changed on the board after that isn't here.
    </span>
  </p>
)

/** Over a card of it that's open. */
export function OldStrip({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  return <p className="old-strip">Old copy, stopped updating {sinceOf(since, now)}</p>
}

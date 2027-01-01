// Times and counts in words, as the phone says them.

/** How long ago, for what came today: "just now", "4 min ago", "2 hours ago". */
export function agoOf(at: number, now: number) {
  const min = Math.floor((now - at) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  return h === 1 ? '1 hour ago' : `${h} hours ago`
}

/** When something was, for anything older too: "4 min ago", "yesterday at 14:05", "12 December". */
export function whenOf(at: number, now: number) {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((day(now) - day(at)) / 864e5)
  if (days <= 0) return agoOf(at, now)
  const d = new Date(at)
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (days === 1) return `yesterday at ${time}`
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })
}

/** The same after a verb: "stopped yesterday at 14:05", "stopped on 12 December". */
export const sinceOf = (at: number, now: number) => whenOf(at, now).replace(/^(?=\d+ [A-Z])/, 'on ')

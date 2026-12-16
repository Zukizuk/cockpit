// Agents already on this PC (Codex, Cursor, Gemini…) that aren't connected to the board: offered once, a while after
// the board opens, with one button, instead of leaving people to find Settings > Agents. Each agent is offered only
// once (Not now, or the toast just going, counts), and nothing is written unless they press Connect.
import { useEffect } from 'react'
import { get, post } from '../api'
import { useBoard } from '../board'

type Harness = { id: string; name: string; installed: boolean; connected: 'yes' | 'other' | 'no' }
const KEY = 'cockpit.agentsOffered'

export function AgentOffer() {
  const board = useBoard()
  useEffect(() => {
    // (not in a browser a test drives: its own toasts are what it checks)
    if (navigator.webdriver) return
    const t = setTimeout(async () => {
      let offered: string[] = []
      try {
        offered = JSON.parse(localStorage.getItem(KEY) || '[]')
      } catch {
        return
      }
      const list = await get<Harness[]>('/api/harnesses').catch(() => [] as Harness[])
      const fresh = list.filter(h => h.installed && h.connected === 'no' && !offered.includes(h.id))
      if (!fresh.length) return
      try {
        localStorage.setItem(KEY, JSON.stringify([...offered, ...fresh.map(h => h.id)]))
      } catch {
        return
      }
      const names = fresh.map(h => h.name)
      const said = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
      board.toast(`${said} ${names.length === 1 ? 'is' : 'are'} on this PC. Connect ${names.length === 1 ? 'it' : 'them'} to your board?`, {
        label: 'Connect',
        ms: 15_000,
        run: async () => {
          const done = await Promise.all(fresh.map(h => post<Harness>(`/api/harnesses/${h.id}/connect`).catch(() => null)))
          const ok = done.filter(Boolean).length
          board.toast(ok ? `Connected. Restart ${ok === 1 ? names[0] : 'them'} to see the board tools` : "Couldn't connect: Settings > Agents says why")
        },
        second: { label: 'Not now', run: () => {} },
      })
    }, 45_000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

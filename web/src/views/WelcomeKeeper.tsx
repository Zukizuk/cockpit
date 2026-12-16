// The welcome notes leave by themselves: each is tucked away at the top once you've done what it explains (pasted
// something, made a sticky note, read a card full screen, used Ctrl+K, had an agent on the board), and whatever is
// left goes a day after you first saw them. Tucked, not deleted: the tray at the top brings any of them back.
import { useEffect, useRef } from 'react'
import { useReactFlow } from '@xyflow/react'
import { useBoard, type CardNode } from '../board'
import { onEvent } from '../lib'
import { onDid, type Did } from '../lib/did'

const SINCE = 'cockpit.welcomeSince'
const DAY = 86_400_000
/** Which welcome note each thing done answers (welcome-1, "Welcome to Cockpit", goes with the last of them). */
const NOTE: Record<Did, string> = { paste: 'welcome-2', sticky: 'welcome-3', read: 'welcome-4', agents: 'welcome-5', find: 'welcome-6' }

export function WelcomeKeeper() {
  const board = useBoard()
  const rf = useReactFlow<CardNode>()
  const ref = useRef(board)
  ref.current = board
  useEffect(() => {
    // (quiet in the browser tests, which start from the welcome board, unless a test asks for it)
    if (navigator.webdriver && !(window as { __welcome?: boolean }).__welcome) return
    const welcome = () => rf.getNodes().filter(n => /^welcome-\d$/.test(n.id) && !n.hidden && !n.data.tucked)
    const go = (ids: string[], words: string) => {
      if (!ids.length) return
      ref.current.tuck(ids)
      ref.current.toast(words)
    }
    const done = (what: Did) => {
      const left = welcome()
      const one = left.find(n => n.id === NOTE[what])
      if (!one) return
      // the first note goes with the last of the others
      const rest = left.filter(n => n.id !== one.id)
      const all = rest.length === 1 && rest[0].id === 'welcome-1' ? [one.id, 'welcome-1'] : [one.id]
      const title = rf.getNode(one.id) ? (ref.current.notes?.notes.find(x => x.path === one.data.ref)?.title ?? 'that') : 'that'
      setTimeout(() => go(all, all.length > 1 ? 'The welcome notes are done: tucked away at the top' : `"${title}" done: its welcome note is tucked away at the top`), 1200)
    }
    // a day after they were first seen, whatever is left goes too
    const aDay = () => {
      const left = welcome()
      if (!left.length) return
      let since = Number(localStorage.getItem(SINCE)) || 0
      if (!since) localStorage.setItem(SINCE, String((since = Date.now())))
      if (Date.now() - since > DAY) go(left.map(n => n.id), 'The welcome notes are tucked away at the top (the tray brings them back)')
    }
    const first = setTimeout(aDay, 5000)
    const hourly = setInterval(aDay, 3_600_000)
    const offDid = onDid(done)
    const offAgent = onEvent('agent-call', () => done('agents'))
    return () => {
      clearTimeout(first)
      clearInterval(hourly)
      offDid()
      offAgent()
    }
  }, [rf])
  return null
}

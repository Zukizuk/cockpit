// A chat's card comes onto the board by itself the first time that chat (one of the orb's) changes the board: one card
// per chat, at the top right of the view, out of the way of what is there. A card the person takes off doesn't come
// back for that chat. Inside <ReactFlow>.
import { useEffect, useRef } from 'react'
import { useReactFlow } from '@xyflow/react'
import { SIZES, inTheWay, spaceOf, useBoardActions, useBoardData, type CardNode } from '../board'
import { onEvent } from '../lib'

const KEY = 'cockpit.chatCards.off'
const offList = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]')
  } catch {
    return []
  }
}
/** This chat has had its card: it isn't made again (taken off, it stays off). */
export const chatCardOff = (chat: string) => {
  try {
    localStorage.setItem(KEY, JSON.stringify([...offList().filter(x => x !== chat), chat].slice(-200)))
  } catch {
    // only for now
  }
}

const { w: W, h: H } = SIZES.chat
/**
 * Where the card goes: the first empty place for it inside the view, from the top right (under the pill) leftwards, then
 * down; with none, the top right (and the board's free spot from there, which may be out of view).
 */
function emptyInView(nodes: CardNode[], space: string, zoom: number) {
  const vp = document.querySelector('.react-flow')?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  const a = flowAt(vp.left + 20, vp.top + 70)
  const b = flowAt(vp.right - 20, vp.bottom - 90)
  const gap = 24 / zoom
  const boxes = nodes
    .filter(n => !n.hidden && spaceOf(n) === space && inTheWay(n))
    .map(n => ({ x: n.position.x, y: n.position.y, w: n.width ?? n.measured?.width ?? 300, h: n.height ?? n.measured?.height ?? 200 }))
  const clear = (x: number, y: number) => boxes.every(r => x + W + gap <= r.x || r.x + r.w + gap <= x || y + H + gap <= r.y || r.y + r.h + gap <= y)
  const step = 40 / zoom
  for (let y = a.y; y + H <= b.y; y += step) for (let x = b.x - W; x >= a.x; x -= step) if (clear(x, y)) return { x: x + W / 2, y: y + 20 }
  return { x: b.x - W / 2, y: a.y + 20 }
  function flowAt(sx: number, sy: number) {
    return flowOf.current ? flowOf.current({ x: sx, y: sy }) : { x: sx, y: sy }
  }
}
const flowOf: { current: ((p: { x: number; y: number }) => { x: number; y: number }) | null } = { current: null }

export function ChatCardMaker() {
  const board = useBoardActions()
  const rf = useReactFlow<CardNode>()
  flowOf.current = rf.screenToFlowPosition
  const space = useBoardData(d => d.space)
  const spaceNow = useRef(space)
  spaceNow.current = space
  useEffect(
    () =>
      onEvent('orb-acts', ({ chat }: { chat: string }) => {
        if (!chat || offList().includes(chat)) return
        const ref = `chat:${chat}`
        // (once per chat: taken off, by its menu, Del or Undo, it stays off)
        chatCardOff(chat)
        if (rf.getNodes().some(n => n.type === 'chat' && n.data.ref === ref)) return
        board.addCard('chat', ref, { at: emptyInView(rf.getNodes(), spaceNow.current, rf.getZoom()), quiet: true, background: true })
      }),
    [board, rf],
  )
  return null
}

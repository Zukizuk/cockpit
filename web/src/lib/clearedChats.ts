// Clear chat empties the conversation, and the chat stays in Past chats. A space opens with its newest chat, which after
// a clear is the one just cleared: so the last clear of each space is kept (which chat, and when), and only a chat with
// something newer in it is opened by itself.
export type Cleared = Record<string, { id: string; at: number }>

type Listed = { id: string; space?: string; updatedAt: number }

/** The space a chat belongs to (none: an older chat, taken as Main's). */
export const spaceOfChat = (c: { space?: string } | null | undefined) => c?.space || 'main'

/** What was kept in the browser, less anything that isn't a clear. */
export const clearedFrom = (v: unknown): Cleared =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter((e): e is [string, Cleared[string]] => typeof e[1]?.id === 'string' && Number.isFinite(e[1].at)))
    : {}

export const markCleared = (cleared: Cleared, chat: { id: string; space?: string }, at: number): Cleared => ({ ...cleared, [spaceOfChat(chat)]: { id: chat.id, at } })

/** A chat opened again from Past chats: its clear is taken back. Another chat's clear stays. */
export const unmarkCleared = (cleared: Cleared, chat: { id: string; space?: string }): Cleared => {
  if (cleared[spaceOfChat(chat)]?.id !== chat.id) return cleared
  const { [spaceOfChat(chat)]: _, ...rest } = cleared
  return rest
}

/** The chat a space opens with, from the list (newest first): none when its newest was cleared away. */
export const chatToOpen = <T extends Listed>(list: T[], space: string, cleared: Cleared): T | undefined => {
  const newest = list.find(c => spaceOfChat(c) === space)
  return newest && newest.updatedAt > (cleared[space]?.at ?? 0) ? newest : undefined
}

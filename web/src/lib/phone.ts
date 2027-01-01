// Boards on the phone, as the board's page knows them: the user's own server they are copied to (server/lib/phone.js),
// what's there, and how the last time went. With no server connected there's nothing: no line, no mark, no panel.
import { get, type PhoneStatus } from '../api'
import type { BoardActions } from '../board'
import { ago, emit, useData } from '../lib'

/** How it stands now (phone: null until that's known, and while no server is connected); reload asks again. */
export function usePhone(): { phone: PhoneStatus | null; reload: () => Promise<void> } {
  const { data, reload } = useData(() => get<PhoneStatus>('/api/phone'), [], { refreshOn: ['phone'] })
  return { phone: data?.host ? data : null, reload }
}

/** What a board's phone mark says, and whether something is wrong. */
export function phoneSays(phone: PhoneStatus, id: string): { say: string; bad: boolean } {
  const there = phone.boards.some(b => b.id === id && b.there)
  if (phone.error) return { say: there ? `On your phone as it was ${ago(phone.sentAt)}. ${phone.error}` : `Not on your phone yet. ${phone.error}`, bad: true }
  return { say: there ? 'On your phone too' : 'On its way to your phone', bad: false }
}

let asked = false
/** Opens Settings at the server's panel, with the code to scan showing. */
export function openPhoneSettings(board: Pick<BoardActions, 'setSettingsOpen'>) {
  asked = true
  board.setSettingsOpen(true)
  setTimeout(() => emit('settings-section', { section: 'extras' }), 0)
}
/** Whether the panel was asked for just now (said once). */
export function wasAsked() {
  const was = asked
  asked = false
  return was
}

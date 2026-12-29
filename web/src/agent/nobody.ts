// Something was sent to Claude from the board (a comment, a draft to check, cells asked about) and no chat was listening:
// said, with one press that takes the same words to Cockpit's own chat, which needs no listener.
import { post } from '../api'
import { emit } from '../lib'
import type { ToastAction } from '../board'

/** `at`: the copy that waits for the next listener, dropped once the words go to Cockpit's chat (it would be answered twice). */
export function nobodyListening(toast: (text: string, action?: ToastAction) => void, { text, about, at, draft }: { text: string; about: string; at?: string; draft?: string }) {
  toast('No chat is listening now. The next one gets it', {
    label: "Ask in Cockpit's chat",
    ms: 12_000,
    run: () => {
      emit('ask-chat', { text, about: [about] })
      if (at) void post('/api/agent/ping', { drop: at, ...(draft ? { draft } : {}) }).catch(() => {})
    },
  })
}

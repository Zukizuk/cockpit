// For save-on-blur editors: an edit session commits once (Enter, then the blur that follows it, is one save), and
// Escape cancels it for good (the blur that follows Escape must not save what was typed). Call begin() when an edit
// starts, commit(fn) from Enter and blur, cancel() from Escape. Plain refs, so a second call in the same tick (before
// React has re-rendered) is still caught.
import { useMemo, useRef } from 'react'

export function useCommitOnce() {
  const closed = useRef(false)
  return useMemo(
    () => ({
      begin: () => {
        closed.current = false
      },
      /** Runs fn unless this edit session already ended; says whether it ran. */
      commit: (fn: () => void) => {
        if (closed.current) return false
        closed.current = true
        fn()
        return true
      },
      cancel: () => {
        closed.current = true
      },
      /** Whether this edit session has already ended. */
      get closed() {
        return closed.current
      },
    }),
    [],
  )
}

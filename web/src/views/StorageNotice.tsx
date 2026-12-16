// The daily put-away (server/lib/storage.js autoArchive): files no card had used for 30 days went to the archive. Said
// once, a little after the board opens, with Restore (everything back where it was) and the folder to look in.
import { useEffect } from 'react'
import { useBoardActions } from '../board'
import { get, post } from '../api'

type Note = { day: string; count: number; bytes: number }
const mb = (n: number) => (n >= 1e6 ? `${Math.round(n / 1e5) / 10} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`)

export function StorageNotice() {
  const board = useBoardActions()
  useEffect(() => {
    const t = setTimeout(async () => {
      const { note } = await get<{ note: Note | null }>('/api/storage/auto').catch(() => ({ note: null }))
      if (!note?.count) return
      await post('/api/storage/auto').catch(() => {})
      board.toast(`Put away ${note.count} ${note.count === 1 ? 'file' : 'files'} no card had used for 30 days (${mb(note.bytes)})`, {
        label: 'Restore',
        ms: 12_000,
        run: () =>
          post<{ count: number }>('/api/storage/restore', { day: note.day }).then(
            r => board.toast(r.count ? `Put back ${r.count} ${r.count === 1 ? 'file' : 'files'}` : 'Nothing to put back'),
            (e: Error) => board.toast(e.message),
          ),
        second: { label: 'Show the folder', run: () => void post('/api/storage/open-archive').catch(() => {}) },
      })
    }, 8000)
    return () => clearTimeout(t)
  }, [board])
  return null
}

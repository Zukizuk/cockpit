// A file or link on the board, drawn in place. Expand for full screen; everything else is one click away.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, type NodeProps } from '@xyflow/react'
import { Bookmark, Brush, ChartColumn, Check, Pencil, ClipboardCopy, Code2, Copy, Download, ExternalLink, PenLine, FolderOpen, Globe, Maximize2, Pin, RefreshCw, Undo2, X } from 'lucide-react'
import { get, keepRead, openOutside, post, type ShownEntry, type ShownRead } from '../api'
import { ago, emit, onEvent } from '../lib'
import { editImage } from '../imageEdit'
import { copyImage, imageUrl } from '../lib/markup'
import { SIZES, useBoardActions, useBoardData, type CardNode } from '../board'
import { Viewer, basename, placeOf } from '../components/Viewer'
import { iconFor, kindLabel } from '../lib/kinds'
import { Skeleton } from '@/components/ui/skeleton'
import { CardShell, IconButton, type CardAction } from './CardShell'
import { TitleButton, TitleInput } from './NoteCard'
import { editorLabel } from '../api'
import { chartFromRows } from './ChartCard'
import { guessDelimiter, parseCsv } from '../components/Views'

/** Open, show-in-folder and copy for one item: used by the card and by the full-screen reader. */
export function useItemActions(read: ShownRead | null, reload: () => void, nodeId?: string) {
  const board = useBoardActions()
  const editor = useBoardData(d => d.prefs.editor)
  const tablesOn = useBoardData(d => d.prefs.extras.tables)
  const e = read?.entry
  const native = useCallback(
    async (how: 'default' | 'reveal' | 'editor' = 'default') => {
      if (!e) return
      if (e.kind === 'link') {
        board.openLink(e.url || '')
        return
      }
      try {
        await openOutside({ kind: 'shown', id: e.id, how })
        board.toast(how === 'editor' ? `${editorLabel(editor).replace('Open', 'Opening')}…` : how === 'reveal' ? 'Showing it in its folder…' : `Opening ${basename(e.path)}…`)
      } catch (err: any) {
        board.toast(err.message)
      }
    },
    [e, board, editor],
  )
  const readAgain = useCallback(async () => {
    if (!e) return
    board.toast('Reading the page again…')
    try {
      await post(`/api/shown/${e.id}/refresh`)
      reload()
      board.toast('Updated')
    } catch (err: any) {
      board.toast(err.message)
    }
  }, [e, board, reload])
  // drawn on (here or by Claude) or put back to the original: the picture again
  useEffect(() => onEvent('image-edited', (d: { id?: string }) => d.id && d.id === e?.id && reload()), [e?.id, reload])
  const backToOriginal = useCallback(async () => {
    if (!e) return
    try {
      await post(`/api/shown/${e.id}/original`)
      emit('image-edited', { id: e.id })
      board.toast('Back to the original')
    } catch (err: any) {
      board.toast(err.message)
    }
  }, [e, board])
  // the picture itself on the clipboard: paste it to Claude (its path, in Cockpit's own folder, is no use to it)
  const copyPicture = useCallback(() => {
    if (!e || !read) return
    copyImage(imageUrl(e.id, e.path, read.mtime)).then(
      () => board.toast('Picture copied. Paste it anywhere'),
      (err: any) => board.toast(err?.message || "Couldn't copy the picture"),
    )
  }, [e, read, board])
  // the picture kept as a file: in Downloads, named after the card (never over one there), with Show in folder
  const savePicture = useCallback(async () => {
    if (!e) return
    try {
      const r = await post<{ path: string }>(`/api/shown/${e.id}/save`, {})
      board.toast(`Saved to Downloads: ${r.path.split(/[\\/]/).pop()}`, { label: 'Show in folder', run: () => void openOutside({ kind: 'path', path: r.path, how: 'reveal' }).catch(() => {}) })
    } catch (err: any) {
      board.toast(err?.message || "Couldn't save the picture")
    }
  }, [e, board])
  // a CSV or an Excel sheet: its rows into a table beside it, and a chart of them (totals by a column whose values repeat)
  // (the sheet whose tab is open, not the one the workbook opened on)
  const openSheet = useRef<number | null>(null)
  const onSheet = useCallback((at: number) => void (openSheet.current = at), [])
  const sheet = read?.sheets?.[read.sheet ?? 0]
  const chartRows = e?.format === 'csv' && read?.text ? () => parseCsv(read.text!, guessDelimiter(read.text!, e.path), 20000).rows : e?.format === 'sheet' && sheet?.rows?.length ? () => sheet.rows! : null
  const chartThis = useCallback(async () => {
    if (!e || !chartRows) return
    const name = (e.title || basename(e.path)).replace(/\.(csv|tsv|xlsx?|xlsm|ods)$/i, '')
    try {
      if (e.format !== 'sheet') return void (await chartFromRows(board, !!tablesOn, nodeId, name, chartRows()))
      const at = openSheet.current ?? read?.sheet ?? 0
      // (only the first sheet's rows come with the workbook)
      const open = read?.sheets?.[at]?.rows ? read.sheets[at] : (await get<ShownRead>(`/api/shown/${e.id}?sheet=${at}`)).sheets?.[at]
      await chartFromRows(board, !!tablesOn, nodeId, (read?.sheets?.length ?? 0) > 1 && open ? `${name}, ${open.name}` : name, open?.rows ?? [], open?.total)
    } catch (err: any) {
      board.toast(err.message)
    }
  }, [e, read, sheet, board, tablesOn, nodeId]) // eslint-disable-line react-hooks/exhaustive-deps
  const textual = !!e && ['markdown', 'code', 'text', 'json', 'csv', 'diff', 'html', 'mermaid'].includes(e.format)
  const canCopyText = !!e && !!read?.text && (e.kind === 'content' || textual)
  const actions: CardAction[] = e
    ? [
        // an image: draw on it (arrows, boxes, text, blur, crop); and, once drawn on, back to how it was
        // on the card's strip too (draw, open): those are under More in its menu; the rest are in the menu itself
        { label: 'Chart this', icon: ChartColumn, run: chartThis, hidden: !chartRows },
        { label: 'Copy the picture', icon: ClipboardCopy, run: copyPicture, hidden: e.format !== 'image', more: true },
        { label: 'Save as a file', icon: Download, run: savePicture, hidden: e.format !== 'image', more: true },
        { label: 'Draw on it', icon: Brush, run: () => editImage(e.id), hidden: e.format !== 'image', more: true },
        { label: e.kind === 'link' ? 'Open in the browser' : 'Open in its own program', icon: ExternalLink, run: () => native('default'), more: e.kind !== 'content' },
        { label: 'Back to the original', icon: Undo2, run: backToOriginal, hidden: e.format !== 'image' || !e.original },
        { label: 'Show in folder', icon: FolderOpen, run: () => native('reveal'), hidden: e.kind === 'link', more: true },
        {
          label: editorLabel(editor),
          icon: editor === 'vscode' ? Code2 : PenLine,
          run: () => native('editor'),
          hidden: !textual || e.kind !== 'file' || editor === 'default',
          more: true,
        },
        { label: 'Read the page again', icon: RefreshCw, run: readAgain, hidden: e.kind !== 'link', more: true },
        // Later is a list of the same kept things: the card stays on the board either way
        {
          label: 'Keep on Later',
          icon: Bookmark,
          run: () => board.setLater(e.id, 'reading').then(() => (reload(), board.toast('On Later, under Reading'))),
          hidden: (e.kind !== 'link' && e.kind !== 'file') || (!!e.later && e.later !== 'done'),
          more: true,
        },
        { label: 'Done reading', icon: Check, run: () => board.setLater(e.id, 'done').then(() => (reload(), board.toast('Done, on Later'))), hidden: !e.later || e.later === 'done' },
        { label: 'Pin to Quick access', icon: Pin, run: () => board.pin(e.kind === 'link' ? { url: e.url, title: e.title } : { path: e.path, title: e.title }), hidden: e.kind !== 'link' && e.kind !== 'file', more: true },
        { label: e.kind === 'link' ? 'Copy link' : 'Copy path', icon: Copy, run: () => board.copy(e.kind === 'link' ? e.url || '' : e.path, e.kind === 'link' ? 'Link copied' : 'Path copied'), gap: true, hidden: e.kind === 'content', more: e.kind !== 'link' },
        // written content (a draft Claude made, a note kept): its words are what you came for
        { label: 'Copy the text', icon: Copy, run: () => board.copy(read?.text || '', 'Copied'), gap: e.kind === 'content', hidden: !canCopyText },
      ]
    : []
  return { native, readAgain, actions, canCopyText, copyPicture, onSheet }
}

export function ItemCard({ id, data, selected }: NodeProps<CardNode>) {
  const board = useBoardActions()
  const rf = useReactFlow<CardNode>()
  const [read, setRead] = useState<ShownRead | null>(null)
  const [error, setError] = useState('')
  // its name on the board (a pasted picture's, a file's, a page's): renamed as a table's is, by a click on the title of
  // the selected card, F2, or the menu. The file itself keeps its name.
  const [naming, setNaming] = useState(false)
  useEffect(() => onEvent('note-rename', (d: { id?: string }) => d.id === id && setNaming(true)), [id])
  const version = useBoardData(d => d.versions[data.ref])
  // its name from the board's list while its contents are still being read (a Word file can take a few seconds)
  const listedTitle = useBoardData(d => d.items.find(x => x.id === data.ref)?.title)
  const lastVersion = useRef<number | undefined>(undefined)

  const load = useCallback(async () => {
    try {
      const r = await get<ShownRead>(`/api/shown/${data.ref}`)
      keepRead(data.ref, r)
      setRead(r)
      setError('')
      if (!r.entry.seen) post(`/api/shown/${data.ref}`, { seen: true }).catch(() => {})
    } catch (e: any) {
      setError(e.message)
    }
  }, [data.ref])

  useEffect(() => {
    load()
  }, [load])

  // its page rewritten in place by Claude (the server says which): drawn again now, not at the next check for changes
  useEffect(() => onEvent('shown-renamed', (d: { id?: string }) => d?.id === data.ref && void load()), [data.ref, load])
  useEffect(() => onEvent('page-rewritten', (d: { id?: string }) => d?.id === data.ref && void load()), [data.ref, load])

  // the file changed on disk: draw it again
  useEffect(() => {
    if (version === undefined) return
    if (lastVersion.current !== undefined && lastVersion.current !== version) load()
    lastVersion.current = version
  }, [version, load])

  // An image or video card takes the picture's shape, so a wide screenshot isn't a strip in a tall empty card; an audio
  // card is as tall as its player. Only while the card still has the size it was put on the board with: once it has
  // been resized by hand, that size stays.
  const fitTo = useCallback(
    (box: HTMLElement | null, natW: number, natH: number, { min = true } = {}) => {
      const node = rf.getNode(id)
      if (!node || !box || !natW || !natH) return
      const w = node.width ?? node.measured?.width ?? 0
      const h = node.height ?? node.measured?.height ?? 0
      if (w !== SIZES.item.w || h !== SIZES.item.h) return
      const chromeW = w - box.clientWidth
      const chromeH = h - box.clientHeight
      const scale = Math.min(1, 880 / natW, 640 / natH)
      const width = Math.round(Math.max(320, natW * scale) + chromeW)
      const height = Math.round((min ? Math.max(160, natH * scale) : natH * scale) + chromeH)
      if (width === w && height === h) return
      // keep the card's centre where it was
      rf.updateNode(id, { width, height, position: { x: node.position.x + (w - width) / 2, y: node.position.y + (h - height) / 2 } })
      board.persist()
    },
    [rf, id, board],
  )
  const fitImage = useCallback((img: HTMLImageElement) => fitTo(img.closest('.image-view'), img.naturalWidth, img.naturalHeight), [fitTo])
  const fitMedia = useCallback(
    (el: HTMLVideoElement | HTMLAudioElement) => {
      const box = el.closest('.media-view') as HTMLElement | null
      if (el instanceof HTMLVideoElement) fitTo(box, el.videoWidth, el.videoHeight)
      // (audio: its player's own height, and a width a player reads well at)
      else fitTo(box, 420, el.getBoundingClientRect().height || 54, { min: false })
    },
    [fitTo],
  )

  const { native, readAgain, actions, canCopyText, copyPicture, onSheet } = useItemActions(read, load, id)
  const e = read?.entry
  // The viewer is drawn again only when the item changes. Every card follows the board's shared state (a toast, a
  // note saved elsewhere, a list refreshed), and a long document or a wide sheet is slow to draw for nothing.
  const latest = useRef({ native, readAgain, fitImage, fitMedia, full: () => board.expand({ type: 'item', ref: data.ref }), near: (n: ShownEntry) => board.addCard('item', n.id, { near: id }) })
  latest.current = { native, readAgain, fitImage, fitMedia, full: () => board.expand({ type: 'item', ref: data.ref }), near: (n: ShownEntry) => board.addCard('item', n.id, { near: id }) }
  // (as text: a card hears only when its own marks change)
  const marksKey = useBoardData(d => JSON.stringify(d.items.find(x => x.id === data.ref)?.marks ?? null))
  const marks = useMemo(() => (JSON.parse(marksKey) as ShownEntry['marks'] | null) ?? undefined, [marksKey])
  const viewer = useMemo(
    () =>
      read && (
        <Viewer
          read={read}
          compact
          marks={marks}
          onSheet={onSheet}
          onOpenNative={() => latest.current.native('default')}
          onOpenPath={n => latest.current.near(n)}
          onReadAgain={() => latest.current.readAgain()}
          onImageLoad={img => latest.current.fitImage(img)}
          onMediaLoad={el => latest.current.fitMedia(el)}
          onFullScreen={() => latest.current.full()}
        />
      ),
    [read, marksKey], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const all: CardAction[] = [
    { label: 'Open full screen', icon: Maximize2, run: () => board.expand({ type: 'item', ref: data.ref }), more: true },
    // (once the menu has closed: it would take the focus back from the title box)
    ...(e ? [{ label: 'Rename', icon: Pencil, run: () => window.setTimeout(() => setNaming(true), 60) }] : []),
    // written content has its Copy button on the strip
    ...actions.map(a => (e?.kind === 'content' && a.label === 'Copy the text' ? { ...a, hidden: true } : a)),
    { label: 'Remove from board', icon: X, run: () => board.removeCard(id), gap: true },
  ]
  const sub = e ? [kindLabel(e), e.kind === 'link' ? e.siteName : e.kind === 'file' ? placeOf(e.path) : e.from, ago(e.shownAt || e.createdAt)].filter(Boolean).join(' · ') : ''

  return (
    <CardShell
      selected={!!selected}
      pulse={data.pulse}
      born={data.born}
      icon={e ? iconFor(e) : Globe}
      title={
        !e ? (
          error ? 'Not found' : listedTitle || 'Loading…'
        ) : naming ? (
          <TitleInput
            value={e.title}
            onDone={v => {
              setNaming(false)
              if (v !== null && v.trim() && v.trim() !== e.title) void board.renameItem(e.id, v.trim()).then(load)
            }}
          />
        ) : (
          <TitleButton title={e.title} empty="Untitled file" always onName={() => setNaming(true)} />
        )
      }
      subtitle={sub}
      actions={all}
      onExpand={() => board.expand({ type: 'item', ref: data.ref })}
      quick={
        e && (
          <>
            {e.kind === 'content' && canCopyText ? (
              <IconButton icon={Copy} label="Copy the text" onClick={() => board.copy(read?.text || '', 'Copied')} />
            ) : (
              <IconButton icon={ExternalLink} label={e.kind === 'link' ? 'Open in the browser' : 'Open in its own program'} onClick={() => native('default')} />
            )}
            {e.format === 'image' && <IconButton icon={ClipboardCopy} label="Copy the picture" onClick={copyPicture} />}
            {e.format === 'image' && <IconButton icon={Brush} label="Draw on it" onClick={() => editImage(e.id)} />}
            <IconButton icon={Maximize2} label="Open full screen" onClick={() => board.expand({ type: 'item', ref: data.ref })} />
          </>
        )
      }
      bodyClassName={e && ['pdf', 'html', 'image', 'sheet', 'csv'].includes(e.format) ? 'flush' : undefined}
    >
      {error ? (
        <p className="text-[13px] text-muted-foreground">{error}</p>
      ) : !read ? (
        <div className="grid gap-2.5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      ) : (
        viewer
      )}
    </CardShell>
  )
}

import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import { closeSurface, openSurface, updateSurface, type Surface } from './layers'

/** A surface on the overlay stack (layers.ts) while `open`: it goes on when it opens and comes off when it closes. */
export function useSurface(id: string | null | undefined, open: boolean, s: Omit<Surface, 'id'>) {
  const now = useRef(s)
  now.current = s
  const esc = typeof s.esc === 'function' ? () => (now.current.esc as () => void)() : s.esc
  useEffect(() => {
    if (!open || !id) return
    openSurface({ id, layer: now.current.layer, keys: now.current.keys, modal: now.current.modal, esc, el: () => now.current.el?.() ?? null })
    return () => closeSurface(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, open])
  // what it says about itself can change while it's open (a tour set aside by full screen stops taking the keys)
  useLayoutEffect(() => {
    if (open && id) updateSurface(id, { layer: s.layer, keys: s.keys, modal: s.modal, esc })
  })
}

/** Put inside a Radix dialog, menu or popover's content: it's on the stack while it's shown, and closes on Esc itself. */
export function OnStack({ layer, keys = true }: { layer: Surface['layer']; keys?: boolean }) {
  const id = useId()
  useSurface(id, true, { layer, keys, esc: 'own' })
  return null
}

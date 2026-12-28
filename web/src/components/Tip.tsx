// Hover text for a button, an icon or a mark: the app's own tooltip (shadcn), never the browser's title= box, so it
// looks like the rest of Cockpit and shows after the same short wait everywhere. The element keeps its aria-label for
// screen readers; this only adds what shows on hover and keyboard focus.
import { forwardRef } from 'react'
import type { HTMLAttributes, ReactElement, ReactNode } from 'react'
import { Slot } from 'radix-ui'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

type Side = 'top' | 'right' | 'bottom' | 'left'

/** Wraps one element (it must take a ref and pass on its props: a DOM element or a forwardRef component) with hover
 *  text. No label: the element as it is. It also passes on the props and ref a parent gives it, so it can sit between
 *  an asChild trigger (a menu, a popover) and its button. */
export const Tip = forwardRef<HTMLButtonElement, { label?: ReactNode; side?: Side; children: ReactElement } & HTMLAttributes<HTMLButtonElement>>(
  function Tip({ label, side, children, ...rest }, ref) {
    if (label === undefined || label === null || label === '' || label === false) {
      return <Slot.Root ref={ref} {...rest}>{children}</Slot.Root>
    }
    return (
      <Tooltip>
        <TooltipTrigger asChild ref={ref} {...rest}>{children}</TooltipTrigger>
        <TooltipContent side={side} className="max-w-[320px] [overflow-wrap:anywhere]">
          {label}
        </TooltipContent>
      </Tooltip>
    )
  },
)

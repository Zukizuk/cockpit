"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { topSurface } from "@/layers"
import { Tooltip as TooltipPrimitive } from "radix-ui"

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  const tip = React.useRef<HTMLDivElement>(null)
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-[80] w-fit origin-(--radix-tooltip-content-transform-origin) animate-in rounded-md bg-foreground px-3 py-1.5 text-xs text-balance text-background fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          className
        )}
        {...props}
        ref={tip}
        // a tooltip over an open menu, comments or a panel (its button's, or one in it, like a board's star) took the
        // Escape meant for that, which stayed open: the tooltip goes, and the Escape is passed on
        onEscapeKeyDown={e => {
          props.onEscapeKeyDown?.(e)
          // (only the one pressed: fading, the tooltip had each one passed on back again, about 25 times for one press, and
          // they closed whatever came next, full screen or a box just opened to type in)
          if (!e.isTrusted) return
          const menu = document.querySelector<HTMLElement>('[role=menu][data-state=open]')
          const under = topSurface(s => !!s.esc)?.order
          if (!menu && under === undefined) return
          const el = tip.current
          // (gone at once: while it's there, the Escape is its own. One fading already goes by itself)
          if (el && el.dataset.state !== 'closed') el.style.animation = 'none'
          const pass = (tries: number) =>
            void setTimeout(() => {
              if (el?.isConnected && tries) return pass(tries - 1)
              // (what it was meant for has closed meanwhile, a menu just chosen from: nothing else is closed for it, nor
              // the same thing opened again, a tour ended and offered anew: `order` is each opening's own)
              if (menu ? menu.dataset.state !== 'open' : topSurface(s => !!s.esc)?.order !== under) return
              // (let go too: React Flow takes a key it only sees go down for held, and Delete did nothing from then on)
              for (const type of ['keydown', 'keyup']) (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { key: 'Escape', bubbles: true }))
            })
          pass(40)
        }}
      >
        {children}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }

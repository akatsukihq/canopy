"use client";

import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";

import { cn } from "../lib/utils.ts";

function TooltipProvider({ delayDuration = 300, ...props }: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} {...props} />;
}

function Tooltip(props: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

function TooltipTrigger(props: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  sideOffset = 6,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-[110] origin-[var(--radix-tooltip-content-transform-origin)] rounded-sm bg-surface-ink px-2.5 py-1.5 font-sans text-xs font-semibold text-on-ink shadow-[0_4px_12px_#0000000f] data-[state=delayed-open]:animate-[canopy-pop-in_var(--duration-micro)_var(--ease-out)] data-[state=instant-open]:animate-none data-[state=closed]:animate-[canopy-pop-out_100ms_var(--ease-out)]",
          className,
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="h-1 w-2 fill-surface-ink" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };

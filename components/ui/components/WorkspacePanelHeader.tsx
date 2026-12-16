import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "../lib/utils.ts";

/** Shared single-row toolbar for adjacent workspace panels. Put help in the panel body. */
export function WorkspacePanelHeader({
  actions,
  children,
  className,
  meta,
  ...props
}: HTMLAttributes<HTMLElement> & {
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header
      {...props}
      className={cn(
        "@container flex min-h-[44px] min-w-0 shrink-0 items-center gap-2 border-b border-border px-3 py-1.5 sm:h-[51px] sm:gap-3 sm:px-4 sm:py-0",
        className,
      )}
      data-slot="workspace-header"
    >
      <div className="min-w-0 flex-1">{children}</div>
      {meta != null ? <div className="min-w-0 truncate text-right text-xs text-muted-foreground">{meta}</div> : null}
      {actions ? (
        <div className="ml-auto flex min-w-0 max-w-full items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {actions}
        </div>
      ) : null}
    </header>
  );
}

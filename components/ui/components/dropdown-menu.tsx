"use client";

import type { ComponentProps } from "react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { ChevronRight } from "lucide-react";
import { cn } from "../lib/utils.ts";

export const DropdownMenu = DropdownMenuPrimitive.Root;
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
export const DropdownMenuSub = DropdownMenuPrimitive.Sub;

const contentClasses =
  "group/dropdown-menu z-50 min-w-32 max-h-[var(--radix-dropdown-menu-content-available-height)] origin-[var(--radix-dropdown-menu-content-transform-origin)] overflow-y-auto rounded-xl border border-input bg-popover p-1.5 text-popover-foreground shadow-md data-[size=sm]:rounded-lg data-[size=sm]:p-1 data-[state=open]:animate-[canopy-pop-in_var(--duration-ui)_var(--ease-out)] data-[state=closed]:animate-[canopy-pop-out_var(--duration-ui-exit)_var(--ease-out)]";
const itemClasses =
  "relative flex min-h-9 cursor-default items-center gap-2 rounded-lg px-3 text-sm outline-none select-none transition-colors duration-100 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 max-md:min-h-11 [@media(pointer:coarse)]:min-h-11 group-data-[size=sm]/dropdown-menu:px-2.5 group-data-[size=sm]/dropdown-menu:text-[13px] group-data-[size=sm]/dropdown-menu:[&_svg]:size-3.5 md:group-data-[size=sm]/dropdown-menu:min-h-8 [@media(pointer:coarse)]:group-data-[size=sm]/dropdown-menu:min-h-11";

export function DropdownMenuContent({
  className,
  sideOffset = 4,
  size = "default",
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Content> & { size?: "default" | "sm" | "md" }) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        data-size={size}
        sideOffset={sideOffset}
        className={cn(contentClasses, className)}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}
export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof DropdownMenuPrimitive.Item>) {
  return (
    <DropdownMenuPrimitive.Item data-slot="dropdown-menu-item" className={cn(itemClasses, className)} {...props} />
  );
}
export function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("my-1 h-px bg-border", className)}
      {...props}
    />
  );
}
export function DropdownMenuSubTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.SubTrigger>) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      className={cn(
        itemClasses,
        "group/sub-trigger data-[state=open]:bg-accent data-[state=open]:text-accent-foreground",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight
        className="ml-auto transition-transform duration-[var(--duration-micro)] ease-[var(--ease-out)] group-data-[state=open]/sub-trigger:translate-x-0.5"
        aria-hidden="true"
      />
    </DropdownMenuPrimitive.SubTrigger>
  );
}
export function DropdownMenuSubContent({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.SubContent
        data-slot="dropdown-menu-sub-content"
        className={cn(contentClasses, className)}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { ClipboardPaste, Copy, Download, LoaderCircle, Upload } from "lucide-react";

import { cn } from "../lib/utils.ts";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap font-sans font-semibold outline-none transition-[transform,background-color,border-color,color,box-shadow] duration-[var(--duration-micro)] ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/15 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-[#0052CC] active:bg-[#003D99]",
        strong: "bg-surface-ink text-white hover:bg-[#25272B]",
        destructive: "bg-destructive text-destructive-foreground hover:bg-[#C51F1F] focus-visible:ring-destructive",
        outline: "border border-input bg-card text-foreground",
        secondary: "border border-input bg-card text-foreground",
        ghost: "bg-transparent text-foreground",
        "card-action":
          "bg-transparent text-foreground hover:bg-accent hover:text-accent-foreground hover:[&_svg]:text-current active:bg-accent active:text-accent-foreground active:[&_svg]:text-current aria-pressed:bg-accent aria-pressed:text-accent-foreground aria-pressed:[&_svg]:text-current focus-visible:ring-inset focus-visible:ring-offset-0",
        "input-icon":
          "bg-transparent text-muted-foreground focus-visible:ring-inset focus-visible:ring-primary/30 focus-visible:ring-offset-0 disabled:bg-transparent",
        "danger-subtle": "border border-destructive/30 bg-destructive/5 text-destructive hover:bg-destructive/10",
        link: "text-primary underline-offset-4 hover:underline disabled:bg-transparent",
      },
      size: {
        default: "h-9 gap-[7px] rounded-lg px-3 text-[13px] [&_svg:not([class*='size-'])]:size-[15px]",
        xs: "h-7 gap-1 rounded-lg px-2 text-[11px] [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-lg px-2.5 text-[11px] [&_svg:not([class*='size-'])]:size-3.5",
        md: "h-11 gap-2 rounded-lg px-4 text-[15px] [&_svg:not([class*='size-'])]:size-[18px]",
        lg: "h-12 gap-2 rounded-lg px-[18px] text-[15px] [&_svg:not([class*='size-'])]:size-[18px]",
        icon: "size-9 rounded-lg [&_svg:not([class*='size-'])]:size-[15px]",
        "icon-xs": "size-7 rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 rounded-lg [&_svg:not([class*='size-'])]:size-3.5",
        "icon-md": "size-11 rounded-lg [&_svg:not([class*='size-'])]:size-[18px]",
        "icon-lg": "size-12 rounded-lg [&_svg:not([class*='size-'])]:size-[18px]",
      },
    },
    compoundVariants: [
      {
        variant: ["default", "strong", "destructive", "outline", "secondary", "ghost", "input-icon", "danger-subtle"],
        className: "active:scale-[0.97] motion-reduce:active:scale-100",
      },
      {
        variant: ["outline", "secondary"],
        className:
          "hover:border-primary/35 active:border-primary/35 aria-pressed:border-primary/35 data-[state=on]:border-primary/35 data-[state=open]:border-primary/35",
      },
      {
        variant: ["outline", "secondary", "ghost", "input-icon"],
        className:
          "hover:bg-accent hover:text-accent-foreground hover:[&_svg]:text-current active:bg-accent active:text-accent-foreground active:[&_svg]:text-current aria-pressed:bg-accent aria-pressed:text-accent-foreground aria-pressed:[&_svg]:text-current data-[state=on]:bg-accent data-[state=on]:text-accent-foreground data-[state=on]:[&_svg]:text-current data-[state=open]:bg-accent data-[state=open]:text-accent-foreground data-[state=open]:[&_svg]:text-current",
      },
      { variant: "card-action", className: "rounded-none" },
      {
        variant: "ghost",
        size: "default",
        className: "text-primary",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  loading = false,
  disabled,
  children,
  type,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    loading?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(
        buttonVariants({ variant, size, className }),
        loading && "[&>svg:not([data-slot=button-spinner])]:hidden",
      )}
      type={asChild ? type : (type ?? "button")}
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || props["aria-busy"]}
      aria-disabled={asChild && (disabled || loading) ? true : props["aria-disabled"]}
      inert={asChild && (disabled || loading) ? true : props.inert}
    >
      {loading && <LoaderCircle aria-hidden="true" data-slot="button-spinner" className="animate-spin" />}
      <Slot.Slottable>{children}</Slot.Slottable>
    </Comp>
  );
}

const TOOL_ACTIONS = {
  paste: { icon: ClipboardPaste, label: "Paste" },
  upload: { icon: Upload, label: "Upload" },
  copy: { icon: Copy, label: "Copy" },
  download: { icon: Download, label: "Download" },
} as const;

/** Shared tool intake and output actions; keep labels specific to the artifact. */
function ToolActionButton({
  action,
  children,
  className,
  icon,
  iconOnly = false,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "asChild" | "size" | "variant"> & {
  action: keyof typeof TOOL_ACTIONS;
  icon?: React.ReactNode;
  iconOnly?: boolean;
}) {
  const Icon = TOOL_ACTIONS[action].icon;
  const label = children ?? TOOL_ACTIONS[action].label;

  return (
    <Button
      {...props}
      className={cn("disabled:bg-transparent", iconOnly && "text-muted-foreground", className)}
      size={iconOnly ? "icon-xs" : "xs"}
      variant="ghost"
    >
      {icon ?? <Icon aria-hidden="true" />}
      <span className={iconOnly ? "sr-only" : undefined}>{label}</span>
    </Button>
  );
}

export { Button, buttonVariants, ToolActionButton };

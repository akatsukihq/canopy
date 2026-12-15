"use client";

import { ChevronDown, LoaderCircle, Play, Zap } from "lucide-react";
import { useId, useState } from "react";

import {
  Button,
  Popover,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";

export interface RunSplitButtonProps {
  readonly autoRun: boolean;
  readonly disabled?: boolean;
  readonly running?: boolean;
  readonly onAutoRunChange: (next: boolean) => void;
  readonly onRun: () => void;
  readonly runLabel?: string;
  readonly shortcutHint?: string;
}

export function RunSplitButton({
  autoRun,
  disabled = false,
  running = false,
  onAutoRunChange,
  onRun,
  runLabel = "Run",
  shortcutHint = "⌘↵",
}: RunSplitButtonProps) {
  const [open, setOpen] = useState(false);
  const [triggerTipOpen, setTriggerTipOpen] = useState(false);
  const switchId = useId();
  const captionId = useId();

  const isRunDisabled = disabled || running;
  const shortcut = shortcutHint?.trim();
  const baseTooltip = shortcut ? `Run now (${shortcut})` : "Run now";
  const runTooltip = autoRun ? `${baseTooltip} · Auto-run is on` : baseTooltip;

  return (
    <TooltipProvider>
      <div aria-label={runLabel} className="inline-flex shrink-0 items-center" role="group">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex" tabIndex={isRunDisabled ? 0 : undefined}>
              <Button
                aria-busy={running || undefined}
                className="!h-8 !min-h-8 rounded-md rounded-r-none pr-2.5 active:scale-100 focus-visible:relative focus-visible:z-10"
                disabled={isRunDisabled}
                onClick={onRun}
                size="xs"
                type="button"
                variant="default"
              >
                {running ? (
                  <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
                ) : autoRun ? (
                  <Zap aria-hidden="true" className="size-3.5" />
                ) : (
                  <Play aria-hidden="true" className="size-3.5" />
                )}
                <span>{runLabel}</span>
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{runTooltip}</TooltipContent>
        </Tooltip>

        <Popover.Root onOpenChange={setOpen} open={open}>
          <Tooltip onOpenChange={setTriggerTipOpen} open={!open && triggerTipOpen}>
            <TooltipTrigger asChild>
              <Popover.Trigger asChild>
                <Button
                  aria-label="Run options"
                  className="!h-8 !min-h-8 rounded-md rounded-l-none border-l border-primary-foreground/25 !px-1.5 active:scale-100 focus-visible:relative focus-visible:z-10"
                  size="xs"
                  type="button"
                  variant="default"
                >
                  <ChevronDown
                    aria-hidden="true"
                    className={cn("size-3.5 transition-transform duration-150", open && "rotate-180")}
                  />
                </Button>
              </Popover.Trigger>
            </TooltipTrigger>
            <TooltipContent>Run options</TooltipContent>
          </Tooltip>

          <Popover.Portal>
            <Popover.Content
              align="end"
              className="z-50 w-60 rounded-lg border border-border bg-card p-3 text-card-foreground shadow-md outline-none"
              sideOffset={6}
            >
              <div className="flex items-start justify-between gap-3">
                <label className="min-w-0 flex-1 cursor-pointer select-none" htmlFor={switchId}>
                  <span className="block text-xs font-semibold leading-tight text-foreground">Auto-run on edit</span>
                  <span className="mt-1 block text-[11px] leading-snug text-muted-foreground" id={captionId}>
                    Re-renders preview automatically as you edit
                  </span>
                </label>
                <Switch
                  aria-describedby={captionId}
                  checked={autoRun}
                  className="mt-0.5"
                  id={switchId}
                  onCheckedChange={onAutoRunChange}
                  size="xs"
                />
              </div>

              <div className="my-2.5 h-px bg-border" role="separator" />

              <Button
                className="h-8 w-full justify-between rounded-md px-2 text-xs font-medium text-foreground"
                disabled={isRunDisabled}
                onClick={() => {
                  setOpen(false);
                  onRun();
                }}
                size="xs"
                type="button"
                variant="ghost"
              >
                <span className="inline-flex items-center gap-1.5">
                  {running ? (
                    <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin text-primary" />
                  ) : (
                    <Play aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  )}
                  <span>Run now</span>
                </span>
                {shortcut ? (
                  <kbd
                    aria-hidden="true"
                    className="rounded border border-border bg-muted px-1.5 py-0.5 font-caption text-[10px] leading-none font-semibold text-muted-foreground"
                  >
                    {shortcut}
                  </kbd>
                ) : null}
              </Button>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </TooltipProvider>
  );
}

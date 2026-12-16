"use client";

import { Focus, LayoutGrid, Map as MapIcon, Maximize2, Minimize2, Minus, Plus } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect } from "react";

import { Button, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/index.tsx";

/**
 * Shared light canvas style tokens matching the ER diagram canvas.
 * Keeps ReactFlow / SVG dot-grid canvases crisp light even when OS prefers dark mode.
 */
export const LIGHT_CANVAS_STYLE = {
  colorScheme: "light",
  backgroundColor: "#fcfcfd",
  "--xy-background-color": "#fcfcfd",
} as CSSProperties;

export const LIGHT_CANVAS_DOT_GRID = {
  bgColor: "#fcfcfd",
  color: "#cbd5e1",
  gap: 20,
  size: 1.25,
} as const;

export const LIGHT_MINIMAP_PROPS = {
  bgColor: "rgba(241, 245, 249, 0.88)",
  className: "!rounded-lg !border !border-slate-300/80 !shadow-none backdrop-blur-xs",
  maskColor: "rgba(15, 23, 42, 0.12)",
  maskStrokeColor: "#2563eb",
  maskStrokeWidth: 1.5,
  style: { width: 140, height: 92 },
} as const;

export function CanvasHudDivider() {
  return <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />;
}

export interface CanvasHudButtonProps {
  readonly active?: boolean;
  readonly ariaLabel?: string;
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly tooltip: string;
}

export function CanvasHudButton({
  active = false,
  ariaLabel,
  children,
  disabled = false,
  onClick,
  tooltip,
}: CanvasHudButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={ariaLabel}
          aria-pressed={active ? true : undefined}
          className={`h-7 rounded-md px-2.5 text-[11px] ${active ? "bg-accent text-primary" : ""}`}
          disabled={disabled}
          onClick={onClick}
          size="xs"
          type="button"
          variant="ghost"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

export interface CanvasTopBarProps {
  /** Summary chip content shown in the floating pill at top-left. */
  readonly summary?: ReactNode;
  /** Optional custom controls rendered on the left side (e.g. floating search input alongside summary). */
  readonly leftSlot?: ReactNode;
  /** Fullscreen state and handler; pressing Escape exits fullscreen automatically. */
  readonly fullscreen?: boolean;
  readonly onFullscreenChange?: (next: boolean) => void;
  readonly fullscreenLabel?: string;
}

/**
 * Floating top overlay for interactive canvases (ER diagram pattern):
 * summary chip / left slot on top-left + fullscreen toggle on top-right.
 */
export function CanvasTopBar({
  summary,
  leftSlot,
  fullscreen = false,
  onFullscreenChange,
  fullscreenLabel = "Fullscreen diagram",
}: CanvasTopBarProps) {
  useEffect(() => {
    if (!fullscreen || !onFullscreenChange) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onFullscreenChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen, onFullscreenChange]);

  return (
    <div className="pointer-events-none absolute top-3 right-3 left-3 z-10 flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {leftSlot}
        {summary ? (
          <div className="pointer-events-auto flex shrink-0 items-center gap-2 rounded-md border border-border bg-card/95 px-2.5 py-1 text-[11px] whitespace-nowrap text-muted-foreground shadow-xs backdrop-blur-xs">
            {summary}
          </div>
        ) : null}
      </div>

      {onFullscreenChange ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={fullscreen ? "Exit fullscreen" : fullscreenLabel}
                aria-pressed={fullscreen}
                className="pointer-events-auto size-8 shrink-0 rounded-md border-border bg-card/95 text-muted-foreground shadow-xs backdrop-blur-xs hover:text-foreground"
                onClick={() => onFullscreenChange(!fullscreen)}
                size="icon-sm"
                type="button"
                variant="outline"
              >
                {fullscreen ? (
                  <Minimize2 aria-hidden="true" className="size-3.5" />
                ) : (
                  <Maximize2 aria-hidden="true" className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{fullscreen ? "Exit fullscreen (Esc)" : fullscreenLabel}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : null}
    </div>
  );
}

export interface CanvasBottomHudProps {
  /** Current scale factor where 1 === 100%. */
  readonly zoom: number;
  readonly onZoomOut: () => void;
  readonly onZoomIn: () => void;
  readonly onFitView: () => void;
  readonly fitViewTooltip?: string;
  readonly onAutoLayout?: () => void;
  readonly autoLayoutTooltip?: string;
  readonly minimap?: {
    readonly active: boolean;
    readonly onToggle: () => void;
  };
  /** Optional extra action buttons rendered after a divider (e.g. Infer *_id). */
  readonly extraActions?: ReactNode;
  readonly disabled?: boolean;
}

/**
 * Centered floating bottom canvas HUD matching SQLite Explorer's ER diagram:
 * [-] 100% [+] | Fit View | optional Auto-layout | optional Minimap | optional extraActions.
 */
export function CanvasBottomHud({
  zoom,
  onZoomOut,
  onZoomIn,
  onFitView,
  fitViewTooltip = "Fit into view",
  onAutoLayout,
  autoLayoutTooltip = "Reset to clean layered layout",
  minimap,
  extraActions,
  disabled = false,
}: CanvasBottomHudProps) {
  return (
    <TooltipProvider>
      <div
        aria-label="Canvas controls"
        className="absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-card/95 p-1 shadow-md backdrop-blur-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-1"
        role="toolbar"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label="Zoom out"
              className="size-7 rounded-md"
              disabled={disabled}
              onClick={onZoomOut}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <Minus aria-hidden="true" className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Zoom out</TooltipContent>
        </Tooltip>

        <span className="min-w-11 text-center font-mono text-[11px] tabular-nums text-foreground">
          {`${Math.round(zoom * 100)}%`}
        </span>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label="Zoom in"
              className="size-7 rounded-md"
              disabled={disabled}
              onClick={onZoomIn}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <Plus aria-hidden="true" className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Zoom in</TooltipContent>
        </Tooltip>

        <CanvasHudDivider />

        <CanvasHudButton disabled={disabled} onClick={onFitView} tooltip={fitViewTooltip}>
          <Focus aria-hidden="true" className="size-3.5 sm:size-3" />
          <span className="max-sm:sr-only">Fit View</span>
        </CanvasHudButton>

        {onAutoLayout ? (
          <CanvasHudButton disabled={disabled} onClick={onAutoLayout} tooltip={autoLayoutTooltip}>
            <LayoutGrid aria-hidden="true" className="size-3.5 sm:size-3" />
            <span className="max-sm:sr-only">Auto-layout</span>
          </CanvasHudButton>
        ) : null}

        {minimap ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-pressed={minimap.active}
                className={`h-7 rounded-md px-2 text-[11px] sm:px-2.5 ${minimap.active ? "bg-accent text-primary" : ""}`}
                disabled={disabled}
                onClick={minimap.onToggle}
                size="xs"
                type="button"
                variant="ghost"
              >
                <MapIcon aria-hidden="true" className="size-3.5 sm:size-3" />
                <span className="max-sm:sr-only">Minimap</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{minimap.active ? "Hide minimap" : "Show minimap"}</TooltipContent>
          </Tooltip>
        ) : null}

        {extraActions ? (
          <>
            <CanvasHudDivider />
            {extraActions}
          </>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

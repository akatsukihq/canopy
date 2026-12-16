"use client";

import {
  Button,
  Overline,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { computeRulerTicks, formatTimecode } from "@/lib/tool-framework/media/timeline";
import { Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { MIN_CUT_SPAN_SEC, type CutRegion } from "./audioPlan";

export interface CutRangeTimelineProps {
  readonly duration: number;
  readonly currentTime: number;
  readonly cuts: readonly CutRegion[];
  readonly selectedCutId: string | null;
  readonly disabled?: boolean;
  readonly onSeek: (timeSec: number) => void;
  readonly onSelectCut: (id: string) => void;
  readonly onUpdateCut: (id: string, start: number, end: number, commit: boolean) => void;
  readonly onToggleCut: (id: string, enabled: boolean) => void;
  readonly onDeleteCut: (id: string) => void;
  readonly onClearCuts: () => void;
  readonly className?: string;
}

const HANDLE_WIDTH_PX = 14; // matches Tailwind w-3.5 (0.875rem)
const NARROW_CUT_THRESHOLD_PX = HANDLE_WIDTH_PX * 2; // 28px

type DragMode =
  | { readonly kind: "playhead" }
  | {
      readonly kind: "start";
      readonly cutId: string;
      readonly fixedEnd: number;
      readonly lastStart: number;
      readonly changed: boolean;
    }
  | {
      readonly kind: "end";
      readonly cutId: string;
      readonly fixedStart: number;
      readonly lastEnd: number;
      readonly changed: boolean;
    }
  | {
      readonly kind: "window";
      readonly cutId: string;
      readonly originStart: number;
      readonly originEnd: number;
      readonly anchorSeconds: number;
      readonly lastStart: number;
      readonly lastEnd: number;
      readonly changed: boolean;
    };

export function CutRangeTimeline({
  duration,
  currentTime,
  cuts,
  selectedCutId,
  disabled = false,
  onSeek,
  onSelectCut,
  onUpdateCut,
  onToggleCut,
  onDeleteCut,
  onClearCuts,
  className,
}: CutRangeTimelineProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragMode | null>(null);
  const [trackWidthPx, setTrackWidthPx] = useState(0);

  const rulerTicks = useMemo(() => computeRulerTicks(duration, 8), [duration]);

  const hasCuts = cuts.length > 0;
  const activeCutCount = cuts.filter((c) => c.enabled).length;
  const activeCutIndex =
    cuts.length === 0
      ? -1
      : Math.max(
          0,
          cuts.findIndex((c) => c.id === selectedCutId),
        );
  const activeCut = activeCutIndex >= 0 ? cuts[activeCutIndex] : null;

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth || Math.floor(el.getBoundingClientRect().width);
      if (width > 0) setTrackWidthPx(width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasCuts]);

  if (cuts.length === 0) {
    return (
      <div
        className={cn("flex min-h-10 shrink-0 items-center border-t border-border/70 bg-card px-4 py-1.5", className)}
        data-slot="cut-regions-list"
      >
        <span className="truncate text-xs text-muted-foreground">
          No cut regions yet — drag on the waveform or click + Mark Cut / Silences
        </span>
      </div>
    );
  }

  const safeDuration = duration > 0 ? duration : 0;
  const progressRatio = safeDuration > 0 ? Math.max(0, Math.min(1, currentTime / safeDuration)) : 0;
  const activeRangeRatio =
    activeCut && safeDuration > 0
      ? {
          start: Math.max(0, Math.min(1, activeCut.start / safeDuration)),
          end: Math.max(0, Math.min(1, activeCut.end / safeDuration)),
        }
      : null;

  const secondsFromClientX = (clientX: number): number => {
    const track = trackRef.current;
    if (!track || safeDuration <= 0) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * safeDuration;
  };

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, mode: DragMode) => {
    if (disabled || safeDuration <= 0 || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events may not have an active pointerId to capture.
    }
    dragRef.current = mode;
    if (mode.kind === "playhead") {
      onSeek(secondsFromClientX(event.clientX));
    }
  };

  const handleTrackPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const activeDrag = dragRef.current;
    if (!activeDrag || safeDuration <= 0) return;
    event.stopPropagation();
    const pointerSeconds = secondsFromClientX(event.clientX);

    if (activeDrag.kind === "playhead") {
      onSeek(pointerSeconds);
      return;
    }

    if (activeDrag.kind === "start") {
      const nextStart = Math.max(0, Math.min(activeDrag.fixedEnd - MIN_CUT_SPAN_SEC, pointerSeconds));
      const changed = activeDrag.changed || Math.abs(nextStart - activeDrag.lastStart) > 0.0005;
      dragRef.current = { ...activeDrag, lastStart: nextStart, changed };
      if (changed) {
        onUpdateCut(activeDrag.cutId, nextStart, activeDrag.fixedEnd, false);
      }
      return;
    }

    if (activeDrag.kind === "end") {
      const nextEnd = Math.min(safeDuration, Math.max(activeDrag.fixedStart + MIN_CUT_SPAN_SEC, pointerSeconds));
      const changed = activeDrag.changed || Math.abs(nextEnd - activeDrag.lastEnd) > 0.0005;
      dragRef.current = { ...activeDrag, lastEnd: nextEnd, changed };
      if (changed) {
        onUpdateCut(activeDrag.cutId, activeDrag.fixedStart, nextEnd, false);
      }
      return;
    }

    const span = Math.min(Math.max(MIN_CUT_SPAN_SEC, activeDrag.originEnd - activeDrag.originStart), safeDuration);
    const delta = pointerSeconds - activeDrag.anchorSeconds;
    const nextStart = Math.max(0, Math.min(Math.max(0, safeDuration - span), activeDrag.originStart + delta));
    const nextEnd = nextStart + span;
    const changed = activeDrag.changed || Math.abs(nextStart - activeDrag.lastStart) > 0.0005;
    dragRef.current = { ...activeDrag, lastStart: nextStart, lastEnd: nextEnd, changed };
    if (changed) {
      onUpdateCut(activeDrag.cutId, nextStart, nextEnd, false);
    }
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const activeDrag = dragRef.current;
    if (!activeDrag) return;
    event.stopPropagation();
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic events without pointer capture.
    }

    if (activeDrag.kind === "start" && activeDrag.changed) {
      onUpdateCut(activeDrag.cutId, activeDrag.lastStart, activeDrag.fixedEnd, true);
    } else if (activeDrag.kind === "end" && activeDrag.changed) {
      onUpdateCut(activeDrag.cutId, activeDrag.fixedStart, activeDrag.lastEnd, true);
    } else if (activeDrag.kind === "window" && activeDrag.changed) {
      onUpdateCut(activeDrag.cutId, activeDrag.lastStart, activeDrag.lastEnd, true);
    }
  };

  const handleSetIn = () => {
    if (!activeCut || disabled || safeDuration <= 0) return;
    const nextStart = Math.max(0, Math.min(activeCut.end - MIN_CUT_SPAN_SEC, currentTime));
    if (Math.abs(nextStart - activeCut.start) >= 0.001) {
      onUpdateCut(activeCut.id, nextStart, activeCut.end, true);
    }
  };

  const handleSetOut = () => {
    if (!activeCut || disabled || safeDuration <= 0) return;
    const nextEnd = Math.min(safeDuration, Math.max(activeCut.start + MIN_CUT_SPAN_SEC, currentTime));
    if (Math.abs(nextEnd - activeCut.end) >= 0.001) {
      onUpdateCut(activeCut.id, activeCut.start, nextEnd, true);
    }
  };

  const activeCutLabel = activeCut ? (activeCut.label ?? `Cut ${activeCutIndex + 1}`) : "";
  const activeSpanSec = activeCut ? Math.max(0, activeCut.end - activeCut.start) : 0;

  // Narrow-cut handle geometry so 14px handles never overlap and never clip outside track bounds.
  const startPx = activeRangeRatio && trackWidthPx > 0 ? activeRangeRatio.start * trackWidthPx : 0;
  const endPx = activeRangeRatio && trackWidthPx > 0 ? activeRangeRatio.end * trackWidthPx : 0;
  const spanPx = Math.max(0, endPx - startPx);
  const isNarrowCut = Boolean(activeRangeRatio && trackWidthPx > 0 && spanPx < NARROW_CUT_THRESHOLD_PX);

  let narrowLeftHandleX = 0;
  let narrowRightHandleX = HANDLE_WIDTH_PX;
  if (isNarrowCut) {
    narrowLeftHandleX = startPx - HANDLE_WIDTH_PX;
    narrowRightHandleX = endPx;
    if (narrowLeftHandleX < 0) {
      narrowLeftHandleX = 0;
      narrowRightHandleX = Math.max(narrowRightHandleX, HANDLE_WIDTH_PX);
    }
    if (narrowRightHandleX > trackWidthPx - HANDLE_WIDTH_PX) {
      narrowRightHandleX = Math.max(HANDLE_WIDTH_PX, trackWidthPx - HANDLE_WIDTH_PX);
      narrowLeftHandleX = Math.min(narrowLeftHandleX, narrowRightHandleX - HANDLE_WIDTH_PX);
    }
  }

  const bracketBorderClass = activeCut?.enabled ? "border-primary" : "border-muted-foreground";
  const handleFillClass = activeCut?.enabled
    ? "bg-primary text-primary-foreground"
    : "bg-muted-foreground text-background";

  return (
    <TooltipProvider>
      <div
        className={cn("shrink-0 border-t border-border bg-card px-4 py-2.5 select-none max-md:px-2.5", className)}
        data-slot="cut-regions-list"
      >
        {/* Top compact control bar: cut selector chips (left) + active cut actions (right) */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          {/* Left: label + scrollable cut chips */}
          <div className="flex min-w-0 flex-1 items-center gap-2 max-md:basis-full">
            <Overline className="shrink-0 text-muted-foreground">
              Cuts ({activeCutCount}/{cuts.length})
            </Overline>
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
              {cuts.map((cut, index) => {
                const isSelected = activeCut?.id === cut.id;
                const cutName = cut.label ?? `Cut ${index + 1}`;
                const spanSec = Math.max(0, cut.end - cut.start);
                const sourceLabel = cut.source === "silence" ? "Silence" : "Manual";
                return (
                  <Tooltip key={cut.id}>
                    <TooltipTrigger asChild>
                      <button
                        aria-pressed={isSelected}
                        className={cn(
                          "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
                          isSelected
                            ? "border-primary/50 bg-primary/10 text-primary shadow-[0_1px_2px_rgba(0,102,255,0.08)]"
                            : "border-border bg-card text-foreground/80 hover:border-primary/35 hover:bg-primary/5 hover:text-foreground",
                          !cut.enabled && "opacity-55 line-through",
                        )}
                        disabled={disabled}
                        onClick={() => {
                          onSelectCut(cut.id);
                          onSeek(Math.max(0, cut.start - 0.35));
                        }}
                        type="button"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            !cut.enabled ? "bg-muted-foreground/60" : isSelected ? "bg-primary" : "bg-primary/45",
                          )}
                        />
                        <span>{cutName}</span>
                        <span
                          className={cn(
                            "font-mono text-[10.5px] tabular-nums",
                            isSelected ? "text-primary/80" : "text-muted-foreground",
                          )}
                        >
                          −{spanSec.toFixed(1)}s
                        </span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="top">
                      {cutName} ({sourceLabel}) · {formatTimecode(cut.start)} – {formatTimecode(cut.end)} (−
                      {spanSec.toFixed(2)}s)
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </div>

          {/* Right: active cut Set In / Set Out, duration readout pill, toggle, delete, Clear all */}
          {activeCut ? (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 max-md:w-full">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    disabled={disabled || safeDuration <= 0}
                    onClick={handleSetIn}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    Set In
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Set cut start to playhead</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    disabled={disabled || safeDuration <= 0}
                    onClick={handleSetOut}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    Set Out
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Set cut end to playhead</TooltipContent>
              </Tooltip>

              <span
                className={cn(
                  "inline-flex h-6 items-center rounded-md px-2 font-mono text-[11px] font-medium tabular-nums",
                  activeCut.enabled ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground line-through",
                )}
              >
                {formatTimecode(activeCut.start)} – {formatTimecode(activeCut.end)} (−{activeSpanSec.toFixed(1)}s)
              </span>

              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex items-center">
                    <Switch
                      aria-label={activeCut.enabled ? `Disable ${activeCutLabel}` : `Enable ${activeCutLabel}`}
                      checked={activeCut.enabled}
                      disabled={disabled}
                      onCheckedChange={(checked) => onToggleCut(activeCut.id, checked)}
                      size="xs"
                    />
                  </span>
                </TooltipTrigger>
                <TooltipContent>{activeCut.enabled ? "Disable cut" : "Enable cut"}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label={`Remove ${activeCutLabel}`}
                    disabled={disabled}
                    onClick={() => onDeleteCut(activeCut.id)}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Remove cut (Del)</TooltipContent>
              </Tooltip>

              <Button
                className="h-auto shrink-0 !px-0 py-0.5 text-xs"
                disabled={disabled}
                onClick={onClearCuts}
                size="xs"
                type="button"
                variant="link"
              >
                Clear all
              </Button>
            </div>
          ) : null}
        </div>

        {/* Interactive Time Ruler + MediaTimelineWorkspace-style Rounded Cut Track */}
        <div className="relative">
          {/* Time Ruler */}
          <div
            className="relative mb-1 h-4 cursor-pointer"
            onPointerCancel={endDrag}
            onPointerDown={(event) => beginDrag(event, { kind: "playhead" })}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={endDrag}
          >
            {rulerTicks.map((tick, index) => {
              const leftPct = safeDuration > 0 ? (tick / safeDuration) * 100 : 0;
              const alignClass =
                index === 0
                  ? "translate-x-0"
                  : index === rulerTicks.length - 1
                    ? "-translate-x-full"
                    : "-translate-x-1/2";
              return (
                <span
                  className={cn(
                    "pointer-events-none absolute top-0 font-mono text-[10px] text-muted-foreground tabular-nums",
                    alignClass,
                  )}
                  key={tick}
                  style={{ left: `${leftPct}%` }}
                >
                  {formatTimecode(tick, { showDecimal: false })}
                </span>
              );
            })}
          </div>

          {/* Rounded Track Bar (clean empty rail for scrubbing & cut range handles) */}
          <div
            className="relative h-12 w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-muted/35 touch-none"
            data-slot="cut-range-track"
            onPointerCancel={endDrag}
            onPointerDown={(event) => beginDrag(event, { kind: "playhead" })}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={endDrag}
            ref={trackRef}
          >
            {/* Other (Unselected) Cut Chips — blue by default, softer than active selection */}
            {safeDuration > 0
              ? cuts.map((cut, index) => {
                  if (activeCut && cut.id === activeCut.id) return null;
                  const leftPct = Math.max(0, Math.min(100, (cut.start / safeDuration) * 100));
                  const widthPct = Math.max(0, Math.min(100 - leftPct, ((cut.end - cut.start) / safeDuration) * 100));
                  const cutName = cut.label ?? `Cut ${index + 1}`;
                  const spanSec = Math.max(0, cut.end - cut.start);
                  const sourceLabel = cut.source === "silence" ? "Silence" : "Manual";
                  const chipPx = trackWidthPx > 0 ? (widthPct / 100) * trackWidthPx : 0;

                  return (
                    <Tooltip key={cut.id}>
                      <TooltipTrigger asChild>
                        <button
                          aria-label={`Select ${cutName} (${formatTimecode(cut.start)} to ${formatTimecode(cut.end)})`}
                          className={cn(
                            "absolute inset-y-1 z-[6] flex cursor-pointer items-center justify-center overflow-hidden rounded-md px-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                            cut.enabled
                              ? "border border-primary/40 bg-primary/15 text-primary/90 hover:border-primary/70 hover:bg-primary/22"
                              : "border border-dashed border-muted-foreground/55 bg-muted/60 text-muted-foreground opacity-70 hover:opacity-95",
                          )}
                          disabled={disabled}
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelectCut(cut.id);
                            onSeek(Math.max(0, cut.start - 0.35));
                          }}
                          onPointerDown={(event) => {
                            event.stopPropagation();
                          }}
                          style={{
                            left: `min(${leftPct}%, calc(100% - 8px))`,
                            width: `${widthPct}%`,
                            minWidth: "8px",
                          }}
                          type="button"
                        >
                          {chipPx >= 46 ? (
                            <span className="pointer-events-none truncate font-mono text-[10.5px] font-medium tabular-nums">
                              {chipPx >= 88 ? `${cutName} · −${spanSec.toFixed(1)}s` : `−${spanSec.toFixed(1)}s`}
                            </span>
                          ) : null}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {cutName} ({sourceLabel}) · {formatTimecode(cut.start)} – {formatTimecode(cut.end)} (−
                        {spanSec.toFixed(2)}s)
                      </TooltipContent>
                    </Tooltip>
                  );
                })
              : null}

            {/* Active / Selected Cut Trim Bracket */}
            {activeRangeRatio && activeCut ? (
              <div
                className={cn(
                  "absolute inset-y-0.5 z-10 overflow-hidden rounded-md border-y-2 transition-shadow",
                  bracketBorderClass,
                  activeCut.enabled
                    ? "bg-primary/18 shadow-[0_0_0_2px_rgba(0,102,255,0.16)]"
                    : "bg-muted/70 shadow-[0_0_0_2px_rgba(100,116,139,0.14)]",
                )}
                data-slot="cut-timeline-selection"
                style={
                  isNarrowCut
                    ? {
                        left: `${narrowLeftHandleX}px`,
                        width: `${Math.max(HANDLE_WIDTH_PX * 2, narrowRightHandleX + HANDLE_WIDTH_PX - narrowLeftHandleX)}px`,
                      }
                    : {
                        left: `${activeRangeRatio.start * 100}%`,
                        width: `${Math.max(0, (activeRangeRatio.end - activeRangeRatio.start) * 100)}%`,
                      }
                }
              >
                {/* Draggable middle region to slide cut range + crisp centered chip label */}
                <div
                  aria-label={`Drag ${activeCutLabel} range`}
                  className="absolute inset-y-0 right-3.5 left-3.5 flex cursor-grab items-center justify-center overflow-hidden px-1.5 active:cursor-grabbing"
                  onPointerCancel={endDrag}
                  onPointerDown={(event) =>
                    beginDrag(event, {
                      kind: "window",
                      cutId: activeCut.id,
                      originStart: activeCut.start,
                      originEnd: activeCut.end,
                      anchorSeconds: secondsFromClientX(event.clientX),
                      lastStart: activeCut.start,
                      lastEnd: activeCut.end,
                      changed: false,
                    })
                  }
                  onPointerMove={handleTrackPointerMove}
                  onPointerUp={endDrag}
                >
                  {!isNarrowCut && spanPx >= 64 ? (
                    <span
                      className={cn(
                        "pointer-events-none truncate font-mono text-[11px] font-semibold tabular-nums",
                        activeCut.enabled ? "text-primary" : "text-muted-foreground line-through",
                      )}
                    >
                      {spanPx >= 112
                        ? `${activeCutLabel} · −${activeSpanSec.toFixed(1)}s`
                        : `−${activeSpanSec.toFixed(1)}s`}
                    </span>
                  ) : null}
                </div>

                {/* Left In Handle */}
                <div
                  aria-label={`${activeCutLabel} start time handle`}
                  aria-valuemax={Number(activeCut.end.toFixed(1))}
                  aria-valuemin={0}
                  aria-valuenow={Number(activeCut.start.toFixed(1))}
                  aria-valuetext={formatTimecode(activeCut.start)}
                  className={cn(
                    "absolute inset-y-0 left-0 z-10 flex w-3.5 cursor-ew-resize items-center justify-center hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    handleFillClass,
                  )}
                  data-slot="cut-handle-start"
                  onKeyDown={(event) => {
                    if (disabled || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 0.1 : 0.5);
                    const nextStart = Math.max(0, Math.min(activeCut.end - MIN_CUT_SPAN_SEC, activeCut.start + delta));
                    onUpdateCut(activeCut.id, nextStart, activeCut.end, true);
                  }}
                  onPointerCancel={endDrag}
                  onPointerDown={(event) =>
                    beginDrag(event, {
                      kind: "start",
                      cutId: activeCut.id,
                      fixedEnd: activeCut.end,
                      lastStart: activeCut.start,
                      changed: false,
                    })
                  }
                  onPointerMove={handleTrackPointerMove}
                  onPointerUp={endDrag}
                  role="slider"
                  tabIndex={disabled ? -1 : 0}
                >
                  <span aria-hidden="true" className="h-4 w-0.5 rounded-full bg-white/90" />
                </div>

                {/* Right Out Handle */}
                <div
                  aria-label={`${activeCutLabel} end time handle`}
                  aria-valuemax={Number(safeDuration.toFixed(1))}
                  aria-valuemin={Number(activeCut.start.toFixed(1))}
                  aria-valuenow={Number(activeCut.end.toFixed(1))}
                  aria-valuetext={formatTimecode(activeCut.end)}
                  className={cn(
                    "absolute inset-y-0 right-0 z-10 flex w-3.5 cursor-ew-resize items-center justify-center hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    handleFillClass,
                  )}
                  data-slot="cut-handle-end"
                  onKeyDown={(event) => {
                    if (disabled || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 0.1 : 0.5);
                    const nextEnd = Math.min(
                      safeDuration,
                      Math.max(activeCut.start + MIN_CUT_SPAN_SEC, activeCut.end + delta),
                    );
                    onUpdateCut(activeCut.id, activeCut.start, nextEnd, true);
                  }}
                  onPointerCancel={endDrag}
                  onPointerDown={(event) =>
                    beginDrag(event, {
                      kind: "end",
                      cutId: activeCut.id,
                      fixedStart: activeCut.start,
                      lastEnd: activeCut.end,
                      changed: false,
                    })
                  }
                  onPointerMove={handleTrackPointerMove}
                  onPointerUp={endDrag}
                  role="slider"
                  tabIndex={disabled ? -1 : 0}
                >
                  <span aria-hidden="true" className="h-4 w-0.5 rounded-full bg-white/90" />
                </div>
              </div>
            ) : null}

            {/* Playhead Needle */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-primary shadow-[0_0_4px_rgba(0,102,255,0.45)]"
              data-slot="cut-timeline-playhead"
              style={{ left: `${progressRatio * 100}%` }}
            >
              <span className="absolute -top-0.5 left-1/2 block size-2.5 -translate-x-1/2 rotate-45 rounded-[2px] border border-white bg-primary shadow-xs" />
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

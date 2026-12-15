"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/components/ui/lib/utils.ts";
import { formatTimecode } from "@/lib/tool-framework/media/timeline";
import { MIN_CUT_SPAN_SEC, type CutRegion } from "./audioPlan";

export interface WaveformTimelineProps {
  readonly peaks: Float32Array;
  readonly duration: number;
  readonly currentTime: number;
  readonly playing: boolean;
  readonly cuts: readonly CutRegion[];
  readonly selectedCutId: string | null;
  readonly pendingMarkIn: number | null;
  readonly zoom: number;
  readonly disabled?: boolean;
  readonly readOnly?: boolean;
  readonly onSeek: (timeSec: number) => void;
  readonly onSelectCut: (id: string | null) => void;
  readonly onCreateCut: (start: number, end: number) => void;
  readonly onUpdateCut: (id: string, start: number, end: number, commit: boolean) => void;
  readonly className?: string;
}

const RULER_HEIGHT = 28;
const EDGE_HIT_PX = 9;
const DRAG_THRESHOLD_PX = 6;
const NICE_STEPS = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

type ActiveDrag =
  | { readonly kind: "playhead" }
  | {
      readonly kind: "create-or-seek";
      readonly anchorX: number;
      readonly anchorSec: number;
      readonly currentSec: number;
      readonly dragging: boolean;
    }
  | {
      readonly kind: "resize-start";
      readonly cutId: string;
      readonly fixedEnd: number;
      readonly lastStart: number;
      readonly changed: boolean;
    }
  | {
      readonly kind: "resize-end";
      readonly cutId: string;
      readonly fixedStart: number;
      readonly lastEnd: number;
      readonly changed: boolean;
    };

function pickRulerStep(durationSec: number, widthPx: number): number {
  if (durationSec <= 0 || widthPx <= 0) return 1;
  const targetLabelSpacingPx = 88;
  const rawStep = (durationSec * targetLabelSpacingPx) / widthPx;
  for (const step of NICE_STEPS) {
    if (step >= rawStep) return step;
  }
  return NICE_STEPS[NICE_STEPS.length - 1];
}

function readThemeColor(el: HTMLElement, variable: string, fallback: string): string {
  const value = getComputedStyle(el).getPropertyValue(variable).trim();
  return value || fallback;
}

function createHatchPattern(ctx: CanvasRenderingContext2D, strokeStyle: string): CanvasPattern | null {
  const tile = document.createElement("canvas");
  tile.width = 10;
  tile.height = 10;
  const tctx = tile.getContext("2d");
  if (!tctx) return null;
  tctx.strokeStyle = strokeStyle;
  tctx.lineWidth = 1.25;
  tctx.beginPath();
  tctx.moveTo(-2, 10);
  tctx.lineTo(10, -2);
  tctx.moveTo(0, 12);
  tctx.lineTo(12, 0);
  tctx.stroke();
  return ctx.createPattern(tile, "repeat");
}

export function WaveformTimeline({
  peaks,
  duration,
  currentTime,
  playing,
  cuts,
  selectedCutId,
  pendingMarkIn,
  zoom,
  disabled = false,
  readOnly = false,
  onSeek,
  onSelectCut,
  onCreateCut,
  onUpdateCut,
  className,
}: WaveformTimelineProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<ActiveDrag | null>(null);
  const lastScrolledCutIdRef = useRef<string | null>(null);

  const [viewportWidth, setViewportWidth] = useState(640);
  const [viewportHeight, setViewportHeight] = useState(196);
  const [hoverCursor, setHoverCursor] = useState<"default" | "ew-resize" | "crosshair" | "pointer">("crosshair");
  const [draftRange, setDraftRange] = useState<{ readonly start: number; readonly end: number } | null>(null);

  const safeZoom = Math.max(1, Math.min(16, zoom));
  const trackWidth = Math.max(viewportWidth, Math.round(viewportWidth * safeZoom));
  const trackHeight = Math.max(164, viewportHeight);

  // Track container dimensions cleanly via ResizeObserver.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const updateSize = () => {
      const width = scroller.clientWidth || Math.floor(scroller.getBoundingClientRect().width);
      const height = scroller.clientHeight || Math.floor(scroller.getBoundingClientRect().height);
      if (width > 0) setViewportWidth(width);
      if (height > 0) setViewportHeight(height);
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  // Follow playhead gently while playing at >1x zoom.
  useEffect(() => {
    if (!playing || safeZoom <= 1 || duration <= 0) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const playheadX = (currentTime / duration) * trackWidth;
    const leftEdge = scroller.scrollLeft;
    const rightEdge = leftEdge + scroller.clientWidth;
    if (playheadX < leftEdge + 24 || playheadX > rightEdge - 48) {
      scroller.scrollLeft = Math.max(0, playheadX - scroller.clientWidth * 0.25);
    }
  }, [playing, currentTime, duration, safeZoom, trackWidth]);

  // Gently scroll a newly selected cut into view when zoomed in.
  useEffect(() => {
    if (!selectedCutId) {
      lastScrolledCutIdRef.current = null;
      return;
    }
    if (lastScrolledCutIdRef.current === selectedCutId) return;
    lastScrolledCutIdRef.current = selectedCutId;
    if (safeZoom <= 1 || duration <= 0 || dragRef.current) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const cut = cuts.find((c) => c.id === selectedCutId);
    if (!cut) return;
    const x1 = (cut.start / duration) * trackWidth;
    const x2 = (cut.end / duration) * trackWidth;
    const leftEdge = scroller.scrollLeft;
    const rightEdge = leftEdge + scroller.clientWidth;
    if (x2 < leftEdge + 24 || x1 > rightEdge - 24) {
      const center = (x1 + x2) / 2;
      scroller.scrollLeft = Math.max(0, center - scroller.clientWidth * 0.45);
    }
  }, [cuts, duration, safeZoom, selectedCutId, trackWidth]);

  const timeFromClientX = useCallback(
    (clientX: number): { readonly sec: number; readonly localX: number } => {
      const surface = surfaceRef.current;
      if (!surface || duration <= 0) return { sec: 0, localX: 0 };
      const rect = surface.getBoundingClientRect();
      if (rect.width <= 0) return { sec: 0, localX: 0 };
      const localX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      return { sec: (localX / rect.width) * duration, localX };
    },
    [duration],
  );

  const hitTestCutEdge = useCallback(
    (localX: number, localY: number): { readonly cut: CutRegion; readonly edge: "start" | "end" | "body" } | null => {
      if (readOnly || duration <= 0 || localY < RULER_HEIGHT) return null;
      // Check selected cut edges first so active handles win when cuts are tight.
      const ordered = selectedCutId
        ? [...cuts].sort((a, b) => (a.id === selectedCutId ? -1 : b.id === selectedCutId ? 1 : 0))
        : cuts;

      for (const cut of ordered) {
        const x1 = (cut.start / duration) * trackWidth;
        const x2 = (cut.end / duration) * trackWidth;
        if (Math.abs(localX - x1) <= EDGE_HIT_PX) {
          return { cut, edge: "start" };
        }
        if (Math.abs(localX - x2) <= EDGE_HIT_PX) {
          return { cut, edge: "end" };
        }
      }
      for (const cut of ordered) {
        const x1 = (cut.start / duration) * trackWidth;
        const x2 = (cut.end / duration) * trackWidth;
        if (localX >= x1 && localX <= x2) {
          return { cut, edge: "body" };
        }
      }
      return null;
    },
    [cuts, duration, readOnly, selectedCutId, trackWidth],
  );

  // Render high-DPI waveform, ruler, subtle cut shading, draft selection, and playhead.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const pixelW = Math.round(trackWidth * dpr);
    const pixelH = Math.round(trackHeight * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, trackWidth, trackHeight);

    const primaryColor = readThemeColor(canvas, "--primary", "#0066ff");
    const borderColor = readThemeColor(canvas, "--border", "#e2e8f0");
    const mutedFg = readThemeColor(canvas, "--muted-foreground", "#64748b");
    const foregroundColor = readThemeColor(canvas, "--foreground", "#0f172a");
    const destructiveColor = readThemeColor(canvas, "--destructive", "#dc2626");
    const cardColor = readThemeColor(canvas, "--card", "#ffffff");
    const mutedColor = readThemeColor(canvas, "--muted", "#f1f5f9");

    const waveTop = RULER_HEIGHT;
    const waveHeight = trackHeight - RULER_HEIGHT;
    const midY = waveTop + waveHeight / 2;

    // 1. Background bands: subtle ruler band + waveform stage.
    ctx.fillStyle = mutedColor;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(0, 0, trackWidth, RULER_HEIGHT);
    ctx.globalAlpha = 1;

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT - 0.5);
    ctx.lineTo(trackWidth, RULER_HEIGHT - 0.5);
    ctx.stroke();

    // Horizontal center guideline.
    ctx.save();
    ctx.strokeStyle = borderColor;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(midY) + 0.5);
    ctx.lineTo(trackWidth, Math.round(midY) + 0.5);
    ctx.stroke();
    ctx.restore();

    // 2. Crisp time ruler ticks + subtle vertical grid lines.
    if (duration > 0) {
      const majorStep = pickRulerStep(duration, trackWidth);
      const minorStep = majorStep / 4;
      ctx.font = "500 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      ctx.textBaseline = "middle";

      for (let t = 0; t <= duration + 0.0001; t += minorStep) {
        const x = Math.round((t / duration) * trackWidth) + 0.5;
        const isMajor = Math.abs(t / majorStep - Math.round(t / majorStep)) < 0.01;
        ctx.strokeStyle = borderColor;
        ctx.globalAlpha = isMajor ? 0.95 : 0.45;
        ctx.beginPath();
        ctx.moveTo(x, isMajor ? RULER_HEIGHT - 9 : RULER_HEIGHT - 5);
        ctx.lineTo(x, RULER_HEIGHT);
        ctx.stroke();

        if (isMajor) {
          ctx.globalAlpha = 0.28;
          ctx.beginPath();
          ctx.moveTo(x, waveTop);
          ctx.lineTo(x, trackHeight);
          ctx.stroke();

          ctx.globalAlpha = 0.9;
          ctx.fillStyle = mutedFg;
          const label = formatTimecode(t, { showDecimal: majorStep < 1 });
          const textWidth = ctx.measureText(label).width;
          const drawX = x + textWidth + 6 > trackWidth ? Math.max(4, trackWidth - textWidth - 4) : Math.max(4, x + 4);
          ctx.fillText(label, drawX, RULER_HEIGHT / 2 - 1);
        }
      }
      ctx.globalAlpha = 1;
    }

    // 3. Mirrored waveform bars (adaptive bar pitch for crispness at any zoom).
    const activeCuts = cuts.filter((c) => c.enabled);
    const playheadRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
    const barPitch = 3;
    const barWidth = 2;
    const barCount = Math.max(1, Math.floor(trackWidth / barPitch));
    const maxAmpHalf = Math.max(12, waveHeight * 0.43);

    const isInsideEnabledCut = (sec: number): boolean => {
      for (const c of activeCuts) {
        if (sec >= c.start && sec <= c.end) return true;
      }
      return false;
    };

    for (let i = 0; i < barCount; i += 1) {
      const ratio = (i + 0.5) / barCount;
      let peak = 0.05;
      if (peaks.length > 0) {
        const startIdx = Math.floor((i / barCount) * peaks.length);
        const endIdx = Math.min(peaks.length, Math.max(startIdx + 1, Math.ceil(((i + 1) / barCount) * peaks.length)));
        let localMax = 0;
        for (let p = startIdx; p < endIdx; p += 1) {
          if (peaks[p] > localMax) localMax = peaks[p];
        }
        peak = Math.max(0.03, localMax);
      }

      const barHalfH = Math.max(1.5, peak * maxAmpHalf);
      const x = i * barPitch;
      const sec = ratio * duration;
      const inCut = !readOnly && isInsideEnabledCut(sec);
      const played = ratio <= playheadRatio;

      if (inCut) {
        ctx.fillStyle = destructiveColor;
        ctx.globalAlpha = 0.34;
      } else if (played) {
        ctx.fillStyle = primaryColor;
        ctx.globalAlpha = 0.92;
      } else {
        ctx.fillStyle = foregroundColor;
        ctx.globalAlpha = 0.32;
      }

      ctx.beginPath();
      ctx.roundRect(x, midY - barHalfH, barWidth, barHalfH * 2, 1);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 4. Subtle cut shading + vertical boundary rails on waveform.
    if (!readOnly && duration > 0) {
      const hatch = createHatchPattern(ctx, "rgba(220, 38, 38, 0.24)");
      for (const cut of cuts) {
        const x1 = (cut.start / duration) * trackWidth;
        const x2 = (cut.end / duration) * trackWidth;
        const w = Math.max(2, x2 - x1);
        const isSelected = cut.id === selectedCutId;

        if (cut.enabled) {
          ctx.fillStyle = isSelected ? "rgba(220, 38, 38, 0.16)" : "rgba(220, 38, 38, 0.10)";
          ctx.fillRect(x1, waveTop, w, waveHeight);
          if (hatch) {
            ctx.fillStyle = hatch;
            ctx.fillRect(x1, waveTop, w, waveHeight);
          }

          ctx.fillStyle = isSelected ? primaryColor : destructiveColor;
          ctx.globalAlpha = isSelected ? 0.9 : 0.5;
          const railW = isSelected ? 2 : 1.5;
          ctx.fillRect(x1, waveTop, railW, waveHeight);
          ctx.fillRect(Math.max(x1, x2 - railW), waveTop, railW, waveHeight);
          ctx.globalAlpha = 1;
        } else {
          // Disabled cut: subtle dashed outline so user sees where it aligns.
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = isSelected ? primaryColor : mutedFg;
          ctx.globalAlpha = isSelected ? 0.75 : 0.4;
          ctx.lineWidth = isSelected ? 1.5 : 1;
          ctx.strokeRect(x1 + 0.5, waveTop + 1, Math.max(1, w - 1), waveHeight - 2);
          ctx.restore();
        }
      }
    }

    // 5. Active drag-to-mark draft range.
    if (draftRange && duration > 0) {
      const start = Math.min(draftRange.start, draftRange.end);
      const end = Math.max(draftRange.start, draftRange.end);
      const x1 = (start / duration) * trackWidth;
      const x2 = (end / duration) * trackWidth;
      const w = Math.max(2, x2 - x1);
      ctx.fillStyle = "rgba(220, 38, 38, 0.20)";
      ctx.fillRect(x1, waveTop, w, waveHeight);
      ctx.strokeStyle = destructiveColor;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x1 + 0.5, waveTop + 0.5, Math.max(1, w - 1), waveHeight - 1);

      const label = `Cut ${(end - start).toFixed(2)}s`;
      ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      const pillW = ctx.measureText(label).width + 10;
      const pillX = Math.max(4, Math.min(trackWidth - pillW - 4, x1 + (w - pillW) / 2));
      ctx.fillStyle = destructiveColor;
      ctx.beginPath();
      ctx.roundRect(pillX, waveTop + 8, pillW, 18, 4);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(label, pillX + 5, waveTop + 17);
    }

    // 6. Pending Mark-In (`I` key) vertical dashed marker.
    if (!readOnly && pendingMarkIn !== null && duration > 0) {
      const markX = (pendingMarkIn / duration) * trackWidth;
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = destructiveColor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(markX, RULER_HEIGHT);
      ctx.lineTo(markX, trackHeight);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = destructiveColor;
      ctx.beginPath();
      ctx.roundRect(Math.min(trackWidth - 28, markX + 3), waveTop + 6, 22, 15, 3);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      ctx.textBaseline = "middle";
      ctx.fillText("IN", Math.min(trackWidth - 23, markX + 8), waveTop + 13.5);
    }

    // 7. Crisp Playhead Needle + Top Handle.
    if (duration > 0) {
      const px = Math.max(1, Math.min(trackWidth - 1, playheadRatio * trackWidth));
      ctx.fillStyle = primaryColor;
      ctx.fillRect(px - 1, 0, 2, trackHeight);

      // Top diamond / shield handle on ruler.
      ctx.beginPath();
      ctx.moveTo(px - 6, 2);
      ctx.lineTo(px + 6, 2);
      ctx.lineTo(px + 6, 10);
      ctx.lineTo(px, 16);
      ctx.lineTo(px - 6, 10);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = cardColor;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    ctx.restore();
  }, [peaks, duration, currentTime, cuts, selectedCutId, pendingMarkIn, draftRange, readOnly, trackWidth, trackHeight]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || duration <= 0 || event.button !== 0) return;
    event.preventDefault();
    const surface = surfaceRef.current;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const localY = event.clientY - rect.top;
    const { sec, localX } = timeFromClientX(event.clientX);

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events without capture.
    }

    // Clicking inside the ruler always scrubs the playhead.
    if (localY < RULER_HEIGHT || readOnly) {
      dragRef.current = { kind: "playhead" };
      onSeek(sec);
      return;
    }

    const hit = hitTestCutEdge(localX, localY);
    if (hit && hit.edge === "start") {
      onSelectCut(hit.cut.id);
      dragRef.current = {
        kind: "resize-start",
        cutId: hit.cut.id,
        fixedEnd: hit.cut.end,
        lastStart: hit.cut.start,
        changed: false,
      };
      return;
    }
    if (hit && hit.edge === "end") {
      onSelectCut(hit.cut.id);
      dragRef.current = {
        kind: "resize-end",
        cutId: hit.cut.id,
        fixedStart: hit.cut.start,
        lastEnd: hit.cut.end,
        changed: false,
      };
      return;
    }

    if (hit && hit.edge === "body") {
      onSelectCut(hit.cut.id);
      dragRef.current = { kind: "playhead" };
      onSeek(sec);
      return;
    }

    // Open waveform: drag to create a cut region, or click to scrub.
    dragRef.current = {
      kind: "create-or-seek",
      anchorX: localX,
      anchorSec: sec,
      currentSec: sec,
      dragging: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const surface = surfaceRef.current;
    if (!surface || duration <= 0) return;
    const rect = surface.getBoundingClientRect();
    const localY = event.clientY - rect.top;
    const { sec, localX } = timeFromClientX(event.clientX);

    const active = dragRef.current;
    if (!active) {
      if (localY < RULER_HEIGHT || readOnly) {
        setHoverCursor("pointer");
      } else {
        const hit = hitTestCutEdge(localX, localY);
        if (hit && (hit.edge === "start" || hit.edge === "end")) {
          setHoverCursor("ew-resize");
        } else if (hit && hit.edge === "body") {
          setHoverCursor("pointer");
        } else {
          setHoverCursor("crosshair");
        }
      }
      return;
    }

    if (active.kind === "playhead") {
      onSeek(sec);
      return;
    }

    if (active.kind === "resize-start") {
      const clampedStart = Math.max(0, Math.min(active.fixedEnd - MIN_CUT_SPAN_SEC, sec));
      const changed = active.changed || Math.abs(clampedStart - active.lastStart) > 0.0005;
      dragRef.current = { ...active, lastStart: clampedStart, changed };
      if (changed) {
        onUpdateCut(active.cutId, clampedStart, active.fixedEnd, false);
      }
      return;
    }

    if (active.kind === "resize-end") {
      const clampedEnd = Math.min(duration, Math.max(active.fixedStart + MIN_CUT_SPAN_SEC, sec));
      const changed = active.changed || Math.abs(clampedEnd - active.lastEnd) > 0.0005;
      dragRef.current = { ...active, lastEnd: clampedEnd, changed };
      if (changed) {
        onUpdateCut(active.cutId, active.fixedStart, clampedEnd, false);
      }
      return;
    }

    const movedPx = Math.abs(localX - active.anchorX);
    if (movedPx >= DRAG_THRESHOLD_PX || active.dragging) {
      dragRef.current = { ...active, currentSec: sec, dragging: true };
      setDraftRange({ start: active.anchorSec, end: sec });
    }
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic events.
    }

    if (active.kind === "resize-start") {
      if (active.changed) {
        onUpdateCut(active.cutId, active.lastStart, active.fixedEnd, true);
      }
      return;
    }
    if (active.kind === "resize-end") {
      if (active.changed) {
        onUpdateCut(active.cutId, active.fixedStart, active.lastEnd, true);
      }
      return;
    }
    if (active.kind === "create-or-seek") {
      setDraftRange(null);
      if (active.dragging) {
        const start = Math.min(active.anchorSec, active.currentSec);
        const end = Math.max(active.anchorSec, active.currentSec);
        if (end - start >= MIN_CUT_SPAN_SEC) {
          onCreateCut(start, end);
          return;
        }
      }
      onSeek(active.anchorSec);
    }
  };

  const cursorClass =
    hoverCursor === "ew-resize"
      ? "cursor-ew-resize"
      : hoverCursor === "pointer"
        ? "cursor-pointer"
        : hoverCursor === "crosshair"
          ? "cursor-crosshair"
          : "cursor-default";

  return (
    <div
      className={cn(
        "relative flex min-h-44 w-full flex-col overflow-x-auto overflow-y-hidden bg-card select-none",
        className,
      )}
      data-slot="audio-waveform-scroller"
      ref={scrollRef}
    >
      <div
        aria-label="Audio waveform timeline. Click to scrub playhead or drag across the waveform to mark a cut region."
        aria-valuemax={Math.round(duration * 10) / 10}
        aria-valuemin={0}
        aria-valuenow={Math.round(currentTime * 10) / 10}
        className={cn("relative shrink-0 touch-none outline-none", cursorClass)}
        data-slot="audio-waveform-surface"
        onPointerCancel={finishPointer}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        ref={surfaceRef}
        role="slider"
        style={{ width: `${trackWidth}px`, height: `${trackHeight}px` }}
        tabIndex={0}
      >
        <canvas
          aria-hidden="true"
          className="block h-full w-full"
          ref={canvasRef}
          style={{ width: `${trackWidth}px`, height: `${trackHeight}px` }}
        />
      </div>
    </div>
  );
}

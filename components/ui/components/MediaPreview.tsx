"use client";
import { useTranslations } from "next-intl";

import * as React from "react";
import { Minus, Plus, X } from "lucide-react";
import { Dialog } from "radix-ui";

import { Button } from "./button.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip.tsx";
import { cn } from "../lib/utils.ts";

export interface MediaPreviewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Accessible dialog title, usually the file name. */
  title: string;
  /** Optional visible title content; the plain title remains the accessible dialog name. */
  titleContent?: React.ReactNode;
  description?: React.ReactNode;
  /** Caller-owned actions placed immediately before Exit preview. */
  actions?: React.ReactNode;
  /** The caller owns rendering, sizing, playback, zoom, and preview state. */
  children: React.ReactNode;
  /** Optional media-specific controls; omitted for previews that need none. */
  controls?: React.ReactNode;
  status?: React.ReactNode;
  hint?: React.ReactNode;
  className?: string;
  /** Customize the task surface independently from the dialog chrome. */
  viewportClassName?: string;
  /** Hide the outer header when the child (e.g. PdfViewer) owns its own top bar and close button. */
  hideHeader?: boolean;
}

export interface PreviewZoomControlsProps {
  scale: number;
  zoom: number | null;
  onZoomChange: (value: number | null) => void;
  disabled?: boolean;
  step?: number;
  fitLabel?: string;
  zoomInLabel?: string;
  zoomOutLabel?: string;
}

/**
 * Adds smooth GPU-composited trackpad pinch (ctrl/meta + wheel), touchscreen
 * two-finger pinch, and Safari gesture pinch-to-zoom to a preview viewport.
 * Transforms run directly on the media element at 60/120fps during the gesture
 * and commit cleanly to layout + scroll before paint when the gesture settles.
 */
export function usePreviewPinchZoom(
  viewport: HTMLElement | null,
  scale: number,
  onZoomChange: (value: number) => void,
  options?: { min?: number; max?: number; enabled?: boolean },
) {
  const min = options?.min ?? 10;
  const max = options?.max ?? 400;
  const enabled = options?.enabled ?? true;
  const scaleRef = React.useRef(scale);
  const onZoomChangeRef = React.useRef(onZoomChange);
  const pendingCommitRef = React.useRef<{ el: HTMLElement; scrollLeft: number; scrollTop: number } | null>(null);
  scaleRef.current = scale;
  onZoomChangeRef.current = onZoomChange;

  React.useLayoutEffect(() => {
    const pending = pendingCommitRef.current;
    if (!pending) return;
    pendingCommitRef.current = null;
    pending.el.style.transform = "";
    pending.el.style.transformOrigin = "";
    pending.el.style.willChange = "";
    if (viewport?.isConnected) {
      viewport.scrollLeft = pending.scrollLeft;
      viewport.scrollTop = pending.scrollTop;
    }
  }, [scale, viewport]);

  React.useEffect(() => {
    if (!viewport || !enabled) return;

    const clamp = (value: number) => Math.min(max, Math.max(min, value));

    let active: {
      el: HTMLElement;
      baseScale: number;
      liveScale: number;
      elLeft0: number;
      elTop0: number;
      tx: number;
      ty: number;
    } | null = null;
    let rafId = 0;
    let commitTimer = 0;

    const flushTransform = () => {
      rafId = 0;
      if (!active) return;
      const ratio = active.liveScale / active.baseScale;
      active.el.style.transform = `translate3d(${active.tx}px, ${active.ty}px, 0) scale(${ratio})`;
    };

    const scheduleTransform = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(flushTransform);
      }
    };

    const commitGesture = () => {
      if (commitTimer) {
        window.clearTimeout(commitTimer);
        commitTimer = 0;
      }
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const state = active;
      active = null;
      if (!state) return;

      const finalScale = state.liveScale;
      const finalLeft = state.elLeft0 + state.tx;
      const finalTop = state.elTop0 + state.ty;

      if (Math.abs(finalScale - state.baseScale) < 0.05) {
        state.el.style.transform = "";
        state.el.style.transformOrigin = "";
        state.el.style.willChange = "";
        return;
      }

      pendingCommitRef.current = {
        el: state.el,
        scrollLeft: Math.max(0, -finalLeft),
        scrollTop: Math.max(0, -finalTop),
      };
      scaleRef.current = finalScale;
      onZoomChangeRef.current(finalScale);
    };

    const beginGesture = () => {
      if (active) return active;
      const el = viewport.firstElementChild;
      if (!(el instanceof HTMLElement)) return null;
      const vpRect = viewport.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      el.style.transformOrigin = "0 0";
      el.style.willChange = "transform";
      active = {
        el,
        baseScale: scaleRef.current,
        liveScale: scaleRef.current,
        elLeft0: elRect.left - vpRect.left,
        elTop0: elRect.top - vpRect.top,
        tx: 0,
        ty: 0,
      };
      return active;
    };

    const zoomAroundPoint = (nextScaleRaw: number, clientX: number, clientY: number) => {
      const state = beginGesture();
      if (!state) return;
      const nextScale = clamp(nextScaleRaw);
      const prevRatio = state.liveScale / state.baseScale;
      const nextRatio = nextScale / state.baseScale;
      if (prevRatio <= 0 || Math.abs(nextRatio - prevRatio) < 0.0002) return;

      const vpRect = viewport.getBoundingClientRect();
      const px = clientX - vpRect.left;
      const py = clientY - vpRect.top;
      const step = nextRatio / prevRatio;
      const curLeft = state.elLeft0 + state.tx;
      const curTop = state.elTop0 + state.ty;

      state.tx = px - (px - curLeft) * step - state.elLeft0;
      state.ty = py - (py - curTop) * step - state.elTop0;
      state.liveScale = nextScale;
      scheduleTransform();
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rawDelta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      const clampedDelta = Math.max(-60, Math.min(60, rawDelta));
      const factor = Math.exp(-clampedDelta * 0.007);
      const current = active ? active.liveScale : scaleRef.current;
      zoomAroundPoint(current * factor, event.clientX, event.clientY);

      if (commitTimer) window.clearTimeout(commitTimer);
      commitTimer = window.setTimeout(commitGesture, 110);
    };

    let touchPinch: { distance: number; startScale: number } | null = null;
    const getTouchMetrics = (touches: TouchList) => {
      const a = touches[0];
      const b = touches[1];
      return {
        distance: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
        midX: (a.clientX + b.clientX) / 2,
        midY: (a.clientY + b.clientY) / 2,
      };
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        if (commitTimer) {
          window.clearTimeout(commitTimer);
          commitTimer = 0;
        }
        const { distance } = getTouchMetrics(event.touches);
        if (distance > 0) {
          const state = beginGesture();
          touchPinch = { distance, startScale: state ? state.liveScale : scaleRef.current };
        }
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || !touchPinch) return;
      event.preventDefault();
      const { distance, midX, midY } = getTouchMetrics(event.touches);
      if (distance > 0) {
        zoomAroundPoint(touchPinch.startScale * (distance / touchPinch.distance), midX, midY);
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2 && touchPinch) {
        touchPinch = null;
        commitGesture();
      }
    };

    let gestureStartScale: number | null = null;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      const state = beginGesture();
      gestureStartScale = state ? state.liveScale : scaleRef.current;
    };
    const onGestureChange = (event: Event) => {
      if (gestureStartScale === null) return;
      event.preventDefault();
      const gestureEvent = event as Event & { scale?: number; clientX?: number; clientY?: number };
      if (typeof gestureEvent.scale !== "number") return;
      const rect = viewport.getBoundingClientRect();
      zoomAroundPoint(
        gestureStartScale * gestureEvent.scale,
        gestureEvent.clientX ?? rect.left + rect.width / 2,
        gestureEvent.clientY ?? rect.top + rect.height / 2,
      );
    };
    const onGestureEnd = () => {
      gestureStartScale = null;
      commitGesture();
    };

    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("touchstart", onTouchStart, { passive: true });
    viewport.addEventListener("touchmove", onTouchMove, { passive: false });
    viewport.addEventListener("touchend", onTouchEnd, { passive: true });
    viewport.addEventListener("touchcancel", onTouchEnd, { passive: true });
    viewport.addEventListener("gesturestart", onGestureStart, { passive: false } as AddEventListenerOptions);
    viewport.addEventListener("gesturechange", onGestureChange, { passive: false } as AddEventListenerOptions);
    viewport.addEventListener("gestureend", onGestureEnd);

    return () => {
      if (commitTimer) window.clearTimeout(commitTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (active) {
        active.el.style.transform = "";
        active.el.style.transformOrigin = "";
        active.el.style.willChange = "";
        active = null;
      }
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      viewport.removeEventListener("touchend", onTouchEnd);
      viewport.removeEventListener("touchcancel", onTouchEnd);
      viewport.removeEventListener("gesturestart", onGestureStart);
      viewport.removeEventListener("gesturechange", onGestureChange);
      viewport.removeEventListener("gestureend", onGestureEnd);
    };
  }, [viewport, enabled, min, max]);
}

/** Compact inline zoom bar (`- 100% + | Fit 100%`) for MediaPreview headers. */
export function PreviewZoomControls({
  scale,
  zoom,
  onZoomChange,
  disabled = false,
  step = 25,
  fitLabel = "Fit to screen",
  zoomInLabel = "Zoom in",
  zoomOutLabel = "Zoom out",
}: PreviewZoomControlsProps) {
  return (
    <TooltipProvider>
      <div className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-border/80 bg-card/90 p-0.5 text-foreground shadow-xs backdrop-blur-md">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={zoomOutLabel}
              disabled={disabled || scale <= 10}
              className="!h-7 !w-7 rounded-md text-foreground hover:bg-accent hover:text-accent-foreground"
              onClick={() => onZoomChange(scale - step)}
            >
              <Minus aria-hidden="true" className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{zoomOutLabel}</TooltipContent>
        </Tooltip>
        <span
          className="min-w-10 text-center text-xs font-medium text-muted-foreground tabular-nums"
          aria-live="polite"
        >
          {Math.round(scale)}%
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={zoomInLabel}
              disabled={disabled || scale >= 400}
              className="!h-7 !w-7 rounded-md text-foreground hover:bg-accent hover:text-accent-foreground"
              onClick={() => onZoomChange(scale + step)}
            >
              <Plus aria-hidden="true" className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{zoomInLabel}</TooltipContent>
        </Tooltip>
        <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              aria-label={fitLabel}
              aria-pressed={zoom === null}
              disabled={disabled}
              className={cn(
                "!h-7 rounded-md px-2 text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground",
                zoom === null && "bg-accent text-accent-foreground",
              )}
              onClick={() => onZoomChange(null)}
            >
              Fit
            </Button>
          </TooltipTrigger>
          <TooltipContent>{fitLabel}</TooltipContent>
        </Tooltip>
        <Button
          variant="ghost"
          size="xs"
          aria-pressed={zoom === 100}
          disabled={disabled}
          className={cn(
            "!h-7 rounded-md px-2 text-xs font-medium tabular-nums text-foreground hover:bg-accent hover:text-accent-foreground",
            zoom === 100 && "bg-accent text-accent-foreground",
          )}
          onClick={() => onZoomChange(100)}
        >
          100%
        </Button>
      </div>
    </TooltipProvider>
  );
}

const CONTROL_DOCK_CLASS =
  "inline-flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-xl border border-border bg-card/95 p-1 text-foreground shadow-md backdrop-blur-md " +
  "[&_button]:h-7 [&_button]:rounded-lg [&_button]:!border-transparent [&_button]:bg-transparent [&_button]:px-2.5 [&_button]:text-xs [&_button]:font-medium [&_button]:text-foreground " +
  "[&_button]:hover:bg-accent [&_button]:hover:text-accent-foreground " +
  "[&_button[data-size^=icon]]:w-7 [&_button[data-size^=icon]]:px-0";

/** Viewport-filling modal shell. Does not inspect or transform its children. */
export function MediaPreview({
  open,
  onOpenChange,
  title,
  titleContent,
  description,
  actions,
  children,
  controls,
  status,
  hint,
  className,
  viewportClassName,
  hideHeader = false,
}: MediaPreviewProps) {
  const t = useTranslations("Workbench");
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const returnFocusRef = React.useRef<HTMLElement | null>(null);
  const descriptionId = React.useId();
  const hasDescription = description !== undefined && description !== null && description !== "";
  const isDocumentSurface = Boolean(viewportClassName?.includes("bg-card"));
  const showBottomDescription = !isDocumentSurface && hasDescription;
  const hasFooter = controls != null || status != null || showBottomDescription;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-surface-ink/15 backdrop-blur-md" />
        <Dialog.Content
          ref={contentRef}
          aria-describedby={hasDescription ? descriptionId : undefined}
          className={cn(
            "fixed inset-0 z-50 flex h-dvh w-full flex-col overflow-hidden bg-transparent text-foreground outline-none",
            className,
          )}
          data-slot="media-preview"
          onEscapeKeyDown={(event) => {
            // Nested navigation handles Escape before the full-screen dialog.
            if (event.target instanceof Element && event.target.closest("[data-preview-escape-boundary]")) {
              event.preventDefault();
            }
          }}
          onOpenAutoFocus={(event) => {
            returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (actions != null || hideHeader) {
              event.preventDefault();
              contentRef.current?.focus({ preventScroll: true });
            }
          }}
          onCloseAutoFocus={(event) => {
            const target = returnFocusRef.current;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
            returnFocusRef.current = null;
          }}
        >
          {hideHeader ? (
            <>
              <Dialog.Title className="sr-only">{title}</Dialog.Title>
              {hasDescription && (
                <Dialog.Description id={descriptionId} className="sr-only">
                  {description}
                </Dialog.Description>
              )}
            </>
          ) : (
            <header
              className={cn(
                "flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:flex-nowrap sm:gap-3 sm:px-5",
                isDocumentSurface && "border-b border-border bg-card/95 backdrop-blur-md",
              )}
            >
              <div className="flex min-w-0 flex-1 items-center">
                <div
                  className={cn(
                    "flex min-w-0 max-w-full items-center gap-2",
                    isDocumentSurface
                      ? "flex-1"
                      : "min-h-8 rounded-lg border border-border/80 bg-card/90 px-3 py-1 shadow-xs backdrop-blur-md",
                  )}
                >
                  <Dialog.Title
                    className={cn(
                      "break-words text-[13px] font-semibold leading-snug tracking-[-0.01em] text-foreground [overflow-wrap:anywhere]",
                      titleContent != null && "sr-only",
                    )}
                  >
                    {title}
                  </Dialog.Title>
                  {titleContent}
                  {isDocumentSurface && hasDescription && (
                    <Dialog.Description id={descriptionId} asChild>
                      <div className="hidden min-w-0 shrink-0 text-xs text-muted-foreground tabular-nums sm:block">
                        <span aria-hidden="true" className="mr-2 text-border">
                          ·
                        </span>
                        {description}
                      </div>
                    </Dialog.Description>
                  )}
                </div>
              </div>
              <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5">
                {actions != null && <div className="flex min-w-0 flex-wrap items-center gap-1.5">{actions}</div>}
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Dialog.Close asChild>
                        <Button
                          variant="secondary"
                          size="icon-sm"
                          aria-label={t("mediaExitPreview")}
                          className="size-8 rounded-lg bg-card/90 shadow-xs backdrop-blur-md"
                        >
                          <X aria-hidden="true" className="size-4" />
                        </Button>
                      </Dialog.Close>
                    </TooltipTrigger>
                    <TooltipContent>{t("mediaExitPreview")} (Esc)</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
            </header>
          )}
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 overflow-auto bg-transparent px-4 py-2 text-foreground sm:px-5",
              viewportClassName,
            )}
            data-slot="media-preview-viewport"
          >
            {children}
          </div>
          {hasFooter && (
            <footer
              className={cn(
                "flex shrink-0 flex-col items-center gap-1.5 px-4 sm:px-5",
                isDocumentSurface ? "border-t border-border bg-card/95 py-2.5 backdrop-blur-md" : "pt-1 pb-4",
              )}
            >
              {controls != null && <div className={CONTROL_DOCK_CLASS}>{controls}</div>}
              {(showBottomDescription || status != null) && (
                <div className="flex max-w-[min(680px,92vw)] flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 rounded-lg border border-border/60 bg-card/85 px-3 py-1 text-center text-xs text-muted-foreground tabular-nums shadow-xs backdrop-blur-md">
                  {showBottomDescription && (
                    <Dialog.Description id={descriptionId} asChild>
                      <div className="max-w-full truncate">{description}</div>
                    </Dialog.Description>
                  )}
                  {status != null && <div className="max-w-full truncate">{status}</div>}
                </div>
              )}
            </footer>
          )}
          {hint != null && <span className="sr-only">{hint}</span>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

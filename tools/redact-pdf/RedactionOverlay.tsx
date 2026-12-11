"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import { CopyPlus, Trash2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { Button, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/index.tsx";
import { clampBox, MIN_BOX_SIZE, type RedactionBox, type RedactionStyle } from "./plan";

export interface RedactionOverlayProps {
  readonly pageNumber: number;
  readonly pageCount: number;
  readonly boxes: readonly RedactionBox[];
  readonly selectedId: string | null;
  readonly styleMode: RedactionStyle;
  readonly fillColor: string;
  readonly overlayLabel: string;
  readonly disabled?: boolean;
  readonly onSelect: (id: string | null) => void;
  readonly onAddBox: (box: RedactionBox) => void;
  readonly onUpdateBox: (box: RedactionBox) => void;
  readonly onDeleteBox: (id: string) => void;
  readonly onRepeatBox: (box: RedactionBox) => void;
}

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
type ResizeHandle = (typeof HANDLES)[number];

const HANDLE_LABELS: Record<ResizeHandle, string> = {
  nw: "top left",
  n: "top",
  ne: "top right",
  e: "right",
  se: "bottom right",
  s: "bottom",
  sw: "bottom left",
  w: "left",
};

const MIN_DRAW_SIZE = 0.008;
const NUDGE_STEP = 0.004;
const NUDGE_STEP_LARGE = 0.02;

type DraftRect = {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly currentX: number;
  readonly currentY: number;
};

type DragState = {
  readonly mode: "move" | ResizeHandle;
  readonly box: RedactionBox;
  readonly startClientX: number;
  readonly startClientY: number;
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function contrastingTextColor(hexColor: string): string {
  const clean = hexColor.trim().replace(/^#/, "");
  let r = 0;
  let g = 0;
  let b = 0;
  if (clean.length === 3) {
    r = Number.parseInt(clean[0] + clean[0], 16);
    g = Number.parseInt(clean[1] + clean[1], 16);
    b = Number.parseInt(clean[2] + clean[2], 16);
  } else if (clean.length === 6) {
    r = Number.parseInt(clean.slice(0, 2), 16);
    g = Number.parseInt(clean.slice(2, 4), 16);
    b = Number.parseInt(clean.slice(4, 6), 16);
  } else {
    return "#ffffff";
  }
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return "#ffffff";
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance >= 140 ? "#111214" : "#ffffff";
}

function releaseCapture(target: HTMLElement, pointerId: number) {
  if (target.hasPointerCapture(pointerId)) {
    target.releasePointerCapture(pointerId);
  }
}

export function RedactionOverlay({
  pageNumber,
  pageCount,
  boxes,
  selectedId,
  styleMode,
  fillColor,
  overlayLabel,
  disabled = false,
  onSelect,
  onAddBox,
  onUpdateBox,
  onDeleteBox,
  onRepeatBox,
}: RedactionOverlayProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [draft, setDraft] = useState<DraftRect | null>(null);

  const pageBoxes = boxes.filter((box) => box.page === pageNumber);
  const minBoxSize = Math.max(MIN_DRAW_SIZE, MIN_BOX_SIZE);
  const trimmedLabel = overlayLabel.trim();
  const labelColor = contrastingTextColor(fillColor);

  function normalizedPoint(event: PointerEvent<HTMLElement>): { x: number; y: number } | null {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height),
    };
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || event.button !== 0) return;
    const point = normalizedPoint(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraft({
      pointerId: event.pointerId,
      startX: point.x,
      startY: point.y,
      currentX: point.x,
      currentY: point.y,
    });
  }

  function handleCanvasPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!draft || draft.pointerId !== event.pointerId) return;
    const point = normalizedPoint(event);
    if (!point) return;
    setDraft({
      ...draft,
      currentX: point.x,
      currentY: point.y,
    });
  }

  function handleCanvasPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!draft || draft.pointerId !== event.pointerId) return;
    releaseCapture(event.currentTarget, event.pointerId);
    const x = Math.min(draft.startX, draft.currentX);
    const y = Math.min(draft.startY, draft.currentY);
    const width = Math.abs(draft.currentX - draft.startX);
    const height = Math.abs(draft.currentY - draft.startY);
    setDraft(null);

    if (width >= MIN_DRAW_SIZE && height >= MIN_DRAW_SIZE) {
      const created = clampBox({
        id: crypto.randomUUID(),
        page: pageNumber,
        x,
        y,
        width,
        height,
        source: "manual",
      });
      onAddBox(created);
      onSelect(created.id);
    } else {
      onSelect(null);
    }
  }

  function cancelDraft() {
    setDraft(null);
  }

  function moveBox(origin: RedactionBox, dx: number, dy: number) {
    const nextX = Math.min(Math.max(0, origin.x + dx), Math.max(0, 1 - origin.width));
    const nextY = Math.min(Math.max(0, origin.y + dy), Math.max(0, 1 - origin.height));
    onUpdateBox(clampBox({ ...origin, x: nextX, y: nextY }));
  }

  function resizeBox(origin: RedactionBox, handle: ResizeHandle, dx: number, dy: number) {
    let left = origin.x;
    let top = origin.y;
    let right = origin.x + origin.width;
    let bottom = origin.y + origin.height;
    if (handle.includes("w")) left = Math.max(0, Math.min(right - minBoxSize, left + dx));
    if (handle.includes("e")) right = Math.min(1, Math.max(left + minBoxSize, right + dx));
    if (handle.includes("n")) top = Math.max(0, Math.min(bottom - minBoxSize, top + dy));
    if (handle.includes("s")) bottom = Math.min(1, Math.max(top + minBoxSize, bottom + dy));
    onUpdateBox(
      clampBox({
        ...origin,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      }),
    );
  }

  function handleBoxKeyDown(event: KeyboardEvent<HTMLDivElement>, box: RedactionBox) {
    if (disabled) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      onDeleteBox(box.id);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onSelect(null);
      return;
    }
    const step = event.shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
    const deltas: Record<string, readonly [number, number]> = {
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    moveBox(box, delta[0], delta[1]);
  }

  function handleResizeKeyDown(event: KeyboardEvent<HTMLButtonElement>, box: RedactionBox, handle: ResizeHandle) {
    if (disabled) return;
    const step = event.shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
    const deltas: Record<string, readonly [number, number]> = {
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    resizeBox(box, handle, delta[0], delta[1]);
  }

  const draftLeft = draft ? Math.min(draft.startX, draft.currentX) : 0;
  const draftTop = draft ? Math.min(draft.startY, draft.currentY) : 0;
  const draftWidth = draft ? Math.abs(draft.currentX - draft.startX) : 0;
  const draftHeight = draft ? Math.abs(draft.currentY - draft.startY) : 0;
  const showDraft = draft !== null && (draftWidth > 0.002 || draftHeight > 0.002);

  return (
    <TooltipProvider>
      <div
        ref={canvasRef}
        className={`absolute inset-0 select-none ${disabled ? "" : "cursor-crosshair touch-none"}`}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={cancelDraft}
        onLostPointerCapture={cancelDraft}
      >
        {pageBoxes.map((box, index) => {
          const isSelected = box.id === selectedId;
          const toolbarPositionClass =
            box.y < 0.1 ? (box.y + box.height > 0.88 ? "top-1.5" : "top-full mt-2") : "bottom-full mb-2";
          const alignToolbarRight = box.x > 0.72;
          return (
            <div
              key={box.id}
              aria-label={`Redaction area ${index + 1}`}
              className={`absolute touch-none outline-none ${disabled ? "cursor-default" : "cursor-move"} ${
                isSelected
                  ? "z-20 ring-2 ring-primary ring-offset-1"
                  : "z-10 hover:ring-1 hover:ring-primary/70 focus-visible:ring-2 focus-visible:ring-primary"
              }`}
              role="application"
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.width * 100}%`,
                height: `${box.height * 100}%`,
              }}
              tabIndex={disabled ? -1 : 0}
              onFocus={() => {
                if (!disabled && !isSelected) onSelect(box.id);
              }}
              onKeyDown={(event) => handleBoxKeyDown(event, box)}
              onPointerDown={(event) => {
                event.stopPropagation();
                if (disabled || event.button !== 0) return;
                onSelect(box.id);
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
                dragRef.current = {
                  mode: "move",
                  box,
                  startClientX: event.clientX,
                  startClientY: event.clientY,
                };
              }}
              onPointerMove={(event) => {
                const drag = dragRef.current;
                if (!drag || drag.mode !== "move" || drag.box.id !== box.id) return;
                const rect = canvasRef.current?.getBoundingClientRect();
                if (!rect || rect.width <= 0 || rect.height <= 0) return;
                const dx = (event.clientX - drag.startClientX) / rect.width;
                const dy = (event.clientY - drag.startClientY) / rect.height;
                moveBox(drag.box, dx, dy);
              }}
              onPointerUp={(event) => {
                releaseCapture(event.currentTarget, event.pointerId);
                dragRef.current = null;
              }}
              onPointerCancel={() => {
                dragRef.current = null;
              }}
              onLostPointerCapture={() => {
                dragRef.current = null;
              }}
            >
              {styleMode === "solid" ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    backgroundColor: fillColor,
                    opacity: isSelected ? 0.85 : 0.92,
                  }}
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 border border-foreground/30 backdrop-blur-[2px]"
                  style={{
                    backgroundImage:
                      "repeating-conic-gradient(rgba(15, 23, 42, 0.24) 0% 25%, rgba(255, 255, 255, 0.48) 0% 50%)",
                    backgroundSize: "10px 10px",
                  }}
                />
              )}

              {styleMode === "solid" && trimmedLabel && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden px-1"
                >
                  <span
                    className="max-w-full truncate font-sans text-[10px] font-bold uppercase tracking-wider leading-none"
                    style={{ color: labelColor }}
                  >
                    {trimmedLabel}
                  </span>
                </div>
              )}

              {isSelected &&
                !disabled &&
                HANDLES.filter((handle) => {
                  if (handle.length === 2) return true;
                  if (handle === "n" || handle === "s") return box.width >= 0.06;
                  return box.height >= 0.04;
                }).map((handle) => (
                  <button
                    key={handle}
                    aria-label={`Resize redaction ${HANDLE_LABELS[handle]}`}
                    className={`absolute touch-none border-[1.5px] border-primary bg-card shadow-sm hover:bg-primary before:absolute before:inset-[-8px] before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                      handle.length === 2
                        ? "size-2 rounded-[2px]"
                        : handle === "n" || handle === "s"
                          ? "h-1.5 w-4 rounded-full"
                          : "h-4 w-1.5 rounded-full"
                    }`}
                    style={{
                      left: handle.includes("w") ? "0%" : handle.includes("e") ? "100%" : "50%",
                      top: handle.includes("n") ? "0%" : handle.includes("s") ? "100%" : "50%",
                      transform: "translate(-50%, -50%)",
                      cursor: `${handle}-resize`,
                    }}
                    type="button"
                    onKeyDown={(event) => handleResizeKeyDown(event, box, handle)}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      if (disabled || event.button !== 0) return;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      dragRef.current = {
                        mode: handle,
                        box,
                        startClientX: event.clientX,
                        startClientY: event.clientY,
                      };
                    }}
                    onPointerMove={(event) => {
                      const drag = dragRef.current;
                      if (!drag || drag.mode !== handle || drag.box.id !== box.id) return;
                      const rect = canvasRef.current?.getBoundingClientRect();
                      if (!rect || rect.width <= 0 || rect.height <= 0) return;
                      const dx = (event.clientX - drag.startClientX) / rect.width;
                      const dy = (event.clientY - drag.startClientY) / rect.height;
                      resizeBox(drag.box, handle, dx, dy);
                    }}
                    onPointerUp={(event) => {
                      releaseCapture(event.currentTarget, event.pointerId);
                      dragRef.current = null;
                    }}
                    onPointerCancel={() => {
                      dragRef.current = null;
                    }}
                    onLostPointerCapture={() => {
                      dragRef.current = null;
                    }}
                  />
                ))}

              {isSelected && !disabled && (
                <div
                  className={`absolute z-30 flex items-center gap-0.5 rounded-lg border border-border bg-card p-1 shadow-md ${toolbarPositionClass} ${alignToolbarRight ? "right-0" : "left-0"}`}
                  onClick={(event) => event.stopPropagation()}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  {pageCount > 1 && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={toolText("workspace.repeatAllPages")}
                          size="icon-xs"
                          variant="ghost"
                          onClick={(event) => {
                            event.stopPropagation();
                            onRepeatBox(box);
                          }}
                          onPointerDown={(event) => event.stopPropagation()}
                        >
                          <CopyPlus aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{toolText("workspace.repeatAllPages")}</TooltipContent>
                    </Tooltip>
                  )}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={toolText("workspace.removeRedaction")}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        size="icon-xs"
                        variant="ghost"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeleteBox(box.id);
                        }}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{toolText("workspace.removeRedaction")}</TooltipContent>
                  </Tooltip>
                </div>
              )}
            </div>
          );
        })}

        {showDraft && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-30 border-2 border-dashed border-primary bg-primary/20"
            style={{
              left: `${draftLeft * 100}%`,
              top: `${draftTop * 100}%`,
              width: `${draftWidth * 100}%`,
              height: `${draftHeight * 100}%`,
            }}
          />
        )}
      </div>
    </TooltipProvider>
  );
}

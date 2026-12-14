"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import { Check, CopyPlus, Trash2 } from "lucide-react";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";

import { Button, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/index.tsx";
import { clampPlacement, DEFAULT_INK_COLOR, MIN_PLACEMENT_SIZE, type PlacementKind, type SignPlacement } from "./plan";

export interface SignOverlayProps {
  readonly pageNumber: number;
  readonly pageCount: number;
  readonly placements: readonly SignPlacement[];
  readonly selectedId: string | null;
  readonly activeTool: PlacementKind | null;
  readonly disabled?: boolean;
  readonly onSelect: (id: string | null) => void;
  readonly onPlaceAt: (pageIndex: number, normX: number, normY: number) => void;
  readonly onUpdatePlacement: (placement: SignPlacement) => void;
  readonly onDeletePlacement: (id: string) => void;
  readonly onRepeatPlacement: (placement: SignPlacement) => void;
}

const HANDLES = ["nw", "ne", "se", "sw"] as const;
type ResizeHandle = (typeof HANDLES)[number];

const HANDLE_LABELS: Record<ResizeHandle, string> = {
  nw: "top left",
  ne: "top right",
  se: "bottom right",
  sw: "bottom left",
};

const NUDGE_STEP = 0.005;
const NUDGE_STEP_LARGE = 0.02;

type DragState = {
  readonly mode: "move" | ResizeHandle;
  readonly placement: SignPlacement;
  readonly startClientX: number;
  readonly startClientY: number;
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function releaseCapture(target: HTMLElement, pointerId: number) {
  if (target.hasPointerCapture(pointerId)) {
    target.releasePointerCapture(pointerId);
  }
}

export function SignOverlay({
  pageNumber,
  pageCount,
  placements,
  selectedId,
  activeTool,
  disabled = false,
  onSelect,
  onPlaceAt,
  onUpdatePlacement,
  onDeletePlacement,
  onRepeatPlacement,
}: SignOverlayProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const pageIndex = pageNumber - 1;
  const pagePlacements = placements.filter((item) => item.pageIndex === pageIndex);

  function movePlacement(origin: SignPlacement, dx: number, dy: number) {
    const nextX = Math.min(Math.max(0, origin.x + dx), Math.max(0, 1 - origin.width));
    const nextY = Math.min(Math.max(0, origin.y + dy), Math.max(0, 1 - origin.height));
    onUpdatePlacement(clampPlacement({ ...origin, x: nextX, y: nextY }));
  }

  function resizePlacement(origin: SignPlacement, handle: ResizeHandle, dx: number, dy: number) {
    let left = origin.x;
    let top = origin.y;
    let right = origin.x + origin.width;
    let bottom = origin.y + origin.height;
    if (handle.includes("w")) left = Math.max(0, Math.min(right - MIN_PLACEMENT_SIZE, left + dx));
    if (handle.includes("e")) right = Math.min(1, Math.max(left + MIN_PLACEMENT_SIZE, right + dx));
    if (handle.includes("n")) top = Math.max(0, Math.min(bottom - MIN_PLACEMENT_SIZE, top + dy));
    if (handle.includes("s")) bottom = Math.min(1, Math.max(top + MIN_PLACEMENT_SIZE, bottom + dy));
    onUpdatePlacement(
      clampPlacement({
        ...origin,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      }),
    );
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || event.button !== 0) return;
    if (!activeTool) {
      onSelect(null);
      return;
    }
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const x = clamp01((event.clientX - rect.left) / rect.width);
    const y = clamp01((event.clientY - rect.top) / rect.height);
    onPlaceAt(pageIndex, x, y);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>, placement: SignPlacement) {
    if (disabled) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      onDeletePlacement(placement.id);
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
    movePlacement(placement, delta[0], delta[1]);
  }

  return (
    <TooltipProvider>
      <div
        ref={canvasRef}
        className={`absolute inset-0 select-none ${disabled ? "" : activeTool ? "cursor-copy touch-none" : "cursor-default"}`}
        onPointerDown={handleCanvasPointerDown}
      >
        {pagePlacements.map((placement, index) => {
          const isSelected = placement.id === selectedId;
          const toolbarPositionClass =
            placement.y < 0.1
              ? placement.y + placement.height > 0.88
                ? "top-1.5"
                : "top-full mt-2"
              : "bottom-full mb-2";
          const alignToolbarRight = placement.x > 0.72;
          const ink = placement.color ?? DEFAULT_INK_COLOR;

          return (
            <div
              key={placement.id}
              aria-label={`${placement.kind} ${index + 1}`}
              className={`absolute touch-none rounded-sm outline-none ${disabled ? "cursor-default" : "cursor-move"} ${
                isSelected
                  ? "z-20 bg-primary/5 ring-2 ring-primary ring-offset-1"
                  : "z-10 border border-dashed border-primary/45 hover:border-primary hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-primary"
              }`}
              role="application"
              style={{
                left: `${placement.x * 100}%`,
                top: `${placement.y * 100}%`,
                width: `${placement.width * 100}%`,
                height: `${placement.height * 100}%`,
              }}
              tabIndex={disabled ? -1 : 0}
              onFocus={() => {
                if (!disabled && !isSelected) onSelect(placement.id);
              }}
              onKeyDown={(event) => handleKeyDown(event, placement)}
              onPointerDown={(event) => {
                event.stopPropagation();
                if (disabled || event.button !== 0) return;
                onSelect(placement.id);
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
                dragRef.current = {
                  mode: "move",
                  placement,
                  startClientX: event.clientX,
                  startClientY: event.clientY,
                };
              }}
              onPointerMove={(event) => {
                const drag = dragRef.current;
                if (!drag || drag.mode !== "move" || drag.placement.id !== placement.id) return;
                const rect = canvasRef.current?.getBoundingClientRect();
                if (!rect || rect.width <= 0 || rect.height <= 0) return;
                const dx = (event.clientX - drag.startClientX) / rect.width;
                const dy = (event.clientY - drag.startClientY) / rect.height;
                movePlacement(drag.placement, dx, dy);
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
              {placement.kind === "signature" && placement.dataUrl ? (
                <img
                  alt={placement.label ?? toolText("workspace.kindSignature")}
                  className="pointer-events-none size-full object-contain"
                  draggable={false}
                  src={placement.dataUrl}
                />
              ) : placement.kind === "checkmark" ? (
                <div className="pointer-events-none flex size-full items-center justify-center">
                  <Check aria-hidden="true" className="size-4/5" strokeWidth={2.75} style={{ color: ink }} />
                </div>
              ) : (
                <div className="pointer-events-none flex size-full items-center overflow-hidden px-1">
                  <span
                    className="w-full truncate font-sans font-medium leading-tight"
                    style={{
                      color: ink,
                      fontSize: "clamp(10px, 1.4vw, 18px)",
                    }}
                  >
                    {placement.text || ""}
                  </span>
                </div>
              )}

              {isSelected &&
                !disabled &&
                HANDLES.map((handle) => (
                  <button
                    key={handle}
                    aria-label={`Resize ${HANDLE_LABELS[handle]}`}
                    className="absolute size-2.5 touch-none rounded-[2px] border-[1.5px] border-primary bg-card shadow-sm hover:bg-primary before:absolute before:inset-[-8px] before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    style={{
                      left: handle.includes("w") ? "0%" : "100%",
                      top: handle.includes("n") ? "0%" : "100%",
                      transform: "translate(-50%, -50%)",
                      cursor: `${handle}-resize`,
                    }}
                    type="button"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      if (disabled || event.button !== 0) return;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      dragRef.current = {
                        mode: handle,
                        placement,
                        startClientX: event.clientX,
                        startClientY: event.clientY,
                      };
                    }}
                    onPointerMove={(event) => {
                      const drag = dragRef.current;
                      if (!drag || drag.mode !== handle || drag.placement.id !== placement.id) return;
                      const rect = canvasRef.current?.getBoundingClientRect();
                      if (!rect || rect.width <= 0 || rect.height <= 0) return;
                      const dx = (event.clientX - drag.startClientX) / rect.width;
                      const dy = (event.clientY - drag.startClientY) / rect.height;
                      resizePlacement(drag.placement, handle, dx, dy);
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
                            onRepeatPlacement(placement);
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
                        aria-label={toolText("workspace.removePlacement")}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        size="icon-xs"
                        variant="ghost"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeletePlacement(placement.id);
                        }}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{toolText("workspace.removePlacement")}</TooltipContent>
                  </Tooltip>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </TooltipProvider>
  );
}

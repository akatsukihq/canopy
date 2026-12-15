"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import { Check, Copy, StickyNote, Trash2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import type { ToolPageTextItem } from "@/lib/tool-framework/workerProtocol";
import {
  clampAnnotation,
  MIN_ANNOTATION_SIZE,
  translateAnnotation,
  type AnnotationKind,
  type DetectedFormField,
  type FormFieldValue,
  type FormValuesMap,
  type NormalizedPoint,
  type PdfAnnotation,
  type StudioMode,
  type TableRegion,
} from "./plan";

export type ActiveAnnotateTool = "select" | AnnotationKind;

export interface EditorOverlayProps {
  readonly mode: StudioMode;
  readonly pageNumber: number;
  readonly disabled?: boolean;
  // Forms
  readonly fields: readonly DetectedFormField[];
  readonly formValues: FormValuesMap;
  readonly selectedFieldName: string | null;
  readonly onSelectField: (name: string | null) => void;
  readonly onFormValueChange: (name: string, value: FormFieldValue) => void;
  // Annotations
  readonly annotations: readonly PdfAnnotation[];
  readonly selectedAnnotationId: string | null;
  readonly activeAnnotateTool: ActiveAnnotateTool;
  readonly activeColor: string;
  readonly activeStrokeWidth: number;
  readonly activeFontSize: number;
  readonly onSelectAnnotation: (id: string | null) => void;
  readonly onAddAnnotation: (annotation: PdfAnnotation) => void;
  readonly onUpdateAnnotation: (annotation: PdfAnnotation, commitHistory?: boolean) => void;
  readonly onDeleteAnnotation: (id: string) => void;
  readonly onDuplicateAnnotation: (annotation: PdfAnnotation) => void;
  // Table extraction
  readonly tableRegion: TableRegion | null;
  readonly tableRegionPage: number | null;
  readonly pageTextItems: readonly ToolPageTextItem[];
  readonly onTableRegionChange: (pageNumber: number, region: TableRegion | null) => void;
}

const HANDLES = ["nw", "ne", "se", "sw"] as const;
type ResizeHandle = (typeof HANDLES)[number];

const HANDLE_LABELS: Record<ResizeHandle, string> = {
  nw: "top left",
  ne: "top right",
  se: "bottom right",
  sw: "bottom left",
};

const EMPTY_SELECT_SENTINEL = "__pdf_editor_empty__";
const NUDGE_STEP = 0.005;
const NUDGE_STEP_LARGE = 0.02;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function releaseCapture(target: HTMLElement, pointerId: number) {
  if (target.hasPointerCapture(pointerId)) {
    target.releasePointerCapture(pointerId);
  }
}

type AnnotationDragState = {
  readonly mode: "move" | ResizeHandle;
  readonly annotation: PdfAnnotation;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly moved: boolean;
};

type DrawDraft =
  | { readonly kind: "highlight" | "rect"; readonly start: NormalizedPoint; readonly current: NormalizedPoint }
  | { readonly kind: "arrow"; readonly start: NormalizedPoint; readonly current: NormalizedPoint }
  | { readonly kind: "ink"; readonly points: readonly NormalizedPoint[] }
  | { readonly kind: "table"; readonly start: NormalizedPoint; readonly current: NormalizedPoint };

type RegionDragState = {
  readonly mode: "move" | ResizeHandle;
  readonly region: TableRegion;
  readonly startClientX: number;
  readonly startClientY: number;
};

export function EditorOverlay({
  mode,
  pageNumber,
  disabled = false,
  fields,
  formValues,
  selectedFieldName,
  onSelectField,
  onFormValueChange,
  annotations,
  selectedAnnotationId,
  activeAnnotateTool,
  activeColor,
  activeStrokeWidth,
  activeFontSize,
  onSelectAnnotation,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onDuplicateAnnotation,
  tableRegion,
  tableRegionPage,
  pageTextItems,
  onTableRegionChange,
}: EditorOverlayProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const canvasRef = useRef<HTMLDivElement>(null);
  const annDragRef = useRef<AnnotationDragState | null>(null);
  const regionDragRef = useRef<RegionDragState | null>(null);
  const [drawDraft, setDrawDraft] = useState<DrawDraft | null>(null);

  const pageIndex = pageNumber - 1;
  const pageAnnotations = annotations.filter((item) => item.pageIndex === pageIndex);
  const activeTableRegion = tableRegionPage === pageNumber ? tableRegion : null;

  function toNormalizedPoint(clientX: number, clientY: number): NormalizedPoint | null {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    };
  }

  function resizeAnnotation(origin: PdfAnnotation, handle: ResizeHandle, dx: number, dy: number, commit: boolean) {
    let left = origin.x;
    let top = origin.y;
    let right = origin.x + origin.width;
    let bottom = origin.y + origin.height;
    if (handle.includes("w")) left = Math.max(0, Math.min(right - MIN_ANNOTATION_SIZE, left + dx));
    if (handle.includes("e")) right = Math.min(1, Math.max(left + MIN_ANNOTATION_SIZE, right + dx));
    if (handle.includes("n")) top = Math.max(0, Math.min(bottom - MIN_ANNOTATION_SIZE, top + dy));
    if (handle.includes("s")) bottom = Math.min(1, Math.max(top + MIN_ANNOTATION_SIZE, bottom + dy));

    if (origin.kind === "arrow" && origin.start && origin.end) {
      const scaleX = (right - left) / Math.max(1e-5, origin.width);
      const scaleY = (bottom - top) / Math.max(1e-5, origin.height);
      onUpdateAnnotation(
        clampAnnotation({
          ...origin,
          start: {
            x: left + (origin.start.x - origin.x) * scaleX,
            y: top + (origin.start.y - origin.y) * scaleY,
          },
          end: {
            x: left + (origin.end.x - origin.x) * scaleX,
            y: top + (origin.end.y - origin.y) * scaleY,
          },
        }),
        commit,
      );
      return;
    }

    onUpdateAnnotation(
      clampAnnotation({
        ...origin,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      }),
      commit,
    );
  }

  function resizeTableRegion(origin: TableRegion, handle: ResizeHandle, dx: number, dy: number) {
    let left = origin.x;
    let top = origin.y;
    let right = origin.x + origin.width;
    let bottom = origin.y + origin.height;
    const minSize = 0.03;
    if (handle.includes("w")) left = Math.max(0, Math.min(right - minSize, left + dx));
    if (handle.includes("e")) right = Math.min(1, Math.max(left + minSize, right + dx));
    if (handle.includes("n")) top = Math.max(0, Math.min(bottom - minSize, top + dy));
    if (handle.includes("s")) bottom = Math.min(1, Math.max(top + minSize, bottom + dy));
    onTableRegionChange(pageNumber, {
      x: Number(left.toFixed(5)),
      y: Number(top.toFixed(5)),
      width: Number((right - left).toFixed(5)),
      height: Number((bottom - top).toFixed(5)),
    });
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || event.button !== 0) return;

    if (mode === "forms") {
      onSelectField(null);
      return;
    }

    const pt = toNormalizedPoint(event.clientX, event.clientY);
    if (!pt) return;

    if (mode === "tables") {
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrawDraft({ kind: "table", start: pt, current: pt });
      return;
    }

    // Annotate mode
    if (activeAnnotateTool === "select") {
      onSelectAnnotation(null);
      return;
    }

    if (activeAnnotateTool === "text") {
      const width = 0.28;
      const height = 0.055;
      onAddAnnotation(
        clampAnnotation({
          id: crypto.randomUUID(),
          kind: "text",
          pageIndex,
          x: pt.x - width / 2,
          y: pt.y - height / 2,
          width,
          height,
          color: activeColor,
          fontSize: activeFontSize,
          text: toolText("workspace.defaultTextValue"),
        }),
      );
      return;
    }

    if (activeAnnotateTool === "note") {
      const width = 0.24;
      const height = 0.13;
      onAddAnnotation(
        clampAnnotation({
          id: crypto.randomUUID(),
          kind: "note",
          pageIndex,
          x: pt.x - width / 2,
          y: pt.y - height / 2,
          width,
          height,
          color: "#fef08a",
          fontSize: 10,
          title: toolText("workspace.noteTitlePlaceholder"),
          text: toolText("workspace.defaultNoteBody"),
        }),
      );
      return;
    }

    if (activeAnnotateTool === "checkmark") {
      const width = 0.045;
      const height = 0.04;
      onAddAnnotation(
        clampAnnotation({
          id: crypto.randomUUID(),
          kind: "checkmark",
          pageIndex,
          x: pt.x - width / 2,
          y: pt.y - height / 2,
          width,
          height,
          color: activeColor,
          strokeWidth: activeStrokeWidth,
        }),
      );
      return;
    }

    if (activeAnnotateTool === "highlight" || activeAnnotateTool === "rect") {
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrawDraft({ kind: activeAnnotateTool, start: pt, current: pt });
      return;
    }

    if (activeAnnotateTool === "arrow") {
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrawDraft({ kind: "arrow", start: pt, current: pt });
      return;
    }

    if (activeAnnotateTool === "ink") {
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrawDraft({ kind: "ink", points: [pt] });
    }
  }

  function handleCanvasPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!drawDraft) return;
    const pt = toNormalizedPoint(event.clientX, event.clientY);
    if (!pt) return;

    if (drawDraft.kind === "ink") {
      const last = drawDraft.points[drawDraft.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.0035) {
        setDrawDraft({ kind: "ink", points: [...drawDraft.points, pt] });
      }
    } else {
      setDrawDraft({ ...drawDraft, current: pt });
    }
  }

  function finalizeDrawDraft(event: PointerEvent<HTMLDivElement>) {
    releaseCapture(event.currentTarget, event.pointerId);
    if (!drawDraft) return;
    const draft = drawDraft;
    setDrawDraft(null);

    if (draft.kind === "table") {
      const x = Math.min(draft.start.x, draft.current.x);
      const y = Math.min(draft.start.y, draft.current.y);
      const width = Math.abs(draft.current.x - draft.start.x);
      const height = Math.abs(draft.current.y - draft.start.y);
      if (width >= 0.025 && height >= 0.02) {
        onTableRegionChange(pageNumber, {
          x: Number(x.toFixed(5)),
          y: Number(y.toFixed(5)),
          width: Number(width.toFixed(5)),
          height: Number(height.toFixed(5)),
        });
      }
      return;
    }

    if (draft.kind === "highlight" || draft.kind === "rect") {
      const rawW = Math.abs(draft.current.x - draft.start.x);
      const rawH = Math.abs(draft.current.y - draft.start.y);
      const width = rawW < 0.015 ? (draft.kind === "highlight" ? 0.24 : 0.16) : rawW;
      const height = rawH < 0.012 ? (draft.kind === "highlight" ? 0.028 : 0.08) : rawH;
      const x = rawW < 0.015 ? draft.start.x : Math.min(draft.start.x, draft.current.x);
      const y = rawH < 0.012 ? draft.start.y - height / 2 : Math.min(draft.start.y, draft.current.y);

      onAddAnnotation(
        clampAnnotation({
          id: crypto.randomUUID(),
          kind: draft.kind,
          pageIndex,
          x,
          y,
          width,
          height,
          color: activeColor,
          opacity: draft.kind === "highlight" ? 0.38 : 1,
          strokeWidth: activeStrokeWidth,
        }),
      );
      return;
    }

    if (draft.kind === "arrow") {
      const dist = Math.hypot(draft.current.x - draft.start.x, draft.current.y - draft.start.y);
      const end = dist < 0.02 ? { x: clamp01(draft.start.x + 0.14), y: clamp01(draft.start.y - 0.06) } : draft.current;
      onAddAnnotation(
        clampAnnotation({
          id: crypto.randomUUID(),
          kind: "arrow",
          pageIndex,
          x: Math.min(draft.start.x, end.x),
          y: Math.min(draft.start.y, end.y),
          width: Math.abs(end.x - draft.start.x),
          height: Math.abs(end.y - draft.start.y),
          color: activeColor,
          strokeWidth: activeStrokeWidth,
          start: draft.start,
          end,
        }),
      );
      return;
    }

    if (draft.kind === "ink" && draft.points.length >= 2) {
      onAddAnnotation(
        clampAnnotation({
          id: crypto.randomUUID(),
          kind: "ink",
          pageIndex,
          x: 0,
          y: 0,
          width: 0.1,
          height: 0.1,
          color: activeColor,
          strokeWidth: activeStrokeWidth,
          points: draft.points,
        }),
      );
    }
  }

  function handleAnnotationKeyDown(event: KeyboardEvent<HTMLDivElement>, annotation: PdfAnnotation) {
    if (disabled || mode !== "annotate") return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      onDeleteAnnotation(annotation.id);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onSelectAnnotation(null);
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
    onUpdateAnnotation(translateAnnotation(annotation, delta[0], delta[1]), true);
  }

  const cursorClass = disabled
    ? "cursor-default"
    : mode === "tables"
      ? "cursor-crosshair touch-none"
      : mode === "annotate" && activeAnnotateTool !== "select"
        ? activeAnnotateTool === "text" || activeAnnotateTool === "note" || activeAnnotateTool === "checkmark"
          ? "cursor-copy touch-none"
          : "cursor-crosshair touch-none"
        : "cursor-default";

  // Gather SVG vector annotations (arrows + ink + active draft)
  const vectorAnnotations = pageAnnotations.filter((item) => item.kind === "arrow" || item.kind === "ink");

  // Highlighted text spans inside active table region
  const capturedTextItems =
    mode === "tables" && activeTableRegion
      ? pageTextItems.filter((item) => {
          if (!item.str.trim()) return false;
          const cx = item.x + item.width / 2;
          const cy = item.y + item.height / 2;
          return (
            cx >= activeTableRegion.x &&
            cx <= activeTableRegion.x + activeTableRegion.width &&
            cy >= activeTableRegion.y &&
            cy <= activeTableRegion.y + activeTableRegion.height
          );
        })
      : [];

  return (
    <TooltipProvider>
      <div
        ref={canvasRef}
        className={`absolute inset-0 select-none ${cursorClass}`}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={finalizeDrawDraft}
        onPointerCancel={(event) => {
          releaseCapture(event.currentTarget, event.pointerId);
          setDrawDraft(null);
        }}
      >
        {/* 1. Vector layer for Arrows, Ink strokes, and active drag drafts */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
        >
          {vectorAnnotations.map((annotation) => {
            if (annotation.kind === "arrow" && annotation.start && annotation.end) {
              const x1 = annotation.start.x * 100;
              const y1 = annotation.start.y * 100;
              const x2 = annotation.end.x * 100;
              const y2 = annotation.end.y * 100;
              const angle = Math.atan2(y2 - y1, x2 - x1);
              const headLen = Math.max(1.6, (annotation.strokeWidth ?? 2) * 0.75);
              const spread = Math.PI / 6;
              const wx1 = x2 - headLen * Math.cos(angle - spread);
              const wy1 = y2 - headLen * Math.sin(angle - spread);
              const wx2 = x2 - headLen * Math.cos(angle + spread);
              const wy2 = y2 - headLen * Math.sin(angle + spread);
              return (
                <g
                  key={annotation.id}
                  stroke={annotation.color}
                  strokeLinecap="round"
                  strokeWidth={(annotation.strokeWidth ?? 2) * 0.18}
                >
                  <line x1={x1} y1={y1} x2={x2} y2={y2} />
                  <line x1={x2} y1={y2} x2={wx1} y2={wy1} />
                  <line x1={x2} y1={y2} x2={wx2} y2={wy2} />
                </g>
              );
            }
            if (annotation.kind === "ink" && annotation.points && annotation.points.length >= 2) {
              const pts = annotation.points
                .map((pt) => `${(pt.x * 100).toFixed(2)},${(pt.y * 100).toFixed(2)}`)
                .join(" ");
              return (
                <polyline
                  key={annotation.id}
                  fill="none"
                  points={pts}
                  stroke={annotation.color}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={(annotation.strokeWidth ?? 2) * 0.18}
                />
              );
            }
            return null;
          })}

          {drawDraft?.kind === "arrow" && (
            <line
              stroke={activeColor}
              strokeDasharray="1.2 0.8"
              strokeLinecap="round"
              strokeWidth={activeStrokeWidth * 0.18}
              x1={drawDraft.start.x * 100}
              y1={drawDraft.start.y * 100}
              x2={drawDraft.current.x * 100}
              y2={drawDraft.current.y * 100}
            />
          )}

          {drawDraft?.kind === "ink" && drawDraft.points.length >= 2 && (
            <polyline
              fill="none"
              points={drawDraft.points.map((pt) => `${(pt.x * 100).toFixed(2)},${(pt.y * 100).toFixed(2)}`).join(" ")}
              stroke={activeColor}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={activeStrokeWidth * 0.18}
            />
          )}
        </svg>

        {/* 2. Active rectangular draft preview (highlight, rect, or table selection) */}
        {drawDraft && (drawDraft.kind === "highlight" || drawDraft.kind === "rect" || drawDraft.kind === "table") && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute ${
              drawDraft.kind === "table"
                ? "border-2 border-dashed border-primary bg-primary/10"
                : drawDraft.kind === "rect"
                  ? "border-2 border-dashed"
                  : ""
            }`}
            style={{
              left: `${Math.min(drawDraft.start.x, drawDraft.current.x) * 100}%`,
              top: `${Math.min(drawDraft.start.y, drawDraft.current.y) * 100}%`,
              width: `${Math.abs(drawDraft.current.x - drawDraft.start.x) * 100}%`,
              height: `${Math.abs(drawDraft.current.y - drawDraft.start.y) * 100}%`,
              ...(drawDraft.kind === "highlight"
                ? { backgroundColor: activeColor, opacity: 0.38 }
                : drawDraft.kind === "rect"
                  ? { borderColor: activeColor }
                  : {}),
            }}
          />
        )}

        {/* 3. Interactive Form Field Overlays (interactive in Forms mode; passive display otherwise) */}
        {fields.map((field) => {
          const currentValue = Object.hasOwn(formValues, field.name) ? formValues[field.name]! : field.value;
          const isFieldSelected = mode === "forms" && selectedFieldName === field.name;

          return field.widgets
            .filter((widget) => widget.pageIndex === pageIndex)
            .map((widget, widgetIndex) => {
              const interactive = mode === "forms" && !disabled && !field.readOnly;
              const widgetKey = `${field.name}-${widgetIndex}`;

              if (field.kind === "checkbox") {
                const checked = Boolean(currentValue);
                return (
                  <button
                    key={widgetKey}
                    aria-checked={checked}
                    aria-label={field.label}
                    className={`absolute flex items-center justify-center rounded-[3px] border bg-white transition-colors ${
                      interactive
                        ? isFieldSelected
                          ? "z-20 cursor-pointer border-primary ring-2 ring-primary/35"
                          : "z-10 cursor-pointer border-primary/55 hover:border-primary hover:bg-accent/30"
                        : "pointer-events-none z-5 border-transparent"
                    }`}
                    disabled={!interactive}
                    role="checkbox"
                    style={{
                      left: `${widget.x * 100}%`,
                      top: `${widget.y * 100}%`,
                      width: `${Math.max(widget.width, 0.022) * 100}%`,
                      height: `${Math.max(widget.height, 0.018) * 100}%`,
                    }}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!interactive) return;
                      onSelectField(field.name);
                      onFormValueChange(field.name, !checked);
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    {checked && <Check aria-hidden="true" className="size-3/4 text-primary" strokeWidth={3} />}
                  </button>
                );
              }

              if (field.kind === "radio") {
                const optionValue = widget.optionValue ?? field.options?.[widgetIndex] ?? "";
                const checked = currentValue === optionValue;
                return (
                  <button
                    key={widgetKey}
                    aria-checked={checked}
                    aria-label={`${field.label}: ${optionValue}`}
                    className={`absolute flex items-center justify-center rounded-[4px] border bg-white transition-colors ${
                      interactive
                        ? isFieldSelected
                          ? "z-20 cursor-pointer border-primary ring-2 ring-primary/35"
                          : "z-10 cursor-pointer border-primary/55 hover:border-primary hover:bg-accent/30"
                        : "pointer-events-none z-5 border-transparent"
                    }`}
                    disabled={!interactive}
                    role="radio"
                    style={{
                      left: `${widget.x * 100}%`,
                      top: `${widget.y * 100}%`,
                      width: `${Math.max(widget.width, 0.022) * 100}%`,
                      height: `${Math.max(widget.height, 0.018) * 100}%`,
                    }}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!interactive) return;
                      onSelectField(field.name);
                      onFormValueChange(field.name, optionValue);
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    {checked && <span className="size-1/2 rounded-[2px] bg-primary" />}
                  </button>
                );
              }

              if (field.kind === "dropdown" && !field.multiselect && field.options?.length) {
                const selectedStr = typeof currentValue === "string" ? currentValue : "";
                if (!interactive) {
                  return (
                    <div
                      key={widgetKey}
                      className="pointer-events-none absolute z-5 flex items-center overflow-hidden bg-white px-1.5 text-[11px] font-medium text-slate-900"
                      style={{
                        left: `${widget.x * 100}%`,
                        top: `${widget.y * 100}%`,
                        width: `${widget.width * 100}%`,
                        height: `${widget.height * 100}%`,
                      }}
                    >
                      <span className="truncate">{selectedStr}</span>
                    </div>
                  );
                }
                return (
                  <div
                    key={widgetKey}
                    className={`absolute ${isFieldSelected ? "z-20" : "z-10"}`}
                    style={{
                      left: `${widget.x * 100}%`,
                      top: `${widget.y * 100}%`,
                      width: `${widget.width * 100}%`,
                      height: `${widget.height * 100}%`,
                    }}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      onSelectField(field.name);
                    }}
                  >
                    <Select
                      value={selectedStr || EMPTY_SELECT_SENTINEL}
                      onValueChange={(next) => {
                        onSelectField(field.name);
                        onFormValueChange(field.name, next === EMPTY_SELECT_SENTINEL ? "" : next);
                      }}
                    >
                      <SelectTrigger
                        aria-label={field.label}
                        className={`!h-full !min-h-0 w-full rounded-[4px] !bg-white !px-1.5 text-[11px] text-slate-900 ${
                          isFieldSelected
                            ? "border-primary ring-2 ring-primary/30"
                            : "border-primary/50 hover:border-primary"
                        }`}
                        size="xs"
                      >
                        <SelectValue placeholder={toolText("workspace.selectPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={EMPTY_SELECT_SENTINEL}>{toolText("workspace.clearSelection")}</SelectItem>
                        {field.options.map((option) => (
                          <SelectItem key={option} value={option}>
                            {option}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              }

              // Text field or OptionList fallback overlay
              const textVal = Array.isArray(currentValue)
                ? currentValue.join(", ")
                : typeof currentValue === "string"
                  ? currentValue
                  : "";

              if (!interactive) {
                return (
                  <div
                    key={widgetKey}
                    className="pointer-events-none absolute z-5 flex items-center overflow-hidden bg-white px-1.5 text-[11px] text-slate-900"
                    style={{
                      left: `${widget.x * 100}%`,
                      top: `${widget.y * 100}%`,
                      width: `${widget.width * 100}%`,
                      height: `${widget.height * 100}%`,
                    }}
                  >
                    <span className="truncate">{textVal}</span>
                  </div>
                );
              }

              if (field.multiline) {
                return (
                  <textarea
                    key={widgetKey}
                    aria-label={field.label}
                    className={`absolute resize-none rounded-[4px] border bg-white px-1.5 py-0.5 font-sans text-[11px] leading-snug text-slate-900 outline-none transition-colors ${
                      isFieldSelected
                        ? "z-20 border-primary ring-2 ring-primary/30"
                        : "z-10 border-primary/50 hover:border-primary"
                    }`}
                    style={{
                      left: `${widget.x * 100}%`,
                      top: `${widget.y * 100}%`,
                      width: `${widget.width * 100}%`,
                      height: `${widget.height * 100}%`,
                    }}
                    value={textVal}
                    onChange={(event) => onFormValueChange(field.name, event.target.value)}
                    onFocus={() => onSelectField(field.name)}
                    onPointerDown={(event) => event.stopPropagation()}
                  />
                );
              }

              return (
                <input
                  key={widgetKey}
                  aria-label={field.label}
                  className={`absolute rounded-[4px] border bg-white px-1.5 font-sans text-[11px] text-slate-900 outline-none transition-colors ${
                    isFieldSelected
                      ? "z-20 border-primary ring-2 ring-primary/30"
                      : "z-10 border-primary/50 hover:border-primary"
                  }`}
                  style={{
                    left: `${widget.x * 100}%`,
                    top: `${widget.y * 100}%`,
                    width: `${widget.width * 100}%`,
                    height: `${widget.height * 100}%`,
                  }}
                  type="text"
                  value={textVal}
                  onChange={(event) => onFormValueChange(field.name, event.target.value)}
                  onFocus={() => onSelectField(field.name)}
                  onPointerDown={(event) => event.stopPropagation()}
                />
              );
            });
        })}

        {/* 4. Annotation Boxes (interactive in Annotate mode; visual-only in Forms / Tables) */}
        {pageAnnotations.map((annotation, index) => {
          const interactive = mode === "annotate" && !disabled;
          const isSelected = interactive && annotation.id === selectedAnnotationId;
          const toolbarPositionClass =
            annotation.y < 0.09
              ? annotation.y + annotation.height > 0.88
                ? "top-1"
                : "top-full mt-1.5"
              : "bottom-full mb-1.5";
          const alignToolbarRight = annotation.x > 0.72;

          return (
            <div
              key={annotation.id}
              aria-label={`${annotation.kind} ${index + 1}`}
              className={`absolute touch-none outline-none ${interactive ? "cursor-move" : "pointer-events-none"} ${
                isSelected
                  ? "z-20 ring-2 ring-primary ring-offset-1"
                  : interactive
                    ? "z-10 hover:ring-1 hover:ring-primary/60"
                    : "z-5"
              }`}
              role={interactive ? "application" : undefined}
              style={{
                left: `${annotation.x * 100}%`,
                top: `${annotation.y * 100}%`,
                width: `${annotation.width * 100}%`,
                height: `${annotation.height * 100}%`,
                ...(annotation.kind === "highlight"
                  ? { backgroundColor: annotation.color, opacity: annotation.opacity ?? 0.38 }
                  : annotation.kind === "rect"
                    ? {
                        borderStyle: "solid",
                        borderColor: annotation.color,
                        borderWidth: `${Math.max(1.5, annotation.strokeWidth ?? 2)}px`,
                      }
                    : annotation.kind === "note"
                      ? {
                          backgroundColor: annotation.color,
                          border: "1px solid #b45309",
                          borderRadius: "4px",
                        }
                      : {}),
              }}
              tabIndex={interactive ? 0 : -1}
              onFocus={() => {
                if (interactive && !isSelected) onSelectAnnotation(annotation.id);
              }}
              onKeyDown={(event) => handleAnnotationKeyDown(event, annotation)}
              onPointerDown={(event) => {
                if (!interactive || event.button !== 0) return;
                event.stopPropagation();
                onSelectAnnotation(annotation.id);
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
                annDragRef.current = {
                  mode: "move",
                  annotation,
                  startClientX: event.clientX,
                  startClientY: event.clientY,
                  moved: false,
                };
              }}
              onPointerMove={(event) => {
                const drag = annDragRef.current;
                if (!drag || drag.mode !== "move" || drag.annotation.id !== annotation.id) return;
                const rect = canvasRef.current?.getBoundingClientRect();
                if (!rect || rect.width <= 0 || rect.height <= 0) return;
                const dx = (event.clientX - drag.startClientX) / rect.width;
                const dy = (event.clientY - drag.startClientY) / rect.height;
                annDragRef.current = { ...drag, moved: true };
                onUpdateAnnotation(translateAnnotation(drag.annotation, dx, dy), false);
              }}
              onPointerUp={(event) => {
                releaseCapture(event.currentTarget, event.pointerId);
                const drag = annDragRef.current;
                annDragRef.current = null;
                if (drag && drag.moved) {
                  const rect = canvasRef.current?.getBoundingClientRect();
                  if (rect && rect.width > 0 && rect.height > 0) {
                    const dx = (event.clientX - drag.startClientX) / rect.width;
                    const dy = (event.clientY - drag.startClientY) / rect.height;
                    onUpdateAnnotation(translateAnnotation(drag.annotation, dx, dy), true);
                  }
                }
              }}
              onPointerCancel={() => {
                annDragRef.current = null;
              }}
              onLostPointerCapture={() => {
                annDragRef.current = null;
              }}
            >
              {annotation.kind === "checkmark" && (
                <div className="pointer-events-none flex size-full items-center justify-center">
                  <Check
                    aria-hidden="true"
                    className="size-4/5"
                    strokeWidth={2.75}
                    style={{ color: annotation.color }}
                  />
                </div>
              )}

              {annotation.kind === "text" && (
                <div className="pointer-events-none flex size-full items-start overflow-hidden px-1 py-0.5">
                  <span
                    className="w-full whitespace-pre-wrap break-words font-sans font-medium leading-snug"
                    style={{
                      color: annotation.color,
                      fontSize: `${Math.max(9, Math.min(24, annotation.fontSize ?? 13))}px`,
                    }}
                  >
                    {annotation.text || ""}
                  </span>
                </div>
              )}

              {annotation.kind === "note" && (
                <div className="pointer-events-none flex size-full flex-col overflow-hidden p-1.5 text-left">
                  <div className="flex items-center gap-1 border-b border-amber-600/30 pb-0.5 text-[10px] font-semibold text-foreground">
                    <StickyNote aria-hidden="true" className="size-3 shrink-0 text-amber-700" />
                    <span className="truncate">{annotation.title || toolText("workspace.noteTitlePlaceholder")}</span>
                  </div>
                  <p className="mt-1 line-clamp-4 break-words text-[10px] leading-tight text-foreground/90">
                    {annotation.text || ""}
                  </p>
                </div>
              )}

              {isSelected &&
                annotation.kind !== "ink" &&
                HANDLES.map((handle) => (
                  <button
                    key={handle}
                    aria-label={`Resize ${HANDLE_LABELS[handle]}`}
                    className="absolute size-2.5 touch-none rounded-[2px] border-[1.5px] border-primary bg-card shadow-xs hover:bg-primary before:absolute before:inset-[-8px] before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                      annDragRef.current = {
                        mode: handle,
                        annotation,
                        startClientX: event.clientX,
                        startClientY: event.clientY,
                        moved: false,
                      };
                    }}
                    onPointerMove={(event) => {
                      const drag = annDragRef.current;
                      if (!drag || drag.mode !== handle || drag.annotation.id !== annotation.id) return;
                      const rect = canvasRef.current?.getBoundingClientRect();
                      if (!rect || rect.width <= 0 || rect.height <= 0) return;
                      const dx = (event.clientX - drag.startClientX) / rect.width;
                      const dy = (event.clientY - drag.startClientY) / rect.height;
                      annDragRef.current = { ...drag, moved: true };
                      resizeAnnotation(drag.annotation, handle, dx, dy, false);
                    }}
                    onPointerUp={(event) => {
                      releaseCapture(event.currentTarget, event.pointerId);
                      const drag = annDragRef.current;
                      annDragRef.current = null;
                      if (drag && drag.moved) {
                        const rect = canvasRef.current?.getBoundingClientRect();
                        if (rect && rect.width > 0 && rect.height > 0) {
                          const dx = (event.clientX - drag.startClientX) / rect.width;
                          const dy = (event.clientY - drag.startClientY) / rect.height;
                          resizeAnnotation(drag.annotation, handle, dx, dy, true);
                        }
                      }
                    }}
                    onPointerCancel={() => {
                      annDragRef.current = null;
                    }}
                    onLostPointerCapture={() => {
                      annDragRef.current = null;
                    }}
                  />
                ))}

              {isSelected && (
                <div
                  className={`absolute z-30 flex items-center gap-0.5 rounded-md border border-border bg-card p-1 shadow-sm ${toolbarPositionClass} ${
                    alignToolbarRight ? "right-0" : "left-0"
                  }`}
                  onClick={(event) => event.stopPropagation()}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={toolText("workspace.duplicateAnnotation")}
                        size="icon-xs"
                        variant="ghost"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDuplicateAnnotation(annotation);
                        }}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <Copy aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{toolText("workspace.duplicateAnnotation")}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={toolText("workspace.deleteAnnotation")}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        size="icon-xs"
                        variant="ghost"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeleteAnnotation(annotation.id);
                        }}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{toolText("workspace.deleteAnnotation")}</TooltipContent>
                  </Tooltip>
                </div>
              )}
            </div>
          );
        })}

        {/* 5. Table Extraction Region Overlay */}
        {mode === "tables" &&
          capturedTextItems.map((item, idx) => (
            <div
              key={`${idx}-${item.x}-${item.y}`}
              aria-hidden="true"
              className="pointer-events-none absolute z-10 rounded-[2px] bg-primary/15"
              style={{
                left: `${item.x * 100}%`,
                top: `${item.y * 100}%`,
                width: `${item.width * 100}%`,
                height: `${item.height * 100}%`,
              }}
            />
          ))}

        {mode === "tables" && activeTableRegion && (
          <div
            aria-label={toolText("workspace.tableHeading")}
            className="absolute z-20 cursor-move touch-none rounded-[4px] border-2 border-primary bg-primary/8 ring-1 ring-primary/25"
            style={{
              left: `${activeTableRegion.x * 100}%`,
              top: `${activeTableRegion.y * 100}%`,
              width: `${activeTableRegion.width * 100}%`,
              height: `${activeTableRegion.height * 100}%`,
            }}
            onPointerDown={(event) => {
              if (disabled || event.button !== 0) return;
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              regionDragRef.current = {
                mode: "move",
                region: activeTableRegion,
                startClientX: event.clientX,
                startClientY: event.clientY,
              };
            }}
            onPointerMove={(event) => {
              const drag = regionDragRef.current;
              if (!drag || drag.mode !== "move") return;
              const rect = canvasRef.current?.getBoundingClientRect();
              if (!rect || rect.width <= 0 || rect.height <= 0) return;
              const dx = (event.clientX - drag.startClientX) / rect.width;
              const dy = (event.clientY - drag.startClientY) / rect.height;
              const nx = Math.min(Math.max(0, drag.region.x + dx), Math.max(0, 1 - drag.region.width));
              const ny = Math.min(Math.max(0, drag.region.y + dy), Math.max(0, 1 - drag.region.height));
              onTableRegionChange(pageNumber, {
                ...drag.region,
                x: Number(nx.toFixed(5)),
                y: Number(ny.toFixed(5)),
              });
            }}
            onPointerUp={(event) => {
              releaseCapture(event.currentTarget, event.pointerId);
              regionDragRef.current = null;
            }}
            onPointerCancel={() => {
              regionDragRef.current = null;
            }}
          >
            {HANDLES.map((handle) => (
              <button
                key={handle}
                aria-label={`Resize table region ${HANDLE_LABELS[handle]}`}
                className="absolute size-2.5 touch-none rounded-[2px] border-[1.5px] border-primary bg-card shadow-xs hover:bg-primary before:absolute before:inset-[-8px] before:content-['']"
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
                  regionDragRef.current = {
                    mode: handle,
                    region: activeTableRegion,
                    startClientX: event.clientX,
                    startClientY: event.clientY,
                  };
                }}
                onPointerMove={(event) => {
                  const drag = regionDragRef.current;
                  if (!drag || drag.mode !== handle) return;
                  const rect = canvasRef.current?.getBoundingClientRect();
                  if (!rect || rect.width <= 0 || rect.height <= 0) return;
                  const dx = (event.clientX - drag.startClientX) / rect.width;
                  const dy = (event.clientY - drag.startClientY) / rect.height;
                  resizeTableRegion(drag.region, handle, dx, dy);
                }}
                onPointerUp={(event) => {
                  releaseCapture(event.currentTarget, event.pointerId);
                  regionDragRef.current = null;
                }}
                onPointerCancel={() => {
                  regionDragRef.current = null;
                }}
              />
            ))}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}

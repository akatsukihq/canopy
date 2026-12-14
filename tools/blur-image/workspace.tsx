"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import { Trash2, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import { FileProcessorWorkspace } from "@/components/FileProcessorWorkspace";
import { workspaceFileId } from "@/components/FileInput";
import { SettingsPanel } from "@/components/SettingsPanel";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import { Badge, Button, Caption, Muted } from "@/components/ui/index.tsx";
import {
  applyBlurRegions,
  clampRegion,
  normalizeBlurIntensity,
  normalizeBlurMode,
  normalizeFillColor,
  parseBlurRegions,
  serializeBlurRegions,
  type BlurMode,
  type BlurRegion,
} from "./regions";

const MAX_PREVIEW_EDGE = 1400;

interface DragPoint {
  readonly x: number;
  readonly y: number;
}

interface PreviewCanvasProps {
  disabled: boolean;
  file: File | undefined;
  regions: readonly BlurRegion[];
  mode: BlurMode;
  intensity: number;
  fillColor: string;
  onRegionsChange: (next: readonly BlurRegion[]) => void;
}

function drawRegionOutlines(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  regions: readonly BlurRegion[],
  draft: BlurRegion | null,
): void {
  const strokeWidth = Math.max(1.5, Math.min(3, Math.round(Math.max(width, height) / 450)));
  const fontSize = Math.max(11, Math.min(16, Math.round(Math.max(width, height) / 55)));
  const badgePaddingX = Math.round(fontSize * 0.45);
  const badgeHeight = Math.round(fontSize * 1.45);

  const drawBox = (region: BlurRegion, index: number | null) => {
    const x = region.x * width;
    const y = region.y * height;
    const w = region.w * width;
    const h = region.h * height;

    context.save();
    context.lineWidth = strokeWidth;
    context.strokeStyle = "#ffffff";
    context.setLineDash([strokeWidth * 4, strokeWidth * 3]);
    context.strokeRect(x, y, w, h);

    context.strokeStyle = "#0066ff";
    context.lineDashOffset = strokeWidth * 3.5;
    context.strokeRect(x, y, w, h);

    if (index !== null) {
      const label = String(index + 1);
      context.setLineDash([]);
      context.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
      const textWidth = context.measureText(label).width;
      const badgeWidth = Math.max(badgeHeight, Math.ceil(textWidth + badgePaddingX * 2));
      const bx = Math.min(x, Math.max(0, width - badgeWidth));
      const by = Math.max(0, y - badgeHeight);
      context.fillStyle = "#0066ff";
      context.fillRect(bx, by, badgeWidth, badgeHeight);
      context.fillStyle = "#ffffff";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(label, bx + badgeWidth / 2, by + badgeHeight / 2);
    }
    context.restore();
  };

  regions.forEach((region, index) => drawBox(region, index));
  if (draft) drawBox(draft, null);
}

function BlurPreviewCanvas({
  disabled,
  file,
  regions,
  mode,
  intensity,
  fillColor,
  onRegionsChange,
}: PreviewCanvasProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [imageError, setImageError] = useState("");
  const [dragStart, setDragStart] = useState<DragPoint | null>(null);
  const [dragCurrent, setDragCurrent] = useState<DragPoint | null>(null);

  const fileKey = file ? `${workspaceFileId(file)}:${file.size}:${file.lastModified}` : "";

  useEffect(() => {
    if (!file) {
      setLoadedImage(null);
      setImageError("");
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    let active = true;
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (!active) return;
      if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 100_000_000) {
        setImageError(toolText("workspace.tooLarge"));
        setLoadedImage(null);
        return;
      }
      setImageError("");
      setLoadedImage(img);
    };
    img.onerror = () => {
      if (!active) return;
      setImageError(toolText("workspace.decodeFailed"));
      setLoadedImage(null);
    };
    img.src = objectUrl;
    return () => {
      active = false;
      URL.revokeObjectURL(objectUrl);
    };
    // `file` is read through `fileKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey, toolText]);

  const draftRegion =
    dragStart && dragCurrent
      ? clampRegion({
          x: Math.min(dragStart.x, dragCurrent.x),
          y: Math.min(dragStart.y, dragCurrent.y),
          w: Math.abs(dragCurrent.x - dragStart.x),
          h: Math.abs(dragCurrent.y - dragStart.y),
        })
      : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !loadedImage) return;
    const natW = loadedImage.naturalWidth;
    const natH = loadedImage.naturalHeight;
    const scale = Math.min(1, MAX_PREVIEW_EDGE / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;

    const previewRegions = draftRegion ? [...regions, draftRegion] : regions;
    applyBlurRegions(context, loadedImage, width, height, previewRegions, {
      mode,
      intensity,
      fillColor,
      naturalWidth: natW,
      naturalHeight: natH,
    });
    drawRegionOutlines(context, width, height, regions, draftRegion);
  }, [loadedImage, regions, draftRegion, mode, intensity, fillColor]);

  const pointFromEvent = (event: PointerEvent<HTMLCanvasElement>): DragPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (disabled || !loadedImage || event.button !== 0) return;
    const point = pointFromEvent(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragStart(point);
    setDragCurrent(point);
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!dragStart) return;
    const point = pointFromEvent(event);
    if (point) setDragCurrent(point);
  };

  const finishDrag = (event: PointerEvent<HTMLCanvasElement>, commit: boolean) => {
    if (!dragStart) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const endPoint = pointFromEvent(event) ?? dragCurrent;
    if (commit && endPoint) {
      const next = clampRegion({
        x: Math.min(dragStart.x, endPoint.x),
        y: Math.min(dragStart.y, endPoint.y),
        w: Math.abs(endPoint.x - dragStart.x),
        h: Math.abs(endPoint.y - dragStart.y),
      });
      if (next) onRegionsChange([...regions, next]);
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  if (imageError) {
    return (
      <div className="p-4" role="alert">
        <Muted>{imageError}</Muted>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <Muted>{toolText("workspace.dragHint")}</Muted>
        <Badge variant="secondary">{toolText("workspace.regionCount", { count: regions.length })}</Badge>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 sm:p-6">
        {loadedImage ? (
          <canvas
            aria-label={toolText("workspace.canvasLabel")}
            className="block max-h-[520px] max-w-full cursor-crosshair touch-none select-none rounded-md border border-border bg-muted/30"
            onKeyDown={(event) => {
              if (event.key === "Escape" && dragStart) {
                setDragStart(null);
                setDragCurrent(null);
              }
            }}
            onPointerCancel={(event) => finishDrag(event, false)}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(event) => finishDrag(event, true)}
            ref={canvasRef}
            tabIndex={0}
          />
        ) : (
          <Muted>{toolText("workspace.loadingImage")}</Muted>
        )}
      </div>
      <Caption className="shrink-0 border-t border-border px-4 py-2 text-muted-foreground">
        {toolText("workspace.livePreviewHint")}
      </Caption>
    </div>
  );
}

function BlurEditor(props: WorkspaceProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const { onSettingChange, settings } = props;
  const file = props.input.files[0];
  const disabled = Boolean(props.disabled || props.running);

  const mode = normalizeBlurMode(settings.mode);
  const intensity = normalizeBlurIntensity(settings.intensity);
  const fillColor = normalizeFillColor(settings.fillColor);
  const regions = parseBlurRegions(settings.regionsJson);

  const writeRegions = (next: readonly BlurRegion[]) => {
    onSettingChange("regionsJson", serializeBlurRegions(next));
  };

  const fields = props.spec.settings.fields;
  const visibleFields = Object.fromEntries(
    Object.entries(fields).filter(([key]) => {
      if (key === "regionsJson") return false;
      if (key === "intensity" && mode === "solid") return false;
      return true;
    }),
  );

  return (
    <FileProcessorWorkspace
      {...props}
      compactFileToolbar
      onInputChange={(input) => {
        if (input.files[0] !== file) {
          onSettingChange("regionsJson", "[]");
        }
        props.onInputChange(input);
      }}
      renderOptions={() => (
        <div className="grid gap-5">
          <SettingsPanel
            disabled={disabled}
            onChange={onSettingChange}
            spec={{ fields: visibleFields }}
            values={settings}
          />

          <div className="grid gap-2.5 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-2">
              <Caption className="font-semibold text-foreground">{toolText("workspace.regionsHeading")}</Caption>
              <Badge variant="outline">{regions.length}</Badge>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                disabled={disabled || regions.length === 0}
                onClick={() => writeRegions(regions.slice(0, -1))}
                size="xs"
                type="button"
                variant="outline"
              >
                <Undo2 aria-hidden="true" />
                {toolText("workspace.undoLast")}
              </Button>
              <Button
                disabled={disabled || regions.length === 0}
                onClick={() => writeRegions([])}
                size="xs"
                type="button"
                variant="outline"
              >
                <Trash2 aria-hidden="true" />
                {toolText("workspace.clearAll")}
              </Button>
            </div>

            {regions.length > 0 ? (
              <ul className="grid max-h-48 gap-1.5 overflow-y-auto pr-1">
                {regions.map((region, index) => (
                  <li
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-1.5"
                    key={`${region.x}-${region.y}-${region.w}-${region.h}-${index}`}
                  >
                    <Caption className="truncate text-foreground">
                      {toolText("workspace.regionItem", {
                        number: index + 1,
                        width: Math.round(region.w * 100),
                        height: Math.round(region.h * 100),
                      })}
                    </Caption>
                    <Button
                      aria-label={toolText("workspace.removeRegion", { number: index + 1 })}
                      disabled={disabled}
                      onClick={() => writeRegions(regions.filter((_, i) => i !== index))}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <Caption className="text-muted-foreground">{toolText("workspace.emptyRegionsHint")}</Caption>
            )}
          </div>

          <Caption className="text-muted-foreground">{toolText("workspace.localPrivacyNote")}</Caption>
        </div>
      )}
      detail={({ disabled: detailDisabled }) => (
        <BlurPreviewCanvas
          disabled={detailDisabled}
          file={file}
          fillColor={fillColor}
          intensity={intensity}
          mode={mode}
          onRegionsChange={writeRegions}
          regions={regions}
        />
      )}
    />
  );
}

export default function BlurImageWorkspace(props: WorkspaceProps) {
  const file = props.input.files[0];
  return <BlurEditor key={file ? `${workspaceFileId(file)}:${file.size}:${file.lastModified}` : "empty"} {...props} />;
}

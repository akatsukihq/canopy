"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import { Eraser, PenTool, Type, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState, type ChangeEvent, type PointerEvent } from "react";

import {
  Button,
  Caption,
  ColorSwatch,
  FieldLabel,
  Input,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { DEFAULT_INK_COLOR, INK_SWATCHES, normalizeInkColor } from "./plan";

const HEX_COLOR_INPUT = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function InkColorPicker({
  value,
  onChange,
  label,
  disabled,
}: {
  value: string;
  onChange: (color: string) => void;
  label: string;
  disabled?: boolean;
}) {
  const inputId = useId();
  const normalized = normalizeInkColor(value);
  const [draft, setDraft] = useState(normalized);

  useEffect(() => {
    setDraft(normalized);
  }, [normalized]);

  function handlePresetOrPicker(next: string) {
    const clean = normalizeInkColor(next);
    setDraft(clean);
    onChange(clean);
  }

  function handleDraftChange(raw: string) {
    setDraft(raw);
    const trimmed = raw.trim();
    const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
    if (HEX_COLOR_INPUT.test(withHash)) {
      onChange(normalizeInkColor(withHash));
    }
  }

  const trimmedDraft = draft.trim();
  const candidateDraft = trimmedDraft.startsWith("#") ? trimmedDraft : `#${trimmedDraft}`;
  const isInvalid = trimmedDraft.length > 0 && !HEX_COLOR_INPUT.test(candidateDraft);

  return (
    <div className="grid gap-1.5">
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <div className="flex items-center gap-1.5">
        {INK_SWATCHES.map((swatch) => {
          const active = normalized === swatch.value;
          return (
            <Tooltip key={swatch.value}>
              <TooltipTrigger asChild>
                <button
                  aria-label={swatch.label}
                  aria-pressed={active}
                  className={`relative flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 ${
                    active ? "border-primary/45 bg-accent" : "border-border hover:border-primary/35"
                  }`}
                  disabled={disabled}
                  type="button"
                  onClick={() => handlePresetOrPicker(swatch.value)}
                >
                  <ColorSwatch className="size-5 rounded-sm" color={swatch.value} label={swatch.label} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{swatch.label}</TooltipContent>
            </Tooltip>
          );
        })}

        <div className="relative min-w-0 flex-1">
          <span className="group/ink-picker absolute inset-y-0 left-2 z-10 flex w-5 items-center justify-center">
            <span aria-hidden="true">
              <ColorSwatch
                className="size-4 rounded-full group-focus-within/ink-picker:ring-2 group-focus-within/ink-picker:ring-ring"
                color={normalized}
              />
            </span>
            <input
              aria-label={label}
              className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              disabled={disabled}
              type="color"
              value={normalized}
              onChange={(event) => handlePresetOrPicker(event.target.value)}
            />
          </span>
          <Input
            id={inputId}
            aria-invalid={isInvalid}
            autoComplete="off"
            code
            disabled={disabled}
            leadingIcon={<span className="size-4" />}
            maxLength={7}
            placeholder={DEFAULT_INK_COLOR}
            size="sm"
            spellCheck={false}
            value={draft}
            onBlur={() => {
              if (isInvalid || !trimmedDraft) {
                setDraft(normalized);
              } else {
                setDraft(normalizeInkColor(candidateDraft));
              }
            }}
            onChange={(event) => handleDraftChange(event.target.value)}
          />
        </div>
      </div>
    </div>
  );
}

export type SignatureCreationMode = "draw" | "type" | "upload";

export type SignatureAsset = {
  readonly dataUrl: string;
  readonly aspectRatio: number;
  readonly label: string;
};

type TypedFontOption = {
  readonly id: string;
  readonly labelKey: string;
  readonly cssFont: string;
};

const TYPED_FONTS: readonly TypedFontOption[] = [
  {
    id: "script",
    labelKey: "workspace.fontScript",
    cssFont: 'italic 500 58px "Brush Script MT", "Segoe Script", "Apple Chancery", cursive',
  },
  {
    id: "serif",
    labelKey: "workspace.fontSerif",
    cssFont: 'italic 500 50px "Georgia", "Palatino Linotype", "Times New Roman", serif',
  },
  {
    id: "cursive",
    labelKey: "workspace.fontCursive",
    cssFont: '400 52px "Snell Roundhand", "Bradley Hand", "Comic Sans MS", cursive',
  },
  {
    id: "clean",
    labelKey: "workspace.fontClean",
    cssFont: "600 44px ui-sans-serif, system-ui, -apple-system, sans-serif",
  },
];

type StrokePoint = { readonly x: number; readonly y: number };
type DrawnStroke = { readonly color: string; readonly width: number; readonly points: StrokePoint[] };

function trimCanvasToPng(source: HTMLCanvasElement): { dataUrl: string; aspectRatio: number } | null {
  const ctx = source.getContext("2d");
  if (!ctx) return null;
  const { width, height } = source;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (data[rowOffset + x * 4 + 3]! > 12) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const pad = 12;
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + pad * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + pad * 2);

  const output = document.createElement("canvas");
  output.width = Math.max(1, cropW);
  output.height = Math.max(1, cropH);
  const outCtx = output.getContext("2d");
  if (!outCtx) return null;
  outCtx.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  return {
    dataUrl: output.toDataURL("image/png"),
    aspectRatio: Math.max(0.4, Math.min(6, cropW / Math.max(1, cropH))),
  };
}

function renderTypedSignaturePng(
  text: string,
  cssFont: string,
  color: string,
): { dataUrl: string; aspectRatio: number } | null {
  const cleaned = text.trim();
  if (!cleaned) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 240;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = cssFont;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(cleaned, canvas.width / 2, canvas.height / 2, canvas.width - 48);
  return trimCanvasToPng(canvas);
}

export function SignaturePad({
  disabled,
  inkColor,
  onInkColorChange,
  onSignatureReady,
}: {
  disabled?: boolean;
  inkColor: string;
  onInkColorChange: (color: string) => void;
  onSignatureReady: (asset: SignatureAsset) => void;
}) {
  const toolText = useToolTranslations("Tool.runtime");
  const id = useId();

  const [mode, setMode] = useState<SignatureCreationMode>("draw");
  const [strokes, setStrokes] = useState<DrawnStroke[]>([]);
  const [typedName, setTypedName] = useState("");
  const [fontId, setFontId] = useState<string>(TYPED_FONTS[0]!.id);
  const [uploadError, setUploadError] = useState("");
  const [uploadedPreview, setUploadedPreview] = useState<SignatureAsset | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeStrokeRef = useRef<DrawnStroke | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedFont = TYPED_FONTS.find((entry) => entry.id === fontId) ?? TYPED_FONTS[0]!;

  function redrawCanvas(list: readonly DrawnStroke[], current?: DrawnStroke | null) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const all = current ? [...list, current] : list;
    for (const stroke of all) {
      if (stroke.points.length === 0) continue;
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (stroke.points.length === 1) {
        const pt = stroke.points[0]!;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, stroke.width / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(stroke.points[0]!.x, stroke.points[0]!.y);
      for (let i = 1; i < stroke.points.length - 1; i += 1) {
        const midX = (stroke.points[i]!.x + stroke.points[i + 1]!.x) / 2;
        const midY = (stroke.points[i]!.y + stroke.points[i + 1]!.y) / 2;
        ctx.quadraticCurveTo(stroke.points[i]!.x, stroke.points[i]!.y, midX, midY);
      }
      const last = stroke.points[stroke.points.length - 1]!;
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  }

  useEffect(() => {
    if (mode === "draw") {
      redrawCanvas(strokes, activeStrokeRef.current);
    }
  }, [mode, strokes]);

  function canvasPoint(event: PointerEvent<HTMLCanvasElement>): StrokePoint | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || event.button !== 0) return;
    const pt = canvasPoint(event);
    if (!pt) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const stroke: DrawnStroke = { color: inkColor || DEFAULT_INK_COLOR, width: 5, points: [pt] };
    activeStrokeRef.current = stroke;
    redrawCanvas(strokes, stroke);
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const current = activeStrokeRef.current;
    if (!current) return;
    const pt = canvasPoint(event);
    if (!pt) return;
    current.points.push(pt);
    redrawCanvas(strokes, current);
  }

  function finishStroke(event: PointerEvent<HTMLCanvasElement>) {
    const current = activeStrokeRef.current;
    if (!current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    activeStrokeRef.current = null;
    const next = [...strokes, current];
    setStrokes(next);
    redrawCanvas(next, null);
  }

  function handleClearDraw() {
    activeStrokeRef.current = null;
    setStrokes([]);
    redrawCanvas([], null);
  }

  function handleUseDrawnSignature() {
    const canvas = canvasRef.current;
    if (!canvas || strokes.length === 0) return;
    redrawCanvas(strokes, null);
    const trimmed = trimCanvasToPng(canvas);
    if (!trimmed) return;
    onSignatureReady({
      dataUrl: trimmed.dataUrl,
      aspectRatio: trimmed.aspectRatio,
      label: toolText("workspace.drawnSignature"),
    });
  }

  function handleUseTypedSignature() {
    const trimmed = renderTypedSignaturePng(typedName, selectedFont.cssFont, inkColor || DEFAULT_INK_COLOR);
    if (!trimmed) return;
    onSignatureReady({
      dataUrl: trimmed.dataUrl,
      aspectRatio: trimmed.aspectRatio,
      label: typedName.trim().slice(0, 40),
    });
  }

  function handleImageUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploadError("");

    if (!/^image\/(png|jpe?g)$/i.test(file.type) && !/\.(png|jpe?g)$/i.test(file.name)) {
      setUploadError(toolText("workspace.uploadTypeError"));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setUploadError(toolText("workspace.uploadSizeError"));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxW = 900;
        const maxH = 360;
        const scale = Math.min(1, maxW / Math.max(1, img.naturalWidth), maxH / Math.max(1, img.naturalHeight));
        const width = Math.max(1, Math.round(img.naturalWidth * scale));
        const height = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          setUploadError(toolText("workspace.uploadReadError"));
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/png");
        const asset: SignatureAsset = {
          dataUrl,
          aspectRatio: Math.max(0.4, Math.min(6, width / Math.max(1, height))),
          label: file.name.replace(/\.[^.]+$/, "").slice(0, 40) || toolText("workspace.uploadedSignature"),
        };
        setUploadedPreview(asset);
        onSignatureReady(asset);
      } catch {
        setUploadError(toolText("workspace.uploadReadError"));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setUploadError(toolText("workspace.uploadReadError"));
    };
    img.src = objectUrl;
  }

  return (
    <div className="grid gap-3">
      <div
        className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
        role="tablist"
        aria-label={toolText("workspace.signatureMode")}
      >
        {(
          [
            { key: "draw", icon: PenTool, label: toolText("workspace.tabDraw") },
            { key: "type", icon: Type, label: toolText("workspace.tabType") },
            { key: "upload", icon: Upload, label: toolText("workspace.tabUpload") },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = mode === tab.key;
          return (
            <button
              key={tab.key}
              aria-selected={active}
              className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
              disabled={disabled}
              role="tab"
              type="button"
              onClick={() => setMode(tab.key)}
            >
              <Icon aria-hidden="true" className="size-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {mode !== "upload" && (
        <InkColorPicker
          disabled={disabled}
          label={toolText("workspace.inkColor")}
          value={inkColor}
          onChange={onInkColorChange}
        />
      )}

      {mode === "draw" && (
        <div className="grid gap-2">
          <div className="relative overflow-hidden rounded-lg border border-input bg-card">
            <canvas
              ref={canvasRef}
              aria-label={toolText("workspace.drawCanvasLabel")}
              className={`block h-28 w-full touch-none ${disabled ? "cursor-not-allowed opacity-60" : "cursor-crosshair"}`}
              height={224}
              width={640}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
            />
            {strokes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <Caption className="text-muted-foreground">{toolText("workspace.drawHint")}</Caption>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button disabled={disabled || strokes.length === 0} size="xs" variant="outline" onClick={handleClearDraw}>
              <Eraser aria-hidden="true" />
              {toolText("workspace.clearPad")}
            </Button>
            <Button disabled={disabled || strokes.length === 0} size="xs" onClick={handleUseDrawnSignature}>
              {toolText("workspace.useSignature")}
            </Button>
          </div>
        </div>
      )}

      {mode === "type" && (
        <div className="grid gap-2">
          <Input
            id={`${id}-typed-name`}
            aria-label={toolText("workspace.typeNameLabel")}
            disabled={disabled}
            maxLength={60}
            placeholder={toolText("workspace.typeNamePlaceholder")}
            size="sm"
            value={typedName}
            onChange={(event) => setTypedName(event.target.value)}
          />
          <div className="grid grid-cols-2 gap-1.5">
            {TYPED_FONTS.map((font) => {
              const active = font.id === fontId;
              return (
                <button
                  key={font.id}
                  aria-pressed={active}
                  className={`flex h-11 items-center justify-center overflow-hidden rounded-lg border px-2 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? "border-primary/35 bg-accent"
                      : "border-border bg-card hover:border-primary/35 hover:bg-accent/50"
                  }`}
                  disabled={disabled}
                  type="button"
                  onClick={() => setFontId(font.id)}
                >
                  <span
                    className="max-w-full truncate text-lg leading-none"
                    style={{
                      color: inkColor,
                      fontFamily: font.cssFont.replace(/^(?:italic\s+)?\d+\s+\d+px\s+/, ""),
                      fontStyle: font.cssFont.startsWith("italic") ? "italic" : "normal",
                    }}
                  >
                    {typedName.trim() || toolText(font.labelKey)}
                  </span>
                </button>
              );
            })}
          </div>
          <Button
            className="w-full"
            disabled={disabled || !typedName.trim()}
            size="xs"
            onClick={handleUseTypedSignature}
          >
            {toolText("workspace.useSignature")}
          </Button>
        </div>
      )}

      {mode === "upload" && (
        <div className="grid gap-2">
          <input
            ref={fileInputRef}
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            aria-label={toolText("workspace.uploadSignatureLabel")}
            className="sr-only"
            disabled={disabled}
            tabIndex={-1}
            type="file"
            onChange={handleImageUpload}
          />
          <Button
            className="w-full"
            disabled={disabled}
            size="sm"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload aria-hidden="true" />
            {toolText("workspace.uploadSignatureButton")}
          </Button>
          {uploadError && (
            <Caption className="text-destructive" role="alert">
              {uploadError}
            </Caption>
          )}
          {uploadedPreview && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-2">
              <img
                alt={uploadedPreview.label}
                className="h-9 max-w-[140px] object-contain"
                src={uploadedPreview.dataUrl}
              />
              <Button disabled={disabled} size="xs" variant="outline" onClick={() => onSignatureReady(uploadedPreview)}>
                {toolText("workspace.useSignature")}
              </Button>
            </div>
          )}
          <Caption className="text-muted-foreground">{toolText("workspace.uploadHint")}</Caption>
        </div>
      )}
    </div>
  );
}

"use client";

import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  CircleDot,
  ClipboardPaste,
  Copy,
  Download,
  EyeOff,
  Focus,
  Image as ImageIcon,
  MousePointer2,
  MoveUpRight,
  Redo2,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  Upload,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { DesignRange } from "@/app/devtools/components/color-design/DesignWorkspace";
import { SettingsStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  ColorControl,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FieldRoot as Field,
  FieldLabel,
  Input,
  Muted,
  Select,
  Separator,
  Tabs,
  TabsList,
  TabsTrigger,
  ToolOptionsPanel,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import {
  ASPECT_RATIO_PRESETS,
  BACKDROP_PRESETS,
  DEFAULT_STUDIO_SETTINGS,
  addAnnotation,
  canRedo,
  canUndo,
  canvasPointToNormalized,
  computeCanvasLayout,
  createAnnotationId,
  createHistory,
  createSampleScreenshotSvg,
  deleteAnnotation,
  hitTestAnnotations,
  moveAnnotation,
  nextStepNumber,
  normalizeRect,
  parseStudioSettings,
  pushHistory,
  redo,
  reorderAnnotation,
  replacePresent,
  studioStateFromSettings,
  undo,
  updateAnnotation,
  type Annotation,
  type AspectRatioPreset,
  type BackdropPresetId,
  type ExportFormat,
  type ExportScale,
  type FrameStyle,
  type HistoryState,
  type RedactMode,
  type ShadowDepth,
  type StudioState,
  type TiltDirection,
  type ToolMode,
} from "./model";
import { copyCanvasToClipboard, exportCanvasBlob, loadImageFromSource, renderStudioCanvas } from "./renderer";

const STAGE_CHECKERBOARD: CSSProperties = {
  backgroundColor: "#f8fafc",
  backgroundImage:
    "linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
};

const TOOL_ITEMS: readonly {
  readonly id: ToolMode;
  readonly label: string;
  readonly hint: string;
  readonly icon: typeof MousePointer2;
}[] = [
  {
    id: "select",
    label: "Select",
    hint: "Click an annotation to select or drag to move. Press Delete to remove.",
    icon: MousePointer2,
  },
  {
    id: "redact",
    label: "Redact",
    hint: "Drag over sensitive text or keys to pixelate, blur, or mask permanently.",
    icon: EyeOff,
  },
  {
    id: "arrow",
    label: "Arrow",
    hint: "Drag from start to target to draw a pointer arrow.",
    icon: MoveUpRight,
  },
  {
    id: "box",
    label: "Box",
    hint: "Drag to highlight a UI region with a border box.",
    icon: Square,
  },
  {
    id: "step",
    label: "1·2·3",
    hint: "Click anywhere on the screenshot to place an auto-numbered step badge.",
    icon: CircleDot,
  },
  {
    id: "text",
    label: "Text",
    hint: "Click to place a text callout pill, then edit its label in the inspector.",
    icon: Type,
  },
  {
    id: "spotlight",
    label: "Focus",
    hint: "Drag over an area to spotlight it while dimming everything around it.",
    icon: Focus,
  },
];

const ANNOTATION_LABELS: Record<Annotation["kind"], string> = {
  redact: "Redaction",
  arrow: "Arrow",
  box: "Highlight Box",
  step: "Step Badge",
  text: "Text Callout",
  spotlight: "Spotlight",
};

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 120);
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function IconTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

interface DragInteraction {
  readonly mode: "draw" | "move";
  readonly tool: ToolMode;
  readonly startX: number;
  readonly startY: number;
  readonly lastX: number;
  readonly lastY: number;
  readonly annotationId?: string;
  readonly snapshotBeforeMove?: StudioState;
  readonly moved?: boolean;
}

export default function ScreenshotStudioWorkspace(props: WorkspaceProps) {
  const parsedSpecSettings = parseStudioSettings(props.settings);
  const [history, setHistory] = useState<HistoryState<StudioState>>(() =>
    createHistory(studioStateFromSettings(parsedSpecSettings)),
  );
  const [toolMode, setToolMode] = useState<ToolMode>("redact");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>("");
  const [draftAnnotation, setDraftAnnotation] = useState<Annotation | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [copiedPng, setCopiedPng] = useState(false);
  const [exporting, setExporting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<DragInteraction | null>(null);
  const dragDepthRef = useRef(0);
  const lastSettingsKeyRef = useRef(JSON.stringify(parsedSpecSettings));
  const textInputRef = useRef<HTMLInputElement>(null);

  const state = history.present;
  const selectedAnnotation = selectedId ? (state.annotations.find((item) => item.id === selectedId) ?? null) : null;

  const sourceWidth = sourceImage?.naturalWidth || 1200;
  const sourceHeight = sourceImage?.naturalHeight || 760;
  const layout = computeCanvasLayout(sourceWidth, sourceHeight, state);

  // Sync external settings changes (e.g. clicking an Example preset from the Workbench toolbar).
  const settingsKey = JSON.stringify(parsedSpecSettings);
  useEffect(() => {
    if (settingsKey === lastSettingsKeyRef.current) return;
    lastSettingsKeyRef.current = settingsKey;
    setHistory((current) => pushHistory(current, studioStateFromSettings(parsedSpecSettings, current.present)));
  }, [settingsKey, parsedSpecSettings]);

  function commitState(updater: (current: StudioState) => StudioState) {
    setHistory((current) => {
      const next = updater(current.present);
      if (next === current.present) return current;
      return pushHistory(current, next);
    });
  }

  function updateSettingAndState(key: string, value: unknown, updater: (current: StudioState) => StudioState) {
    const nextSpec = parseStudioSettings({ ...props.settings, [key]: value });
    lastSettingsKeyRef.current = JSON.stringify(nextSpec);
    props.onSettingChange(key, value);
    commitState(updater);
  }

  async function loadImageSource(src: string, label: string, announce?: string) {
    try {
      const img = await loadImageFromSource(src);
      setSourceImage(img);
      setSourceLabel(label);
      setSelectedId(null);
      setDraftAnnotation(null);
      if (announce) toast.success(announce);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load screenshot.");
    }
  }

  function loadImageFile(file: File) {
    if (!file.type.startsWith("image/")) {
      toast.error("Please choose a PNG, JPEG, WebP, or SVG image file.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      toast.error("Image file must be 25 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        void loadImageSource(reader.result, file.name, `Loaded ${file.name}`);
      }
    };
    reader.onerror = () => toast.error(`Could not read ${file.name}.`);
    reader.readAsDataURL(file);
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    loadImageFile(file);
  }

  function handleLoadSample() {
    void loadImageSource(createSampleScreenshotSvg(), "sample-dashboard.svg", "Loaded sample dashboard screenshot.");
  }

  async function handlePasteButton() {
    if (typeof navigator === "undefined" || !navigator.clipboard || !navigator.clipboard.read) {
      toast.error("Press ⌘V (or Ctrl+V) anywhere on the page to paste an image from your clipboard.");
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        const file = new File([blob], "clipboard-screenshot.png", { type: imageType });
        loadImageFile(file);
        return;
      }
      toast.error("No image found in clipboard. Take or copy a screenshot first.");
    } catch {
      toast.error("Could not read clipboard image. Press ⌘V (or Ctrl+V) directly on the canvas.");
    }
  }

  // Global clipboard paste + keyboard shortcuts (Undo/Redo/Delete/Escape)
  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      if (props.disabled) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            loadImageFile(file);
            return;
          }
        }
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (props.disabled || isEditableElement(event.target)) return;
      const meta = event.metaKey || event.ctrlKey;

      if (meta && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          setHistory((current) => redo(current));
        } else {
          setHistory((current) => undo(current));
        }
        return;
      }

      if (meta && event.key.toLowerCase() === "y") {
        event.preventDefault();
        setHistory((current) => redo(current));
        return;
      }

      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault();
        setHistory((current) => pushHistory(current, deleteAnnotation(current.present, selectedId)));
        setSelectedId(null);
        return;
      }

      if (event.key === "Escape") {
        setSelectedId(null);
        setDraftAnnotation(null);
        setToolMode("select");
      }
    }

    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [props.disabled, selectedId]);

  // Render live interactive preview canvas whenever image, state, draft, or selection changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceImage) return;
    renderStudioCanvas(canvas, sourceImage, state, {
      scale: 1,
      selectedId,
      draftAnnotation,
      showSelectionOverlay: true,
    });
  }, [sourceImage, state, selectedId, draftAnnotation]);

  function pointerToNormalized(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0, inside: false };
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0, inside: false };
    const canvasX = ((event.clientX - rect.left) / rect.width) * layout.canvasWidth;
    const canvasY = ((event.clientY - rect.top) / rect.height) * layout.canvasHeight;
    return canvasPointToNormalized(canvasX, canvasY, layout, state.tilt);
  }

  function handleCanvasPointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (props.disabled || !sourceImage) return;
    if (event.button !== 0) return;

    const pt = pointerToNormalized(event);
    event.currentTarget.setPointerCapture(event.pointerId);

    if (toolMode === "select") {
      const hit = hitTestAnnotations(state.annotations, pt.x, pt.y, layout.imageRect.width, layout.imageRect.height);
      if (!hit) {
        setSelectedId(null);
        dragRef.current = null;
        return;
      }
      setSelectedId(hit.id);
      dragRef.current = {
        mode: "move",
        tool: "select",
        startX: pt.x,
        startY: pt.y,
        lastX: pt.x,
        lastY: pt.y,
        annotationId: hit.id,
        snapshotBeforeMove: state,
        moved: false,
      };
      return;
    }

    if (toolMode === "step") {
      const number = nextStepNumber(state.annotations);
      const created: Annotation = {
        kind: "step",
        id: createAnnotationId("step"),
        x: pt.x,
        y: pt.y,
        w: 0,
        h: 0,
        number,
        color: "#0066ff",
        size: 32,
      };
      commitState((current) => addAnnotation(current, created));
      setSelectedId(created.id);
      return;
    }

    if (toolMode === "text") {
      const created: Annotation = {
        kind: "text",
        id: createAnnotationId("text"),
        x: pt.x,
        y: pt.y,
        w: 0,
        h: 0,
        text: "Key highlight",
        color: "#ffffff",
        backgroundColor: "#0f172a",
        fontSize: 16,
      };
      commitState((current) => addAnnotation(current, created));
      setSelectedId(created.id);
      setToolMode("select");
      window.requestAnimationFrame(() => textInputRef.current?.select());
      return;
    }

    dragRef.current = {
      mode: "draw",
      tool: toolMode,
      startX: pt.x,
      startY: pt.y,
      lastX: pt.x,
      lastY: pt.y,
    };
  }

  function buildDraft(tool: ToolMode, x1: number, y1: number, x2: number, y2: number): Annotation | null {
    const rect = normalizeRect(x1, y1, x2, y2);
    if (tool === "redact") {
      return {
        kind: "redact",
        id: "draft-redact",
        ...rect,
        mode: "pixelate",
        strength: 12,
        color: "#0f172a",
      };
    }
    if (tool === "box") {
      return {
        kind: "box",
        id: "draft-box",
        ...rect,
        color: "#ef4444",
        strokeWidth: 4,
        fillOpacity: 0.08,
      };
    }
    if (tool === "spotlight") {
      return {
        kind: "spotlight",
        id: "draft-spotlight",
        ...rect,
        dimOpacity: 0.58,
      };
    }
    if (tool === "arrow") {
      return {
        kind: "arrow",
        id: "draft-arrow",
        ...rect,
        x1,
        y1,
        x2,
        y2,
        color: "#ef4444",
        strokeWidth: 5,
      };
    }
    return null;
  }

  function handleCanvasPointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag || !sourceImage) return;
    const pt = pointerToNormalized(event);

    if (drag.mode === "move" && drag.annotationId) {
      const dx = pt.x - drag.lastX;
      const dy = pt.y - drag.lastY;
      if (Math.abs(dx) < 0.0001 && Math.abs(dy) < 0.0001) return;
      dragRef.current = { ...drag, lastX: pt.x, lastY: pt.y, moved: true };
      setHistory((current) => replacePresent(current, moveAnnotation(current.present, drag.annotationId!, dx, dy)));
      return;
    }

    if (drag.mode === "draw") {
      dragRef.current = { ...drag, lastX: pt.x, lastY: pt.y };
      setDraftAnnotation(buildDraft(drag.tool, drag.startX, drag.startY, pt.x, pt.y));
    }
  }

  function handleCanvasPointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!drag || !sourceImage) return;

    if (drag.mode === "move") {
      if (drag.moved && drag.snapshotBeforeMove) {
        const before = drag.snapshotBeforeMove;
        setHistory((current) => ({
          past: [...current.past, before].slice(-60),
          present: current.present,
          future: [],
        }));
      }
      return;
    }

    const pt = pointerToNormalized(event);
    setDraftAnnotation(null);

    const dxPx = Math.abs(pt.x - drag.startX) * layout.imageRect.width;
    const dyPx = Math.abs(pt.y - drag.startY) * layout.imageRect.height;
    if (drag.tool === "arrow") {
      if (Math.hypot(dxPx, dyPx) < 10) return;
    } else if (dxPx < 6 || dyPx < 6) {
      return;
    }

    const draft = buildDraft(drag.tool, drag.startX, drag.startY, pt.x, pt.y);
    if (!draft) return;
    const created: Annotation = { ...draft, id: createAnnotationId(draft.kind) };
    commitState((current) => addAnnotation(current, created));
    setSelectedId(created.id);
  }

  function handleStageDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  }

  function handleStageDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingFile(false);
  }

  function handleStageDragOver(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleStageDrop(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const file = event.dataTransfer.files[0];
    if (file) loadImageFile(file);
  }

  function renderExportCanvas(scale: ExportScale): HTMLCanvasElement | null {
    if (!sourceImage) return null;
    const offscreen = document.createElement("canvas");
    renderStudioCanvas(offscreen, sourceImage, state, {
      scale,
      showSelectionOverlay: false,
    });
    return offscreen;
  }

  async function handleCopyPng() {
    if (!sourceImage || exporting) return;
    setExporting(true);
    try {
      const exportCanvas = renderExportCanvas(2);
      if (!exportCanvas) return;
      await copyCanvasToClipboard(exportCanvas);
      setCopiedPng(true);
      toast.success("Copied 2x Retina PNG to clipboard.");
      window.setTimeout(() => setCopiedPng(false), 1800);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not copy PNG to clipboard.");
    } finally {
      setExporting(false);
    }
  }

  async function handleDownload(format: ExportFormat, scale: ExportScale) {
    if (!sourceImage || exporting) return;
    setExporting(true);
    try {
      const exportCanvas = renderExportCanvas(scale);
      if (!exportCanvas) return;
      const blob = await exportCanvasBlob(exportCanvas, format, 0.92);
      const ext = format === "jpeg" ? "jpg" : format;
      const stem = sourceLabel
        ? sourceLabel
            .replace(/\.[^.]+$/, "")
            .replace(/[^a-zA-Z0-9_-]+/g, "-")
            .toLowerCase()
        : "screenshot-mockup";
      downloadBlob(blob, `${stem || "screenshot-mockup"}-${scale}x.${ext}`);
      toast.success(`Downloaded ${format.toUpperCase()} (${scale}x).`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export image.");
    } finally {
      setExporting(false);
    }
  }

  function handleResetStyle() {
    const defaults = DEFAULT_STUDIO_SETTINGS;
    lastSettingsKeyRef.current = JSON.stringify(defaults);
    props.onSettingChange("backdropPreset", defaults.backdropPreset);
    props.onSettingChange("frame", defaults.frame);
    props.onSettingChange("aspectRatio", defaults.aspectRatio);
    props.onSettingChange("padding", defaults.padding);
    props.onSettingChange("borderRadius", defaults.borderRadius);
    props.onSettingChange("shadow", defaults.shadow);
    props.onSettingChange("tilt", defaults.tilt);
    props.onSettingChange("browserUrl", defaults.browserUrl);
    commitState((current) => studioStateFromSettings(defaults, current));
    toast.success("Reset frame and backdrop style to defaults.");
  }

  function handleBackdropTabChange(mode: string) {
    if (mode === "transparent") {
      updateSettingAndState("backdropPreset", "transparent", (current) => ({
        ...current,
        backdrop: { kind: "transparent" },
      }));
    } else if (mode === "solid") {
      const color = state.backdrop.kind === "solid" ? state.backdrop.color : "#0f172a";
      updateSettingAndState("backdropPreset", "solid", (current) => ({
        ...current,
        backdrop: { kind: "solid", color },
      }));
    } else {
      const presetId: BackdropPresetId = state.backdrop.kind === "gradient" ? state.backdrop.presetId : "aurora";
      updateSettingAndState("backdropPreset", presetId, (current) => ({
        ...current,
        backdrop: { kind: "gradient", presetId },
      }));
    }
  }

  const activeTool = TOOL_ITEMS.find((item) => item.id === toolMode) ?? TOOL_ITEMS[0];
  const backdropTabValue = state.backdrop.kind;

  return (
    <TooltipProvider>
      <SettingsStack className="h-full" collapsible defaultSize={75} minSize={66}>
        <WorkspaceSurface
          className="h-full min-h-0 min-w-0"
          contentClassName="flex min-h-0 flex-1 flex-col overflow-hidden"
          header="sr-only"
          purpose="preview"
          title="Screenshot Mockup & Annotation Canvas"
        >
          <input
            accept="image/png,image/jpeg,image/webp,image/svg+xml,image/*"
            aria-label="Upload screenshot image"
            className="sr-only"
            disabled={props.disabled}
            onChange={handleFileInputChange}
            ref={fileInputRef}
            tabIndex={-1}
            type="file"
          />

          {/* Compact Top Toolbar (h-8 controls, wraps cleanly without overflow) */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
            <div aria-label="Annotation tools" className="flex flex-wrap items-center gap-1" role="toolbar">
              {TOOL_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = toolMode === item.id;
                return (
                  <IconTooltip key={item.id} label={`${item.label}: ${item.hint}`}>
                    <Button
                      aria-pressed={active}
                      disabled={props.disabled}
                      onClick={() => setToolMode(item.id)}
                      size="sm"
                      variant={active ? "default" : "outline"}
                    >
                      <Icon aria-hidden="true" />
                      <span>{item.label}</span>
                    </Button>
                  </IconTooltip>
                );
              })}

              <Separator className="mx-1 h-5" orientation="vertical" />

              <IconTooltip label="Undo (⌘Z)">
                <Button
                  aria-label="Undo"
                  disabled={props.disabled || !canUndo(history)}
                  onClick={() => setHistory((current) => undo(current))}
                  size="icon-sm"
                  variant="outline"
                >
                  <Undo2 aria-hidden="true" />
                </Button>
              </IconTooltip>
              <IconTooltip label="Redo (⇧⌘Z)">
                <Button
                  aria-label="Redo"
                  disabled={props.disabled || !canRedo(history)}
                  onClick={() => setHistory((current) => redo(current))}
                  size="icon-sm"
                  variant="outline"
                >
                  <Redo2 aria-hidden="true" />
                </Button>
              </IconTooltip>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <IconTooltip label="Paste screenshot from clipboard (⌘V)">
                <Button
                  aria-label="Paste screenshot"
                  disabled={props.disabled}
                  onClick={() => void handlePasteButton()}
                  size="icon-sm"
                  variant="outline"
                >
                  <ClipboardPaste aria-hidden="true" />
                </Button>
              </IconTooltip>
              <IconTooltip label="Upload screenshot image">
                <Button
                  aria-label="Upload screenshot"
                  disabled={props.disabled}
                  onClick={() => fileInputRef.current?.click()}
                  size="icon-sm"
                  variant="outline"
                >
                  <Upload aria-hidden="true" />
                </Button>
              </IconTooltip>
              <IconTooltip label="Load built-in sample dashboard screenshot">
                <Button disabled={props.disabled} onClick={handleLoadSample} size="sm" variant="outline">
                  <Sparkles aria-hidden="true" />
                  Sample
                </Button>
              </IconTooltip>

              <Separator className="mx-0.5 h-5" orientation="vertical" />

              <IconTooltip label="Copy 2x Retina PNG to clipboard">
                <Button
                  disabled={props.disabled || !sourceImage || exporting}
                  onClick={() => void handleCopyPng()}
                  size="sm"
                  variant="outline"
                >
                  {copiedPng ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copiedPng ? "Copied" : "Copy PNG"}
                </Button>
              </IconTooltip>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button disabled={props.disabled || !sourceImage || exporting} size="sm" variant="default">
                    <Download aria-hidden="true" />
                    {exporting ? "Exporting…" : "Download"}
                    <ChevronDown aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => void handleDownload("png", 2)}>
                    <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    PNG 2x (Retina · {layout.canvasWidth * 2}×{layout.canvasHeight * 2})
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleDownload("png", 1)}>
                    <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    PNG 1x ({layout.canvasWidth}×{layout.canvasHeight})
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleDownload("png", 3)}>
                    <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    PNG 3x (Ultra · {layout.canvasWidth * 3}×{layout.canvasHeight * 3})
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void handleDownload("webp", 2)}>
                    <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    WebP 2x (Compact web asset)
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleDownload("jpeg", 2)}>
                    <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    JPEG 2x (Smaller file)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Center Live Canvas Stage */}
          <div
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4"
            onDragEnter={handleStageDragEnter}
            onDragLeave={handleStageDragLeave}
            onDragOver={handleStageDragOver}
            onDrop={handleStageDrop}
            style={state.backdrop.kind === "transparent" && sourceImage ? STAGE_CHECKERBOARD : undefined}
          >
            {!sourceImage ? (
              <div className="flex w-full max-w-lg flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-card/85 px-6 py-8 text-center shadow-xs">
                <div className="mb-3 grid size-12 place-items-center rounded-xl bg-primary/10 text-primary">
                  <ImageIcon aria-hidden="true" className="size-6" />
                </div>
                <p className="text-base font-semibold text-foreground">Drop or paste a screenshot</p>
                <Muted className="mt-1.5 max-w-md text-xs text-muted-foreground">
                  Press{" "}
                  <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px]">⌘V</kbd> to
                  paste directly from your clipboard, upload a PNG/JPG/WebP, or open the sample dashboard. Everything
                  stays local in your browser.
                </Muted>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    disabled={props.disabled}
                    onClick={() => fileInputRef.current?.click()}
                    size="sm"
                    variant="default"
                  >
                    <Upload aria-hidden="true" />
                    Upload screenshot
                  </Button>
                  <Button disabled={props.disabled} onClick={handleLoadSample} size="sm" variant="outline">
                    <Sparkles aria-hidden="true" />
                    Load sample screenshot
                  </Button>
                </div>
              </div>
            ) : (
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
                <canvas
                  aria-label="Interactive screenshot mockup canvas"
                  className={`max-h-full max-w-full rounded-lg shadow-sm touch-none ${
                    toolMode === "select" ? "cursor-default" : "cursor-crosshair"
                  }`}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  ref={canvasRef}
                />
              </div>
            )}

            {isDraggingFile ? (
              <div className="pointer-events-none absolute inset-3 z-30 grid place-items-center rounded-xl border-2 border-primary bg-accent/90 text-center">
                <div className="rounded-xl bg-card px-5 py-3 shadow-sm">
                  <p className="text-sm font-semibold text-foreground">Drop image to load into Studio</p>
                  <Caption className="text-muted-foreground">Processed locally · nothing is uploaded</Caption>
                </div>
              </div>
            ) : null}
          </div>

          {/* Compact Bottom Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">{activeTool.hint}</span>
            <div className="flex shrink-0 items-center gap-2">
              {sourceImage ? (
                <>
                  <Badge variant="outline">
                    {layout.canvasWidth} × {layout.canvasHeight} px
                  </Badge>
                  <Badge variant="outline">
                    {state.annotations.length} {state.annotations.length === 1 ? "layer" : "layers"}
                  </Badge>
                </>
              ) : (
                <Caption>Ready for screenshot</Caption>
              )}
            </div>
          </div>
        </WorkspaceSurface>

        {/* Right Inspector: Contextual Selected Annotation + Mockup Style */}
        <ToolOptionsPanel
          action={
            <Button className="w-full" disabled={props.disabled} onClick={handleResetStyle} size="xs" variant="outline">
              <RotateCcw aria-hidden="true" />
              Reset style
            </Button>
          }
          className="h-full min-h-0 min-w-0 overflow-y-auto bg-card"
          stickyAction
          title="Studio Inspector"
          variant="plain"
        >
          <div className="flex flex-col gap-5">
            {/* Contextual Selected Annotation Editor */}
            {selectedAnnotation ? (
              <div className="flex flex-col gap-3 rounded-xl border border-primary/25 bg-accent/25 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Badge variant="default">{ANNOTATION_LABELS[selectedAnnotation.kind]}</Badge>
                  </div>
                  <div className="flex items-center gap-1">
                    <IconTooltip label="Bring forward">
                      <Button
                        aria-label="Bring annotation forward"
                        onClick={() =>
                          commitState((current) => reorderAnnotation(current, selectedAnnotation.id, "up"))
                        }
                        size="icon-xs"
                        variant="outline"
                      >
                        <ArrowUp aria-hidden="true" />
                      </Button>
                    </IconTooltip>
                    <IconTooltip label="Send backward">
                      <Button
                        aria-label="Send annotation backward"
                        onClick={() =>
                          commitState((current) => reorderAnnotation(current, selectedAnnotation.id, "down"))
                        }
                        size="icon-xs"
                        variant="outline"
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                    </IconTooltip>
                    <IconTooltip label="Delete selected annotation">
                      <Button
                        aria-label="Delete selected annotation"
                        onClick={() => {
                          const id = selectedAnnotation.id;
                          commitState((current) => deleteAnnotation(current, id));
                          setSelectedId(null);
                        }}
                        size="icon-xs"
                        variant="danger-subtle"
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </IconTooltip>
                  </div>
                </div>

                {selectedAnnotation.kind === "redact" ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="redact-mode">Redaction style</FieldLabel>
                      <Select
                        id="redact-mode"
                        onChange={(event) => {
                          const mode = event.target.value as RedactMode;
                          commitState((current) =>
                            updateAnnotation(current, selectedAnnotation.id, (item) =>
                              item.kind === "redact" ? { ...item, mode } : item,
                            ),
                          );
                        }}
                        size="sm"
                        value={selectedAnnotation.mode}
                      >
                        <option value="pixelate">Pixelate (mosaic)</option>
                        <option value="blur">Gaussian blur</option>
                        <option value="solid">Solid block</option>
                      </Select>
                    </Field>
                    {selectedAnnotation.mode === "solid" ? (
                      <ColorControl
                        compact
                        label="Mask color"
                        layout="inline"
                        onChange={(color) =>
                          commitState((current) =>
                            updateAnnotation(current, selectedAnnotation.id, (item) =>
                              item.kind === "redact" ? { ...item, color } : item,
                            ),
                          )
                        }
                        value={selectedAnnotation.color}
                      />
                    ) : (
                      <DesignRange
                        label={selectedAnnotation.mode === "pixelate" ? "Block size" : "Blur strength"}
                        max={32}
                        min={4}
                        onChange={(strength) =>
                          commitState((current) =>
                            updateAnnotation(current, selectedAnnotation.id, (item) =>
                              item.kind === "redact" ? { ...item, strength } : item,
                            ),
                          )
                        }
                        step={1}
                        suffix="px"
                        value={selectedAnnotation.strength}
                      />
                    )}
                    <Caption className="text-muted-foreground">
                      Redactions destructively overwrite pixels before export.
                    </Caption>
                  </>
                ) : null}

                {selectedAnnotation.kind === "arrow" ? (
                  <>
                    <ColorControl
                      compact
                      label="Arrow color"
                      layout="inline"
                      onChange={(color) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "arrow" ? { ...item, color } : item,
                          ),
                        )
                      }
                      value={selectedAnnotation.color}
                    />
                    <DesignRange
                      label="Stroke width"
                      max={12}
                      min={2}
                      onChange={(strokeWidth) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "arrow" ? { ...item, strokeWidth } : item,
                          ),
                        )
                      }
                      step={1}
                      suffix="px"
                      value={selectedAnnotation.strokeWidth}
                    />
                  </>
                ) : null}

                {selectedAnnotation.kind === "box" ? (
                  <>
                    <ColorControl
                      compact
                      label="Border color"
                      layout="inline"
                      onChange={(color) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "box" ? { ...item, color } : item,
                          ),
                        )
                      }
                      value={selectedAnnotation.color}
                    />
                    <DesignRange
                      label="Stroke width"
                      max={10}
                      min={1}
                      onChange={(strokeWidth) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "box" ? { ...item, strokeWidth } : item,
                          ),
                        )
                      }
                      step={1}
                      suffix="px"
                      value={selectedAnnotation.strokeWidth}
                    />
                    <DesignRange
                      label="Fill opacity"
                      max={60}
                      min={0}
                      onChange={(percent) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "box" ? { ...item, fillOpacity: percent / 100 } : item,
                          ),
                        )
                      }
                      step={2}
                      suffix="%"
                      value={Math.round(selectedAnnotation.fillOpacity * 100)}
                    />
                  </>
                ) : null}

                {selectedAnnotation.kind === "step" ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="step-number">Step number</FieldLabel>
                      <Input
                        id="step-number"
                        min={1}
                        onChange={(event) => {
                          const next = event.target.valueAsNumber;
                          if (!Number.isFinite(next)) return;
                          commitState((current) =>
                            updateAnnotation(current, selectedAnnotation.id, (item) =>
                              item.kind === "step" ? { ...item, number: Math.max(1, Math.round(next)) } : item,
                            ),
                          );
                        }}
                        size="sm"
                        type="number"
                        value={selectedAnnotation.number}
                      />
                    </Field>
                    <DesignRange
                      label="Badge size"
                      max={48}
                      min={22}
                      onChange={(size) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "step" ? { ...item, size } : item,
                          ),
                        )
                      }
                      step={2}
                      suffix="px"
                      value={selectedAnnotation.size}
                    />
                    <ColorControl
                      compact
                      label="Badge color"
                      layout="inline"
                      onChange={(color) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "step" ? { ...item, color } : item,
                          ),
                        )
                      }
                      value={selectedAnnotation.color}
                    />
                  </>
                ) : null}

                {selectedAnnotation.kind === "text" ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="callout-text">Callout label</FieldLabel>
                      <Input
                        id="callout-text"
                        maxLength={80}
                        onChange={(event) => {
                          const text = event.target.value;
                          commitState((current) =>
                            updateAnnotation(current, selectedAnnotation.id, (item) =>
                              item.kind === "text" ? { ...item, text } : item,
                            ),
                          );
                        }}
                        ref={textInputRef}
                        size="sm"
                        value={selectedAnnotation.text}
                      />
                    </Field>
                    <DesignRange
                      label="Font size"
                      max={36}
                      min={12}
                      onChange={(fontSize) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "text" ? { ...item, fontSize } : item,
                          ),
                        )
                      }
                      step={1}
                      suffix="px"
                      value={selectedAnnotation.fontSize}
                    />
                    <ColorControl
                      compact
                      label="Text color"
                      layout="inline"
                      onChange={(color) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "text" ? { ...item, color } : item,
                          ),
                        )
                      }
                      value={selectedAnnotation.color}
                    />
                    <ColorControl
                      compact
                      label="Pill background"
                      layout="inline"
                      onChange={(backgroundColor) =>
                        commitState((current) =>
                          updateAnnotation(current, selectedAnnotation.id, (item) =>
                            item.kind === "text" ? { ...item, backgroundColor } : item,
                          ),
                        )
                      }
                      value={selectedAnnotation.backgroundColor}
                    />
                  </>
                ) : null}

                {selectedAnnotation.kind === "spotlight" ? (
                  <DesignRange
                    label="Backdrop dim"
                    max={85}
                    min={20}
                    onChange={(percent) =>
                      commitState((current) =>
                        updateAnnotation(current, selectedAnnotation.id, (item) =>
                          item.kind === "spotlight" ? { ...item, dimOpacity: percent / 100 } : item,
                        ),
                      )
                    }
                    step={5}
                    suffix="%"
                    value={Math.round(selectedAnnotation.dimOpacity * 100)}
                  />
                ) : null}
              </div>
            ) : null}

            {/* Backdrop Controls */}
            <div className="flex flex-col gap-3">
              <FieldLabel>Backdrop</FieldLabel>
              <Tabs onValueChange={handleBackdropTabChange} value={backdropTabValue}>
                <TabsList className="w-full" variant="pills">
                  <TabsTrigger className="flex-1" value="gradient">
                    Gradient
                  </TabsTrigger>
                  <TabsTrigger className="flex-1" value="solid">
                    Solid
                  </TabsTrigger>
                  <TabsTrigger className="flex-1" value="transparent">
                    None
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              {state.backdrop.kind === "gradient" ? (
                <div className="grid grid-cols-4 gap-2" role="group" aria-label="Curated gradient backdrops">
                  {BACKDROP_PRESETS.map((preset) => {
                    const active = state.backdrop.kind === "gradient" && state.backdrop.presetId === preset.id;
                    return (
                      <IconTooltip key={preset.id} label={preset.label}>
                        <button
                          aria-label={preset.label}
                          aria-pressed={active}
                          className={`h-8 w-full rounded-lg border transition-all focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                            active ? "border-primary ring-2 ring-primary/35" : "border-border hover:border-primary/40"
                          }`}
                          disabled={props.disabled}
                          onClick={() =>
                            updateSettingAndState("backdropPreset", preset.id, (current) => ({
                              ...current,
                              backdrop: { kind: "gradient", presetId: preset.id },
                            }))
                          }
                          style={{ background: preset.css }}
                          type="button"
                        />
                      </IconTooltip>
                    );
                  })}
                </div>
              ) : null}

              {state.backdrop.kind === "solid" ? (
                <ColorControl
                  compact
                  disabled={props.disabled}
                  label="Backdrop color"
                  layout="inline"
                  onChange={(color) =>
                    commitState((current) => ({
                      ...current,
                      backdrop: { kind: "solid", color },
                    }))
                  }
                  value={state.backdrop.color}
                />
              ) : null}
            </div>

            <Separator />

            {/* Frame & Aspect Controls */}
            <div className="flex flex-col gap-3">
              <Field>
                <FieldLabel htmlFor="studio-frame">Window frame</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="studio-frame"
                  onChange={(event) => {
                    const frame = event.target.value as FrameStyle;
                    updateSettingAndState("frame", frame, (current) => ({ ...current, frame }));
                  }}
                  size="sm"
                  value={state.frame}
                >
                  <option value="none">None (frameless)</option>
                  <option value="macos-light">macOS Light</option>
                  <option value="macos-dark">macOS Dark</option>
                  <option value="browser">Browser Window</option>
                  <option value="phone">Phone Bezel</option>
                </Select>
              </Field>

              {state.frame === "browser" ? (
                <Field>
                  <FieldLabel htmlFor="studio-browser-url">Browser URL</FieldLabel>
                  <Input
                    disabled={props.disabled}
                    id="studio-browser-url"
                    maxLength={180}
                    onChange={(event) => {
                      const browserUrl = event.target.value;
                      updateSettingAndState("browserUrl", browserUrl, (current) => ({
                        ...current,
                        browserUrl,
                      }));
                    }}
                    placeholder="https://app.example.com"
                    size="sm"
                    value={state.browserUrl}
                  />
                </Field>
              ) : null}

              <Field>
                <FieldLabel htmlFor="studio-aspect">Aspect ratio</FieldLabel>
                <Select
                  disabled={props.disabled}
                  id="studio-aspect"
                  onChange={(event) => {
                    const aspectRatio = event.target.value as AspectRatioPreset;
                    updateSettingAndState("aspectRatio", aspectRatio, (current) => ({
                      ...current,
                      aspectRatio,
                    }));
                  }}
                  size="sm"
                  value={state.aspectRatio}
                >
                  {ASPECT_RATIO_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </Select>
              </Field>

              <div className="grid grid-cols-2 gap-2">
                <Field>
                  <FieldLabel htmlFor="studio-shadow">Shadow</FieldLabel>
                  <Select
                    disabled={props.disabled}
                    id="studio-shadow"
                    onChange={(event) => {
                      const shadow = event.target.value as ShadowDepth;
                      updateSettingAndState("shadow", shadow, (current) => ({ ...current, shadow }));
                    }}
                    size="sm"
                    value={state.shadow}
                  >
                    <option value="none">None</option>
                    <option value="soft">Soft</option>
                    <option value="deep">Deep</option>
                  </Select>
                </Field>

                <Field>
                  <FieldLabel htmlFor="studio-tilt">Tilt</FieldLabel>
                  <Select
                    disabled={props.disabled}
                    id="studio-tilt"
                    onChange={(event) => {
                      const tilt = event.target.value as TiltDirection;
                      updateSettingAndState("tilt", tilt, (current) => ({ ...current, tilt }));
                    }}
                    size="sm"
                    value={state.tilt}
                  >
                    <option value="none">None</option>
                    <option value="left">Tilt Left</option>
                    <option value="right">Tilt Right</option>
                  </Select>
                </Field>
              </div>

              <DesignRange
                disabled={props.disabled}
                label="Padding"
                max={160}
                min={0}
                onChange={(padding) =>
                  updateSettingAndState("padding", padding, (current) => ({ ...current, padding }))
                }
                step={4}
                suffix="px"
                value={state.padding}
              />

              <DesignRange
                disabled={props.disabled}
                label="Corner radius"
                max={32}
                min={0}
                onChange={(borderRadius) =>
                  updateSettingAndState("borderRadius", borderRadius, (current) => ({
                    ...current,
                    borderRadius,
                  }))
                }
                step={1}
                suffix="px"
                value={state.borderRadius}
              />
            </div>

            {/* Layers List */}
            {state.annotations.length > 0 ? (
              <>
                <Separator />
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel>Layers ({state.annotations.length})</FieldLabel>
                    <Button
                      onClick={() => {
                        commitState((current) => ({ ...current, annotations: [] }));
                        setSelectedId(null);
                      }}
                      size="xs"
                      variant="ghost"
                    >
                      Clear all
                    </Button>
                  </div>
                  <div className="flex flex-col gap-1">
                    {[...state.annotations].reverse().map((item) => {
                      const active = item.id === selectedId;
                      const detail =
                        item.kind === "step"
                          ? `#${item.number}`
                          : item.kind === "text"
                            ? item.text.slice(0, 18) || "Callout"
                            : item.kind === "redact"
                              ? item.mode
                              : "";
                      return (
                        <div
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                            active ? "border-primary bg-accent/50 font-medium" : "border-border bg-card"
                          }`}
                          key={item.id}
                        >
                          <button
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                            onClick={() => {
                              setSelectedId(item.id);
                              setToolMode("select");
                            }}
                            type="button"
                          >
                            <span className="truncate text-foreground">{ANNOTATION_LABELS[item.kind]}</span>
                            {detail ? <span className="truncate text-muted-foreground">· {detail}</span> : null}
                          </button>
                          <IconTooltip label={`Delete ${ANNOTATION_LABELS[item.kind]}`}>
                            <Button
                              aria-label={`Delete ${ANNOTATION_LABELS[item.kind]}`}
                              onClick={() => {
                                commitState((current) => deleteAnnotation(current, item.id));
                                if (selectedId === item.id) setSelectedId(null);
                              }}
                              size="icon-xs"
                              variant="ghost"
                            >
                              <Trash2 aria-hidden="true" />
                            </Button>
                          </IconTooltip>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </ToolOptionsPanel>
      </SettingsStack>
    </TooltipProvider>
  );
}

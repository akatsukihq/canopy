"use client";

import { Check, ChevronDown, Copy, Download, Image as ImageIcon, RotateCcw, Trash2, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from "react";

import { DesignRange } from "@/app/devtools/components/color-design/DesignWorkspace";
import { CodeEditor } from "@/components/content/CodeEditor";
import { downloadResultContent } from "@/components/ResultView";
import { SettingsStack, SplitStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Button,
  Caption,
  ColorSwatch,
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
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  ToolActionButton,
  ToolOptionsPanel,
  toast,
} from "@/components/ui/index.tsx";
import {
  CANVAS_PRESETS,
  CODE_STARTER_SNIPPETS,
  CODE_THEMES,
  DEFAULT_CODE_SCREENSHOT_SETTINGS,
  parseCodeScreenshotSettings,
  renderCodeCardPng,
  renderCodeCardSvg,
  type CodeLanguage,
  type CustomBackdrop,
} from "./renderer";

function editorLanguageFor(language: CodeLanguage): string {
  if (language === "auto") return "typescript";
  return language;
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 100);
}

function safeFileStem(title: string): string {
  const base = title
    .trim()
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return base || "code-screenshot";
}

type ResizeHandle = "left" | "right" | "bottom" | "corner";
type BackdropMode = "presets" | "solid" | "gradient" | "image";

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function InlineHexInput({
  id,
  label,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (hex: string) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const displayValue = HEX_COLOR_RE.test(draft.trim()) ? draft : value;

  function applyColor(next: string) {
    setDraft(next);
    onChange(next);
  }

  return (
    <div className="relative min-w-0">
      <span className="group/color-dot absolute inset-y-0 left-2 z-10 flex w-5 items-center justify-center">
        <span aria-hidden="true">
          <ColorSwatch
            className="size-4 rounded-full group-focus-within/color-dot:ring-2 group-focus-within/color-dot:ring-ring"
            color={value}
          />
        </span>
        <input
          aria-label={label}
          className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          disabled={disabled}
          type="color"
          value={value}
          onChange={(event) => applyColor(event.target.value)}
        />
      </span>
      <Input
        id={id}
        autoComplete="off"
        code
        disabled={disabled}
        leadingIcon={<span className="size-4" />}
        maxLength={7}
        size="sm"
        spellCheck={false}
        value={draft}
        onBlur={() => {
          const trimmed = draft.trim();
          const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
          if (HEX_COLOR_RE.test(withHash)) {
            applyColor(withHash.toLowerCase());
          } else {
            setDraft(value);
          }
        }}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          const trimmed = raw.trim();
          const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
          if (HEX_COLOR_RE.test(withHash)) {
            onChange(withHash.toLowerCase());
          }
        }}
      />
      <span className="sr-only">{displayValue}</span>
    </div>
  );
}

export default function CodeScreenshotWorkspace(props: WorkspaceProps) {
  const [copyingPng, setCopyingPng] = useState(false);
  const [copiedPng, setCopiedPng] = useState(false);
  const [exportingScale, setExportingScale] = useState<number | null>(null);
  const [canvasPreset, setCanvasPreset] = useState<string>("auto");
  const [customWidth, setCustomWidth] = useState<number | null>(null);
  const [customHeight, setCustomHeight] = useState<number | null>(null);
  const [paddingOverride, setPaddingOverride] = useState<number | null>(null);
  const [backdropMode, setBackdropMode] = useState<BackdropMode>("presets");
  const [transparentBackdrop, setTransparentBackdrop] = useState(false);
  const [solidColor, setSolidColor] = useState("#0f172a");
  const [gradientFrom, setGradientFrom] = useState("#6366f1");
  const [gradientTo, setGradientTo] = useState("#ec4899");
  const [gradientAngle, setGradientAngle] = useState(135);
  const [backdropImageUrl, setBackdropImageUrl] = useState<string | null>(null);
  const [backdropImageName, setBackdropImageName] = useState<string>("");
  const [draggingHandle, setDraggingHandle] = useState<ResizeHandle | null>(null);
  const previewImgRef = useRef<HTMLImageElement>(null);
  const backdropFileInputRef = useRef<HTMLInputElement>(null);
  const codeFileInputRef = useRef<HTMLInputElement>(null);

  const baseSettings = parseCodeScreenshotSettings(props.settings);
  const customBackdrop: CustomBackdrop | null =
    backdropMode === "presets"
      ? transparentBackdrop
        ? { kind: "transparent" }
        : null
      : backdropMode === "solid"
        ? { kind: "solid", color: solidColor }
        : backdropMode === "gradient"
          ? { kind: "gradient", from: gradientFrom, to: gradientTo, angle: gradientAngle }
          : backdropImageUrl
            ? { kind: "image", dataUrl: backdropImageUrl }
            : null;
  const effectivePadding = paddingOverride ?? baseSettings.padding;
  const settings = {
    ...baseSettings,
    padding: effectivePadding,
    canvasWidth: customWidth,
    canvasHeight: customHeight,
    customBackdrop,
  };
  const hasInput = props.input.text.trim().length > 0;
  const activeCode = hasInput ? props.input.text : CODE_STARTER_SNIPPETS[0].code;
  const rendered = renderCodeCardSvg(activeCode, settings);
  const previewSrc = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rendered.svg)}`;
  const isCustomCanvas = customWidth !== null || customHeight !== null;

  async function handlePasteCode() {
    try {
      const text = await navigator.clipboard.readText();
      props.onInputChange({ ...props.input, files: [], text: text.slice(0, 65536) });
    } catch {
      toast.error("Could not read from the clipboard.");
    }
  }

  async function handleCodeFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 512 * 1024) {
      toast.error("Code file must be 512 KB or smaller.");
      return;
    }
    try {
      const text = await file.text();
      props.onInputChange({ ...props.input, files: [file], text: text.slice(0, 65536) });
    } catch {
      toast.error(`Could not read ${file.name}.`);
    }
  }

  function handleBackdropImageUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose a PNG, JPG, WebP, or AVIF image for the backdrop.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Backdrop image must be 10 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setBackdropImageUrl(reader.result);
        setBackdropImageName(file.name);
        setBackdropMode("image");
      }
    };
    reader.onerror = () => toast.error("Could not read backdrop image.");
    reader.readAsDataURL(file);
  }

  function applyCanvasPreset(presetId: string) {
    setCanvasPreset(presetId);
    if (presetId === "auto") {
      setCustomWidth(null);
      setCustomHeight(null);
      return;
    }
    if (presetId === "freeform") {
      setCustomWidth(customWidth ?? rendered.width);
      setCustomHeight(customHeight ?? rendered.height);
      return;
    }
    const preset = CANVAS_PRESETS.find((item) => item.id === presetId);
    if (preset && preset.width && preset.height) {
      setCustomWidth(preset.width);
      setCustomHeight(preset.height);
    }
  }

  function startResize(handle: ResizeHandle, event: ReactPointerEvent<HTMLButtonElement>) {
    if (props.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const imgRect = previewImgRef.current?.getBoundingClientRect();
    const scaleX = imgRect && imgRect.width > 0 ? rendered.width / imgRect.width : 1;
    const scaleY = imgRect && imgRect.height > 0 ? rendered.height / imgRect.height : 1;
    const startX = event.clientX;
    const startY = event.clientY;
    const startW = rendered.width;
    const startH = rendered.height;

    setDraggingHandle(handle);
    setCanvasPreset("freeform");

    function onPointerMove(moveEvent: PointerEvent) {
      const dx = (moveEvent.clientX - startX) * scaleX;
      const dy = (moveEvent.clientY - startY) * scaleY;

      if (handle === "right" || handle === "corner") {
        // Card stays centered horizontally, so dragging one edge changes total width by 2×.
        const nextW = Math.round(Math.max(360, Math.min(2400, startW + dx * 2)));
        setCustomWidth(nextW);
      } else if (handle === "left") {
        const nextW = Math.round(Math.max(360, Math.min(2400, startW - dx * 2)));
        setCustomWidth(nextW);
      }

      if (handle === "bottom" || handle === "corner") {
        const nextH = Math.round(Math.max(220, Math.min(2400, startH + dy * 2)));
        setCustomHeight(nextH);
      }
    }

    function onPointerUp() {
      setDraggingHandle(null);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  }

  async function handleCopyPng() {
    if (copyingPng) return;
    setCopyingPng(true);
    try {
      const blob = await renderCodeCardPng(activeCode, settings, 2);
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        downloadBlob(blob, `${safeFileStem(settings.title)}-2x.png`);
        toast.info("Clipboard image copy is unavailable in this browser — downloaded PNG instead.");
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopiedPng(true);
      toast.success("Copied 2x PNG to clipboard.");
      window.setTimeout(() => setCopiedPng(false), 1800);
    } catch {
      toast.error("Could not copy PNG to clipboard. Try downloading the PNG instead.");
    } finally {
      setCopyingPng(false);
    }
  }

  async function handleDownloadPng(scale: 2 | 3) {
    if (exportingScale !== null) return;
    setExportingScale(scale);
    try {
      const blob = await renderCodeCardPng(activeCode, settings, scale);
      downloadBlob(blob, `${safeFileStem(settings.title)}-${scale}x.png`);
      toast.success(`Downloaded ${scale}x PNG.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export PNG.");
    } finally {
      setExportingScale(null);
    }
  }

  function handleDownloadSvg() {
    downloadResultContent(rendered.svg, "image/svg+xml;charset=utf-8", `${safeFileStem(settings.title)}.svg`);
  }

  function resetSettings() {
    props.onSettingChange("language", DEFAULT_CODE_SCREENSHOT_SETTINGS.language);
    props.onSettingChange("theme", DEFAULT_CODE_SCREENSHOT_SETTINGS.theme);
    props.onSettingChange("surface", DEFAULT_CODE_SCREENSHOT_SETTINGS.surface);
    props.onSettingChange("chrome", DEFAULT_CODE_SCREENSHOT_SETTINGS.chrome);
    props.onSettingChange("title", DEFAULT_CODE_SCREENSHOT_SETTINGS.title);
    props.onSettingChange("padding", String(DEFAULT_CODE_SCREENSHOT_SETTINGS.padding));
    props.onSettingChange("fontSize", DEFAULT_CODE_SCREENSHOT_SETTINGS.fontSize);
    props.onSettingChange("lineNumbers", DEFAULT_CODE_SCREENSHOT_SETTINGS.lineNumbers);
    props.onSettingChange("borderRadius", DEFAULT_CODE_SCREENSHOT_SETTINGS.borderRadius);
    setPaddingOverride(null);
    setCanvasPreset("auto");
    setCustomWidth(null);
    setCustomHeight(null);
    setBackdropMode("presets");
    setTransparentBackdrop(false);
    setSolidColor("#0f172a");
    setGradientFrom("#6366f1");
    setGradientTo("#ec4899");
    setGradientAngle(135);
    setBackdropImageUrl(null);
    setBackdropImageName("");
  }

  return (
    <SettingsStack className="h-full" collapsible defaultSize={76} minSize={68}>
      <SplitStack className="h-full" defaultSize={46} minSize={30} presentation>
        <WorkspaceSurface
          actions={
            <>
              <input
                accept=".ts,.tsx,.js,.jsx,.py,.go,.rs,.java,.rb,.php,.sh,.sql,.html,.css,.json,.yaml,.yml,.md,.txt,text/*"
                aria-label="Upload code file"
                className="sr-only"
                disabled={props.disabled}
                onChange={(event) => void handleCodeFileUpload(event)}
                ref={codeFileInputRef}
                tabIndex={-1}
                type="file"
              />
              <ToolActionButton
                action="paste"
                disabled={props.disabled}
                onClick={() => void handlePasteCode()}
                type="button"
              >
                Paste
              </ToolActionButton>
              <ToolActionButton
                action="upload"
                disabled={props.disabled}
                onClick={() => codeFileInputRef.current?.click()}
                type="button"
              >
                Upload
              </ToolActionButton>
            </>
          }
          className="h-full min-h-0"
          contentClassName="min-h-0 flex-1"
          purpose="editor"
          title="Code Snippet"
        >
          <div className="min-h-0 flex-1">
            <CodeEditor
              aria-label="Code snippet"
              disabled={props.disabled}
              fadeToolbar
              language={editorLanguageFor(settings.language)}
              maxLength={65536}
              onChange={(text) => props.onInputChange({ ...props.input, text })}
              placeholder="Paste your code snippet here…"
              showLineNumbers
              value={props.input.text}
            />
          </div>
        </WorkspaceSurface>

        <WorkspaceSurface
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <Button disabled={copyingPng} onClick={() => void handleCopyPng()} size="xs" variant="outline">
                {copiedPng ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copyingPng ? "Copying…" : copiedPng ? "Copied PNG" : "Copy PNG"}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button disabled={exportingScale !== null} size="xs" variant="default">
                    <Download aria-hidden="true" />
                    {exportingScale ? `PNG ${exportingScale}x…` : "Export"}
                    <ChevronDown aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={handleDownloadSvg}>
                    <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    Download SVG (Vector)
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void handleDownloadPng(2)}>
                    <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    Download PNG 2x ({rendered.width * 2} × {rendered.height * 2})
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleDownloadPng(3)}>
                    <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    Download PNG 3x ({rendered.width * 3} × {rendered.height * 3})
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
          className="h-full min-h-0"
          contentClassName="min-h-0 flex-1"
          meta={
            <div className="flex items-center gap-2">
              <Caption className="tabular-nums text-muted-foreground">
                {rendered.width} × {rendered.height} px · {rendered.detectedLanguage}
              </Caption>
              {isCustomCanvas ? (
                <Button onClick={() => applyCanvasPreset("auto")} size="xs" type="button" variant="ghost">
                  Fit
                </Button>
              ) : null}
            </div>
          }
          purpose="preview"
          title="Code Card Preview"
        >
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/45 p-6">
            <div className="group/card relative inline-flex max-h-full max-w-full items-center justify-center select-none">
              <img
                alt="Rendered code screenshot preview"
                className="max-h-full max-w-full rounded-xl object-contain shadow-md"
                draggable={false}
                ref={previewImgRef}
                src={previewSrc}
              />

              {/* Left freeform width drag handle */}
              <button
                aria-label="Drag left edge to resize width"
                className={`absolute top-1/2 -left-2.5 z-10 flex h-12 w-3.5 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border bg-card shadow-sm transition-opacity ${
                  draggingHandle === "left"
                    ? "border-primary opacity-100 ring-2 ring-primary/30"
                    : "border-border opacity-70 hover:border-primary hover:opacity-100 group-hover/card:opacity-100"
                }`}
                onPointerDown={(event) => startResize("left", event)}
                type="button"
              >
                <span className="h-5 w-1 rounded-full bg-muted-foreground/50" />
              </button>

              {/* Right freeform width drag handle */}
              <button
                aria-label="Drag right edge to resize width"
                className={`absolute top-1/2 -right-2.5 z-10 flex h-12 w-3.5 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border bg-card shadow-sm transition-opacity ${
                  draggingHandle === "right"
                    ? "border-primary opacity-100 ring-2 ring-primary/30"
                    : "border-border opacity-70 hover:border-primary hover:opacity-100 group-hover/card:opacity-100"
                }`}
                onPointerDown={(event) => startResize("right", event)}
                type="button"
              >
                <span className="h-5 w-1 rounded-full bg-muted-foreground/50" />
              </button>

              {/* Bottom freeform height drag handle */}
              <button
                aria-label="Drag bottom edge to resize height"
                className={`absolute -bottom-2.5 left-1/2 z-10 flex h-3.5 w-12 -translate-x-1/2 cursor-ns-resize items-center justify-center rounded-full border bg-card shadow-sm transition-opacity ${
                  draggingHandle === "bottom"
                    ? "border-primary opacity-100 ring-2 ring-primary/30"
                    : "border-border opacity-70 hover:border-primary hover:opacity-100 group-hover/card:opacity-100"
                }`}
                onPointerDown={(event) => startResize("bottom", event)}
                type="button"
              >
                <span className="h-1 w-5 rounded-full bg-muted-foreground/50" />
              </button>

              {/* Bottom-right corner freeform diagonal drag handle */}
              <button
                aria-label="Drag corner to resize width and height"
                className={`absolute -right-2 -bottom-2 z-10 flex size-4 cursor-nwse-resize items-center justify-center rounded-full border bg-card shadow-sm transition-opacity ${
                  draggingHandle === "corner"
                    ? "border-primary bg-primary opacity-100 ring-2 ring-primary/30"
                    : "border-border opacity-70 hover:border-primary hover:opacity-100 group-hover/card:opacity-100"
                }`}
                onPointerDown={(event) => startResize("corner", event)}
                type="button"
              />

              {draggingHandle ? (
                <div className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 rounded-full bg-foreground px-2.5 py-0.5 font-mono text-[11px] font-medium text-background shadow-sm tabular-nums">
                  {rendered.width} × {rendered.height} px
                </div>
              ) : null}
            </div>

            {!hasInput && !draggingHandle ? (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-card/95 px-3 py-1 text-xs text-muted-foreground shadow-xs">
                Showing sample snippet — edit on the left or drag edges to resize
              </div>
            ) : null}
          </div>
        </WorkspaceSurface>
      </SplitStack>

      <ToolOptionsPanel
        action={
          <Button className="w-full" disabled={props.disabled} onClick={resetSettings} size="xs" variant="outline">
            <RotateCcw aria-hidden="true" />
            Reset style
          </Button>
        }
        className="h-full min-h-0 min-w-0 overflow-y-auto bg-card"
        stickyAction
        title="Card Studio"
        variant="plain"
      >
        <div className="flex flex-col gap-5">
          <Field>
            <FieldLabel>
              Backdrop{" "}
              <span className="font-normal text-muted-foreground">
                ·{" "}
                {backdropMode === "presets"
                  ? transparentBackdrop
                    ? "Transparent"
                    : (CODE_THEMES.find((preset) => preset.id === settings.theme)?.label ?? "Aurora")
                  : backdropMode === "solid"
                    ? solidColor
                    : backdropMode === "gradient"
                      ? `${gradientAngle}°`
                      : backdropImageName || "Custom image"}
              </span>
            </FieldLabel>
            <Tabs onValueChange={(next) => setBackdropMode(next as BackdropMode)} value={backdropMode}>
              <TabsList className="w-full" variant="pills">
                <TabsTrigger className="flex-1" value="presets">
                  Presets
                </TabsTrigger>
                <TabsTrigger className="flex-1" value="solid">
                  Solid
                </TabsTrigger>
                <TabsTrigger className="flex-1" value="gradient">
                  Gradient
                </TabsTrigger>
                <TabsTrigger className="flex-1" value="image">
                  Image
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {backdropMode === "presets" ? (
              <div className="mt-2 grid gap-1.5">
                <div className="grid grid-cols-8 gap-1.5" role="radiogroup" aria-label="Backdrop theme">
                  {CODE_THEMES.map((preset) => {
                    const active = !transparentBackdrop && settings.theme === preset.id;
                    return (
                      <button
                        aria-checked={active}
                        aria-label={preset.label}
                        className={`h-7 rounded-lg border transition outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          active ? "scale-105 border-primary ring-2 ring-primary/35" : "border-border hover:scale-105"
                        }`}
                        disabled={props.disabled}
                        key={preset.id}
                        onClick={() => {
                          setTransparentBackdrop(false);
                          props.onSettingChange("theme", preset.id);
                        }}
                        role="radio"
                        style={{ background: preset.cssBackground }}
                        type="button"
                      />
                    );
                  })}
                  <button
                    aria-checked={transparentBackdrop}
                    aria-label="Transparent backdrop"
                    className={`h-7 rounded-lg border transition outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      transparentBackdrop
                        ? "scale-105 border-primary ring-2 ring-primary/35"
                        : "border-border hover:scale-105"
                    }`}
                    disabled={props.disabled}
                    onClick={() => setTransparentBackdrop(true)}
                    role="radio"
                    style={{
                      backgroundImage:
                        "linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)",
                      backgroundSize: "8px 8px",
                      backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0",
                    }}
                    type="button"
                  />
                </div>
              </div>
            ) : backdropMode === "solid" ? (
              <div className="mt-2">
                <InlineHexInput
                  disabled={props.disabled}
                  id="cs-solid-bg"
                  label="Solid backdrop color"
                  onChange={setSolidColor}
                  value={solidColor}
                />
              </div>
            ) : backdropMode === "gradient" ? (
              <div className="mt-2 grid gap-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <InlineHexInput
                    disabled={props.disabled}
                    id="cs-grad-from"
                    label="Gradient start color"
                    onChange={setGradientFrom}
                    value={gradientFrom}
                  />
                  <InlineHexInput
                    disabled={props.disabled}
                    id="cs-grad-to"
                    label="Gradient end color"
                    onChange={setGradientTo}
                    value={gradientTo}
                  />
                </div>
                <DesignRange
                  disabled={props.disabled}
                  label="Angle"
                  max={360}
                  min={0}
                  onChange={setGradientAngle}
                  step={5}
                  suffix="°"
                  value={gradientAngle}
                />
              </div>
            ) : (
              <div className="mt-2 grid gap-2">
                <input
                  accept="image/png,image/jpeg,image/webp,image/avif"
                  aria-label="Upload backdrop image"
                  className="sr-only"
                  disabled={props.disabled}
                  onChange={handleBackdropImageUpload}
                  ref={backdropFileInputRef}
                  tabIndex={-1}
                  type="file"
                />
                {backdropImageUrl ? (
                  <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-1.5">
                    <img
                      alt="Backdrop preview"
                      className="size-9 shrink-0 rounded-md object-cover"
                      src={backdropImageUrl}
                    />
                    <Caption className="min-w-0 flex-1 truncate text-foreground">{backdropImageName}</Caption>
                    <Button
                      disabled={props.disabled}
                      onClick={() => backdropFileInputRef.current?.click()}
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      Replace
                    </Button>
                    <Button
                      aria-label="Remove backdrop image"
                      disabled={props.disabled}
                      onClick={() => {
                        setBackdropImageUrl(null);
                        setBackdropImageName("");
                      }}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <Button
                    className="w-full"
                    disabled={props.disabled}
                    onClick={() => backdropFileInputRef.current?.click()}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Upload aria-hidden="true" />
                    Upload backdrop image
                  </Button>
                )}
              </div>
            )}
          </Field>

          <div className="grid gap-2.5">
            <Field>
              <FieldLabel htmlFor="cs-canvas-size">Canvas size</FieldLabel>
              <Select
                disabled={props.disabled}
                id="cs-canvas-size"
                onChange={(event) => applyCanvasPreset(event.target.value)}
                value={canvasPreset}
              >
                {CANVAS_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-2.5">
              <Field>
                <FieldLabel htmlFor="cs-canvas-width">Width</FieldLabel>
                <Input
                  disabled={props.disabled}
                  id="cs-canvas-width"
                  max={2400}
                  min={360}
                  onChange={(event) => {
                    const num = Number(event.target.value);
                    setCanvasPreset("freeform");
                    setCustomWidth(Number.isFinite(num) && num > 0 ? num : null);
                  }}
                  placeholder={String(rendered.width)}
                  suffix="px"
                  type="number"
                  value={customWidth ?? ""}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="cs-canvas-height">Height</FieldLabel>
                <Input
                  disabled={props.disabled}
                  id="cs-canvas-height"
                  max={2400}
                  min={220}
                  onChange={(event) => {
                    const num = Number(event.target.value);
                    setCanvasPreset("freeform");
                    setCustomHeight(Number.isFinite(num) && num > 0 ? num : null);
                  }}
                  placeholder={String(rendered.height)}
                  suffix="px"
                  type="number"
                  value={customHeight ?? ""}
                />
              </Field>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="cs-language">Language</FieldLabel>
              <Select
                disabled={props.disabled}
                id="cs-language"
                onChange={(event) => props.onSettingChange("language", event.target.value)}
                value={settings.language}
              >
                <option value="auto">Auto-detect</option>
                <option value="typescript">TypeScript</option>
                <option value="javascript">JavaScript</option>
                <option value="python">Python</option>
                <option value="go">Go</option>
                <option value="rust">Rust</option>
                <option value="html">HTML</option>
                <option value="css">CSS</option>
                <option value="sql">SQL</option>
                <option value="json">JSON</option>
                <option value="bash">Bash</option>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="cs-surface">Editor surface</FieldLabel>
              <Select
                disabled={props.disabled}
                id="cs-surface"
                onChange={(event) => props.onSettingChange("surface", event.target.value)}
                value={settings.surface}
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="cs-chrome">Window chrome</FieldLabel>
              <Select
                disabled={props.disabled}
                id="cs-chrome"
                onChange={(event) => props.onSettingChange("chrome", event.target.value)}
                value={settings.chrome}
              >
                <option value="macos">macOS</option>
                <option value="minimal">Minimal</option>
                <option value="none">None</option>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="cs-padding">Padding</FieldLabel>
              <Select
                disabled={props.disabled}
                id="cs-padding"
                onChange={(event) => {
                  const val = event.target.value;
                  const num = Number(val);
                  setPaddingOverride(Number.isFinite(num) ? num : null);
                  if (val === "32" || val === "48" || val === "64" || val === "80") {
                    props.onSettingChange("padding", val);
                  }
                }}
                value={String(settings.padding)}
              >
                <option value="0">None (0 px)</option>
                <option value="16">16 px</option>
                <option value="32">32 px</option>
                <option value="48">48 px</option>
                <option value="64">64 px</option>
                <option value="80">80 px</option>
                <option value="96">96 px</option>
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="cs-title">File title</FieldLabel>
            <Input
              disabled={props.disabled || settings.chrome === "none"}
              id="cs-title"
              maxLength={80}
              onChange={(event) => props.onSettingChange("title", event.target.value)}
              placeholder="App.tsx"
              value={settings.title}
            />
          </Field>

          <DesignRange
            disabled={props.disabled}
            label="Font size"
            max={18}
            min={13}
            onChange={(value) => props.onSettingChange("fontSize", value)}
            step={1}
            suffix="px"
            value={settings.fontSize}
          />

          <DesignRange
            disabled={props.disabled}
            label="Corner radius"
            max={28}
            min={0}
            onChange={(value) => props.onSettingChange("borderRadius", value)}
            step={2}
            suffix="px"
            value={settings.borderRadius}
          />

          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <div className="min-w-0">
              <FieldLabel htmlFor="cs-line-numbers">Line numbers</FieldLabel>
              <Muted className="text-xs text-muted-foreground">Show gutter numbers beside each line.</Muted>
            </div>
            <Switch
              checked={settings.lineNumbers}
              disabled={props.disabled}
              id="cs-line-numbers"
              onCheckedChange={(checked) => props.onSettingChange("lineNumbers", checked)}
              size="sm"
            />
          </div>
        </div>
      </ToolOptionsPanel>
    </SettingsStack>
  );
}

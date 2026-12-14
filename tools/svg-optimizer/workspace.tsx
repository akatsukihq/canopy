"use client";

import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  Image as ImageIcon,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Upload,
} from "lucide-react";
import { type CSSProperties, type DragEvent, useRef, useState } from "react";

import { DesignRange } from "@/app/devtools/components/color-design/DesignWorkspace";
import { CodeEditor } from "@/components/content/CodeEditor";
import { textInputFileIssue } from "@/components/FileInput";
import { downloadResultContent } from "@/components/ResultView";
import { SettingsStack, SplitStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Alert,
  AlertDescription,
  Button,
  Caption,
  ContentState,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FieldRoot as Field,
  FieldLabel,
  Muted,
  Select,
  StatusBadge,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  ToolActionButton,
  ToolOptionsPanel,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import { readTextFileForEditor } from "@/lib/tool-framework/textFileInput";
import {
  DEFAULT_SVG_SETTINGS,
  formatBytes,
  optimizeSvgMarkup,
  parseSvgSettings,
  rasterizeSvgToPng,
  SVG_STARTER_EXAMPLES,
  svgToPreviewDataUrl,
  type SvgOptimizationResult,
  type SvgOutputMode,
} from "./model";

type PreviewBackdrop = "checkerboard" | "light" | "dark";
type OutputView = "split" | "preview" | "code";
type PreviewSource = "optimized" | "original";

const BACKDROP_STYLES: Record<PreviewBackdrop, CSSProperties> = {
  checkerboard: {
    backgroundColor: "#f8fafc",
    backgroundImage:
      "linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)",
    backgroundSize: "20px 20px",
    backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0",
  },
  light: {
    backgroundColor: "#ffffff",
  },
  dark: {
    backgroundColor: "#0f172a",
  },
};

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 100);
}

export default function SvgOptimizerWorkspace(props: WorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [outputView, setOutputView] = useState<OutputView>("split");
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>("checkerboard");
  const [previewSource, setPreviewSource] = useState<PreviewSource>("optimized");
  const [zoom, setZoom] = useState(1);
  const [copied, setCopied] = useState(false);
  const [exportingScale, setExportingScale] = useState<number | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const settings = parseSvgSettings(props.settings);
  const sourceText = props.input.text;
  const hasInput = sourceText.trim().length > 0;

  let optimization: SvgOptimizationResult | null = null;
  let localError = props.error ?? "";
  if (hasInput) {
    try {
      optimization = optimizeSvgMarkup(sourceText, settings);
      localError = "";
    } catch (error) {
      localError = error instanceof Error ? error.message : "Could not optimize SVG markup.";
    }
  }

  const activeSvg =
    optimization === null ? null : previewSource === "original" ? sourceText.trim() : optimization.optimizedSvg;
  const previewSrc = activeSvg ? svgToPreviewDataUrl(activeSvg) : null;

  async function handleCopyOutput() {
    if (!optimization) return;
    try {
      await navigator.clipboard.writeText(optimization.formattedOutput);
      setCopied(true);
      toast.success("Copied output to clipboard.");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Could not access the clipboard.");
    }
  }

  function handleDownloadSvg() {
    if (!optimization) return;
    downloadResultContent(optimization.optimizedSvg, "image/svg+xml;charset=utf-8", "optimized.svg");
  }

  async function handleDownloadPng(scale: 1 | 2 | 4) {
    if (!optimization || exportingScale !== null) return;
    setExportingScale(scale);
    try {
      const blob = await rasterizeSvgToPng(optimization.optimizedSvg, scale);
      downloadBlob(blob, `optimized-${scale}x.png`);
      toast.success(`Downloaded ${scale}x PNG.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export PNG.");
    } finally {
      setExportingScale(null);
    }
  }

  async function handlePasteSvg() {
    try {
      const text = await navigator.clipboard.readText();
      props.onInputChange({ ...props.input, files: [], text: text.slice(0, 524288) });
    } catch {
      toast.error("Could not read from the clipboard.");
    }
  }

  async function loadSvgFile(file: File) {
    const acceptFiles = props.spec.input.kind === "text" ? props.spec.input.acceptFiles : undefined;
    if (acceptFiles) {
      const issue = textInputFileIssue(file, acceptFiles);
      if (issue) {
        toast.error(issue);
        return;
      }
    }
    try {
      const loaded = await readTextFileForEditor(file, {
        maxLength: props.spec.input.kind === "text" ? props.spec.input.maxLength : 524288,
      });
      props.onInputChange({ ...props.input, files: [file], text: loaded.text });
    } catch {
      toast.error(`${file.name} could not be read as SVG text.`);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (props.disabled) return;
    const file = event.dataTransfer.files[0];
    if (file) void loadSvgFile(file);
  }

  function resetSettings() {
    props.onSettingChange("multipass", DEFAULT_SVG_SETTINGS.multipass);
    props.onSettingChange("removeDimensions", DEFAULT_SVG_SETTINGS.removeDimensions);
    props.onSettingChange("pretty", DEFAULT_SVG_SETTINGS.pretty);
    props.onSettingChange("floatPrecision", DEFAULT_SVG_SETTINGS.floatPrecision);
    props.onSettingChange("outputMode", DEFAULT_SVG_SETTINGS.outputMode);
  }

  const savingsBadgeText = optimization
    ? `${formatBytes(optimization.originalBytes)} → ${formatBytes(optimization.optimizedBytes)} (${
        optimization.savedPercent > 0
          ? `-${optimization.savedPercent}%`
          : optimization.savedPercent < 0
            ? `+${Math.abs(optimization.savedPercent)}%`
            : "0%"
      })`
    : null;

  const outputModeLabels: Record<SvgOutputMode, string> = {
    svg: "Optimized SVG",
    jsx: "React JSX",
    tsx: "React TSX",
    "data-uri": "CSS Data URI",
  };

  return (
    <div
      className="h-full min-h-0 min-w-0"
      onDragOver={(event) => {
        if (props.disabled) return;
        event.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      <input
        accept="image/svg+xml,.svg"
        aria-label="Upload SVG file"
        className="sr-only"
        disabled={props.disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void loadSvgFile(file);
          event.target.value = "";
        }}
        ref={fileInputRef}
        type="file"
      />

      <SettingsStack className="h-full" collapsible defaultSize={76} minSize={68}>
        <div className="relative flex h-full min-h-0 min-w-0 flex-col">
          {dragActive ? (
            <div className="pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-accent/90">
              <div className="rounded-lg bg-card px-4 py-2.5 text-sm font-semibold text-foreground shadow-sm">
                Drop an SVG file to optimize it
              </div>
            </div>
          ) : null}

          <SplitStack
            className="h-full min-h-0 flex-1"
            defaultSize={44}
            minSize={28}
            orientation="horizontal"
            presentation
          >
            <WorkspaceSurface
              actions={
                <>
                  <ToolActionButton
                    action="paste"
                    disabled={props.disabled}
                    onClick={() => void handlePasteSvg()}
                    type="button"
                  >
                    Paste
                  </ToolActionButton>
                  <ToolActionButton
                    action="upload"
                    disabled={props.disabled}
                    onClick={() => fileInputRef.current?.click()}
                    type="button"
                  >
                    Upload
                  </ToolActionButton>
                </>
              }
              className="h-full min-h-0"
              purpose="editor"
              title="SVG Markup"
            >
              <div className="min-h-0 flex-1">
                <CodeEditor
                  aria-label="SVG markup"
                  disabled={props.disabled}
                  fadeToolbar
                  language="xml"
                  maxLength={524288}
                  onChange={(text) => props.onInputChange({ ...props.input, text })}
                  placeholder="Paste <svg>...</svg> markup here or upload a .svg file"
                  showLineNumbers
                  value={sourceText}
                />
              </div>
            </WorkspaceSurface>

            <WorkspaceSurface
              actions={
                <div className="flex flex-wrap items-center gap-1.5">
                  {savingsBadgeText ? (
                    <StatusBadge variant={optimization && optimization.savedBytes >= 0 ? "success" : "neutral"}>
                      {savingsBadgeText}
                    </StatusBadge>
                  ) : null}
                  <ToolActionButton
                    action="copy"
                    disabled={!optimization}
                    icon={copied ? <Check aria-hidden="true" /> : undefined}
                    onClick={() => void handleCopyOutput()}
                    type="button"
                  >
                    {copied ? "Copied" : "Copy"}
                  </ToolActionButton>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button disabled={!optimization || exportingScale !== null} size="xs" variant="default">
                        <Download aria-hidden="true" />
                        {exportingScale ? `PNG ${exportingScale}x…` : "Export"}
                        <ChevronDown aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={handleDownloadSvg}>
                        <FileCode2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Download SVG ({optimization?.downloadName ?? "optimized.svg"})
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => void handleDownloadPng(1)}>
                        <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Download PNG 1x ({optimization?.dimensions.width ?? 0} × {optimization?.dimensions.height ?? 0})
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void handleDownloadPng(2)}>
                        <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Download PNG 2x ({(optimization?.dimensions.width ?? 0) * 2} ×{" "}
                        {(optimization?.dimensions.height ?? 0) * 2})
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void handleDownloadPng(4)}>
                        <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Download PNG 4x ({(optimization?.dimensions.width ?? 0) * 4} ×{" "}
                        {(optimization?.dimensions.height ?? 0) * 4})
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              }
              className="h-full min-h-0"
              meta={
                optimization ? (
                  <Caption className="tabular-nums text-muted-foreground">
                    {optimization.dimensions.width} × {optimization.dimensions.height} px
                  </Caption>
                ) : undefined
              }
              purpose="result"
              title="Preview & Output"
            >
              {optimization ? (
                <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/25 px-3 py-1.5">
                  <Tabs onValueChange={(value) => setOutputView(value as OutputView)} value={outputView}>
                    <TabsList variant="pills">
                      <TabsTrigger value="split">Split</TabsTrigger>
                      <TabsTrigger value="preview">Preview</TabsTrigger>
                      <TabsTrigger value="code">Code ({outputModeLabels[settings.outputMode]})</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <Caption className="hidden truncate font-mono text-[11px] text-muted-foreground sm:block">
                    {optimization.downloadName}
                  </Caption>
                </div>
              ) : null}

              {localError ? (
                <div className="p-4">
                  <Alert variant="destructive">
                    <AlertDescription>{localError}</AlertDescription>
                  </Alert>
                </div>
              ) : !optimization ? (
                <ContentState
                  action={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <Button
                        onClick={() =>
                          props.onInputChange({ ...props.input, files: [], text: SVG_STARTER_EXAMPLES[0].markup })
                        }
                        size="sm"
                        variant="default"
                      >
                        Load sample SVG
                      </Button>
                      <Button onClick={() => fileInputRef.current?.click()} size="sm" variant="outline">
                        <Upload aria-hidden="true" />
                        Upload .svg
                      </Button>
                    </div>
                  }
                  className="min-h-0 flex-1"
                  description="Paste SVG markup on the left or upload a .svg file to optimize paths, inspect savings, convert to React JSX/TSX, and export PNGs."
                  icon={<FileCode2 aria-hidden="true" />}
                  state="empty"
                  title="Ready to optimize SVG"
                />
              ) : (
                <div
                  className={
                    outputView === "split"
                      ? "grid min-h-0 flex-1 grid-rows-[minmax(12rem,1fr)_minmax(11rem,1fr)] divide-y divide-border"
                      : "flex min-h-0 flex-1 flex-col"
                  }
                >
                  {outputView !== "code" ? (
                    <div
                      className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6 pb-14"
                      style={BACKDROP_STYLES[backdrop]}
                    >
                      {previewSrc ? (
                        <img
                          alt={previewSource === "original" ? "Original SVG preview" : "Optimized SVG preview"}
                          className="max-h-full max-w-full object-contain transition-transform"
                          src={previewSrc}
                          style={{ transform: `scale(${zoom})`, transformOrigin: "center" }}
                        />
                      ) : null}

                      {/* Floating compact canvas HUD — only appears when previewing an SVG */}
                      <div className="absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto rounded-full border border-border bg-card/92 px-2 py-1 shadow-sm backdrop-blur-sm">
                        <div className="inline-flex items-center gap-0.5">
                          {(
                            [
                              { id: "checkerboard", label: "Grid" },
                              { id: "light", label: "Light" },
                              { id: "dark", label: "Dark" },
                            ] as const
                          ).map((item) => (
                            <button
                              aria-pressed={backdrop === item.id}
                              className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                                backdrop === item.id
                                  ? "bg-accent text-accent-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              }`}
                              key={item.id}
                              onClick={() => setBackdrop(item.id)}
                              type="button"
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>

                        <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border" />

                        <div className="inline-flex items-center gap-0.5">
                          {(["optimized", "original"] as const).map((mode) => (
                            <button
                              aria-pressed={previewSource === mode}
                              className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize transition ${
                                previewSource === mode
                                  ? "bg-accent text-accent-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              }`}
                              key={mode}
                              onClick={() => setPreviewSource(mode)}
                              type="button"
                            >
                              {mode}
                            </button>
                          ))}
                        </div>

                        <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border" />

                        <TooltipProvider>
                          <div className="inline-flex items-center gap-0.5">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  aria-label="Zoom out"
                                  className="size-6 rounded-full"
                                  onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.25) * 100) / 100))}
                                  size="icon-xs"
                                  variant="ghost"
                                >
                                  <Minus aria-hidden="true" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Zoom out</TooltipContent>
                            </Tooltip>
                            <Caption className="min-w-9 text-center text-[11px] tabular-nums text-muted-foreground">
                              {Math.round(zoom * 100)}%
                            </Caption>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  aria-label="Zoom in"
                                  className="size-6 rounded-full"
                                  onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.25) * 100) / 100))}
                                  size="icon-xs"
                                  variant="ghost"
                                >
                                  <Plus aria-hidden="true" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Zoom in</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  aria-label="Reset zoom"
                                  className="size-6 rounded-full"
                                  onClick={() => setZoom(1)}
                                  size="icon-xs"
                                  variant="ghost"
                                >
                                  <Maximize2 aria-hidden="true" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Reset zoom (100%)</TooltipContent>
                            </Tooltip>
                          </div>
                        </TooltipProvider>
                      </div>
                    </div>
                  ) : null}

                  {outputView !== "preview" ? (
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                      <div className="min-h-0 flex-1">
                        <CodeEditor
                          aria-label="Optimized output code"
                          fadeToolbar
                          language={optimization.outputLanguage}
                          readOnly
                          showLineNumbers
                          value={optimization.formattedOutput}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </WorkspaceSurface>
          </SplitStack>
        </div>

        <ToolOptionsPanel
          action={
            <Button className="w-full" disabled={props.disabled} onClick={resetSettings} size="xs" variant="outline">
              <RotateCcw aria-hidden="true" />
              Reset
            </Button>
          }
          className="h-full min-h-0 min-w-0 overflow-y-auto bg-card"
          stickyAction
          title="Optimization"
          variant="plain"
        >
          <div className="flex flex-col gap-5">
            <Field>
              <FieldLabel htmlFor="svg-output-mode">Output format</FieldLabel>
              <Select
                disabled={props.disabled}
                id="svg-output-mode"
                onChange={(event) => props.onSettingChange("outputMode", event.target.value)}
                value={settings.outputMode}
              >
                <option value="svg">Optimized SVG</option>
                <option value="jsx">React JSX</option>
                <option value="tsx">React TSX Component</option>
                <option value="data-uri">CSS Data URI</option>
              </Select>
            </Field>

            <DesignRange
              disabled={props.disabled}
              label="Coordinate precision"
              max={5}
              min={0}
              onChange={(value) => props.onSettingChange("floatPrecision", value)}
              step={1}
              value={settings.floatPrecision}
            />

            <div className="flex flex-col gap-3.5 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <FieldLabel htmlFor="svg-multipass">Multi-pass cleanup</FieldLabel>
                  <Muted className="text-xs text-muted-foreground">Repeat passes until size stops shrinking.</Muted>
                </div>
                <Switch
                  checked={settings.multipass}
                  disabled={props.disabled}
                  id="svg-multipass"
                  onCheckedChange={(checked) => props.onSettingChange("multipass", checked)}
                  size="sm"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <FieldLabel htmlFor="svg-remove-dims">Remove width &amp; height</FieldLabel>
                  <Muted className="text-xs text-muted-foreground">Keep viewBox so artwork scales responsively.</Muted>
                </div>
                <Switch
                  checked={settings.removeDimensions}
                  disabled={props.disabled}
                  id="svg-remove-dims"
                  onCheckedChange={(checked) => props.onSettingChange("removeDimensions", checked)}
                  size="sm"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <FieldLabel htmlFor="svg-pretty">Pretty-print markup</FieldLabel>
                  <Muted className="text-xs text-muted-foreground">Format tags with clean two-space indentation.</Muted>
                </div>
                <Switch
                  checked={settings.pretty}
                  disabled={props.disabled}
                  id="svg-pretty"
                  onCheckedChange={(checked) => props.onSettingChange("pretty", checked)}
                  size="sm"
                />
              </div>
            </div>

            {optimization ? (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/35 p-3">
                <div>
                  <Caption className="block text-muted-foreground">Original</Caption>
                  <span className="text-sm font-semibold tabular-nums text-foreground">
                    {formatBytes(optimization.originalBytes)}
                  </span>
                </div>
                <div>
                  <Caption className="block text-muted-foreground">Optimized</Caption>
                  <span className="text-sm font-semibold tabular-nums text-foreground">
                    {formatBytes(optimization.optimizedBytes)}
                  </span>
                </div>
                <div className="col-span-2 border-t border-border pt-2">
                  <Caption className="block text-muted-foreground">Size change</Caption>
                  <span className="text-sm font-semibold tabular-nums text-primary">
                    {optimization.savedBytes >= 0
                      ? `Saved ${formatBytes(optimization.savedBytes)} (-${optimization.savedPercent}%)`
                      : `Increased ${formatBytes(Math.abs(optimization.savedBytes))} (+${Math.abs(optimization.savedPercent)}%)`}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </ToolOptionsPanel>
      </SettingsStack>
    </div>
  );
}

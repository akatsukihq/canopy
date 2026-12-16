"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Eye,
  Moon,
  Palette,
  Sparkles,
  Sun,
  Type,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";

import { CodeEditor } from "@/components/content/CodeEditor";
import { downloadResultContent } from "@/components/ResultView";
import { SplitStack } from "@/components/Stacks";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Button,
  ColorSwatch,
  FieldRoot as Field,
  FieldLabel,
  Input,
  Select,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkspacePanelHeader,
  toast,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils";
import { EXPORT_FORMATS, exportDesignSystem, getExportFormatMeta } from "./exporters";
import { parseHex, type RampSwatch, type WcagGrade } from "./oklch";
import {
  DEFAULT_SETTINGS,
  FONT_PAIRINGS,
  SCALE_RATIO_CHOICES,
  THEME_PRESETS,
  buildDesignSystem,
  evaluateFluidPx,
  getPresetById,
  getSwatch,
  parseDesignSystemSettings,
  type DesignSystemSnapshot,
  type ExportFormatId,
  type RadiusStyle,
  type ThemePresetId,
} from "./scales";

type StudioTab = "colors" | "type" | "preview" | "export";
type SwatchCopyMode = "hex" | "oklch";
type MatrixFilter = "all" | "pass-aa" | "fail";

const DEFAULT_SPECIMEN_TEXT = "Perceptually balanced interfaces scale effortlessly.";
const DEFAULT_PREVIEW_PROJECT_NAME = "Canopy Design System";

const RADIUS_STYLE_OPTIONS: readonly { readonly id: RadiusStyle; readonly label: string }[] = [
  { id: "sharp", label: "Sharp" },
  { id: "balanced", label: "Balanced" },
  { id: "soft", label: "Soft" },
  { id: "pill", label: "Pill" },
];

const VIEWPORT_BREAKPOINTS: readonly { readonly width: number; readonly label: string }[] = [
  { width: 375, label: "Mobile" },
  { width: 768, label: "Tablet" },
  { width: 1024, label: "Laptop" },
  { width: 1440, label: "Desktop" },
];

const EXPORT_PILL_LABELS: Readonly<Record<ExportFormatId, string>> = {
  "tailwind-v4": "Tailwind v4",
  css: "CSS Vars",
  "w3c-json": "W3C JSON",
  scss: "SCSS",
};

/** Compact hex input paired side-by-side with a squarish native color picker swatch. */
function CompactColorField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const valid = Boolean(parseHex(draft));
  const pickerHex = parseHex(value) ? value : "#0066ff";

  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <label htmlFor={`${id}-hex`} className="truncate text-xs font-medium text-foreground">
        {label}
      </label>
      <div className="flex w-[8.25rem] shrink-0 items-center gap-1.5">
        <span className="group/swatch relative flex size-7 shrink-0 items-center justify-center rounded-md border border-input bg-background p-0.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
          <ColorSwatch
            color={pickerHex}
            className="pointer-events-none size-full rounded-[3px] border border-border/60"
          />
          <input
            aria-label={`Pick ${label.toLowerCase()} visually`}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            disabled={disabled}
            type="color"
            value={pickerHex}
            onChange={(event) => {
              const next = event.target.value.toLowerCase();
              setDraft(next);
              onChange(next);
            }}
          />
        </span>
        <Input
          id={`${id}-hex`}
          aria-invalid={!valid}
          autoComplete="off"
          code
          disabled={disabled}
          spellCheck={false}
          value={draft}
          className="h-7 min-w-0 flex-1 px-2 text-xs"
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);
            const parsed = parseHex(raw);
            if (parsed) {
              const hex = `#${[parsed.r, parsed.g, parsed.b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
              onChange(hex);
            }
          }}
          onBlur={() => {
            if (!parseHex(draft)) setDraft(value);
          }}
        />
      </div>
    </div>
  );
}

/** Flat, single-row range slider with crisp tabular value readout. */
function CompactSlider({
  label,
  value,
  displayValue,
  min,
  max,
  step,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  displayValue: string;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <label htmlFor={id} className="font-medium text-muted-foreground">
          {label}
        </label>
        <span className="font-mono text-[11px] font-medium tabular-nums text-foreground">{displayValue}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer accent-primary"
      />
    </div>
  );
}

function gradeBadgeClass(grade: WcagGrade): string {
  switch (grade) {
    case "AAA":
      return "border-success/35 bg-success/10 text-success";
    case "AA":
      return "border-primary/35 bg-primary/10 text-primary";
    case "AA Large":
      return "border-border bg-muted text-foreground";
    case "Fail":
      return "border-destructive/30 bg-destructive/10 text-destructive";
  }
}

function shortGrade(grade: WcagGrade): string {
  return grade === "AA Large" ? "AA Lg" : grade;
}

export default function DesignSystemGeneratorWorkspace(props: WorkspaceProps) {
  const settings = useMemo(() => parseDesignSystemSettings(props.settings), [props.settings]);
  const system = useMemo(() => buildDesignSystem(settings), [settings]);

  const [activeTab, setActiveTab] = useState<StudioTab>("colors");
  const [openSections, setOpenSections] = useState<string[]>(["palette"]);
  const [copyMode, setCopyMode] = useState<SwatchCopyMode>("hex");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilter>("all");
  const [simulatedViewport, setSimulatedViewport] = useState<number>(1024);
  const [specimenText, setSpecimenText] = useState(DEFAULT_SPECIMEN_TEXT);
  const [previewSurface, setPreviewSurface] = useState<"light" | "dark">("light");
  const [showSemantics, setShowSemantics] = useState(false);

  // Interactive states inside the Tab 3 live UI Kit preview
  const [previewProjectName, setPreviewProjectName] = useState(DEFAULT_PREVIEW_PROJECT_NAME);
  const [previewAutoSync, setPreviewAutoSync] = useState(true);
  const [previewSavedTick, setPreviewSavedTick] = useState(0);

  const pendingExampleSyncRef = useRef(false);
  const update = props.onSettingChange;
  const activePreset = getPresetById(settings.preset);

  const resetRef = useRef<() => void>(() => undefined);
  resetRef.current = () => {
    pendingExampleSyncRef.current = false;
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      update(key, value);
    }
    setCopyMode("hex");
    setMatrixFilter("all");
    setSimulatedViewport(1024);
    setSpecimenText(DEFAULT_SPECIMEN_TEXT);
    setPreviewSurface("light");
    setShowSemantics(false);
    setPreviewProjectName(DEFAULT_PREVIEW_PROJECT_NAME);
    setPreviewAutoSync(true);
    setPreviewSavedTick(0);
    toast.success("Reset tokens to Ocean SaaS defaults");
  };

  const handleTabChange = (nextTab: StudioTab) => {
    setActiveTab(nextTab);
    if (nextTab === "colors") {
      setOpenSections(["palette"]);
    } else if (nextTab === "type") {
      setOpenSections(["typography", "spacing"]);
    }
  };

  const applyPreset = (presetId: ThemePresetId) => {
    const preset = getPresetById(presetId);
    update("preset", preset.id);
    for (const [key, value] of Object.entries(preset.settings)) {
      update(key, value);
    }
    toast.success(`Loaded ${preset.name} preset`);
  };

  useEffect(() => {
    if (!pendingExampleSyncRef.current) return;
    pendingExampleSyncRef.current = false;
    const preset = getPresetById(settings.preset);
    for (const [key, value] of Object.entries(preset.settings)) {
      if (!Object.is(props.settings[key], value)) {
        update(key, value);
      }
    }
  }, [props.input, props.settings, settings.preset, update]);

  const copyText = useCallback(async (text: string, key: string, message?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(message ?? `Copied ${text}`);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1500);
    } catch {
      toast.error("Could not access clipboard");
    }
  }, []);

  const exportMeta = useMemo(() => getExportFormatMeta(settings.exportFormat), [settings.exportFormat]);
  const exportCode = useMemo(() => exportDesignSystem(system, settings.exportFormat), [system, settings.exportFormat]);

  const handleDownloadExport = () => {
    downloadResultContent(exportCode, exportMeta.mimeType, exportMeta.fileName, "design-system-generator");
    toast.success(`Downloaded ${exportMeta.fileName}`);
  };

  const totalColorStops = system.palettes.length * 11;
  const statusSummary = `${totalColorStops} color stops · WCAG AA ${system.contrastMatrix.aaPassCount}/${system.contrastMatrix.totalPairs} · Fluid ${settings.minViewport}–${settings.maxViewport}px`;

  useEffect(() => {
    props.onToolbarActionsChange?.({
      exampleLabel: activePreset.name,
      exampleVariant: "outline",
      onExample: () => {
        pendingExampleSyncRef.current = true;
      },
      onReset: () => resetRef.current(),
      before:
        activeTab === "export" ? undefined : (
          <Button
            size="xs"
            variant="outline"
            disabled={props.disabled}
            onClick={() => void copyText(exportCode, "toolbar-export", `Copied ${exportMeta.label}`)}
          >
            {copiedKey === "toolbar-export" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            Copy {exportMeta.shortLabel}
          </Button>
        ),
      status: statusSummary,
      statusMeta: (
        <span className="inline-flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span>{activePreset.name}</span>
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          <span>{system.typography.length} type</span>
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          <span>{settings.spacingBase}px grid</span>
        </span>
      ),
    });
    return () => props.onToolbarActionsChange?.(null);
  }, [
    activePreset.name,
    activeTab,
    copiedKey,
    copyText,
    exportCode,
    exportMeta,
    props.disabled,
    props.onToolbarActionsChange,
    settings.spacingBase,
    statusSummary,
    system.typography.length,
  ]);

  const handleSwatchClick = (paletteKey: string, swatch: RampSwatch) => {
    const value = copyMode === "oklch" ? swatch.oklchCss : swatch.hex;
    const key = `${paletteKey}-${swatch.step}`;
    void copyText(value, key, `Copied ${paletteKey}-${swatch.step}: ${value}`);
  };

  const panelHeaderActions =
    activeTab === "colors" ? (
      <div
        className="inline-flex shrink-0 items-center rounded-md border border-border bg-card p-0.5 max-md:my-1"
        role="group"
        aria-label="Swatch copy format"
      >
        {(["hex", "oklch"] as const).map((mode) => (
          <Tooltip key={mode}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-pressed={copyMode === mode}
                onClick={() => setCopyMode(mode)}
                className={cn(
                  "rounded-[4px] px-2 py-1 text-[11px] font-medium uppercase transition-colors",
                  copyMode === mode
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {mode}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              Click any swatch to copy its {mode === "oklch" ? "OKLCH" : "HEX"} value
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
    ) : activeTab === "preview" ? (
      <div
        className="inline-flex shrink-0 items-center rounded-md border border-border bg-card p-0.5 max-md:my-1"
        role="group"
        aria-label="Preview surface mode"
      >
        <button
          type="button"
          aria-pressed={previewSurface === "light"}
          onClick={() => setPreviewSurface("light")}
          className={cn(
            "inline-flex items-center gap-1 rounded-[4px] px-2 py-1 text-[11px] font-medium transition-colors",
            previewSurface === "light"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Sun className="size-3" aria-hidden="true" />
          Light
        </button>
        <button
          type="button"
          aria-pressed={previewSurface === "dark"}
          onClick={() => setPreviewSurface("dark")}
          className={cn(
            "inline-flex items-center gap-1 rounded-[4px] px-2 py-1 text-[11px] font-medium transition-colors",
            previewSurface === "dark"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Moon className="size-3" aria-hidden="true" />
          Dark
        </button>
      </div>
    ) : null;

  const panelHeaderMeta =
    activeTab === "type" ? (
      <span className="hidden font-mono text-[11px] tabular-nums text-muted-foreground @[640px]:inline">
        clamp({settings.minViewport}px → {settings.maxViewport}px)
      </span>
    ) : activeTab === "export" ? (
      <span className="hidden font-mono text-[11px] text-muted-foreground @[640px]:inline">{exportMeta.fileName}</span>
    ) : null;

  const maxSpacingPx = system.spacing[system.spacing.length - 1]?.px ?? settings.spacingBase * 24;

  return (
    <TooltipProvider>
      <SplitStack
        className="h-full"
        collapsible
        collapseSide="secondary"
        collapseLabel="Token Controls"
        defaultSize={76}
        minSize={65}
        maxSize={82}
        storageKey="canopy:design-system-split-v2"
      >
        {/* LEFT MAIN STUDIO PANEL */}
        <Tabs
          value={activeTab}
          onValueChange={(value) => handleTabChange(value as StudioTab)}
          className="flex h-full min-h-[34rem] min-w-0 flex-col gap-0 overflow-hidden bg-background lg:min-h-0"
        >
          <WorkspacePanelHeader
            className="gap-2 px-3 sm:px-3.5 max-md:h-auto max-md:flex-wrap max-md:gap-y-0 max-md:py-0 max-md:[&>div:first-child]:w-full max-md:[&>div:first-child]:flex-none"
            meta={panelHeaderMeta}
            actions={panelHeaderActions}
          >
            <TabsList variant="line" className="h-[51px] gap-0.5 border-b-0 max-md:h-11 max-md:w-full">
              <TabsTrigger value="colors" className="h-[51px] px-2.5 text-xs sm:px-3 max-md:h-11 max-md:shrink-0">
                <Palette className="size-3.5" aria-hidden="true" />
                <span>Colors &amp; Contrast</span>
              </TabsTrigger>
              <TabsTrigger value="type" className="h-[51px] px-2.5 text-xs sm:px-3 max-md:h-11 max-md:shrink-0">
                <Type className="size-3.5" aria-hidden="true" />
                <span>Type &amp; Spacing</span>
              </TabsTrigger>
              <TabsTrigger value="preview" className="h-[51px] px-2.5 text-xs sm:px-3 max-md:h-11 max-md:shrink-0">
                <Eye className="size-3.5" aria-hidden="true" />
                <span>UI Preview</span>
              </TabsTrigger>
              <TabsTrigger value="export" className="h-[51px] px-2.5 text-xs sm:px-3 max-md:h-11 max-md:shrink-0">
                <Code2 className="size-3.5" aria-hidden="true" />
                <span>Export</span>
              </TabsTrigger>
            </TabsList>
          </WorkspacePanelHeader>

          {/* TAB 1: COLORS & CONTRAST */}
          <TabsContent value="colors" className="@container min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
            <div
              role="region"
              aria-label="Color ramps and contrast matrix"
              className="w-full max-w-full min-w-0 divide-y divide-border overflow-x-hidden"
            >
              {/* 6 Color Ramp Strips */}
              <div className="space-y-2.5 px-3.5 py-2.5 min-[64rem]:pr-9">
                {system.palettes.map((palette) => (
                  <div key={palette.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 max-md:flex-wrap">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="inline-block size-2.5 shrink-0 rounded-[3px] border border-border"
                          style={{ backgroundColor: getSwatch(palette.swatches, 500).hex }}
                        />
                        <span className="text-xs font-semibold text-foreground">{palette.label}</span>
                        <span className="truncate font-mono text-[11px] text-muted-foreground">
                          --color-{palette.key}-*
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                        500 · {getSwatch(palette.swatches, 500).onWhiteWcag.toFixed(1)}:1 on white
                      </span>
                    </div>

                    <div className="grid grid-cols-6 gap-1 max-md:grid-cols-4 @[640px]:grid-cols-11">
                      {palette.swatches.map((swatch) => {
                        const key = `${palette.key}-${swatch.step}`;
                        const isCopied = copiedKey === key;
                        const displayToken =
                          copyMode === "oklch"
                            ? `L${swatch.oklch.L.toFixed(2)} C${swatch.oklch.C.toFixed(2).replace(/^0/, "")}`
                            : swatch.hex;
                        return (
                          <Tooltip key={swatch.step}>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => handleSwatchClick(palette.key, swatch)}
                                aria-label={`Copy ${palette.label} ${swatch.step} ${copyMode === "oklch" ? swatch.oklchCss : swatch.hex}`}
                                className="group flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card text-left transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                              >
                                <div
                                  className="relative flex h-10 w-full items-start justify-between p-1"
                                  style={{ backgroundColor: swatch.hex, color: swatch.bestTextHex }}
                                >
                                  <span className="font-mono text-[10px] font-semibold leading-none opacity-90">
                                    {swatch.step}
                                  </span>
                                  {isCopied ? (
                                    <Check className="size-3" aria-hidden="true" />
                                  ) : (
                                    <Copy
                                      className="size-2.5 opacity-0 transition-opacity group-hover:opacity-85"
                                      aria-hidden="true"
                                    />
                                  )}
                                </div>
                                <div className="px-1 py-1">
                                  <span className="block truncate font-mono text-[10px] font-medium tracking-tight leading-tight text-foreground">
                                    {displayToken}
                                  </span>
                                </div>
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top">
                              <div className="space-y-0.5 text-xs">
                                <div className="font-semibold">
                                  {palette.label} {swatch.step}
                                </div>
                                <div className="font-mono">{swatch.hex}</div>
                                <div className="font-mono opacity-85">{swatch.oklchCss}</div>
                                <div className="opacity-85">
                                  On white: {swatch.onWhiteWcag.toFixed(2)}:1 · Lc {swatch.onWhiteApca}
                                </div>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Accessibility Contrast Matrix */}
              <div className="min-w-0 space-y-2.5 px-3.5 py-2.5 min-[64rem]:pr-9">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <h2 className="text-xs font-semibold text-foreground">
                      Accessibility Contrast Matrix (WCAG 2.1 + APCA)
                    </h2>
                    <span className="text-[11px] text-muted-foreground">
                      Foreground tokens audited against key surfaces.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground">
                      AA: <strong>{system.contrastMatrix.aaPassCount}</strong>/{system.contrastMatrix.totalPairs}
                    </span>
                    <span className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground">
                      AAA: <strong>{system.contrastMatrix.aaaPassCount}</strong>
                    </span>
                    <span className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground">
                      |Lc| ≥ 60: <strong>{system.contrastMatrix.apcaContentPassCount}</strong>
                    </span>
                    <div className="inline-flex items-center rounded-md border border-border bg-card p-0.5">
                      {(
                        [
                          { id: "all", label: "All" },
                          { id: "pass-aa", label: "AA Pass" },
                          { id: "fail", label: "Fail" },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={matrixFilter === item.id}
                          onClick={() => setMatrixFilter(item.id)}
                          className={cn(
                            "rounded-[4px] px-2 py-0.5 text-[11px] font-medium transition-colors",
                            matrixFilter === item.id
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="w-full max-w-full overflow-x-auto rounded-lg border border-border bg-card">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40">
                        <th className="px-2.5 py-2 font-semibold text-muted-foreground">Foreground \ Surface</th>
                        {system.contrastMatrix.surfaces.map((surface) => (
                          <th key={surface.token} className="min-w-[8.25rem] px-2 py-2 font-medium text-foreground">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="inline-block size-3 shrink-0 rounded-[3px] border border-border"
                                style={{ backgroundColor: surface.hex }}
                              />
                              <span className="truncate">{surface.label}</span>
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {system.contrastMatrix.foregrounds.map((fg, rowIndex) => (
                        <tr key={fg.token} className="hover:bg-muted/20">
                          <td className="whitespace-nowrap px-2.5 py-1.5 font-medium text-foreground">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="inline-block size-3 shrink-0 rounded-[3px] border border-border"
                                style={{ backgroundColor: fg.hex }}
                              />
                              <span>{fg.label}</span>
                            </div>
                          </td>
                          {system.contrastMatrix.cells[rowIndex].map((cell) => {
                            const hiddenByFilter =
                              (matrixFilter === "pass-aa" && cell.metrics.wcagRatio < 4.5) ||
                              (matrixFilter === "fail" && cell.metrics.wcagRatio >= 3);

                            return (
                              <td key={cell.bgToken} className="px-1.5 py-1.5">
                                <div
                                  className={cn(
                                    "flex items-center justify-between gap-1.5 rounded-md border border-border/70 px-2 py-1 transition-opacity",
                                    hiddenByFilter && "opacity-20",
                                  )}
                                >
                                  <span
                                    className="inline-flex h-6 w-7 shrink-0 items-center justify-center rounded-[4px] border border-border/60 text-xs font-bold"
                                    style={{ backgroundColor: cell.bgHex, color: cell.fgHex }}
                                  >
                                    Aa
                                  </span>
                                  <div className="min-w-0 flex-1 text-right">
                                    <div className="flex items-center justify-end gap-1">
                                      <span className="font-mono text-[11px] font-semibold tabular-nums text-foreground">
                                        {cell.metrics.wcagRatio.toFixed(1)}
                                      </span>
                                      <span
                                        className={cn(
                                          "rounded-[3px] border px-1 py-px text-[9px] font-semibold uppercase leading-tight",
                                          gradeBadgeClass(cell.metrics.wcagGrade),
                                        )}
                                      >
                                        {shortGrade(cell.metrics.wcagGrade)}
                                      </span>
                                    </div>
                                    <div className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                      Lc {cell.metrics.apcaLc}
                                    </div>
                                  </div>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: TYPE & SPACING */}
          <TabsContent value="type" className="@container min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
            <div
              role="region"
              aria-label="Fluid typography and spacing scales"
              className="w-full max-w-full min-w-0 divide-y divide-border overflow-x-hidden"
            >
              {/* Compact 44px Viewport Simulator Strip */}
              <div className="flex min-h-11 flex-wrap items-center gap-2 bg-card/40 px-3.5 py-1.5">
                <div
                  className="inline-flex shrink-0 items-center rounded-md border border-border bg-card p-0.5"
                  role="group"
                  aria-label="Viewport breakpoint presets"
                >
                  {VIEWPORT_BREAKPOINTS.map((bp) => {
                    const active = simulatedViewport === bp.width;
                    return (
                      <Tooltip key={bp.width}>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-pressed={active}
                            aria-label={`${bp.label} viewport (${bp.width}px)`}
                            onClick={() => setSimulatedViewport(bp.width)}
                            className={cn(
                              "rounded-[4px] px-2 py-1 font-mono text-[11px] font-medium tabular-nums transition-colors",
                              active
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {bp.width}
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom">
                          {bp.label} ({bp.width}px)
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>

                <div className="flex min-w-[10.5rem] flex-1 items-center gap-2">
                  <input
                    aria-label="Simulated viewport width"
                    type="range"
                    min={320}
                    max={1600}
                    step={5}
                    value={simulatedViewport}
                    onChange={(event) => setSimulatedViewport(Number(event.target.value))}
                    className="h-1.5 min-w-0 flex-1 cursor-pointer accent-primary"
                  />
                  <span className="w-12 shrink-0 text-right font-mono text-[11px] font-semibold tabular-nums text-foreground">
                    {simulatedViewport}px
                  </span>
                </div>

                <Input
                  aria-label="Typography specimen text"
                  value={specimenText}
                  onChange={(event) => setSpecimenText(event.target.value)}
                  placeholder="Specimen sentence…"
                  className="h-7 w-full text-xs @[580px]:w-52 @[580px]:shrink-0"
                />
              </div>

              {/* Live Fluid Type Specimen */}
              <div className="min-w-0 divide-y divide-border px-3.5 min-[64rem]:pr-9">
                {[...system.typography].reverse().map((step) => {
                  const livePx = evaluateFluidPx(step, simulatedViewport);
                  const isDisplay = step.power >= 2;
                  const copyId = `clamp-${step.name}`;
                  return (
                    <div key={step.name} className="min-w-0 space-y-1 overflow-hidden py-2.5">
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="rounded-[4px] border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                            --text-{step.name}
                          </span>
                          <span className="text-xs font-medium text-muted-foreground">{step.role}</span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-primary">
                            {livePx.toFixed(1)}px
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            ({step.minPx}px → {step.maxPx}px · lh {step.lineHeight} · ls {step.letterSpacing})
                          </span>
                        </div>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              onClick={() => void copyText(step.clampCss, copyId, `Copied --text-${step.name}`)}
                              className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
                            >
                              <span className="truncate">{step.clampCss}</span>
                              {copiedKey === copyId ? (
                                <Check className="size-3 shrink-0 text-success" />
                              ) : (
                                <Copy className="size-3 shrink-0" />
                              )}
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>Copy clamp() rule</TooltipContent>
                        </Tooltip>
                      </div>

                      <p
                        className="block w-full max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-foreground"
                        style={{
                          fontFamily: isDisplay ? system.fontPairing.display : system.fontPairing.sans,
                          fontSize: `${livePx}px`,
                          lineHeight: step.lineHeight,
                          letterSpacing: step.letterSpacing,
                          fontWeight: step.power >= 3 ? 700 : step.power >= 1 ? 600 : 400,
                        }}
                      >
                        {specimenText.trim() || "Perceptually balanced interfaces scale effortlessly."}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Spacing & Radius Scales */}
              <div className="grid w-full max-w-full min-w-0 grid-cols-1 divide-y divide-border @[720px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] @[720px]:divide-x @[720px]:divide-y-0">
                {/* Spacing Scale Bars */}
                <div className="min-w-0 space-y-2.5 overflow-hidden px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold text-foreground">
                        Spacing Scale ({settings.spacingBase}px Base)
                      </h3>
                      <p className="text-[11px] text-muted-foreground">
                        Consistent spatial rhythm tokens in rem and px.
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {system.spacing.length} tokens
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {system.spacing.map((token) => (
                      <div key={token.name} className="flex min-w-0 items-center gap-2 text-xs">
                        <span className="w-[5.25rem] shrink-0 whitespace-nowrap font-mono font-medium text-foreground max-md:w-16">
                          space-{token.name}
                        </span>
                        <span className="w-[7.75rem] shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground max-md:w-24">
                          {token.px}px · {token.rem}
                        </span>
                        <div className="flex min-w-0 flex-1 items-center">
                          <div
                            className="h-3 rounded-[3px] border border-primary/30 transition-[width]"
                            style={{
                              width: `${Math.max(2, (token.px / maxSpacingPx) * 100)}%`,
                              minWidth: "4px",
                              maxWidth: "100%",
                              backgroundColor: getSwatch(system.paletteMap.primary, 500).hex,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Corner Radius Tokens */}
                <div className="@container min-w-0 space-y-2.5 overflow-hidden px-3.5 py-3 min-[64rem]:pr-9">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold text-foreground">Corner Radii ({settings.radiusStyle})</h3>
                      <p className="text-[11px] text-muted-foreground">
                        Click any radius token to copy its CSS custom property.
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {system.radii.length} tokens
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 @[280px]:grid-cols-4">
                    {system.radii.map((radius) => {
                      const rCopyId = `radius-${radius.name}`;
                      return (
                        <button
                          key={radius.name}
                          type="button"
                          onClick={() =>
                            void copyText(
                              `--radius-${radius.name}: ${radius.value};`,
                              rCopyId,
                              `Copied --radius-${radius.name}`,
                            )
                          }
                          className="flex min-w-0 flex-col items-center gap-1.5 rounded-md border border-border bg-card p-2 text-center transition-colors hover:border-primary/60"
                        >
                          <div
                            className="h-9 w-11 border-2"
                            style={{
                              borderRadius: radius.value,
                              borderColor: getSwatch(system.paletteMap.primary, 500).hex,
                              backgroundColor: getSwatch(system.paletteMap.primary, 50).hex,
                            }}
                          />
                          <div>
                            <div className="font-mono text-xs font-semibold text-foreground">{radius.name}</div>
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {radius.px === 9999 ? "pill" : `${radius.px}px`}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* TAB 3: LIVE UI KIT PREVIEW */}
          <TabsContent value="preview" className="@container min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
            <div
              role="region"
              aria-label="Live UI kit preview"
              className="w-full max-w-full min-w-0 overflow-x-hidden p-3 min-[64rem]:pr-9"
            >
              <LiveUiKitPreview
                system={system}
                mode={previewSurface}
                projectName={previewProjectName}
                onProjectNameChange={setPreviewProjectName}
                autoSync={previewAutoSync}
                onAutoSyncChange={setPreviewAutoSync}
                savedTick={previewSavedTick}
                onSave={() => setPreviewSavedTick((tick) => tick + 1)}
              />
            </div>
          </TabsContent>

          {/* TAB 4: EXPORT */}
          <TabsContent
            value="export"
            className="min-h-0 min-w-0 flex-1 flex-col overflow-hidden data-[state=active]:flex"
          >
            <div className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-border bg-card px-3.5 [scrollbar-width:none]">
              <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Export token format">
                {EXPORT_FORMATS.map((fmt) => {
                  const active = settings.exportFormat === fmt.id;
                  return (
                    <button
                      key={fmt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update("exportFormat", fmt.id as ExportFormatId)}
                      className={cn(
                        "whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                        active
                          ? "border-primary bg-accent text-accent-foreground"
                          : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                      )}
                    >
                      {EXPORT_PILL_LABELS[fmt.id]}
                    </button>
                  );
                })}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  className="rounded-md whitespace-nowrap"
                  onClick={() => void copyText(exportCode, "export-code", `Copied ${exportMeta.fileName}`)}
                >
                  {copiedKey === "export-code" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  Copy
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  className="rounded-md whitespace-nowrap"
                  onClick={handleDownloadExport}
                >
                  <Download className="size-3.5" />
                  Download {exportMeta.fileName}
                </Button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-hidden max-md:min-h-[360px]">
              <CodeEditor
                aria-label={`${exportMeta.label} generated tokens`}
                value={exportCode}
                language={exportMeta.language}
                readOnly
                showLineNumbers
                colorPreviews
                className="h-full"
              />
            </div>
          </TabsContent>
        </Tabs>

        {/* RIGHT CONTROLS SIDEBAR */}
        <aside
          aria-label="Design system controls"
          className="flex h-full min-h-0 min-w-0 flex-col border-t border-border bg-card lg:border-t-0"
        >
          <WorkspacePanelHeader className="px-3">
            <div className="flex items-center gap-2">
              <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
              <span className="truncate text-xs font-semibold tracking-tight text-foreground">Token Controls</span>
            </div>
          </WorkspacePanelHeader>

          <div
            role="region"
            aria-label="Design system token controls"
            className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden"
          >
            <Accordion type="multiple" value={openSections} onValueChange={setOpenSections}>
              {/* SECTION 1: BRAND PALETTE */}
              <AccordionItem value="palette">
                <AccordionTrigger className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground hover:no-underline">
                  Brand Palette
                </AccordionTrigger>
                <AccordionContent className="space-y-2 px-3 pb-2.5 pt-0.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-muted-foreground">Presets</span>
                      <span className="truncate text-[11px] font-medium text-foreground">{activePreset.name}</span>
                    </div>
                    <div className="grid grid-cols-5 gap-1" role="group" aria-label="Theme presets">
                      {THEME_PRESETS.map((preset) => {
                        const active = settings.preset === preset.id;
                        return (
                          <Tooltip key={preset.id}>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                disabled={props.disabled}
                                aria-pressed={active}
                                aria-label={`Load ${preset.name} preset`}
                                onClick={() => applyPreset(preset.id)}
                                className={cn(
                                  "flex h-6 min-w-0 overflow-hidden rounded-[4px] border transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                                  active
                                    ? "border-primary ring-1 ring-primary"
                                    : "border-border hover:border-foreground/40",
                                )}
                              >
                                <span
                                  className="h-full flex-1"
                                  style={{ backgroundColor: preset.settings.primaryHex }}
                                />
                                <span className="h-full w-1/3" style={{ backgroundColor: preset.settings.accentHex }} />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom">{preset.name}</TooltipContent>
                          </Tooltip>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <CompactColorField
                      label="Primary"
                      value={settings.primaryHex}
                      disabled={props.disabled}
                      onChange={(hex) => update("primaryHex", hex)}
                    />
                    <CompactColorField
                      label="Accent"
                      value={settings.accentHex}
                      disabled={props.disabled}
                      onChange={(hex) => update("accentHex", hex)}
                    />
                    <CompactColorField
                      label="Neutral"
                      value={settings.neutralHex}
                      disabled={props.disabled}
                      onChange={(hex) => update("neutralHex", hex)}
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowSemantics((prev) => !prev)}
                      className="rounded-[3px] px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-accent"
                    >
                      {showSemantics ? "Hide semantic seeds" : "Semantic seeds"}
                    </button>
                  </div>

                  {showSemantics ? (
                    <div className="space-y-1.5 border-t border-border/70 pt-2">
                      <CompactColorField
                        label="Success"
                        value={settings.successHex}
                        disabled={props.disabled}
                        onChange={(hex) => update("successHex", hex)}
                      />
                      <CompactColorField
                        label="Warning"
                        value={settings.warningHex}
                        disabled={props.disabled}
                        onChange={(hex) => update("warningHex", hex)}
                      />
                      <CompactColorField
                        label="Danger"
                        value={settings.dangerHex}
                        disabled={props.disabled}
                        onChange={(hex) => update("dangerHex", hex)}
                      />
                    </div>
                  ) : null}

                  <div className="space-y-2 border-t border-border/70 pt-2">
                    <CompactSlider
                      label="Chroma intensity"
                      value={settings.chromaScale}
                      displayValue={`${Math.round(settings.chromaScale * 100)}%`}
                      min={0.5}
                      max={1.4}
                      step={0.05}
                      disabled={props.disabled}
                      onChange={(next) => update("chromaScale", next)}
                    />
                    <CompactSlider
                      label="Hue shift (light → dark)"
                      value={settings.hueShift}
                      displayValue={`${settings.hueShift > 0 ? "+" : ""}${settings.hueShift}°`}
                      min={-30}
                      max={30}
                      step={1}
                      disabled={props.disabled}
                      onChange={(next) => update("hueShift", next)}
                    />
                    <CompactSlider
                      label="Neutral brand tint"
                      value={settings.neutralTint}
                      displayValue={`${settings.neutralTint}%`}
                      min={0}
                      max={100}
                      step={2}
                      disabled={props.disabled}
                      onChange={(next) => update("neutralTint", next)}
                    />
                  </div>
                </AccordionContent>
              </AccordionItem>

              {/* SECTION 2: FLUID TYPOGRAPHY */}
              <AccordionItem value="typography">
                <AccordionTrigger className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground hover:no-underline">
                  Fluid Typography
                </AccordionTrigger>
                <AccordionContent className="space-y-2 px-3 pb-2.5 pt-0.5">
                  <Field>
                    <FieldLabel htmlFor="dsg-font-pairing" className="text-xs">
                      Font pairing
                    </FieldLabel>
                    <Select
                      id="dsg-font-pairing"
                      size="sm"
                      value={settings.fontPairing}
                      disabled={props.disabled}
                      onChange={(event) => update("fontPairing", event.target.value)}
                    >
                      {FONT_PAIRINGS.map((pairing) => (
                        <option key={pairing.id} value={pairing.id}>
                          {pairing.label}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <CompactSlider
                    label="Base body size"
                    value={settings.baseFontSize}
                    displayValue={`${settings.baseFontSize}px`}
                    min={14}
                    max={20}
                    step={1}
                    disabled={props.disabled}
                    onChange={(next) => update("baseFontSize", next)}
                  />

                  <div className="grid grid-cols-2 gap-1.5">
                    <Field>
                      <FieldLabel htmlFor="dsg-mobile-ratio" className="text-xs">
                        Mobile ratio
                      </FieldLabel>
                      <Select
                        id="dsg-mobile-ratio"
                        size="sm"
                        value={String(settings.mobileRatio)}
                        disabled={props.disabled}
                        onChange={(event) => update("mobileRatio", Number(event.target.value))}
                      >
                        {SCALE_RATIO_CHOICES.map((choice) => (
                          <option key={choice.value} value={String(choice.value)}>
                            {choice.value.toFixed(3)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="dsg-desktop-ratio" className="text-xs">
                        Desktop ratio
                      </FieldLabel>
                      <Select
                        id="dsg-desktop-ratio"
                        size="sm"
                        value={String(settings.desktopRatio)}
                        disabled={props.disabled}
                        onChange={(event) => update("desktopRatio", Number(event.target.value))}
                      >
                        {SCALE_RATIO_CHOICES.map((choice) => (
                          <option key={choice.value} value={String(choice.value)}>
                            {choice.value.toFixed(3)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <Field>
                      <FieldLabel htmlFor="dsg-min-vp" className="text-xs">
                        Min viewport
                      </FieldLabel>
                      <Input
                        id="dsg-min-vp"
                        type="number"
                        min={320}
                        max={768}
                        step={5}
                        suffix="px"
                        value={settings.minViewport}
                        disabled={props.disabled}
                        className="h-7 text-xs"
                        onChange={(event) => {
                          const val = event.target.valueAsNumber;
                          if (Number.isFinite(val) && val >= 320 && val <= 768) {
                            update("minViewport", Math.round(val));
                          }
                        }}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="dsg-max-vp" className="text-xs">
                        Max viewport
                      </FieldLabel>
                      <Input
                        id="dsg-max-vp"
                        type="number"
                        min={768}
                        max={1920}
                        step={10}
                        suffix="px"
                        value={settings.maxViewport}
                        disabled={props.disabled}
                        className="h-7 text-xs"
                        onChange={(event) => {
                          const val = event.target.valueAsNumber;
                          if (Number.isFinite(val) && val >= 768 && val <= 1920) {
                            update("maxViewport", Math.round(val));
                          }
                        }}
                      />
                    </Field>
                  </div>
                </AccordionContent>
              </AccordionItem>

              {/* SECTION 3: SPACING & RADIUS */}
              <AccordionItem value="spacing">
                <AccordionTrigger className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground hover:no-underline">
                  Spacing &amp; Radius
                </AccordionTrigger>
                <AccordionContent className="space-y-2 px-3 pb-2.5 pt-0.5">
                  <div className="space-y-1">
                    <span className="block text-xs font-medium text-muted-foreground">Base spacing unit</span>
                    <div className="grid grid-cols-2 gap-1" role="group" aria-label="Base spacing unit">
                      {([4, 8] as const).map((unit) => {
                        const active = settings.spacingBase === unit;
                        return (
                          <button
                            key={unit}
                            type="button"
                            disabled={props.disabled}
                            aria-pressed={active}
                            onClick={() => update("spacingBase", unit)}
                            className={cn(
                              "h-7 rounded-md border text-xs font-medium transition-colors",
                              active
                                ? "border-primary bg-accent text-accent-foreground"
                                : "border-border bg-background text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {unit}px grid
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="block text-xs font-medium text-muted-foreground">Corner radius style</span>
                    <div
                      className="flex items-center gap-1 max-md:flex-wrap"
                      role="group"
                      aria-label="Corner radius style"
                    >
                      {RADIUS_STYLE_OPTIONS.map((option) => {
                        const active = settings.radiusStyle === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            disabled={props.disabled}
                            aria-pressed={active}
                            onClick={() => update("radiusStyle", option.id)}
                            className={cn(
                              "h-7 min-w-0 flex-auto truncate rounded-md border px-1.5 text-[11px] font-medium transition-colors",
                              active
                                ? "border-primary bg-accent text-accent-foreground"
                                : "border-border bg-background text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>
        </aside>
      </SplitStack>
    </TooltipProvider>
  );
}

/**
 * Interactive mini-interface rendered completely from the user's generated tokens.
 * Uses inline style custom properties derived from `system` for light and dark surfaces.
 */
function LiveUiKitPreview({
  system,
  mode,
  projectName,
  onProjectNameChange,
  autoSync,
  onAutoSyncChange,
  savedTick,
  onSave,
}: {
  system: DesignSystemSnapshot;
  mode: "light" | "dark";
  projectName: string;
  onProjectNameChange: (value: string) => void;
  autoSync: boolean;
  onAutoSyncChange: (value: boolean) => void;
  savedTick: number;
  onSave: () => void;
}) {
  const p = system.paletteMap.primary;
  const a = system.paletteMap.accent;
  const n = system.paletteMap.neutral;
  const s = system.paletteMap.success;
  const w = system.paletteMap.warning;
  const d = system.paletteMap.danger;

  const isDark = mode === "dark";
  const rSm = system.radii.find((r) => r.name === "sm")?.value ?? "0.375rem";
  const rMd = system.radii.find((r) => r.name === "md")?.value ?? "0.5rem";
  const rLg = system.radii.find((r) => r.name === "lg")?.value ?? "0.75rem";

  const surfaceBg = isDark ? getSwatch(n, 950).hex : "#ffffff";
  const surfaceElevated = isDark ? getSwatch(n, 900).hex : getSwatch(n, 50).hex;
  const surfaceBorder = isDark ? getSwatch(n, 800).hex : getSwatch(n, 200).hex;
  const inkPrimary = isDark ? getSwatch(n, 50).hex : getSwatch(n, 950).hex;
  const inkMuted = isDark ? getSwatch(n, 400).hex : getSwatch(n, 600).hex;

  const primaryMain = getSwatch(p, isDark ? 500 : 600);
  const primarySoftBg = getSwatch(p, isDark ? 950 : 50).hex;
  const primarySoftText = getSwatch(p, isDark ? 300 : 700).hex;
  const primarySoftBorder = getSwatch(p, isDark ? 800 : 200).hex;

  const accentMain = getSwatch(a, isDark ? 500 : 600);
  const successBg = getSwatch(s, isDark ? 950 : 50).hex;
  const successBorder = getSwatch(s, isDark ? 800 : 200).hex;
  const successText = getSwatch(s, isDark ? 300 : 700).hex;

  const warningBg = getSwatch(w, isDark ? 950 : 50).hex;
  const warningBorder = getSwatch(w, isDark ? 800 : 200).hex;
  const warningText = getSwatch(w, isDark ? 300 : 800).hex;

  const dangerMain = getSwatch(d, isDark ? 500 : 600);
  const dangerBg = getSwatch(d, isDark ? 950 : 50).hex;
  const dangerBorder = getSwatch(d, isDark ? 800 : 200).hex;
  const dangerText = getSwatch(d, isDark ? 300 : 700).hex;

  const type3xl = system.typography.find((t) => t.name === "3xl") ?? system.typography[6];
  const typeLg = system.typography.find((t) => t.name === "lg") ?? system.typography[3];
  const typeBase = system.typography.find((t) => t.name === "base") ?? system.typography[2];
  const typeSm = system.typography.find((t) => t.name === "sm") ?? system.typography[1];
  const typeXs = system.typography.find((t) => t.name === "xs") ?? system.typography[0];

  const basePad = system.settings.spacingBase * 4; // 16px or 32px scaled gracefully
  const cardPad = Math.min(24, Math.max(16, basePad));

  const rootStyle: CSSProperties = {
    backgroundColor: surfaceBg,
    color: inkPrimary,
    borderColor: surfaceBorder,
    borderRadius: rLg,
    fontFamily: system.fontPairing.sans,
  };

  return (
    <div className="overflow-hidden border" style={rootStyle}>
      {/* Mini App Navbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3"
        style={{ borderColor: surfaceBorder, backgroundColor: surfaceElevated }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="inline-flex size-7 items-center justify-center text-xs font-bold"
            style={{
              backgroundColor: primaryMain.hex,
              color: primaryMain.bestTextHex,
              borderRadius: rSm,
            }}
          >
            DS
          </span>
          <span className="text-sm font-semibold" style={{ fontFamily: system.fontPairing.display }}>
            {projectName || "Design System"}
          </span>
          <span
            className="border px-2 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: primarySoftBg,
              color: primarySoftText,
              borderColor: primarySoftBorder,
              borderRadius: rSm,
            }}
          >
            v2.4 Tokens
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden text-xs sm:inline" style={{ color: inkMuted }}>
            Overview
          </span>
          <span className="hidden text-xs sm:inline" style={{ color: inkMuted }}>
            Components
          </span>
          <button
            type="button"
            onClick={onSave}
            className="px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: primaryMain.hex,
              color: primaryMain.bestTextHex,
              borderRadius: rMd,
            }}
          >
            Publish Tokens
          </button>
        </div>
      </div>

      {/* Main Preview Body */}
      <div className="space-y-5" style={{ padding: `${cardPad}px` }}>
        {/* Typography & Button Hierarchy */}
        <div className="space-y-3">
          <h3
            style={{
              fontFamily: system.fontPairing.display,
              fontSize: `${Math.min(36, evaluateFluidPx(type3xl, 1024))}px`,
              lineHeight: type3xl.lineHeight,
              letterSpacing: type3xl.letterSpacing,
              fontWeight: 700,
              color: inkPrimary,
            }}
          >
            Consistent color, type &amp; spacing across every screen
          </h3>
          <p
            style={{
              fontSize: `${evaluateFluidPx(typeLg, 1024)}px`,
              lineHeight: typeLg.lineHeight,
              color: inkMuted,
              maxWidth: "56ch",
            }}
          >
            Every interactive control below reads directly from your generated OKLCH ramps, modular scale, and corner
            radius profile.
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onSave}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold"
              style={{
                backgroundColor: primaryMain.hex,
                color: primaryMain.bestTextHex,
                borderRadius: rMd,
              }}
            >
              Primary Action
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onSave}
              className="px-3.5 py-2 text-xs font-semibold"
              style={{
                backgroundColor: accentMain.hex,
                color: accentMain.bestTextHex,
                borderRadius: rMd,
              }}
            >
              Accent Action
            </button>
            <button
              type="button"
              onClick={onSave}
              className="border px-3.5 py-2 text-xs font-semibold"
              style={{
                backgroundColor: primarySoftBg,
                color: primarySoftText,
                borderColor: primarySoftBorder,
                borderRadius: rMd,
              }}
            >
              Soft Surface
            </button>
            <button
              type="button"
              onClick={onSave}
              className="border px-3.5 py-2 text-xs font-semibold"
              style={{
                backgroundColor: "transparent",
                color: inkPrimary,
                borderColor: surfaceBorder,
                borderRadius: rMd,
              }}
            >
              Outline
            </button>
            <button
              type="button"
              onClick={onSave}
              className="px-3.5 py-2 text-xs font-semibold"
              style={{
                backgroundColor: dangerMain.hex,
                color: dangerMain.bestTextHex,
                borderRadius: rMd,
              }}
            >
              Destructive
            </button>
          </div>
        </div>

        {/* 3 KPI Stat Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            {
              label: "Contrast AA Pairs",
              value: `${system.contrastMatrix.aaPassCount}/${system.contrastMatrix.totalPairs}`,
              delta: "Audited live",
              bg: successBg,
              border: successBorder,
              text: successText,
            },
            {
              label: "Color Tokens",
              value: `${system.palettes.length * 11}`,
              delta: "OKLCH 50–950",
              bg: primarySoftBg,
              border: primarySoftBorder,
              text: primarySoftText,
            },
            {
              label: "Spacing Grid",
              value: `${system.settings.spacingBase}px`,
              delta: system.settings.radiusStyle,
              bg: warningBg,
              border: warningBorder,
              text: warningText,
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="border p-3.5"
              style={{
                backgroundColor: surfaceElevated,
                borderColor: surfaceBorder,
                borderRadius: rMd,
              }}
            >
              <div style={{ fontSize: `${evaluateFluidPx(typeXs, 1024)}px`, color: inkMuted }}>{stat.label}</div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span
                  className="font-bold tabular-nums"
                  style={{ fontSize: `${evaluateFluidPx(typeLg, 1024)}px`, color: inkPrimary }}
                >
                  {stat.value}
                </span>
                <span
                  className="border px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: stat.bg,
                    borderColor: stat.border,
                    color: stat.text,
                    borderRadius: rSm,
                  }}
                >
                  {stat.delta}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Interactive Form + Semantic Alerts Split */}
        <div className="grid grid-cols-1 gap-4 @[680px]:grid-cols-2">
          {/* Interactive Form Card */}
          <div
            className="space-y-3 border p-4"
            style={{
              backgroundColor: surfaceElevated,
              borderColor: surfaceBorder,
              borderRadius: rMd,
            }}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ fontSize: `${evaluateFluidPx(typeBase, 1024)}px` }}>
                Token Sync Settings
              </span>
              {savedTick > 0 ? (
                <span
                  className="border px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: successBg,
                    borderColor: successBorder,
                    color: successText,
                    borderRadius: rSm,
                  }}
                >
                  Saved ({savedTick})
                </span>
              ) : null}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="preview-workspace-name"
                className="block font-medium"
                style={{ fontSize: `${evaluateFluidPx(typeSm, 1024)}px`, color: inkMuted }}
              >
                Design system name
              </label>
              <input
                id="preview-workspace-name"
                type="text"
                value={projectName}
                onChange={(event) => onProjectNameChange(event.target.value)}
                className="w-full border px-3 py-2 text-xs outline-none"
                style={{
                  backgroundColor: surfaceBg,
                  borderColor: surfaceBorder,
                  color: inkPrimary,
                  borderRadius: rSm,
                }}
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div>
                <div className="text-xs font-medium" style={{ color: inkPrimary }}>
                  Auto-export Tailwind v4 theme
                </div>
                <div className="text-[11px]" style={{ color: inkMuted }}>
                  Keep <code style={{ fontFamily: system.fontPairing.mono }}>theme.css</code> synced on edits
                </div>
              </div>
              <Switch checked={autoSync} onCheckedChange={onAutoSyncChange} aria-label="Auto-export theme" />
            </div>
          </div>

          {/* Semantic Alert Banners */}
          <div className="space-y-2.5">
            <div
              className="flex items-start gap-2.5 border p-3"
              style={{
                backgroundColor: successBg,
                borderColor: successBorder,
                color: successText,
                borderRadius: rMd,
              }}
            >
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div className="text-xs">
                <div className="font-semibold">All primary shades within sRGB gamut</div>
                <div className="opacity-85">Binary-search chroma clamping keeps hex and OKLCH visually identical.</div>
              </div>
            </div>

            <div
              className="flex items-start gap-2.5 border p-3"
              style={{
                backgroundColor: warningBg,
                borderColor: warningBorder,
                color: warningText,
                borderRadius: rMd,
              }}
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div className="text-xs">
                <div className="font-semibold">Verify small body copy against light surfaces</div>
                <div className="opacity-85">Use shade 600–700 for foreground text to maintain WCAG AA (≥ 4.5:1).</div>
              </div>
            </div>

            <div
              className="flex items-start gap-2.5 border p-3"
              style={{
                backgroundColor: dangerBg,
                borderColor: dangerBorder,
                color: dangerText,
                borderRadius: rMd,
              }}
            >
              <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div className="text-xs">
                <div className="font-semibold">Destructive token preview</div>
                <div className="opacity-85">
                  Danger 600 &amp; 50 pair cleanly for error alerts and confirmation copy.
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

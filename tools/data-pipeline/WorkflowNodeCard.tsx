"use client";

import { formatBytes } from "@/utils/bytes";
import {
  AlignLeft,
  Archive,
  ArrowLeftRight,
  ArrowUpDown,
  AudioWaveform,
  Binary,
  Box,
  Braces,
  Camera,
  Check,
  Clapperboard,
  Code2,
  Combine,
  Contrast,
  Crop,
  Database,
  Download,
  Droplet,
  Eraser,
  Eye,
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FileJson,
  FileOutput,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FileUp,
  Files,
  Film,
  Filter,
  FlipHorizontal2,
  FlipVertical2,
  Globe,
  Hash,
  Headphones,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LayoutGrid,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  Merge,
  Minimize2,
  Music,
  Package,
  Palette,
  Regex,
  Replace,
  RotateCw,
  Scaling,
  ScanText,
  Scissors,
  ShieldOff,
  SlidersHorizontal,
  Sparkles,
  Split,
  Stamp,
  Table2,
  Terminal,
  Type,
  Unlock,
  Upload,
  Video,
  Volume2,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import type { DragEventHandler, ReactNode } from "react";

import { cn } from "@/components/ui/lib/utils.ts";
import { TOOL_ICON_KEYS } from "@/lib/tool-framework/toolIconKeys.generated";
import {} from "./operations.ts";
import type {
  NodeFamily,
  NodeRunResult,
  PortDefinition,
  WorkflowNodeDefinition,
  WorkflowNodeRecord,
} from "../../lib/workflow/workflowTypes.ts";

export const WORKFLOW_NODE_WIDTH = 232;
export const WORKFLOW_NODE_HEIGHT = 58;

const ICON_MAP: Record<string, LucideIcon> = {
  alignleft: AlignLeft,
  archive: Archive,
  arrowleftright: ArrowLeftRight,
  arrowupdown: ArrowUpDown,
  audiowaveform: AudioWaveform,
  binary: Binary,
  box: Box,
  braces: Braces,
  camera: Camera,
  clapperboard: Clapperboard,
  code: Code2,
  code2: Code2,
  combine: Combine,
  contrast: Contrast,
  crop: Crop,
  database: Database,
  download: Download,
  droplet: Droplet,
  eraser: Eraser,
  eye: Eye,
  file: File,
  filearchive: FileArchive,
  filecode: FileCode2,
  filecode2: FileCode2,
  fileimage: FileImage,
  filejson: FileJson,
  fileoutput: FileOutput,
  fileplus2: FilePlus2,
  files: Files,
  filespreadsheet: FileSpreadsheet,
  filetext: FileText,
  fileup: FileUp,
  film: Film,
  filter: Filter,
  fliphorizontal: FlipHorizontal2,
  fliphorizontal2: FlipHorizontal2,
  flipvertical: FlipVertical2,
  flipvertical2: FlipVertical2,
  globe: Globe,
  hash: Hash,
  headphones: Headphones,
  image: ImageIcon,
  key: KeyRound,
  keyround: KeyRound,
  layers: Layers,
  layoutgrid: LayoutGrid,
  link: Link2,
  link2: Link2,
  lock: Lock,
  maximize: Maximize2,
  maximize2: Maximize2,
  merge: Merge,
  minimize: Minimize2,
  minimize2: Minimize2,
  music: Music,
  package: Package,
  palette: Palette,
  regex: Regex,
  replace: Replace,
  rotatecw: RotateCw,
  scaling: Scaling,
  scantext: ScanText,
  scissors: Scissors,
  shieldoff: ShieldOff,
  sliders: SlidersHorizontal,
  slidershorizontal: SlidersHorizontal,
  sparkles: Sparkles,
  split: Split,
  stamp: Stamp,
  table: Table2,
  table2: Table2,
  terminal: Terminal,
  text: Type,
  type: Type,
  unlock: Unlock,
  upload: Upload,
  video: Video,
  volume2: Volume2,
  wand: Wand2,
  wand2: Wand2,
};

const AVAILABLE_TOOL_ICONS: ReadonlySet<string> = new Set(TOOL_ICON_KEYS);

const NODE_TOOL_ICON_MAP: Readonly<Record<string, string>> = {
  "image.blur": "blur-image",
  "image.to-base64": "image-to-base64",
  "data.base64-encode": "base64-encoder",
  "data.base64-decode": "base64-decoder",
  "data.url-encode": "url-encoder",
  "data.url-decode": "url-decoder",
  "data.hex-encode": "text-to-hex",
  "data.hex-decode": "hex-to-text",
  "data.html-encode": "html-encoder",
  "data.html-decode": "html-decoder",
  "data.unicode-escape": "unicode-encoder",
  "data.unicode-unescape": "unicode-decoder",
  "data.json-format": "json-formatter",
  "data.json-minify": "json-minifier",
  "data.json-sort-keys": "json-sorter",
  "data.json-extract": "json-path-tester",
  "data.jwt-decode": "jwt-decoder",
  "data.query-to-json": "url-query-parser",
  "data.regex-extract": "regex-tester",
  "data.regex-replace": "find-and-replace",
  "data.sort-lines": "text-sorter",
  "data.dedupe-lines": "duplicate-line-remover",
  "data.trim-lines": "whitespace-remover",
  "data.case-transform": "text-case-converter",
  "data.sha256": "sha256-generator",
  "data.sha512": "sha512-generator",
  "data.sha1": "sha1-generator",
  "data.md5": "md5-generator",
  "data.hmac-sha256": "hmac-generator",
};

export function resolveToolIconKey(definition?: WorkflowNodeDefinition): string | null {
  if (!definition) return null;
  if (definition.binding.kind === "tool-worker" || definition.binding.kind === "tool-main") {
    if (AVAILABLE_TOOL_ICONS.has(definition.binding.toolKey)) return definition.binding.toolKey;
  }
  if (definition.binding.kind === "data-op" && AVAILABLE_TOOL_ICONS.has(definition.binding.opId)) {
    return definition.binding.opId;
  }
  const mapped = NODE_TOOL_ICON_MAP[definition.typeId];
  if (mapped && AVAILABLE_TOOL_ICONS.has(mapped)) return mapped;
  return null;
}

function resolveIcon(iconName?: string): LucideIcon {
  if (!iconName) return SlidersHorizontal;
  const normalized = iconName.toLowerCase().replace(/[^a-z0-9]/g, "");
  return ICON_MAP[normalized] ?? SlidersHorizontal;
}

export function WorkflowNodeIcon({
  definition,
  iconName,
  size = "md",
  className,
}: {
  readonly definition?: WorkflowNodeDefinition;
  readonly iconName?: string;
  readonly size?: "sm" | "md";
  readonly className?: string;
}) {
  const toolIconKey = resolveToolIconKey(definition);
  if (toolIconKey) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className={cn(size === "sm" ? "size-4" : "size-4.5", "block shrink-0 object-contain object-center", className)}
        decoding="async"
        loading="lazy"
        src={`/tool-icons/${toolIconKey}.svg`}
      />
    );
  }
  const Icon = resolveIcon(iconName ?? definition?.iconName);
  return (
    <Icon
      aria-hidden="true"
      className={cn(size === "sm" ? "size-3" : "size-3.5", "block shrink-0", className)}
      strokeWidth={1.75}
    />
  );
}

export function getIconBadgeTone(family?: NodeFamily, isError?: boolean, definition?: WorkflowNodeDefinition): string {
  if (isError) return "bg-red-50 text-red-600 ring-1 ring-red-200/80";
  if (resolveToolIconKey(definition)) return "bg-white ring-1 ring-slate-200/80";
  if (family === "input") return "bg-blue-50 text-blue-600";
  if (family === "output") return "bg-emerald-50 text-emerald-700";
  return "bg-slate-100/90 text-slate-700";
}

export function buildWorkflowNodeSubtitle({
  node,
  definition,
  summary,
  attachedFilesCount = 0,
  attachedFilesBytes = 0,
}: {
  readonly node: WorkflowNodeRecord;
  readonly definition?: WorkflowNodeDefinition;
  readonly summary: string;
  readonly attachedFilesCount?: number;
  readonly attachedFilesBytes?: number;
}): string {
  if (definition?.binding.kind === "input-files" || (!definition && node.typeId === "input.files")) {
    if (attachedFilesCount > 0) {
      return `${attachedFilesCount} ${attachedFilesCount === 1 ? "file" : "files"} · ${formatBytes(attachedFilesBytes)}`;
    }
    const acceptKind = typeof node.settings.acceptKind === "string" ? node.settings.acceptKind : "all";
    if (acceptKind === "image") return "Drop images";
    if (acceptKind === "pdf") return "Drop PDF files";
    if (acceptKind === "video") return "Drop videos";
    if (acceptKind === "audio") return "Drop audio files";
    return "Drop or attach files";
  }
  if (definition?.binding.kind === "input-text" || (!definition && node.typeId === "input.text")) {
    const raw = typeof node.settings.text === "string" ? node.settings.text : "";
    const trimmed = raw.trim();
    if (!trimmed) return "Empty text input";
    const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? "";
    return firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine;
  }
  return summary;
}

function formatDurationCompact(ms: number): string {
  if (ms < 1) return "<1ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function WorkflowNodeStatusReadout({
  result,
  disabled,
  needsInput,
}: {
  readonly result?: NodeRunResult;
  readonly disabled?: boolean;
  readonly needsInput?: boolean;
}) {
  if (disabled) {
    return <span className="shrink-0 text-[10.5px] font-medium text-slate-400">Off</span>;
  }
  const status = result?.status ?? "idle";

  if (status === "running") {
    const pct =
      result?.progress && result.progress.total > 0
        ? Math.min(100, Math.round((result.progress.completed / result.progress.total) * 100))
        : null;
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-primary tabular-nums">
        <Loader2 aria-hidden="true" className="size-3 animate-spin" strokeWidth={2} />
        {pct !== null ? `${pct}%` : null}
      </span>
    );
  }

  if (status === "error") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-red-600">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-red-500" />
        <span>Error</span>
      </span>
    );
  }

  if (needsInput) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-warning">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-500" />
        <span>Needs input</span>
      </span>
    );
  }

  if (status === "queued") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-slate-400">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-slate-400 animate-pulse" />
      </span>
    );
  }

  if (status === "done") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-slate-400 tabular-nums">
        <Check aria-hidden="true" className="size-3 text-emerald-600" strokeWidth={2.25} />
        <span className="font-mono">{formatDurationCompact(result?.durationMs ?? 0)}</span>
      </span>
    );
  }

  if (status === "cached") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-slate-400">
        <Check aria-hidden="true" className="size-3 text-slate-400" strokeWidth={2.25} />
        <span>Cached</span>
      </span>
    );
  }

  if (status === "skipped") {
    return <span className="shrink-0 text-[10.5px] text-slate-400">Skipped</span>;
  }

  return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-slate-300" />;
}

export function workflowPortTopPercent(index: number, total: number): number {
  return total <= 1 ? 50 : Math.round(((index + 1) / (total + 1)) * 100);
}

/**
 * Shared visual node card used by both the live Workflow Studio canvas (`WorkflowNode`)
 * and static read-only recipe previews (`WorkflowRecipeCard`), without pulling `@xyflow/react`.
 */
export function WorkflowNodeCard({
  title,
  subtitle,
  definition,
  fallbackFamily,
  fallbackIconName,
  runResult,
  selected = false,
  isDisabled = false,
  isDragOver = false,
  needsInput = false,
  staticInputs,
  staticOutputs,
  children,
  onDragLeave,
  onDragOver,
  onDrop,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly definition?: WorkflowNodeDefinition;
  readonly fallbackFamily?: NodeFamily;
  readonly fallbackIconName?: string;
  readonly runResult?: NodeRunResult;
  readonly selected?: boolean;
  readonly isDisabled?: boolean;
  readonly isDragOver?: boolean;
  readonly needsInput?: boolean;
  /** Static non-interactive port handles for read-only previews outside React Flow. */
  readonly staticInputs?: readonly Pick<PortDefinition, "id" | "label">[];
  readonly staticOutputs?: readonly Pick<PortDefinition, "id" | "label">[];
  /** Optional overlays/handles provided by the interactive WorkflowNode wrapper. */
  readonly children?: ReactNode;
  readonly onDragLeave?: DragEventHandler<HTMLDivElement>;
  readonly onDragOver?: DragEventHandler<HTMLDivElement>;
  readonly onDrop?: DragEventHandler<HTMLDivElement>;
}) {
  const status = isDisabled ? "disabled" : (runResult?.status ?? "idle");
  const isError = status === "error";
  const isRunning = status === "running";
  const showNeedsInput = needsInput && !isRunning && !isError && !isDisabled;
  const family = definition?.family ?? fallbackFamily;

  return (
    <div
      className={cn(
        "group relative w-[232px] select-none rounded-xl border bg-white text-slate-900 transition-[border-color,box-shadow,background-color,opacity]",
        isDragOver
          ? "border-primary bg-primary/[0.03] ring-2 ring-primary/20 shadow-[0_6px_18px_-6px_rgba(37,99,235,0.18)]"
          : selected
            ? "border-primary ring-2 ring-primary/15 shadow-[0_6px_18px_-6px_rgba(15,23,42,0.10)]"
            : isError
              ? "border-red-300/90 shadow-[0_1px_3px_rgba(220,38,38,0.08)] hover:border-red-400"
              : isRunning
                ? "border-primary/50 shadow-[0_2px_8px_rgba(37,99,235,0.10)]"
                : showNeedsInput
                  ? "border-amber-300/90 shadow-[0_1px_3px_rgba(180,83,9,0.08)] hover:border-amber-400"
                  : "border-slate-300/90 shadow-[0_1px_3px_rgba(15,23,42,0.06)] hover:border-slate-400/90",
        isDisabled && !selected && "opacity-60",
      )}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {staticInputs?.map((port, index) => {
        const topPercent = workflowPortTopPercent(index, staticInputs.length);
        return (
          <div key={port.id}>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -left-[5px] size-2.5 -translate-y-1/2 rounded-full border-[1.5px] border-slate-400 bg-white"
              style={{ top: `${topPercent}%` }}
            />
            {staticInputs.length > 1 ? (
              <span
                className="pointer-events-none absolute right-full mr-2 -translate-y-1/2 rounded border border-slate-200/90 bg-white/95 px-1 py-px text-[9px] font-medium whitespace-nowrap text-slate-500 shadow-[0_1px_1px_rgba(15,23,42,0.04)]"
                style={{ top: `${topPercent}%` }}
              >
                {port.label}
              </span>
            ) : null}
          </div>
        );
      })}

      {/* Node Interior (icon vertically centered across title + subtitle) */}
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <div
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-lg",
            getIconBadgeTone(family, isError, definition),
          )}
        >
          <WorkflowNodeIcon definition={definition} iconName={definition?.iconName ?? fallbackIconName} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 truncate text-[13px] leading-tight font-medium text-slate-900">{title}</div>
            <WorkflowNodeStatusReadout disabled={isDisabled} needsInput={showNeedsInput} result={runResult} />
          </div>
          {subtitle ? <div className="mt-1 truncate text-[11.5px] leading-tight text-slate-500">{subtitle}</div> : null}
        </div>
      </div>

      {staticOutputs?.map((port, index) => {
        const topPercent = workflowPortTopPercent(index, staticOutputs.length);
        return (
          <span
            key={port.id}
            aria-hidden="true"
            className="pointer-events-none absolute -right-[5px] size-2.5 -translate-y-1/2 rounded-full border-[1.5px] border-slate-400 bg-white"
            style={{ top: `${topPercent}%` }}
          />
        );
      })}

      {children}
    </div>
  );
}

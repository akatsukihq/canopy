"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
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
  Plus,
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
import { type DragEvent, memo, useState } from "react";

import { cn } from "@/components/ui/lib/utils.ts";
import { TOOL_ICON_KEYS } from "@/lib/tool-framework/toolIconKeys.generated";
import { formatBytes } from "./operations.ts";
import type {
  NodeFamily,
  NodeRunResult,
  PortKind,
  WorkflowNodeDefinition,
  WorkflowNodeRecord,
} from "./workflowTypes.ts";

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

export type WorkflowNodeData = {
  readonly node: WorkflowNodeRecord;
  readonly definition?: WorkflowNodeDefinition;
  readonly summary: string;
  readonly runResult?: NodeRunResult;
  readonly needsInput?: boolean;
  readonly attachedFilesCount?: number;
  readonly attachedFilesBytes?: number;
  readonly onQuickAdd?: (
    nodeId: string,
    sourceHandle: string,
    sourceKind: PortKind,
    anchorElement: HTMLElement,
  ) => void;
  readonly onDropFiles?: (nodeId: string, files: readonly File[]) => void;
};

export type WorkflowCanvasNode = Node<WorkflowNodeData, "workflowNode">;

function formatDurationCompact(ms: number): string {
  if (ms < 1) return "<1ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function buildSubtitle(data: WorkflowNodeData): string {
  const { node, definition, summary, attachedFilesCount = 0, attachedFilesBytes = 0 } = data;
  if (definition?.binding.kind === "input-files") {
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
  if (definition?.binding.kind === "input-text") {
    const raw = typeof node.settings.text === "string" ? node.settings.text : "";
    const trimmed = raw.trim();
    if (!trimmed) return "Empty text input";
    const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? "";
    return firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine;
  }
  return summary;
}

function StatusReadout({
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

export const WorkflowNode = memo(function WorkflowNode({ id, data, selected }: NodeProps<WorkflowCanvasNode>) {
  const { node, definition, runResult, needsInput = false, onQuickAdd, onDropFiles } = data;
  const [isDragOver, setIsDragOver] = useState(false);
  const status = node.disabled ? "disabled" : (runResult?.status ?? "idle");
  const isError = status === "error";
  const isRunning = status === "running";
  const isDisabled = node.disabled === true;
  const showNeedsInput = needsInput && !isRunning && !isError && !isDisabled;
  const canDropFiles = definition?.binding.kind === "input-files" && !isDisabled && !isRunning && Boolean(onDropFiles);

  const title = node.label?.trim() || definition?.shortName || definition?.name || node.typeId;
  const subtitle = isDragOver ? "Drop to attach files" : buildSubtitle(data);
  const inputs = definition?.inputs ?? [];
  const outputs = definition?.outputs ?? [];

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!canDropFiles) return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    if (!isDragOver) setIsDragOver(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!isDragOver) return;
    if (event.relatedTarget instanceof globalThis.Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setIsDragOver(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (!canDropFiles) return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
    const dropped = Array.from(event.dataTransfer.files);
    if (dropped.length > 0) {
      onDropFiles?.(id, dropped);
    }
  }

  const progressRatio =
    isRunning && runResult?.progress && runResult.progress.total > 0
      ? Math.max(8, Math.min(100, Math.round((runResult.progress.completed / runResult.progress.total) * 100)))
      : null;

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
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Invisible right-edge hover bridge so moving from card to quick-add button keeps hover active */}
      {outputs.length > 0 && onQuickAdd ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 top-0 bottom-0 w-8 group-hover:pointer-events-auto"
        />
      ) : null}

      {/* Input Handles */}
      {inputs.map((port, index) => {
        const topPercent = inputs.length === 1 ? 50 : Math.round(((index + 1) / (inputs.length + 1)) * 100);
        return (
          <div key={port.id}>
            <Handle
              className="!h-2.5 !w-2.5 !border-[1.5px] !border-slate-400 !bg-white transition-transform hover:!scale-110 hover:!border-primary"
              id={port.id}
              position={Position.Left}
              style={{ top: `${topPercent}%` }}
              type="target"
            />
            {inputs.length > 1 ? (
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
            getIconBadgeTone(definition?.family, isError, definition),
          )}
        >
          <WorkflowNodeIcon definition={definition} iconName={definition?.iconName} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 truncate text-[13px] leading-tight font-medium text-slate-900">{title}</div>
            <StatusReadout disabled={isDisabled} needsInput={showNeedsInput} result={runResult} />
          </div>
          {subtitle ? <div className="mt-1 truncate text-[11.5px] leading-tight text-slate-500">{subtitle}</div> : null}
        </div>
      </div>

      {/* Ultra-thin 2px running progress bar clipped to the card's inner border radius */}
      {isRunning ? (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-[11px]">
          <div className="absolute inset-x-0 bottom-0 h-[2px] bg-slate-100">
            <div
              className={cn(
                "h-full bg-primary transition-[width] duration-200",
                progressRatio === null && "w-1/2 animate-pulse",
              )}
              style={progressRatio !== null ? { width: `${progressRatio}%` } : undefined}
            />
          </div>
        </div>
      ) : null}

      {/* Output Handles + Quick-Add '+' Trigger */}
      {outputs.map((port, index) => {
        const topPercent = outputs.length === 1 ? 50 : Math.round(((index + 1) / (outputs.length + 1)) * 100);
        return (
          <div key={port.id}>
            <Handle
              className="!z-20 !h-2.5 !w-2.5 !border-[1.5px] !border-slate-400 !bg-white transition-transform hover:!scale-110 hover:!border-primary"
              id={port.id}
              position={Position.Right}
              style={{ top: `${topPercent}%` }}
              type="source"
            />
            {onQuickAdd ? (
              <button
                aria-label={`Add node after ${title}`}
                className={cn(
                  "nodrag nopan absolute left-full z-10 ml-3 flex size-5 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-[0_1px_3px_rgba(15,23,42,0.12)] ring-2 ring-white transition-[opacity,transform,border-color,color,background-color] duration-150 before:pointer-events-none before:absolute before:-inset-y-1 before:-left-3 before:w-3.5 before:content-[''] group-hover:before:pointer-events-auto hover:border-primary hover:bg-accent hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
                  selected
                    ? "pointer-events-auto scale-100 opacity-100"
                    : "pointer-events-none scale-95 opacity-0 group-hover:pointer-events-auto group-hover:scale-100 group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:scale-100 focus-visible:opacity-100",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  onQuickAdd(id, port.id, port.kind, event.currentTarget);
                }}
                style={{ top: `${topPercent}%` }}
                type="button"
              >
                <Plus aria-hidden="true" className="size-3" strokeWidth={2.25} />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
});

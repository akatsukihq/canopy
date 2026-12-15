"use client";

import {
  Archive,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  Download,
  Eye,
  EyeOff,
  File as FileIcon,
  FileText,
  FileUp,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Loader2,
  Music,
  Play,
  Plus,
  Trash2,
  Upload,
  Video,
  X,
} from "lucide-react";
import { type ChangeEvent, type DragEvent, useEffect, useRef, useState } from "react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { SettingsPanel } from "@/components/SettingsPanel";
import {
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { detectValueSummary } from "./detect.ts";
import { getNodeDefinition } from "./nodeCatalog.ts";
import { formatBytes, formatHexDump, toArrayBuffer, toBytes, toText } from "./operations.ts";
import { buildBundleZip } from "./workflowEngine.ts";
import { getIconBadgeTone, WorkflowNodeIcon } from "./WorkflowNode.tsx";
import {
  detectFilePortKind,
  PORT_KIND_LABELS,
  type NodeExecutionStatus,
  type NodePayload,
  type NodeRunResult,
  type WorkflowGraph,
  type WorkflowNodeRecord,
  type WorkflowRunSnapshot,
} from "./workflowTypes.ts";

type InspectorTab = "configure" | "output";
type OverviewTab = "outputs" | "log";

function textPayloadToFile(payload: Extract<NodePayload, { kind: "text" }>, fallbackBase: string): File {
  const safeBase =
    fallbackBase
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "output";
  if (payload.value.kind === "bytes") {
    return new File([toArrayBuffer(payload.value.bytes)], payload.downloadName ?? `${safeBase}.bin`, {
      type: "application/octet-stream",
    });
  }
  const detected = detectValueSummary(payload.value);
  const lang = payload.previewLanguage ?? detected.language;
  const ext =
    lang === "json" ? "json" : lang === "yaml" ? "yaml" : lang === "csv" ? "csv" : lang === "html" ? "html" : "txt";
  return new File([payload.value.text], payload.downloadName ?? `${safeBase}.${ext}`, {
    type: "text/plain;charset=utf-8",
  });
}

function resolveFileInputAccept(node: WorkflowNodeRecord, fallbackAccept?: string): string | undefined {
  const kind = typeof node.settings.acceptKind === "string" ? node.settings.acceptKind : "all";
  if (kind === "image") return "image/*,.heic,.heif";
  if (kind === "pdf") return "application/pdf,.pdf";
  if (kind === "video") return "video/*,.mp4,.webm,.mov";
  if (kind === "audio") return "audio/*,.mp3,.wav,.ogg,.flac,.m4a";
  return fallbackAccept && fallbackAccept !== "*/*" ? fallbackAccept : undefined;
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 120);
}

function formatDuration(ms: number): string {
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatByteDelta(
  inputBytes: number,
  outputBytes: number,
): { readonly text: string; readonly positive: boolean } | null {
  if (inputBytes <= 0 || outputBytes <= 0) return null;
  const pct = Math.round(((outputBytes - inputBytes) / inputBytes) * 100);
  if (pct === 0) return null;
  return {
    text: pct < 0 ? `${pct}%` : `+${pct}%`,
    positive: pct < 0,
  };
}

function useObjectUrls(files: readonly File[]): readonly string[] {
  const [urls, setUrls] = useState<readonly string[]>([]);

  useEffect(() => {
    if (files.length === 0) {
      setUrls([]);
      return;
    }
    const created = files.map((file) => URL.createObjectURL(file));
    setUrls(created);
    return () => {
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [files]);

  return urls;
}

function StatusDot({ status, disabled }: { readonly status?: NodeExecutionStatus; readonly disabled?: boolean }) {
  if (disabled) return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-slate-300" />;
  if (status === "done") return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-emerald-500" />;
  if (status === "cached") return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-slate-400" />;
  if (status === "error") return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-red-500" />;
  if (status === "running") {
    return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary animate-pulse" />;
  }
  return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-slate-300" />;
}

function FileKindIcon({ file }: { readonly file: File }) {
  const kind = detectFilePortKind(file);
  if (kind === "image") return <ImageIcon aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  if (kind === "video") return <Video aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  if (kind === "audio") return <Music aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  if (kind === "pdf") return <FileText aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  return <FileIcon aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
}

function FileDropInput({
  accept,
  compact = false,
  disabled = false,
  files,
  label,
  onFilesChange,
}: {
  readonly accept?: string;
  readonly compact?: boolean;
  readonly disabled?: boolean;
  readonly files: readonly File[];
  readonly label?: string;
  readonly onFilesChange: (next: readonly File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  function appendFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    onFilesChange([...files, ...incoming]);
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    appendFiles(event.currentTarget.files);
    event.currentTarget.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    appendFiles(event.dataTransfer.files);
  }

  function removeAt(index: number) {
    onFilesChange(files.filter((_, i) => i !== index));
  }

  return (
    <div className="flex flex-col">
      <input
        accept={accept}
        className="hidden"
        disabled={disabled}
        multiple
        onChange={handleInputChange}
        ref={inputRef}
        type="file"
      />

      <div
        className={cn(
          "flex flex-col items-center justify-center rounded-lg border border-dashed text-center transition-colors",
          compact ? "px-3 py-3" : "px-4 py-5",
          dragging ? "border-primary bg-primary/[0.04]" : "border-slate-300 bg-slate-50/50 hover:border-slate-400",
          disabled && "pointer-events-none opacity-60",
        )}
        onDragLeave={() => setDragging(false)}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDrop={handleDrop}
      >
        <Upload aria-hidden="true" className="size-4 text-slate-400" strokeWidth={1.75} />
        <p className="mt-1.5 text-xs font-medium text-slate-700">{label ?? "Drop files here or browse"}</p>
        <p className="mt-0.5 text-[11px] text-slate-400">Processed locally in your browser</p>
        <Button
          className="mt-2.5"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          size="xs"
          variant="outline"
        >
          <Plus aria-hidden="true" />
          Choose files
        </Button>
      </div>

      {files.length > 0 ? (
        <div className="mt-3 divide-y divide-border/60 border-t border-b border-border/60">
          {files.map((file, index) => {
            const kind = detectFilePortKind(file);
            return (
              <div className="flex items-center gap-2 py-2" key={`${file.name}-${file.size}-${index}`}>
                <FileKindIcon file={file} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-slate-800">{file.name}</div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {PORT_KIND_LABELS[kind]} · {formatBytes(file.size)}
                  </div>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={`Remove ${file.name}`}
                      disabled={disabled}
                      onClick={() => removeAt(index)}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <X aria-hidden="true" className="size-3.5 text-slate-400" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Remove file</TooltipContent>
                </Tooltip>
              </div>
            );
          })}
        </div>
      ) : null}

      {files.length > 0 ? (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400 tabular-nums">
            {files.length} {files.length === 1 ? "file" : "files"} ·{" "}
            {formatBytes(files.reduce((sum, file) => sum + file.size, 0))}
          </span>
          <div className="flex items-center gap-1">
            <Button disabled={disabled} onClick={() => inputRef.current?.click()} size="xs" variant="outline">
              <Plus aria-hidden="true" />
              Add files
            </Button>
            <Button disabled={disabled} onClick={() => onFilesChange([])} size="xs" variant="ghost">
              Clear
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FilesPayloadPreview({
  files,
  fileKind,
  archiveName,
}: {
  readonly files: readonly File[];
  readonly fileKind: Exclude<NodePayload & { kind: "files" }, never>["fileKind"];
  readonly archiveName?: string;
}) {
  const urls = useObjectUrls(files);
  const [zipping, setZipping] = useState(false);

  if (files.length === 0) {
    return <p className="px-4 py-4 text-xs text-slate-500">No files produced.</p>;
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const allImages = fileKind === "image" || files.every((file) => detectFilePortKind(file) === "image");
  const allVideos = fileKind === "video" || files.every((file) => detectFilePortKind(file) === "video");
  const allAudio = fileKind === "audio" || files.every((file) => detectFilePortKind(file) === "audio");

  async function handleDownloadZip() {
    setZipping(true);
    try {
      const zipFile = await buildBundleZip(files, archiveName ?? "workflow-outputs.zip");
      triggerDownload(zipFile, zipFile.name);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create ZIP archive.");
    } finally {
      setZipping(false);
    }
  }

  return (
    <div className="flex flex-col">
      {files.length > 1 ? (
        <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-2">
          <span className="text-[11px] text-slate-500 tabular-nums">
            {files.length} files · {formatBytes(totalBytes)}
          </span>
          <Button disabled={zipping} onClick={() => void handleDownloadZip()} size="xs" variant="outline">
            {zipping ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Archive aria-hidden="true" />}
            Download ZIP
          </Button>
        </div>
      ) : null}

      {allImages ? (
        <div className={cn("grid gap-2.5 px-4 py-3", files.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
          {files.map((file, index) => (
            <div className="flex flex-col gap-1.5" key={`${file.name}-${file.size}-${index}`}>
              <div className="overflow-hidden rounded-lg border border-border/70 bg-slate-50">
                {urls[index] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    alt={file.name}
                    className={cn("w-full object-contain", files.length === 1 ? "max-h-[210px]" : "aspect-[4/3]")}
                    src={urls[index]}
                  />
                ) : (
                  <div className="flex aspect-[4/3] items-center justify-center text-slate-300">
                    <ImageIcon aria-hidden="true" className="size-5" />
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px] font-medium text-slate-800">{file.name}</div>
                  <div className="text-[10.5px] text-slate-400 tabular-nums">{formatBytes(file.size)}</div>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={`Download ${file.name}`}
                      onClick={() => triggerDownload(file, file.name)}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Download aria-hidden="true" className="size-3.5 text-slate-500" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Download {file.name}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          ))}
        </div>
      ) : allVideos ? (
        <div className="flex flex-col gap-3 px-4 py-3">
          {files.map((file, index) => (
            <div className="flex flex-col gap-1.5" key={`${file.name}-${file.size}-${index}`}>
              {urls[index] ? (
                <video
                  className="max-h-[210px] w-full rounded-lg bg-slate-950"
                  controls
                  preload="metadata"
                  src={urls[index]}
                />
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-slate-800">{file.name}</div>
                  <div className="text-[11px] text-slate-400 tabular-nums">{formatBytes(file.size)}</div>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={`Download ${file.name}`}
                      onClick={() => triggerDownload(file, file.name)}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Download aria-hidden="true" className="size-3.5 text-slate-500" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Download {file.name}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          ))}
        </div>
      ) : allAudio ? (
        <div className="flex flex-col gap-3 px-4 py-3">
          {files.map((file, index) => (
            <div className="flex flex-col gap-1.5" key={`${file.name}-${file.size}-${index}`}>
              {urls[index] ? <audio className="w-full" controls preload="metadata" src={urls[index]} /> : null}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-slate-800">{file.name}</div>
                  <div className="text-[11px] text-slate-400 tabular-nums">{formatBytes(file.size)}</div>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={`Download ${file.name}`}
                      onClick={() => triggerDownload(file, file.name)}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Download aria-hidden="true" className="size-3.5 text-slate-500" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Download {file.name}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="divide-y divide-border/60">
          {files.map((file, index) => (
            <div className="flex items-center gap-2.5 px-4 py-2.5" key={`${file.name}-${file.size}-${index}`}>
              <FileKindIcon file={file} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-slate-800">{file.name}</div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  {PORT_KIND_LABELS[detectFilePortKind(file)]} · {formatBytes(file.size)}
                </div>
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label={`Download ${file.name}`}
                    onClick={() => triggerDownload(file, file.name)}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <Download aria-hidden="true" className="size-3.5 text-slate-500" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Download {file.name}</TooltipContent>
              </Tooltip>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TextPayloadPreview({
  payload,
  compact = false,
  fillHeight = false,
  headerTitle,
}: {
  readonly payload: Extract<NodePayload, { kind: "text" }>;
  readonly compact?: boolean;
  readonly fillHeight?: boolean;
  readonly headerTitle?: { readonly label: string; readonly onClick?: () => void };
}) {
  const isBinary = payload.value.kind === "bytes";
  const [viewMode, setViewMode] = useState<"text" | "hex">(isBinary ? "hex" : "text");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setViewMode(payload.value.kind === "bytes" ? "hex" : "text");
  }, [payload.value]);

  const detected = detectValueSummary(payload.value);
  const language = payload.previewLanguage ?? detected.language;
  const bytes = toBytes(payload.value);

  const displayText =
    viewMode === "hex"
      ? formatHexDump(bytes)
      : payload.value.kind === "text"
        ? payload.value.text
        : (() => {
            try {
              return toText(payload.value, false);
            } catch {
              return formatHexDump(payload.value.bytes);
            }
          })();

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(displayText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  function handleDownload() {
    if (payload.value.kind === "bytes") {
      const blob = new Blob([toArrayBuffer(payload.value.bytes)], { type: "application/octet-stream" });
      triggerDownload(blob, payload.downloadName ?? "output.bin");
      return;
    }
    const ext =
      language === "json"
        ? "json"
        : language === "yaml"
          ? "yaml"
          : language === "csv"
            ? "csv"
            : language === "html"
              ? "html"
              : "txt";
    const blob = new Blob([payload.value.text], { type: "text/plain;charset=utf-8" });
    triggerDownload(blob, payload.downloadName ?? `output.${ext}`);
  }

  return (
    <div className={cn("flex flex-col", fillHeight && "min-h-0 flex-1")}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-slate-50/60 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {headerTitle ? (
            <button
              className="truncate text-xs font-medium text-slate-900 transition-colors hover:text-primary"
              onClick={headerTitle.onClick}
              type="button"
            >
              {headerTitle.label}
            </button>
          ) : null}
          <span className="shrink-0 rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
            {detected.label}
          </span>
          {headerTitle ? (
            <span className="shrink-0 font-mono text-[10.5px] text-slate-400 tabular-nums">
              {formatBytes(bytes.byteLength)}
            </span>
          ) : null}
          {isBinary ? (
            <Tabs onValueChange={(value) => setViewMode(value as "text" | "hex")} value={viewMode}>
              <TabsList variant="pills">
                <TabsTrigger className="flex-none text-[11px]" value="text">
                  Text
                </TabsTrigger>
                <TabsTrigger className="flex-none text-[11px]" value="hex">
                  Hex
                </TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  aria-label={copied ? "Copied output" : "Copy output"}
                  disabled={bytes.byteLength === 0}
                  onClick={() => void handleCopy()}
                  size="icon-xs"
                  variant="ghost"
                >
                  {copied ? (
                    <Check aria-hidden="true" className="size-3.5 text-emerald-600" />
                  ) : (
                    <Copy aria-hidden="true" className="size-3.5 text-slate-500" />
                  )}
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{copied ? "Copied" : "Copy output"}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  aria-label="Download output"
                  disabled={bytes.byteLength === 0}
                  onClick={handleDownload}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Download aria-hidden="true" className="size-3.5 text-slate-500" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>Download output</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {bytes.byteLength === 0 ? (
        <p className="px-4 py-4 text-xs text-slate-400">Empty output.</p>
      ) : (
        <pre
          className={cn(
            "overflow-auto px-4 py-3 font-mono text-[11.5px] leading-relaxed text-slate-800 whitespace-pre-wrap break-words select-text",
            fillHeight ? "min-h-0 flex-1" : compact && "max-h-[180px]",
          )}
        >
          {viewMode === "text" && language ? <SyntaxHighlight code={displayText} language={language} /> : displayText}
        </pre>
      )}
    </div>
  );
}

function PayloadPreview({
  payload,
  compact = false,
  fillHeight = false,
  archiveName,
  headerTitle,
}: {
  readonly payload: NodePayload;
  readonly compact?: boolean;
  readonly fillHeight?: boolean;
  readonly archiveName?: string;
  readonly headerTitle?: { readonly label: string; readonly onClick?: () => void };
}) {
  if (payload.kind === "files") {
    return (
      <div className={cn("flex flex-col", fillHeight && "min-h-0 flex-1 overflow-y-auto")}>
        {headerTitle ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-slate-50/60 px-4 py-1.5">
            <button
              className="truncate text-xs font-medium text-slate-900 transition-colors hover:text-primary"
              onClick={headerTitle.onClick}
              type="button"
            >
              {headerTitle.label}
            </button>
            <span className="shrink-0 font-mono text-[10.5px] text-slate-400 tabular-nums">
              {payload.files.length} {payload.files.length === 1 ? "file" : "files"}
            </span>
          </div>
        ) : null}
        <FilesPayloadPreview archiveName={archiveName} fileKind={payload.fileKind} files={payload.files} />
      </div>
    );
  }
  return <TextPayloadPreview compact={compact} fillHeight={fillHeight} headerTitle={headerTitle} payload={payload} />;
}

export interface NodeInspectorProps {
  readonly graph: WorkflowGraph;
  readonly selectedNodeId: string | null;
  readonly snapshot: WorkflowRunSnapshot;
  readonly inputFilesByNode: Readonly<Record<string, readonly File[]>>;
  readonly running: boolean;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly onUpdateNodeSetting: (nodeId: string, key: string, value: unknown) => void;
  readonly onUpdateNodeFiles: (nodeId: string, files: readonly File[]) => void;
  readonly onToggleNodeDisabled: (nodeId: string) => void;
  readonly onDeleteNode: (nodeId: string) => void;
  readonly onRunFromNode: (nodeId: string) => void;
  readonly onRunWorkflow: () => void;
}

export function NodeInspector({
  graph,
  selectedNodeId,
  snapshot,
  inputFilesByNode,
  running,
  onSelectNode,
  onUpdateNodeSetting,
  onUpdateNodeFiles,
  onToggleNodeDisabled,
  onDeleteNode,
  onRunFromNode,
  onRunWorkflow,
}: NodeInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>("configure");
  const [overviewTab, setOverviewTab] = useState<OverviewTab>("outputs");
  const [selectedOutputNodeId, setSelectedOutputNodeId] = useState<string | null>(null);
  const [zippingAll, setZippingAll] = useState(false);
  const textFileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedNode: WorkflowNodeRecord | null = selectedNodeId
    ? (graph.nodes.find((node) => node.id === selectedNodeId) ?? null)
    : null;
  const selectedDef = selectedNode ? getNodeDefinition(selectedNode.typeId) : undefined;
  const selectedResult: NodeRunResult | undefined = selectedNode ? snapshot.results[selectedNode.id] : undefined;

  // Switch to Output tab automatically when inspecting an output node that has produced data
  useEffect(() => {
    if (!selectedNode) return;
    const def = getNodeDefinition(selectedNode.typeId);
    const res = snapshot.results[selectedNode.id];
    if (def?.family === "output" && res?.outputPayload) {
      setActiveTab("output");
    } else if (res?.status === "error") {
      setActiveTab("output");
    } else {
      setActiveTab("configure");
    }
    // Only react when selected node changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeId]);

  if (selectedNode) {
    const title = selectedNode.label?.trim() || selectedDef?.name || selectedNode.typeId;
    const isError = selectedResult?.status === "error";
    const isDisabled = selectedNode.disabled === true;
    const hasOutput = Boolean(selectedResult?.outputPayload);
    const delta =
      selectedResult && selectedResult.outputPayload
        ? formatByteDelta(selectedResult.inputBytes, selectedResult.outputBytes)
        : null;
    const settingsFieldCount = selectedDef ? Object.keys(selectedDef.settingsSpec.fields).length : 0;

    async function handleLoadTextFile(event: ChangeEvent<HTMLInputElement>) {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (!file || !selectedNode) return;
      try {
        const text = await file.text();
        onUpdateNodeSetting(selectedNode.id, "text", text);
      } catch {
        toast.error("Could not read text file.");
      }
    }

    return (
      <TooltipProvider>
        <div className="flex h-full min-h-0 flex-col bg-white">
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-lg",
                  getIconBadgeTone(selectedDef?.family, isError, selectedDef),
                )}
              >
                <WorkflowNodeIcon definition={selectedDef} iconName={selectedDef?.iconName} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13.5px] leading-tight font-semibold text-slate-900">{title}</div>
                <div className="truncate text-[11px] text-slate-500">{selectedDef?.group ?? selectedNode.typeId}</div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="Run from this node"
                    disabled={running}
                    onClick={() => onRunFromNode(selectedNode.id)}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <Play aria-hidden="true" className="size-3.5 text-slate-600" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Run from here</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label={isDisabled ? "Enable node" : "Disable node"}
                    disabled={running}
                    onClick={() => onToggleNodeDisabled(selectedNode.id)}
                    size="icon-xs"
                    variant="ghost"
                  >
                    {isDisabled ? (
                      <Eye aria-hidden="true" className="size-3.5 text-slate-600" />
                    ) : (
                      <EyeOff aria-hidden="true" className="size-3.5 text-slate-500" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{isDisabled ? "Enable node" : "Disable node"}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="Delete node"
                    disabled={running}
                    onClick={() => onDeleteNode(selectedNode.id)}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <Trash2 aria-hidden="true" className="size-3.5 text-slate-500 hover:text-destructive" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Delete node</TooltipContent>
              </Tooltip>
            </div>
          </div>

          {/* 2-tab bar: Configure | Output */}
          <div className="flex shrink-0 items-center justify-between border-b border-border/70 px-4">
            <Tabs onValueChange={(value) => setActiveTab(value as InspectorTab)} value={activeTab}>
              <TabsList className="gap-5 border-b-0" variant="line">
                <TabsTrigger className="flex-none px-0 py-2 text-xs" value="configure">
                  Configure
                </TabsTrigger>
                <TabsTrigger className="flex-none px-0 py-2 text-xs" value="output">
                  <span>Output</span>
                  {selectedResult && selectedResult.status !== "idle" ? (
                    <StatusDot disabled={isDisabled} status={selectedResult.status} />
                  ) : null}
                  {hasOutput && selectedResult ? (
                    <span className="font-mono text-[10.5px] text-slate-400 tabular-nums">
                      {selectedResult.status === "cached" ? "Cached" : formatDuration(selectedResult.durationMs)}
                    </span>
                  ) : null}
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <button
              className="text-[11px] font-medium text-slate-400 transition-colors hover:text-slate-700"
              onClick={() => onSelectNode(null)}
              type="button"
            >
              Overview
            </button>
          </div>

          {/* Inline error band if node errored */}
          {isError && selectedResult?.error ? (
            <div className="border-b border-red-200/80 bg-red-50/70 px-4 py-2.5">
              <div className="flex items-start gap-2 text-xs font-medium text-red-700">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span>{selectedResult.error.message}</span>
              </div>
              {selectedResult.error.recovery ? (
                <p className="mt-1 pl-[22px] text-[11px] leading-relaxed text-red-600/90">
                  {selectedResult.error.recovery}
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Tab Body */}
          {activeTab === "configure" ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {selectedDef?.binding.kind === "input-files" ? (
                <div className="p-4">
                  <FileDropInput
                    accept={resolveFileInputAccept(selectedNode, selectedDef.binding.accept)}
                    disabled={running}
                    files={inputFilesByNode[selectedNode.id] ?? []}
                    onFilesChange={(next) => onUpdateNodeFiles(selectedNode.id, next)}
                  />
                </div>
              ) : selectedDef?.binding.kind === "input-text" ? (
                <div className="flex flex-col gap-2.5 p-4">
                  <input
                    accept=".txt,.json,.csv,.tsv,.yaml,.yml,.xml,.html,.md,.log,.sql"
                    className="hidden"
                    onChange={(event) => void handleLoadTextFile(event)}
                    ref={textFileInputRef}
                    type="file"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">Input text</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {formatBytes(
                          new TextEncoder().encode(
                            typeof selectedNode.settings.text === "string" ? selectedNode.settings.text : "",
                          ).byteLength,
                        )}
                      </span>
                      <Button
                        disabled={running}
                        onClick={() => textFileInputRef.current?.click()}
                        size="xs"
                        variant="outline"
                      >
                        <FileUp aria-hidden="true" />
                        Load file
                      </Button>
                    </div>
                  </div>
                  <Textarea
                    aria-label="Workflow text input"
                    className="min-h-[240px] resize-y font-mono text-xs leading-relaxed"
                    disabled={running}
                    onChange={(event) => onUpdateNodeSetting(selectedNode.id, "text", event.currentTarget.value)}
                    placeholder="Paste CSV, JSON, YAML, text, or encoded payloads…"
                    value={typeof selectedNode.settings.text === "string" ? selectedNode.settings.text : ""}
                  />
                </div>
              ) : selectedDef && settingsFieldCount > 0 ? (
                <div className="p-4">
                  <SettingsPanel
                    disabled={running}
                    layout="stack"
                    onChange={(key, value) => onUpdateNodeSetting(selectedNode.id, key, value)}
                    spec={selectedDef.settingsSpec}
                    values={selectedNode.settings}
                  />
                </div>
              ) : (
                <div className="px-4 py-6">
                  <p className="text-xs font-medium text-slate-700">No settings — runs automatically with defaults.</p>
                  {selectedDef?.description ? (
                    <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">{selectedDef.description}</p>
                  ) : null}
                </div>
              )}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              {selectedResult?.status === "running" ? (
                <div className="flex min-h-0 flex-1 items-center justify-center gap-2.5 px-6 py-8 text-center text-xs text-slate-600">
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-primary" />
                  <span>{selectedResult.progress?.label || "Processing…"}</span>
                </div>
              ) : selectedResult?.status === "disabled" ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-8 text-center">
                  <p className="max-w-xs text-xs leading-relaxed text-slate-500">
                    This node is disabled and passes incoming data through unchanged.
                  </p>
                </div>
              ) : selectedResult?.status === "skipped" ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-8 text-center">
                  <p className="max-w-xs text-xs leading-relaxed text-slate-500">
                    This node was skipped because an upstream node failed or had no input.
                  </p>
                </div>
              ) : selectedResult?.outputPayload ? (
                <div className="divide-y divide-border/60">
                  {/* Metadata row */}
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 text-[11px] text-slate-500">
                    <div className="flex items-center gap-1.5 font-mono tabular-nums">
                      {selectedResult.inputBytes > 0 ? (
                        <>
                          <span>{formatBytes(selectedResult.inputBytes)}</span>
                          <span className="text-slate-300">→</span>
                        </>
                      ) : null}
                      <span className="font-medium text-slate-800">{formatBytes(selectedResult.outputBytes)}</span>
                      {delta ? (
                        <span
                          className={cn(
                            "font-sans font-medium",
                            delta.positive ? "text-emerald-700" : "text-slate-500",
                          )}
                        >
                          {delta.text}
                        </span>
                      ) : null}
                    </div>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {selectedResult.status === "cached" ? "Cached" : formatDuration(selectedResult.durationMs)}
                    </span>
                  </div>

                  {/* Rich preview */}
                  <PayloadPreview
                    archiveName={`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "node"}-output.zip`}
                    payload={selectedResult.outputPayload}
                  />
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-6 py-8 text-center">
                  <p className="max-w-xs text-xs leading-relaxed text-slate-500">
                    Run the workflow to inspect this node&apos;s output.
                  </p>
                  <Button disabled={running} onClick={onRunWorkflow} size="xs" variant="outline">
                    <Play aria-hidden="true" />
                    Run workflow
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </TooltipProvider>
    );
  }

  // ── Workflow Overview (when no node is selected) ──
  const fileInputNodes = graph.nodes.filter((node) => getNodeDefinition(node.typeId)?.binding.kind === "input-files");

  const outgoingCount = new Map<string, number>();
  for (const edge of graph.edges) {
    outgoingCount.set(edge.source, (outgoingCount.get(edge.source) ?? 0) + 1);
  }

  const explicitOutputNodes = graph.nodes.filter((node) => getNodeDefinition(node.typeId)?.family === "output");
  const candidateOutputNodes =
    explicitOutputNodes.length > 0
      ? explicitOutputNodes
      : graph.nodes.filter((node) => (outgoingCount.get(node.id) ?? 0) === 0);

  const outputEntries = candidateOutputNodes
    .map((node) => ({
      node,
      def: getNodeDefinition(node.typeId),
      result: snapshot.results[node.id],
    }))
    .filter(
      (
        entry,
      ): entry is {
        readonly node: WorkflowNodeRecord;
        readonly def: ReturnType<typeof getNodeDefinition>;
        readonly result: NodeRunResult;
      } => Boolean(entry.result?.outputPayload),
    );

  const activeOutputEntry =
    outputEntries.find((entry) => entry.node.id === selectedOutputNodeId) ?? outputEntries[0] ?? null;

  const totalOutputBytes = outputEntries.reduce((sum, entry) => sum + entry.result.outputBytes, 0);

  const allDownloadableFiles: File[] = [];
  for (const entry of outputEntries) {
    const payload = entry.result.outputPayload;
    if (!payload) continue;
    if (payload.kind === "files") {
      allDownloadableFiles.push(...payload.files);
    } else {
      const nodeLabel = entry.node.label?.trim() || entry.def?.name || entry.node.typeId;
      allDownloadableFiles.push(textPayloadToFile(payload, nodeLabel));
    }
  }

  async function handleDownloadAllZip() {
    if (allDownloadableFiles.length === 0) return;
    setZippingAll(true);
    try {
      const zip = await buildBundleZip(allDownloadableFiles, "workflow-outputs.zip");
      triggerDownload(zip, zip.name);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not bundle outputs as ZIP.");
    } finally {
      setZippingAll(false);
    }
  }

  const traceNodeIds =
    snapshot.executionOrder.length > 0
      ? snapshot.executionOrder.filter((id) => graph.nodes.some((n) => n.id === id))
      : graph.nodes.map((n) => n.id);

  const completedSteps = traceNodeIds.filter((id) => {
    const status = snapshot.results[id]?.status;
    return status === "done" || status === "cached";
  }).length;
  const failedNode = snapshot.failedNodeId ? graph.nodes.find((n) => n.id === snapshot.failedNodeId) : null;
  const failedResult = snapshot.failedNodeId ? snapshot.results[snapshot.failedNodeId] : undefined;
  const failedDef = failedNode ? getNodeDefinition(failedNode.typeId) : undefined;
  const failedLabel = failedNode?.label?.trim() || failedDef?.shortName || failedDef?.name || "A step";

  const statusPill =
    snapshot.status === "running"
      ? { label: "Running…", cls: "bg-accent text-primary" }
      : snapshot.status === "done"
        ? { label: `Completed · ${formatDuration(snapshot.totalDurationMs)}`, cls: "bg-emerald-50 text-emerald-700" }
        : snapshot.status === "error"
          ? { label: "Failed", cls: "bg-red-50 text-red-700" }
          : snapshot.status === "canceled"
            ? { label: "Canceled", cls: "bg-slate-100 text-slate-600" }
            : { label: "Ready", cls: "bg-slate-100 text-slate-600" };

  const summaryLine =
    snapshot.status === "done" && outputEntries.length > 0
      ? `${outputEntries.length} ${outputEntries.length === 1 ? "output" : "outputs"} · ${formatBytes(totalOutputBytes)} · ${completedSteps}/${traceNodeIds.length} steps`
      : snapshot.status === "error"
        ? `${failedLabel} failed · ${completedSteps}/${traceNodeIds.length} steps completed`
        : `${graph.nodes.length} ${graph.nodes.length === 1 ? "node" : "nodes"} · ${graph.edges.length} ${graph.edges.length === 1 ? "connection" : "connections"}`;

  const missingFileInputs =
    fileInputNodes.length > 0 && fileInputNodes.every((n) => (inputFilesByNode[n.id]?.length ?? 0) === 0);

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 flex-col bg-white">
        {/* Compact Run Summary Header */}
        <div className="shrink-0 border-b border-border/70 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[13.5px] leading-tight font-semibold text-slate-900">Workflow results</div>
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums",
                statusPill.cls,
              )}
            >
              {snapshot.status === "done" ? <CheckCircle2 aria-hidden="true" className="size-3" /> : null}
              {snapshot.status === "running" ? <Loader2 aria-hidden="true" className="size-3 animate-spin" /> : null}
              {snapshot.status === "error" ? <CircleAlert aria-hidden="true" className="size-3" /> : null}
              {statusPill.label}
            </span>
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-2">
            <p className="min-w-0 truncate text-[11.5px] text-slate-500 tabular-nums">{summaryLine}</p>
            {allDownloadableFiles.length > 1 ? (
              <Button
                className="shrink-0"
                disabled={zippingAll}
                onClick={() => void handleDownloadAllZip()}
                size="xs"
                variant="outline"
              >
                {zippingAll ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Archive aria-hidden="true" />}
                Download all (.zip)
              </Button>
            ) : null}
          </div>

          {snapshot.status === "error" && failedResult?.error ? (
            <div className="mt-2.5 flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{failedLabel} failed</div>
                <p className="mt-0.5 break-words text-[11.5px] text-red-700/90">{failedResult.error.message}</p>
                {failedResult.error.recovery ? (
                  <p className="mt-1 text-[11px] text-red-600/80">{failedResult.error.recovery}</p>
                ) : null}
              </div>
              {failedNode ? (
                <Button
                  className="shrink-0"
                  onClick={() => onSelectNode(failedNode.id)}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  Inspect
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* 2 Top-Level Tabs: Outputs | Run log */}
        <Tabs className="shrink-0" onValueChange={(value) => setOverviewTab(value as OverviewTab)} value={overviewTab}>
          <TabsList className="w-full gap-5 border-border/70 px-4" variant="line">
            <TabsTrigger
              className="flex-none px-0 py-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5"
              value="outputs"
            >
              <Layers aria-hidden="true" />
              <span>Outputs</span>
              {outputEntries.length > 0 ? (
                <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[10px] font-semibold text-muted-foreground tabular-nums">
                  {outputEntries.length}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger className="flex-none px-0 py-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5" value="log">
              <ListChecks aria-hidden="true" />
              <span>Run log</span>
              <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[10px] font-semibold text-muted-foreground tabular-nums">
                {traceNodeIds.length}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {/* Tab Panel */}
        {overviewTab === "outputs" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Quick File Inputs when workflow expects local files */}
            {fileInputNodes.length > 0 && (missingFileInputs || outputEntries.length === 0) ? (
              <div className="shrink-0 border-b border-border/60 p-4">
                <div className="mb-2.5 text-[10.5px] font-semibold tracking-wider text-slate-400 uppercase">Inputs</div>
                <div className="flex flex-col gap-3">
                  {fileInputNodes.map((node) => {
                    const def = getNodeDefinition(node.typeId);
                    const nodeLabel = node.label?.trim() || def?.name || "File Input";
                    const accept = resolveFileInputAccept(
                      node,
                      def?.binding.kind === "input-files" ? def.binding.accept : undefined,
                    );
                    return (
                      <div key={node.id}>
                        {fileInputNodes.length > 1 ? (
                          <div className="mb-1.5 flex items-center justify-between">
                            <span className="text-xs font-medium text-slate-700">{nodeLabel}</span>
                            <button
                              className="text-[11px] text-slate-400 transition-colors hover:text-slate-700"
                              onClick={() => onSelectNode(node.id)}
                              type="button"
                            >
                              Select
                            </button>
                          </div>
                        ) : null}
                        <FileDropInput
                          accept={accept}
                          compact
                          disabled={running}
                          files={inputFilesByNode[node.id] ?? []}
                          label={`Drop files for ${nodeLabel}`}
                          onFilesChange={(next) => onUpdateNodeFiles(node.id, next)}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {outputEntries.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-6 py-8 text-center">
                <p className="text-xs font-medium text-slate-700">
                  {missingFileInputs ? "Waiting for input files" : "No outputs yet"}
                </p>
                <p className="max-w-xs text-[11.5px] leading-relaxed text-slate-500">
                  {graph.nodes.length === 0
                    ? "Add nodes to your canvas or pick an example to run a workflow."
                    : missingFileInputs
                      ? "Attach files above, then click Run workflow to generate previews and downloads."
                      : "Run the workflow to inspect each final output here with full preview, copy, and download controls."}
                </p>
                {!missingFileInputs && graph.nodes.length > 0 ? (
                  <Button disabled={running} onClick={onRunWorkflow} size="xs" variant="outline">
                    <Play aria-hidden="true" />
                    Run workflow
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                {/* Output switcher pills when 2+ final outputs exist */}
                {outputEntries.length > 1 ? (
                  <div className="shrink-0 overflow-x-auto border-b border-border/60 bg-slate-50/40 px-3 py-2">
                    <Tabs
                      onValueChange={setSelectedOutputNodeId}
                      value={activeOutputEntry?.node.id ?? outputEntries[0]?.node.id ?? ""}
                    >
                      <TabsList aria-label="Switch final output" variant="pills">
                        {outputEntries.map(({ node, def, result }) => {
                          const label = node.label?.trim() || def?.name || node.typeId;
                          return (
                            <TabsTrigger className="flex-none" key={node.id} value={node.id}>
                              <span className="max-w-[140px] truncate">{label}</span>
                              <span className="font-mono text-[10px] opacity-75 tabular-nums">
                                {formatBytes(result.outputBytes)}
                              </span>
                            </TabsTrigger>
                          );
                        })}
                      </TabsList>
                    </Tabs>
                  </div>
                ) : null}

                {/* Full-height preview for the selected final output */}
                {activeOutputEntry?.result.outputPayload ? (
                  <PayloadPreview
                    archiveName={`${(activeOutputEntry.node.label?.trim() || activeOutputEntry.def?.name || "output").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.zip`}
                    fillHeight
                    headerTitle={{
                      label:
                        activeOutputEntry.node.label?.trim() ||
                        activeOutputEntry.def?.name ||
                        activeOutputEntry.node.typeId,
                      onClick: () => onSelectNode(activeOutputEntry.node.id),
                    }}
                    payload={activeOutputEntry.result.outputPayload}
                  />
                ) : null}
              </>
            )}
          </div>
        ) : (
          /* Run Log Tab */
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {traceNodeIds.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 px-6 py-8 text-center">
                <p className="text-xs font-medium text-slate-700">No steps yet</p>
                <p className="max-w-xs text-[11.5px] leading-relaxed text-slate-500">
                  Add a node or pick an example to see each workflow step here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/50">
                {traceNodeIds.map((nodeId, stepIndex) => {
                  const node = graph.nodes.find((n) => n.id === nodeId);
                  if (!node) return null;
                  const def = getNodeDefinition(node.typeId);
                  const res = snapshot.results[nodeId];
                  const nodeTitle = node.label?.trim() || def?.shortName || def?.name || node.typeId;
                  const isStepError = res?.status === "error";
                  const stepDelta = res && res.outputPayload ? formatByteDelta(res.inputBytes, res.outputBytes) : null;
                  const sizeSummary =
                    res && res.outputBytes > 0
                      ? res.inputBytes > 0
                        ? `${formatBytes(res.inputBytes)} → ${formatBytes(res.outputBytes)}`
                        : formatBytes(res.outputBytes)
                      : null;

                  return (
                    <button
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none"
                      key={nodeId}
                      onClick={() => onSelectNode(nodeId)}
                      type="button"
                    >
                      <span className="w-4 shrink-0 text-right font-mono text-[10.5px] text-slate-400 tabular-nums">
                        {stepIndex + 1}
                      </span>
                      <div
                        className={cn(
                          "flex size-6 shrink-0 items-center justify-center rounded-md",
                          getIconBadgeTone(def?.family, isStepError, def),
                        )}
                      >
                        <WorkflowNodeIcon definition={def} iconName={def?.iconName} size="sm" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "truncate text-xs font-medium text-slate-800",
                              node.disabled && "text-slate-400 line-through",
                            )}
                          >
                            {nodeTitle}
                          </span>
                        </div>
                        {isStepError && res?.error ? (
                          <div className="truncate text-[11px] text-red-600">{res.error.message}</div>
                        ) : sizeSummary ? (
                          <div className="flex items-center gap-1.5 font-mono text-[10.5px] text-slate-400 tabular-nums">
                            <span>{sizeSummary}</span>
                            {stepDelta ? (
                              <span
                                className={cn(
                                  "font-sans font-medium",
                                  stepDelta.positive ? "text-emerald-700" : "text-slate-500",
                                )}
                              >
                                {stepDelta.text}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <StatusDot disabled={node.disabled} status={res?.status} />
                        <span
                          className={cn(
                            "font-mono text-[11px] tabular-nums",
                            isStepError ? "font-medium text-red-600" : "text-slate-500",
                          )}
                        >
                          {node.disabled
                            ? "Off"
                            : isStepError
                              ? "Error"
                              : res?.status === "cached"
                                ? "Cached"
                                : res?.status === "done"
                                  ? formatDuration(res.durationMs)
                                  : res?.status === "running"
                                    ? "Running"
                                    : res?.status === "skipped"
                                      ? "Skipped"
                                      : "—"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}

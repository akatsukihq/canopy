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
  FileUp,
  Layers,
  ListChecks,
  Loader2,
  Maximize2,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { type ChangeEvent, type DragEvent, useEffect, useRef, useState } from "react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { SettingsPanel } from "@/components/SettingsPanel";
import {
  Button,
  MediaPreview,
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
import { FilesPayloadPreview, PreviewFileIcon, triggerDownload } from "./FilePayloadPreview.tsx";
import { formatPreviewKindLabel } from "./filePreviewUtils.ts";
import { getNodeDefinition } from "./nodeCatalog.ts";
import { formatBytes, formatHexDump, toArrayBuffer, toBytes, toText } from "./operations.ts";
import { buildBundleZip } from "./workflowEngine.ts";
import { findMissingWorkflowInputs, resolveFileInputAccept } from "./workflowInputs.ts";
import { getIconBadgeTone, WorkflowNodeIcon } from "./WorkflowNode.tsx";

export { resolveFileInputAccept };
import type {
  NodeExecutionStatus,
  NodePayload,
  NodeRunResult,
  WorkflowGraph,
  WorkflowNodeRecord,
  WorkflowRunSnapshot,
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

export function FileDropInput({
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
          {files.map((file, index) => (
            <div className="flex items-center gap-2 py-2" key={`${file.name}-${file.size}-${index}`}>
              <PreviewFileIcon file={file} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-slate-800">{file.name}</div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  {formatPreviewKindLabel(file)} · {formatBytes(file.size)}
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
          ))}
        </div>
      ) : null}

      {files.length > 0 ? (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400 tabular-nums">
            {files.length} {files.length === 1 ? "file" : "files"} ·{" "}
            {formatBytes(files.reduce((sum, file) => sum + file.size, 0))}
          </span>
          <Button className="!px-0" disabled={disabled} onClick={() => onFilesChange([])} size="xs" variant="link">
            Clear
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function TextPayloadPreview({
  payload,
  compact = false,
  fillHeight = false,
  headerTitle,
  previewTitle,
}: {
  readonly payload: Extract<NodePayload, { kind: "text" }>;
  readonly compact?: boolean;
  readonly fillHeight?: boolean;
  readonly headerTitle?: { readonly label: string; readonly onClick?: () => void };
  readonly previewTitle?: string;
}) {
  const isBinary = payload.value.kind === "bytes";
  const [viewMode, setViewMode] = useState<"text" | "hex">(isBinary ? "hex" : "text");
  const [copied, setCopied] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    setViewMode(payload.value.kind === "bytes" ? "hex" : "text");
    setModalOpen(false);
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
                  aria-label="Full-size preview"
                  disabled={bytes.byteLength === 0}
                  onClick={() => setModalOpen(true)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Maximize2 aria-hidden="true" className="size-3.5 text-slate-500" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>Full-size preview</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  aria-label={copied ? "Copied output" : "Copy output"}
                  disabled={bytes.byteLength === 0}
                  onClick={() => void handleCopy()}
                  size="icon-xs"
                  type="button"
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
                  type="button"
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

      {modalOpen && bytes.byteLength > 0 ? (
        <MediaPreview
          actions={
            <>
              {isBinary ? (
                <Tabs onValueChange={(value) => setViewMode(value as "text" | "hex")} value={viewMode}>
                  <TabsList variant="pills">
                    <TabsTrigger className="flex-none text-xs" value="text">
                      Text
                    </TabsTrigger>
                    <TabsTrigger className="flex-none text-xs" value="hex">
                      Hex
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              ) : null}
              <Button
                disabled={bytes.byteLength === 0}
                onClick={() => void handleCopy()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {copied ? (
                  <Check aria-hidden="true" className="size-3.5 text-emerald-600" />
                ) : (
                  <Copy aria-hidden="true" className="size-3.5" />
                )}
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button
                disabled={bytes.byteLength === 0}
                onClick={handleDownload}
                size="sm"
                type="button"
                variant="secondary"
              >
                <Download aria-hidden="true" className="size-3.5" />
                Download
              </Button>
            </>
          }
          description={`${detected.label} · ${formatBytes(bytes.byteLength)}`}
          onOpenChange={setModalOpen}
          open={modalOpen}
          title={headerTitle?.label ?? previewTitle ?? payload.downloadName ?? "Output preview"}
          viewportClassName="bg-card p-0 text-foreground sm:p-0"
        >
          <pre className="min-h-full w-full overflow-auto px-5 py-4 font-mono text-xs leading-relaxed text-foreground whitespace-pre-wrap break-words select-text">
            {viewMode === "text" && language ? <SyntaxHighlight code={displayText} language={language} /> : displayText}
          </pre>
        </MediaPreview>
      ) : null}
    </div>
  );
}

function PayloadPreview({
  payload,
  compact = false,
  fillHeight = false,
  archiveName,
  defaultPreview = true,
  resetKey,
  headerTitle,
  previewTitle,
}: {
  readonly payload: NodePayload;
  readonly compact?: boolean;
  readonly fillHeight?: boolean;
  readonly archiveName?: string;
  readonly defaultPreview?: boolean;
  readonly resetKey?: string;
  readonly headerTitle?: { readonly label: string; readonly onClick?: () => void };
  readonly previewTitle?: string;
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
        <FilesPayloadPreview
          archiveName={archiveName}
          defaultPreview={defaultPreview}
          files={payload.files}
          resetKey={resetKey}
        />
      </div>
    );
  }
  return (
    <TextPayloadPreview
      compact={compact}
      fillHeight={fillHeight}
      headerTitle={headerTitle}
      payload={payload}
      previewTitle={previewTitle}
    />
  );
}

export interface NodeInspectorProps {
  readonly graph: WorkflowGraph;
  readonly selectedNodeId: string | null;
  readonly snapshot: WorkflowRunSnapshot;
  readonly inputFilesByNode: Readonly<Record<string, readonly File[]>>;
  readonly fallbackText?: string;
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
  fallbackText,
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

          {/* Inline error band while editing settings on the Configure tab */}
          {activeTab === "configure" && isError && selectedResult?.error ? (
            <div className="border-b border-red-200/80 bg-red-50/70 px-4 py-2.5">
              <div className="flex items-start gap-2 text-xs font-medium text-red-700">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span className="break-words">{selectedResult.error.message}</span>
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
              ) : isError && selectedResult?.error ? (
                <div className="flex flex-col gap-3 p-4">
                  <div className="rounded-lg border border-red-200/80 bg-red-50/70 p-3.5">
                    <div className="flex items-start gap-2 text-xs leading-relaxed font-medium text-red-700">
                      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                      <span className="break-words">{selectedResult.error.message}</span>
                    </div>
                    {selectedResult.error.recovery ? (
                      <p className="mt-1.5 pl-[22px] text-[11.5px] leading-relaxed text-red-600/90">
                        {selectedResult.error.recovery}
                      </p>
                    ) : null}
                  </div>
                  {selectedResult.inputSummary ? (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>Received input</span>
                      <span className="truncate font-mono text-slate-600 tabular-nums">
                        {selectedResult.inputSummary}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button disabled={running} onClick={onRunWorkflow} size="xs" variant="outline">
                      <Play aria-hidden="true" />
                      Re-run workflow
                    </Button>
                    {settingsFieldCount > 0 ||
                    selectedDef?.binding.kind === "input-files" ||
                    selectedDef?.binding.kind === "input-text" ? (
                      <Button onClick={() => setActiveTab("configure")} size="xs" variant="ghost">
                        Open Configure
                      </Button>
                    ) : null}
                  </div>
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
                    defaultPreview={selectedDef?.family === "output" || selectedNode.typeId.startsWith("output.")}
                    payload={selectedResult.outputPayload}
                    previewTitle={title}
                    resetKey={selectedNode.id}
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

  const missingInputs = findMissingWorkflowInputs(graph, inputFilesByNode, fallbackText);
  const enabledFileInputNodes = fileInputNodes.filter((node) => !node.disabled);
  const missingFileInputs =
    enabledFileInputNodes.length > 0 && enabledFileInputNodes.some((n) => (inputFilesByNode[n.id]?.length ?? 0) === 0);
  const missingTextInputs = missingInputs.some((item) => item.kind === "text");
  const missingUnconnected = missingInputs.some((item) => item.kind === "unconnected");
  const hasMissingInputs = missingInputs.length > 0;

  const statusPill =
    snapshot.status === "running"
      ? { label: "Running…", cls: "bg-accent text-primary" }
      : snapshot.status === "done"
        ? { label: `Completed · ${formatDuration(snapshot.totalDurationMs)}`, cls: "bg-emerald-50 text-emerald-700" }
        : snapshot.status === "error"
          ? { label: "Failed", cls: "bg-red-50 text-red-700" }
          : snapshot.status === "canceled"
            ? { label: "Canceled", cls: "bg-slate-100 text-slate-600" }
            : hasMissingInputs
              ? { label: "Waiting for input", cls: "bg-warning-soft text-warning" }
              : { label: "Ready", cls: "bg-slate-100 text-slate-600" };

  const summaryLine =
    snapshot.status === "done" && outputEntries.length > 0
      ? `${outputEntries.length} ${outputEntries.length === 1 ? "output" : "outputs"} · ${formatBytes(totalOutputBytes)} · ${completedSteps}/${traceNodeIds.length} steps`
      : snapshot.status === "error"
        ? `${failedLabel} failed · ${completedSteps}/${traceNodeIds.length} steps completed`
        : `${graph.nodes.length} ${graph.nodes.length === 1 ? "node" : "nodes"} · ${graph.edges.length} ${graph.edges.length === 1 ? "connection" : "connections"}`;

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
              {snapshot.status === "idle" && hasMissingInputs ? (
                <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-500" />
              ) : null}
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
                  {missingFileInputs && missingTextInputs
                    ? "Waiting for inputs"
                    : missingFileInputs
                      ? "Waiting for input files"
                      : missingTextInputs
                        ? "Waiting for text input"
                        : missingUnconnected
                          ? "Waiting for connections"
                          : snapshot.status === "error"
                            ? "No outputs produced"
                            : "No outputs yet"}
                </p>
                <p className="max-w-xs text-[11.5px] leading-relaxed text-slate-500">
                  {graph.nodes.length === 0
                    ? "Add nodes to your canvas or pick an example to run a workflow."
                    : missingFileInputs && !missingTextInputs
                      ? "Attach files above, drop them onto a File Input node, or click Run workflow to provide inputs."
                      : missingTextInputs || missingFileInputs
                        ? "Provide the missing inputs, then click Run workflow to generate previews and downloads."
                        : missingUnconnected
                          ? "Connect each step's input port on the canvas before running the workflow."
                          : snapshot.status === "error"
                            ? `Fix the error in ${failedLabel} above, then re-run the workflow.`
                            : "Run the workflow to inspect each final output here with full preview, copy, and download controls."}
                </p>
                {graph.nodes.length > 0 ? (
                  <Button disabled={running} onClick={onRunWorkflow} size="xs" variant="outline">
                    <Play aria-hidden="true" />
                    {snapshot.status === "error" ? "Re-run workflow" : "Run workflow"}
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
                    defaultPreview
                    fillHeight
                    headerTitle={{
                      label:
                        activeOutputEntry.node.label?.trim() ||
                        activeOutputEntry.def?.name ||
                        activeOutputEntry.node.typeId,
                      onClick: () => onSelectNode(activeOutputEntry.node.id),
                    }}
                    payload={activeOutputEntry.result.outputPayload}
                    resetKey={activeOutputEntry.node.id}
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

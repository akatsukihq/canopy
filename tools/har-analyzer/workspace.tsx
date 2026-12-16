"use client";

import { gunzipSync } from "fflate";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Download,
  FileCode2,
  FileJson,
  Filter,
  Globe,
  HardDrive,
  Lock,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { type ChangeEvent, type DragEvent, useId, useMemo, useRef, useState } from "react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { CopyButton, downloadResultContent } from "@/components/ResultView";
import { SplitStack } from "@/components/Stacks";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  CodeBlock,
  FieldLabel,
  FileUploadZone,
  InlineCode,
  Input,
  Muted,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Strong,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";

import { generateCurl, generateFetch } from "./curl";
import {
  formatBytes,
  formatDuration,
  HarParseError,
  parseHar,
  SAMPLE_HAR_JSON,
  SLOW_TTFB_THRESHOLD_MS,
  type HarNameValue,
  type NormalizedHarEntry,
  type NormalizedTimings,
  type ParsedHar,
  type ResourceType,
} from "./parser";
import {
  DEFAULT_SANITIZER_OPTIONS,
  sanitizeHar,
  type SanitizerOptions,
  type SecretFinding,
  type SecretLocation,
} from "./sanitizer";

type StatusFilter = "all" | "errors" | "2xx" | "3xx";
type SortMode = "timeline" | "slowest" | "largest" | "status";
type DetailTab = "overview" | "headers" | "payload" | "response" | "replay" | "sanitizer";

const PAGE_SIZE = 100;
const MAX_HAR_FILE_BYTES = 20 * 1024 * 1024;
const MAX_BODY_PREVIEW_CHARS = 180_000;

const BASE_METHODS = ["ALL", "GET", "POST", "PUT", "PATCH", "DELETE"] as const;

const RESOURCE_TYPE_LABELS: Readonly<Record<ResourceType, string>> = {
  fetch: "Fetch / XHR",
  js: "JS",
  css: "CSS",
  img: "Image",
  doc: "Doc",
  font: "Font",
  other: "Other",
};

const LOCATION_LABELS: Readonly<Record<SecretLocation, string>> = {
  header: "Header",
  cookie: "Cookie",
  query: "Query Param",
  "request-body": "Request Body",
  "response-body": "Response Body",
};

const TIMING_PHASES = [
  { key: "blocked", label: "Blocked / Queue", colorClass: "bg-slate-400" },
  { key: "dns", label: "DNS Lookup", colorClass: "bg-teal-500" },
  { key: "tcpConnect", label: "TCP Connect", colorClass: "bg-amber-500" },
  { key: "ssl", label: "SSL / TLS", colorClass: "bg-violet-500" },
  { key: "send", label: "Request Sent", colorClass: "bg-blue-500" },
  { key: "wait", label: "Waiting (TTFB)", colorClass: "bg-emerald-500" },
  { key: "receive", label: "Content Download", colorClass: "bg-sky-500" },
] as const;

function methodBadgeClass(method: string): string {
  switch (method) {
    case "GET":
      return "border-primary/30 bg-accent text-accent-foreground";
    case "POST":
      return "border-success/30 bg-success-soft text-success";
    case "PUT":
      return "border-warning/30 bg-warning-soft text-warning";
    case "PATCH":
      return "border-warning/35 bg-warning-soft text-warning";
    case "DELETE":
      return "border-destructive/30 bg-destructive-soft text-destructive";
    default:
      return "border-border bg-muted text-muted-foreground";
  }
}

function statusBadgeClass(status: number): string {
  if (status >= 200 && status < 300) return "border-success/30 bg-success-soft text-success";
  if (status >= 300 && status < 400) return "border-primary/30 bg-accent text-accent-foreground";
  if (status >= 400 && status < 500) return "border-warning/30 bg-warning-soft text-warning";
  if (status >= 500) return "border-destructive/30 bg-destructive-soft text-destructive";
  return "border-border bg-muted text-muted-foreground";
}

function detectCodeLanguage(mimeType: string, text: string): string {
  const mime = mimeType.toLowerCase();
  const trimmed = text.trim();
  if (mime.includes("json") || trimmed.startsWith("{") || trimmed.startsWith("[")) return "json";
  if (mime.includes("html")) return "html";
  if (mime.includes("xml") || mime.includes("svg")) return "xml";
  if (mime.includes("css")) return "css";
  if (mime.includes("javascript") || mime.includes("ecmascript")) return "javascript";
  return "text";
}

function formatCodePreview(
  text: string,
  mimeType: string,
  prettyJson: boolean,
): { code: string; language: string; truncated: boolean } {
  const language = detectCodeLanguage(mimeType, text);
  let output = text;
  if (language === "json" && prettyJson && text.length <= MAX_BODY_PREVIEW_CHARS) {
    try {
      output = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // Keep original text when JSON is truncated or malformed.
    }
  }
  if (output.length > MAX_BODY_PREVIEW_CHARS) {
    return {
      code: output.slice(0, MAX_BODY_PREVIEW_CHARS),
      language,
      truncated: true,
    };
  }
  return { code: output, language, truncated: false };
}

function plainStatusSummary(entry: NormalizedHarEntry): string {
  if (entry.status === 0) return "Request did not complete (cancelled, blocked, or network failure).";
  if (entry.status >= 500) {
    return `Server error (${entry.status} ${entry.statusText || "Error"}) on ${entry.host} after ${formatDuration(entry.timings.total)}.`;
  }
  if (entry.status >= 400) {
    return `Client error (${entry.status} ${entry.statusText || "Error"}) returned for ${entry.method} ${entry.pathname}.`;
  }
  if (entry.status >= 300) {
    return `Redirect (${entry.status} ${entry.statusText || "Redirect"}) completed in ${formatDuration(entry.timings.total)}.`;
  }
  return `Succeeded (${entry.status} ${entry.statusText || "OK"}) in ${formatDuration(entry.timings.total)}, transferring ${formatBytes(entry.transferSize)}.`;
}

async function readHarFile(file: File): Promise<string> {
  if (file.size > MAX_HAR_FILE_BYTES) {
    throw new Error(`File exceeds the 20 MB browser analysis limit (${formatBytes(file.size)}).`);
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const isGzipMagic = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const isGzipName = file.name.toLowerCase().endsWith(".gz");

  if (isGzipMagic || isGzipName) {
    try {
      const decompressed = gunzipSync(bytes);
      return new TextDecoder("utf-8").decode(decompressed);
    } catch {
      throw new Error(`Could not decompress ${file.name}. Ensure it is a valid gzip-compressed .har.gz file.`);
    }
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function WaterfallBar({
  timings,
  startOffsetMs,
  captureSpanMs,
}: {
  timings: NormalizedTimings;
  startOffsetMs: number;
  captureSpanMs: number;
}) {
  const span = Math.max(captureSpanMs, 1);
  const leftPct = Math.min(97, Math.max(0, (startOffsetMs / span) * 100));
  const widthPct = Math.min(100 - leftPct, Math.max(1.2, (timings.total / span) * 100));
  const phaseSum =
    timings.blocked + timings.dns + timings.tcpConnect + timings.ssl + timings.send + timings.wait + timings.receive;
  const denom = phaseSum > 0 ? phaseSum : 1;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          aria-label={`Started at +${formatDuration(startOffsetMs)}, total ${formatDuration(timings.total)}, TTFB ${formatDuration(timings.wait)}`}
          className="relative h-3.5 w-full min-w-[84px] overflow-hidden rounded-sm bg-muted/60"
          role="img"
        >
          <div
            className="absolute inset-y-0.5 flex min-w-[4px] overflow-hidden rounded-[2px]"
            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
          >
            {phaseSum > 0 ? (
              TIMING_PHASES.map((phase) => {
                const value = timings[phase.key];
                if (value <= 0) return null;
                const pct = (value / denom) * 100;
                const isSlowWait = phase.key === "wait" && value > SLOW_TTFB_THRESHOLD_MS;
                return (
                  <span
                    key={phase.key}
                    className={isSlowWait ? "bg-warning" : phase.colorClass}
                    style={{ width: `${pct}%` }}
                  />
                );
              })
            ) : (
              <span className="w-full bg-slate-400" />
            )}
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent className="w-56 space-y-1.5 font-normal">
        <div className="flex items-center justify-between border-b border-white/15 pb-1 text-[11px] font-semibold">
          <span>Start +{formatDuration(startOffsetMs)}</span>
          <span>Total {formatDuration(timings.total)}</span>
        </div>
        <div className="space-y-0.5 text-[11px]">
          {TIMING_PHASES.map((phase) => {
            const val = timings[phase.key];
            if (val <= 0) return null;
            return (
              <div key={phase.key} className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <span className={`size-2 rounded-full ${phase.colorClass}`} />
                  {phase.label}
                </span>
                <span className="font-mono tabular-nums">{formatDuration(val)}</span>
              </div>
            );
          })}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function KeyValueSection({
  title,
  items,
  secretFieldNames,
  emptyLabel,
}: {
  title: string;
  items: readonly HarNameValue[];
  secretFieldNames: ReadonlySet<string>;
  emptyLabel: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">
          {title} ({items.length})
        </Caption>
      </div>
      {items.length === 0 ? (
        <Muted className="rounded-md border border-border/70 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
          {emptyLabel}
        </Muted>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-44 max-md:w-32">Name</TableHead>
                <TableHead>Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item, idx) => {
                const isSecret = secretFieldNames.has(item.name.toLowerCase());
                return (
                  <TableRow key={`${item.name}-${idx}`}>
                    <TableCell className="align-top font-mono text-[11px] font-semibold text-foreground">
                      <div className="flex flex-wrap items-center gap-1.5 break-all">
                        <span>{item.name}</span>
                        {isSecret ? (
                          <Badge className="px-1.5 py-0 text-[10px]" variant="destructive">
                            Secret
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="align-top font-mono text-[11px] break-all text-muted-foreground">
                      {item.value || "—"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function HarAnalyzerWorkspace(props: WorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputId = useId();
  const customHeadersId = useId();

  const [sourceFileName, setSourceFileName] = useState<string>("");
  const [pasteModeOpen, setPasteModeOpen] = useState(false);
  const [draftJson, setDraftJson] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState("");
  const [methodFilter, setMethodFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [resourceFilter, setResourceFilter] = useState<"all" | ResourceType>("all");
  const [hostFilter, setHostFilter] = useState<string>("all");
  const [sortMode, setSortMode] = useState<SortMode>("timeline");
  const [onlySlowTtfb, setOnlySlowTtfb] = useState(false);
  const [onlyWithSecrets, setOnlyWithSecrets] = useState(false);
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);
  const [page, setPage] = useState(1);

  // Inspector & sanitizer state
  const [selectedEntryIndex, setSelectedEntryIndex] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<DetailTab>("overview");
  const [prettyResponseJson, setPrettyResponseJson] = useState(true);
  const [maskReplaySecrets, setMaskReplaySecrets] = useState(true);
  const [sanitizerOptions, setSanitizerOptions] = useState<SanitizerOptions>(DEFAULT_SANITIZER_OPTIONS);

  const hasRawText = props.input.text.trim().length > 0;

  // Expensive multi-MB HAR parse & secret scan are memoized so row selection & tab switches stay instant.
  const parseOutcome = useMemo<{ parsed: ParsedHar | null; error: HarParseError | null }>(() => {
    if (!hasRawText) return { parsed: null, error: null };
    try {
      return { parsed: parseHar(props.input.text), error: null };
    } catch (err) {
      if (err instanceof HarParseError) {
        return { parsed: null, error: err };
      }
      return {
        parsed: null,
        error: new HarParseError(
          "INVALID_HAR_STRUCTURE",
          err instanceof Error ? err.message : "Could not parse HAR capture.",
          "Upload a valid .har or .har.gz export from browser DevTools.",
        ),
      };
    }
  }, [hasRawText, props.input.text]);

  const parsed = parseOutcome.parsed;
  const parseError = parseOutcome.error;

  const sanitizeOutcome = useMemo(() => {
    if (!parsed) return null;
    return sanitizeHar(parsed.raw, sanitizerOptions);
  }, [parsed, sanitizerOptions]);

  const findingsByEntry = useMemo(() => {
    const map = new Map<number, SecretFinding[]>();
    if (!sanitizeOutcome) return map;
    for (const finding of sanitizeOutcome.findings) {
      const list = map.get(finding.entryIndex);
      if (list) list.push(finding);
      else map.set(finding.entryIndex, [finding]);
    }
    return map;
  }, [sanitizeOutcome]);

  function loadHarText(text: string, label: string, files: File[] = []) {
    setSourceFileName(label);
    setPasteModeOpen(false);
    setDraftJson("");
    setSelectedEntryIndex(0);
    setPage(1);
    setSearchQuery("");
    setMethodFilter("ALL");
    setStatusFilter("all");
    setResourceFilter("all");
    setHostFilter("all");
    setOnlySlowTtfb(false);
    setOnlyWithSecrets(false);
    setOnlyDuplicates(false);
    props.onInputChange({ ...props.input, files, text });
  }

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    try {
      const text = await readHarFile(file);
      // Validate before accepting so user gets clear feedback if file isn't a HAR
      loadHarText(text, file.name, [file]);
      toast.success(`Loaded ${file.name} locally.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not read ${file.name}.`);
    }
  }

  async function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    await handleFileSelected(file);
  }

  async function handlePasteClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        toast.error("Clipboard is empty.");
        return;
      }
      loadHarText(text, "pasted-capture.har");
      toast.success("Loaded HAR JSON from clipboard.");
    } catch {
      setPasteModeOpen(true);
      toast.error("Clipboard access blocked — paste your HAR JSON into the box below.");
    }
  }

  function handleLoadSample() {
    loadHarText(SAMPLE_HAR_JSON, "northstar-sample.har");
    toast.success("Loaded realistic sample HAR capture.");
  }

  function handleClear() {
    setSourceFileName("");
    setDraftJson("");
    setPasteModeOpen(false);
    setSelectedEntryIndex(0);
    setPage(1);
    props.onInputChange({ ...props.input, files: [], text: "" });
  }

  function handleDownloadSanitized() {
    if (!sanitizeOutcome) return;
    const baseName = (sourceFileName || "capture.har")
      .replace(/\.har\.gz$/i, "")
      .replace(/\.gz$/i, "")
      .replace(/\.har$/i, "")
      .replace(/\.json$/i, "");
    const fileName = `sanitized-${baseName || "capture"}.har`;
    const content = JSON.stringify(sanitizeOutcome.sanitizedHar, null, 2);
    downloadResultContent(content, "application/json;charset=utf-8", fileName);
    const count = sanitizeOutcome.summary.totalFindings;
    toast.success(
      count > 0
        ? `Downloaded ${fileName} with ${count} ${count === 1 ? "secret" : "secrets"} redacted.`
        : `Downloaded ${fileName} (no secrets detected).`,
    );
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files") || props.disabled) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files") || props.disabled) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types).includes("Files") || props.disabled) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const file = event.dataTransfer.files[0];
    await handleFileSelected(file);
  }

  function resetFilters() {
    setSearchQuery("");
    setMethodFilter("ALL");
    setStatusFilter("all");
    setResourceFilter("all");
    setHostFilter("all");
    setSortMode("timeline");
    setOnlySlowTtfb(false);
    setOnlyWithSecrets(false);
    setOnlyDuplicates(false);
    setPage(1);
  }

  const hiddenFileInput = (
    <input
      accept=".har,.har.gz,.json,.gz,application/json,application/gzip"
      aria-label="Upload HAR or HAR.GZ file"
      className="sr-only"
      disabled={props.disabled}
      onChange={(event) => void handleFileInputChange(event)}
      ref={fileInputRef}
      tabIndex={-1}
      type="file"
    />
  );

  // Empty state
  if (!hasRawText) {
    return (
      <TooltipProvider>
        <div
          className="relative flex h-full min-h-0 flex-col items-center justify-center overflow-y-auto bg-card p-5"
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={(event) => void handleDrop(event)}
        >
          {hiddenFileInput}
          <div className="w-full max-w-2xl space-y-4">
            <FileUploadZone
              className="min-h-48"
              description=".har or compressed .har.gz files up to 20 MB (Chrome, Firefox, Safari, Edge)"
              disabled={props.disabled}
              hint="Click to browse, or drag & drop a HAR capture anywhere here"
              icon={<FileJson aria-hidden="true" />}
              onClick={() => fileInputRef.current?.click()}
              title="Drop a HAR capture to inspect timings & redact secrets"
            />

            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button className="h-8" onClick={handleLoadSample} size="sm" type="button">
                <Sparkles aria-hidden="true" className="size-3.5" />
                Load Sample HAR
              </Button>
              <Button
                className="h-8"
                onClick={() => void handlePasteClipboard()}
                size="sm"
                type="button"
                variant="outline"
              >
                <ClipboardPaste aria-hidden="true" className="size-3.5" />
                Paste from Clipboard
              </Button>
              <Button
                aria-expanded={pasteModeOpen}
                className="h-8"
                onClick={() => setPasteModeOpen((v) => !v)}
                size="sm"
                type="button"
                variant="outline"
              >
                <FileCode2 aria-hidden="true" className="size-3.5" />
                {pasteModeOpen ? "Hide JSON Paste Box" : "Paste HAR JSON"}
              </Button>
            </div>

            {pasteModeOpen ? (
              <div className="space-y-2 rounded-xl border border-border bg-muted/25 p-3">
                <FieldLabel className="text-xs text-muted-foreground" htmlFor="har-paste-box">
                  Paste raw HAR 1.2 JSON
                </FieldLabel>
                <Textarea
                  className="min-h-32 font-mono text-xs"
                  id="har-paste-box"
                  onChange={(event) => setDraftJson(event.currentTarget.value)}
                  placeholder='{"log":{"version":"1.2","entries":[...]}}'
                  spellCheck={false}
                  value={draftJson}
                />
                <div className="flex items-center justify-end gap-2">
                  <Button
                    className="h-8"
                    onClick={() => {
                      setPasteModeOpen(false);
                      setDraftJson("");
                    }}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Cancel
                  </Button>
                  <Button
                    className="h-8"
                    disabled={!draftJson.trim()}
                    onClick={() => loadHarText(draftJson, "pasted-capture.har")}
                    size="sm"
                    type="button"
                  >
                    Analyze HAR JSON
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-center gap-2 rounded-lg border border-success/25 bg-success-soft/60 px-3.5 py-2 text-xs text-foreground">
              <Lock aria-hidden="true" className="size-3.5 shrink-0 text-success" />
              <span>
                <Strong className="text-xs">100% local in your browser.</Strong> Cookies, Bearer tokens, and payloads
                never leave your device.
              </span>
            </div>
          </div>
        </div>
      </TooltipProvider>
    );
  }

  // Parse error state with clear recovery controls
  if (!parsed || parseError) {
    return (
      <TooltipProvider>
        <div
          className="flex h-full min-h-0 flex-col items-center justify-center overflow-y-auto bg-card p-6"
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={(event) => void handleDrop(event)}
        >
          {hiddenFileInput}
          <div className="w-full max-w-xl space-y-4 rounded-xl border border-destructive/30 bg-destructive-soft/40 p-5">
            <div className="flex items-start gap-3">
              <AlertCircle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-destructive" />
              <div className="min-w-0 space-y-1">
                <Strong className="block text-sm text-foreground">Could not parse HAR capture</Strong>
                <p className="text-xs leading-relaxed text-destructive">
                  {parseError?.message ?? "Invalid HAR JSON format."}
                </p>
                {parseError?.recovery ? (
                  <Muted className="text-xs text-muted-foreground">{parseError.recovery}</Muted>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button className="h-8" onClick={() => fileInputRef.current?.click()} size="sm" type="button">
                <Upload aria-hidden="true" className="size-3.5" />
                Upload .har / .har.gz
              </Button>
              <Button className="h-8" onClick={handleLoadSample} size="sm" type="button" variant="outline">
                <Sparkles aria-hidden="true" className="size-3.5" />
                Load Sample HAR
              </Button>
              <Button className="h-8" onClick={handleClear} size="sm" type="button" variant="ghost">
                <Trash2 aria-hidden="true" className="size-3.5" />
                Clear Input
              </Button>
            </div>
          </div>
        </div>
      </TooltipProvider>
    );
  }

  const { summary } = parsed;
  const totalSecrets = sanitizeOutcome?.summary.totalFindings ?? 0;
  const hasDuplicates = parsed.entries.some((entry) => entry.method === "GET" && entry.isDuplicate);

  // Collect available methods
  const extraMethods = Array.from(
    new Set(
      parsed.entries.map((entry) => entry.method).filter((m) => !(BASE_METHODS as readonly string[]).includes(m)),
    ),
  ).sort();
  const methodPills = [...BASE_METHODS, ...extraMethods.slice(0, 3)];

  // Apply faceted filters
  const q = searchQuery.trim().toLowerCase();
  const filteredEntries = parsed.entries.filter((entry) => {
    if (methodFilter !== "ALL" && entry.method !== methodFilter) return false;
    if (statusFilter === "errors" && entry.status < 400) return false;
    if (statusFilter === "2xx" && entry.statusClass !== "2xx") return false;
    if (statusFilter === "3xx" && entry.statusClass !== "3xx") return false;
    if (resourceFilter !== "all" && entry.resourceType !== resourceFilter) return false;
    if (hostFilter !== "all" && entry.host !== hostFilter) return false;
    if (onlySlowTtfb && entry.timings.wait <= SLOW_TTFB_THRESHOLD_MS) return false;
    if (onlyWithSecrets && (findingsByEntry.get(entry.index)?.length ?? 0) === 0) return false;
    if (onlyDuplicates && !(entry.method === "GET" && entry.isDuplicate)) return false;

    if (!q) return true;
    return (
      entry.url.toLowerCase().includes(q) ||
      entry.host.toLowerCase().includes(q) ||
      entry.method.toLowerCase().includes(q) ||
      String(entry.status).includes(q) ||
      entry.mimeType.toLowerCase().includes(q) ||
      (entry.requestBody?.text.toLowerCase().includes(q) ?? false) ||
      (entry.responseBody?.decodedText?.toLowerCase().includes(q) ?? false) ||
      entry.requestHeaders.some((h) => h.name.toLowerCase().includes(q) || h.value.toLowerCase().includes(q)) ||
      entry.responseHeaders.some((h) => h.name.toLowerCase().includes(q) || h.value.toLowerCase().includes(q))
    );
  });

  const sortedEntries = [...filteredEntries].sort((a, b) => {
    if (sortMode === "slowest") return b.timings.total - a.timings.total || a.index - b.index;
    if (sortMode === "largest") return b.transferSize - a.transferSize || a.index - b.index;
    if (sortMode === "status") return b.status - a.status || a.index - b.index;
    return a.startOffsetMs - b.startOffsetMs || a.index - b.index;
  });

  const totalPages = Math.max(1, Math.ceil(sortedEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const visibleEntries = sortedEntries.slice(pageStart, pageStart + PAGE_SIZE);

  const selectedEntry =
    parsed.entries.find((entry) => entry.index === selectedEntryIndex) ?? sortedEntries[0] ?? parsed.entries[0] ?? null;

  const selectedFindings = selectedEntry ? (findingsByEntry.get(selectedEntry.index) ?? []) : [];
  const selectedSecretFields = new Set(selectedFindings.map((f) => f.field.toLowerCase()));

  const hasActiveFilters =
    Boolean(q) ||
    methodFilter !== "ALL" ||
    statusFilter !== "all" ||
    resourceFilter !== "all" ||
    hostFilter !== "all" ||
    onlySlowTtfb ||
    onlyWithSecrets ||
    onlyDuplicates;

  const curlSnippet = selectedEntry
    ? generateCurl(selectedEntry, { redactSecrets: maskReplaySecrets, sanitizerOptions })
    : "";
  const fetchSnippet = selectedEntry
    ? generateFetch(selectedEntry, { redactSecrets: maskReplaySecrets, sanitizerOptions })
    : "";

  function selectEntryAndReveal(entryIndex: number, tab?: DetailTab) {
    setSelectedEntryIndex(entryIndex);
    if (tab) setActiveTab(tab);
    const positionInSorted = sortedEntries.findIndex((e) => e.index === entryIndex);
    if (positionInSorted >= 0) {
      setPage(Math.floor(positionInSorted / PAGE_SIZE) + 1);
    }
  }

  return (
    <TooltipProvider>
      <div
        className="relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-card"
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={(event) => void handleDrop(event)}
      >
        {hiddenFileInput}

        {/* 1. Top Summary KPI Strip + Primary Actions */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/25 px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs">
                  <Globe aria-hidden="true" className="size-3.5 text-primary" />
                  <span className="text-muted-foreground">Requests</span>
                  <Strong className="font-mono text-xs tabular-nums">
                    {hasActiveFilters ? `${sortedEntries.length}/${summary.totalRequests}` : summary.totalRequests}
                  </Strong>
                </div>
              </TooltipTrigger>
              <TooltipContent>
                {summary.domains.length} {summary.domains.length === 1 ? "host" : "hosts"} · Capture span{" "}
                {formatDuration(summary.captureSpanMs)} · {summary.creator}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    summary.failedRequests > 0
                      ? statusFilter === "errors"
                        ? "border-destructive bg-destructive text-destructive-foreground"
                        : "border-destructive/35 bg-destructive-soft text-destructive hover:bg-destructive/15"
                      : "border-border bg-card text-muted-foreground"
                  }`}
                  onClick={() => {
                    setStatusFilter((curr) => (curr === "errors" ? "all" : "errors"));
                    setPage(1);
                  }}
                  type="button"
                >
                  <AlertTriangle aria-hidden="true" className="size-3.5" />
                  <span>Errors</span>
                  <Strong className="font-mono text-xs tabular-nums text-current">{summary.failedRequests}</Strong>
                </button>
              </TooltipTrigger>
              <TooltipContent>Click to filter HTTP 4xx and 5xx failed requests</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <div className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs">
                  <HardDrive aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span className="text-muted-foreground">Transfer</span>
                  <Strong className="font-mono text-xs tabular-nums">{formatBytes(summary.totalTransferBytes)}</Strong>
                </div>
              </TooltipTrigger>
              <TooltipContent>Uncompressed payload total: {formatBytes(summary.totalUncompressedBytes)}</TooltipContent>
            </Tooltip>

            {summary.slowestRequest ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs transition-colors hover:border-primary/40 hover:bg-accent outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => {
                      resetFilters();
                      selectEntryAndReveal(summary.slowestRequest!.entryIndex, "overview");
                    }}
                    type="button"
                  >
                    <Clock aria-hidden="true" className="size-3.5 text-warning" />
                    <span className="text-muted-foreground">Slowest</span>
                    <Strong className="font-mono text-xs tabular-nums">
                      {formatDuration(summary.slowestRequest.totalMs)}
                    </Strong>
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs break-all">
                  Jump to slowest: {summary.slowestRequest.method} {summary.slowestRequest.url} (TTFB{" "}
                  {formatDuration(summary.slowestRequest.ttfbMs)})
                </TooltipContent>
              </Tooltip>
            ) : null}

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    totalSecrets > 0
                      ? "border-warning/45 bg-warning-soft text-warning hover:bg-warning/20"
                      : "border-success/35 bg-success-soft text-success hover:bg-success/15"
                  }`}
                  onClick={() => setActiveTab("sanitizer")}
                  type="button"
                >
                  {totalSecrets > 0 ? (
                    <ShieldAlert aria-hidden="true" className="size-3.5" />
                  ) : (
                    <ShieldCheck aria-hidden="true" className="size-3.5" />
                  )}
                  <span className="tabular-nums">
                    {totalSecrets} {totalSecrets === 1 ? "Secret" : "Secrets"}
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {totalSecrets > 0
                  ? `Open Sanitizer & Audit tab to review ${totalSecrets} detected secrets across ${sanitizeOutcome?.summary.affectedEntries ?? 0} requests.`
                  : "Zero secrets detected under current sanitizer rules."}
              </TooltipContent>
            </Tooltip>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 max-md:w-full max-md:flex-wrap">
            <Button
              className="h-8"
              disabled={props.disabled}
              onClick={() => fileInputRef.current?.click()}
              size="sm"
              type="button"
              variant="outline"
            >
              <Upload aria-hidden="true" className="size-3.5" />
              Replace
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Clear HAR capture"
                  className="size-8"
                  onClick={handleClear}
                  size="icon-sm"
                  type="button"
                  variant="outline"
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Clear current HAR capture</TooltipContent>
            </Tooltip>
            <Button className="h-8" onClick={handleDownloadSanitized} size="sm" type="button">
              <Download aria-hidden="true" className="size-3.5" />
              Download Sanitized .har
            </Button>
          </div>
        </div>

        {/* 2. Faceted Filter Bar */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-card px-3 py-2">
          <div className="relative min-w-[180px] flex-1 max-w-[260px] max-md:basis-full max-md:max-w-none">
            <Input
              aria-label="Filter requests by URL, host, header, or body"
              className="h-8 pr-7 text-xs"
              id={searchInputId}
              leadingIcon={<Search aria-hidden="true" className="size-3.5" />}
              onChange={(event) => {
                setSearchQuery(event.currentTarget.value);
                setPage(1);
              }}
              placeholder="Search URL, headers, body…"
              size="sm"
              value={searchQuery}
            />
            {searchQuery ? (
              <Button
                aria-label="Clear search"
                className="absolute top-1/2 right-1 size-6 -translate-y-1/2"
                onClick={() => {
                  setSearchQuery("");
                  setPage(1);
                }}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" className="size-3" />
              </Button>
            ) : null}
          </div>

          {/* Method pills */}
          <div
            aria-label="Filter by HTTP method"
            className="flex flex-wrap items-center gap-0.5 rounded-lg bg-muted p-0.5"
            role="group"
          >
            {methodPills.map((m) => (
              <button
                key={m}
                aria-pressed={methodFilter === m}
                className={`h-7 rounded-md px-2 font-mono text-[11px] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  methodFilter === m
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => {
                  setMethodFilter(m);
                  setPage(1);
                }}
                type="button"
              >
                {m === "ALL" ? "All" : m}
              </button>
            ))}
          </div>

          {/* Status pills */}
          <div
            aria-label="Filter by status class"
            className="flex flex-wrap items-center gap-0.5 rounded-lg bg-muted p-0.5"
            role="group"
          >
            {(
              [
                { value: "all", label: "All" },
                { value: "errors", label: "4xx/5xx" },
                { value: "2xx", label: "2xx" },
                { value: "3xx", label: "3xx" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                aria-pressed={statusFilter === opt.value}
                className={`h-7 rounded-md px-2 text-[11px] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  statusFilter === opt.value
                    ? opt.value === "errors"
                      ? "bg-destructive text-destructive-foreground shadow-xs"
                      : "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => {
                  setStatusFilter(opt.value);
                  setPage(1);
                }}
                type="button"
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Resource type select */}
          <Select
            onValueChange={(value) => {
              setResourceFilter(value as "all" | ResourceType);
              setPage(1);
            }}
            size="sm"
            value={resourceFilter}
          >
            <SelectTrigger aria-label="Filter by resource type" className="h-8 w-[114px]" size="sm">
              <SelectValue placeholder="All types" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {(Object.keys(RESOURCE_TYPE_LABELS) as ResourceType[]).map((type) => (
                <SelectItem key={type} value={type}>
                  {RESOURCE_TYPE_LABELS[type]} ({summary.resourceCounts[type]})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Host select */}
          <Select
            onValueChange={(value) => {
              setHostFilter(value);
              setPage(1);
            }}
            size="sm"
            value={hostFilter}
          >
            <SelectTrigger aria-label="Filter by host" className="h-8 w-[148px]" size="sm">
              <SelectValue placeholder="All hosts" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All hosts ({summary.domains.length})</SelectItem>
              {summary.domains.map((domain) => (
                <SelectItem key={domain.host} value={domain.host}>
                  {domain.host} ({domain.count})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Sort select */}
          <Select
            onValueChange={(value) => {
              setSortMode(value as SortMode);
              setPage(1);
            }}
            size="sm"
            value={sortMode}
          >
            <SelectTrigger aria-label="Sort requests" className="h-8 w-[114px]" size="sm">
              <SelectValue placeholder="Timeline" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="timeline">Timeline</SelectItem>
              <SelectItem value="slowest">Slowest</SelectItem>
              <SelectItem value="largest">Largest</SelectItem>
              <SelectItem value="status">Status</SelectItem>
            </SelectContent>
          </Select>

          {/* Quick Diagnostic filter buttons */}
          <Button
            aria-pressed={onlySlowTtfb}
            className="h-8"
            onClick={() => {
              setOnlySlowTtfb((v) => !v);
              setPage(1);
            }}
            size="sm"
            type="button"
            variant={onlySlowTtfb ? "default" : "outline"}
          >
            <Clock aria-hidden="true" className="size-3" />
            Slow TTFB
          </Button>

          <Button
            aria-pressed={onlyWithSecrets}
            className="h-8"
            onClick={() => {
              setOnlyWithSecrets((v) => !v);
              setPage(1);
            }}
            size="sm"
            type="button"
            variant={onlyWithSecrets ? "default" : "outline"}
          >
            <ShieldAlert aria-hidden="true" className="size-3" />
            Has Secrets
          </Button>

          {hasDuplicates ? (
            <Button
              aria-pressed={onlyDuplicates}
              className="h-8"
              onClick={() => {
                setOnlyDuplicates((v) => !v);
                setPage(1);
              }}
              size="sm"
              type="button"
              variant={onlyDuplicates ? "default" : "outline"}
            >
              Duplicates
            </Button>
          ) : null}

          {hasActiveFilters ? (
            <Button className="h-8" onClick={resetFilters} size="sm" type="button" variant="ghost">
              <RotateCcw aria-hidden="true" className="size-3" />
              Reset
            </Button>
          ) : null}
        </div>

        {/* 3. Resizable 2-Pane Split View: Request Table + Detail Inspector */}
        <SplitStack
          className="min-h-0 flex-1 max-md:min-h-[420px]"
          defaultSize={52}
          maxSize={72}
          minSize={34}
          presentation
        >
          {/* LEFT PANE: Request Table & Timing Waterfall */}
          <div className="flex h-full min-h-0 min-w-0 flex-col bg-card">
            <div className="min-h-0 flex-1 overflow-y-auto max-md:min-h-[320px] max-md:overflow-x-auto md:overflow-x-hidden">
              {visibleEntries.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
                  <Filter aria-hidden="true" className="size-6 text-muted-foreground" />
                  <Strong className="text-sm">No requests match your current filters</Strong>
                  <Muted className="text-xs text-muted-foreground">
                    Try clearing the search query or relaxing status, method, or diagnostic filters.
                  </Muted>
                  <Button className="mt-1 h-8" onClick={resetFilters} size="sm" type="button" variant="outline">
                    Reset filters
                  </Button>
                </div>
              ) : (
                <table className="w-full table-fixed border-collapse text-left text-xs max-md:min-w-[620px]">
                  <thead className="sticky top-0 z-10 border-b border-border bg-muted/85 backdrop-blur-xs">
                    <tr className="font-caption text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <th className="w-9 px-2 py-2 text-right">#</th>
                      <th className="w-[62px] px-1.5 py-2">Method</th>
                      <th className="w-[54px] px-1.5 py-2">Status</th>
                      <th className="px-2 py-2">Request</th>
                      <th className="w-[62px] px-1.5 py-2 text-right">Size</th>
                      <th className="w-[62px] px-1.5 py-2 text-right">Time</th>
                      <th className="w-[104px] px-2 py-2">Waterfall</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {visibleEntries.map((entry) => {
                      const isSelected = selectedEntry?.index === entry.index;
                      const entrySecretCount = findingsByEntry.get(entry.index)?.length ?? 0;
                      const hasSlowTtfb = entry.timings.wait > SLOW_TTFB_THRESHOLD_MS;
                      const isError = entry.status >= 400;

                      return (
                        <tr
                          key={entry.id}
                          aria-selected={isSelected}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? "bg-accent/90"
                              : isError
                                ? "bg-destructive-soft/25 hover:bg-destructive-soft/45"
                                : "hover:bg-muted/45"
                          }`}
                          onClick={() => setSelectedEntryIndex(entry.index)}
                        >
                          <td className="px-2 py-2 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                            {entry.index + 1}
                          </td>
                          <td className="px-1.5 py-2">
                            <span
                              className={`inline-flex w-full items-center justify-center rounded border px-1 py-0.5 font-mono text-[10px] font-bold ${methodBadgeClass(entry.method)}`}
                            >
                              {entry.method}
                            </span>
                          </td>
                          <td className="px-1.5 py-2">
                            <span
                              className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${statusBadgeClass(entry.status)}`}
                            >
                              {entry.status || "ERR"}
                            </span>
                          </td>
                          <td className="min-w-0 px-2 py-1.5">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <button
                                className="min-w-0 flex-1 truncate text-left font-mono text-[11px] font-medium text-foreground outline-none focus-visible:underline"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSelectedEntryIndex(entry.index);
                                }}
                                type="button"
                              >
                                {entry.pathname}
                              </button>
                              {entrySecretCount > 0 ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-warning/40 bg-warning-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-warning">
                                      <ShieldAlert aria-hidden="true" className="size-2.5" />
                                      {entrySecretCount}
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    {entrySecretCount} {entrySecretCount === 1 ? "secret" : "secrets"} detected on this
                                    request
                                  </TooltipContent>
                                </Tooltip>
                              ) : null}
                              {hasSlowTtfb ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className="inline-flex shrink-0 items-center rounded-full border border-warning/40 bg-warning-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-warning">
                                      TTFB
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    Slow TTFB: {formatDuration(entry.timings.wait)} (&gt;{SLOW_TTFB_THRESHOLD_MS} ms)
                                  </TooltipContent>
                                </Tooltip>
                              ) : null}
                            </div>
                            <div className="flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
                              <span className="truncate">{entry.host}</span>
                              <span>·</span>
                              <span className="shrink-0 uppercase">{RESOURCE_TYPE_LABELS[entry.resourceType]}</span>
                              {entry.isDuplicate && entry.method === "GET" ? (
                                <span className="shrink-0 font-semibold text-primary">×{entry.duplicateCount}</span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-1.5 py-2 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                            {formatBytes(entry.transferSize)}
                          </td>
                          <td
                            className={`px-1.5 py-2 text-right font-mono text-[11px] tabular-nums ${
                              hasSlowTtfb ? "font-semibold text-warning" : "text-foreground"
                            }`}
                          >
                            {formatDuration(entry.timings.total)}
                          </td>
                          <td className="px-2 py-2">
                            <WaterfallBar
                              captureSpanMs={summary.captureSpanMs}
                              startOffsetMs={entry.startOffsetMs}
                              timings={entry.timings}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Table footer: Waterfall Legend + Pagination */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/25 px-3 py-1.5 text-[11px] text-muted-foreground">
              <div className="flex flex-wrap items-center gap-2.5">
                {TIMING_PHASES.slice(1).map((phase) => (
                  <span key={phase.key} className="inline-flex items-center gap-1">
                    <span className={`size-2 rounded-full ${phase.colorClass}`} />
                    <span>
                      {phase.key === "tcpConnect"
                        ? "TCP"
                        : phase.key === "wait"
                          ? "TTFB"
                          : phase.key === "receive"
                            ? "DL"
                            : phase.label.split(" ")[0]}
                    </span>
                  </span>
                ))}
              </div>
              {totalPages > 1 ? (
                <div className="flex items-center gap-1.5">
                  <span className="font-mono tabular-nums">
                    {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, sortedEntries.length)} of {sortedEntries.length}
                  </span>
                  <Button
                    aria-label="Previous page"
                    className="size-7"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    size="icon-xs"
                    type="button"
                    variant="outline"
                  >
                    <ChevronLeft aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Button
                    aria-label="Next page"
                    className="size-7"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    size="icon-xs"
                    type="button"
                    variant="outline"
                  >
                    <ChevronRight aria-hidden="true" className="size-3.5" />
                  </Button>
                </div>
              ) : (
                <span className="font-mono tabular-nums">
                  {sortedEntries.length} {sortedEntries.length === 1 ? "request" : "requests"}
                </span>
              )}
            </div>
          </div>

          {/* RIGHT PANE: Detail Inspector & Sanitizer Audit */}
          <div className="flex h-full min-h-0 min-w-0 flex-col bg-card">
            {selectedEntry ? (
              <>
                {/* Selected Request Header */}
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${methodBadgeClass(selectedEntry.method)}`}
                    >
                      {selectedEntry.method}
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${statusBadgeClass(selectedEntry.status)}`}
                    >
                      {selectedEntry.status} {selectedEntry.statusText}
                    </span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="min-w-0 truncate font-mono text-xs text-foreground">{selectedEntry.url}</span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-md break-all font-mono text-[11px]">
                        {selectedEntry.url}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <CopyButton content={selectedEntry.url} iconOnly label="Copy request URL" />
                </div>

                {/* Inspector Tabs */}
                <Tabs
                  className="flex min-h-0 flex-1 flex-col gap-0"
                  onValueChange={(value) => setActiveTab(value as DetailTab)}
                  value={activeTab}
                >
                  <div className="shrink-0 overflow-x-auto border-b border-border px-2">
                    <TabsList className="w-full justify-start border-b-0" variant="line">
                      <TabsTrigger className="flex-none px-2.5 py-2 text-xs" value="overview">
                        Overview &amp; Timings
                      </TabsTrigger>
                      <TabsTrigger className="flex-none px-2.5 py-2 text-xs" value="headers">
                        Headers
                      </TabsTrigger>
                      <TabsTrigger className="flex-none px-2.5 py-2 text-xs" value="payload">
                        Payload
                      </TabsTrigger>
                      <TabsTrigger className="flex-none px-2.5 py-2 text-xs" value="response">
                        Response
                      </TabsTrigger>
                      <TabsTrigger className="flex-none px-2.5 py-2 text-xs" value="replay">
                        cURL / Fetch
                      </TabsTrigger>
                      <TabsTrigger className="flex-none px-2.5 py-2 text-xs" value="sanitizer">
                        <span>Sanitizer &amp; Audit</span>
                        <span
                          className={`ml-1 inline-flex items-center rounded-full px-1.5 py-0 font-mono text-[10px] font-bold ${
                            totalSecrets > 0 ? "bg-warning-soft text-warning" : "bg-success-soft text-success"
                          }`}
                        >
                          {totalSecrets}
                        </span>
                      </TabsTrigger>
                    </TabsList>
                  </div>

                  {/* TAB 1: Overview & Timings */}
                  <TabsContent className="min-h-0 flex-1 overflow-y-auto p-3.5 space-y-4" value="overview">
                    {/* Plain-language outcome card */}
                    <div className="rounded-lg border border-border bg-muted/25 p-3 space-y-1.5">
                      <Strong className="block text-xs text-foreground">{plainStatusSummary(selectedEntry)}</Strong>
                      <Caption className="block text-muted-foreground">
                        Started at +{formatDuration(selectedEntry.startOffsetMs)} from capture start ·{" "}
                        {selectedEntry.httpVersion} · {selectedEntry.mimeType || "unknown MIME"}
                        {selectedEntry.contentEncoding
                          ? ` · compressed (${selectedEntry.contentEncoding})`
                          : " · uncompressed"}
                      </Caption>
                    </div>

                    {/* Diagnostics & secret alerts for this entry */}
                    {selectedEntry.diagnostics.length > 0 || selectedFindings.length > 0 ? (
                      <div className="space-y-1.5">
                        <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">
                          Diagnostics &amp; Security Findings
                        </Caption>
                        <div className="space-y-1.5">
                          {selectedFindings.length > 0 ? (
                            <div className="flex items-start justify-between gap-2 rounded-lg border border-warning/35 bg-warning-soft/70 px-3 py-2 text-xs">
                              <div className="flex items-start gap-2">
                                <ShieldAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
                                <div>
                                  <Strong className="text-xs text-foreground">
                                    {selectedFindings.length}{" "}
                                    {selectedFindings.length === 1 ? "secret detected" : "secrets detected"} on this
                                    request
                                  </Strong>
                                  <p className="text-[11px] text-muted-foreground">
                                    Fields: {selectedFindings.map((f) => f.field).join(", ")}
                                  </p>
                                </div>
                              </div>
                              <Button
                                className="h-7 shrink-0"
                                onClick={() => setActiveTab("sanitizer")}
                                size="xs"
                                type="button"
                                variant="outline"
                              >
                                Audit
                              </Button>
                            </div>
                          ) : null}

                          {selectedEntry.diagnostics.map((flag, idx) => (
                            <div
                              key={`${flag.kind}-${idx}`}
                              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                                flag.severity === "error"
                                  ? "border-destructive/30 bg-destructive-soft/60"
                                  : flag.severity === "warning"
                                    ? "border-warning/35 bg-warning-soft/50"
                                    : "border-primary/25 bg-accent/60"
                              }`}
                            >
                              <AlertTriangle
                                aria-hidden="true"
                                className={`mt-0.5 size-3.5 shrink-0 ${
                                  flag.severity === "error"
                                    ? "text-destructive"
                                    : flag.severity === "warning"
                                      ? "text-warning"
                                      : "text-primary"
                                }`}
                              />
                              <div className="min-w-0">
                                <Strong className="block text-xs text-foreground">{flag.label}</Strong>
                                <span className="text-[11px] text-muted-foreground">{flag.detail}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {/* Timing Breakdown */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">
                          Timing Phase Breakdown
                        </Caption>
                        <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                          Total: {formatDuration(selectedEntry.timings.total)}
                        </span>
                      </div>
                      <div className="space-y-2 rounded-lg border border-border bg-card p-3">
                        {TIMING_PHASES.map((phase) => {
                          const ms = selectedEntry.timings[phase.key];
                          const pct =
                            selectedEntry.timings.total > 0
                              ? Math.min(100, (ms / selectedEntry.timings.total) * 100)
                              : 0;
                          const isSlowWait = phase.key === "wait" && ms > SLOW_TTFB_THRESHOLD_MS;
                          return (
                            <div
                              key={phase.key}
                              className="grid grid-cols-[126px_minmax(0,1fr)_68px] items-center gap-2 text-xs max-md:grid-cols-[108px_minmax(0,1fr)_60px]"
                            >
                              <span className="flex items-center gap-1.5 text-muted-foreground">
                                <span
                                  className={`size-2 shrink-0 rounded-full ${isSlowWait ? "bg-warning" : phase.colorClass}`}
                                />
                                <span className="truncate">{phase.label}</span>
                              </span>
                              <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                                <div
                                  className={`h-full rounded-full ${isSlowWait ? "bg-warning" : phase.colorClass}`}
                                  style={{ width: ms > 0 ? `${Math.max(2, pct)}%` : "0%" }}
                                />
                              </div>
                              <span
                                className={`text-right font-mono text-[11px] tabular-nums ${
                                  isSlowWait ? "font-semibold text-warning" : "text-foreground"
                                }`}
                              >
                                {formatDuration(ms)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Metadata Facts Grid */}
                    <div className="space-y-1.5">
                      <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">
                        Connection &amp; Payload Metadata
                      </Caption>
                      <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-card p-3 text-xs md:grid-cols-2">
                        <div>
                          <Caption className="block text-muted-foreground">Host</Caption>
                          <InlineCode className="text-[11px]">{selectedEntry.host}</InlineCode>
                        </div>
                        <div>
                          <Caption className="block text-muted-foreground">Server IP</Caption>
                          <InlineCode className="text-[11px]">
                            {selectedEntry.serverIPAddress || "Not recorded"}
                          </InlineCode>
                        </div>
                        <div>
                          <Caption className="block text-muted-foreground">Transfer Size</Caption>
                          <span className="font-mono text-xs">{formatBytes(selectedEntry.transferSize)}</span>
                        </div>
                        <div>
                          <Caption className="block text-muted-foreground">Body Size (Uncompressed)</Caption>
                          <span className="font-mono text-xs">{formatBytes(selectedEntry.responseBodySize)}</span>
                        </div>
                        <div>
                          <Caption className="block text-muted-foreground">Request Body</Caption>
                          <span className="font-mono text-xs">{formatBytes(selectedEntry.requestBodySize)}</span>
                        </div>
                        <div>
                          <Caption className="block text-muted-foreground">Started Timestamp</Caption>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {selectedEntry.startedDateTime || "—"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </TabsContent>

                  {/* TAB 2: Headers, Query & Cookies */}
                  <TabsContent className="min-h-0 flex-1 overflow-y-auto p-3.5 space-y-4" value="headers">
                    <KeyValueSection
                      emptyLabel="No query string parameters on this URL."
                      items={selectedEntry.queryString}
                      secretFieldNames={selectedSecretFields}
                      title="Query Parameters"
                    />
                    <KeyValueSection
                      emptyLabel="No request headers recorded."
                      items={selectedEntry.requestHeaders}
                      secretFieldNames={selectedSecretFields}
                      title="Request Headers"
                    />
                    <KeyValueSection
                      emptyLabel="No response headers recorded."
                      items={selectedEntry.responseHeaders}
                      secretFieldNames={selectedSecretFields}
                      title="Response Headers"
                    />
                    {selectedEntry.requestCookies.length > 0 || selectedEntry.responseCookies.length > 0 ? (
                      <KeyValueSection
                        emptyLabel="No cookies."
                        items={[
                          ...selectedEntry.requestCookies.map((c) => ({ name: `req:${c.name}`, value: c.value })),
                          ...selectedEntry.responseCookies.map((c) => ({ name: `res:${c.name}`, value: c.value })),
                        ]}
                        secretFieldNames={
                          new Set(
                            selectedFindings
                              .filter((f) => f.location === "cookie")
                              .map((f) =>
                                f.field
                                  .toLowerCase()
                                  .replace(/^request\.cookie:/, "req:")
                                  .replace(/^response\.cookie:/, "res:"),
                              ),
                          )
                        }
                        title="Cookies"
                      />
                    ) : null}
                  </TabsContent>

                  {/* TAB 3: Request Payload */}
                  <TabsContent className="min-h-0 flex-1 overflow-y-auto p-3.5 space-y-3" value="payload">
                    {!selectedEntry.requestBody ? (
                      <Muted className="rounded-lg border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
                        This {selectedEntry.method} request did not include a request body payload.
                      </Muted>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <InlineCode className="text-[11px]">{selectedEntry.requestBody.mimeType}</InlineCode>
                            <Caption className="font-mono text-muted-foreground">
                              {formatBytes(selectedEntry.requestBodySize)}
                            </Caption>
                          </div>
                          {selectedEntry.requestBody.text ? (
                            <CopyButton content={selectedEntry.requestBody.text} label="Copy payload" />
                          ) : null}
                        </div>

                        {selectedEntry.requestBody.params.length > 0 ? (
                          <KeyValueSection
                            emptyLabel="No form parameters."
                            items={selectedEntry.requestBody.params}
                            secretFieldNames={selectedSecretFields}
                            title="Form Parameters"
                          />
                        ) : null}

                        {selectedEntry.requestBody.text
                          ? (() => {
                              const preview = formatCodePreview(
                                selectedEntry.requestBody.text,
                                selectedEntry.requestBody.mimeType,
                                true,
                              );
                              return (
                                <div className="space-y-1.5">
                                  {preview.truncated ? (
                                    <Caption className="text-warning">
                                      Showing first {formatBytes(MAX_BODY_PREVIEW_CHARS)} — Copy exports the full
                                      payload.
                                    </Caption>
                                  ) : null}
                                  <CodeBlock className="max-h-[420px] overflow-auto rounded-lg border border-border bg-muted/25 p-3 font-mono text-code whitespace-pre-wrap break-words">
                                    {preview.language === "text" ? (
                                      preview.code
                                    ) : (
                                      <SyntaxHighlight code={preview.code} language={preview.language} />
                                    )}
                                  </CodeBlock>
                                </div>
                              );
                            })()
                          : null}
                      </>
                    )}
                  </TabsContent>

                  {/* TAB 4: Response Body */}
                  <TabsContent className="min-h-0 flex-1 overflow-y-auto p-3.5 space-y-3" value="response">
                    {!selectedEntry.responseBody ||
                    (!selectedEntry.responseBody.text && !selectedEntry.responseBody.decodedText) ? (
                      <Muted className="rounded-lg border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
                        No response content was captured for this request. (In DevTools, choose &ldquo;Save all as HAR
                        with content&rdquo; to include bodies.)
                      </Muted>
                    ) : selectedEntry.responseBody.isBinary ? (
                      <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <InlineCode className="text-[11px]">{selectedEntry.responseBody.mimeType}</InlineCode>
                            <Caption className="font-mono text-muted-foreground">
                              {formatBytes(selectedEntry.responseBody.size)}
                            </Caption>
                            {selectedEntry.responseBody.isBase64 ? <Badge variant="tag">base64</Badge> : null}
                          </div>
                        </div>
                        {selectedEntry.responseBody.isBase64 &&
                        selectedEntry.responseBody.mimeType.startsWith("image/") ? (
                          <div className="flex justify-center rounded-md border border-border bg-card p-4">
                            <img
                              alt={`Response preview for ${selectedEntry.pathname}`}
                              className="max-h-56 max-w-full object-contain"
                              src={`data:${selectedEntry.responseBody.mimeType};base64,${selectedEntry.responseBody.text}`}
                            />
                          </div>
                        ) : (
                          <Muted className="text-xs text-muted-foreground">
                            Binary response content ({selectedEntry.responseBody.mimeType}) cannot be displayed as
                            highlighted text.
                          </Muted>
                        )}
                      </div>
                    ) : (
                      (() => {
                        const rawText = selectedEntry.responseBody.decodedText ?? selectedEntry.responseBody.text;
                        const preview = formatCodePreview(
                          rawText,
                          selectedEntry.responseBody.mimeType,
                          prettyResponseJson,
                        );
                        return (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <InlineCode className="text-[11px]">{selectedEntry.responseBody.mimeType}</InlineCode>
                                <Caption className="font-mono text-muted-foreground">
                                  {formatBytes(selectedEntry.responseBody.size)}
                                </Caption>
                                {selectedEntry.responseBody.isBase64 ? (
                                  <Badge variant="tag">Decoded from Base64</Badge>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-1.5">
                                {preview.language === "json" ? (
                                  <Button
                                    className="h-7"
                                    onClick={() => setPrettyResponseJson((v) => !v)}
                                    size="xs"
                                    type="button"
                                    variant="outline"
                                  >
                                    {prettyResponseJson ? "Raw" : "Pretty JSON"}
                                  </Button>
                                ) : null}
                                <CopyButton content={rawText} label="Copy body" />
                              </div>
                            </div>

                            {preview.truncated ? (
                              <Caption className="text-warning">
                                Preview truncated at {formatBytes(MAX_BODY_PREVIEW_CHARS)} for responsiveness — Copy
                                exports the complete response.
                              </Caption>
                            ) : null}

                            <CodeBlock className="max-h-[420px] overflow-auto rounded-lg border border-border bg-muted/25 p-3 font-mono text-code whitespace-pre-wrap break-words">
                              {preview.language === "text" ? (
                                preview.code
                              ) : (
                                <SyntaxHighlight code={preview.code} language={preview.language} />
                              )}
                            </CodeBlock>
                          </>
                        );
                      })()
                    )}
                  </TabsContent>

                  {/* TAB 5: cURL / Fetch Replay */}
                  <TabsContent className="min-h-0 flex-1 overflow-y-auto p-3.5 space-y-4" value="replay">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2.5">
                      <div className="min-w-0">
                        <Strong className="block text-xs text-foreground">Mask secrets in snippets</Strong>
                        <Caption className="text-muted-foreground">
                          Replaces auth headers, cookies, query keys, and body tokens with [REDACTED] before copying.
                        </Caption>
                      </div>
                      <Switch
                        aria-label="Mask secrets in cURL and fetch snippets"
                        checked={maskReplaySecrets}
                        onCheckedChange={setMaskReplaySecrets}
                        size="sm"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Caption className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wide text-muted-foreground">
                          <Terminal aria-hidden="true" className="size-3.5" />
                          cURL Command
                        </Caption>
                        <CopyButton content={curlSnippet} label="Copy cURL" />
                      </div>
                      <CodeBlock className="max-h-56 overflow-auto rounded-lg border border-border bg-muted/25 p-3 font-mono text-code whitespace-pre-wrap break-all">
                        <SyntaxHighlight code={curlSnippet} language="bash" />
                      </CodeBlock>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Caption className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wide text-muted-foreground">
                          <FileCode2 aria-hidden="true" className="size-3.5" />
                          JavaScript fetch()
                        </Caption>
                        <CopyButton content={fetchSnippet} label="Copy fetch()" />
                      </div>
                      <CodeBlock className="max-h-64 overflow-auto rounded-lg border border-border bg-muted/25 p-3 font-mono text-code whitespace-pre-wrap break-all">
                        <SyntaxHighlight code={fetchSnippet} language="javascript" />
                      </CodeBlock>
                    </div>
                  </TabsContent>

                  {/* TAB 6: Sanitizer & Audit */}
                  <TabsContent className="min-h-0 flex-1 overflow-y-auto p-3.5 space-y-4" value="sanitizer">
                    {/* Audit verdict banner + one-click export */}
                    <div
                      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 ${
                        totalSecrets > 0
                          ? "border-warning/40 bg-warning-soft/60"
                          : "border-success/35 bg-success-soft/60"
                      }`}
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        {totalSecrets > 0 ? (
                          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                        ) : (
                          <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                        )}
                        <div className="min-w-0">
                          <Strong className="block text-xs text-foreground">
                            {totalSecrets > 0
                              ? `${totalSecrets} ${totalSecrets === 1 ? "secret" : "secrets"} will be redacted across ${sanitizeOutcome?.summary.affectedEntries ?? 0} ${sanitizeOutcome?.summary.affectedEntries === 1 ? "request" : "requests"}`
                              : "No secrets matched the active rules"}
                          </Strong>
                          <Caption className="block text-muted-foreground">
                            Review each detected item below before exporting a sanitized .har file for bug reports or
                            support tickets.
                          </Caption>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 max-md:flex-wrap">
                        {sanitizeOutcome ? (
                          <CopyButton
                            content={JSON.stringify(sanitizeOutcome.sanitizedHar, null, 2)}
                            label="Copy JSON"
                          />
                        ) : null}
                        <Button className="h-8" onClick={handleDownloadSanitized} size="sm" type="button">
                          <Download aria-hidden="true" className="size-3.5" />
                          Download Sanitized .har
                        </Button>
                      </div>
                    </div>

                    {/* Rule toggles */}
                    <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
                      <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">
                        Redaction Rules
                      </Caption>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {(
                          [
                            {
                              key: "stripAuthHeaders",
                              label: "Strip Auth Headers",
                              help: "Authorization, X-Api-Key, X-Auth-Token, CSRF",
                            },
                            {
                              key: "stripCookies",
                              label: "Strip Cookies",
                              help: "Cookie, Set-Cookie headers & HAR cookie arrays",
                            },
                            {
                              key: "maskQuerySecrets",
                              label: "Mask Query Secrets",
                              help: "api_key, token, secret, password, code, sig",
                            },
                            {
                              key: "scrubBodySecrets",
                              label: "Scrub Body Secrets",
                              help: "JWTs, Bearer, sk-*, ghp_*, AKIA*, password fields",
                            },
                            {
                              key: "maskEmails",
                              label: "Mask Email Addresses",
                              help: "Also redact email strings inside bodies",
                            },
                          ] as const
                        ).map((rule) => (
                          <label
                            key={rule.key}
                            className="flex items-start justify-between gap-2 rounded-md border border-border/70 bg-muted/20 px-2.5 py-2"
                          >
                            <span className="min-w-0">
                              <span className="block text-xs font-semibold text-foreground">{rule.label}</span>
                              <span className="block text-[11px] text-muted-foreground">{rule.help}</span>
                            </span>
                            <Switch
                              checked={sanitizerOptions[rule.key]}
                              onCheckedChange={(checked) =>
                                setSanitizerOptions((prev) => ({ ...prev, [rule.key]: checked }))
                              }
                              size="sm"
                            />
                          </label>
                        ))}
                      </div>

                      <div className="space-y-1 pt-1">
                        <FieldLabel className="text-[11px] text-muted-foreground" htmlFor={customHeadersId}>
                          Custom Header Names (comma-separated)
                        </FieldLabel>
                        <Input
                          className="h-8 font-mono text-xs"
                          id={customHeadersId}
                          onChange={(event) =>
                            setSanitizerOptions((prev) => ({
                              ...prev,
                              customHeaderNames: event.currentTarget.value,
                            }))
                          }
                          placeholder="e.g. X-Internal-Token, X-Org-Secret"
                          size="sm"
                          value={sanitizerOptions.customHeaderNames}
                        />
                      </div>
                    </div>

                    {/* Findings audit table */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">
                          Detected Secrets Audit ({totalSecrets})
                        </Caption>
                        {sanitizeOutcome ? (
                          <div className="flex flex-wrap items-center gap-1">
                            {(Object.keys(LOCATION_LABELS) as SecretLocation[]).map((loc) => {
                              const count = sanitizeOutcome.summary.byLocation[loc];
                              if (count === 0) return null;
                              return (
                                <Badge key={loc} variant="tag">
                                  {LOCATION_LABELS[loc]}: {count}
                                </Badge>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>

                      {!sanitizeOutcome || sanitizeOutcome.findings.length === 0 ? (
                        <Muted className="rounded-lg border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
                          No secrets detected with the currently enabled rules.
                        </Muted>
                      ) : (
                        <div className="overflow-x-auto rounded-lg border border-border bg-card">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="w-12">#</TableHead>
                                <TableHead className="w-28">Location</TableHead>
                                <TableHead>Field</TableHead>
                                <TableHead className="w-32">Masked Preview</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {sanitizeOutcome.findings.map((finding) => (
                                <TableRow
                                  key={finding.id}
                                  className="cursor-pointer hover:bg-muted/45"
                                  onClick={() => selectEntryAndReveal(finding.entryIndex)}
                                >
                                  <TableCell className="font-mono text-[11px] tabular-nums text-primary">
                                    #{finding.entryIndex + 1}
                                  </TableCell>
                                  <TableCell>
                                    <Badge variant="tag">{LOCATION_LABELS[finding.location]}</Badge>
                                  </TableCell>
                                  <TableCell className="font-mono text-[11px] break-all text-foreground">
                                    {finding.field}
                                  </TableCell>
                                  <TableCell className="font-mono text-[11px] text-warning">
                                    {finding.maskedPreview}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </div>
                  </TabsContent>
                </Tabs>
              </>
            ) : (
              <div className="flex h-full items-center justify-center p-6 text-xs text-muted-foreground">
                Select a request from the waterfall table to inspect its timings, headers, payloads, and secrets.
              </div>
            )}
          </div>
        </SplitStack>

        {/* Full-workspace Drag & Drop overlay */}
        {dragActive ? (
          <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center bg-accent/95 border-2 border-primary rounded-xl">
            <div className="grid max-w-md justify-items-center gap-3 px-6 text-center">
              <span className="grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-md">
                <ArrowDownToLine aria-hidden="true" className="size-6" />
              </span>
              <Strong className="text-base text-foreground">Drop to load new HAR capture</Strong>
              <Muted className="text-xs text-muted-foreground">
                Supports .har and gzipped .har.gz files. Processed 100% locally in your browser.
              </Muted>
            </div>
          </div>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

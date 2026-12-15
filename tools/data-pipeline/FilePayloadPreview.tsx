"use client";

import {
  Archive,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  File as FileIcon,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Music,
  Video,
} from "lucide-react";
import { useEffect, useState } from "react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { Button, Tooltip, TooltipContent, TooltipTrigger, toast } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import {
  classifyPreviewFile,
  formatPreviewKindLabel,
  inferPreviewLanguage,
  inspectZipFile,
  isPreviewableKind,
  readFileTextPreview,
  TEXT_PREVIEW_MAX_BYTES,
  ZIP_TEXT_ENTRY_MAX_BYTES,
  type PreviewFileKind,
  type TextPreviewResult,
  type ZipInspectionResult,
  type ZipPreviewEntry,
} from "./filePreviewUtils.ts";
import { formatBytes } from "./operations.ts";
import { buildBundleZip } from "./workflowEngine.ts";

const CHECKERBOARD_STYLE = {
  backgroundColor: "#f8fafc",
  backgroundImage:
    "linear-gradient(45deg, rgba(148, 163, 184, 0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(148, 163, 184, 0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(148, 163, 184, 0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(148, 163, 184, 0.14) 75%)",
  backgroundSize: "12px 12px",
  backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0",
} as const;

export function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 120);
}

function useSingleObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => {
      URL.revokeObjectURL(created);
    };
  }, [file]);

  return url;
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

export function PreviewFileIcon({
  file,
  kind: explicitKind,
}: {
  readonly file?: Pick<File, "name" | "type">;
  readonly kind?: PreviewFileKind;
}) {
  const kind = explicitKind ?? (file ? classifyPreviewFile(file) : "other");
  if (kind === "image") return <ImageIcon aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  if (kind === "video") return <Video aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  if (kind === "audio") return <Music aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  if (kind === "pdf") return <FileText aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  if (kind === "zip") return <Archive aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  if (kind === "text") return <FileCode2 aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
  return <FileIcon aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;
}

function TextFilePreview({
  file,
  language,
  maxBytes,
  compact = false,
}: {
  readonly file: File;
  readonly language: string;
  readonly maxBytes: number;
  readonly compact?: boolean;
}) {
  const [state, setState] = useState<
    | { readonly status: "loading" }
    | { readonly status: "ok"; readonly result: TextPreviewResult }
    | { readonly status: "error" }
  >({ status: "loading" });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void readFileTextPreview(file, maxBytes)
      .then((result) => {
        if (active) setState({ status: "ok", result });
      })
      .catch(() => {
        if (active) setState({ status: "error" });
      });
    return () => {
      active = false;
    };
  }, [file, maxBytes]);

  async function handleCopy() {
    if (state.status !== "ok") return;
    try {
      await navigator.clipboard.writeText(state.result.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy file preview.");
    }
  }

  if (state.status === "loading") {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-500">
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-slate-400" />
        <span>Loading preview…</span>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="rounded-lg border border-border/70 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-500">
        Could not read file text — download to inspect.
      </div>
    );
  }

  const label = formatPreviewKindLabel(file, "text");
  const isEmpty = state.result.text.length === 0;

  return (
    <div
      className={cn(
        "overflow-hidden bg-slate-50/60",
        compact ? "border-t border-border/50" : "rounded-lg border border-border/70",
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-slate-50/90 px-2.5 py-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
            {label}
          </span>
          {state.result.truncated ? (
            <span className="truncate text-[10.5px] text-slate-400 tabular-nums">
              Showing first {formatBytes(maxBytes)} of {formatBytes(state.result.totalBytes)}
            </span>
          ) : null}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <Button
                aria-label={copied ? `Copied ${file.name}` : `Copy ${file.name}`}
                disabled={isEmpty}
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
          <TooltipContent>{copied ? "Copied" : "Copy"}</TooltipContent>
        </Tooltip>
      </div>

      {isEmpty ? (
        <p className="px-3 py-2.5 text-[11px] text-slate-400">Empty file.</p>
      ) : (
        <pre
          className={cn(
            "overflow-auto px-3 py-2 font-mono leading-relaxed text-slate-800 whitespace-pre-wrap break-words select-text",
            compact ? "max-h-[210px] text-[11px]" : "max-h-[260px] text-[11.5px]",
          )}
        >
          <SyntaxHighlight code={state.result.text} language={language} />
        </pre>
      )}
    </div>
  );
}

function MediaOrPdfPreview({
  file,
  kind,
  compact = false,
}: {
  readonly file: File;
  readonly kind: "image" | "video" | "audio" | "pdf";
  readonly compact?: boolean;
}) {
  const url = useSingleObjectUrl(file);
  if (!url) return null;

  if (kind === "image") {
    return (
      <div className="overflow-hidden rounded-lg border border-border/70" style={CHECKERBOARD_STYLE}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt={file.name}
          className={cn("mx-auto w-full object-contain p-2", compact ? "max-h-[180px]" : "max-h-[220px]")}
          src={url}
        />
      </div>
    );
  }

  if (kind === "video") {
    return (
      <video
        className={cn("w-full rounded-lg bg-slate-950", compact ? "max-h-[180px]" : "max-h-[220px]")}
        controls
        preload="metadata"
        src={url}
      />
    );
  }

  if (kind === "audio") {
    return <audio className="w-full" controls preload="metadata" src={url} />;
  }

  return (
    <iframe
      className={cn("w-full rounded-lg border border-border/70 bg-slate-50", compact ? "h-[280px]" : "h-[340px]")}
      src={url}
      title={file.name}
    />
  );
}

function ZipImageGrid({
  entries,
  files,
}: {
  readonly entries: readonly ZipPreviewEntry[];
  readonly files: readonly File[];
}) {
  const urls = useObjectUrls(files);

  return (
    <div className={cn("grid gap-2 p-2.5", entries.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
      {entries.map((entry, index) => (
        <div
          className="flex flex-col overflow-hidden rounded-md border border-border/70 bg-white"
          key={`${entry.path}-${index}`}
        >
          <div className="flex h-24 items-center justify-center p-2" style={CHECKERBOARD_STYLE}>
            {urls[index] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt={entry.path} className="max-h-full max-w-full object-contain" src={urls[index]} />
            ) : (
              <ImageIcon aria-hidden="true" className="size-4 text-slate-300" />
            )}
          </div>
          <div className="flex items-center justify-between gap-1 border-t border-border/50 px-2 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11px] font-medium text-slate-800">{entry.path}</div>
              <div className="text-[10px] text-slate-400 tabular-nums">{formatBytes(entry.size)}</div>
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={`Download ${entry.name}`}
                  onClick={() => triggerDownload(entry.file, entry.name)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Download aria-hidden="true" className="size-3 text-slate-500" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Download {entry.name}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      ))}
    </div>
  );
}

function ZipTextEntryRow({ entry }: { readonly entry: ZipPreviewEntry }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 px-2.5 py-2">
        <PreviewFileIcon kind="text" />
        <button
          aria-expanded={open}
          className="min-w-0 flex-1 text-left transition-colors hover:text-primary"
          onClick={() => setOpen((prev) => !prev)}
          type="button"
        >
          <div className="truncate text-[11.5px] font-medium text-slate-800">{entry.path}</div>
          <div className="text-[10.5px] text-slate-400 tabular-nums">
            {formatPreviewKindLabel(entry.file, "text")} · {formatBytes(entry.size)}
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-expanded={open}
                aria-label={open ? `Hide preview for ${entry.name}` : `Preview ${entry.name}`}
                onClick={() => setOpen((prev) => !prev)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                {open ? (
                  <EyeOff aria-hidden="true" className="size-3.5 text-slate-500" />
                ) : (
                  <Eye aria-hidden="true" className="size-3.5 text-slate-500" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{open ? "Hide preview" : "Preview"}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={`Download ${entry.name}`}
                onClick={() => triggerDownload(entry.file, entry.name)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <Download aria-hidden="true" className="size-3.5 text-slate-500" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Download {entry.name}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {open ? (
        <TextFilePreview compact file={entry.file} language={entry.language} maxBytes={ZIP_TEXT_ENTRY_MAX_BYTES} />
      ) : null}
    </div>
  );
}

function ZipOtherEntryRow({ entry }: { readonly entry: ZipPreviewEntry }) {
  const [open, setOpen] = useState(false);
  const inlinePreviewable = entry.kind === "pdf" || entry.kind === "video" || entry.kind === "audio";

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 px-2.5 py-2">
        <PreviewFileIcon kind={entry.kind} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11.5px] font-medium text-slate-800">{entry.path}</div>
          <div className="text-[10.5px] text-slate-400 tabular-nums">
            {formatPreviewKindLabel(entry.file, entry.kind)} · {formatBytes(entry.size)}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {inlinePreviewable ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-expanded={open}
                  aria-label={open ? `Hide preview for ${entry.name}` : `Preview ${entry.name}`}
                  onClick={() => setOpen((prev) => !prev)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  {open ? (
                    <EyeOff aria-hidden="true" className="size-3.5 text-slate-500" />
                  ) : (
                    <Eye aria-hidden="true" className="size-3.5 text-slate-500" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{open ? "Hide preview" : "Preview"}</TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={`Download ${entry.name}`}
                onClick={() => triggerDownload(entry.file, entry.name)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <Download aria-hidden="true" className="size-3.5 text-slate-500" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Download {entry.name}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {open && inlinePreviewable ? (
        <div className="border-t border-border/50 bg-slate-50/50 p-2.5">
          <MediaOrPdfPreview compact file={entry.file} kind={entry.kind} />
        </div>
      ) : null}
    </div>
  );
}

type GroupedZipState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly result: ZipInspectionResult;
      readonly imageEntries: readonly ZipPreviewEntry[];
      readonly imageFiles: readonly File[];
      readonly textEntries: readonly ZipPreviewEntry[];
      readonly otherEntries: readonly ZipPreviewEntry[];
    };

function ZipArchivePreview({ file }: { readonly file: File }) {
  const [state, setState] = useState<GroupedZipState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void inspectZipFile(file).then((result) => {
      if (!active) return;
      if (result.status !== "ok") {
        setState({
          status: "ready",
          result,
          imageEntries: [],
          imageFiles: [],
          textEntries: [],
          otherEntries: [],
        });
        return;
      }
      const imageEntries = result.entries.filter((entry) => entry.kind === "image");
      const textEntries = result.entries.filter((entry) => entry.kind === "text");
      const otherEntries = result.entries.filter((entry) => entry.kind !== "image" && entry.kind !== "text");
      setState({
        status: "ready",
        result,
        imageEntries,
        imageFiles: imageEntries.map((entry) => entry.file),
        textEntries,
        otherEntries,
      });
    });
    return () => {
      active = false;
    };
  }, [file]);

  if (state.status === "loading") {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-500">
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-slate-400" />
        <span>Inspecting archive contents…</span>
      </div>
    );
  }

  const { result, imageEntries, imageFiles, textEntries, otherEntries } = state;
  if (result.status !== "ok") {
    return (
      <div className="rounded-lg border border-border/70 bg-slate-50/70 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-500">
        {result.message}
      </div>
    );
  }

  if (result.entries.length === 0) {
    return (
      <div className="rounded-lg border border-border/70 bg-slate-50/70 px-3 py-2.5 text-[11.5px] text-slate-500">
        This ZIP archive contains no previewable files.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border/70 bg-slate-50/40">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-slate-50/90 px-3 py-1.5 text-[11px] text-slate-500 tabular-nums">
        <span>
          {result.totalEntries} {result.totalEntries === 1 ? "file" : "files"} inside
        </span>
        <span className="font-mono text-[10.5px] text-slate-400">{formatBytes(result.totalUncompressedBytes)}</span>
      </div>

      {imageEntries.length > 0 ? <ZipImageGrid entries={imageEntries} files={imageFiles} /> : null}

      {textEntries.length > 0 ? (
        <div
          className={cn("divide-y divide-border/50 bg-white", imageEntries.length > 0 && "border-t border-border/60")}
        >
          {textEntries.map((entry, index) => (
            <ZipTextEntryRow entry={entry} key={`${entry.path}-${index}`} />
          ))}
        </div>
      ) : null}

      {otherEntries.length > 0 ? (
        <div
          className={cn(
            "divide-y divide-border/50 bg-white",
            (imageEntries.length > 0 || textEntries.length > 0) && "border-t border-border/60",
          )}
        >
          {otherEntries.map((entry, index) => (
            <ZipOtherEntryRow entry={entry} key={`${entry.path}-${index}`} />
          ))}
        </div>
      ) : null}

      {result.omittedEntries > 0 ? (
        <div className="border-t border-border/60 bg-slate-50/80 px-3 py-1.5 text-[11px] text-slate-500 tabular-nums">
          +{result.omittedEntries} more {result.omittedEntries === 1 ? "file" : "files"} — download archive to inspect
          all.
        </div>
      ) : null}
    </div>
  );
}

function FileExpandedPreview({
  file,
  kind,
}: {
  readonly file: File;
  readonly kind: Exclude<PreviewFileKind, "other">;
}) {
  if (kind === "zip") {
    return <ZipArchivePreview file={file} />;
  }
  if (kind === "text") {
    return (
      <TextFilePreview
        file={file}
        language={inferPreviewLanguage(file.name, file.type)}
        maxBytes={TEXT_PREVIEW_MAX_BYTES}
      />
    );
  }
  return <MediaOrPdfPreview file={file} kind={kind} />;
}

function MultiImageGrid({ files }: { readonly files: readonly File[] }) {
  const urls = useObjectUrls(files);

  return (
    <div className="grid grid-cols-2 gap-2.5 px-4 py-3">
      {files.map((file, index) => (
        <div className="flex flex-col gap-1.5" key={`${file.name}-${file.size}-${index}`}>
          <div className="overflow-hidden rounded-lg border border-border/70" style={CHECKERBOARD_STYLE}>
            {urls[index] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt={file.name} className="aspect-[4/3] w-full object-contain p-1.5" src={urls[index]} />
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
                  type="button"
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
  );
}

export function FilesPayloadPreview({
  files,
  archiveName,
  defaultPreview = true,
  resetKey,
}: {
  readonly files: readonly File[];
  readonly archiveName?: string;
  readonly defaultPreview?: boolean;
  readonly resetKey?: string;
}) {
  const [zipping, setZipping] = useState(false);
  const [expandedOverrides, setExpandedOverrides] = useState<Readonly<Record<number, boolean>>>({});

  useEffect(() => {
    setExpandedOverrides({});
  }, [files, defaultPreview, resetKey]);

  if (files.length === 0) {
    return <p className="px-4 py-4 text-xs text-slate-500">No files produced.</p>;
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const classified = files.map((file) => ({ file, kind: classifyPreviewFile(file) }));
  const allImages = classified.every((item) => item.kind === "image");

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

  function toggleExpanded(index: number, currentlyExpanded: boolean) {
    setExpandedOverrides((prev) => ({ ...prev, [index]: !currentlyExpanded }));
  }

  return (
    <div className="flex flex-col">
      {files.length > 1 ? (
        <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-2">
          <span className="text-[11px] text-slate-500 tabular-nums">
            {files.length} files · {formatBytes(totalBytes)}
          </span>
          <Button disabled={zipping} onClick={() => void handleDownloadZip()} size="xs" type="button" variant="outline">
            {zipping ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Archive aria-hidden="true" />}
            Download ZIP
          </Button>
        </div>
      ) : null}

      {defaultPreview && allImages && files.length > 1 ? (
        <MultiImageGrid files={files} />
      ) : (
        <div className="divide-y divide-border/60">
          {classified.map(({ file, kind }, index) => {
            const previewable = isPreviewableKind(kind);
            const expanded = previewable && (expandedOverrides[index] ?? defaultPreview);

            return (
              <div className="flex flex-col" key={`${file.name}-${file.size}-${index}`}>
                <div className="flex items-center gap-2.5 px-4 py-2.5">
                  <PreviewFileIcon kind={kind} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-slate-800">{file.name}</div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {formatPreviewKindLabel(file, kind)} · {formatBytes(file.size)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {previewable ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            aria-expanded={expanded}
                            aria-label={expanded ? `Hide preview for ${file.name}` : `Preview ${file.name}`}
                            onClick={() => toggleExpanded(index, expanded)}
                            size="icon-xs"
                            type="button"
                            variant="ghost"
                          >
                            {expanded ? (
                              <EyeOff aria-hidden="true" className="size-3.5 text-slate-500" />
                            ) : (
                              <Eye aria-hidden="true" className="size-3.5 text-slate-500" />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{expanded ? "Hide preview" : "Preview"}</TooltipContent>
                      </Tooltip>
                    ) : null}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={`Download ${file.name}`}
                          onClick={() => triggerDownload(file, file.name)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Download aria-hidden="true" className="size-3.5 text-slate-500" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Download {file.name}</TooltipContent>
                    </Tooltip>
                  </div>
                </div>

                {expanded && kind !== "other" ? (
                  <div className="px-4 pb-3">
                    <FileExpandedPreview file={file} kind={kind} />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

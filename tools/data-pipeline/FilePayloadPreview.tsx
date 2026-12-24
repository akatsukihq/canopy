"use client";

import {
  Archive,
  ArrowLeft,
  Check,
  Copy,
  Download,
  Eye,
  File as FileIcon,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Music,
  Video,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { workspaceFileId } from "@/components/FileInput";
import { PdfPreviewPage, usePdfPageImages } from "@/components/PdfPagesSurface";
import {
  Button,
  MediaPreview,
  Muted,
  PdfViewer,
  PreviewZoomControls,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
  usePreviewPinchZoom,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { ToolError, translateToolError } from "@/lib/tool-framework/run";
import { useToolRun } from "@/lib/tool-framework/useToolRun";
import { createToolRunFile } from "@/lib/tool-framework/workerProtocol";
import {
  classifyPreviewFile,
  formatPreviewKindLabel,
  inferPreviewLanguage,
  inspectZipFile,
  isPreviewableKind,
  readFileTextPreview,
  TEXT_PREVIEW_MAX_BYTES,
  type PreviewFileKind,
  type TextPreviewResult,
  type ZipInspectionResult,
  type ZipPreviewEntry,
} from "./filePreviewUtils.ts";
import { formatBytes } from "./operations.ts";
import { buildBundleZip } from "./workflowEngine.ts";

const TEXT_MODAL_MAX_BYTES = 256 * 1024;

const CHECKERBOARD_STYLE = {
  backgroundColor: "#f8fafc",
  backgroundImage:
    "linear-gradient(45deg, rgba(148, 163, 184, 0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(148, 163, 184, 0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(148, 163, 184, 0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(148, 163, 184, 0.14) 75%)",
  backgroundSize: "12px 12px",
  backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0",
} as const;

const ZIP_INSPECTION_CACHE = new WeakMap<File, Promise<ZipInspectionResult>>();

function inspectZipCached(file: File): Promise<ZipInspectionResult> {
  const existing = ZIP_INSPECTION_CACHE.get(file);
  if (existing) return existing;
  const promise = inspectZipFile(file);
  ZIP_INSPECTION_CACHE.set(file, promise);
  return promise;
}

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

function previewFailureKey(file: File): "mediaHeicPreviewFailed" | "mediaImagePreviewFailed" {
  return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)
    ? "mediaHeicPreviewFailed"
    : "mediaImagePreviewFailed";
}

function useImageUrl(file: File) {
  const [loaded, setLoaded] = useState<{ readonly file: File; readonly attempt: number; readonly url: string }>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLoaded(undefined);
    setError(false);
    const objectUrl = URL.createObjectURL(file);
    setLoaded({ file, attempt, url: objectUrl });
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file, attempt]);

  const url = loaded?.file === file && loaded.attempt === attempt ? loaded.url : undefined;
  return {
    url,
    error,
    fail: () => setError(true),
    retry: () => setAttempt((value) => value + 1),
  };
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

// ---------------------------------------------------------------------------
// Shared Modal Target Types
// ---------------------------------------------------------------------------

type PreviewModalTarget =
  | { readonly kind: "image"; readonly files: readonly File[]; readonly selected: number }
  | { readonly kind: "pdf"; readonly file: File }
  | { readonly kind: "video"; readonly file: File }
  | { readonly kind: "audio"; readonly file: File }
  | { readonly kind: "text"; readonly file: File; readonly language: string }
  | { readonly kind: "zip"; readonly file: File };

function entryToModalTarget(
  entry: ZipPreviewEntry,
  imageFiles: readonly File[],
  imageIndex: number,
): PreviewModalTarget | null {
  if (entry.kind === "image") {
    return {
      kind: "image",
      files: imageFiles.length > 0 ? imageFiles : [entry.file],
      selected: imageIndex >= 0 ? imageIndex : 0,
    };
  }
  if (entry.kind === "pdf") return { kind: "pdf", file: entry.file };
  if (entry.kind === "video") return { kind: "video", file: entry.file };
  if (entry.kind === "audio") return { kind: "audio", file: entry.file };
  if (entry.kind === "text") return { kind: "text", file: entry.file, language: entry.language };
  if (entry.kind === "zip") return { kind: "zip", file: entry.file };
  return null;
}

// ---------------------------------------------------------------------------
// PDF Session & Full-Size PdfViewer Modal
// ---------------------------------------------------------------------------

function PdfScrubberPagePreview({
  pageNumber,
  previews,
  requestThumbnails,
}: {
  readonly pageNumber: number;
  readonly previews: ReturnType<typeof usePdfPageImages>;
  readonly requestThumbnails: (pages: readonly number[]) => void;
}) {
  const t = useTranslations("Workbench");
  useEffect(() => {
    requestThumbnails([pageNumber]);
  }, [pageNumber, requestThumbnails]);

  const page = previews.find((entry) => entry.pageNumber === pageNumber);
  return page?.url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={t("mediaPageNumber", { page: pageNumber })}
      className="h-full w-full object-contain"
      decoding="async"
      src={page.url}
    />
  ) : (
    <Muted role="status">{t("mediaRenderingPageNumber", { page: pageNumber })}</Muted>
  );
}

function usePdfPreviewSession(file: File, enabled: boolean) {
  const t = useTranslations("Workbench");
  const toolText = useTranslations("Tool.runtime");
  const { inspect, previews, requestThumbnails, state } = useToolRun();
  const pages = usePdfPageImages(previews);
  const [currentPage, setCurrentPage] = useState(1);
  const [attempt, setAttempt] = useState(0);

  const fileId = workspaceFileId(file);

  useEffect(() => {
    if (!enabled) return;
    setCurrentPage(1);
    inspect({
      key: "data-pipeline",
      source: "output",
      file: createToolRunFile(fileId, file),
      thumbnailWidth: 1200,
    });
  }, [enabled, file, fileId, inspect, attempt]);

  const error = state.error
    ? translateToolError(
        new ToolError(state.error.code, state.error.message, state.error.recovery, state.error.details),
        (message) => (toolText.has(message.key) ? toolText(message.key, message.values) : undefined),
        (message) => (t.has(message.key) ? t(message.key, message.values) : undefined),
      ).message
    : undefined;

  return {
    pages,
    currentPage,
    setCurrentPage,
    requestThumbnails,
    error,
    retry: () => setAttempt((value) => value + 1),
  };
}

function PdfMediaPreviewDialog({
  open,
  onOpenChange,
  file,
  session,
  backAction,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly file: File;
  readonly session: ReturnType<typeof usePdfPreviewSession>;
  readonly backAction?: ReactNode;
}) {
  const t = useTranslations("Workbench");
  const { pages, currentPage, setCurrentPage, requestThumbnails, error, retry } = session;

  const description =
    pages.length > 0
      ? t("mediaGeneratedPdfPosition", { page: currentPage, count: pages.length })
      : `PDF · ${formatBytes(file.size)}`;

  const hasViewer = !error && pages.length > 0;
  const pdfActions = (
    <>
      {backAction}
      <Button onClick={() => triggerDownload(file, file.name)} size="xs" type="button" variant="outline">
        <Download aria-hidden="true" className="size-3.5" />
        Download
      </Button>
    </>
  );

  return (
    <MediaPreview
      actions={hasViewer ? undefined : pdfActions}
      description={description}
      hideHeader={hasViewer}
      onOpenChange={onOpenChange}
      open={open}
      title={file.name}
      viewportClassName="bg-card p-0 text-foreground sm:p-0"
    >
      {error ? (
        <div className="m-auto flex max-w-md flex-col items-center gap-3 px-6 py-8 text-center" role="alert">
          <p className="text-sm font-semibold text-foreground">{t("mediaPreviewUnavailable")}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">{error}</p>
          <Button onClick={retry} size="sm" type="button" variant="outline">
            {t("mediaRetryPreview")}
          </Button>
        </div>
      ) : pages.length === 0 ? (
        <div className="m-auto flex items-center gap-2.5 text-sm text-muted-foreground" role="status">
          <Loader2 aria-hidden="true" className="size-4 animate-spin text-primary" />
          <span>{t("mediaPreparingDocument")}</span>
        </div>
      ) : (
        <PdfViewer
          className="h-full w-full min-w-0"
          currentPage={currentPage}
          fileName={file.name}
          fileSize={formatBytes(file.size)}
          fit="page"
          onClose={() => onOpenChange(false)}
          onPageChange={setCurrentPage}
          rightChildren={pdfActions}
          outline={pages.map((entry) => ({
            id: `page-${entry.pageNumber}`,
            title: t("mediaPageNumber", { page: entry.pageNumber }),
            page: entry.pageNumber,
          }))}
          pageCount={pages.length}
          pagePreviewDetail={file.name}
          pages={pages.map((page) => ({
            pageNumber: page.pageNumber,
            width: page.pageWidth,
            height: page.pageHeight,
            content: (
              <PdfPreviewPage
                active={open}
                alt={t("mediaGeneratedPdfPage", { page: page.pageNumber })}
                page={page}
                requestThumbnails={requestThumbnails}
              />
            ),
          }))}
          renderPagePreview={(pageNumber) => (
            <PdfScrubberPagePreview pageNumber={pageNumber} previews={pages} requestThumbnails={requestThumbnails} />
          )}
        />
      )}
    </MediaPreview>
  );
}

function StandalonePdfPreviewModal({
  file,
  onClose,
  backAction,
}: {
  readonly file: File;
  readonly onClose: () => void;
  readonly backAction?: ReactNode;
}) {
  const session = usePdfPreviewSession(file, true);

  return (
    <PdfMediaPreviewDialog
      backAction={backAction}
      file={file}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
      session={session}
    />
  );
}

function PdfInlineRow({ file }: { readonly file: File }) {
  const t = useTranslations("Workbench");
  const [modalOpen, setModalOpen] = useState(false);
  const session = usePdfPreviewSession(file, true);

  useEffect(() => {
    setModalOpen(false);
  }, [file]);

  const firstPage = session.pages[0];
  useEffect(() => {
    if (firstPage && !firstPage.url) {
      session.requestThumbnails([firstPage.pageNumber]);
    }
  }, [firstPage?.pageNumber, firstPage?.url, session.requestThumbnails]);

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2.5 px-4 py-2.5">
        <PreviewFileIcon kind="pdf" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-slate-800">{file.name}</div>
          <div className="text-[11px] text-slate-400 tabular-nums">
            PDF · {formatBytes(file.size)}
            {session.pages.length > 0 ? ` · ${t("mediaPageCount", { count: session.pages.length })}` : ""}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={`Full-size preview for ${file.name}`}
                onClick={() => setModalOpen(true)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <Maximize2 aria-hidden="true" className="size-3.5 text-slate-500" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Full-size preview</TooltipContent>
          </Tooltip>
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

      <div className="px-4 pb-3">
        {session.error ? (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-border/70 bg-slate-50/70 p-3 text-xs">
            <p className="font-medium text-slate-700">{t("mediaPreviewUnavailable")}</p>
            <p className="text-[11px] leading-relaxed text-slate-500">{session.error}</p>
            <Button onClick={session.retry} size="xs" type="button" variant="outline">
              {t("mediaRetryPreview")}
            </Button>
          </div>
        ) : session.pages.length === 0 ? (
          <div
            className="flex h-36 items-center justify-center gap-2 rounded-lg border border-border/70 bg-slate-50/70 px-3 text-xs text-slate-500"
            role="status"
          >
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-slate-400" />
            <span>{t("mediaPreparingDocument")}</span>
          </div>
        ) : (
          <button
            aria-label={`Open full-size PDF viewer for ${file.name}`}
            className="group flex w-full flex-col overflow-hidden rounded-lg border border-border/70 bg-slate-50/60 text-left transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => setModalOpen(true)}
            type="button"
          >
            <div className="flex min-h-[160px] w-full items-center justify-center bg-slate-100/70 p-3">
              {firstPage?.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt={t("mediaGeneratedPdfPage", { page: 1 })}
                  className="max-h-[240px] w-auto max-w-full rounded border border-border/60 bg-white object-contain shadow-xs transition-transform group-hover:scale-[1.01]"
                  decoding="async"
                  src={firstPage.url}
                />
              ) : (
                <div className="flex items-center gap-2 text-[11px] text-slate-500" role="status">
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-slate-400" />
                  <span>{t("mediaRenderingPageNumber", { page: 1 })}</span>
                </div>
              )}
            </div>
            <div className="flex w-full items-center justify-between gap-2 border-t border-border/60 bg-white px-3 py-1.5 text-[11px] text-slate-500">
              <span className="tabular-nums">{t("mediaPagePosition", { page: 1, count: session.pages.length })}</span>
              <span className="inline-flex items-center gap-1 font-medium text-slate-600 transition-colors group-hover:text-primary">
                <Maximize2 aria-hidden="true" className="size-3" />
                Open viewer
              </span>
            </div>
          </button>
        )}
      </div>

      <PdfMediaPreviewDialog file={file} onOpenChange={setModalOpen} open={modalOpen} session={session} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Full-Size Image MediaPreview Modal (matches MediaOutputGallery.tsx)
// ---------------------------------------------------------------------------

function ImageRailThumbnail({ file }: { readonly file: File }) {
  const t = useTranslations("Workbench");
  const image = useImageUrl(file);
  return (
    <span className="flex h-full w-full items-center justify-center overflow-hidden text-xs text-muted-foreground">
      {image.error ? (
        <ImageIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      ) : image.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt=""
          className="h-full w-full object-cover"
          decoding="async"
          draggable={false}
          loading="lazy"
          onError={image.fail}
          src={image.url}
        />
      ) : (
        t("loading")
      )}
    </span>
  );
}

function ImagePreviewModal({
  files,
  selected,
  onSelect,
  onClose,
  backAction,
}: {
  readonly files: readonly File[];
  readonly selected: number;
  readonly onSelect: (index: number) => void;
  readonly onClose: () => void;
  readonly backAction?: ReactNode;
}) {
  const t = useTranslations("Workbench");
  const safeSelected = Math.min(Math.max(selected, 0), Math.max(0, files.length - 1));
  const file = files[safeSelected];
  const image = useImageUrl(file);
  const viewport = useRef<HTMLDivElement | null>(null);
  const [viewportNode, setViewportNode] = useState<HTMLDivElement | null>(null);
  const attachViewport = useCallback((node: HTMLDivElement | null) => {
    viewport.current = node;
    setViewportNode(node);
  }, []);
  const activeThumbnail = useRef<HTMLButtonElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const didDrag = useRef(false);
  const [panning, setPanning] = useState(false);

  useEffect(() => {
    setZoom(null);
    setDimensions({ width: 0, height: 0 });
    activeThumbnail.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [file]);

  useEffect(() => {
    const node = viewportNode;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setArea({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [viewportNode]);

  const fit =
    dimensions.width && dimensions.height && area.width && area.height
      ? Math.min(100, Math.min((area.width - 48) / dimensions.width, (area.height - 48) / dimensions.height) * 100)
      : 100;
  const scale = zoom ?? fit;
  const canPan = zoom !== null && scale > fit + 0.5;

  usePreviewPinchZoom(viewportNode, scale, (value) => setZoom(Math.min(400, Math.max(10, value))), {
    enabled: Boolean(image.url && !image.error),
  });

  useEffect(() => {
    if (files.length <= 1 || canPan) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        onSelect((safeSelected - 1 + files.length) % files.length);
      } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        onSelect((safeSelected + 1) % files.length);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [files.length, safeSelected, onSelect, canPan]);

  function changeZoom(value: number | null) {
    setZoom(value === null ? null : Math.min(400, Math.max(10, value)));
    viewport.current?.scrollTo({ left: 0, top: 0 });
  }

  function toggleQuickZoom() {
    if (zoom !== null) {
      changeZoom(null);
      return;
    }
    changeZoom(fit >= 95 ? 150 : 100);
  }

  return (
    <MediaPreview
      actions={
        <>
          {backAction}
          <PreviewZoomControls
            disabled={!image.url || Boolean(image.error)}
            fitLabel={t("mediaFitScreen")}
            onZoomChange={changeZoom}
            scale={scale}
            step={10}
            zoom={zoom}
            zoomInLabel={t("zoomIn")}
            zoomOutLabel={t("zoomOut")}
          />
          <Button onClick={() => triggerDownload(file, file.name)} size="sm" type="button" variant="secondary">
            <Download aria-hidden="true" className="size-3.5" />
            Download
          </Button>
        </>
      }
      description={
        files.length > 1
          ? t("mediaImagePosition", {
              kind: "generated",
              position: safeSelected + 1,
              count: files.length,
              size: formatBytes(file.size),
            })
          : undefined
      }
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
      title={file.name}
      viewportClassName="overflow-hidden bg-transparent"
    >
      <div className="flex h-full min-h-0 w-full flex-col gap-3 sm:flex-row sm:items-stretch">
        {files.length > 1 ? (
          <nav
            aria-label={t("mediaOutputImages")}
            className={cn(
              "order-2 mx-auto flex max-w-full shrink-0 flex-row items-center justify-start gap-2.5 overflow-x-auto overflow-y-hidden p-2 transition-opacity sm:order-1 sm:mx-0 sm:w-[72px] sm:flex-col sm:items-center sm:overflow-x-hidden sm:overflow-y-auto sm:py-2",
              panning && "pointer-events-none opacity-30",
            )}
          >
            {files.map((entry, index) => (
              <button
                aria-current={index === safeSelected ? "true" : undefined}
                aria-label={t("mediaPreviewNamedImage", { position: index + 1, name: entry.name })}
                className={cn(
                  "shrink-0 cursor-pointer overflow-hidden rounded-xl bg-card p-0 transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  index === safeSelected
                    ? "size-12 opacity-100 shadow-md ring-2 ring-primary sm:size-14"
                    : "size-10 opacity-55 shadow-xs ring-1 ring-foreground/15 hover:opacity-90 hover:ring-foreground/30 sm:size-11",
                )}
                key={`${entry.name}-${entry.size}-${index}`}
                onClick={() => onSelect(index)}
                ref={index === safeSelected ? activeThumbnail : undefined}
                type="button"
              >
                <ImageRailThumbnail file={entry} />
              </button>
            ))}
          </nav>
        ) : null}

        <div
          className="order-1 flex min-h-0 min-w-0 flex-1 touch-pan-x touch-pan-y overflow-auto sm:order-2"
          onClick={(event) => {
            if (event.target === event.currentTarget && !didDrag.current) {
              onClose();
            }
            didDrag.current = false;
          }}
          onPointerCancel={() => {
            drag.current = null;
            setPanning(false);
          }}
          onPointerDown={(event) => {
            didDrag.current = false;
            if (!canPan || event.button !== 0) return;
            const node = event.currentTarget;
            drag.current = {
              x: event.clientX,
              y: event.clientY,
              left: node.scrollLeft,
              top: node.scrollTop,
            };
            node.setPointerCapture(event.pointerId);
            setPanning(true);
            event.preventDefault();
          }}
          onPointerMove={(event) => {
            if (!drag.current) return;
            if (Math.abs(event.clientX - drag.current.x) > 3 || Math.abs(event.clientY - drag.current.y) > 3) {
              didDrag.current = true;
            }
            event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX;
            event.currentTarget.scrollTop = drag.current.top + drag.current.y - event.clientY;
          }}
          onPointerUp={() => {
            drag.current = null;
            setPanning(false);
          }}
          ref={attachViewport}
          style={{ cursor: canPan ? (panning ? "grabbing" : "grab") : undefined }}
        >
          {image.error ? (
            <div className="m-auto text-center" role="alert">
              <p>{t(previewFailureKey(file))}</p>
              <Button className="mt-3" onClick={image.retry} type="button" variant="secondary">
                {t("mediaRetryPreview")}
              </Button>
            </div>
          ) : image.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt={file.name}
              className="m-auto max-w-none shrink-0 rounded-xl bg-card object-contain shadow-2xl ring-1 ring-border/70 select-none"
              draggable={false}
              onDoubleClick={toggleQuickZoom}
              onError={image.fail}
              onLoad={(event) =>
                setDimensions({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
              src={image.url}
              style={
                dimensions.width
                  ? {
                      width: (dimensions.width * scale) / 100,
                      height: (dimensions.height * scale) / 100,
                    }
                  : { maxWidth: "100%", maxHeight: "100%" }
              }
            />
          ) : (
            <p className="m-auto text-sm text-muted-foreground" role="status">
              {t("loadingPreview")}
            </p>
          )}
        </div>
        {files.length > 1 ? (
          <div aria-hidden="true" className="hidden sm:order-3 sm:block sm:w-[72px] sm:shrink-0" />
        ) : null}
      </div>
    </MediaPreview>
  );
}

// ---------------------------------------------------------------------------
// Full-Size Video, Audio, Text, and ZIP MediaPreview Modals
// ---------------------------------------------------------------------------

function VideoPreviewModal({
  file,
  onClose,
  backAction,
}: {
  readonly file: File;
  readonly onClose: () => void;
  readonly backAction?: ReactNode;
}) {
  const url = useSingleObjectUrl(file);

  return (
    <MediaPreview
      actions={
        <>
          {backAction}
          <Button onClick={() => triggerDownload(file, file.name)} size="sm" type="button" variant="secondary">
            <Download aria-hidden="true" className="size-3.5" />
            Download
          </Button>
        </>
      }
      description={`${formatPreviewKindLabel(file, "video")} · ${formatBytes(file.size)}`}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
      title={file.name}
    >
      {url ? (
        <video
          className="m-auto max-h-full max-w-full rounded-lg bg-black shadow-2xl"
          controls
          preload="metadata"
          src={url}
        />
      ) : null}
    </MediaPreview>
  );
}

function AudioPreviewModal({
  file,
  onClose,
  backAction,
}: {
  readonly file: File;
  readonly onClose: () => void;
  readonly backAction?: ReactNode;
}) {
  const url = useSingleObjectUrl(file);

  return (
    <MediaPreview
      actions={
        <>
          {backAction}
          <Button onClick={() => triggerDownload(file, file.name)} size="sm" type="button" variant="secondary">
            <Download aria-hidden="true" className="size-3.5" />
            Download
          </Button>
        </>
      }
      description={`${formatPreviewKindLabel(file, "audio")} · ${formatBytes(file.size)}`}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
      title={file.name}
    >
      <div className="m-auto flex w-full max-w-lg flex-col gap-4 rounded-xl border border-border bg-card p-6 text-foreground shadow-lg">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
            <Music aria-hidden="true" className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="break-words text-sm font-semibold text-foreground">{file.name}</div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {formatPreviewKindLabel(file, "audio")} · {formatBytes(file.size)}
            </div>
          </div>
        </div>
        {url ? <audio className="w-full" controls preload="metadata" src={url} /> : null}
      </div>
    </MediaPreview>
  );
}

function TextFilePreviewModal({
  file,
  language,
  onClose,
  backAction,
}: {
  readonly file: File;
  readonly language: string;
  readonly onClose: () => void;
  readonly backAction?: ReactNode;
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
    setCopied(false);
    void readFileTextPreview(file, TEXT_MODAL_MAX_BYTES)
      .then((result) => {
        if (active) setState({ status: "ok", result });
      })
      .catch(() => {
        if (active) setState({ status: "error" });
      });
    return () => {
      active = false;
    };
  }, [file]);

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

  const label = formatPreviewKindLabel(file, "text");
  const canCopy = state.status === "ok" && state.result.text.length > 0;
  const description =
    state.status === "ok" && state.result.truncated
      ? `${label} · ${formatBytes(file.size)} · Showing first ${formatBytes(TEXT_MODAL_MAX_BYTES)}`
      : `${label} · ${formatBytes(file.size)}`;

  return (
    <MediaPreview
      actions={
        <>
          {backAction}
          <Button disabled={!canCopy} onClick={() => void handleCopy()} size="sm" type="button" variant="secondary">
            {copied ? (
              <Check aria-hidden="true" className="size-3.5 text-emerald-600" />
            ) : (
              <Copy aria-hidden="true" className="size-3.5" />
            )}
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button onClick={() => triggerDownload(file, file.name)} size="sm" type="button" variant="secondary">
            <Download aria-hidden="true" className="size-3.5" />
            Download
          </Button>
        </>
      }
      description={description}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
      title={file.name}
      viewportClassName="bg-card p-0 text-foreground sm:p-0"
    >
      {state.status === "loading" ? (
        <div className="m-auto flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 aria-hidden="true" className="size-4 animate-spin text-primary" />
          <span>Loading preview…</span>
        </div>
      ) : state.status === "error" ? (
        <div className="m-auto px-6 text-center text-sm text-muted-foreground">
          Could not read file text — download to inspect.
        </div>
      ) : state.result.text.length === 0 ? (
        <div className="m-auto px-6 text-center text-sm text-muted-foreground">Empty file.</div>
      ) : (
        <pre className="min-h-full w-full overflow-auto px-5 py-4 font-mono text-xs leading-relaxed text-foreground whitespace-pre-wrap break-words select-text">
          <SyntaxHighlight code={state.result.text} language={language} />
        </pre>
      )}
    </MediaPreview>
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

function useGroupedZipInspection(file: File): GroupedZipState {
  const [state, setState] = useState<GroupedZipState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void inspectZipCached(file).then((result) => {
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

  return state;
}

function ZipModalImageGrid({
  entries,
  files,
  onSelectImage,
}: {
  readonly entries: readonly ZipPreviewEntry[];
  readonly files: readonly File[];
  readonly onSelectImage: (index: number) => void;
}) {
  const urls = useObjectUrls(files);

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {entries.map((entry, index) => (
        <div
          className="flex flex-col overflow-hidden rounded-lg border border-border bg-background"
          key={`${entry.path}-${index}`}
        >
          <button
            aria-label={`Full-size preview for ${entry.path}`}
            className="group relative flex h-36 w-full items-center justify-center overflow-hidden p-2.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => onSelectImage(index)}
            style={CHECKERBOARD_STYLE}
            type="button"
          >
            {urls[index] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt={entry.path}
                className="max-h-full max-w-full object-contain transition-transform group-hover:scale-[1.02]"
                src={urls[index]}
              />
            ) : (
              <ImageIcon aria-hidden="true" className="size-5 text-muted-foreground" />
            )}
          </button>
          <div className="flex items-center justify-between gap-1.5 border-t border-border/70 px-2.5 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-foreground">{entry.path}</div>
              <div className="text-[11px] text-muted-foreground tabular-nums">{formatBytes(entry.size)}</div>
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
                  <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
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

function ZipArchivePreviewModal({
  file,
  onClose,
  onOpenEntry,
  backAction,
}: {
  readonly file: File;
  readonly onClose: () => void;
  readonly onOpenEntry: (target: PreviewModalTarget) => void;
  readonly backAction?: ReactNode;
}) {
  const state = useGroupedZipInspection(file);

  const description =
    state.status === "ready" && state.result.status === "ok"
      ? `ZIP · ${formatBytes(file.size)} · ${state.result.totalEntries} ${state.result.totalEntries === 1 ? "file" : "files"} (${formatBytes(state.result.totalUncompressedBytes)} unpacked)`
      : `ZIP · ${formatBytes(file.size)}`;

  return (
    <MediaPreview
      actions={
        <>
          {backAction}
          <Button onClick={() => triggerDownload(file, file.name)} size="sm" type="button" variant="secondary">
            <Download aria-hidden="true" className="size-3.5" />
            Download ZIP
          </Button>
        </>
      }
      description={description}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
      title={file.name}
      viewportClassName="bg-card p-0 text-foreground sm:p-0"
    >
      <TooltipProvider>
        {state.status === "loading" ? (
          <div className="m-auto flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 aria-hidden="true" className="size-4 animate-spin text-primary" />
            <span>Inspecting archive contents…</span>
          </div>
        ) : state.result.status !== "ok" ? (
          <div className="m-auto max-w-md px-6 text-center text-sm text-muted-foreground">{state.result.message}</div>
        ) : state.result.entries.length === 0 ? (
          <div className="m-auto px-6 text-center text-sm text-muted-foreground">
            This ZIP archive contains no previewable files.
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-5 sm:p-6">
            {state.imageEntries.length > 0 ? (
              <section className="flex flex-col gap-2.5">
                <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  Images ({state.imageEntries.length})
                </h2>
                <ZipModalImageGrid
                  entries={state.imageEntries}
                  files={state.imageFiles}
                  onSelectImage={(index) => onOpenEntry({ kind: "image", files: state.imageFiles, selected: index })}
                />
              </section>
            ) : null}

            {state.textEntries.length > 0 ? (
              <section className="flex flex-col gap-2.5">
                <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  Text &amp; Code ({state.textEntries.length})
                </h2>
                <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
                  {state.textEntries.map((entry, index) => (
                    <div className="flex items-center gap-3 px-3.5 py-2.5" key={`${entry.path}-${index}`}>
                      <PreviewFileIcon kind="text" />
                      <button
                        className="min-w-0 flex-1 text-left transition-colors hover:text-primary focus-visible:text-primary focus-visible:outline-none"
                        onClick={() => onOpenEntry({ kind: "text", file: entry.file, language: entry.language })}
                        type="button"
                      >
                        <div className="truncate text-xs font-medium text-foreground">{entry.path}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {formatPreviewKindLabel(entry.file, "text")} · {formatBytes(entry.size)}
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              aria-label={`Preview ${entry.name}`}
                              onClick={() => onOpenEntry({ kind: "text", file: entry.file, language: entry.language })}
                              size="icon-xs"
                              type="button"
                              variant="ghost"
                            >
                              <Eye aria-hidden="true" className="size-3.5 text-muted-foreground" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Preview</TooltipContent>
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
                              <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Download {entry.name}</TooltipContent>
                        </Tooltip>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {state.otherEntries.length > 0 ? (
              <section className="flex flex-col gap-2.5">
                <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  Files ({state.otherEntries.length})
                </h2>
                <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
                  {state.otherEntries.map((entry, index) => {
                    const target = entryToModalTarget(entry, state.imageFiles, -1);
                    return (
                      <div className="flex items-center gap-3 px-3.5 py-2.5" key={`${entry.path}-${index}`}>
                        <PreviewFileIcon kind={entry.kind} />
                        {target ? (
                          <button
                            className="min-w-0 flex-1 text-left transition-colors hover:text-primary focus-visible:text-primary focus-visible:outline-none"
                            onClick={() => onOpenEntry(target)}
                            type="button"
                          >
                            <div className="truncate text-xs font-medium text-foreground">{entry.path}</div>
                            <div className="text-[11px] text-muted-foreground tabular-nums">
                              {formatPreviewKindLabel(entry.file, entry.kind)} · {formatBytes(entry.size)}
                            </div>
                          </button>
                        ) : (
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-foreground">{entry.path}</div>
                            <div className="text-[11px] text-muted-foreground tabular-nums">
                              {formatPreviewKindLabel(entry.file, entry.kind)} · {formatBytes(entry.size)}
                            </div>
                          </div>
                        )}
                        <div className="flex shrink-0 items-center gap-0.5">
                          {target ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  aria-label={`Preview ${entry.name}`}
                                  onClick={() => onOpenEntry(target)}
                                  size="icon-xs"
                                  type="button"
                                  variant="ghost"
                                >
                                  <Eye aria-hidden="true" className="size-3.5 text-muted-foreground" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Preview</TooltipContent>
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
                                <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Download {entry.name}</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {state.result.omittedEntries > 0 ? (
              <p className="text-xs text-muted-foreground tabular-nums">
                +{state.result.omittedEntries} more {state.result.omittedEntries === 1 ? "file" : "files"} — download
                archive to inspect all.
              </p>
            ) : null}
          </div>
        )}
      </TooltipProvider>
    </MediaPreview>
  );
}

// ---------------------------------------------------------------------------
// Inline Preview Subcomponents (for defaultPreview = true)
// ---------------------------------------------------------------------------

function TextFilePreview({
  file,
  language,
  maxBytes,
}: {
  readonly file: File;
  readonly language: string;
  readonly maxBytes: number;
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
    <div className="overflow-hidden rounded-lg border border-border/70 bg-slate-50/60">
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
        <pre className="max-h-[260px] overflow-auto px-3 py-2 font-mono text-[11.5px] leading-relaxed text-slate-800 whitespace-pre-wrap break-words select-text">
          <SyntaxHighlight code={state.result.text} language={language} />
        </pre>
      )}
    </div>
  );
}

function InlineMediaPreview({
  file,
  kind,
  onOpenImage,
}: {
  readonly file: File;
  readonly kind: "image" | "video" | "audio";
  readonly onOpenImage?: () => void;
}) {
  const url = useSingleObjectUrl(file);
  if (!url) return null;

  if (kind === "image") {
    return (
      <button
        aria-label={`Full-size preview for ${file.name}`}
        className="group block w-full overflow-hidden rounded-lg border border-border/70 transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={onOpenImage}
        style={CHECKERBOARD_STYLE}
        type="button"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt={file.name}
          className="mx-auto max-h-[220px] w-full object-contain p-2 transition-transform group-hover:scale-[1.01]"
          src={url}
        />
      </button>
    );
  }

  if (kind === "video") {
    return <video className="max-h-[220px] w-full rounded-lg bg-slate-950" controls preload="metadata" src={url} />;
  }

  return <audio className="w-full" controls preload="metadata" src={url} />;
}

function ZipInlineImageGrid({
  entries,
  files,
  onSelectImage,
}: {
  readonly entries: readonly ZipPreviewEntry[];
  readonly files: readonly File[];
  readonly onSelectImage: (index: number) => void;
}) {
  const urls = useObjectUrls(files);

  return (
    <div className={cn("grid gap-2 p-2.5", entries.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
      {entries.map((entry, index) => (
        <div
          className="flex flex-col overflow-hidden rounded-md border border-border/70 bg-white"
          key={`${entry.path}-${index}`}
        >
          <button
            aria-label={`Full-size preview for ${entry.path}`}
            className="group flex h-24 w-full items-center justify-center p-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => onSelectImage(index)}
            style={CHECKERBOARD_STYLE}
            type="button"
          >
            {urls[index] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt={entry.path}
                className="max-h-full max-w-full object-contain transition-transform group-hover:scale-[1.02]"
                src={urls[index]}
              />
            ) : (
              <ImageIcon aria-hidden="true" className="size-4 text-slate-300" />
            )}
          </button>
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

function ZipInlineEntryRow({ entry, onPreview }: { readonly entry: ZipPreviewEntry; readonly onPreview?: () => void }) {
  return (
    <div className="flex items-center gap-2 px-2.5 py-2">
      <PreviewFileIcon kind={entry.kind} />
      {onPreview ? (
        <button
          className="min-w-0 flex-1 text-left transition-colors hover:text-primary focus-visible:text-primary focus-visible:outline-none"
          onClick={onPreview}
          type="button"
        >
          <div className="truncate text-[11.5px] font-medium text-slate-800">{entry.path}</div>
          <div className="text-[10.5px] text-slate-400 tabular-nums">
            {formatPreviewKindLabel(entry.file, entry.kind)} · {formatBytes(entry.size)}
          </div>
        </button>
      ) : (
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11.5px] font-medium text-slate-800">{entry.path}</div>
          <div className="text-[10.5px] text-slate-400 tabular-nums">
            {formatPreviewKindLabel(entry.file, entry.kind)} · {formatBytes(entry.size)}
          </div>
        </div>
      )}
      <div className="flex shrink-0 items-center gap-0.5">
        {onPreview ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={`Preview ${entry.name}`}
                onClick={onPreview}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <Eye aria-hidden="true" className="size-3.5 text-slate-500" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Preview</TooltipContent>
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
  );
}

function ZipInlineArchivePreview({
  file,
  onOpenEntry,
}: {
  readonly file: File;
  readonly onOpenEntry: (target: PreviewModalTarget) => void;
}) {
  const state = useGroupedZipInspection(file);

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

      {imageEntries.length > 0 ? (
        <ZipInlineImageGrid
          entries={imageEntries}
          files={imageFiles}
          onSelectImage={(index) => onOpenEntry({ kind: "image", files: imageFiles, selected: index })}
        />
      ) : null}

      {textEntries.length > 0 ? (
        <div
          className={cn("divide-y divide-border/50 bg-white", imageEntries.length > 0 && "border-t border-border/60")}
        >
          {textEntries.map((entry, index) => (
            <ZipInlineEntryRow
              entry={entry}
              key={`${entry.path}-${index}`}
              onPreview={() => onOpenEntry({ kind: "text", file: entry.file, language: entry.language })}
            />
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
          {otherEntries.map((entry, index) => {
            const target = entryToModalTarget(entry, imageFiles, -1);
            return (
              <ZipInlineEntryRow
                entry={entry}
                key={`${entry.path}-${index}`}
                onPreview={target ? () => onOpenEntry(target) : undefined}
              />
            );
          })}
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

function MultiImageGrid({
  files,
  onOpenImage,
}: {
  readonly files: readonly File[];
  readonly onOpenImage: (index: number) => void;
}) {
  const urls = useObjectUrls(files);

  return (
    <div className="grid grid-cols-2 gap-2.5 px-4 py-3">
      {files.map((file, index) => (
        <div className="flex flex-col gap-1.5" key={`${file.name}-${file.size}-${index}`}>
          <button
            aria-label={`Full-size preview for ${file.name}`}
            className="group overflow-hidden rounded-lg border border-border/70 transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => onOpenImage(index)}
            style={CHECKERBOARD_STYLE}
            type="button"
          >
            {urls[index] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt={file.name}
                className="aspect-[4/3] w-full object-contain p-1.5 transition-transform group-hover:scale-[1.02]"
                src={urls[index]}
              />
            ) : (
              <div className="flex aspect-[4/3] items-center justify-center text-slate-300">
                <ImageIcon aria-hidden="true" className="size-5" />
              </div>
            )}
          </button>
          <div className="flex items-center justify-between gap-1">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11.5px] font-medium text-slate-800">{file.name}</div>
              <div className="text-[10.5px] text-slate-400 tabular-nums">{formatBytes(file.size)}</div>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label={`Full-size preview for ${file.name}`}
                    onClick={() => onOpenImage(index)}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Maximize2 aria-hidden="true" className="size-3.5 text-slate-500" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Full-size preview</TooltipContent>
              </Tooltip>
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
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Top-Level FilesPayloadPreview
// ---------------------------------------------------------------------------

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
  const [modalTarget, setModalTarget] = useState<PreviewModalTarget | null>(null);
  const [archiveStack, setArchiveStack] = useState<readonly File[]>([]);

  useEffect(() => {
    setModalTarget(null);
    setArchiveStack([]);
  }, [files, defaultPreview, resetKey]);

  if (files.length === 0) {
    return <p className="px-4 py-4 text-xs text-slate-500">No files produced.</p>;
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const classified = files.map((file) => ({ file, kind: classifyPreviewFile(file) }));
  const allImages = classified.every((item) => item.kind === "image");
  const imageFiles = classified.filter((item) => item.kind === "image").map((item) => item.file);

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

  function closeModal() {
    setModalTarget(null);
    setArchiveStack([]);
  }

  function openRootTarget(target: PreviewModalTarget) {
    setArchiveStack([]);
    setModalTarget(target);
  }

  function openFileModal(file: File, kind: PreviewFileKind) {
    if (kind === "image") {
      const imageIndex = imageFiles.indexOf(file);
      openRootTarget({
        kind: "image",
        files: imageFiles.length > 0 ? imageFiles : [file],
        selected: imageIndex >= 0 ? imageIndex : 0,
      });
      return;
    }
    if (kind === "pdf") {
      openRootTarget({ kind: "pdf", file });
      return;
    }
    if (kind === "video") {
      openRootTarget({ kind: "video", file });
      return;
    }
    if (kind === "audio") {
      openRootTarget({ kind: "audio", file });
      return;
    }
    if (kind === "text") {
      openRootTarget({ kind: "text", file, language: inferPreviewLanguage(file.name, file.type) });
      return;
    }
    if (kind === "zip") {
      openRootTarget({ kind: "zip", file });
    }
  }

  function openFromArchive(parentZip: File, entryTarget: PreviewModalTarget) {
    setArchiveStack((prev) => [...prev, parentZip]);
    setModalTarget(entryTarget);
  }

  function returnToParentArchive() {
    if (archiveStack.length === 0) return;
    const parentZip = archiveStack[archiveStack.length - 1];
    setArchiveStack((prev) => prev.slice(0, -1));
    setModalTarget({ kind: "zip", file: parentZip });
  }

  const backAction =
    archiveStack.length > 0 ? (
      <Button onClick={returnToParentArchive} size="sm" type="button" variant="secondary">
        <ArrowLeft aria-hidden="true" className="size-3.5" />
        Back to archive
      </Button>
    ) : undefined;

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
        <MultiImageGrid
          files={files}
          onOpenImage={(index) => openRootTarget({ kind: "image", files, selected: index })}
        />
      ) : (
        <div className="divide-y divide-border/60">
          {classified.map(({ file, kind }, index) => {
            const key = `${file.name}-${file.size}-${index}`;
            const previewable = isPreviewableKind(kind);

            // Output nodes & Workflow Overview: PDF uses a shared useToolRun() session
            // between its inline page-1 thumbnail card and the full-size PdfViewer modal.
            if (defaultPreview && kind === "pdf") {
              return <PdfInlineRow file={file} key={key} />;
            }

            return (
              <div className="flex flex-col" key={key}>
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
                            aria-label={defaultPreview ? `Full-size preview for ${file.name}` : `Preview ${file.name}`}
                            onClick={() => openFileModal(file, kind)}
                            size="icon-xs"
                            type="button"
                            variant="ghost"
                          >
                            {defaultPreview ? (
                              <Maximize2 aria-hidden="true" className="size-3.5 text-slate-500" />
                            ) : (
                              <Eye aria-hidden="true" className="size-3.5 text-slate-500" />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{defaultPreview ? "Full-size preview" : "Preview"}</TooltipContent>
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

                {defaultPreview && kind !== "other" && kind !== "pdf" ? (
                  <div className="px-4 pb-3">
                    {kind === "zip" ? (
                      <ZipInlineArchivePreview file={file} onOpenEntry={openRootTarget} />
                    ) : kind === "text" ? (
                      <TextFilePreview
                        file={file}
                        language={inferPreviewLanguage(file.name, file.type)}
                        maxBytes={TEXT_PREVIEW_MAX_BYTES}
                      />
                    ) : (
                      <InlineMediaPreview
                        file={file}
                        kind={kind}
                        onOpenImage={kind === "image" ? () => openFileModal(file, "image") : undefined}
                      />
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {/* Unified Full-Size MediaPreview Modal */}
      {modalTarget?.kind === "image" ? (
        <ImagePreviewModal
          backAction={backAction}
          files={modalTarget.files}
          onClose={closeModal}
          onSelect={(selected) => setModalTarget((prev) => (prev?.kind === "image" ? { ...prev, selected } : prev))}
          selected={modalTarget.selected}
        />
      ) : modalTarget?.kind === "pdf" ? (
        <StandalonePdfPreviewModal backAction={backAction} file={modalTarget.file} onClose={closeModal} />
      ) : modalTarget?.kind === "video" ? (
        <VideoPreviewModal backAction={backAction} file={modalTarget.file} onClose={closeModal} />
      ) : modalTarget?.kind === "audio" ? (
        <AudioPreviewModal backAction={backAction} file={modalTarget.file} onClose={closeModal} />
      ) : modalTarget?.kind === "text" ? (
        <TextFilePreviewModal
          backAction={backAction}
          file={modalTarget.file}
          language={modalTarget.language}
          onClose={closeModal}
        />
      ) : modalTarget?.kind === "zip" ? (
        <ZipArchivePreviewModal
          backAction={backAction}
          file={modalTarget.file}
          onClose={closeModal}
          onOpenEntry={(entryTarget) => openFromArchive(modalTarget.file, entryTarget)}
        />
      ) : null}
    </div>
  );
}

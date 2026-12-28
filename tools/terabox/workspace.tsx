"use client";

import { useFormatter, useTranslations } from "next-intl";
import {
  Download,
  ExternalLink,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  FolderOpen,
  Link,
  Lock,
  Play,
  PlayCircle,
  RotateCw,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { Stack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Button,
  Caption,
  CodeBlock,
  FieldError,
  FieldLabel,
  Input,
  Muted,
  Strong,
  Tabs,
  TabsList,
  TabsTrigger,
  ToolActionButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { formatBytes } from "@/utils/bytes";
import {
  validateTeraBoxShareUrl,
  type TeraBoxFileItem,
  type TeraBoxFileKind,
  type TeraBoxResolveResponse,
} from "@/tools/terabox/contracts";
import { readTeraBoxShare } from "./result";

type Translate = ReturnType<typeof useTranslations>;
type HlsQuality = "360" | "480";

const HLS_MIME = "application/vnd.apple.mpegurl";
const PREVIEW_HEADER = "X-TeraBox-Preview-Seconds";

function FileKindIcon({ kind, className = "size-4 shrink-0" }: { kind: TeraBoxFileKind; className?: string }) {
  const Icon =
    kind === "video"
      ? FileVideo
      : kind === "audio"
        ? FileAudio
        : kind === "image"
          ? FileImage
          : kind === "pdf" || kind === "text"
            ? FileText
            : FolderOpen;
  return <Icon aria-hidden="true" className={className} />;
}

function fileTypeLabel(t: Translate, file: TeraBoxFileItem): string {
  return file.extension
    ? t("workspace.fileTypeWithExtension", { extension: file.extension.toUpperCase(), kind: file.kind })
    : t("workspace.fileType", { kind: file.kind });
}

function parsePreviewSeconds(value: string | null | undefined): number | null {
  const seconds = Number.parseInt(value ?? "", 10);
  return Number.isFinite(seconds) ? seconds : null;
}

// One stable 16:9 frame shared by placeholder, loading, error and playing states.
const FRAME_SIZE = "aspect-video w-full max-h-[min(60vh,460px)]";
const VIEWER_FRAME = `${FRAME_SIZE} bg-black`;

export const TEXT_PREVIEW_BYTES = 1024 * 1024;

/** Read at most `maxBytes` of a text response (the request also asks for that range) and decode it as UTF-8. */
export async function readTextPreview(
  response: Response,
  maxBytes = TEXT_PREVIEW_BYTES,
): Promise<{ text: string; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { text: "", truncated: false };
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.byteLength, maxBytes - length);
    bytes.set(value.subarray(0, take), length);
    length += take;
    if (take < value.byteLength || length === maxBytes) {
      truncated = take < value.byteLength || !(await reader.read()).done;
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  return { text: new TextDecoder().decode(bytes.subarray(0, length)), truncated };
}

function TextViewer({
  file,
  src,
  onError,
}: {
  file: TeraBoxFileItem;
  src: string;
  onError: (message: string) => void;
}) {
  const t = useTranslations("Tool.runtime");
  const [preview, setPreview] = useState<{ text: string; truncated: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(src, { headers: { Range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` }, signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return readTextPreview(response);
      })
      .then((next) => setPreview({ text: next.text, truncated: next.truncated || file.sizeBytes > TEXT_PREVIEW_BYTES }))
      .catch(() => {
        if (!controller.signal.aborted) onError(t("workspace.textFailed"));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch only when the file stream changes
  }, [src]);

  return (
    <div className={`${FRAME_SIZE} flex flex-col overflow-hidden rounded-lg bg-card text-foreground`}>
      {preview ? (
        <>
          <CodeBlock className="m-0 min-h-0 flex-1 overflow-auto rounded-none" data-language={file.extension}>
            <SyntaxHighlight code={preview.text} language={file.extension} />
          </CodeBlock>
          {preview.truncated ? (
            <Caption className="block border-t border-border px-3 py-2 text-muted-foreground" role="status">
              {t("workspace.textTruncated", { size: formatBytes(TEXT_PREVIEW_BYTES) })}
            </Caption>
          ) : null}
        </>
      ) : (
        <Muted className="m-auto" role="status">
          {t("workspace.textLoading")}
        </Muted>
      )}
    </div>
  );
}

/** Full image from the file stream; TeraBox's large CDN thumbnail stands in when there is no stream or it fails. */
function ImageViewer({
  file,
  src,
  onError,
}: {
  file: TeraBoxFileItem;
  src: string;
  onError: (message: string) => void;
}) {
  const t = useTranslations("Tool.runtime");
  const [current, setCurrent] = useState(src);
  const showingThumbnail = current === file.thumbnailUrl;
  return (
    <div className={`${FRAME_SIZE} flex flex-col items-center justify-center gap-2`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- signed media proxy or TeraBox CDN thumbnail */}
      <img
        alt={file.name}
        className="min-h-0 w-full flex-1 object-contain"
        onError={() => {
          if (file.thumbnailUrl && !showingThumbnail) setCurrent(file.thumbnailUrl);
          else onError(t("workspace.imageFailed"));
        }}
        src={current}
      />
      {showingThumbnail ? <Caption className="text-on-ink-muted">{t("workspace.thumbnailPreview")}</Caption> : null}
    </div>
  );
}

/** HLS player: Safari plays natively; elsewhere hls.js loads only once the viewer starts playback. */
function HlsVideoPlayer({
  src,
  quality,
  poster,
  onFatalError,
}: {
  src: string;
  quality: HlsQuality;
  poster: string | null;
  onFatalError: (message: string) => void;
}) {
  const t = useTranslations("Tool.runtime");
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<{ destroy: () => void } | null>(null);
  const [started, setStarted] = useState(false);
  const [qualityUnavailable, setQualityUnavailable] = useState(false);
  const [previewSeconds, setPreviewSeconds] = useState<number | null>(null);
  const qualitySrc = `${src}?quality=${quality}`;

  useEffect(() => () => hlsRef.current?.destroy(), []);

  // Quality change while playing: reload the stream and resume where the viewer was.
  useEffect(() => {
    if (started) void load(videoRef.current?.currentTime ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the selected stream changes
  }, [qualitySrc]);

  function handleStreamFailure(status: number | undefined) {
    if (status === 422) setQualityUnavailable(true);
    else onFatalError(t("workspace.playbackFailed"));
  }

  async function load(resumeAt: number) {
    const video = videoRef.current;
    if (!video) return;
    hlsRef.current?.destroy();
    hlsRef.current = null;
    setQualityUnavailable(false);
    setPreviewSeconds(null);

    if (video.canPlayType(HLS_MIME)) {
      video.src = qualitySrc;
      if (resumeAt > 0)
        video.addEventListener(
          "loadedmetadata",
          () => {
            video.currentTime = resumeAt;
          },
          { once: true },
        );
      fetch(qualitySrc, { method: "HEAD" })
        .then((response) => setPreviewSeconds(parsePreviewSeconds(response.headers.get(PREVIEW_HEADER))))
        .catch(() => undefined);
    } else {
      try {
        const { default: Hls } = await import("hls.js");
        if (videoRef.current !== video) return;
        if (!Hls.isSupported()) {
          onFatalError(t("workspace.hlsUnsupported"));
          return;
        }
        const hls = new Hls({ startPosition: resumeAt > 0 ? resumeAt : -1 });
        hlsRef.current = hls;
        hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
          const details = data.networkDetails as { getResponseHeader?: (name: string) => string | null } | null;
          setPreviewSeconds(parsePreviewSeconds(details?.getResponseHeader?.(PREVIEW_HEADER)));
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) handleStreamFailure(data.response?.code);
        });
        hls.loadSource(qualitySrc);
        hls.attachMedia(video);
      } catch {
        onFatalError(t("workspace.playbackFailed"));
        return;
      }
    }
    void video.play().catch(() => undefined);
  }

  function handleNativeError() {
    fetch(qualitySrc, { method: "HEAD" })
      .then((response) => handleStreamFailure(response.status))
      .catch(() => handleStreamFailure(undefined));
  }

  return (
    <div className="w-full">
      <div className={`relative ${VIEWER_FRAME}`}>
        <video
          className="h-full w-full object-contain"
          controls={started}
          onError={handleNativeError}
          playsInline
          poster={poster ?? undefined}
          preload="none"
          ref={videoRef}
        />
        {!started ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Button
              onClick={() => {
                setStarted(true);
                void load(0);
              }}
            >
              <Play aria-hidden="true" />
              {t("workspace.playVideo")}
            </Button>
          </div>
        ) : null}
      </div>
      {qualityUnavailable ? (
        <p className="mt-3 text-sm text-validation" role="alert">
          {t("workspace.qualityUnavailable")}
        </p>
      ) : null}
      {previewSeconds !== null ? (
        <p className="mt-2 text-sm text-on-ink-muted" role="status">
          {t("workspace.previewLimited", { seconds: previewSeconds })}
        </p>
      ) : null}
    </div>
  );
}

function DirectViewer({
  file,
  src,
  onError,
}: {
  file: TeraBoxFileItem;
  src: string;
  onError: (message: string) => void;
}) {
  const t = useTranslations("Tool.runtime");
  if (file.kind === "video")
    return (
      <video
        className={`${VIEWER_FRAME} object-contain`}
        controls
        onError={() => onError(t("workspace.videoFailed"))}
        playsInline
        poster={file.thumbnailUrl ?? undefined}
        preload="metadata"
        src={src}
      />
    );
  if (file.kind === "audio")
    return (
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-xl bg-card p-6 text-center text-foreground">
        <FileAudio aria-hidden="true" className="size-8 text-primary" />
        <Strong className="[overflow-wrap:anywhere]">{file.name}</Strong>
        <audio
          className="w-full"
          controls
          onError={() => onError(t("workspace.audioFailed"))}
          preload="metadata"
          src={src}
        />
      </div>
    );
  if (file.kind === "image") return <ImageViewer file={file} onError={onError} src={src} />;
  if (file.kind === "text") return <TextViewer file={file} onError={onError} src={src} />;
  return <iframe className={`${FRAME_SIZE} rounded-lg bg-white`} src={src} title={file.name} />;
}

function ShareViewer({
  share,
  refreshDisabled,
  onRefresh,
}: {
  share: TeraBoxResolveResponse;
  refreshDisabled: boolean;
  onRefresh: () => void;
}) {
  const t = useTranslations("Tool.runtime");
  const format = useFormatter();
  const noteId = useId();
  const [selectedId, setSelectedId] = useState(share.files[0]!.id);
  const [quality, setQuality] = useState<HlsQuality>("480");
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [downloadStartedId, setDownloadStartedId] = useState<string | null>(null);
  const file = share.files.find((item) => item.id === selectedId) ?? share.files[0]!;

  // Videos use TeraBox's HLS transcode when there is one (lighter, quality choice, covers MKV); every other
  // previewable file streams the original. Images fall back to TeraBox's large thumbnail without a stream.
  const hlsUrl = file.hlsUrl;
  const directUrl = hlsUrl || !file.playableInline ? null : file.streamUrl;
  const previewUrl = directUrl ?? (!hlsUrl && file.kind === "image" ? file.thumbnailUrl : null);
  const canWatch = Boolean(previewUrl || hlsUrl);
  const downloadNote = file.hlsUrl ? t("workspace.downloadUnavailableWatch") : t("workspace.downloadUnavailable");
  const expiresAt = new Date(share.expiresAt);
  const expiry = Number.isFinite(expiresAt.getTime())
    ? format.dateTime(expiresAt, { hour: "2-digit", minute: "2-digit" })
    : t("workspace.shortLived");

  function select(next: TeraBoxFileItem) {
    setSelectedId(next.id);
    setPlaybackError(null);
    setDownloadStartedId(null);
  }

  function download(target: TeraBoxFileItem) {
    if (!target.downloadUrl) return;
    setDownloadStartedId(target.id);
    const link = document.createElement("a");
    link.href = target.downloadUrl;
    link.download = target.name;
    link.rel = "noopener noreferrer";
    document.body.append(link);
    link.click();
    link.remove();
  }

  const refreshButton = (
    <Button disabled={refreshDisabled} onClick={onRefresh} size="sm" variant="outline">
      <RotateCw aria-hidden="true" />
      {t("workspace.refreshLinks")}
    </Button>
  );

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.65fr)_minmax(18rem,1fr)] overflow-hidden max-[64rem]:flex max-[64rem]:flex-col max-[64rem]:overflow-y-auto">
      <WorkspaceSurface
        actions={
          hlsUrl ? (
            <Tabs onValueChange={(value) => setQuality(value as HlsQuality)} value={quality}>
              <TabsList aria-label={t("workspace.quality")} variant="pills">
                <TabsTrigger value="360">360p</TabsTrigger>
                <TabsTrigger value="480">480p</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : directUrl ? (
            <a
              className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
              href={directUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              {t("workspace.openRawStream")}
              <ExternalLink aria-hidden="true" className="size-3" />
            </a>
          ) : undefined
        }
        className="h-full border-r border-border max-[64rem]:h-auto max-[64rem]:min-h-96 max-[64rem]:shrink-0 max-[64rem]:border-r-0 max-[64rem]:border-b"
        purpose="preview"
        title={t("workspace.viewer")}
      >
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-surface-ink p-3 max-[64rem]:min-h-80">
          {canWatch && !playbackError ? (
            hlsUrl ? (
              <HlsVideoPlayer
                key={hlsUrl}
                onFatalError={setPlaybackError}
                poster={file.thumbnailUrl}
                quality={quality}
                src={hlsUrl}
              />
            ) : (
              <DirectViewer file={file} key={previewUrl} onError={setPlaybackError} src={previewUrl!} />
            )
          ) : (
            <div
              className={`${VIEWER_FRAME} flex flex-col items-center justify-center gap-3 p-6 text-center text-on-ink`}
            >
              {file.thumbnailUrl && !playbackError ? (
                // eslint-disable-next-line @next/next/no-img-element -- TeraBox CDN thumbnail
                <img alt="" className="max-h-40 max-w-full rounded object-contain" src={file.thumbnailUrl} />
              ) : (
                <FileKindIcon className="size-8" kind={file.kind} />
              )}
              <Strong className="text-on-ink">
                {playbackError ? t("workspace.playbackUnavailable") : t("workspace.previewUnavailable")}
              </Strong>
              <p className="text-sm leading-relaxed text-on-ink-muted">
                {playbackError ??
                  (!file.downloadUrl
                    ? downloadNote
                    : file.kind === "video" && file.extension
                      ? t("workspace.formatNotPlayable", { extension: file.extension })
                      : t("workspace.downloadToOpen"))}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {file.downloadUrl ? (
                  <Button onClick={() => download(file)} size="sm">
                    <Download aria-hidden="true" />
                    {t("workspace.download")}
                  </Button>
                ) : null}
                {playbackError ? refreshButton : null}
              </div>
            </div>
          )}
        </div>
      </WorkspaceSurface>

      <WorkspaceSurface
        actions={refreshButton}
        className="h-full max-[64rem]:h-auto max-[64rem]:shrink-0"
        purpose="inspector"
        scroll="content"
        title={t("workspace.details")}
      >
        <div className="space-y-4 p-4">
          <div className="min-w-0 space-y-1">
            <Strong className="block [overflow-wrap:anywhere]">{file.name}</Strong>
            <Caption className="block text-muted-foreground">
              {[
                fileTypeLabel(t, file),
                file.sizeBytes > 0 ? formatBytes(file.sizeBytes) : null,
                share.files.length > 1 ? t("workspace.fileCount", { count: share.files.length }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Caption>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
            {[
              [t("workspace.type"), fileTypeLabel(t, file)],
              [t("workspace.fileSize"), file.sizeBytes > 0 ? formatBytes(file.sizeBytes) : t("workspace.unknownSize")],
              [
                t("workspace.viewerStatus"),
                canWatch
                  ? t("workspace.supported")
                  : file.downloadUrl
                    ? t("workspace.downloadOnly")
                    : t("workspace.unavailable"),
              ],
              [t("workspace.linksExpire"), expiry],
            ].map(([term, value]) => (
              <div className="min-w-0" key={term}>
                <dt>
                  <Caption className="text-muted-foreground">{term}</Caption>
                </dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <Muted>{t("workspace.linksExplained")}</Muted>
          <div className="space-y-2 border-t border-border pt-4">
            <Button
              aria-describedby={file.downloadUrl ? undefined : noteId}
              disabled={!file.downloadUrl}
              onClick={() => download(file)}
            >
              <Download aria-hidden="true" />
              {file.sizeBytes > 0
                ? t("workspace.downloadSized", { size: formatBytes(file.sizeBytes) })
                : t("workspace.download")}
            </Button>
            {!file.downloadUrl ? (
              <Caption className="block text-muted-foreground" id={noteId}>
                {downloadNote}
              </Caption>
            ) : null}
            {downloadStartedId === file.id ? (
              <Caption aria-live="polite" className="block text-muted-foreground" role="status">
                {t("workspace.downloadStarted", { name: file.name })}
              </Caption>
            ) : null}
          </div>
        </div>
        {share.files.length > 1 ? (
          <section aria-labelledby={`${noteId}-files`} className="border-t border-border">
            <Strong className="block px-4 pt-3 pb-2 text-sm" id={`${noteId}-files`}>
              {t("workspace.filesInShare", { count: share.files.length })}
            </Strong>
            <ul className="divide-y divide-border">
              {share.files.map((item) => (
                <li key={item.id}>
                  <Button
                    aria-current={item.id === file.id ? "true" : undefined}
                    className={cn(
                      "h-auto w-full justify-start gap-3 rounded-none px-4 py-3 text-start text-base font-normal whitespace-normal focus-visible:ring-inset focus-visible:ring-offset-0 active:scale-100",
                      item.id === file.id ? "bg-accent/70" : "hover:bg-muted/60",
                    )}
                    onClick={() => select(item)}
                    type="button"
                    variant="ghost"
                  >
                    {item.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        alt=""
                        className="h-8 w-11 shrink-0 rounded object-cover"
                        height={32}
                        src={item.thumbnailUrl}
                        width={44}
                      />
                    ) : (
                      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
                        <FileKindIcon kind={item.kind} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{item.name}</span>
                      <Caption className="block text-muted-foreground">
                        {fileTypeLabel(t, item)}
                        {item.sizeBytes > 0 ? ` · ${formatBytes(item.sizeBytes)}` : ""}
                      </Caption>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </WorkspaceSurface>
    </div>
  );
}

export default function TeraBoxWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Tool.runtime");
  const tw = useTranslations("Workbench");
  const urlId = useId();
  const passwordId = useId();
  const urlInput = useRef<HTMLInputElement>(null);
  const [urlTouched, setUrlTouched] = useState(false);
  const urlError = validateTeraBoxShareUrl(props.input.text) ? t("errors.invalid-url") : null;
  const visibleUrlError = urlTouched && props.input.text.trim() ? urlError : null;
  const share = readTeraBoxShare(props.result);
  const running = Boolean(props.running || props.primaryAction?.running);
  const state = props.error ? "error" : running ? "loading" : "empty";
  const canRun = Boolean(props.primaryAction && !props.primaryAction.disabled && !urlError && !running);
  const actionLabel = t("workspace.viewFiles");
  const [pasteSupported, setPasteSupported] = useState(false);
  const [pastePending, setPastePending] = useState(false);
  const [pasteFailed, setPasteFailed] = useState(false);
  const pendingRun = useRef<string | null>(null);

  useEffect(() => {
    setPasteSupported(typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function");
  }, []);
  useEffect(() => setPasteFailed(false), [props.input.text]);
  // onRun takes no input, so a pasted link runs only once the runtime holds it.
  useEffect(() => {
    if (pendingRun.current === null || pendingRun.current !== props.input.text || !canRun) return;
    pendingRun.current = null;
    props.primaryAction?.onRun();
  }, [props.input.text, canRun]);

  const applyPastedLink = (raw: string) => {
    const text = raw.trim().slice(0, 2048);
    setUrlTouched(true);
    pendingRun.current = validateTeraBoxShareUrl(text) ? null : text;
    props.onInputChange({ ...props.input, text });
  };
  const pasteFromClipboard = async () => {
    if (pastePending) return;
    setPasteFailed(false);
    setPastePending(true);
    try {
      applyPastedLink(await navigator.clipboard.readText());
    } catch {
      setPasteFailed(true);
    } finally {
      setPastePending(false);
    }
  };

  useEffect(() => {
    props.onToolbarActionsChange?.({ primaryActionInWorkspace: true, primaryActionLabel: actionLabel });
    return () => props.onToolbarActionsChange?.(null);
  }, [actionLabel, props.onToolbarActionsChange]);

  return (
    <Stack className="h-full">
      <form
        className="shrink-0 space-y-2 border-b border-border p-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setUrlTouched(true);
          if (canRun) props.primaryAction?.onRun();
        }}
      >
        <div className="grid min-w-0 items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(10rem,14rem)_auto]">
          <div className="min-w-0 space-y-1.5">
            <FieldLabel htmlFor={urlId} required>
              {t("workspace.shareLink")}
            </FieldLabel>
            <Input
              aria-describedby={`${urlId}-feedback`}
              aria-invalid={Boolean(visibleUrlError)}
              autoCapitalize="none"
              autoComplete="off"
              disabled={props.disabled || running}
              id={urlId}
              inputMode="url"
              leadingIcon={<Link />}
              maxLength={2048}
              onBlur={() => setUrlTouched(true)}
              onChange={(event) => {
                pendingRun.current = null;
                props.onInputChange({ ...props.input, text: event.target.value });
              }}
              onPaste={(event) => {
                event.preventDefault();
                applyPastedLink(event.clipboardData.getData("text"));
              }}
              placeholder="https://1024terabox.com/s/1…"
              ref={urlInput}
              required
              spellCheck={false}
              type="text"
              value={props.input.text}
              trailingAction={
                pasteSupported ? (
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <ToolActionButton
                          action="paste"
                          aria-busy={pastePending || undefined}
                          aria-label={tw(pasteFailed ? "pasteIntoFailed" : "pasteInto", {
                            label: t("workspace.shareLink"),
                          })}
                          disabled={props.disabled || running || pastePending}
                          iconOnly
                          onClick={() => void pasteFromClipboard()}
                          type="button"
                        >
                          {tw(pastePending ? "pasting" : pasteFailed ? "pasteFailed" : "paste")}
                        </ToolActionButton>
                      </TooltipTrigger>
                      <TooltipContent>{tw("paste")}</TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                ) : undefined
              }
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <FieldLabel htmlFor={passwordId}>{t("workspace.sharePassword")}</FieldLabel>
            <Input
              autoComplete="off"
              disabled={props.disabled || running}
              id={passwordId}
              leadingIcon={<Lock />}
              maxLength={32}
              onChange={(event) => props.onInputChange({ ...props.input, secondary: event.target.value })}
              placeholder={t("workspace.passwordPlaceholder")}
              spellCheck={false}
              type="text"
              value={props.input.secondary ?? ""}
            />
          </div>
          {running ? (
            <Button
              disabled={!props.primaryAction?.onCancel}
              onClick={(event) => {
                // Cancelling turns this control back into the submit button; keep this click from submitting it.
                event.preventDefault();
                props.primaryAction?.onCancel?.();
              }}
              type="button"
              variant="outline"
            >
              {t("workspace.cancel")}
            </Button>
          ) : (
            <Button disabled={!canRun} type="submit">
              <PlayCircle aria-hidden="true" />
              {actionLabel}
            </Button>
          )}
        </div>
        {visibleUrlError ? (
          <FieldError id={`${urlId}-feedback`}>{visibleUrlError}</FieldError>
        ) : (
          <Caption className="block text-muted-foreground" id={`${urlId}-feedback`}>
            {t("workspace.supportedHosts")}
          </Caption>
        )}
      </form>

      {share && !running ? (
        <ShareViewer
          key={`${share.shareKey}:${share.expiresAt}`}
          onRefresh={() => props.primaryAction?.onRun()}
          refreshDisabled={!canRun}
          share={share}
        />
      ) : (
        <WorkspaceSurface
          className="min-h-0 flex-1"
          purpose="preview"
          state={state}
          stateAction={
            props.error ? (
              <Button onClick={() => urlInput.current?.focus()} variant="outline">
                {t("workspace.editLink")}
              </Button>
            ) : undefined
          }
          stateDescription={props.error ?? (running ? t("workspace.loadingHelp") : t("workspace.emptyHelp"))}
          stateIcon={!running && !props.error ? <PlayCircle aria-hidden="true" /> : undefined}
          stateTitle={
            props.error ? t("workspace.failedTitle") : running ? t("workspace.loadingTitle") : t("workspace.emptyTitle")
          }
          title={t("workspace.viewer")}
        />
      )}
    </Stack>
  );
}

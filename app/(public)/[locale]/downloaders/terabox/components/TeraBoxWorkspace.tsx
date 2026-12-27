"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  FolderOpen,
  Globe2,
  Link,
  ListChecks,
  Lock,
  Play,
  RotateCw,
} from "lucide-react";
import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import { formatFileSize } from "@/components/ui/components/file-chip";
import { HowItWorks } from "@/components/ui/components/patterns";
import {
  AccountNavigation,
  BackButton,
  Badge,
  Button,
  Card,
  ContentState,
  Input,
  Label,
  List,
  Overline,
  Tabs,
  TabsList,
  TabsTrigger,
  Toaster,
  ToolPageShell,
  toast,
  type AccountNavigationProps,
} from "@/components/ui/index.tsx";
import {
  validateTeraBoxShareUrl,
  type TeraBoxErrorCode,
  type TeraBoxErrorPayload,
  type TeraBoxFileItem,
  type TeraBoxFileKind,
  type TeraBoxResolveResponse,
} from "@/lib/downloaders/terabox/contracts";

interface TeraBoxWorkspaceProps {
  account: AccountNavigationProps;
  downloadersHref: string;
}

type ViewMode = "entry" | "resolving" | "ready" | "error";

interface WorkspaceError {
  code: TeraBoxErrorCode;
  message: string;
  retryable: boolean;
}

function FileKindIcon({ kind, className = "size-4 shrink-0" }: { kind: TeraBoxFileKind; className?: string }) {
  switch (kind) {
    case "video":
      return <FileVideo aria-hidden="true" className={className} />;
    case "audio":
      return <FileAudio aria-hidden="true" className={className} />;
    case "image":
      return <FileImage aria-hidden="true" className={className} />;
    case "pdf":
      return <FileText aria-hidden="true" className={className} />;
    default:
      return <FolderOpen aria-hidden="true" className={className} />;
  }
}

function fileTypeLabel(file: TeraBoxFileItem): string {
  const ext = file.extension ? file.extension.toUpperCase() : "";
  switch (file.kind) {
    case "video":
      return ext ? `${ext} video` : "Video";
    case "audio":
      return ext ? `${ext} audio` : "Audio";
    case "image":
      return ext ? `${ext} image` : "Image";
    case "pdf":
      return "PDF document";
    default:
      return ext ? `${ext} file` : "File";
  }
}

const HLS_MIME = "application/vnd.apple.mpegurl";
const HLS_PLAYBACK_ERROR =
  "This video could not be played in your browser right now. Click Refresh links to get a fresh stream, or try again later.";

interface HlsVideoPlayerProps {
  src: string;
  quality: HlsQuality;
  poster: string | null;
  onFatalError: (message: string) => void;
}

type HlsQuality = "360" | "480";
const QUALITY_UNAVAILABLE_MESSAGE = "This quality isn't available for this video. Choose a lower quality.";
const PREVIEW_HEADER = "X-TeraBox-Preview-Seconds";

function parsePreviewSeconds(value: string | null | undefined): number | null {
  const seconds = Number.parseInt(value ?? "", 10);
  return Number.isFinite(seconds) ? seconds : null;
}

/** HLS player: Safari plays natively; elsewhere hls.js is loaded only once the user starts playback. */
function HlsVideoPlayer({ src, quality, poster, onFatalError }: HlsVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<{ destroy: () => void } | null>(null);
  const [started, setStarted] = useState(false);
  const [qualityError, setQualityError] = useState<string | null>(null);
  const [previewSeconds, setPreviewSeconds] = useState<number | null>(null);
  const qualitySrc = `${src}?quality=${quality}`;

  useEffect(() => () => hlsRef.current?.destroy(), []);

  // Quality change while playing: reload the stream and resume where the viewer was.
  useEffect(() => {
    if (started) void load(videoRef.current?.currentTime ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the selected stream changes
  }, [qualitySrc]);

  function handleStreamFailure(status: number | undefined) {
    if (status === 422) setQualityError(QUALITY_UNAVAILABLE_MESSAGE);
    else onFatalError(HLS_PLAYBACK_ERROR);
  }

  async function load(resumeAt: number) {
    const video = videoRef.current;
    if (!video) return;
    hlsRef.current?.destroy();
    hlsRef.current = null;
    setQualityError(null);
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
        .then((res) => setPreviewSeconds(parsePreviewSeconds(res.headers.get(PREVIEW_HEADER))))
        .catch(() => undefined);
    } else {
      try {
        const { default: Hls } = await import("hls.js");
        if (videoRef.current !== video) return;
        if (!Hls.isSupported()) {
          onFatalError(
            "Your browser cannot play this video stream. Try a recent version of Chrome, Edge, Firefox, or Safari.",
          );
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
        onFatalError(HLS_PLAYBACK_ERROR);
        return;
      }
    }
    void video.play().catch(() => undefined);
  }

  async function startPlayback() {
    setStarted(true);
    await load(0);
  }

  function handleNativeError() {
    fetch(qualitySrc, { method: "HEAD" })
      .then((res) => handleStreamFailure(res.status))
      .catch(() => handleStreamFailure(undefined));
  }

  return (
    <div className="w-full">
      <div className="relative w-full">
        <video
          ref={videoRef}
          controls={started}
          playsInline
          preload="none"
          poster={poster ?? undefined}
          className="max-h-[460px] w-full rounded-lg bg-black"
          onError={handleNativeError}
        />
        {!started && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Button size="md" onClick={() => void startPlayback()}>
              <Play aria-hidden="true" className="size-4" />
              Play video
            </Button>
          </div>
        )}
      </div>
      {qualityError && (
        <p role="alert" className="mt-3 text-sm text-validation">
          {qualityError}
        </p>
      )}
      {previewSeconds !== null && (
        <p className="mt-2 text-sm text-on-ink-muted">
          TeraBox is only allowing a {previewSeconds}-second preview of this video right now. This is a limit on
          TeraBox&apos;s free access, not a problem with the link — try again later.
        </p>
      )}
    </div>
  );
}

export function TeraBoxWorkspace({ account, downloadersHref }: TeraBoxWorkspaceProps) {
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [url, setUrl] = useState("");
  const [password, setPassword] = useState("");
  const [showPasswordField, setShowPasswordField] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const [mode, setMode] = useState<ViewMode>("entry");
  const [result, setResult] = useState<TeraBoxResolveResponse | null>(null);
  const [selectedFileId, setSelectedFileId] = useState<string>("");
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [quality, setQuality] = useState<HlsQuality>("480");
  const [requestedDownloadId, setRequestedDownloadId] = useState<string | null>(null);
  const [error, setError] = useState<WorkspaceError | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const activeFile = result?.files.find((item) => item.id === selectedFileId) ?? result?.files[0] ?? null;

  async function resolveShare(overridePassword?: string) {
    const trimmedUrl = url.trim();
    const validation = validateTeraBoxShareUrl(trimmedUrl);
    if (validation) {
      setFieldError(validation);
      inputRef.current?.focus();
      return false;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setFieldError("");
    setError(null);
    setPlaybackError(null);
    setRequestedDownloadId(null);
    setMode("resolving");

    try {
      const response = await fetch("/api/downloads/terabox/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: trimmedUrl,
          password: (overridePassword ?? password).trim() || undefined,
        }),
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => null)) as TeraBoxResolveResponse | TeraBoxErrorPayload | null;

      if (!response.ok || !payload || !("files" in payload)) {
        const errPayload = payload as TeraBoxErrorPayload | null;
        const code = errPayload?.code ?? "UPSTREAM_FAILED";
        const message = errPayload?.error ?? "Could not load files from that TeraBox link.";

        if (code === "PASSWORD_REQUIRED") {
          setShowPasswordField(true);
          setMode("entry");
          setFieldError(message);
          toast.error("Share password required", { description: message });
          requestAnimationFrame(() => passwordRef.current?.focus());
          return false;
        }

        if (code === "INVALID_URL") {
          setMode("entry");
          setFieldError(message);
          inputRef.current?.focus();
          return false;
        }

        setError({
          code,
          message,
          retryable: errPayload?.retryable ?? response.status >= 500,
        });
        setMode("error");
        toast.error("Could not load TeraBox share", { description: message });
        return false;
      }

      setResult(payload);
      setSelectedFileId(payload.files[0]?.id ?? "");
      setMode("ready");
      return true;
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return false;
      const message = "Network error while checking this TeraBox link. Please try again.";
      setError({ code: "UPSTREAM_FAILED", message, retryable: true });
      setMode("error");
      toast.error("Request interrupted", { description: message });
      return false;
    }
  }

  function handleCancelResolve() {
    abortRef.current?.abort();
    abortRef.current = null;
    setMode("entry");
  }

  function handleResetToEntry() {
    abortRef.current?.abort();
    abortRef.current = null;
    setResult(null);
    setSelectedFileId("");
    setPlaybackError(null);
    setRequestedDownloadId(null);
    setError(null);
    setMode("entry");
  }

  function handleSelectFile(file: TeraBoxFileItem) {
    setSelectedFileId(file.id);
    setPlaybackError(null);
    setRequestedDownloadId(null);
  }

  function triggerDownload(file: TeraBoxFileItem) {
    if (!file.downloadUrl) return;
    setRequestedDownloadId(file.id);
    const link = document.createElement("a");
    link.href = file.downloadUrl;
    link.download = file.name;
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  const errorTitle =
    error?.code === "VERIFICATION_REQUIRED"
      ? "TeraBox verification required"
      : error?.code === "RATE_LIMITED"
        ? "Rate limit reached"
        : "Could not load share link";

  // Prefer the original file stream; fall back to TeraBox's HLS transcode (which also covers MKV and similar).
  const directStreamUrl = activeFile?.playableInline && activeFile.streamUrl ? activeFile.streamUrl : null;
  const hlsUrl = directStreamUrl ? null : (activeFile?.hlsUrl ?? null);
  const canWatch = Boolean(directStreamUrl || hlsUrl);
  const downloadUnavailableNote = activeFile?.hlsUrl
    ? "Download isn't available for this file yet — you can watch it here."
    : "Download isn't available for this file yet.";

  const expiryDate = result?.expiresAt ? new Date(result.expiresAt) : null;
  const expiryLabel =
    expiryDate && Number.isFinite(expiryDate.getTime())
      ? expiryDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : null;

  return (
    <>
      <Toaster />
      <ToolPageShell
        account={account}
        badge={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Badge className="border-0 bg-accent text-primary" variant="secondary">
              VIEW &amp; DOWNLOAD
            </Badge>
            <Badge className="border-0 bg-accent text-primary" variant="secondary">
              <Globe2 aria-hidden="true" className="size-3" />
              STREAMED ONLINE
            </Badge>
          </div>
        }
        breadcrumbCurrent="TeraBox Downloader & Viewer"
        category="Downloaders"
        categoryHref={downloadersHref}
        description="Paste a public TeraBox share link to watch supported media directly in your browser or save files to your device."
        eyebrow="DOWNLOADER & ONLINE VIEWER"
        footer={<CanopyFooter />}
        headerActions={<AccountNavigation {...account} />}
        productHref={downloadersHref}
        productName="Downloaders"
        showCategoryInBreadcrumb
        skipHref="#terabox-workspace"
        skipLabel="Skip to TeraBox workspace"
        title="TeraBox Downloader & Viewer"
        workspaceClassName="pb-6"
        workspaceId="terabox-workspace"
      >
        {mode === "resolving" ? (
          <Card className="p-4 shadow-none">
            <ContentState
              state="loading"
              title="Checking TeraBox share link"
              description="Fetching file list and preparing temporary playback and download links."
              className="min-h-64"
              action={
                <Button size="md" variant="secondary" onClick={handleCancelResolve}>
                  Cancel
                </Button>
              }
            />
          </Card>
        ) : mode === "error" && error ? (
          <Card className="p-4 shadow-none">
            <ContentState
              state={error.code === "SHARE_NOT_FOUND" || error.code === "NO_FILES" ? "unavailable" : "error"}
              title={errorTitle}
              description={error.message}
              className="min-h-64"
              action={
                <Button size="md" onClick={handleResetToEntry}>
                  Return to link input
                </Button>
              }
              secondaryAction={
                error.retryable ? (
                  <Button size="md" variant="outline" onClick={() => void resolveShare()}>
                    <RotateCw aria-hidden="true" className="size-4" />
                    Try again
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : mode === "ready" && result && activeFile ? (
          <section aria-label="TeraBox online viewer and download options" className="space-y-4">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <BackButton
                  label="Back to link"
                  onClick={handleResetToEntry}
                  className="shrink-0 hover:bg-transparent active:bg-transparent"
                />
                <div className="min-w-0">
                  <h2 className="truncate font-heading text-lg font-semibold text-foreground sm:text-xl">
                    {activeFile.name}
                  </h2>
                  <p className="text-xs text-muted-foreground sm:text-sm">
                    {fileTypeLabel(activeFile)} · {formatFileSize(activeFile.sizeBytes)}
                    {result.fileCount > 1 ? ` · ${result.fileCount} files in share` : ""}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void resolveShare()}>
                  <RotateCw aria-hidden="true" className="size-4" />
                  Refresh links
                </Button>
                {activeFile.downloadUrl && (
                  <Button size="sm" onClick={() => triggerDownload(activeFile)}>
                    <Download aria-hidden="true" className="size-4" />
                    Download file
                  </Button>
                )}
              </div>
            </header>

            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]">
              {/* Left Pane: Online Viewer */}
              <Card className="min-w-0 gap-0 overflow-hidden p-0 shadow-none">
                <div className="flex items-center justify-between border-b border-border bg-muted/60 px-4 py-2.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <FileKindIcon kind={activeFile.kind} className="size-3.5 text-primary" />
                    Online viewer
                  </span>
                  {hlsUrl && (
                    <Tabs value={quality} onValueChange={(value) => setQuality(value as HlsQuality)}>
                      <TabsList variant="pills" aria-label="Video quality">
                        <TabsTrigger value="360">360p</TabsTrigger>
                        <TabsTrigger value="480">480p</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  )}
                  {directStreamUrl && (
                    <a
                      href={directStreamUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      Open raw stream
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  )}
                </div>

                <div className="flex min-h-[280px] flex-col items-center justify-center bg-surface-ink p-3 sm:min-h-[380px]">
                  {hlsUrl && !playbackError ? (
                    <HlsVideoPlayer
                      key={hlsUrl}
                      src={hlsUrl}
                      quality={quality}
                      poster={activeFile.thumbnailUrl}
                      onFatalError={setPlaybackError}
                    />
                  ) : directStreamUrl && !playbackError ? (
                    activeFile.kind === "video" ? (
                      <video
                        key={directStreamUrl}
                        controls
                        playsInline
                        preload="metadata"
                        poster={activeFile.thumbnailUrl ?? undefined}
                        className="max-h-[460px] w-full rounded-lg bg-black"
                        src={directStreamUrl}
                        onError={() =>
                          setPlaybackError(
                            "Your browser could not decode this video stream inline. Download the file to play it locally (for example, in VLC), or click Refresh links if the temporary stream expired.",
                          )
                        }
                      />
                    ) : activeFile.kind === "audio" ? (
                      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-xl bg-card p-6 text-center text-foreground">
                        <span className="inline-flex size-12 items-center justify-center rounded-full bg-accent text-primary">
                          <FileAudio aria-hidden="true" className="size-6" />
                        </span>
                        <p className="font-medium [overflow-wrap:anywhere]">{activeFile.name}</p>
                        <audio
                          key={directStreamUrl}
                          controls
                          preload="metadata"
                          className="w-full"
                          src={directStreamUrl}
                          onError={() =>
                            setPlaybackError(
                              "Your browser could not play this audio stream inline. Download the file instead.",
                            )
                          }
                        />
                      </div>
                    ) : activeFile.kind === "image" ? (
                      <img
                        key={directStreamUrl}
                        src={directStreamUrl}
                        alt={activeFile.name}
                        className="max-h-[460px] max-w-full rounded-lg object-contain"
                        onError={() =>
                          setPlaybackError("Could not load this image preview. Use Download file to save it directly.")
                        }
                      />
                    ) : (
                      <iframe
                        key={directStreamUrl}
                        title={activeFile.name}
                        src={directStreamUrl}
                        className="h-[460px] w-full rounded-lg bg-white"
                      />
                    )
                  ) : (
                    <div className="flex max-w-md flex-col items-center gap-3 p-6 text-center text-on-ink">
                      <span className="inline-flex size-12 items-center justify-center rounded-xl bg-white/10 text-on-ink">
                        <FileKindIcon kind={activeFile.kind} className="size-6" />
                      </span>
                      <h3 className="text-base font-semibold">
                        {playbackError ? "Inline playback unavailable" : "Preview unavailable for this file"}
                      </h3>
                      <p className="text-sm leading-relaxed text-on-ink-muted">
                        {playbackError ??
                          (activeFile.downloadUrl
                            ? (activeFile.inlineHint ?? "Download this file to open it with an app on your device.")
                            : downloadUnavailableNote)}
                      </p>
                      <div className="mt-1 flex flex-wrap justify-center gap-2">
                        {activeFile.downloadUrl && (
                          <Button size="sm" onClick={() => triggerDownload(activeFile)}>
                            <Download aria-hidden="true" className="size-4" />
                            Download file
                          </Button>
                        )}
                        {playbackError && (
                          <Button size="sm" variant="secondary" onClick={() => void resolveShare()}>
                            <RotateCw aria-hidden="true" className="size-4" />
                            Refresh links
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </Card>

              {/* Right Pane: File Facts & Multi-file List */}
              <div className="flex min-w-0 flex-col gap-4">
                <Card className="min-w-0 gap-0 overflow-hidden p-4 shadow-none">
                  <h3 className="text-sm font-semibold text-foreground">File details</h3>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Type</dt>
                      <dd className="font-medium text-foreground">{fileTypeLabel(activeFile)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">File size</dt>
                      <dd className="font-medium text-foreground">
                        {activeFile.sizeBytes > 0 ? formatFileSize(activeFile.sizeBytes) : "Unknown"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Online viewer</dt>
                      <dd className="font-medium text-foreground">
                        {canWatch ? "Supported" : activeFile.downloadUrl ? "Download only" : "Unavailable"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Access expires</dt>
                      <dd className="font-medium text-foreground">{expiryLabel ?? "Short-lived"}</dd>
                    </div>
                  </dl>

                  <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
                    <Button
                      size="md"
                      className="w-full"
                      disabled={!activeFile.downloadUrl}
                      aria-describedby={activeFile.downloadUrl ? undefined : `${formId}-download-note`}
                      onClick={() => triggerDownload(activeFile)}
                    >
                      <Download aria-hidden="true" className="size-4" />
                      Download {activeFile.sizeBytes > 0 ? `(${formatFileSize(activeFile.sizeBytes)})` : "file"}
                    </Button>
                    {!activeFile.downloadUrl && (
                      <p id={`${formId}-download-note`} className="text-xs leading-relaxed text-muted-foreground">
                        {downloadUnavailableNote}
                      </p>
                    )}
                    {requestedDownloadId === activeFile.id && (
                      <p role="status" aria-live="polite" className="text-xs leading-relaxed text-muted-foreground">
                        Download started for {activeFile.name}. Check your browser’s downloads bar for progress.
                      </p>
                    )}
                  </div>
                </Card>

                {result.files.length > 1 && (
                  <Card className="min-w-0 gap-0 overflow-hidden p-0 shadow-none">
                    <div className="border-b border-border bg-muted/60 px-4 py-2.5 text-xs font-semibold text-foreground">
                      Files in this share ({result.files.length})
                    </div>
                    <ul className="max-h-72 divide-y divide-border overflow-y-auto">
                      {result.files.map((item) => {
                        const selected = item.id === activeFile.id;
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() => handleSelectFile(item)}
                              aria-current={selected ? "true" : undefined}
                              className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                                selected ? "bg-accent/70 text-foreground" : "hover:bg-muted/60"
                              }`}
                            >
                              {item.thumbnailUrl ? (
                                <img
                                  src={item.thumbnailUrl}
                                  alt=""
                                  width={44}
                                  height={32}
                                  className="h-8 w-11 shrink-0 rounded object-cover"
                                />
                              ) : (
                                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
                                  <FileKindIcon kind={item.kind} className="size-4" />
                                </span>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
                                <p className="text-xs text-muted-foreground">
                                  {fileTypeLabel(item)} · {formatFileSize(item.sizeBytes)}
                                </p>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                )}
              </div>
            </div>
          </section>
        ) : (
          /* Initial Entry Card (patterned after feat/downloaders-oracle DownloaderEntry) */
          <section
            aria-labelledby={`${formId}-heading`}
            className="overflow-hidden rounded-xl border border-border bg-card md:grid md:grid-cols-[minmax(240px,1fr)_minmax(0,2fr)]"
          >
            <aside
              className="hidden flex-col justify-between gap-6 bg-surface-ink p-8 text-on-ink md:flex"
              aria-label="How TeraBox links work"
            >
              <div className="space-y-4">
                <h2 className="text-2xl font-semibold leading-snug">
                  Watch online.
                  <br />
                  Or save directly.
                </h2>
                <ul className="space-y-3 text-sm leading-relaxed text-on-ink-muted">
                  <li className="flex items-start gap-2.5">
                    <Link aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-on-ink" />
                    <span>Copy a public TeraBox share link (terabox.com, 1024terabox.com, teraboxapp.com).</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Play aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-on-ink" />
                    <span>Stream supported MP4, WebM, audio, image, and PDF files immediately.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Download aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-on-ink" />
                    <span>Download single files or pick items from a shared folder.</span>
                  </li>
                </ul>
              </div>
              <p className="text-xs leading-relaxed text-on-ink-muted">
                Streams are piped directly to your browser with short-lived, IP-bound access links.
              </p>
            </aside>

            <form
              noValidate
              className="flex min-w-0 flex-col justify-center gap-5 p-5 md:p-8"
              onSubmit={(event) => {
                event.preventDefault();
                void resolveShare();
              }}
            >
              <div className="space-y-1.5">
                <h2
                  id={`${formId}-heading`}
                  className="text-2xl font-semibold tracking-tight text-foreground lg:text-3xl"
                >
                  Paste a TeraBox share link
                </h2>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Inspect the shared files, play supported videos online, or download them directly.
                </p>
              </div>

              <div className="space-y-3 rounded-lg bg-muted p-4">
                <div className="space-y-2">
                  <Label htmlFor={`${formId}-url`}>Public TeraBox link</Label>
                  <div className="flex min-w-0 flex-col gap-3 md:flex-row md:items-start">
                    <div className="min-w-0 flex-1">
                      <Input
                        ref={inputRef}
                        id={`${formId}-url`}
                        name="shareUrl"
                        type="url"
                        required
                        inputMode="url"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        size="md"
                        className={url.length > 0 ? "pr-9 text-base md:text-sm" : "text-base md:text-sm"}
                        leadingIcon={<Link aria-hidden="true" />}
                        clearLabel="Clear link"
                        onClear={() => {
                          setUrl("");
                          setFieldError("");
                          inputRef.current?.focus();
                        }}
                        placeholder="https://1024terabox.com/s/1..."
                        value={url}
                        onChange={(event) => {
                          const next = event.target.value;
                          setUrl(next);
                          if (fieldError) setFieldError(next ? (validateTeraBoxShareUrl(next) ?? "") : "");
                        }}
                        onBlur={() => {
                          if (url.trim()) setFieldError(validateTeraBoxShareUrl(url) ?? "");
                        }}
                        aria-invalid={Boolean(fieldError)}
                        aria-describedby={`${formId}-feedback`}
                      />
                    </div>
                    <Button size="md" type="submit">
                      <Play aria-hidden="true" className="size-4" />
                      View / Download
                    </Button>
                  </div>
                </div>

                {showPasswordField ? (
                  <div className="space-y-1.5 border-t border-border/70 pt-3">
                    <Label htmlFor={`${formId}-password`}>Share password (optional)</Label>
                    <div className="flex max-w-xs items-center gap-2">
                      <Input
                        ref={passwordRef}
                        id={`${formId}-password`}
                        name="sharePassword"
                        type="text"
                        autoComplete="off"
                        size="sm"
                        leadingIcon={<Lock aria-hidden="true" />}
                        placeholder="Enter 4-character password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                      />
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowPasswordField(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    <Lock aria-hidden="true" className="size-3.5" />
                    Link has a share password?
                  </button>
                )}

                <p
                  id={`${formId}-feedback`}
                  aria-live="polite"
                  aria-atomic="true"
                  className={`text-sm leading-relaxed ${fieldError ? "text-validation" : "text-muted-foreground"}`}
                >
                  {fieldError ||
                    "Supports public share links across terabox.com, 1024terabox.com, teraboxapp.com, and mirrors."}
                </p>
              </div>
            </form>

            <HowItWorks
              className="rounded-none border-x-0 border-b-0 md:col-span-2"
              steps={[
                { title: "Paste a link", description: "Use a public TeraBox share link." },
                { title: "Pick a file", description: "Browse single files or shared folders." },
                { title: "Watch or save", description: "Stream inline or download directly." },
              ]}
            />
          </section>
        )}

        <section aria-labelledby="terabox-support-heading" className="mt-6 border-t border-border pt-5">
          <Overline className="text-primary" id="terabox-support-heading">
            Before you continue
          </Overline>
          <div className="mt-3 grid gap-3 max-[52rem]:grid-cols-1 grid-cols-2">
            <article className="rounded-lg border border-border bg-muted/55 px-4 py-3">
              <Overline className="flex items-center gap-2">
                <ListChecks aria-hidden="true" className="size-4 text-primary" />
                How it works
              </Overline>
              <List className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                <li>Paste any public TeraBox share link and click View / Download.</li>
                <li>Supported videos, audio, images, and PDFs play directly inside the viewer with seeking support.</li>
                <li>
                  No files are saved on our server — bytes stream directly to your browser while temporary access is
                  active.
                </li>
              </List>
            </article>
            <article className="rounded-lg border border-border bg-muted/55 px-4 py-3">
              <Overline className="flex items-center gap-2">
                <AlertTriangle aria-hidden="true" className="size-4 text-amber-700" />
                Limitations
              </Overline>
              <List className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                <li>Only public share links (or links whose share password you enter) can be inspected.</li>
                <li>If TeraBox requests manual verification or a link expires, open it directly on TeraBox.</li>
                <li>
                  Browsers cannot natively decode some container/codec formats such as MKV or HEVC — download those
                  files to play locally.
                </li>
              </List>
            </article>
          </div>
        </section>
      </ToolPageShell>
    </>
  );
}

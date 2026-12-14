"use client";

import { useTranslations } from "next-intl";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Caption,
  FileChip,
  Muted,
  ProcessingStatus,
  Tabs,
  TabsList,
  TabsTrigger,
  ToolActionButton,
  ToolOptionsPanel,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkspacePanelHeader,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import {
  AudioLines,
  CheckCircle2,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { ArtifactDownloadButton } from "@/components/ArtifactDownloadButton";
import { validateFileSelection, workspaceFileId } from "@/components/FileInput";
import { SettingsPanel } from "@/components/SettingsPanel";
import { SettingsStack, Stack } from "@/components/Stacks";
import { FileIntakeSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import { readArtifact, type StoredToolArtifact } from "@/lib/tool-framework/artifacts";
import { loadToolHooks } from "@/lib/tool-framework/hooks";
import {
  computeRangeSettingsPatch,
  computeRulerTicks,
  detectTimelineRangeMode,
  extractAudioWaveform,
  extractVideoFilmstrip,
  formatSettingTimestamp,
  formatTimecode,
  readTimelineRange,
  resolveMediaKind,
  slideTimelineRange,
  type MediaSurfaceKind,
  type TimelineRange,
  type TimelineRangeMode,
} from "@/lib/tool-framework/media/timeline";
import type { ToolHooks } from "@/lib/tool-framework/run";
import { parseSettings } from "@/lib/tool-framework/settings";
import { createToolRunFile } from "@/lib/tool-framework/workerProtocol";

type Hooks = ToolHooks<Record<string, unknown>>;
const NO_HOOKS: Hooks = {};

type DragMode =
  | { readonly kind: "playhead" }
  | { readonly kind: "start"; readonly originRange: TimelineRange }
  | { readonly kind: "end"; readonly originRange: TimelineRange }
  | { readonly kind: "window"; readonly originRange: TimelineRange; readonly anchorSeconds: number };

function formatFileSize(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1_000)), units.length);
  const value = bytes / 1_000 ** unit;
  return `${value.toFixed(1).replace(/\.0$/, "")} ${units[unit - 1]}`;
}

function useToolHooks(toolId: string): Hooks {
  const [loaded, setLoaded] = useState<{ toolId: string; hooks: Hooks } | null>(null);
  useEffect(() => {
    let active = true;
    void loadToolHooks(toolId).then((hooks) => {
      if (active) setLoaded({ toolId, hooks });
    });
    return () => {
      active = false;
    };
  }, [toolId]);
  return loaded?.toolId === toolId ? loaded.hooks : NO_HOOKS;
}

function useObjectUrl(file: File | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

function useArtifactUrl(artifact: StoredToolArtifact | undefined): { url: string | null; blob: Blob | null } {
  const [state, setState] = useState<{ id: string; url: string; blob: Blob } | null>(null);
  useEffect(() => {
    if (!artifact) {
      setState(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    void readArtifact(artifact).then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setState({ id: artifact.id, url: objectUrl, blob });
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [artifact]);
  if (!artifact || state?.id !== artifact.id) return { url: null, blob: null };
  return { url: state.url, blob: state.blob };
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function WaveformBars({
  peaks,
  progressRatio,
  rangeRatio,
  className,
  tall = false,
}: {
  peaks: readonly number[];
  progressRatio: number;
  rangeRatio?: { readonly start: number; readonly end: number } | null;
  className?: string;
  tall?: boolean;
}) {
  const displayPeaks =
    peaks.length > 0
      ? peaks
      : Array.from(
          { length: 72 },
          (_, index) => 0.2 + 0.55 * Math.abs(Math.sin(index * 0.43 + 0.8) * Math.cos(index * 0.17)),
        );

  return (
    <div aria-hidden="true" className={cn("flex h-full w-full items-center gap-[2px] px-1.5", className)}>
      {displayPeaks.map((peak, index) => {
        const ratio = (index + 0.5) / displayPeaks.length;
        const played = ratio <= progressRatio;
        const inRange = !rangeRatio || (ratio >= rangeRatio.start && ratio <= rangeRatio.end);
        const heightPct = Math.round(Math.max(10, Math.min(100, peak * (tall ? 92 : 84))));
        return (
          <span
            key={index}
            className={cn(
              "min-w-0 flex-1 rounded-full transition-colors duration-75",
              played
                ? inRange
                  ? "bg-primary"
                  : "bg-primary/45"
                : inRange
                  ? tall
                    ? "bg-white/35"
                    : "bg-foreground/25"
                  : tall
                    ? "bg-white/15"
                    : "bg-foreground/12",
            )}
            style={{ height: `${heightPct}%` }}
          />
        );
      })}
    </div>
  );
}

export function MediaTimelineWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Workbench");
  const toolText = useTranslations("Tool.runtime");
  const fileInputSpec = props.spec.input.kind === "files" ? props.spec.input : null;
  const hooks = useToolHooks(props.spec.toolId);
  const rangeMode: TimelineRangeMode = useMemo(
    () => detectTimelineRangeMode(props.spec.settings),
    [props.spec.settings],
  );

  const sourceFile = props.input.files[0];
  const filesKey = props.input.files
    .map((file) => `${workspaceFileId(file)}:${file.size}:${file.lastModified}`)
    .join("|");
  const runFiles = useMemo(
    () => props.input.files.map((file) => createToolRunFile(workspaceFileId(file), file)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filesKey],
  );

  const outputFiles = props.result?.render === "files" ? props.result.files : [];
  const primaryOutput =
    outputFiles.find((file) => file.mime === "application/zip") ??
    (outputFiles.length === 1 ? outputFiles[0] : undefined);

  const sourceUrl = useObjectUrl(sourceFile);
  const { url: outputUrl, blob: outputBlob } = useArtifactUrl(primaryOutput);

  const [viewMode, setViewMode] = useState<"source" | "output">("source");
  const lastOutputIdRef = useRef<string | undefined>(undefined);
  const lastFilesKeyRef = useRef(filesKey);
  const settingsKey = JSON.stringify(props.settings);
  const lastSettingsKeyRef = useRef(settingsKey);

  useEffect(() => {
    if (lastFilesKeyRef.current !== filesKey) {
      lastFilesKeyRef.current = filesKey;
      setViewMode("source");
    }
  }, [filesKey]);

  useEffect(() => {
    if (lastSettingsKeyRef.current !== settingsKey) {
      lastSettingsKeyRef.current = settingsKey;
      setViewMode("source");
    }
  }, [settingsKey]);

  useEffect(() => {
    if (primaryOutput && primaryOutput.id !== lastOutputIdRef.current) {
      lastOutputIdRef.current = primaryOutput.id;
      setViewMode("output");
    } else if (!primaryOutput) {
      lastOutputIdRef.current = undefined;
      setViewMode("source");
    }
  }, [primaryOutput]);

  const showingOutput = viewMode === "output" && Boolean(primaryOutput && outputUrl);
  const activeUrl = showingOutput ? outputUrl : sourceUrl;
  const activeKind: MediaSurfaceKind =
    showingOutput && primaryOutput
      ? resolveMediaKind({ mime: primaryOutput.mime, name: primaryOutput.name })
      : sourceFile
        ? resolveMediaKind({ type: sourceFile.type, name: sourceFile.name })
        : fileInputSpec?.engine === "audio"
          ? "audio"
          : "video";
  const activeBlob: Blob | null = showingOutput ? outputBlob : (sourceFile ?? null);
  const activeName = showingOutput && primaryOutput ? primaryOutput.name : (sourceFile?.name ?? "");
  const activeSize = showingOutput && primaryOutput ? primaryOutput.size : (sourceFile?.size ?? 0);

  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputIssue, setInputIssue] = useState("");
  const [wasCancelled, setWasCancelled] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [loopRange, setLoopRange] = useState(rangeMode.kind !== "none");
  const [videoMeta, setVideoMeta] = useState<{ width: number; height: number } | null>(null);
  const [filmstrip, setFilmstrip] = useState<readonly string[]>([]);
  const [waveform, setWaveform] = useState<readonly number[]>([]);
  const dragRef = useRef<DragMode | null>(null);

  const seededDurationKeyRef = useRef<string>("");

  const cancelRun = props.primaryAction?.onCancel;
  const cancel = useCallback(() => {
    setWasCancelled(true);
    cancelRun?.();
  }, [cancelRun]);

  useEffect(() => {
    if (props.running) setWasCancelled(false);
  }, [props.running]);

  useEffect(() => {
    props.onToolbarActionsChange?.({
      onCancel: cancelRun ? cancel : undefined,
    });
    return () => props.onToolbarActionsChange?.(null);
  }, [cancel, cancelRun, props.onToolbarActionsChange]);

  const issue = hooks.validate?.(parseSettings(props.spec.settings, props.settings), runFiles) ?? null;
  const reason =
    typeof issue === "string" ? issue : issue ? toolText(issue.messageRef.key, issue.messageRef.values) : null;
  const onValidationChange = props.onValidationChange;
  useEffect(() => {
    onValidationChange?.(reason);
  }, [onValidationChange, reason]);

  // Reset playback state when active media changes.
  useEffect(() => {
    setDuration(0);
    setCurrentTime(0);
    setPlaying(false);
    setVideoMeta(null);
    setFilmstrip([]);
    setWaveform([]);
  }, [activeUrl, activeKind]);

  // Extract waveform peaks for audio (and video fallback).
  useEffect(() => {
    if (!activeBlob || activeKind === "image") return;
    const controller = new AbortController();
    const bars = activeKind === "audio" ? 96 : 64;
    void extractAudioWaveform(activeBlob, bars, controller.signal).then((peaks) => {
      if (!controller.signal.aborted) setWaveform(peaks);
    });
    return () => controller.abort();
  }, [activeBlob, activeKind]);

  // Extract video filmstrip thumbnails once duration is known.
  useEffect(() => {
    if (activeKind !== "video" || !activeUrl || duration <= 0) return;
    const controller = new AbortController();
    void extractVideoFilmstrip(activeUrl, duration, 10, controller.signal).then((frames) => {
      if (!controller.signal.aborted) setFilmstrip(frames);
    });
    return () => controller.abort();
  }, [activeKind, activeUrl, duration]);

  // Sync mute & volume to the active media element.
  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = volume;
  }, [muted, volume, activeUrl]);

  const rangeEnabled = !showingOutput && rangeMode.kind !== "none" && duration > 0;
  const activeRange = useMemo(
    () => (rangeEnabled ? readTimelineRange(rangeMode, props.settings, duration) : null),
    [rangeEnabled, rangeMode, props.settings, duration],
  );

  const applyRangePatch = useCallback(
    (patch: Record<string, string | number>) => {
      for (const [key, value] of Object.entries(patch)) {
        if (props.settings[key] !== value) {
          props.onSettingChange(key, value);
        }
      }
    },
    [props.onSettingChange, props.settings],
  );

  // Auto-clamp default endTime / duration when a newly loaded source file is shorter than defaults.
  useEffect(() => {
    if (showingOutput || !sourceFile || duration <= 0 || rangeMode.kind === "none") return;
    const seedKey = `${filesKey}:${duration.toFixed(2)}`;
    if (seededDurationKeyRef.current === seedKey) return;
    seededDurationKeyRef.current = seedKey;

    if (rangeMode.kind === "start-end") {
      const current = readTimelineRange(rangeMode, props.settings, duration);
      const rawEnd = typeof props.settings.endTime === "string" ? props.settings.endTime.trim() : "";
      if (current && rawEnd === "00:10" && duration < 10) {
        applyRangePatch({ endTime: formatSettingTimestamp(duration) });
      }
    } else if (rangeMode.kind === "start-duration") {
      const currentDuration = Number(props.settings.duration);
      if (Number.isFinite(currentDuration) && currentDuration > duration) {
        const clamped = Math.max(rangeMode.minDuration, Math.floor(duration));
        applyRangePatch({ duration: Math.min(clamped, rangeMode.maxDuration) });
      }
    }
  }, [showingOutput, sourceFile, filesKey, duration, rangeMode, props.settings, applyRangePatch]);

  const seekTo = useCallback(
    (nextTime: number) => {
      const el = mediaRef.current;
      const clamped = Math.max(0, Math.min(duration || 0, nextTime));
      setCurrentTime(clamped);
      if (el && Number.isFinite(clamped)) {
        el.currentTime = clamped;
      }
    },
    [duration],
  );

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el || duration <= 0) return;
    if (el.paused) {
      if (activeRange && (el.currentTime < activeRange.start - 0.05 || el.currentTime >= activeRange.end - 0.05)) {
        el.currentTime = activeRange.start;
        setCurrentTime(activeRange.start);
      } else if (!activeRange && el.currentTime >= duration - 0.05) {
        el.currentTime = 0;
        setCurrentTime(0);
      }
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [activeRange, duration]);

  const stepBy = useCallback(
    (delta: number) => {
      seekTo(currentTime + delta);
    },
    [currentTime, seekTo],
  );

  const setInAtPlayhead = useCallback(() => {
    if (!activeRange || duration <= 0) return;
    applyRangePatch(computeRangeSettingsPatch(rangeMode, currentTime, activeRange.end, duration, "start"));
  }, [activeRange, applyRangePatch, currentTime, duration, rangeMode]);

  const setOutAtPlayhead = useCallback(() => {
    if (!activeRange || duration <= 0) return;
    applyRangePatch(computeRangeSettingsPatch(rangeMode, activeRange.start, currentTime, duration, "end"));
  }, [activeRange, applyRangePatch, currentTime, duration, rangeMode]);

  // Constrain playback inside selected range when previewing range tools.
  useEffect(() => {
    const el = mediaRef.current;
    if (!el || !playing) return;
    let rafId = 0;
    const tick = () => {
      const now = el.currentTime;
      if (activeRange && now >= activeRange.end) {
        if (loopRange) {
          el.currentTime = activeRange.start;
          setCurrentTime(activeRange.start);
        } else {
          el.pause();
          el.currentTime = activeRange.end;
          setCurrentTime(activeRange.end);
          return;
        }
      } else {
        setCurrentTime(now);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, activeRange, loopRange]);

  const secondsFromClientX = useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track || duration <= 0) return 0;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * duration;
    },
    [duration],
  );

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, mode: DragMode) => {
    if (props.disabled || duration <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events may not have an active pointerId to capture.
    }
    dragRef.current = mode;
    if (mode.kind === "playhead") {
      seekTo(secondsFromClientX(event.clientX));
    }
  };

  const handleTrackPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const activeDrag = dragRef.current;
    if (!activeDrag || duration <= 0) return;
    event.stopPropagation();
    const pointerSeconds = secondsFromClientX(event.clientX);
    if (activeDrag.kind === "playhead") {
      seekTo(pointerSeconds);
      return;
    }
    if (activeDrag.kind === "start") {
      const patch = computeRangeSettingsPatch(rangeMode, pointerSeconds, activeDrag.originRange.end, duration, "start");
      applyRangePatch(patch);
      const updated = readTimelineRange(rangeMode, { ...props.settings, ...patch }, duration);
      if (updated) seekTo(updated.start);
      return;
    }
    if (activeDrag.kind === "end") {
      const patch = computeRangeSettingsPatch(rangeMode, activeDrag.originRange.start, pointerSeconds, duration, "end");
      applyRangePatch(patch);
      const updated = readTimelineRange(rangeMode, { ...props.settings, ...patch }, duration);
      if (updated) seekTo(updated.end);
      return;
    }
    const delta = pointerSeconds - activeDrag.anchorSeconds;
    const slid = slideTimelineRange(activeDrag.originRange, delta, duration);
    applyRangePatch(computeRangeSettingsPatch(rangeMode, slid.start, slid.end, duration, "window"));
    seekTo(slid.start);
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    event.stopPropagation();
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic events without pointer capture.
    }
    dragRef.current = null;
  };

  const addFiles = (files: File[]) => {
    if (!fileInputSpec || props.disabled) return;
    const selection = validateFileSelection(props.input.files, files, fileInputSpec, (key, values) => t(key, values));
    setInputIssue(selection.issue);
    props.onInputChange({ ...props.input, files: selection.files });
  };

  const progress =
    props.progress &&
    Number.isFinite(props.progress.completed) &&
    Number.isFinite(props.progress.total) &&
    props.progress.total > 0
      ? props.progress
      : null;
  const progressPercent = progress
    ? Math.max(0, Math.min(100, Math.round((progress.completed / progress.total) * 100)))
    : undefined;

  const rulerTicks = useMemo(() => computeRulerTicks(duration, 8), [duration]);
  const progressRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const rangeRatio =
    activeRange && duration > 0
      ? {
          start: Math.max(0, Math.min(1, activeRange.start / duration)),
          end: Math.max(0, Math.min(1, activeRange.end / duration)),
        }
      : null;

  const hasEmptyFileQueue = fileInputSpec !== null && props.input.files.length === 0;
  const fields = Object.values(props.spec.settings.fields);
  const hasSideSettings = fields.some((field) => field.pane !== "main");
  const removeAudioActive = !showingOutput && props.settings.removeAudio === true;
  const outputStats = props.result?.stats ?? [];

  const fileActions = (
    <>
      <input
        accept={fileInputSpec?.accept}
        aria-label={t("upload")}
        className="sr-only"
        disabled={props.disabled}
        multiple={fileInputSpec?.multiple}
        onChange={(event) => {
          if (event.currentTarget.files) addFiles(Array.from(event.currentTarget.files));
          event.currentTarget.value = "";
        }}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />
      <ToolActionButton action="upload" disabled={props.disabled} onClick={() => fileInputRef.current?.click()}>
        {t("upload")}
      </ToolActionButton>
      {primaryOutput ? (
        <ArtifactDownloadButton
          key={primaryOutput.id}
          file={primaryOutput}
          disabled={props.running}
          label={primaryOutput.mime === "application/zip" ? t("mediaDownloadZip") : t("download")}
          variant="toolbar"
        />
      ) : null}
    </>
  );

  const processingOverlay = props.running ? (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-4 shadow-lg">
        <ProcessingStatus
          aria-label={
            progress
              ? t("mediaProcessingProgress", {
                  percent: progressPercent ?? 0,
                  item: 1,
                  count: 1,
                  stage: progress.stage,
                })
              : t("mediaProgressUnavailable", { action: props.spec.labels.running })
          }
          action={
            cancelRun ? (
              <Button onClick={cancel} type="button" variant="secondary">
                {t("cancel")}
              </Button>
            ) : undefined
          }
          detail={progress?.stage || t("mediaPreparingFirst")}
          progress={progressPercent}
          title={
            progressPercent === undefined
              ? props.spec.labels.running
              : t("mediaProcessingPercent", { percent: progressPercent })
          }
        />
      </div>
    </div>
  ) : null;

  const editorStage =
    hasEmptyFileQueue && fileInputSpec ? (
      <Stack className="h-full min-h-0">
        <FileIntakeSurface
          accept={fileInputSpec.accept}
          className="min-h-64 flex-1"
          disabled={props.disabled}
          intakeDescription={fileInputSpec.dropzoneDescription}
          intakeIcon={<Upload aria-hidden="true" />}
          intakeTitle={fileInputSpec.label}
          maxFiles={1}
          multiple={false}
          onFiles={addFiles}
          title={t("mediaInputFiles")}
        />
        {inputIssue ? (
          <Alert className="m-3" variant="destructive">
            <AlertTitle>{t("filesNotAdded")}</AlertTitle>
            <AlertDescription>{inputIssue}</AlertDescription>
          </Alert>
        ) : null}
      </Stack>
    ) : (
      <div
        className="flex h-full min-h-0 flex-col bg-card outline-none"
        data-slot="media-timeline-editor"
        onDragOver={(event) => {
          if (!props.disabled && Array.from(event.dataTransfer.types).includes("Files")) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(event) => {
          if (props.disabled || !event.dataTransfer.files.length) return;
          event.preventDefault();
          addFiles(Array.from(event.dataTransfer.files));
        }}
        onKeyDown={(event) => {
          if (isEditableElement(event.target) || activeKind === "image" || duration <= 0) return;
          if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
            event.preventDefault();
            togglePlay();
          } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            stepBy(event.shiftKey ? -0.1 : -1);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            stepBy(event.shiftKey ? 0.1 : 1);
          } else if (event.key === "[" && activeRange) {
            event.preventDefault();
            setInAtPlayhead();
          } else if (event.key === "]" && activeRange) {
            event.preventDefault();
            setOutAtPlayhead();
          }
        }}
        tabIndex={-1}
      >
        {/* Top editor bar: Source chip, Source/Output toggle, Upload & Download */}
        <WorkspacePanelHeader
          aria-label={activeKind === "audio" ? "Audio workspace" : "Video workspace"}
          actions={
            <div className="flex items-center gap-2">
              {primaryOutput ? (
                <Tabs
                  value={viewMode}
                  onValueChange={(next) => {
                    if (next === "source" || next === "output") setViewMode(next);
                  }}
                >
                  <TabsList aria-label="Preview mode" className="h-8 p-0.5" variant="segmented">
                    <TabsTrigger className="h-7 px-2.5 py-0 text-xs" value="source">
                      Source
                    </TabsTrigger>
                    <TabsTrigger className="h-7 px-2.5 py-0 text-xs" value="output">
                      Output
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              ) : null}
              {fileActions}
            </div>
          }
        >
          <div className="flex min-w-0 items-center gap-2">
            {sourceFile ? (
              <FileChip
                details={videoMeta ? `${videoMeta.width} × ${videoMeta.height}` : undefined}
                file={sourceFile}
                disabled={props.disabled}
                onRemove={() => {
                  if (props.disabled) return;
                  setInputIssue("");
                  props.onInputChange({ ...props.input, files: [] });
                }}
              />
            ) : null}
            {videoMeta ? (
              <Badge className="shrink-0 font-mono text-[11px] font-medium tabular-nums" variant="secondary">
                {videoMeta.width} × {videoMeta.height}
              </Badge>
            ) : null}
            {showingOutput && primaryOutput ? (
              <Badge className="shrink-0 text-[11px] font-medium" variant="secondary">
                Output · {formatFileSize(primaryOutput.size)}
              </Badge>
            ) : null}
            {removeAudioActive ? (
              <Badge
                className="shrink-0 border-amber-500/30 bg-amber-500/10 text-[11px] font-medium text-amber-700 dark:text-amber-200"
                variant="secondary"
              >
                Audio muted in output
              </Badge>
            ) : null}
          </div>
        </WorkspacePanelHeader>

        {/* Alerts (file issue, validation error, runtime error, cancelled) */}
        {inputIssue ? (
          <Alert className="mx-3 mt-3 shrink-0" variant="destructive">
            <AlertTitle>{t("filesNotAdded")}</AlertTitle>
            <AlertDescription>{inputIssue}</AlertDescription>
          </Alert>
        ) : null}
        {props.error ? (
          <Alert className="mx-3 mt-3 shrink-0" variant="destructive">
            <AlertTitle>{t("resultFailed")}</AlertTitle>
            <AlertDescription>
              {props.error}
              {props.result ? ` ${t("mediaTheUpdateFailedYourPreviousOutputIs")}` : ""}
            </AlertDescription>
          </Alert>
        ) : null}
        {reason && !props.error ? (
          <Alert className="mx-3 mt-3 shrink-0" variant="destructive">
            <AlertTitle>{t("mediaThisToolCannotRunYet")}</AlertTitle>
            <AlertDescription>{reason}</AlertDescription>
          </Alert>
        ) : null}
        {wasCancelled && !props.running && !props.error ? (
          <Muted className="shrink-0 border-b border-border bg-muted/30 px-4 py-2 text-xs" role="status">
            {props.result
              ? t("mediaUpdateCancelledYourPreviousOutputIsStill")
              : t("mediaProcessingCancelledYourInputFilesAreUnchanged")}
          </Muted>
        ) : null}

        {/* Unified Monitor Stage */}
        <div
          className="relative flex min-h-48 flex-1 items-center justify-center overflow-hidden bg-[#101216] p-4"
          data-slot="media-monitor-stage"
        >
          {activeKind === "video" && activeUrl ? (
            <>
              <video
                aria-label={activeName}
                className="max-h-full max-w-full cursor-pointer rounded-md bg-black object-contain shadow-md"
                onClick={togglePlay}
                onEnded={() => setPlaying(false)}
                onLoadedMetadata={(event) => {
                  const el = event.currentTarget;
                  if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
                  if (el.videoWidth > 0 && el.videoHeight > 0) {
                    setVideoMeta({ width: el.videoWidth, height: el.videoHeight });
                  }
                }}
                onPause={() => setPlaying(false)}
                onPlay={() => setPlaying(true)}
                onTimeUpdate={(event) => {
                  if (!dragRef.current) setCurrentTime(event.currentTarget.currentTime);
                }}
                playsInline
                preload="metadata"
                ref={(node) => {
                  mediaRef.current = node;
                }}
                src={activeUrl}
              />
              {!playing && !props.running && duration > 0 ? (
                <button
                  aria-label="Play media"
                  className="pointer-events-auto absolute grid size-14 place-items-center rounded-full bg-black/60 text-white shadow-lg ring-1 ring-white/20 backdrop-blur-xs transition-transform hover:scale-105 hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  onClick={togglePlay}
                  type="button"
                >
                  <Play aria-hidden="true" className="ml-0.5 size-6 fill-current" />
                </button>
              ) : null}
            </>
          ) : activeKind === "audio" && activeUrl ? (
            <div className="flex h-full w-full max-w-2xl flex-col items-center justify-center gap-5 px-4">
              <audio
                aria-label={activeName}
                onEnded={() => setPlaying(false)}
                onLoadedMetadata={(event) => {
                  const el = event.currentTarget;
                  if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
                }}
                onPause={() => setPlaying(false)}
                onPlay={() => setPlaying(true)}
                onTimeUpdate={(event) => {
                  if (!dragRef.current) setCurrentTime(event.currentTarget.currentTime);
                }}
                preload="metadata"
                ref={(node) => {
                  mediaRef.current = node;
                }}
                src={activeUrl}
              />
              <div className="flex items-center gap-3 text-center">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/5 text-primary">
                  <AudioLines aria-hidden="true" className="size-5" />
                </div>
                <div className="min-w-0 text-left">
                  <p className="truncate text-sm font-semibold text-white">{activeName}</p>
                  <p className="font-mono text-xs text-white/65 tabular-nums">
                    {formatFileSize(activeSize)} · {formatTimecode(currentTime)} / {formatTimecode(duration)}
                  </p>
                </div>
              </div>
              <div
                className="h-28 w-full cursor-pointer rounded-xl border border-white/10 bg-white/[0.03] p-3"
                onClick={(event) => {
                  if (duration <= 0) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
                  seekTo(ratio * duration);
                }}
              >
                <WaveformBars peaks={waveform} progressRatio={progressRatio} rangeRatio={rangeRatio} tall />
              </div>
            </div>
          ) : activeKind === "image" && activeUrl ? (
            <div className="relative flex h-full w-full flex-col items-center justify-center gap-3">
              <img
                alt={activeName}
                className="max-h-full max-w-full rounded-md border border-white/10 object-contain shadow-md"
                src={activeUrl}
              />
            </div>
          ) : null}

          {processingOverlay}
        </div>

        {/* Output Summary Strip once exported */}
        {primaryOutput && !props.running ? (
          <div
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-success-soft/40 px-4 py-2"
            data-slot="media-output-summary"
            role="status"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-success">
                <CheckCircle2 aria-hidden="true" className="size-3.5" />
                {primaryOutput.name}
              </span>
              {outputStats.length > 0 ? (
                outputStats.slice(0, 4).map((stat) => (
                  <span className="inline-flex items-baseline gap-1 text-muted-foreground" key={stat.label}>
                    <span>{stat.label}:</span>
                    <span className="font-semibold text-foreground tabular-nums">{stat.value}</span>
                  </span>
                ))
              ) : (
                <span className="font-semibold text-foreground tabular-nums">{formatFileSize(primaryOutput.size)}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {showingOutput ? (
                <Button onClick={() => setViewMode("source")} size="sm" type="button" variant="outline">
                  Edit source
                </Button>
              ) : (
                <Button onClick={() => setViewMode("output")} size="sm" type="button" variant="outline">
                  View output
                </Button>
              )}
              <ArtifactDownloadButton file={primaryOutput} size="sm" />
            </div>
          </div>
        ) : null}

        {/* Bottom Timeline Dock (hidden when inspecting static/GIF image output) */}
        {activeKind !== "image" ? (
          <div
            className="shrink-0 border-t border-border bg-card px-4 py-3 select-none"
            data-slot="media-timeline-dock"
          >
            {/* Transport + Range Actions Bar */}
            <TooltipProvider>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Step back 1 second"
                        disabled={duration <= 0}
                        onClick={() => stepBy(-1)}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        <SkipBack aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Back 1s (←)</TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={playing ? "Pause" : "Play"}
                        disabled={duration <= 0}
                        onClick={togglePlay}
                        size="icon-sm"
                        type="button"
                        variant="default"
                      >
                        {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" className="ml-0.5" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{playing ? "Pause (Space)" : "Play (Space)"}</TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Step forward 1 second"
                        disabled={duration <= 0}
                        onClick={() => stepBy(1)}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        <SkipForward aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Forward 1s (→)</TooltipContent>
                  </Tooltip>

                  <span className="ml-2 font-mono text-xs font-medium text-foreground tabular-nums">
                    {formatTimecode(currentTime)}
                    <span className="text-muted-foreground"> / {formatTimecode(duration)}</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeRange ? (
                    <>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            disabled={props.disabled}
                            onClick={setInAtPlayhead}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Set In
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Set start to playhead ([)</TooltipContent>
                      </Tooltip>

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            disabled={props.disabled}
                            onClick={setOutAtPlayhead}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Set Out
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Set end to playhead (])</TooltipContent>
                      </Tooltip>

                      <Caption className="inline-flex h-8 items-center rounded-lg bg-accent px-2.5 font-mono text-[11px] font-semibold text-primary tabular-nums">
                        Clip {formatTimecode(Math.max(0, activeRange.end - activeRange.start))}
                      </Caption>

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            aria-label={loopRange ? "Disable loop selection" : "Loop selection"}
                            aria-pressed={loopRange}
                            className={loopRange ? "bg-accent text-primary hover:bg-accent" : undefined}
                            onClick={() => setLoopRange((prev) => !prev)}
                            size="icon-sm"
                            type="button"
                            variant="ghost"
                          >
                            <Repeat aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{loopRange ? "Loop selection on" : "Loop selection off"}</TooltipContent>
                      </Tooltip>
                    </>
                  ) : null}

                  <div className="ml-1 flex items-center gap-1.5 border-l border-border pl-2">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
                          onClick={() => setMuted((prev) => !prev)}
                          size="icon-sm"
                          type="button"
                          variant="ghost"
                        >
                          {muted || volume === 0 ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{muted || volume === 0 ? "Unmute" : "Mute"}</TooltipContent>
                    </Tooltip>
                    <input
                      aria-label="Volume"
                      className="h-1.5 w-16 cursor-pointer accent-primary"
                      max={1}
                      min={0}
                      onChange={(event) => {
                        const next = Number(event.currentTarget.value);
                        setVolume(next);
                        if (next > 0 && muted) setMuted(false);
                      }}
                      step={0.05}
                      type="range"
                      value={muted ? 0 : volume}
                    />
                  </div>
                </div>
              </div>
            </TooltipProvider>

            {/* Interactive Ruler + Filmstrip / Waveform Track */}
            <div className="relative">
              {/* Time Ruler */}
              <div
                className="relative mb-1 h-4 cursor-pointer"
                onPointerDown={(event) => beginDrag(event, { kind: "playhead" })}
                onPointerMove={handleTrackPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                {rulerTicks.map((tick, index) => {
                  const leftPct = duration > 0 ? (tick / duration) * 100 : 0;
                  const alignClass =
                    index === 0
                      ? "translate-x-0"
                      : index === rulerTicks.length - 1
                        ? "-translate-x-full"
                        : "-translate-x-1/2";
                  return (
                    <span
                      key={tick}
                      className={cn(
                        "pointer-events-none absolute top-0 font-mono text-[10px] text-muted-foreground tabular-nums",
                        alignClass,
                      )}
                      style={{ left: `${leftPct}%` }}
                    >
                      {formatTimecode(tick, { showDecimal: false })}
                    </span>
                  );
                })}
              </div>

              {/* Track Container */}
              <div
                className="relative h-14 w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-muted/60"
                data-slot="media-timeline-track"
                onPointerDown={(event) => beginDrag(event, { kind: "playhead" })}
                onPointerMove={handleTrackPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                ref={trackRef}
              >
                {/* Filmstrip thumbnails for video or waveform bars for audio */}
                {activeKind === "video" && filmstrip.length > 0 ? (
                  <div aria-hidden="true" className="flex h-full w-full overflow-hidden">
                    {filmstrip.map((src, index) => (
                      <img
                        alt=""
                        className="h-full min-w-0 flex-1 object-cover"
                        draggable={false}
                        key={index}
                        src={src}
                      />
                    ))}
                  </div>
                ) : (
                  <WaveformBars peaks={waveform} progressRatio={progressRatio} rangeRatio={rangeRatio} />
                )}

                {/* Selection Trim Range Overlay */}
                {rangeRatio && activeRange ? (
                  <>
                    {/* Dimmed out-of-range regions */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 bg-black/55"
                      style={{ width: `${rangeRatio.start * 100}%` }}
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 right-0 bg-black/55"
                      style={{ width: `${(1 - rangeRatio.end) * 100}%` }}
                    />

                    {/* Active selection box (middle draggable to slide window) */}
                    <div
                      className="absolute inset-y-0 border-y-2 border-primary"
                      data-slot="timeline-selection"
                      style={{
                        left: `${rangeRatio.start * 100}%`,
                        width: `${Math.max(0, (rangeRatio.end - rangeRatio.start) * 100)}%`,
                      }}
                    >
                      {/* Draggable middle region */}
                      <div
                        aria-label="Drag selected range"
                        className="absolute inset-y-0 right-3.5 left-3.5 cursor-grab active:cursor-grabbing"
                        onPointerDown={(event) =>
                          beginDrag(event, {
                            kind: "window",
                            originRange: activeRange,
                            anchorSeconds: secondsFromClientX(event.clientX),
                          })
                        }
                        onPointerMove={handleTrackPointerMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                      />

                      {/* Left In Handle */}
                      <div
                        aria-label="Start time handle"
                        aria-valuemax={Number(activeRange.end.toFixed(1))}
                        aria-valuemin={0}
                        aria-valuenow={Number(activeRange.start.toFixed(1))}
                        aria-valuetext={formatTimecode(activeRange.start)}
                        className="absolute inset-y-0 left-0 z-10 flex w-3.5 cursor-ew-resize items-center justify-center rounded-l-sm bg-primary text-primary-foreground shadow-xs hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        data-slot="timeline-handle-start"
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                          event.preventDefault();
                          event.stopPropagation();
                          const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 0.1 : 0.5);
                          applyRangePatch(
                            computeRangeSettingsPatch(
                              rangeMode,
                              activeRange.start + delta,
                              activeRange.end,
                              duration,
                              "start",
                            ),
                          );
                        }}
                        onPointerDown={(event) => beginDrag(event, { kind: "start", originRange: activeRange })}
                        onPointerMove={handleTrackPointerMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        role="slider"
                        tabIndex={0}
                      >
                        <span aria-hidden="true" className="h-5 w-0.5 rounded-full bg-white/90" />
                      </div>

                      {/* Right Out Handle */}
                      <div
                        aria-label="End time handle"
                        aria-valuemax={Number(duration.toFixed(1))}
                        aria-valuemin={Number(activeRange.start.toFixed(1))}
                        aria-valuenow={Number(activeRange.end.toFixed(1))}
                        aria-valuetext={formatTimecode(activeRange.end)}
                        className="absolute inset-y-0 right-0 z-10 flex w-3.5 cursor-ew-resize items-center justify-center rounded-r-sm bg-primary text-primary-foreground shadow-xs hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        data-slot="timeline-handle-end"
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                          event.preventDefault();
                          event.stopPropagation();
                          const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 0.1 : 0.5);
                          applyRangePatch(
                            computeRangeSettingsPatch(
                              rangeMode,
                              activeRange.start,
                              activeRange.end + delta,
                              duration,
                              "end",
                            ),
                          );
                        }}
                        onPointerDown={(event) => beginDrag(event, { kind: "end", originRange: activeRange })}
                        onPointerMove={handleTrackPointerMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        role="slider"
                        tabIndex={0}
                      >
                        <span aria-hidden="true" className="h-5 w-0.5 rounded-full bg-white/90" />
                      </div>
                    </div>
                  </>
                ) : null}

                {/* Playhead Needle */}
                <div
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2",
                    activeKind === "video" && filmstrip.length > 0
                      ? "bg-white shadow-[0_0_6px_rgba(0,0,0,0.85)]"
                      : "bg-primary shadow-[0_0_4px_rgba(0,102,255,0.45)]",
                  )}
                  data-slot="timeline-playhead"
                  style={{ left: `${progressRatio * 100}%` }}
                >
                  <span
                    className={cn(
                      "absolute -top-0.5 left-1/2 block size-2.5 -translate-x-1/2 rotate-45 rounded-[2px] shadow-xs",
                      activeKind === "video" && filmstrip.length > 0
                        ? "border border-black/30 bg-white"
                        : "border border-white bg-primary",
                    )}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );

  if (!hasSideSettings) return editorStage;

  return (
    <SettingsStack
      className="h-full"
      defaultCollapsed={props.spec.optionsPanel?.defaultCollapsed === false ? undefined : "secondary"}
      defaultSize={75}
      minSize={75}
    >
      {editorStage}
      <Stack className="h-full">
        <Stack className="min-h-0 flex-1 [&>*]:h-full">
          <ToolOptionsPanel
            aria-label={t("options")}
            className="h-full overflow-y-auto bg-card p-[22px] max-sm:[&_[data-slot=button]]:!min-h-11 [@media(pointer:coarse)]:[&_[data-slot=button]]:!min-h-11"
            title={t("options")}
            variant="plain"
          >
            <SettingsPanel
              className={props.spec.optionsPanel?.layout === "grid" ? "grid-cols-2" : undefined}
              disabled={props.disabled}
              layout={props.spec.optionsPanel?.layout}
              onChange={props.onSettingChange}
              pane="side"
              spec={props.spec.settings}
              values={props.settings}
            />
          </ToolOptionsPanel>
        </Stack>
      </Stack>
    </SettingsStack>
  );
}

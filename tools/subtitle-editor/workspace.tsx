"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Caption,
  ColorControl,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldLabel,
  FileChip,
  Input,
  Muted,
  Overline,
  ProcessingStatus,
  Select,
  Separator,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  ToolActionButton,
  ToolOptionsPanel,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkspacePanelHeader,
  toast,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import {
  AlertTriangle,
  Captions,
  CheckCircle2,
  ChevronDown,
  Download,
  Film,
  Flame,
  Merge,
  Pause,
  Play,
  Plus,
  Scissors,
  SkipBack,
  SkipForward,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  WrapText,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";

import { validateFileSelection } from "@/components/FileInput";
import { SettingsStack, SplitStack, Stack } from "@/components/Stacks";
import { FileIntakeSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  computeRulerTicks,
  extractAudioWaveform,
  extractVideoFilmstrip,
  formatTimecode,
} from "@/lib/tool-framework/media/timeline";
import { createOutputFilename } from "@/lib/tool-framework/media/validation";
import { burnInSubtitlesMp4, muxSoftSubtitlesMp4 } from "./burnIn";
import {
  DEFAULT_CAPTION_STYLE,
  QA_THRESHOLDS,
  SAMPLE_SRT,
  autoWrapCueText,
  createCueId,
  findActiveCue,
  findNextCueSlot,
  fixOverlaps,
  formatSrtTimestamp,
  getCuesSpanMs,
  mergeCueWithNext,
  parseSubtitleTimestamp,
  parseSubtitles,
  serializeSrt,
  serializeTranscript,
  serializeVtt,
  shiftCues,
  sortCues,
  splitCueAt,
  summarizeQa,
  twoPointResync,
  type CaptionStyle,
  type CaptionVerticalPosition,
  type CueQaReport,
  type SubtitleCue,
} from "./subtitles";

const SUBTITLE_FILE_RE = /\.(srt|vtt)$/i;
const VIDEO_FILE_RE = /\.(mp4|m4v|webm|mov)$/i;
const MIN_CUE_MS = 200;

type CueDragState =
  | { readonly kind: "playhead" }
  | {
      readonly kind: "move";
      readonly cueId: string;
      readonly originStartMs: number;
      readonly originEndMs: number;
      readonly anchorMs: number;
    }
  | {
      readonly kind: "resize-start";
      readonly cueId: string;
      readonly originStartMs: number;
      readonly originEndMs: number;
    }
  | {
      readonly kind: "resize-end";
      readonly cueId: string;
      readonly originStartMs: number;
      readonly originEndMs: number;
    };

interface LocalExportOutput {
  readonly id: string;
  readonly name: string;
  readonly mode: "soft-mp4" | "burn-mp4";
  readonly url: string;
  readonly size: number;
  readonly cueCount: number;
}

function isSubtitleFile(file: File): boolean {
  return (
    SUBTITLE_FILE_RE.test(file.name) ||
    file.type === "text/vtt" ||
    file.type === "application/x-subrip" ||
    file.type === "text/srt"
  );
}

function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || VIDEO_FILE_RE.test(file.name);
}

function resolveVideoExt(file: File): string {
  const dot = file.name.lastIndexOf(".");
  if (dot > 0 && dot < file.name.length - 1) {
    const ext = file.name
      .slice(dot + 1)
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
    if (ext) return ext;
  }
  if (file.type === "video/webm") return "webm";
  if (file.type === "video/quicktime") return "mov";
  return "mp4";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1).replace(/\.0$/, "")} ${units[unit]}`;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function combineColorAndOpacity(color: string, opacityPercent: number): string {
  const alpha = Math.max(0, Math.min(1, opacityPercent / 100));
  const trimmed = color.trim();
  const hex6 = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex6) {
    if (alpha >= 0.999) return trimmed;
    const r = parseInt(hex6[1].slice(0, 2), 16);
    const g = parseInt(hex6[1].slice(2, 4), 16);
    const b = parseInt(hex6[1].slice(4, 6), 16);
    return `rgb(${r} ${g} ${b} / ${Number(alpha.toFixed(3))})`;
  }
  const rgbMatch = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (alpha >= 0.999) {
      return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
    }
    return `rgb(${r} ${g} ${b} / ${Number(alpha.toFixed(3))})`;
  }
  return trimmed || "#000000";
}

function splitColorAndOpacity(cssColor: string, fallbackColor: string): { color: string; opacity: number } {
  const trimmed = cssColor.trim();
  const hex6 = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex6) {
    return { color: trimmed, opacity: 100 };
  }
  const rgbMatch = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[/,]\s*([\d.]+%?))?\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    const r = Math.min(255, Number(rgbMatch[1]));
    const g = Math.min(255, Number(rgbMatch[2]));
    const b = Math.min(255, Number(rgbMatch[3]));
    const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
    let alpha = 1;
    if (rgbMatch[4]) {
      alpha = rgbMatch[4].endsWith("%") ? parseFloat(rgbMatch[4]) / 100 : parseFloat(rgbMatch[4]);
    }
    return { color: hex, opacity: Math.round(Math.max(0, Math.min(1, alpha)) * 100) };
  }
  return { color: trimmed || fallbackColor, opacity: 100 };
}

function readCaptionStyle(settings: Readonly<Record<string, unknown>>): CaptionStyle {
  const pos: CaptionVerticalPosition =
    settings.position === "top" || settings.position === "center" ? settings.position : "bottom";
  return {
    fontSize:
      typeof settings.fontSize === "number" && Number.isFinite(settings.fontSize)
        ? Math.max(16, Math.min(56, settings.fontSize))
        : DEFAULT_CAPTION_STYLE.fontSize,
    textColor:
      typeof settings.textColor === "string" && settings.textColor.trim()
        ? settings.textColor
        : DEFAULT_CAPTION_STYLE.textColor,
    backgroundColor:
      typeof settings.backgroundColor === "string" && settings.backgroundColor.trim()
        ? settings.backgroundColor
        : DEFAULT_CAPTION_STYLE.backgroundColor,
    backgroundOpacity:
      typeof settings.backgroundOpacity === "number" && Number.isFinite(settings.backgroundOpacity)
        ? Math.max(0, Math.min(100, settings.backgroundOpacity))
        : DEFAULT_CAPTION_STYLE.backgroundOpacity,
    outline: typeof settings.outline === "boolean" ? settings.outline : DEFAULT_CAPTION_STYLE.outline,
    shadow: typeof settings.shadow === "boolean" ? settings.shadow : DEFAULT_CAPTION_STYLE.shadow,
    position: pos,
    marginPx:
      typeof settings.marginPx === "number" && Number.isFinite(settings.marginPx)
        ? Math.max(8, Math.min(140, settings.marginPx))
        : DEFAULT_CAPTION_STYLE.marginPx,
  };
}

function CaptionPreviewOverlay({
  cue,
  stageHeight,
  style,
}: {
  cue: SubtitleCue | null;
  stageHeight: number;
  style: CaptionStyle;
}) {
  if (!cue || !cue.text.trim()) return null;

  const scale = Math.max(0.28, (stageHeight > 0 ? stageHeight : 360) / 720);
  const fontSize = Math.max(10, Math.round(style.fontSize * scale));
  const padX = Math.max(6, Math.round(fontSize * 0.55));
  const padY = Math.max(3, Math.round(fontSize * 0.28));
  const radius = Math.max(4, Math.round(fontSize * 0.28));
  const margin = Math.max(6, Math.round(style.marginPx * scale));
  const bg = combineColorAndOpacity(style.backgroundColor, style.backgroundOpacity);

  const positionClass =
    style.position === "top" ? "items-start" : style.position === "center" ? "items-center" : "items-end";

  const textShadows: string[] = [];
  if (style.outline) {
    const stroke = Math.max(1, Math.round(fontSize * 0.06));
    textShadows.push(
      `-${stroke}px -${stroke}px 0 rgba(0,0,0,0.92)`,
      `${stroke}px -${stroke}px 0 rgba(0,0,0,0.92)`,
      `-${stroke}px ${stroke}px 0 rgba(0,0,0,0.92)`,
      `${stroke}px ${stroke}px 0 rgba(0,0,0,0.92)`,
    );
  }
  if (style.shadow) {
    textShadows.push(
      `0 ${Math.max(1, Math.round(fontSize * 0.08))}px ${Math.max(3, Math.round(fontSize * 0.2))}px rgba(0,0,0,0.85)`,
    );
  }

  const boxStyle: CSSProperties = {
    fontSize: `${fontSize}px`,
    lineHeight: 1.32,
    padding: `${padY}px ${padX}px`,
    borderRadius: `${radius}px`,
    color: style.textColor,
    backgroundColor: style.backgroundOpacity > 0 ? bg : "transparent",
    textShadow: textShadows.length > 0 ? textShadows.join(", ") : undefined,
    marginTop: style.position === "top" ? `${margin}px` : undefined,
    marginBottom: style.position === "bottom" ? `${margin}px` : undefined,
  };

  return (
    <div
      aria-live="off"
      className={cn("pointer-events-none absolute inset-0 flex justify-center px-[5%]", positionClass)}
      data-slot="caption-live-overlay"
    >
      <div className="max-w-full text-center font-semibold break-words whitespace-pre-wrap" style={boxStyle}>
        {cue.text}
      </div>
    </div>
  );
}

function CueTimeInput({
  ariaLabel,
  disabled,
  ms,
  onCommit,
}: {
  ariaLabel: string;
  disabled?: boolean;
  ms: number;
  onCommit: (nextMs: number) => void;
}) {
  const formatted = formatSrtTimestamp(ms);
  const [draft, setDraft] = useState(formatted);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setDraft(formatted);
    setInvalid(false);
  }, [formatted]);

  const commit = () => {
    const parsed = parseSubtitleTimestamp(draft);
    if (parsed === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (parsed !== ms) onCommit(parsed);
  };

  return (
    <Input
      aria-invalid={invalid || undefined}
      aria-label={ariaLabel}
      className={cn(
        "h-7 w-[6.6rem] px-1.5 font-mono text-[11px] tabular-nums",
        invalid && "border-destructive focus-visible:ring-destructive/20",
      )}
      disabled={disabled}
      onBlur={commit}
      onChange={(event) => {
        setDraft(event.currentTarget.value);
        if (invalid) setInvalid(false);
      }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          setDraft(formatted);
          setInvalid(false);
          event.currentTarget.blur();
        }
      }}
      spellCheck={false}
      value={draft}
    />
  );
}

function WaveformStrip({ peaks, progressRatio }: { peaks: readonly number[]; progressRatio: number }) {
  const displayPeaks =
    peaks.length > 0
      ? peaks
      : Array.from(
          { length: 72 },
          (_, index) => 0.18 + 0.52 * Math.abs(Math.sin(index * 0.43 + 0.8) * Math.cos(index * 0.17)),
        );

  return (
    <div aria-hidden="true" className="flex h-full w-full items-center gap-[2px] px-1.5">
      {displayPeaks.map((peak, index) => {
        const ratio = (index + 0.5) / displayPeaks.length;
        const played = ratio <= progressRatio;
        const heightPct = Math.round(Math.max(12, Math.min(92, peak * 86)));
        return (
          <span
            key={index}
            className={cn("min-w-0 flex-1 rounded-full", played ? "bg-primary/80" : "bg-foreground/20")}
            style={{ height: `${heightPct}%` }}
          />
        );
      })}
    </div>
  );
}

export default function SubtitleEditorWorkspace(props: WorkspaceProps) {
  const fileInputSpec = props.spec.input.kind === "files" ? props.spec.input : null;

  const videoFile = props.input.files.find(isVideoFile);
  const subtitleFile = props.input.files.find(isSubtitleFile);

  const [cues, setCues] = useState<SubtitleCue[]>(() => {
    if (props.input.text.trim()) {
      return [...parseSubtitles(props.input.text).cues];
    }
    return [];
  });
  const [hasStartedBlank, setHasStartedBlank] = useState(false);
  const [subtitleSourceLabel, setSubtitleSourceLabel] = useState<string>("");
  const [selectedCueId, setSelectedCueId] = useState<string | null>(null);
  const [cueFilter, setCueFilter] = useState<"all" | "issues">("all");
  const [inputIssue, setInputIssue] = useState("");

  // Media & playback state
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoMeta, setVideoMeta] = useState<{ width: number; height: number } | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [zoom, setZoom] = useState<1 | 2 | 4>(1);
  const [filmstrip, setFilmstrip] = useState<readonly string[]>([]);
  const [waveform, setWaveform] = useState<readonly number[]>([]);
  const [stageHeight, setStageHeight] = useState(360);

  // Sync & Repair inputs
  const [shiftOffsetText, setShiftOffsetText] = useState("250");
  const [resyncFirstText, setResyncFirstText] = useState("00:00:00,500");
  const [resyncLastText, setResyncLastText] = useState("00:00:20,100");
  const [syncError, setSyncError] = useState("");

  // Local FFmpeg export state
  const [exportRunning, setExportRunning] = useState(false);
  const [exportPercent, setExportPercent] = useState<number | undefined>(undefined);
  const [exportStage, setExportStage] = useState("");
  const [exportError, setExportError] = useState("");
  const [exportOutput, setExportOutput] = useState<LocalExportOutput | null>(null);
  const [viewMode, setViewMode] = useState<"source" | "output">("source");

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const videoPickerRef = useRef<HTMLInputElement | null>(null);
  const subtitlePickerRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<CueDragState | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const lastSubtitleFileRef = useRef<File | null>(null);
  const lastSyncedTextRef = useRef<string>(props.input.text);
  const cueRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const style = readCaptionStyle(props.settings);
  const qa = summarizeQa(cues);
  const cuesSpanSec = getCuesSpanMs(cues) / 1000;
  const effectiveDuration = Math.max(videoDuration, cuesSpanSec > 0 ? cuesSpanSec + 1 : 0, 10);
  const activeCue = findActiveCue(cues, currentTime * 1000);
  const hasStudioContent = Boolean(videoFile || subtitleFile || cues.length > 0 || hasStartedBlank);
  const showingOutput = viewMode === "output" && Boolean(exportOutput);
  const isBusy = Boolean(props.disabled || props.running || exportRunning);

  // Inform outer workbench toolbar that export controls live inside this studio.
  const onToolbarActionsChange = props.onToolbarActionsChange;
  useEffect(() => {
    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      onCancel: exportRunning ? () => exportAbortRef.current?.abort() : undefined,
    });
    return () => onToolbarActionsChange?.(null);
  }, [exportRunning, onToolbarActionsChange]);

  // Manage object URL for source video file.
  useEffect(() => {
    if (!videoFile) {
      setVideoUrl(null);
      setVideoDuration(0);
      setVideoMeta(null);
      setFilmstrip([]);
      setWaveform([]);
      setPlaying(false);
      return;
    }
    const nextUrl = URL.createObjectURL(videoFile);
    setVideoUrl(nextUrl);
    setVideoDuration(0);
    setVideoMeta(null);
    setFilmstrip([]);
    setWaveform([]);
    setCurrentTime(0);
    setPlaying(false);
    setViewMode("source");
    return () => URL.revokeObjectURL(nextUrl);
  }, [videoFile]);

  // Revoke previous exported video object URL on replacement or unmount.
  useEffect(() => {
    return () => {
      if (exportOutput) URL.revokeObjectURL(exportOutput.url);
    };
  }, [exportOutput]);

  // Parse newly added subtitle file automatically.
  useEffect(() => {
    if (!subtitleFile || subtitleFile === lastSubtitleFileRef.current) return;
    lastSubtitleFileRef.current = subtitleFile;
    let active = true;
    void subtitleFile.text().then((raw) => {
      if (!active) return;
      const parsed = parseSubtitles(raw, subtitleFile.name);
      const nextCues = [...parsed.cues];
      setCues(nextCues);
      setSubtitleSourceLabel(subtitleFile.name);
      setHasStartedBlank(true);
      if (nextCues.length > 0) {
        setSelectedCueId(nextCues[0].id);
        setResyncFirstText(formatSrtTimestamp(nextCues[0].startMs));
        setResyncLastText(formatSrtTimestamp(nextCues[nextCues.length - 1].startMs));
      }
      const serialized = serializeSrt(nextCues);
      lastSyncedTextRef.current = serialized;
      props.onInputChange({ ...props.input, text: serialized });
      if (parsed.warnings.length > 0) {
        toast.info(`Loaded ${nextCues.length} cues with ${parsed.warnings.length} parser note(s).`);
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtitleFile]);

  // Respond to external resets or example loads pushed via props.input.text.
  useEffect(() => {
    if (props.input.text === lastSyncedTextRef.current) return;
    lastSyncedTextRef.current = props.input.text;
    if (!props.input.text.trim()) {
      setCues([]);
      setSelectedCueId(null);
      setSubtitleSourceLabel("");
      setHasStartedBlank(false);
      return;
    }
    const parsed = parseSubtitles(props.input.text);
    const nextCues = [...parsed.cues];
    setCues(nextCues);
    setSubtitleSourceLabel("Example captions");
    setHasStartedBlank(true);
    if (nextCues.length > 0) {
      setSelectedCueId(nextCues[0].id);
      setResyncFirstText(formatSrtTimestamp(nextCues[0].startMs));
      setResyncLastText(formatSrtTimestamp(nextCues[nextCues.length - 1].startMs));
    }
  }, [props.input.text]);

  // Measure rendered video/caption stage height so preview font matches burn-in proportions.
  useEffect(() => {
    const node = stageBoxRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      if (rect.height > 0) setStageHeight(rect.height);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasStudioContent, videoUrl, showingOutput]);

  // Extract audio waveform peaks from video.
  useEffect(() => {
    if (!videoFile) return;
    const controller = new AbortController();
    void extractAudioWaveform(videoFile, 84, controller.signal).then((peaks) => {
      if (!controller.signal.aborted) setWaveform(peaks);
    });
    return () => controller.abort();
  }, [videoFile]);

  // Extract video filmstrip frames once duration is known.
  useEffect(() => {
    if (!videoUrl || videoDuration <= 0) return;
    const controller = new AbortController();
    void extractVideoFilmstrip(videoUrl, videoDuration, 12, controller.signal).then((frames) => {
      if (!controller.signal.aborted) setFilmstrip(frames);
    });
    return () => controller.abort();
  }, [videoUrl, videoDuration]);

  // Sync mute & volume to <video>.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = volume;
  }, [muted, volume, videoUrl, showingOutput]);

  // Smooth rAF playhead sync for video OR virtual preview clock when editing captions without video.
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;

    if (videoFile && !showingOutput && videoRef.current) {
      const el = videoRef.current;
      const tick = () => {
        setCurrentTime(el.currentTime);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }

    if (!videoFile) {
      let lastStamp = performance.now();
      const tick = (now: number) => {
        const dt = (now - lastStamp) / 1000;
        lastStamp = now;
        setCurrentTime((prev) => {
          const next = prev + dt;
          if (next >= effectiveDuration) {
            setPlaying(false);
            return effectiveDuration;
          }
          return next;
        });
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }
  }, [playing, videoFile, showingOutput, effectiveDuration]);

  // Gently keep active cue visible while playing (never interrupts active text editing).
  const activeCueId = activeCue?.id ?? null;
  useEffect(() => {
    if (!playing || !activeCueId) return;
    const row = cueRowRefs.current.get(activeCueId);
    row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [playing, activeCueId]);

  const commitCues = (next: SubtitleCue[], keepUnsorted = false) => {
    const finalCues = keepUnsorted ? next : sortCues(next);
    setCues(finalCues);
    const serialized = serializeSrt(finalCues);
    lastSyncedTextRef.current = serialized;
    props.onInputChange({ ...props.input, text: serialized });
  };

  const seekTo = (nextSec: number, maxDurationSec = effectiveDuration) => {
    const clamped = Math.max(0, Math.min(Math.max(effectiveDuration, maxDurationSec), nextSec));
    setCurrentTime(clamped);
    const el = videoRef.current;
    if (el && Number.isFinite(clamped)) {
      el.currentTime = Math.min(el.duration || clamped, clamped);
    }
  };

  const togglePlay = () => {
    if (videoFile && videoRef.current) {
      const el = videoRef.current;
      if (el.paused) {
        if (el.currentTime >= (el.duration || effectiveDuration) - 0.05) {
          el.currentTime = 0;
          setCurrentTime(0);
        }
        void el.play().catch(() => {});
      } else {
        el.pause();
      }
      return;
    }
    // Virtual caption playback without video
    setPlaying((prev) => {
      if (!prev && currentTime >= effectiveDuration - 0.05) {
        setCurrentTime(0);
      }
      return !prev;
    });
  };

  const addIncomingFiles = (incoming: File[]) => {
    if (!fileInputSpec || isBusy || incoming.length === 0) return;

    // Smart merge: keep existing video when adding subtitles, and keep existing subtitles when adding video.
    let nextVideo = videoFile;
    let nextSub = subtitleFile;
    const rejected: string[] = [];

    for (const file of incoming) {
      const check = validateFileSelection([], [file], { ...fileInputSpec, multiple: false, maxFiles: 1 });
      if (check.issue || check.files.length === 0) {
        rejected.push(check.issue || `${file.name} could not be added.`);
        continue;
      }
      if (isSubtitleFile(file)) {
        nextSub = file;
      } else if (isVideoFile(file)) {
        nextVideo = file;
      } else {
        rejected.push(`${file.name} is not a supported video or subtitle file.`);
      }
    }

    const combined: File[] = [];
    if (nextVideo) combined.push(nextVideo);
    if (nextSub) combined.push(nextSub);

    setInputIssue(rejected.join(" "));
    if (combined.length > 0) {
      setHasStartedBlank(true);
      props.onInputChange({ ...props.input, files: combined });
    }
  };

  const removeVideoFile = () => {
    if (isBusy) return;
    setInputIssue("");
    const remaining = subtitleFile ? [subtitleFile] : [];
    props.onInputChange({ ...props.input, files: remaining });
  };

  const loadSampleDeck = () => {
    const parsed = parseSubtitles(SAMPLE_SRT, "sample.srt");
    const nextCues = [...parsed.cues];
    setSubtitleSourceLabel("Sample captions");
    setHasStartedBlank(true);
    setSelectedCueId(nextCues[0]?.id ?? null);
    setResyncFirstText(formatSrtTimestamp(nextCues[0]?.startMs ?? 500));
    setResyncLastText(formatSrtTimestamp(nextCues[nextCues.length - 1]?.startMs ?? 20100));
    commitCues(nextCues);
    seekTo(0.5);
    toast.success(`Loaded ${nextCues.length} sample cues.`);
  };

  const startBlankDeck = () => {
    const firstCue: SubtitleCue = {
      id: createCueId("cue"),
      startMs: 500,
      endMs: 3500,
      text: "Type your first caption here",
    };
    setSubtitleSourceLabel("Untitled captions");
    setHasStartedBlank(true);
    setSelectedCueId(firstCue.id);
    commitCues([firstCue]);
    seekTo(0.5);
  };

  const nextAppendAnchorMs =
    cues.length > 0 ? Math.max(...cues.map((cue) => cue.endMs)) + 100 : Math.round(currentTime * 1000);
  const nextAppendSlot = findNextCueSlot(cues, {
    anchorMs: nextAppendAnchorMs,
    defaultDurationMs: 2500,
    minDurationMs: MIN_CUE_MS,
    gapMs: 100,
    maxDurationMs: videoDuration > 0 ? Math.round(videoDuration * 1000) : undefined,
  });
  const nextAppendStartMs = nextAppendSlot.startMs;

  const insertCueAtSlot = (slot: { readonly startMs: number; readonly endMs: number }) => {
    const created: SubtitleCue = {
      id: createCueId("cue"),
      startMs: slot.startMs,
      endMs: slot.endMs,
      text: "New caption",
    };
    setHasStartedBlank(true);
    if (!subtitleSourceLabel) setSubtitleSourceLabel("Untitled captions");
    setSelectedCueId(created.id);
    commitCues([...cues, created]);
    requestAnimationFrame(() => {
      cueRowRefs.current.get(created.id)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    });
  };

  const addCueAtPlayhead = () => {
    const slot = findNextCueSlot(cues, {
      anchorMs: Math.round(currentTime * 1000),
      defaultDurationMs: 2500,
      minDurationMs: MIN_CUE_MS,
      gapMs: 100,
      maxDurationMs: Math.round(effectiveDuration * 1000),
    });
    insertCueAtSlot(slot);
  };

  const addCueAtEnd = () => {
    insertCueAtSlot(nextAppendSlot);
  };

  const updateCue = (
    id: string,
    patch: Partial<Pick<SubtitleCue, "startMs" | "endMs" | "text">>,
    sortAfter = false,
  ) => {
    const next = cues.map((cue) => (cue.id === id ? { ...cue, ...patch } : cue));
    commitCues(next, !sortAfter);
  };

  const deleteCue = (id: string) => {
    const next = cues.filter((cue) => cue.id !== id);
    if (selectedCueId === id) setSelectedCueId(null);
    commitCues(next, true);
  };

  const handleSplitAtPlayhead = () => {
    const playheadMs = Math.round(currentTime * 1000);
    const target = activeCue ?? cues.find((c) => c.id === selectedCueId) ?? null;
    if (!target) return;
    const splitMs =
      playheadMs > target.startMs + 100 && playheadMs < target.endMs - 100
        ? playheadMs
        : Math.round((target.startMs + target.endMs) / 2);
    const next = splitCueAt(cues, target.id, splitMs);
    commitCues(next, true);
    toast.success("Split cue into two segments.");
  };

  const handleSplitCue = (cue: SubtitleCue) => {
    const playheadMs = Math.round(currentTime * 1000);
    const splitMs =
      playheadMs > cue.startMs + 100 && playheadMs < cue.endMs - 100
        ? playheadMs
        : Math.round((cue.startMs + cue.endMs) / 2);
    commitCues(splitCueAt(cues, cue.id, splitMs), true);
  };

  const handleMergeCue = (id: string) => {
    commitCues(mergeCueWithNext(cues, id), true);
  };

  const handleWrapCue = (cue: SubtitleCue) => {
    const wrapped = autoWrapCueText(cue.text, QA_THRESHOLDS.maxLineLength);
    updateCue(cue.id, { text: wrapped });
  };

  const applyShift = (offsetMs: number) => {
    if (!Number.isFinite(offsetMs) || offsetMs === 0 || cues.length === 0) return;
    setSyncError("");
    const shifted = shiftCues(cues, offsetMs);
    commitCues(shifted, true);
    if (shifted.length > 0) {
      setResyncFirstText(formatSrtTimestamp(shifted[0].startMs));
      setResyncLastText(formatSrtTimestamp(shifted[shifted.length - 1].startMs));
    }
    toast.success(
      `Shifted ${shifted.length} cue${shifted.length === 1 ? "" : "s"} by ${offsetMs > 0 ? `+${offsetMs}` : offsetMs} ms.`,
    );
  };

  const applyTwoPointResync = () => {
    if (cues.length === 0) return;
    const firstMs = parseSubtitleTimestamp(resyncFirstText);
    const lastMs = parseSubtitleTimestamp(resyncLastText);
    if (firstMs === null || lastMs === null) {
      setSyncError("Enter valid timestamps like 00:00:01,200.");
      return;
    }
    if (cues.length > 1 && lastMs <= firstMs) {
      setSyncError("Last cue timestamp must be later than the first cue timestamp.");
      return;
    }
    setSyncError("");
    const synced = twoPointResync(cues, firstMs, lastMs);
    commitCues(synced, true);
    toast.success(`Resynced ${synced.length} cues across timeline.`);
  };

  const handleFixOverlaps = () => {
    if (cues.length <= 1) return;
    const fixed = fixOverlaps(cues, 40);
    commitCues(fixed, true);
    toast.success("Resolved overlapping timestamps with a 40 ms gap.");
  };

  const handleAutoWrapAll = () => {
    if (cues.length === 0) return;
    const wrapped = cues.map((cue) => ({
      ...cue,
      text: autoWrapCueText(cue.text, QA_THRESHOLDS.maxLineLength),
    }));
    commitCues(wrapped, true);
    toast.success("Auto-wrapped all cues to 42 characters per line.");
  };

  const exportTextTrack = (format: "srt" | "vtt" | "txt") => {
    if (cues.length === 0) {
      toast.error("Add at least one subtitle cue before exporting.");
      return;
    }
    const content =
      format === "srt" ? serializeSrt(cues) : format === "vtt" ? serializeVtt(cues) : serializeTranscript(cues);
    const mime =
      format === "srt"
        ? "application/x-subrip;charset=utf-8"
        : format === "vtt"
          ? "text/vtt;charset=utf-8"
          : "text/plain;charset=utf-8";
    const baseName = videoFile?.name ?? subtitleFile?.name ?? "captions";
    const filename = createOutputFilename(baseName, format, format === "txt" ? "transcript" : "captions");
    triggerBlobDownload(new Blob([content], { type: mime }), filename);
    toast.success(`Downloaded ${filename}`);
  };

  const runVideoExport = async (mode: "soft-mp4" | "burn-mp4") => {
    if (!videoFile) {
      toast.error("Add a video file first to export a subtitled MP4.");
      return;
    }
    if (cues.length === 0) {
      toast.error("Add at least one subtitle cue before exporting.");
      return;
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportRunning(true);
    setExportError("");
    setExportPercent(0);
    setExportStage(mode === "soft-mp4" ? "Preparing soft-subtitle mux…" : "Preparing caption burn-in…");

    try {
      const videoBytes = new Uint8Array(await videoFile.arrayBuffer());
      controller.signal.throwIfAborted();
      const inputExt = resolveVideoExt(videoFile);

      const outputBytes =
        mode === "soft-mp4"
          ? await muxSoftSubtitlesMp4({
              videoBytes,
              inputExt,
              cues,
              onStatus: (stage) => setExportStage(stage),
              onProgress: (ratio) => setExportPercent(Math.round(ratio * 100)),
              signal: controller.signal,
            })
          : await burnInSubtitlesMp4({
              videoBytes,
              inputExt,
              cues,
              videoWidth: videoMeta?.width || 1280,
              videoHeight: videoMeta?.height || 720,
              style,
              onStatus: (stage) => setExportStage(stage),
              onProgress: (ratio) => setExportPercent(Math.round(ratio * 100)),
              signal: controller.signal,
            });

      controller.signal.throwIfAborted();

      const filename = createOutputFilename(
        videoFile.name,
        "mp4",
        mode === "burn-mp4" ? "burned-captions" : "subtitled",
      );
      const blob = new Blob([outputBytes.slice().buffer], { type: "video/mp4" });
      const url = URL.createObjectURL(blob);

      setExportOutput((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return {
          id: `${Date.now()}`,
          name: filename,
          mode,
          url,
          size: outputBytes.byteLength,
          cueCount: cues.length,
        };
      });
      setViewMode("output");
      toast.success(
        mode === "burn-mp4"
          ? `Burned ${cues.length} captions into ${filename}`
          : `Muxed ${cues.length} toggleable captions into ${filename}`,
      );
    } catch (error: unknown) {
      if (error instanceof Error && error.name === "AbortError") {
        toast.info("Video export cancelled.");
      } else {
        const message =
          error instanceof Error && error.message && !/ffmpeg|wasm|webassembly/i.test(error.message)
            ? error.message
            : "Could not export subtitled MP4 video.";
        setExportError(message);
        toast.error(message);
      }
    } finally {
      exportAbortRef.current = null;
      setExportRunning(false);
    }
  };

  // Timeline coordinate & pointer drag handling
  const msFromClientX = (clientX: number): number => {
    const track = trackRef.current;
    if (!track || effectiveDuration <= 0) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * effectiveDuration * 1000);
  };

  const beginTimelineDrag = (event: ReactPointerEvent<HTMLElement>, state: CueDragState) => {
    if (isBusy) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events may not support capture.
    }
    dragRef.current = state;
    if (state.kind !== "playhead") {
      setSelectedCueId(state.cueId);
    }
  };

  const handleTimelinePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const activeDrag = dragRef.current;
    if (!activeDrag) return;
    event.stopPropagation();
    const pointerMs = msFromClientX(event.clientX);
    const maxMs = Math.round(effectiveDuration * 1000);

    if (activeDrag.kind === "playhead") {
      seekTo(pointerMs / 1000);
      return;
    }

    if (activeDrag.kind === "move") {
      const span = Math.max(MIN_CUE_MS, activeDrag.originEndMs - activeDrag.originStartMs);
      const delta = pointerMs - activeDrag.anchorMs;
      const nextStart = Math.max(0, Math.min(maxMs - span, activeDrag.originStartMs + delta));
      updateCue(activeDrag.cueId, { startMs: nextStart, endMs: nextStart + span }, false);
      return;
    }

    if (activeDrag.kind === "resize-start") {
      const nextStart = Math.max(0, Math.min(activeDrag.originEndMs - MIN_CUE_MS, pointerMs));
      updateCue(activeDrag.cueId, { startMs: nextStart }, false);
      return;
    }

    const nextEnd = Math.max(activeDrag.originStartMs + MIN_CUE_MS, Math.min(maxMs, pointerMs));
    updateCue(activeDrag.cueId, { endMs: nextEnd }, false);
  };

  const endTimelineDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const activeDrag = dragRef.current;
    if (!activeDrag) return;
    event.stopPropagation();
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic events.
    }
    dragRef.current = null;
    if (activeDrag.kind !== "playhead") {
      commitCues(cues, false);
    }
  };

  const visibleCues =
    cueFilter === "issues" ? cues.filter((cue) => (qa.reports.get(cue.id)?.warnings.length ?? 0) > 0) : cues;

  const progressRatio = effectiveDuration > 0 ? Math.max(0, Math.min(1, currentTime / effectiveDuration)) : 0;
  const rulerTicks = computeRulerTicks(effectiveDuration, Math.round(8 * zoom));
  const pillColorValue = combineColorAndOpacity(style.backgroundColor, style.backgroundOpacity);

  const hiddenPickers = (
    <>
      <input
        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
        aria-label="Choose video file"
        className="sr-only"
        disabled={isBusy}
        onChange={(event) => {
          if (event.currentTarget.files) addIncomingFiles(Array.from(event.currentTarget.files));
          event.currentTarget.value = "";
        }}
        ref={videoPickerRef}
        tabIndex={-1}
        type="file"
      />
      <input
        accept=".srt,.vtt,text/vtt,application/x-subrip"
        aria-label="Choose subtitle file"
        className="sr-only"
        disabled={isBusy}
        onChange={(event) => {
          if (event.currentTarget.files) addIncomingFiles(Array.from(event.currentTarget.files));
          event.currentTarget.value = "";
        }}
        ref={subtitlePickerRef}
        tabIndex={-1}
        type="file"
      />
    </>
  );

  // Empty Intake Screen
  if (!hasStudioContent && fileInputSpec) {
    return (
      <Stack className="h-full min-h-0 bg-card">
        {hiddenPickers}
        <FileIntakeSurface
          accept={fileInputSpec.accept}
          className="min-h-64 flex-1"
          disabled={isBusy}
          intakeDescription={fileInputSpec.dropzoneDescription}
          intakeIcon={<Subtitles aria-hidden="true" />}
          intakeTitle={fileInputSpec.label}
          maxFiles={2}
          multiple
          onFiles={addIncomingFiles}
          title="Subtitle & Caption Studio"
        />
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-border bg-muted/20 px-4 py-3">
          <Muted className="text-xs">No files handy?</Muted>
          <Button className="h-8" disabled={isBusy} onClick={loadSampleDeck} size="sm" type="button" variant="outline">
            <Sparkles aria-hidden="true" className="size-3.5" />
            Load Sample Cues
          </Button>
          <Button className="h-8" disabled={isBusy} onClick={startBlankDeck} size="sm" type="button" variant="ghost">
            <Plus aria-hidden="true" className="size-3.5" />
            Start Blank Track
          </Button>
        </div>
        {inputIssue ? (
          <Alert className="m-3 shrink-0" variant="destructive">
            <AlertTitle>Files not added</AlertTitle>
            <AlertDescription>{inputIssue}</AlertDescription>
          </Alert>
        ) : null}
      </Stack>
    );
  }

  const editorStage = (
    <div
      className="flex h-full min-h-0 min-w-0 flex-col bg-card outline-none"
      data-slot="subtitle-studio-editor"
      onDragOver={(event) => {
        if (!isBusy && Array.from(event.dataTransfer.types).includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(event) => {
        if (isBusy || !event.dataTransfer.files.length) return;
        event.preventDefault();
        addIncomingFiles(Array.from(event.dataTransfer.files));
      }}
      onKeyDown={(event) => {
        if (isEditableElement(event.target)) return;
        if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          togglePlay();
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          seekTo(currentTime - (event.shiftKey ? 0.1 : 0.5));
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          seekTo(currentTime + (event.shiftKey ? 0.1 : 0.5));
        }
      }}
      tabIndex={-1}
    >
      {hiddenPickers}

      {/* Top Header Bar: File metadata + QA summary grouped cleanly (NO floating video badges) */}
      <TooltipProvider>
        <WorkspacePanelHeader
          aria-label="Subtitle workspace"
          className="max-md:h-auto max-md:flex-wrap"
          actions={
            <div className="flex shrink-0 items-center gap-1.5 max-md:flex-wrap">
              {exportOutput ? (
                <Tabs
                  value={viewMode}
                  onValueChange={(next) => {
                    if (next === "source" || next === "output") setViewMode(next);
                  }}
                >
                  <TabsList aria-label="Preview mode" className="h-8 p-0.5" variant="segmented">
                    <TabsTrigger className="h-7 px-2.5 py-0 text-xs" value="source">
                      Editor
                    </TabsTrigger>
                    <TabsTrigger className="h-7 px-2.5 py-0 text-xs" value="output">
                      Exported MP4
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              ) : null}

              <Button
                className="h-8"
                disabled={isBusy}
                onClick={() => videoPickerRef.current?.click()}
                size="sm"
                type="button"
                variant="outline"
              >
                <Film aria-hidden="true" className="size-3.5" />
                {videoFile ? "Replace Video" : "Add Video"}
              </Button>

              <ToolActionButton
                action="upload"
                className="h-8"
                disabled={isBusy}
                onClick={() => subtitlePickerRef.current?.click()}
              >
                Import SRT/VTT
              </ToolActionButton>

              {cues.length === 0 ? (
                <Button
                  className="h-8"
                  disabled={isBusy}
                  onClick={loadSampleDeck}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <Sparkles aria-hidden="true" className="size-3.5" />
                  Sample
                </Button>
              ) : null}
            </div>
          }
        >
          <div className="flex min-w-0 items-center gap-2 overflow-hidden max-md:flex-wrap">
            {videoFile ? (
              <FileChip
                details={videoMeta ? `${videoMeta.width} × ${videoMeta.height}` : undefined}
                disabled={isBusy}
                file={videoFile}
                onRemove={removeVideoFile}
              />
            ) : (
              <Badge className="shrink-0 gap-1.5 text-[11px] font-medium" variant="secondary">
                <Subtitles aria-hidden="true" className="size-3" />
                {subtitleSourceLabel || "Caption Track"}
              </Badge>
            )}
            {videoMeta ? (
              <Badge
                className="hidden shrink-0 font-mono text-[11px] font-medium tabular-nums xl:inline-flex"
                variant="secondary"
              >
                {videoMeta.width} × {videoMeta.height}
              </Badge>
            ) : null}
            <Badge className="shrink-0 font-mono text-[11px] font-medium tabular-nums" variant="secondary">
              {cues.length} {cues.length === 1 ? "cue" : "cues"}
            </Badge>
            {qa.totalWarnings > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge
                    className="shrink-0 gap-1 border-amber-300 bg-amber-50 text-[11px] font-semibold text-amber-800"
                    variant="secondary"
                  >
                    <AlertTriangle aria-hidden="true" className="size-3" />
                    {qa.totalWarnings} QA
                  </Badge>
                </TooltipTrigger>
                <TooltipContent>
                  {qa.cuesWithWarnings} cue{qa.cuesWithWarnings === 1 ? "" : "s"} need attention (max {qa.maxCps} CPS
                  {qa.overlapCount > 0 ? `, ${qa.overlapCount} overlap${qa.overlapCount === 1 ? "" : "s"}` : ""}).
                </TooltipContent>
              </Tooltip>
            ) : cues.length > 0 ? (
              <Badge
                className="shrink-0 gap-1 border-emerald-300 bg-emerald-50 text-[11px] font-semibold text-emerald-800"
                variant="secondary"
              >
                <CheckCircle2 aria-hidden="true" className="size-3" />
                QA Clean
              </Badge>
            ) : null}
          </div>
        </WorkspacePanelHeader>
      </TooltipProvider>

      {/* Inline alerts */}
      {inputIssue ? (
        <Alert className="mx-3 mt-2 shrink-0" variant="destructive">
          <AlertTitle>File notice</AlertTitle>
          <AlertDescription>{inputIssue}</AlertDescription>
        </Alert>
      ) : null}
      {exportError ? (
        <Alert className="mx-3 mt-2 shrink-0" variant="destructive">
          <AlertTitle>Export failed</AlertTitle>
          <AlertDescription>{exportError}</AlertDescription>
        </Alert>
      ) : null}

      {/* Top Split Area: Left Video/Caption Monitor | Right Synced Cue List */}
      <div className="min-h-0 flex-1 overflow-hidden">
        <SplitStack className="h-full" defaultSize={52} maxSize={68} minSize={34} orientation="horizontal">
          {/* Left: Video Monitor or Caption Preview Stage */}
          <div className="flex h-full min-h-0 min-w-0 flex-col bg-[#101216]">
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 max-md:min-h-[220px]">
              {showingOutput && exportOutput ? (
                <video
                  aria-label={exportOutput.name}
                  className="max-h-full max-w-full rounded-md bg-black object-contain shadow-md"
                  controls
                  playsInline
                  src={exportOutput.url}
                />
              ) : videoUrl ? (
                <div
                  className="relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-md bg-black shadow-md"
                  ref={stageBoxRef}
                >
                  <video
                    aria-label={videoFile?.name ?? "Source video"}
                    className="block max-h-full max-w-full cursor-pointer object-contain"
                    onClick={togglePlay}
                    onEnded={() => setPlaying(false)}
                    onLoadedMetadata={(event) => {
                      const el = event.currentTarget;
                      if (Number.isFinite(el.duration) && el.duration > 0) setVideoDuration(el.duration);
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
                    ref={videoRef}
                    src={videoUrl}
                  />
                  <CaptionPreviewOverlay cue={activeCue} stageHeight={stageHeight} style={style} />
                  {!playing && !exportRunning && videoDuration > 0 ? (
                    <button
                      aria-label="Play video"
                      className="pointer-events-auto absolute grid size-12 place-items-center rounded-full bg-black/55 text-white shadow-lg ring-1 ring-white/20 backdrop-blur-xs transition-transform hover:scale-105 hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      onClick={togglePlay}
                      type="button"
                    >
                      <Play aria-hidden="true" className="ml-0.5 size-5 fill-current" />
                    </button>
                  ) : null}
                </div>
              ) : (
                /* Caption Preview Stage when editing .SRT / .VTT without a video */
                <div
                  className="relative flex aspect-video max-h-full w-full max-w-2xl cursor-pointer flex-col items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-gradient-to-b from-[#171a21] to-[#0c0e12] shadow-inner"
                  onClick={togglePlay}
                  ref={stageBoxRef}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-[6%] rounded border border-dashed border-white/10"
                  />
                  {!activeCue ? (
                    <div className="pointer-events-none flex flex-col items-center gap-1.5 px-6 text-center">
                      <Subtitles aria-hidden="true" className="size-7 text-white/30" />
                      <p className="text-xs font-medium text-white/60">
                        {cues.length > 0 ? "No active caption at playhead" : "Caption Preview Stage"}
                      </p>
                      <p className="text-[11px] text-white/40">
                        Press Play to preview timing, or add a video for synchronized playback &amp; MP4 burn-in.
                      </p>
                    </div>
                  ) : null}
                  <CaptionPreviewOverlay cue={activeCue} stageHeight={stageHeight} style={style} />
                </div>
              )}

              {/* Export processing overlay */}
              {exportRunning ? (
                <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
                  <div className="w-full max-w-sm rounded-xl border border-border bg-card p-4 shadow-lg">
                    <ProcessingStatus
                      action={
                        <Button
                          className="h-8"
                          onClick={() => exportAbortRef.current?.abort()}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Cancel
                        </Button>
                      }
                      detail={exportStage || "Processing locally in your browser…"}
                      progress={exportPercent}
                      title={exportPercent !== undefined ? `Exporting MP4 (${exportPercent}%)` : "Exporting MP4…"}
                    />
                  </div>
                </div>
              ) : null}
            </div>

            {/* Exported MP4 summary bar */}
            {exportOutput && !exportRunning ? (
              <div
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-card px-3 py-2"
                role="status"
              >
                <div className="flex min-w-0 items-center gap-2 text-xs">
                  <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0 text-emerald-700" />
                  <span className="truncate font-semibold text-foreground">{exportOutput.name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {formatBytes(exportOutput.size)}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    className="h-8"
                    onClick={() => setViewMode(showingOutput ? "source" : "output")}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {showingOutput ? "Back to Editor" : "Preview MP4"}
                  </Button>
                  <Button
                    className="h-8"
                    onClick={() => {
                      const anchor = document.createElement("a");
                      anchor.href = exportOutput.url;
                      anchor.download = exportOutput.name;
                      document.body.appendChild(anchor);
                      anchor.click();
                      anchor.remove();
                    }}
                    size="sm"
                    type="button"
                  >
                    <Download aria-hidden="true" className="size-3.5" />
                    Download MP4
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Right: Synced Scrollable Cue List */}
          <TooltipProvider>
            <div className="flex h-full min-h-0 min-w-0 flex-col bg-card">
              <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3 max-md:h-auto max-md:flex-wrap max-md:py-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Overline className="text-muted-foreground">Cues</Overline>
                  <Tabs
                    value={cueFilter}
                    onValueChange={(next) => {
                      if (next === "all" || next === "issues") setCueFilter(next);
                    }}
                  >
                    <TabsList aria-label="Filter cues" className="h-8 p-0.5" variant="segmented">
                      <TabsTrigger className="h-7 px-2 py-0 text-[11px]" value="all">
                        All ({cues.length})
                      </TabsTrigger>
                      <TabsTrigger className="h-7 px-2 py-0 text-[11px]" value="issues">
                        Issues ({qa.cuesWithWarnings})
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
                <Button
                  className="h-8 shrink-0"
                  disabled={isBusy}
                  onClick={addCueAtEnd}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Plus aria-hidden="true" className="size-3.5" />
                  Add Cue
                </Button>
              </div>

              <div
                className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 max-md:max-h-[400px]"
                data-slot="subtitle-cue-list"
              >
                {visibleCues.length === 0 ? (
                  <div className="flex h-full min-h-36 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border p-4 text-center">
                    <Muted className="text-xs">
                      {cueFilter === "issues"
                        ? "No QA issues found across your captions."
                        : "No captions yet. Add a cue at the playhead, import an .SRT/.VTT file, or load sample cues."}
                    </Muted>
                    {cueFilter === "all" ? (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button
                          className="h-8"
                          disabled={isBusy}
                          onClick={addCueAtEnd}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          <Plus aria-hidden="true" className="size-3.5" />
                          Add Cue
                        </Button>
                        <Button
                          className="h-8"
                          disabled={isBusy}
                          onClick={loadSampleDeck}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          <Sparkles aria-hidden="true" className="size-3.5" />
                          Load Sample
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <>
                    {visibleCues.map((cue) => {
                      const globalIndex = cues.findIndex((item) => item.id === cue.id);
                      const report: CueQaReport | undefined = qa.reports.get(cue.id);
                      const isActive = activeCue?.id === cue.id;
                      const isSelected = selectedCueId === cue.id;
                      const durationSec = Math.max(0, (cue.endMs - cue.startMs) / 1000);
                      const canMergeNext = globalIndex >= 0 && globalIndex < cues.length - 1;

                      return (
                        <div
                          className={cn(
                            "group rounded-lg border bg-card p-2.5 transition-colors",
                            isActive
                              ? "border-primary bg-accent/40 ring-1 ring-primary/20"
                              : isSelected
                                ? "border-primary/50 bg-muted/25"
                                : "border-border hover:border-border/80 hover:bg-muted/15",
                          )}
                          data-active={isActive ? "true" : undefined}
                          key={cue.id}
                          onClick={() => {
                            setSelectedCueId(cue.id);
                          }}
                          ref={(node) => {
                            if (node) cueRowRefs.current.set(cue.id, node);
                            else cueRowRefs.current.delete(cue.id);
                          }}
                        >
                          {/* Row 1: Index + Start/End timecodes + Duration + Actions */}
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="inline-flex h-6 min-w-6 items-center justify-center rounded bg-muted px-1 font-mono text-[10px] font-semibold text-muted-foreground tabular-nums">
                                #{globalIndex + 1}
                              </span>
                              <CueTimeInput
                                ariaLabel={`Cue ${globalIndex + 1} start time`}
                                disabled={isBusy}
                                ms={cue.startMs}
                                onCommit={(nextStart) =>
                                  updateCue(
                                    cue.id,
                                    { startMs: nextStart, endMs: Math.max(nextStart + MIN_CUE_MS, cue.endMs) },
                                    true,
                                  )
                                }
                              />
                              <span aria-hidden="true" className="text-[11px] text-muted-foreground">
                                →
                              </span>
                              <CueTimeInput
                                ariaLabel={`Cue ${globalIndex + 1} end time`}
                                disabled={isBusy}
                                ms={cue.endMs}
                                onCommit={(nextEnd) => updateCue(cue.id, { endMs: nextEnd }, true)}
                              />
                              <span className="ml-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                                {durationSec.toFixed(1)}s
                              </span>
                            </div>

                            <div className="flex items-center gap-0.5">
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    aria-label={`Split cue ${globalIndex + 1}`}
                                    className="size-7"
                                    disabled={isBusy || cue.endMs - cue.startMs < MIN_CUE_MS * 2}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      handleSplitCue(cue);
                                    }}
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <Scissors aria-hidden="true" className="size-3.5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Split cue</TooltipContent>
                              </Tooltip>

                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    aria-label={`Merge cue ${globalIndex + 1} with next`}
                                    className="size-7"
                                    disabled={isBusy || !canMergeNext}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      handleMergeCue(cue.id);
                                    }}
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <Merge aria-hidden="true" className="size-3.5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Merge with next cue</TooltipContent>
                              </Tooltip>

                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    aria-label={`Auto-wrap cue ${globalIndex + 1}`}
                                    className="size-7"
                                    disabled={isBusy}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      handleWrapCue(cue);
                                    }}
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <WrapText aria-hidden="true" className="size-3.5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Auto-wrap to 42 chars/line</TooltipContent>
                              </Tooltip>

                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    aria-label={`Delete cue ${globalIndex + 1}`}
                                    className="size-7 text-muted-foreground hover:text-destructive"
                                    disabled={isBusy}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      deleteCue(cue.id);
                                    }}
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <Trash2 aria-hidden="true" className="size-3.5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Delete cue</TooltipContent>
                              </Tooltip>
                            </div>
                          </div>

                          {/* Row 2: Multi-line inline caption text */}
                          <Textarea
                            aria-label={`Cue ${globalIndex + 1} caption text`}
                            className="min-h-[3rem] resize-y px-2.5 py-1.5 text-xs leading-snug"
                            disabled={isBusy}
                            onChange={(event) => updateCue(cue.id, { text: event.currentTarget.value }, false)}
                            onClick={(event) => event.stopPropagation()}
                            onFocus={() => setSelectedCueId(cue.id)}
                            rows={2}
                            value={cue.text}
                          />

                          {/* Row 3: Live QA metrics & warning chips */}
                          {report ? (
                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                {Number.isFinite(report.cps) ? `${report.cps} CPS` : "∞ CPS"} · {report.maxLineLength}{" "}
                                ch · {report.lineCount} {report.lineCount === 1 ? "line" : "lines"}
                              </span>
                              {report.warnings.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  {report.warnings.map((warning) => (
                                    <Tooltip key={warning.code}>
                                      <TooltipTrigger asChild>
                                        <Badge
                                          className={cn(
                                            "h-5 px-1.5 text-[10px] font-semibold",
                                            warning.severity === "error"
                                              ? "border-destructive/30 bg-destructive-soft text-destructive"
                                              : "border-amber-300 bg-amber-50 text-amber-800",
                                          )}
                                          variant="secondary"
                                        >
                                          {warning.shortLabel}
                                        </Badge>
                                      </TooltipTrigger>
                                      <TooltipContent className="max-w-xs">{warning.message}</TooltipContent>
                                    </Tooltip>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                    {cueFilter === "all" ? (
                      <Button
                        className="h-11 w-full rounded-lg border-dashed border-border bg-muted/25 text-sm font-medium text-foreground hover:border-primary/50 hover:bg-accent/50 hover:text-primary"
                        disabled={isBusy}
                        onClick={addCueAtEnd}
                        size="md"
                        type="button"
                        variant="outline"
                      >
                        <Plus aria-hidden="true" className="size-4" />
                        <span>Add Cue</span>
                        <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
                          at {formatTimecode(nextAppendStartMs / 1000)}
                        </span>
                      </Button>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </TooltipProvider>
        </SplitStack>
      </div>

      {/* Bottom Timeline Dock */}
      <div
        className="shrink-0 border-t border-border bg-card px-4 py-2.5 select-none max-md:px-2.5"
        data-slot="subtitle-timeline-dock"
      >
        <TooltipProvider>
          {/* Uniform h-8 Transport & Action Bar */}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="Step back 0.5 seconds"
                    className="h-8 w-8"
                    onClick={() => seekTo(currentTime - 0.5)}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <SkipBack aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Back 0.5s (←)</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label={playing ? "Pause" : "Play"}
                    className="h-8 w-8"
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
                    aria-label="Step forward 0.5 seconds"
                    className="h-8 w-8"
                    onClick={() => seekTo(currentTime + 0.5)}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <SkipForward aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Forward 0.5s (→)</TooltipContent>
              </Tooltip>

              <span className="ml-1.5 font-mono text-xs font-medium text-foreground tabular-nums">
                {formatTimecode(currentTime)}
                <span className="text-muted-foreground"> / {formatTimecode(effectiveDuration)}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    className="h-8"
                    disabled={isBusy}
                    onClick={addCueAtPlayhead}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    Cue at Playhead
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Insert a caption at the current playhead (or next open slot)</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    className="h-8"
                    disabled={isBusy || (!activeCue && !selectedCueId)}
                    onClick={handleSplitAtPlayhead}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Scissors aria-hidden="true" className="size-3.5" />
                    Split
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Split the active caption at the playhead</TooltipContent>
              </Tooltip>

              <Tabs
                value={String(zoom)}
                onValueChange={(next) => {
                  const parsed = Number(next);
                  if (parsed === 1 || parsed === 2 || parsed === 4) setZoom(parsed);
                }}
              >
                <TabsList aria-label="Timeline zoom" className="h-8 p-0.5" variant="segmented">
                  <TabsTrigger className="h-7 px-2 py-0 font-mono text-[11px]" value="1">
                    1×
                  </TabsTrigger>
                  <TabsTrigger className="h-7 px-2 py-0 font-mono text-[11px]" value="2">
                    2×
                  </TabsTrigger>
                  <TabsTrigger className="h-7 px-2 py-0 font-mono text-[11px]" value="4">
                    4×
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              {videoFile ? (
                <div className="ml-1 flex items-center gap-1.5 border-l border-border pl-2 max-md:ml-0 max-md:border-l-0 max-md:pl-0">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
                        className="h-8 w-8"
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
                    className="h-1.5 w-14 cursor-pointer accent-primary"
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
              ) : null}
            </div>
          </div>
        </TooltipProvider>

        {/* Differentiated Multi-Track Timeline Container (never overflows the page) */}
        <div className="flex overflow-hidden rounded-lg border border-border bg-card">
          {/* Fixed Left Track-Header Column */}
          <div className="w-16 shrink-0 border-r border-border bg-muted/60 select-none max-md:w-12">
            <div className="flex h-6 items-center border-b border-border px-2 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
              Time
            </div>
            <div className="flex h-10 items-center gap-1 border-b-2 border-border px-2 text-[10px] font-medium text-muted-foreground">
              <Film aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{videoFile ? "Video" : "Audio"}</span>
            </div>
            <div className="flex h-11 items-center gap-1 px-2 text-[10px] font-medium text-foreground">
              <Captions aria-hidden="true" className="size-3 shrink-0 text-primary" />
              <span className="truncate">Cues</span>
            </div>
          </div>

          {/* Scrollable Zoomable Track Area */}
          <div className="min-w-0 flex-1 overflow-x-auto">
            <div
              className="relative min-w-full"
              data-slot="subtitle-timeline-track"
              ref={trackRef}
              style={{ width: `${zoom * 100}%` }}
            >
              {/* Time Ruler Row */}
              <div className="relative h-6 border-b border-border bg-muted/40">
                {rulerTicks.map((tick, index) => {
                  const leftPct = effectiveDuration > 0 ? (tick / effectiveDuration) * 100 : 0;
                  const alignClass =
                    index === 0
                      ? "translate-x-0 pl-1"
                      : index === rulerTicks.length - 1
                        ? "-translate-x-full pr-1"
                        : "-translate-x-1/2";
                  return (
                    <div key={tick}>
                      <span
                        className={cn(
                          "pointer-events-none absolute top-0.5 font-mono text-[10px] text-muted-foreground tabular-nums",
                          alignClass,
                        )}
                        style={{ left: `${leftPct}%` }}
                      >
                        {formatTimecode(tick, { showDecimal: false })}
                      </span>
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-0 h-1.5 w-px bg-border"
                        style={{ left: `${leftPct}%` }}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Track 1: Video Filmstrip / Audio Waveform */}
              <div className="relative h-10 w-full border-b-2 border-border bg-muted/35">
                {videoFile && filmstrip.length > 0 ? (
                  <div
                    aria-hidden="true"
                    className="flex h-full w-full divide-x divide-black/40 overflow-hidden bg-slate-900"
                  >
                    {filmstrip.map((src, index) => (
                      <div className="h-full min-w-0 flex-1 overflow-hidden" key={index}>
                        <img alt="" className="h-full w-full object-cover" draggable={false} src={src} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <WaveformStrip peaks={waveform} progressRatio={progressRatio} />
                )}
              </div>

              {/* Track 2: Interactive Draggable & Resizable Subtitle Cue Blocks */}
              <div className="relative h-11 w-full bg-slate-50/90">
                {/* Vertical time-grid lines aligned with ruler ticks */}
                {rulerTicks.map((tick, index) => {
                  if (index === 0 || index === rulerTicks.length - 1) return null;
                  const leftPct = effectiveDuration > 0 ? (tick / effectiveDuration) * 100 : 0;
                  return (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 w-px bg-border/60"
                      key={tick}
                      style={{ left: `${leftPct}%` }}
                    />
                  );
                })}

                {cues.map((cue, index) => {
                  const totalMs = Math.max(1, effectiveDuration * 1000);
                  const leftPct = Math.max(0, Math.min(100, (cue.startMs / totalMs) * 100));
                  const widthPct = Math.max(0.6, Math.min(100 - leftPct, ((cue.endMs - cue.startMs) / totalMs) * 100));
                  const report = qa.reports.get(cue.id);
                  const hasOverlap = Boolean(report?.overlapsPrev || report?.overlapsNext);
                  const hasWarn = (report?.warnings.length ?? 0) > 0;
                  const isActive = activeCue?.id === cue.id;
                  const isSelected = selectedCueId === cue.id;

                  return (
                    <div
                      className={cn(
                        "group/cue absolute top-1 bottom-1 flex items-center overflow-hidden rounded border text-[10px] font-medium transition-colors",
                        hasOverlap
                          ? "border-destructive bg-destructive-soft text-destructive"
                          : isActive || isSelected
                            ? "border-primary bg-accent text-foreground shadow-xs ring-1 ring-primary/35"
                            : hasWarn
                              ? "border-amber-400 bg-amber-50 text-amber-950"
                              : "border-slate-300 bg-white text-foreground shadow-2xs hover:border-primary/60 hover:bg-accent/35",
                      )}
                      data-slot="timeline-cue-block"
                      key={cue.id}
                      style={{
                        left: `calc(${leftPct}% + 1px)`,
                        width: `calc(${widthPct}% - 2px)`,
                        minWidth: "6px",
                      }}
                    >
                      {/* Left resize handle */}
                      <div
                        aria-label={`Resize start of cue ${index + 1}`}
                        className="absolute inset-y-0 left-0 z-10 flex w-2.5 cursor-ew-resize items-center justify-center hover:bg-primary/15"
                        onPointerDown={(event) =>
                          beginTimelineDrag(event, {
                            kind: "resize-start",
                            cueId: cue.id,
                            originStartMs: cue.startMs,
                            originEndMs: cue.endMs,
                          })
                        }
                        onPointerMove={handleTimelinePointerMove}
                        onPointerUp={endTimelineDrag}
                        onPointerCancel={endTimelineDrag}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "h-3.5 w-0.5 rounded-full bg-primary/50 transition-opacity",
                            isActive || isSelected ? "opacity-100" : "opacity-0 group-hover/cue:opacity-100",
                          )}
                        />
                      </div>

                      {/* Draggable middle cue body */}
                      <div
                        aria-label={`Move cue ${index + 1}`}
                        className="flex h-full min-w-0 flex-1 cursor-grab items-center gap-1 px-2 active:cursor-grabbing"
                        onPointerDown={(event) =>
                          beginTimelineDrag(event, {
                            kind: "move",
                            cueId: cue.id,
                            originStartMs: cue.startMs,
                            originEndMs: cue.endMs,
                            anchorMs: msFromClientX(event.clientX),
                          })
                        }
                        onPointerMove={handleTimelinePointerMove}
                        onPointerUp={endTimelineDrag}
                        onPointerCancel={endTimelineDrag}
                      >
                        <span
                          className={cn(
                            "shrink-0 font-mono text-[9px] font-semibold tabular-nums",
                            hasOverlap ? "text-destructive/80" : "text-muted-foreground",
                          )}
                        >
                          #{index + 1}
                        </span>
                        <span className="truncate">{cue.text.replace(/\n/g, " ")}</span>
                      </div>

                      {/* Right resize handle */}
                      <div
                        aria-label={`Resize end of cue ${index + 1}`}
                        className="absolute inset-y-0 right-0 z-10 flex w-2.5 cursor-ew-resize items-center justify-center hover:bg-primary/15"
                        onPointerDown={(event) =>
                          beginTimelineDrag(event, {
                            kind: "resize-end",
                            cueId: cue.id,
                            originStartMs: cue.startMs,
                            originEndMs: cue.endMs,
                          })
                        }
                        onPointerMove={handleTimelinePointerMove}
                        onPointerUp={endTimelineDrag}
                        onPointerCancel={endTimelineDrag}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "h-3.5 w-0.5 rounded-full bg-primary/50 transition-opacity",
                            isActive || isSelected ? "opacity-100" : "opacity-0 group-hover/cue:opacity-100",
                          )}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Shared Playhead Needle spanning Ruler + Track 1 + Track 2 (moves only when dragged) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-primary shadow-[0_0_6px_rgba(0,102,255,0.65)]"
                data-slot="timeline-playhead"
                style={{ left: `${progressRatio * 100}%` }}
              />
              <div
                aria-label="Drag playhead"
                aria-valuemax={Math.round(effectiveDuration * 100) / 100}
                aria-valuemin={0}
                aria-valuenow={Math.round(currentTime * 100) / 100}
                className="group/playhead absolute top-0 z-30 flex h-16 w-5 -translate-x-1/2 cursor-ew-resize justify-center touch-none"
                data-slot="timeline-playhead-handle"
                onPointerCancel={endTimelineDrag}
                onPointerDown={(event) => beginTimelineDrag(event, { kind: "playhead" })}
                onPointerMove={handleTimelinePointerMove}
                onPointerUp={endTimelineDrag}
                role="slider"
                style={{ left: `${progressRatio * 100}%` }}
                tabIndex={0}
              >
                <span className="mt-0.5 block h-4 w-3 rounded-sm border border-white bg-primary shadow-sm transition-transform group-hover/playhead:scale-110 group-active/playhead:scale-110" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  // Right ToolOptionsPanel: Sync & Repair, Caption Style, header Export menu, sticky MP4 export actions
  const optionsPanel = (
    <Stack className="h-full">
      <Stack className="min-h-0 flex-1 [&>*]:h-full">
        <ToolOptionsPanel
          action={
            <TooltipProvider>
              <div className="space-y-2 border-t border-border pt-3">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="block" tabIndex={!videoFile ? 0 : undefined}>
                      <Button
                        className="h-9 w-full justify-start"
                        disabled={isBusy || !videoFile || cues.length === 0}
                        onClick={() => void runVideoExport("soft-mp4")}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <Subtitles aria-hidden="true" className="size-4 shrink-0" />
                        <span className="truncate">Mux Soft-Sub MP4</span>
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    {videoFile
                      ? "Fast lossless stream copy with toggleable mov_text captions for VLC, QuickTime, and players."
                      : "Add a video file first to mux a soft-subtitled MP4."}
                  </TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="block" tabIndex={!videoFile ? 0 : undefined}>
                      <Button
                        className="h-9 w-full justify-start"
                        disabled={isBusy || !videoFile || cues.length === 0}
                        onClick={() => void runVideoExport("burn-mp4")}
                        size="sm"
                        type="button"
                      >
                        <Flame aria-hidden="true" className="size-4 shrink-0" />
                        <span className="truncate">Burn-In Hardcoded MP4</span>
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    {videoFile
                      ? "Bakes pixel-exact styled captions permanently into the video frames locally."
                      : "Add a video file first to burn captions directly into MP4."}
                  </TooltipContent>
                </Tooltip>

                {!videoFile ? (
                  <Caption className="block text-muted-foreground">
                    Add an MP4, WebM, or MOV video to enable local MP4 soft-mux and burn-in exports.
                  </Caption>
                ) : null}
              </div>
            </TooltipProvider>
          }
          aria-label="Export, Sync, and Caption Style"
          bodyClassName="p-4"
          className="h-full overflow-y-auto bg-card"
          headerAction={
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="h-7 gap-1 px-2 text-xs" disabled={isBusy} size="sm" type="button" variant="outline">
                  <Download aria-hidden="true" className="size-3.5" />
                  <span>Export</span>
                  <ChevronDown aria-hidden="true" className="size-3 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" size="sm">
                <DropdownMenuItem disabled={cues.length === 0 || isBusy} onSelect={() => exportTextTrack("srt")}>
                  <Download aria-hidden="true" className="size-3.5" />
                  Download .SRT
                </DropdownMenuItem>
                <DropdownMenuItem disabled={cues.length === 0 || isBusy} onSelect={() => exportTextTrack("vtt")}>
                  <Download aria-hidden="true" className="size-3.5" />
                  Download .VTT
                </DropdownMenuItem>
                <DropdownMenuItem disabled={cues.length === 0 || isBusy} onSelect={() => exportTextTrack("txt")}>
                  <Download aria-hidden="true" className="size-3.5" />
                  Download .TXT
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          }
          stickyAction
          title="Studio Controls"
          variant="plain"
        >
          <TooltipProvider>
            <div className="space-y-5">
              {/* Section 1: Sync & Repair */}
              <section className="space-y-3">
                <Overline className="block text-muted-foreground">Sync &amp; Repair</Overline>

                {/* Global Shift */}
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="subtitle-shift-ms">Global shift (ms)</FieldLabel>
                  <div className="flex items-center gap-1.5">
                    <Input
                      className="h-8 font-mono text-xs tabular-nums"
                      disabled={isBusy || cues.length === 0}
                      id="subtitle-shift-ms"
                      onChange={(event) => setShiftOffsetText(event.currentTarget.value)}
                      placeholder="250 or -500"
                      type="number"
                      value={shiftOffsetText}
                    />
                    <Button
                      className="h-8 shrink-0"
                      disabled={isBusy || cues.length === 0}
                      onClick={() => applyShift(Number(shiftOffsetText))}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      Apply
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      className="h-7 font-mono text-[11px]"
                      disabled={isBusy || cues.length === 0}
                      onClick={() => applyShift(-250)}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      −250 ms
                    </Button>
                    <Button
                      className="h-7 font-mono text-[11px]"
                      disabled={isBusy || cues.length === 0}
                      onClick={() => applyShift(250)}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      +250 ms
                    </Button>
                  </div>
                </div>

                {/* Two-Point Linear Resync */}
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="subtitle-resync-first">Two-point resync (FPS drift)</FieldLabel>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input
                      aria-label="First cue actual timestamp"
                      className="h-8 font-mono text-[11px] tabular-nums"
                      disabled={isBusy || cues.length === 0}
                      id="subtitle-resync-first"
                      onChange={(event) => {
                        setResyncFirstText(event.currentTarget.value);
                        if (syncError) setSyncError("");
                      }}
                      placeholder="First cue"
                      value={resyncFirstText}
                    />
                    <Input
                      aria-label="Last cue actual timestamp"
                      className="h-8 font-mono text-[11px] tabular-nums"
                      disabled={isBusy || cues.length === 0}
                      onChange={(event) => {
                        setResyncLastText(event.currentTarget.value);
                        if (syncError) setSyncError("");
                      }}
                      placeholder="Last cue"
                      value={resyncLastText}
                    />
                  </div>
                  {syncError ? (
                    <Caption className="block text-destructive" role="alert">
                      {syncError}
                    </Caption>
                  ) : null}
                  <Button
                    className="h-8 w-full"
                    disabled={isBusy || cues.length === 0}
                    onClick={applyTwoPointResync}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Resync First → Last
                  </Button>
                </div>

                {/* One-click Repair */}
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    className="h-8 px-2"
                    disabled={isBusy || cues.length <= 1}
                    onClick={handleFixOverlaps}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Fix Overlaps{qa.overlapCount > 0 ? ` (${qa.overlapCount})` : ""}
                  </Button>
                  <Button
                    className="h-8 px-2"
                    disabled={isBusy || cues.length === 0}
                    onClick={handleAutoWrapAll}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Wrap All
                  </Button>
                </div>
              </section>

              <Separator />

              {/* Section 3: Caption Style (WYSIWYG preview + Burn-In) */}
              <section className="space-y-3">
                <Overline className="block text-muted-foreground">Caption Style</Overline>

                <div className="grid gap-1.5">
                  <FieldLabel htmlFor="subtitle-position">Vertical position</FieldLabel>
                  <Select
                    className="w-full"
                    disabled={isBusy}
                    id="subtitle-position"
                    onChange={(event) => props.onSettingChange("position", event.currentTarget.value)}
                    size="sm"
                    value={style.position}
                  >
                    <option value="bottom">Bottom</option>
                    <option value="top">Top</option>
                    <option value="center">Center</option>
                  </Select>
                </div>

                <div className="grid gap-1.5">
                  <div className="flex items-center justify-between">
                    <FieldLabel htmlFor="subtitle-font-size">Font size</FieldLabel>
                    <Caption className="font-mono tabular-nums">{style.fontSize} px</Caption>
                  </div>
                  <Input
                    disabled={isBusy}
                    id="subtitle-font-size"
                    max={56}
                    min={16}
                    onChange={(event) => props.onSettingChange("fontSize", event.currentTarget.valueAsNumber)}
                    step={1}
                    type="range"
                    value={style.fontSize}
                  />
                </div>

                <div className="grid gap-1.5">
                  <div className="flex items-center justify-between">
                    <FieldLabel htmlFor="subtitle-margin">Edge margin</FieldLabel>
                    <Caption className="font-mono tabular-nums">{style.marginPx} px</Caption>
                  </div>
                  <Input
                    disabled={isBusy}
                    id="subtitle-margin"
                    max={140}
                    min={12}
                    onChange={(event) => props.onSettingChange("marginPx", event.currentTarget.valueAsNumber)}
                    step={2}
                    type="range"
                    value={style.marginPx}
                  />
                </div>

                <ColorControl
                  compact
                  disabled={isBusy}
                  label="Text color"
                  layout="inline"
                  onChange={(next) => props.onSettingChange("textColor", next)}
                  value={style.textColor}
                />

                <ColorControl
                  compact
                  disabled={isBusy}
                  label="Pill backdrop"
                  layout="inline"
                  onChange={(next) => {
                    const parsed = splitColorAndOpacity(next, style.backgroundColor);
                    props.onSettingChange("backgroundColor", parsed.color);
                    props.onSettingChange("backgroundOpacity", parsed.opacity);
                  }}
                  value={pillColorValue}
                />

                <div className="flex items-center justify-between gap-3 pt-1">
                  <FieldLabel htmlFor="subtitle-outline">Text outline</FieldLabel>
                  <Switch
                    checked={style.outline}
                    disabled={isBusy}
                    id="subtitle-outline"
                    onCheckedChange={(checked) => props.onSettingChange("outline", checked)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <FieldLabel htmlFor="subtitle-shadow">Drop shadow</FieldLabel>
                  <Switch
                    checked={style.shadow}
                    disabled={isBusy}
                    id="subtitle-shadow"
                    onCheckedChange={(checked) => props.onSettingChange("shadow", checked)}
                  />
                </div>
              </section>
            </div>
          </TooltipProvider>
        </ToolOptionsPanel>
      </Stack>
    </Stack>
  );

  return (
    <SettingsStack
      className="h-full"
      defaultCollapsed={props.spec.optionsPanel?.defaultCollapsed === false ? undefined : "secondary"}
      defaultSize={75}
      minSize={70}
    >
      {editorStage}
      {optionsPanel}
    </SettingsStack>
  );
}

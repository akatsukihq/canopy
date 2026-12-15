"use client";

import { useTranslations } from "next-intl";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Caption,
  FieldLabel,
  FileChip,
  Input,
  Muted,
  Overline,
  Popover,
  ProcessingStatus,
  Select,
  Separator,
  Switch,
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
  toast,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import {
  AudioLines,
  ChevronDown,
  HelpCircle,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Scissors,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ArtifactDownloadButton } from "@/components/ArtifactDownloadButton";
import { validateFileSelection, workspaceFileId } from "@/components/FileInput";
import { SettingsStack, Stack } from "@/components/Stacks";
import { FileIntakeSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import { readArtifact, type StoredToolArtifact } from "@/lib/tool-framework/artifacts";
import { formatTimecode } from "@/lib/tool-framework/media/timeline";
import { WaveformTimeline } from "./WaveformTimeline";
import {
  AUDIO_FORMATS,
  MIN_CUT_SPAN_SEC,
  clampFadeSeconds,
  clampSpeed,
  computeEditSummary,
  formatShortDuration,
  resolveBitrate,
  resolveFormat,
  resolveLoudnessPreset,
  resolvePlaybackSkip,
  serializeEditPlan,
  type CutRegion,
} from "./audioPlan";
import { detectSilencesFromPcm, extractPeakBuckets, mixDownToMono, synthesizeSamplePodcastWav } from "./silenceDetect";

const PEAK_BUCKETS = 3200;
const ZOOM_LEVELS = [1, 2, 4, 8, 12, 16] as const;
const SPEED_PRESETS = [0.75, 1, 1.25, 1.5] as const;
const MAX_HISTORY = 40;

interface DecodedAudioTrack {
  readonly buffer: AudioBuffer;
  readonly mono: Float32Array;
  readonly peaks: Float32Array;
  readonly duration: number;
  readonly sampleRate: number;
  readonly channels: number;
}

interface ScheduledSegment {
  readonly ctxStart: number;
  readonly ctxEnd: number;
  readonly mediaStart: number;
  readonly mediaEnd: number;
  readonly speed: number;
}

function createCutId(): string {
  return `cut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function formatFileSize(bytes: number): string {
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

async function decodeBlobToTrack(blob: Blob, signal: AbortSignal): Promise<DecodedAudioTrack> {
  const arrayBuffer = await blob.arrayBuffer();
  signal.throwIfAborted();
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("This browser does not support local audio decoding.");
  }
  const decodeCtx = new AudioCtx();
  try {
    const buffer = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
    signal.throwIfAborted();
    const channelBuffers: Float32Array[] = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
      channelBuffers.push(buffer.getChannelData(ch));
    }
    const mono = mixDownToMono(channelBuffers);
    const peaks = extractPeakBuckets(mono, PEAK_BUCKETS);
    return {
      buffer,
      mono,
      peaks,
      duration: buffer.duration,
      sampleRate: buffer.sampleRate,
      channels: buffer.numberOfChannels,
    };
  } finally {
    void decodeCtx.close().catch(() => {});
  }
}

function useArtifactBlob(artifact: StoredToolArtifact | undefined): Blob | null {
  const [state, setState] = useState<{ readonly id: string; readonly blob: Blob } | null>(null);
  useEffect(() => {
    if (!artifact) {
      setState(null);
      return;
    }
    let active = true;
    void readArtifact(artifact)
      .then((blob) => {
        if (active) setState({ id: artifact.id, blob });
      })
      .catch(() => {
        if (active) setState(null);
      });
    return () => {
      active = false;
    };
  }, [artifact]);
  return artifact && state?.id === artifact.id ? state.blob : null;
}

export default function AudioPodcastEditorWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Workbench");
  const fileInputSpec = props.spec.input.kind === "files" ? props.spec.input : null;

  const sourceFile = props.input.files[0];
  const fileKey = sourceFile ? `${workspaceFileId(sourceFile)}:${sourceFile.size}:${sourceFile.lastModified}` : "";

  const outputFiles = props.result?.render === "files" ? props.result.files : [];
  const primaryOutput = outputFiles.length === 1 ? outputFiles[0] : outputFiles[0];
  const outputBlob = useArtifactBlob(primaryOutput);

  const format = resolveFormat(props.settings.format);
  const formatConfig = AUDIO_FORMATS[format];
  const bitrate = resolveBitrate(props.settings.bitrate);
  const fadeInSec = clampFadeSeconds(props.settings.fadeInSec);
  const fadeOutSec = clampFadeSeconds(props.settings.fadeOutSec);
  const speed = clampSpeed(props.settings.speed);
  const loudness = resolveLoudnessPreset(props.settings.loudness);

  // Decoded source & output audio tracks.
  const [sourceTrack, setSourceTrack] = useState<DecodedAudioTrack | null>(null);
  const [sourceDecoding, setSourceDecoding] = useState(false);
  const [sourceDecodeError, setSourceDecodeError] = useState("");
  const [outputTrack, setOutputTrack] = useState<DecodedAudioTrack | null>(null);

  // View mode (Source live-edit preview vs exported Output).
  const [viewMode, setViewMode] = useState<"source" | "output">("source");
  const lastOutputIdRef = useRef<string | undefined>(undefined);

  // Cut regions + undo/redo stack.
  const [cuts, setCuts] = useState<CutRegion[]>([]);
  const [pastHistory, setPastHistory] = useState<CutRegion[][]>([]);
  const [futureHistory, setFutureHistory] = useState<CutRegion[][]>([]);
  const [selectedCutId, setSelectedCutId] = useState<string | null>(null);
  const [pendingMarkIn, setPendingMarkIn] = useState<number | null>(null);
  const dragOriginCutsRef = useRef<CutRegion[] | null>(null);

  // Silence detection controls.
  const [thresholdDb, setThresholdDb] = useState(-38);
  const [minSilenceMs, setMinSilenceMs] = useState(500);
  const [paddingMs, setPaddingMs] = useState(100);
  const [silencePopoverOpen, setSilencePopoverOpen] = useState(false);

  // Transport & timeline state.
  const [zoom, setZoom] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [skipCutsOnPlay, setSkipCutsOnPlay] = useState(true);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [inputIssue, setInputIssue] = useState("");
  const [wasCancelled, setWasCancelled] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const latestInputRef = useRef(props.input);
  latestInputRef.current = props.input;

  // Audio playback graph refs.
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const scheduleRef = useRef<ScheduledSegment[]>([]);
  const rafRef = useRef<number>(0);

  const showingOutput = viewMode === "output" && Boolean(primaryOutput && outputTrack);
  const activeTrack = showingOutput ? outputTrack : sourceTrack;
  const activeDuration = activeTrack?.duration ?? 0;

  const enabledCutSpans = useMemo(
    () => cuts.filter((c) => c.enabled).map(({ start, end }) => ({ start, end })),
    [cuts],
  );

  const summary = useMemo(
    () => computeEditSummary(sourceTrack?.duration ?? 0, enabledCutSpans, speed),
    [sourceTrack?.duration, enabledCutSpans, speed],
  );

  const cancelRun = props.primaryAction?.onCancel;
  const cancel = useCallback(() => {
    setWasCancelled(true);
    cancelRun?.();
  }, [cancelRun]);

  useEffect(() => {
    if (props.running) setWasCancelled(false);
  }, [props.running]);

  const { disabled, onInputChange, onToolbarActionsChange } = props;
  const hasSourceFile = Boolean(sourceFile);

  const loadSampleClip = useCallback(() => {
    if (disabled) return;
    const sample = synthesizeSamplePodcastWav({ durationSec: 12, sampleRate: 22050 });
    const wavBytes = new Uint8Array(sample.bytes.byteLength);
    wavBytes.set(sample.bytes);
    const sampleFile = new File([wavBytes], sample.filename, {
      type: "audio/wav",
      lastModified: Date.now(),
    });
    setInputIssue("");
    onInputChange({ ...latestInputRef.current, files: [sampleFile], text: "" });
    toast.success("Sample podcast clip loaded", {
      description: "12s voice sample with silent pauses — try Silences or drag on the waveform.",
    });
  }, [disabled, onInputChange]);

  const durationSummaryText = sourceTrack
    ? `${formatTimecode(summary.originalSec)} → ${formatTimecode(summary.finalSec)}${
        summary.removedSec >= 0.05 ? ` (saved ${formatShortDuration(summary.removedSec)})` : ""
      }`
    : undefined;

  // Keep primary action exclusively in the right ToolOptionsPanel sticky footer.
  useEffect(() => {
    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      onCancel: cancelRun ? cancel : undefined,
      before: !hasSourceFile ? (
        <Button disabled={disabled} onClick={loadSampleClip} size="xs" type="button" variant="outline">
          <Sparkles aria-hidden="true" className="size-3.5" />
          Load sample clip
        </Button>
      ) : undefined,
      status: durationSummaryText,
    });
    return () => onToolbarActionsChange?.(null);
  }, [cancel, cancelRun, disabled, durationSummaryText, hasSourceFile, loadSampleClip, onToolbarActionsChange]);

  // Report validation issue if every second of the clip is marked for removal.
  const validationReason =
    sourceTrack && sourceTrack.duration > 0 && summary.keptSegments.length === 0
      ? "Every section is marked for removal. Disable or delete at least one cut region to export."
      : null;

  const onValidationChange = props.onValidationChange;
  useEffect(() => {
    onValidationChange?.(validationReason);
  }, [onValidationChange, validationReason]);

  const syncPlanToRuntime = useCallback(
    (nextCuts: readonly CutRegion[], durationSec: number) => {
      const enabled = nextCuts.filter((c) => c.enabled).map(({ start, end }) => ({ start, end }));
      const nextText = serializeEditPlan({ durationSec, cuts: enabled });
      const current = latestInputRef.current;
      if (current.text !== nextText) {
        props.onInputChange({ ...current, text: nextText });
      }
    },
    [props],
  );

  const stopPlayback = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    for (const src of activeSourcesRef.current) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes.
      }
    }
    activeSourcesRef.current = [];
    scheduleRef.current = [];
    setPlaying(false);
  }, []);

  // Cleanup AudioContext on unmount.
  useEffect(() => {
    return () => {
      stopPlayback();
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      gainNodeRef.current = null;
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [stopPlayback]);

  // Keep GainNode synchronized with mute & volume.
  useEffect(() => {
    const gain = gainNodeRef.current;
    const ctx = audioCtxRef.current;
    if (gain && ctx) {
      gain.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.015);
    }
  }, [muted, volume]);

  // Reset editor state & decode source audio when the file changes.
  useEffect(() => {
    stopPlayback();
    setCuts([]);
    setPastHistory([]);
    setFutureHistory([]);
    setSelectedCutId(null);
    setPendingMarkIn(null);
    setCurrentTime(0);
    setZoom(1);
    setViewMode("source");
    setSourceDecodeError("");

    if (!sourceFile) {
      setSourceTrack(null);
      setSourceDecoding(false);
      return;
    }

    const controller = new AbortController();
    setSourceDecoding(true);
    void decodeBlobToTrack(sourceFile, controller.signal)
      .then((track) => {
        if (controller.signal.aborted) return;
        setSourceTrack(track);
        setSourceDecoding(false);
        if (latestInputRef.current.files[0] === sourceFile) {
          syncPlanToRuntime([], track.duration);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setSourceTrack(null);
        setSourceDecoding(false);
        const msg =
          error instanceof Error && error.message && !/ffmpeg|wasm|webaudio/i.test(error.message)
            ? error.message
            : "Could not decode this audio file for waveform editing. Try another MP3, WAV, M4A, OGG, FLAC, or WebM file.";
        setSourceDecodeError(msg);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey]);

  // Decode exported artifact when available for A/B preview.
  useEffect(() => {
    if (!primaryOutput || !outputBlob) {
      setOutputTrack(null);
      return;
    }
    const controller = new AbortController();
    void decodeBlobToTrack(outputBlob, controller.signal)
      .then((track) => {
        if (!controller.signal.aborted) setOutputTrack(track);
      })
      .catch(() => {
        if (!controller.signal.aborted) setOutputTrack(null);
      });
    return () => controller.abort();
  }, [primaryOutput, outputBlob]);

  // Auto-switch to Output view once a fresh export completes.
  useEffect(() => {
    if (primaryOutput && primaryOutput.id !== lastOutputIdRef.current) {
      lastOutputIdRef.current = primaryOutput.id;
      stopPlayback();
      setCurrentTime(0);
      setViewMode("output");
    } else if (!primaryOutput) {
      lastOutputIdRef.current = undefined;
      setViewMode("source");
    }
  }, [primaryOutput, stopPlayback]);

  // Start gapless AudioBuffer playback that skips cut regions live.
  const startPlaybackFrom = useCallback(
    (startSec: number) => {
      if (!activeTrack || activeTrack.duration <= 0) return;
      stopPlayback();

      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      let ctx = audioCtxRef.current;
      if (!ctx || ctx.state === "closed") {
        ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const gain = ctx.createGain();
        gain.gain.value = muted ? 0 : volume;
        gain.connect(ctx.destination);
        gainNodeRef.current = gain;
      }
      if (ctx.state === "suspended") {
        void ctx.resume();
      }
      const masterGain = gainNodeRef.current!;

      const duration = activeTrack.duration;
      const playSpeed = showingOutput ? 1 : speed;

      // Determine segments to schedule.
      let segments: { start: number; end: number }[];
      if (!showingOutput && skipCutsOnPlay && summary.normalizedCuts.length > 0) {
        const startCheck = resolvePlaybackSkip(startSec, summary.normalizedCuts, duration);
        const effectiveStart = startCheck.ended ? 0 : startCheck.nextTimeSec;
        segments = [];
        for (const seg of summary.keptSegments) {
          if (seg.end <= effectiveStart + 0.01) continue;
          const segStart = Math.max(seg.start, effectiveStart);
          if (seg.end - segStart >= 0.015) {
            segments.push({ start: segStart, end: seg.end });
          }
        }
        if (segments.length === 0 && summary.keptSegments.length > 0) {
          segments = summary.keptSegments.map((s) => ({ start: s.start, end: s.end }));
        }
      } else {
        const clampedStart = startSec >= duration - 0.03 ? 0 : Math.max(0, startSec);
        segments = [{ start: clampedStart, end: duration }];
      }

      if (segments.length === 0) return;

      const baseCtxTime = ctx.currentTime + 0.02;
      let cursorCtxTime = baseCtxTime;
      const scheduled: ScheduledSegment[] = [];
      const createdNodes: AudioBufferSourceNode[] = [];

      const totalOutSec = segments.reduce((acc, s) => acc + (s.end - s.start) / playSpeed, 0);
      const previewFadeIn = showingOutput ? 0 : Math.min(fadeInSec, totalOutSec / 2);
      const previewFadeOut = showingOutput ? 0 : Math.min(fadeOutSec, totalOutSec / 2);

      for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[i];
        const segMediaLen = seg.end - seg.start;
        const segCtxLen = segMediaLen / playSpeed;
        const src = ctx.createBufferSource();
        src.buffer = activeTrack.buffer;
        src.playbackRate.value = playSpeed;

        // Per-segment anti-click envelope (4 ms at splice edges, plus fade-in/out on first/last).
        const segGain = ctx.createGain();
        const rampIn = i === 0 && previewFadeIn > 0.01 ? previewFadeIn : Math.min(0.004, segCtxLen / 4);
        const rampOut =
          i === segments.length - 1 && previewFadeOut > 0.01 ? previewFadeOut : Math.min(0.004, segCtxLen / 4);

        if (rampIn > 0.001) {
          segGain.gain.setValueAtTime(0.0001, cursorCtxTime);
          segGain.gain.linearRampToValueAtTime(1, cursorCtxTime + rampIn);
        } else {
          segGain.gain.setValueAtTime(1, cursorCtxTime);
        }
        if (rampOut > 0.001 && segCtxLen > rampIn + rampOut) {
          segGain.gain.setValueAtTime(1, cursorCtxTime + segCtxLen - rampOut);
          segGain.gain.linearRampToValueAtTime(0.0001, cursorCtxTime + segCtxLen);
        }

        src.connect(segGain);
        segGain.connect(masterGain);
        src.start(cursorCtxTime, seg.start, segMediaLen);

        scheduled.push({
          ctxStart: cursorCtxTime,
          ctxEnd: cursorCtxTime + segCtxLen,
          mediaStart: seg.start,
          mediaEnd: seg.end,
          speed: playSpeed,
        });
        createdNodes.push(src);
        cursorCtxTime += segCtxLen;
      }

      activeSourcesRef.current = createdNodes;
      scheduleRef.current = scheduled;
      setCurrentTime(segments[0].start);
      setPlaying(true);

      const endCtxTime = cursorCtxTime;
      const tick = () => {
        const activeCtx = audioCtxRef.current;
        if (!activeCtx || scheduleRef.current.length === 0) return;
        const now = activeCtx.currentTime;
        if (now >= endCtxTime) {
          const lastSeg = scheduleRef.current[scheduleRef.current.length - 1];
          setCurrentTime(lastSeg ? lastSeg.mediaEnd : duration);
          stopPlayback();
          return;
        }
        for (const item of scheduleRef.current) {
          if (now >= item.ctxStart && now <= item.ctxEnd) {
            const elapsed = (now - item.ctxStart) * item.speed;
            setCurrentTime(Math.min(item.mediaEnd, item.mediaStart + elapsed));
            break;
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [
      activeTrack,
      fadeInSec,
      fadeOutSec,
      muted,
      showingOutput,
      skipCutsOnPlay,
      speed,
      stopPlayback,
      summary.keptSegments,
      summary.normalizedCuts,
      volume,
    ],
  );

  const togglePlay = useCallback(() => {
    if (playing) {
      stopPlayback();
    } else {
      startPlaybackFrom(currentTime);
    }
  }, [currentTime, playing, startPlaybackFrom, stopPlayback]);

  const seekTo = useCallback(
    (nextSec: number) => {
      const clamped = Math.max(0, Math.min(activeDuration, nextSec));
      setCurrentTime(clamped);
      if (playing) {
        startPlaybackFrom(clamped);
      }
    },
    [activeDuration, playing, startPlaybackFrom],
  );

  // Stop live playback if cuts/speed/skip toggle change while playing so audio stays honest.
  const cutSignature = useMemo(
    () => cuts.map((c) => `${c.id}:${c.start.toFixed(3)}:${c.end.toFixed(3)}:${c.enabled ? 1 : 0}`).join("|"),
    [cuts],
  );
  useEffect(() => {
    if (playing && !showingOutput) {
      startPlaybackFrom(currentTime);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutSignature, speed, skipCutsOnPlay]);

  // Cut editing mutations with undo/redo history.
  const commitCuts = useCallback(
    (nextCuts: CutRegion[], snapshotPrev?: CutRegion[]) => {
      const prev = snapshotPrev ?? cuts;
      setPastHistory((hist) => [...hist.slice(-(MAX_HISTORY - 1)), prev]);
      setFutureHistory([]);
      setCuts(nextCuts);
      if (sourceTrack) {
        syncPlanToRuntime(nextCuts, sourceTrack.duration);
      }
      setViewMode("source");
    },
    [cuts, sourceTrack, syncPlanToRuntime],
  );

  const handleCreateCut = useCallback(
    (rawStart: number, rawEnd: number) => {
      if (!sourceTrack) return;
      const start = Math.max(0, Math.min(sourceTrack.duration, Math.min(rawStart, rawEnd)));
      const end = Math.max(0, Math.min(sourceTrack.duration, Math.max(rawStart, rawEnd)));
      if (end - start < MIN_CUT_SPAN_SEC) return;
      const newCut: CutRegion = {
        id: createCutId(),
        start: Math.round(start * 1000) / 1000,
        end: Math.round(end * 1000) / 1000,
        enabled: true,
        source: "manual",
      };
      const next = [...cuts, newCut].sort((a, b) => a.start - b.start);
      commitCuts(next);
      setSelectedCutId(newCut.id);
      setPendingMarkIn(null);
    },
    [commitCuts, cuts, sourceTrack],
  );

  const handleUpdateCut = useCallback(
    (id: string, start: number, end: number, commit: boolean) => {
      if (!sourceTrack) return;
      if (!dragOriginCutsRef.current) {
        dragOriginCutsRef.current = cuts;
      }
      const next = cuts.map((c) =>
        c.id === id
          ? {
              ...c,
              start: Math.round(Math.max(0, start) * 1000) / 1000,
              end: Math.round(Math.min(sourceTrack.duration, end) * 1000) / 1000,
            }
          : c,
      );
      if (commit) {
        const origin = dragOriginCutsRef.current;
        dragOriginCutsRef.current = null;
        commitCuts(
          [...next].sort((a, b) => a.start - b.start),
          origin ?? cuts,
        );
      } else {
        setCuts(next);
      }
    },
    [commitCuts, cuts, sourceTrack],
  );

  const handleToggleCut = useCallback(
    (id: string, enabled: boolean) => {
      const next = cuts.map((c) => (c.id === id ? { ...c, enabled } : c));
      commitCuts(next);
    },
    [commitCuts, cuts],
  );

  const handleDeleteCut = useCallback(
    (id: string) => {
      const next = cuts.filter((c) => c.id !== id);
      commitCuts(next);
      if (selectedCutId === id) setSelectedCutId(null);
    },
    [commitCuts, cuts, selectedCutId],
  );

  const handleClearCuts = useCallback(() => {
    if (cuts.length === 0) return;
    commitCuts([]);
    setSelectedCutId(null);
    setPendingMarkIn(null);
  }, [commitCuts, cuts.length]);

  const handleUndo = useCallback(() => {
    if (pastHistory.length === 0 || !sourceTrack) return;
    const previous = pastHistory[pastHistory.length - 1];
    setPastHistory((h) => h.slice(0, -1));
    setFutureHistory((f) => [cuts, ...f.slice(0, MAX_HISTORY - 1)]);
    setCuts(previous);
    syncPlanToRuntime(previous, sourceTrack.duration);
    setViewMode("source");
  }, [cuts, pastHistory, sourceTrack, syncPlanToRuntime]);

  const handleRedo = useCallback(() => {
    if (futureHistory.length === 0 || !sourceTrack) return;
    const next = futureHistory[0];
    setFutureHistory((f) => f.slice(1));
    setPastHistory((h) => [...h.slice(-(MAX_HISTORY - 1)), cuts]);
    setCuts(next);
    syncPlanToRuntime(next, sourceTrack.duration);
    setViewMode("source");
  }, [cuts, futureHistory, sourceTrack, syncPlanToRuntime]);

  const handleMarkCutAtPlayhead = useCallback(() => {
    if (!sourceTrack || sourceTrack.duration <= 0) return;
    if (pendingMarkIn !== null && Math.abs(currentTime - pendingMarkIn) >= MIN_CUT_SPAN_SEC) {
      handleCreateCut(pendingMarkIn, currentTime);
      return;
    }
    const span = Math.min(1.5, Math.max(0.4, sourceTrack.duration * 0.1));
    const start = Math.min(currentTime, Math.max(0, sourceTrack.duration - span));
    const end = Math.min(sourceTrack.duration, start + span);
    handleCreateCut(start, end);
  }, [currentTime, handleCreateCut, pendingMarkIn, sourceTrack]);

  const handleDetectSilences = useCallback(() => {
    if (!sourceTrack) return;
    const found = detectSilencesFromPcm(sourceTrack.mono, sourceTrack.sampleRate, {
      thresholdDb,
      minSilenceMs,
      paddingMs,
    });

    if (found.length === 0) {
      toast.info(`No silent gaps found below ${thresholdDb} dB (${minSilenceMs} ms min).`);
      return;
    }

    const manualCuts = cuts.filter((c) => c.source === "manual");
    const silenceCuts: CutRegion[] = found.map((s, idx) => ({
      id: createCutId(),
      start: s.start,
      end: s.end,
      enabled: true,
      source: "silence",
      label: `Silence ${idx + 1}`,
    }));
    const next = [...manualCuts, ...silenceCuts].sort((a, b) => a.start - b.start);
    commitCuts(next);
    setSelectedCutId(silenceCuts[0]?.id ?? null);
    const totalSilentSec = found.reduce((sum, item) => sum + item.durationSec, 0);
    toast.success(`Marked ${found.length} silent gap${found.length === 1 ? "" : "s"}`, {
      description: `Removes ${formatShortDuration(totalSilentSec)} of dead air. Click Undo to revert.`,
    });
  }, [commitCuts, cuts, minSilenceMs, paddingMs, sourceTrack, thresholdDb]);

  // File intake handler.
  const addFiles = useCallback(
    (files: File[]) => {
      if (!fileInputSpec || disabled) return;
      const selection = validateFileSelection([], files, fileInputSpec, (key, values) => t(key, values));
      setInputIssue(selection.issue);
      if (selection.files.length > 0) {
        onInputChange({ ...latestInputRef.current, files: selection.files, text: "" });
      }
    },
    [disabled, fileInputSpec, onInputChange, t],
  );

  const stepZoom = (delta: -1 | 1) => {
    const idx = ZOOM_LEVELS.findIndex((z) => z >= zoom);
    const currentIdx = idx === -1 ? ZOOM_LEVELS.length - 1 : idx;
    const nextIdx = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, currentIdx + delta));
    setZoom(ZOOM_LEVELS[nextIdx]);
  };

  // Progress computation for processing overlay.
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

  const hiddenFileInput = (
    <input
      accept={fileInputSpec?.accept}
      aria-label={t("upload")}
      className="sr-only"
      disabled={props.disabled}
      multiple={false}
      onChange={(event) => {
        if (event.currentTarget.files) addFiles(Array.from(event.currentTarget.files));
        event.currentTarget.value = "";
      }}
      ref={fileInputRef}
      tabIndex={-1}
      type="file"
    />
  );

  const silenceCutCount = cuts.filter((c) => c.source === "silence").length;
  const silenceDefaultsModified = thresholdDb !== -38 || minSilenceMs !== 500 || paddingMs !== 100;

  // Empty intake state (sample clip trigger lives in the top Workbench toolbar).
  const emptyStage = (
    <Stack className="h-full min-h-0 bg-card">
      {hiddenFileInput}
      <div className="flex min-h-0 flex-1 flex-col">
        <FileIntakeSurface
          accept={fileInputSpec?.accept ?? "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm"}
          className="min-h-64 flex-1"
          disabled={props.disabled}
          header="sr-only"
          intakeDescription={
            fileInputSpec?.dropzoneDescription ??
            "MP3, WAV, M4A, AAC, OGG, FLAC, or WebM · up to 100 MiB · edited locally on your device"
          }
          intakeIcon={<Upload aria-hidden="true" />}
          intakeTitle={fileInputSpec?.label ?? "Drop an audio or podcast recording"}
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
      </div>
    </Stack>
  );

  const loadedStage = (
    <div
      className="relative flex h-full min-h-0 flex-col bg-card outline-none"
      data-slot="audio-podcast-editor-stage"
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
        if (isEditableElement(event.target) || activeDuration <= 0) return;

        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
          event.preventDefault();
          if (event.shiftKey) {
            handleRedo();
          } else {
            handleUndo();
          }
          return;
        }

        if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          togglePlay();
          return;
        }

        if (event.key === "ArrowLeft") {
          event.preventDefault();
          seekTo(currentTime - (event.shiftKey ? 0.1 : 1));
          return;
        }

        if (event.key === "ArrowRight") {
          event.preventDefault();
          seekTo(currentTime + (event.shiftKey ? 0.1 : 1));
          return;
        }

        if (event.key === "Home") {
          event.preventDefault();
          seekTo(0);
          return;
        }

        if (showingOutput) return;

        if (event.key.toLowerCase() === "i") {
          event.preventDefault();
          setPendingMarkIn(currentTime);
          toast.info(`Cut start marked at ${formatTimecode(currentTime)} — move playhead and press O to finish.`);
          return;
        }

        if (event.key.toLowerCase() === "o") {
          event.preventDefault();
          if (pendingMarkIn !== null && Math.abs(currentTime - pendingMarkIn) >= MIN_CUT_SPAN_SEC) {
            handleCreateCut(pendingMarkIn, currentTime);
          } else {
            const start = Math.max(0, currentTime - 1.5);
            if (currentTime - start >= MIN_CUT_SPAN_SEC) {
              handleCreateCut(start, currentTime);
            }
          }
          return;
        }

        if ((event.key === "Delete" || event.key === "Backspace") && selectedCutId) {
          event.preventDefault();
          handleDeleteCut(selectedCutId);
        }
      }}
      tabIndex={-1}
    >
      {hiddenFileInput}

      {/* Aligned 51px WorkspacePanelHeader — Source chip, duration summary, Source/Output tabs, Upload */}
      <WorkspacePanelHeader
        actions={
          <div className="flex items-center gap-2">
            {primaryOutput && outputTrack ? (
              <Tabs
                onValueChange={(next) => {
                  if (next === "source" || next === "output") {
                    stopPlayback();
                    setCurrentTime(0);
                    setViewMode(next);
                  }
                }}
                value={viewMode}
              >
                <TabsList aria-label="Preview track" className="h-8 p-0.5" variant="segmented">
                  <TabsTrigger className="h-7 px-2.5 py-0 text-xs" value="source">
                    Edit Preview
                  </TabsTrigger>
                  <TabsTrigger className="h-7 px-2.5 py-0 text-xs" value="output">
                    Exported
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            ) : null}
            <ToolActionButton action="upload" disabled={props.disabled} onClick={() => fileInputRef.current?.click()}>
              {t("upload")}
            </ToolActionButton>
          </div>
        }
        aria-label="Audio & Podcast Editor header"
      >
        <div className="flex min-w-0 items-center gap-2">
          {sourceFile ? (
            <FileChip
              details={
                sourceTrack
                  ? `${Math.round(sourceTrack.sampleRate / 1000)} kHz · ${sourceTrack.channels === 1 ? "Mono" : "Stereo"}`
                  : undefined
              }
              disabled={props.disabled}
              file={sourceFile}
              onRemove={() => {
                if (props.disabled) return;
                stopPlayback();
                setInputIssue("");
                props.onInputChange({ ...props.input, files: [], text: "" });
              }}
            />
          ) : null}
          {durationSummaryText ? (
            <Badge className="shrink-0 font-mono text-[11px] font-medium tabular-nums" variant="secondary">
              {durationSummaryText}
            </Badge>
          ) : null}
          {primaryOutput && !props.running ? (
            <Badge className="shrink-0 text-[11px] font-medium" variant="secondary">
              {formatConfig.label} · {formatFileSize(primaryOutput.size)}
            </Badge>
          ) : null}
        </div>
      </WorkspacePanelHeader>

      {/* Inline alerts */}
      {inputIssue ? (
        <Alert className="mx-3 mt-3 shrink-0" variant="destructive">
          <AlertTitle>{t("filesNotAdded")}</AlertTitle>
          <AlertDescription>{inputIssue}</AlertDescription>
        </Alert>
      ) : null}
      {sourceDecodeError ? (
        <Alert className="mx-3 mt-3 shrink-0" variant="destructive">
          <AlertTitle>Unable to decode audio</AlertTitle>
          <AlertDescription>{sourceDecodeError}</AlertDescription>
        </Alert>
      ) : null}
      {props.error ? (
        <Alert className="mx-3 mt-3 shrink-0" variant="destructive">
          <AlertTitle>{t("resultFailed")}</AlertTitle>
          <AlertDescription>{props.error}</AlertDescription>
        </Alert>
      ) : null}
      {validationReason && !props.error ? (
        <Alert className="mx-3 mt-3 shrink-0" variant="destructive">
          <AlertTitle>Cannot export empty track</AlertTitle>
          <AlertDescription>{validationReason}</AlertDescription>
        </Alert>
      ) : null}
      {wasCancelled && !props.running && !props.error ? (
        <Muted className="shrink-0 border-b border-border bg-muted/30 px-4 py-2 text-xs" role="status">
          Export cancelled. Your waveform edits are still intact.
        </Muted>
      ) : null}

      {/* Single-row Transport + Timeline Editing Toolbar */}
      <TooltipProvider>
        <div
          aria-label="Playback and timeline controls"
          className="@container flex shrink-0 items-center justify-between gap-1.5 overflow-x-auto border-b border-border bg-muted/20 px-2.5 py-1.5"
          role="toolbar"
        >
          {/* Left: Transport + Timecode */}
          <div className="flex shrink-0 items-center">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={playing ? "Pause" : "Play"}
                  disabled={!activeTrack || (summary.keptSegments.length === 0 && !showingOutput)}
                  onClick={togglePlay}
                  size="icon-sm"
                  type="button"
                  variant="default"
                >
                  {playing ? (
                    <Pause aria-hidden="true" className="size-3.5" />
                  ) : (
                    <Play aria-hidden="true" className="ml-0.5 size-3.5" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{playing ? "Pause (Space)" : "Play edited preview (Space)"}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Back 2 seconds"
                  disabled={!activeTrack}
                  onClick={() => seekTo(currentTime - 2)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <SkipBack aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Back 2s (← · Home for start)</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Forward 2 seconds"
                  disabled={!activeTrack}
                  onClick={() => seekTo(currentTime + 2)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <SkipForward aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Forward 2s (→)</TooltipContent>
            </Tooltip>

            <span className="ml-1 whitespace-nowrap font-mono text-[11px] font-medium tracking-tight text-foreground tabular-nums">
              {formatTimecode(currentTime)}
              <span className="text-muted-foreground"> / {formatTimecode(activeDuration)}</span>
            </span>
          </div>

          {/* Middle: Mark Cut + Detect Silences Popover + Undo/Redo + Skip cuts */}
          {!showingOutput ? (
            <div className="flex shrink-0 items-center gap-1 border-l border-border pl-1.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    disabled={props.disabled || !sourceTrack}
                    onClick={handleMarkCutAtPlayhead}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Scissors aria-hidden="true" className="size-3.5" />
                    <span>{pendingMarkIn !== null ? "Mark OUT" : "+ Mark Cut"}</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {pendingMarkIn !== null
                    ? `Complete cut from ${formatTimecode(pendingMarkIn)} to playhead (O)`
                    : "Add a cut at the playhead, or drag across the waveform (I / O)"}
                </TooltipContent>
              </Tooltip>

              {pendingMarkIn !== null ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={`Clear IN marker at ${formatTimecode(pendingMarkIn)}`}
                      onClick={() => setPendingMarkIn(null)}
                      size="xs"
                      type="button"
                      variant="danger-subtle"
                    >
                      <X aria-hidden="true" className="size-3" />
                      <span>Clear IN</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Cancel mark-in at {formatTimecode(pendingMarkIn)}</TooltipContent>
                </Tooltip>
              ) : null}

              {/* Auto Silence Detection Popover */}
              <Popover.Root onOpenChange={setSilencePopoverOpen} open={silencePopoverOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Popover.Trigger asChild>
                      <Button disabled={props.disabled || !sourceTrack} size="sm" type="button" variant="outline">
                        <Wand2 aria-hidden="true" className="size-3.5" />
                        <span>Silences</span>
                        {silenceCutCount > 0 ? (
                          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-accent px-1 font-mono text-[10px] font-semibold text-primary tabular-nums">
                            {silenceCutCount}
                          </span>
                        ) : null}
                        <ChevronDown aria-hidden="true" className="size-3 opacity-70" />
                      </Button>
                    </Popover.Trigger>
                  </TooltipTrigger>
                  <TooltipContent>Auto-detect &amp; mark silent regions</TooltipContent>
                </Tooltip>
                <Popover.Portal>
                  <Popover.Content
                    align="start"
                    className="z-50 w-72 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md outline-none"
                    collisionPadding={16}
                    sideOffset={6}
                  >
                    <div className="flex items-center justify-between border-b border-border bg-muted/30 px-3 py-2">
                      <span className="text-xs font-semibold text-foreground">Auto Silence Detection</span>
                      {silenceDefaultsModified ? (
                        <Button
                          onClick={() => {
                            setThresholdDb(-38);
                            setMinSilenceMs(500);
                            setPaddingMs(100);
                          }}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          <RotateCcw aria-hidden="true" className="size-3" />
                          <span>Reset</span>
                        </Button>
                      ) : null}
                    </div>
                    <div className="space-y-3 p-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel className="text-xs" htmlFor="silence-threshold">
                            Threshold
                          </FieldLabel>
                          <Caption className="font-mono text-[11px] tabular-nums">{thresholdDb} dB</Caption>
                        </div>
                        <Input
                          className="h-5 min-h-5 cursor-pointer border-0 bg-transparent p-0 shadow-none"
                          disabled={props.disabled}
                          id="silence-threshold"
                          max={-20}
                          min={-50}
                          onChange={(event) => setThresholdDb(event.currentTarget.valueAsNumber)}
                          step={1}
                          type="range"
                          value={thresholdDb}
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel className="text-xs" htmlFor="silence-min-ms">
                            Min silence duration
                          </FieldLabel>
                          <Caption className="font-mono text-[11px] tabular-nums">
                            {(minSilenceMs / 1000).toFixed(2).replace(/0$/, "")} s
                          </Caption>
                        </div>
                        <Input
                          className="h-5 min-h-5 cursor-pointer border-0 bg-transparent p-0 shadow-none"
                          disabled={props.disabled}
                          id="silence-min-ms"
                          max={2000}
                          min={200}
                          onChange={(event) => setMinSilenceMs(event.currentTarget.valueAsNumber)}
                          step={50}
                          type="range"
                          value={minSilenceMs}
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel className="text-xs" htmlFor="silence-padding-ms">
                            Keep padding
                          </FieldLabel>
                          <Caption className="font-mono text-[11px] tabular-nums">
                            {(paddingMs / 1000).toFixed(2)} s
                          </Caption>
                        </div>
                        <Input
                          className="h-5 min-h-5 cursor-pointer border-0 bg-transparent p-0 shadow-none"
                          disabled={props.disabled}
                          id="silence-padding-ms"
                          max={300}
                          min={50}
                          onChange={(event) => setPaddingMs(event.currentTarget.valueAsNumber)}
                          step={10}
                          type="range"
                          value={paddingMs}
                        />
                      </div>

                      <Button
                        className="w-full"
                        disabled={props.disabled || !sourceTrack}
                        onClick={() => {
                          handleDetectSilences();
                          setSilencePopoverOpen(false);
                        }}
                        size="sm"
                        type="button"
                        variant="default"
                      >
                        <Wand2 aria-hidden="true" className="size-3.5" />
                        Detect &amp; mark silences
                      </Button>
                    </div>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>

              <div className="flex items-center">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Undo cut edit"
                      disabled={props.disabled || pastHistory.length === 0}
                      onClick={handleUndo}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      <Undo2 aria-hidden="true" className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Undo (⌘Z)</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Redo cut edit"
                      disabled={props.disabled || futureHistory.length === 0}
                      onClick={handleRedo}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      <Redo2 aria-hidden="true" className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Redo (⇧⌘Z)</TooltipContent>
                </Tooltip>
              </div>

              <Tooltip>
                <TooltipTrigger asChild>
                  <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 pl-0.5 text-[11px] whitespace-nowrap text-muted-foreground">
                    <Switch
                      checked={skipCutsOnPlay}
                      disabled={props.disabled}
                      onCheckedChange={setSkipCutsOnPlay}
                      size="xs"
                    />
                    <span>
                      Skip<span className="sr-only @[740px]:not-sr-only"> cuts</span>
                    </span>
                  </label>
                </TooltipTrigger>
                <TooltipContent>Automatically jump over red cut regions during playback</TooltipContent>
              </Tooltip>
            </div>
          ) : (
            <Caption className="truncate text-muted-foreground">
              Previewing exported audio — switch to Edit Preview to adjust cuts
            </Caption>
          )}

          {/* Right: Compact Zoom (- 1x +) + Volume Popover + Keyboard Shortcuts (?) */}
          <div className="flex shrink-0 items-center border-l border-border pl-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Zoom out waveform"
                  disabled={!activeTrack || zoom <= 1}
                  onClick={() => stepZoom(-1)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <ZoomOut aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Zoom out</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  aria-label={`Waveform zoom ${zoom}x${zoom > 1 ? ", click to reset to 1x" : ""}`}
                  className="inline-flex h-8 min-w-6 items-center justify-center rounded-md px-0.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                  disabled={!activeTrack || zoom === 1}
                  onClick={() => setZoom(1)}
                  type="button"
                >
                  {zoom}x
                </button>
              </TooltipTrigger>
              <TooltipContent>{zoom > 1 ? "Reset zoom to 1x" : "Zoom level (1x–16x)"}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Zoom in waveform"
                  disabled={!activeTrack || zoom >= 16}
                  onClick={() => stepZoom(1)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <ZoomIn aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Zoom in (up to 16x)</TooltipContent>
            </Tooltip>

            {/* Volume Popover */}
            <Popover.Root>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Popover.Trigger asChild>
                    <Button
                      aria-label={muted || volume === 0 ? "Volume (muted)" : `Volume (${Math.round(volume * 100)}%)`}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      {muted || volume === 0 ? (
                        <VolumeX aria-hidden="true" className="size-3.5" />
                      ) : (
                        <Volume2 aria-hidden="true" className="size-3.5" />
                      )}
                    </Button>
                  </Popover.Trigger>
                </TooltipTrigger>
                <TooltipContent>
                  {muted || volume === 0 ? "Volume: Muted" : `Volume: ${Math.round(volume * 100)}%`}
                </TooltipContent>
              </Tooltip>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  className="z-50 w-52 rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-md outline-none"
                  collisionPadding={16}
                  sideOffset={6}
                >
                  <div className="flex items-center gap-2">
                    <Button
                      aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
                      onClick={() => setMuted((m) => !m)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      {muted || volume === 0 ? (
                        <VolumeX aria-hidden="true" className="size-3.5" />
                      ) : (
                        <Volume2 aria-hidden="true" className="size-3.5" />
                      )}
                    </Button>
                    <Input
                      aria-label="Playback volume"
                      className="h-5 min-h-5 flex-1 cursor-pointer border-0 bg-transparent p-0 shadow-none"
                      max={1}
                      min={0}
                      onChange={(event) => {
                        const next = event.currentTarget.valueAsNumber;
                        setVolume(next);
                        if (next > 0 && muted) setMuted(false);
                      }}
                      step={0.05}
                      type="range"
                      value={muted ? 0 : volume}
                    />
                    <span className="w-8 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                      {muted ? 0 : Math.round(volume * 100)}%
                    </span>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

            {/* Keyboard Shortcuts Popover */}
            <Popover.Root>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Popover.Trigger asChild>
                    <Button
                      aria-label="Keyboard shortcuts and editing tips"
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      <HelpCircle aria-hidden="true" className="size-3.5" />
                    </Button>
                  </Popover.Trigger>
                </TooltipTrigger>
                <TooltipContent>Keyboard shortcuts &amp; tips</TooltipContent>
              </Tooltip>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  className="z-50 w-64 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md outline-none"
                  collisionPadding={16}
                  sideOffset={6}
                >
                  <div className="mb-2 text-xs font-semibold text-foreground">Shortcuts &amp; Timeline</div>
                  <dl className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Play / Pause</dt>
                      <dd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px]">
                        Space
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Mark cut start / end</dt>
                      <dd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px]">
                        I / O
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Nudge 1s (Shift: 0.1s)</dt>
                      <dd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px]">
                        ← / →
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Jump to start</dt>
                      <dd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px]">
                        Home
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Undo / Redo</dt>
                      <dd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px]">
                        ⌘Z / ⇧⌘Z
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Delete selected cut</dt>
                      <dd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px]">
                        Del
                      </dd>
                    </div>
                  </dl>
                  <Separator className="my-2.5" />
                  <Caption className="block text-muted-foreground">
                    Drag across the waveform to mark a cut, or drag red handles to fine-tune edges.
                  </Caption>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
      </TooltipProvider>

      {/* Interactive High-DPI Waveform Stage (pr-9 keeps right edge clear of SettingsStack collapse tab) */}
      <div className="relative flex min-h-[180px] flex-1 flex-col border-b border-border bg-card pr-9">
        {sourceDecoding ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
            <AudioLines aria-hidden="true" className="size-7 animate-pulse text-primary" />
            <Muted className="text-xs">Analyzing waveform peaks…</Muted>
          </div>
        ) : activeTrack ? (
          <WaveformTimeline
            className="flex-1"
            currentTime={currentTime}
            cuts={cuts}
            disabled={props.disabled}
            duration={activeTrack.duration}
            onCreateCut={handleCreateCut}
            onSeek={seekTo}
            onSelectCut={setSelectedCutId}
            onUpdateCut={handleUpdateCut}
            peaks={activeTrack.peaks}
            pendingMarkIn={pendingMarkIn}
            playing={playing}
            readOnly={showingOutput}
            selectedCutId={selectedCutId}
            zoom={zoom}
          />
        ) : null}
      </div>

      {/* Collapsible / Conditional Cut Regions Footer */}
      {!showingOutput && sourceTrack ? (
        cuts.length === 0 ? (
          <div
            className="flex h-8 shrink-0 items-center justify-between gap-2 bg-muted/15 px-3 text-xs text-muted-foreground"
            data-slot="cut-regions-list"
          >
            <span className="truncate">No cut regions yet — drag on the waveform or click Silences</span>
          </div>
        ) : (
          <div className="flex max-h-44 shrink-0 flex-col bg-card" data-slot="cut-regions-list">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5">
              <Overline className="text-muted-foreground">
                Cut Regions ({cuts.filter((c) => c.enabled).length}/{cuts.length})
              </Overline>
              <Button disabled={props.disabled} onClick={handleClearCuts} size="xs" type="button" variant="ghost">
                Clear all
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1.5">
              <TooltipProvider>
                <ul className="space-y-1">
                  {cuts.map((cut, index) => {
                    const isSelected = cut.id === selectedCutId;
                    const spanSec = Math.max(0, cut.end - cut.start);
                    return (
                      <li
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-md border px-2.5 py-1 text-xs transition-colors",
                          isSelected
                            ? "border-primary/50 bg-accent/60"
                            : "border-border bg-background/50 hover:bg-muted/40",
                          !cut.enabled && "opacity-60",
                        )}
                        key={cut.id}
                      >
                        <button
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          onClick={() => {
                            setSelectedCutId(cut.id);
                            seekTo(Math.max(0, cut.start - 0.35));
                          }}
                          type="button"
                        >
                          <span className="font-medium text-foreground">{cut.label ?? `Cut ${index + 1}`}</span>
                          <Badge
                            className="h-5 px-1.5 text-[10px] font-medium"
                            variant={cut.source === "silence" ? "secondary" : "outline"}
                          >
                            {cut.source === "silence" ? "Silence" : "Manual"}
                          </Badge>
                          <span className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                            {formatTimecode(cut.start)} – {formatTimecode(cut.end)}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] font-medium text-destructive tabular-nums">
                            −{spanSec.toFixed(2)}s
                          </span>
                        </button>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <Switch
                            aria-label={cut.enabled ? `Disable cut ${index + 1}` : `Enable cut ${index + 1}`}
                            checked={cut.enabled}
                            disabled={props.disabled}
                            onCheckedChange={(checked) => handleToggleCut(cut.id, checked)}
                            size="xs"
                          />
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                aria-label={`Remove cut ${index + 1}`}
                                disabled={props.disabled}
                                onClick={() => handleDeleteCut(cut.id)}
                                size="icon-xs"
                                type="button"
                                variant="ghost"
                              >
                                <Trash2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Remove cut (Del)</TooltipContent>
                          </Tooltip>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </TooltipProvider>
            </div>
          </div>
        )
      ) : null}

      {/* Processing status overlay */}
      {props.running ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <ProcessingStatus
            action={
              cancelRun ? (
                <Button
                  className="border-white/15 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                  onClick={cancel}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t("cancel")}
                </Button>
              ) : undefined
            }
            aria-label={progress ? `${progressPercent ?? 0}% — ${progress.stage}` : props.spec.labels.running}
            className="w-full max-w-md border border-white/15 bg-surface-ink/95 shadow-2xl backdrop-blur-md"
            detail={progress?.stage || "Processing audio locally…"}
            progress={progressPercent}
            title={props.spec.labels.running}
          />
        </div>
      ) : null}
    </div>
  );

  // Sticky footer in right ToolOptionsPanel: Export CTA + Download ONLY here!
  const stickyFooterAction = props.running ? (
    cancelRun ? (
      <Button className="w-full" onClick={cancel} type="button" variant="outline">
        {t("cancel")}
      </Button>
    ) : (
      <Button className="w-full" disabled type="button">
        {props.spec.labels.running}
      </Button>
    )
  ) : primaryOutput ? (
    <div className="flex flex-col gap-2">
      <ArtifactDownloadButton
        className="w-full"
        file={primaryOutput}
        key={primaryOutput.id}
        label={`Download ${formatConfig.label}`}
      />
      {props.primaryAction ? (
        <Button
          className="w-full"
          disabled={props.disabled || props.primaryAction.disabled || Boolean(validationReason)}
          onClick={props.primaryAction.onRun}
          type="button"
          variant="outline"
        >
          {props.primaryAction.label || "Export Audio"}
        </Button>
      ) : null}
    </div>
  ) : props.primaryAction ? (
    <Button
      className="w-full"
      disabled={props.disabled || props.primaryAction.disabled || !sourceFile || Boolean(validationReason)}
      onClick={props.primaryAction.onRun}
      type="button"
    >
      {props.primaryAction.label || "Export Audio"}
    </Button>
  ) : undefined;

  const optionsPanel = (
    <Stack className="h-full">
      <Stack className="min-h-0 flex-1 [&>*]:h-full">
        <ToolOptionsPanel
          action={stickyFooterAction}
          aria-label="Audio export and mastering options"
          bodyClassName="gap-3 p-3"
          className="h-full overflow-y-auto bg-card"
          stickyAction
          title={props.spec.optionsPanel?.title ?? "Mastering & Export"}
          variant="plain"
        >
          <TooltipProvider>
            <div className="space-y-3">
              {/* Section 1: Fades & Playback Speed */}
              <section className="space-y-2.5">
                <Overline className="block text-muted-foreground">Fades &amp; Pacing</Overline>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <FieldLabel className="text-xs" htmlFor="audio-fade-in">
                        Fade in
                      </FieldLabel>
                      <Caption className="font-mono text-[11px] tabular-nums">{fadeInSec.toFixed(1)}s</Caption>
                    </div>
                    <Input
                      className="h-5 min-h-5 cursor-pointer border-0 bg-transparent p-0 shadow-none"
                      disabled={props.disabled}
                      id="audio-fade-in"
                      max={10}
                      min={0}
                      onChange={(event) => props.onSettingChange("fadeInSec", event.currentTarget.valueAsNumber)}
                      step={0.1}
                      type="range"
                      value={fadeInSec}
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <FieldLabel className="text-xs" htmlFor="audio-fade-out">
                        Fade out
                      </FieldLabel>
                      <Caption className="font-mono text-[11px] tabular-nums">{fadeOutSec.toFixed(1)}s</Caption>
                    </div>
                    <Input
                      className="h-5 min-h-5 cursor-pointer border-0 bg-transparent p-0 shadow-none"
                      disabled={props.disabled}
                      id="audio-fade-out"
                      max={10}
                      min={0}
                      onChange={(event) => props.onSettingChange("fadeOutSec", event.currentTarget.valueAsNumber)}
                      step={0.1}
                      type="range"
                      value={fadeOutSec}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <FieldLabel className="text-xs" htmlFor="audio-speed">
                        Playback speed
                      </FieldLabel>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            aria-label="About playback speed"
                            className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                            type="button"
                          >
                            <HelpCircle aria-hidden="true" className="size-3" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-52">
                          Preserves natural voice pitch across 0.5x–2.0x.
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <Caption className="font-mono text-[11px] tabular-nums">
                      {speed.toFixed(2).replace(/\.?0+$/, "")}x
                    </Caption>
                  </div>
                  <Input
                    className="h-5 min-h-5 cursor-pointer border-0 bg-transparent p-0 shadow-none"
                    disabled={props.disabled}
                    id="audio-speed"
                    max={2}
                    min={0.5}
                    onChange={(event) => props.onSettingChange("speed", event.currentTarget.valueAsNumber)}
                    step={0.05}
                    type="range"
                    value={speed}
                  />
                  <div className="grid grid-cols-4 gap-1">
                    {SPEED_PRESETS.map((preset) => (
                      <Button
                        className="px-1 font-mono text-[11px]"
                        disabled={props.disabled}
                        key={preset}
                        onClick={() => props.onSettingChange("speed", preset)}
                        size="xs"
                        type="button"
                        variant={Math.abs(speed - preset) < 0.01 ? "secondary" : "ghost"}
                      >
                        {preset}x
                      </Button>
                    ))}
                  </div>
                </div>
              </section>

              <Separator />

              {/* Section 2: Loudness Normalization */}
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-1">
                  <Overline className="block text-muted-foreground">Loudness</Overline>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        aria-label="About loudness normalization"
                        className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        type="button"
                      >
                        <HelpCircle aria-hidden="true" className="size-3" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-56">
                      Balances episode volume to industry loudness targets with true-peak limiting.
                    </TooltipContent>
                  </Tooltip>
                </div>
                <div className="grid gap-1">
                  <FieldLabel className="sr-only" htmlFor="audio-loudness">
                    Loudness normalization
                  </FieldLabel>
                  <Select
                    className="w-full"
                    disabled={props.disabled}
                    id="audio-loudness"
                    onChange={(event) => props.onSettingChange("loudness", event.currentTarget.value)}
                    size="sm"
                    value={loudness}
                  >
                    <option value="off">Off (Original level)</option>
                    <option value="podcast">Podcast (−16 LUFS)</option>
                    <option value="streaming">Streaming (−14 LUFS)</option>
                    <option value="broadcast">Broadcast (−23 LUFS)</option>
                  </Select>
                </div>
              </section>

              <Separator />

              {/* Section 3: Output Format & Quality */}
              <section className="space-y-2">
                <Overline className="block text-muted-foreground">Output</Overline>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="grid gap-1">
                    <FieldLabel className="text-xs" htmlFor="audio-format">
                      Output format
                    </FieldLabel>
                    <Select
                      className="w-full"
                      disabled={props.disabled}
                      id="audio-format"
                      onChange={(event) => props.onSettingChange("format", event.currentTarget.value)}
                      size="sm"
                      value={format}
                    >
                      <option value="mp3">MP3</option>
                      <option value="wav">WAV (Lossless)</option>
                      <option value="m4a">M4A (AAC)</option>
                      <option value="ogg">OGG</option>
                      <option value="flac">FLAC (Lossless)</option>
                    </Select>
                  </div>

                  <div className="grid gap-1">
                    <FieldLabel className="text-xs" htmlFor="audio-bitrate">
                      Audio quality
                    </FieldLabel>
                    <Select
                      className="w-full"
                      disabled={props.disabled || formatConfig.lossless}
                      id="audio-bitrate"
                      onChange={(event) => props.onSettingChange("bitrate", event.currentTarget.value)}
                      size="sm"
                      value={bitrate}
                    >
                      <option value="128k">128 kbps</option>
                      <option value="192k">192 kbps</option>
                      <option value="256k">256 kbps</option>
                      <option value="320k">320 kbps</option>
                    </Select>
                  </div>
                </div>

                {formatConfig.lossless ? (
                  <Caption className="block text-muted-foreground">
                    {formatConfig.label} exports full lossless quality automatically.
                  </Caption>
                ) : null}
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
      defaultCollapsed={props.spec.optionsPanel?.defaultCollapsed === true ? "secondary" : undefined}
      defaultSize={75}
      minSize={68}
    >
      {sourceFile ? loadedStage : emptyStage}
      {optionsPanel}
    </SettingsStack>
  );
}

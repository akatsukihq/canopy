import type { SettingsSpec } from "@/lib/tool-framework/settings";

export type TimelineRangeMode =
  | { readonly kind: "start-end"; readonly minSpan: number }
  | {
      readonly kind: "start-duration";
      readonly minDuration: number;
      readonly maxDuration: number;
      readonly step: number;
    }
  | { readonly kind: "none" };

export interface TimelineRange {
  readonly start: number;
  readonly end: number;
}

export type MediaSurfaceKind = "video" | "audio" | "image";

const VIDEO_EXT_RE = /\.(mp4|m4v|webm|mov|mkv|avi)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus)$/i;
const IMAGE_EXT_RE = /\.(gif|png|jpe?g|webp|avif|bmp)$/i;

const MAX_WAVEFORM_DECODE_BYTES = 60 * 1024 * 1024;

export function resolveMediaKind(file: {
  readonly mime?: string;
  readonly type?: string;
  readonly name?: string;
}): MediaSurfaceKind {
  const mime = (file.mime ?? file.type ?? "").trim().toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  const name = file.name ?? "";
  if (IMAGE_EXT_RE.test(name)) return "image";
  if (AUDIO_EXT_RE.test(name)) return "audio";
  if (VIDEO_EXT_RE.test(name)) return "video";
  return "video";
}

export function detectTimelineRangeMode(spec: SettingsSpec): TimelineRangeMode {
  const fields = spec.fields;
  if (fields.startTime && fields.endTime) {
    return { kind: "start-end", minSpan: 0.2 };
  }
  const durationField = fields.duration;
  if (fields.startTime && durationField && durationField.kind === "number") {
    return {
      kind: "start-duration",
      minDuration: durationField.min ?? 1,
      maxDuration: durationField.max ?? 30,
      step: durationField.step ?? 1,
    };
  }
  return { kind: "none" };
}

/**
 * Parses a non-negative timestamp in `SS`, `MM:SS`, or `HH:MM:SS` format
 * (with optional fractional seconds) into seconds. Returns `null` when invalid.
 */
export function parseTimelineTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const secondsOnly = /^(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (secondsOnly) {
    const value = Number(secondsOnly[1]);
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  const mmss = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(trimmed);
  if (mmss) {
    const minutes = Number(mmss[1]);
    const seconds = Number(mmss[2]);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) return null;
    return minutes * 60 + seconds;
  }

  const hhmmss = /^(\d+):([0-5]?\d):([0-5]?\d(?:\.\d+)?)$/.exec(trimmed);
  if (hhmmss) {
    const hours = Number(hhmmss[1]);
    const minutes = Number(hhmmss[2]);
    const seconds = Number(hhmmss[3]);
    if (
      !Number.isFinite(hours) ||
      !Number.isFinite(minutes) ||
      !Number.isFinite(seconds) ||
      minutes >= 60 ||
      seconds >= 60
    ) {
      return null;
    }
    return hours * 3600 + minutes * 60 + seconds;
  }

  return null;
}

/** Formats seconds for timeline transport display (e.g. `00:04.2` or `01:02:15.0`). */
export function formatTimecode(seconds: number, options?: { readonly showDecimal?: boolean }): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const showDecimal = options?.showDecimal ?? true;
  const rounded = showDecimal ? Math.round(safe * 10) / 10 : Math.round(safe);
  const whole = Math.floor(rounded);
  const tenth = Math.round((rounded - whole) * 10);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  const base = hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  return showDecimal ? `${base}.${tenth}` : base;
}

/** Formats seconds for tool setting text fields (`MM:SS` or `MM:SS.d`, or `HH:MM:SS`). */
export function formatSettingTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const rounded = Math.round(safe * 10) / 10;
  const whole = Math.floor(rounded);
  const tenth = Math.round((rounded - whole) * 10);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  const base = hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  return tenth > 0 ? `${base}.${tenth}` : base;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readTimelineRange(
  mode: TimelineRangeMode,
  settings: Readonly<Record<string, unknown>>,
  duration: number,
): TimelineRange | null {
  if (mode.kind === "none" || !Number.isFinite(duration) || duration <= 0) return null;

  const rawStart = typeof settings.startTime === "string" ? settings.startTime : "";
  const parsedStart = rawStart.trim() === "" ? 0 : parseTimelineTimestamp(rawStart);
  const start = clamp(parsedStart ?? 0, 0, duration);

  if (mode.kind === "start-end") {
    const rawEnd = typeof settings.endTime === "string" ? settings.endTime : "";
    const parsedEnd = parseTimelineTimestamp(rawEnd);
    const minSpan = Math.min(mode.minSpan, duration);
    const clampedStart = clamp(start, 0, Math.max(0, duration - minSpan));
    const end = clamp(parsedEnd ?? duration, clampedStart + minSpan, duration);
    return { start: clampedStart, end };
  }

  const rawDuration = Number(settings.duration);
  const span = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : mode.minDuration;
  const maxSpan = Math.min(mode.maxDuration, duration);
  const minSpan = Math.min(mode.minDuration, duration);
  const clampedSpan = clamp(span, minSpan, maxSpan);
  const clampedStart = clamp(start, 0, Math.max(0, duration - clampedSpan));
  const end = clamp(clampedStart + clampedSpan, clampedStart + minSpan, duration);
  return { start: clampedStart, end };
}

export function computeRangeSettingsPatch(
  mode: TimelineRangeMode,
  nextStart: number,
  nextEnd: number,
  duration: number,
  anchor: "start" | "end" | "window" = "window",
): Record<string, string | number> {
  if (mode.kind === "none" || !Number.isFinite(duration) || duration <= 0) return {};

  if (mode.kind === "start-end") {
    const minSpan = Math.min(mode.minSpan, duration);
    let start = clamp(nextStart, 0, duration);
    let end = clamp(nextEnd, 0, duration);
    if (anchor === "start") {
      start = clamp(start, 0, Math.max(0, end - minSpan));
    } else if (anchor === "end") {
      end = clamp(end, Math.min(duration, start + minSpan), duration);
    } else {
      const span = clamp(end - start, minSpan, duration);
      start = clamp(start, 0, Math.max(0, duration - span));
      end = start + span;
    }
    return {
      startTime: formatSettingTimestamp(start),
      endTime: formatSettingTimestamp(end),
    };
  }

  const maxSpan = Math.min(mode.maxDuration, duration);
  const minSpan = Math.min(mode.minDuration, duration);
  const snapStep = (value: number) => {
    if (mode.step <= 0) return value;
    return Math.round(value / mode.step) * mode.step;
  };

  let start = clamp(nextStart, 0, duration);
  let end = clamp(nextEnd, 0, duration);

  if (anchor === "start") {
    const rawSpan = clamp(end - start, minSpan, maxSpan);
    const snappedSpan = clamp(snapStep(rawSpan), minSpan, maxSpan);
    start = clamp(end - snappedSpan, 0, Math.max(0, duration - snappedSpan));
    return {
      startTime: formatSettingTimestamp(start),
      duration: Number(snappedSpan.toFixed(1)),
    };
  }

  if (anchor === "end") {
    const rawSpan = clamp(end - start, minSpan, maxSpan);
    const snappedSpan = clamp(snapStep(rawSpan), minSpan, maxSpan);
    const finalSpan = Math.min(snappedSpan, Math.max(minSpan, duration - start));
    return {
      startTime: formatSettingTimestamp(start),
      duration: Number(clamp(snapStep(finalSpan), minSpan, maxSpan).toFixed(1)),
    };
  }

  const span = clamp(snapStep(end - start), minSpan, maxSpan);
  start = clamp(start, 0, Math.max(0, duration - span));
  return {
    startTime: formatSettingTimestamp(start),
    duration: Number(span.toFixed(1)),
  };
}

export function slideTimelineRange(origin: TimelineRange, deltaSeconds: number, duration: number): TimelineRange {
  if (!Number.isFinite(duration) || duration <= 0) return origin;
  const span = Math.min(Math.max(0, origin.end - origin.start), duration);
  const start = clamp(origin.start + deltaSeconds, 0, Math.max(0, duration - span));
  return { start, end: start + span };
}

const RULER_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600] as const;

export function computeRulerTicks(duration: number, maxTicks = 8): readonly number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const step = RULER_STEPS.find((candidate) => duration / candidate <= maxTicks) ?? Math.ceil(duration / maxTicks);
  const ticks: number[] = [];
  for (let t = 0; t <= duration + step * 0.01; t += step) {
    if (t <= duration) ticks.push(Number(t.toFixed(2)));
  }
  return ticks;
}

/**
 * Decodes audio peaks from a media Blob using the Web Audio API.
 * Returns an empty array when decoding is unsupported, aborted, or too large.
 */
export async function extractAudioWaveform(source: Blob, bars = 96, signal?: AbortSignal): Promise<readonly number[]> {
  if (signal?.aborted || source.size === 0 || source.size > MAX_WAVEFORM_DECODE_BYTES) return [];
  const AudioCtx =
    typeof window !== "undefined"
      ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined;
  if (!AudioCtx) return [];

  let audioContext: AudioContext | null = null;
  try {
    const buffer = await source.arrayBuffer();
    if (signal?.aborted) return [];
    audioContext = new AudioCtx();
    const decoded = await audioContext.decodeAudioData(buffer.slice(0));
    if (signal?.aborted) return [];

    const channels = decoded.numberOfChannels;
    if (channels === 0 || decoded.length === 0) return [];
    const blockSize = Math.max(1, Math.floor(decoded.length / bars));
    const channelData = Array.from({ length: channels }, (_, index) => decoded.getChannelData(index));
    const rawPeaks: number[] = [];
    let maxPeak = 0;

    for (let i = 0; i < bars; i++) {
      const start = i * blockSize;
      const end = Math.min(decoded.length, start + blockSize);
      const stride = Math.max(1, Math.floor((end - start) / 128));
      let peak = 0;
      for (let sample = start; sample < end; sample += stride) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          sum += Math.abs(channelData[c][sample]);
        }
        const avg = sum / channels;
        if (avg > peak) peak = avg;
      }
      rawPeaks.push(peak);
      if (peak > maxPeak) maxPeak = peak;
    }

    if (maxPeak <= 0) return [];
    return rawPeaks.map((peak) => Math.max(0.08, Math.min(1, peak / maxPeak)));
  } catch {
    return [];
  } finally {
    if (audioContext) {
      void audioContext.close().catch(() => {});
    }
  }
}

/**
 * Samples evenly spaced video frames into small JPEG data URLs for the timeline filmstrip.
 * Fails softly to an empty array if the codec/browser refuses seeking.
 */
export async function extractVideoFilmstrip(
  url: string,
  duration: number,
  frameCount = 10,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  if (signal?.aborted || !Number.isFinite(duration) || duration <= 0 || typeof document === "undefined") {
    return [];
  }

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  if (!url.startsWith("blob:") && !url.startsWith("data:")) {
    video.crossOrigin = "anonymous";
  }
  video.src = url;

  const waitForEvent = (target: EventTarget, eventName: string, timeoutMs = 4000) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error("aborted"));
        return;
      }
      const timer = window.setTimeout(() => {
        cleanup();
        reject(new Error("timeout"));
      }, timeoutMs);
      const onDone = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("error"));
      };
      const onAbort = () => {
        cleanup();
        reject(new Error("aborted"));
      };
      const cleanup = () => {
        window.clearTimeout(timer);
        target.removeEventListener(eventName, onDone);
        target.removeEventListener("error", onError);
        signal?.removeEventListener("abort", onAbort);
      };
      target.addEventListener(eventName, onDone, { once: true });
      target.addEventListener("error", onError, { once: true });
      signal?.addEventListener("abort", onAbort, { once: true });
    });

  try {
    await waitForEvent(video, "loadeddata", 5000);
    if (signal?.aborted || video.videoWidth === 0 || video.videoHeight === 0) return [];

    const canvas = document.createElement("canvas");
    const targetHeight = 64;
    const targetWidth = Math.max(48, Math.min(144, Math.round((video.videoWidth / video.videoHeight) * targetHeight)));
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];

    const frames: string[] = [];
    const safeEnd = Math.max(0, duration - 0.05);
    for (let i = 0; i < frameCount; i++) {
      if (signal?.aborted) return [];
      const targetTime = frameCount === 1 ? 0 : (safeEnd * i) / (frameCount - 1);
      if (Math.abs(video.currentTime - targetTime) > 0.01) {
        video.currentTime = targetTime;
        await waitForEvent(video, "seeked", 3000);
        if (signal?.aborted) return [];
      }
      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      frames.push(canvas.toDataURL("image/jpeg", 0.55));
    }
    return frames;
  } catch {
    return [];
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
}

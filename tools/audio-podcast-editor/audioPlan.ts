export type LoudnessPreset = "off" | "podcast" | "streaming" | "broadcast";

export type AudioExportFormat = "mp3" | "wav" | "m4a" | "ogg" | "flac";

export type AudioExportBitrate = "128k" | "192k" | "256k" | "320k";

export interface TimeSpan {
  readonly start: number;
  readonly end: number;
}

export interface CutRegion extends TimeSpan {
  readonly id: string;
  readonly enabled: boolean;
  readonly source: "manual" | "silence";
  readonly label?: string;
}

export interface AudioEditPlan {
  readonly version: 1;
  readonly durationSec: number;
  readonly cuts: readonly TimeSpan[];
}

export interface AudioFilterOptions {
  readonly durationSec: number;
  readonly cuts: readonly TimeSpan[];
  readonly fadeInSec: number;
  readonly fadeOutSec: number;
  readonly speed: number;
  readonly loudness: LoudnessPreset;
}

export interface AudioExportOptions extends AudioFilterOptions {
  readonly format: AudioExportFormat;
  readonly bitrate: AudioExportBitrate;
}

export interface AudioFilterGraphResult {
  readonly filterComplex: string | null;
  readonly outputMap: string;
  readonly normalizedCuts: readonly TimeSpan[];
  readonly keptSegments: readonly TimeSpan[];
  readonly editedDurationSec: number;
  readonly finalDurationSec: number;
  readonly effectiveFadeInSec: number;
  readonly effectiveFadeOutSec: number;
}

export interface EditDurationSummary {
  readonly originalSec: number;
  readonly removedSec: number;
  readonly editedSec: number;
  readonly finalSec: number;
  readonly cutCount: number;
  readonly keptSegments: readonly TimeSpan[];
  readonly normalizedCuts: readonly TimeSpan[];
}

export interface AudioFormatConfig {
  readonly key: AudioExportFormat;
  readonly ext: string;
  readonly mime: string;
  readonly label: string;
  readonly lossless: boolean;
  readonly codecArgs: (bitrate: AudioExportBitrate) => string[];
}

export const AUDIO_FORMATS: Readonly<Record<AudioExportFormat, AudioFormatConfig>> = {
  mp3: {
    key: "mp3",
    ext: "mp3",
    mime: "audio/mpeg",
    label: "MP3",
    lossless: false,
    codecArgs: (bitrate) => ["-c:a", "libmp3lame", "-b:a", bitrate],
  },
  wav: {
    key: "wav",
    ext: "wav",
    mime: "audio/wav",
    label: "WAV",
    lossless: true,
    codecArgs: () => ["-c:a", "pcm_s16le"],
  },
  m4a: {
    key: "m4a",
    ext: "m4a",
    mime: "audio/mp4",
    label: "M4A",
    lossless: false,
    codecArgs: (bitrate) => ["-c:a", "aac", "-b:a", bitrate, "-movflags", "+faststart"],
  },
  ogg: {
    key: "ogg",
    ext: "ogg",
    mime: "audio/ogg",
    label: "OGG",
    lossless: false,
    codecArgs: (bitrate) => ["-c:a", "libvorbis", "-b:a", bitrate],
  },
  flac: {
    key: "flac",
    ext: "flac",
    mime: "audio/flac",
    label: "FLAC",
    lossless: true,
    codecArgs: () => ["-c:a", "flac"],
  },
};

export const ALLOWED_BITRATES: ReadonlySet<AudioExportBitrate> = new Set(["128k", "192k", "256k", "320k"]);

export const LOUDNESS_PRESETS: Readonly<
  Record<LoudnessPreset, { readonly label: string; readonly targetLufs: number | null; readonly filter: string | null }>
> = {
  off: { label: "Off (Original)", targetLufs: null, filter: null },
  podcast: { label: "Podcast (-16 LUFS)", targetLufs: -16, filter: "loudnorm=I=-16:TP=-1.5:LRA=11" },
  streaming: { label: "Streaming (-14 LUFS)", targetLufs: -14, filter: "loudnorm=I=-14:TP=-1.0:LRA=11" },
  broadcast: { label: "Broadcast (-23 LUFS)", targetLufs: -23, filter: "loudnorm=I=-23:TP=-2.0:LRA=7" },
};

export const MIN_CUT_SPAN_SEC = 0.05;
const MIN_KEPT_SPAN_SEC = 0.02;
const MERGE_EPSILON_SEC = 0.005;

export function formatFilterNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(3).replace(/\.?0+$/, "");
}

export function resolveFormat(raw: unknown): AudioExportFormat {
  if (typeof raw === "string" && Object.hasOwn(AUDIO_FORMATS, raw)) {
    return raw as AudioExportFormat;
  }
  return "mp3";
}

export function resolveBitrate(raw: unknown): AudioExportBitrate {
  if (typeof raw === "string" && ALLOWED_BITRATES.has(raw as AudioExportBitrate)) {
    return raw as AudioExportBitrate;
  }
  return "192k";
}

export function resolveLoudnessPreset(raw: unknown): LoudnessPreset {
  if (typeof raw === "string" && Object.hasOwn(LOUDNESS_PRESETS, raw)) {
    return raw as LoudnessPreset;
  }
  return "off";
}

export function clampSpeed(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return 1;
  return Math.max(0.5, Math.min(2, Math.round(num * 100) / 100));
}

export function clampFadeSeconds(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(10, Math.round(num * 100) / 100);
}

/**
 * Clamps cut regions to `[0, durationSec]`, drops invalid/too-short spans,
 * sorts ascending by start time, and merges overlapping or near-adjacent cuts.
 */
export function normalizeCutRegions(
  cuts: readonly TimeSpan[],
  durationSec: number,
  minSpanSec = MIN_CUT_SPAN_SEC,
): TimeSpan[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || cuts.length === 0) {
    return [];
  }

  const valid: TimeSpan[] = [];
  for (const cut of cuts) {
    if (!Number.isFinite(cut.start) || !Number.isFinite(cut.end)) continue;
    const start = Math.max(0, Math.min(durationSec, cut.start));
    const end = Math.max(0, Math.min(durationSec, cut.end));
    if (end - start < minSpanSec) continue;
    valid.push({ start, end });
  }

  if (valid.length === 0) return [];
  valid.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: TimeSpan[] = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const next = valid[i];
    const prev = merged[merged.length - 1];
    if (next.start <= prev.end + MERGE_EPSILON_SEC) {
      merged[merged.length - 1] = {
        start: prev.start,
        end: Math.max(prev.end, next.end),
      };
    } else {
      merged.push(next);
    }
  }

  return merged;
}

/**
 * Inverts cut regions against `[0, durationSec]` to produce the ordered list
 * of audio segments to keep.
 */
export function computeKeptSegments(durationSec: number, cuts: readonly TimeSpan[]): TimeSpan[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  const mergedCuts = normalizeCutRegions(cuts, durationSec);
  if (mergedCuts.length === 0) {
    return [{ start: 0, end: durationSec }];
  }

  const kept: TimeSpan[] = [];
  let cursor = 0;
  for (const cut of mergedCuts) {
    if (cut.start - cursor >= MIN_KEPT_SPAN_SEC) {
      kept.push({ start: cursor, end: cut.start });
    }
    cursor = Math.max(cursor, cut.end);
  }
  if (durationSec - cursor >= MIN_KEPT_SPAN_SEC) {
    kept.push({ start: cursor, end: durationSec });
  }
  return kept;
}

export function computeEditSummary(durationSec: number, cuts: readonly TimeSpan[], speed = 1): EditDurationSummary {
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeSpeed = clampSpeed(speed);
  const normalizedCuts = normalizeCutRegions(cuts, safeDuration);
  const keptSegments = computeKeptSegments(safeDuration, normalizedCuts);
  const editedSec = keptSegments.reduce((sum, seg) => sum + (seg.end - seg.start), 0);
  const removedSec = Math.max(0, safeDuration - editedSec);
  const finalSec = safeSpeed > 0 ? editedSec / safeSpeed : editedSec;

  return {
    originalSec: safeDuration,
    removedSec,
    editedSec,
    finalSec,
    cutCount: normalizedCuts.length,
    keptSegments,
    normalizedCuts,
  };
}

/**
 * Builds a pitch-preserving FFmpeg `atempo` filter chain for any positive speed.
 * Each individual `atempo` stage stays within `[0.5, 2.0]`.
 */
export function buildAtempoChain(speed: number): string[] {
  if (!Number.isFinite(speed) || speed <= 0 || Math.abs(speed - 1) < 0.001) {
    return [];
  }
  const filters: string[] = [];
  let remaining = speed;
  while (remaining > 2.0) {
    filters.push("atempo=2");
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) >= 0.001) {
    filters.push(`atempo=${formatFilterNumber(remaining)}`);
  }
  return filters;
}

export function getLoudnessFilter(preset: LoudnessPreset): string | null {
  return LOUDNESS_PRESETS[preset]?.filter ?? null;
}

/**
 * Computes effective fade-in / fade-out durations so fades never overlap past
 * the final clip length.
 */
function clampFadePair(
  fadeInSec: number,
  fadeOutSec: number,
  finalDurationSec: number,
): { readonly fadeIn: number; readonly fadeOut: number } {
  const rawIn = clampFadeSeconds(fadeInSec);
  const rawOut = clampFadeSeconds(fadeOutSec);
  if (finalDurationSec <= 0 || rawIn + rawOut <= finalDurationSec) {
    return { fadeIn: rawIn, fadeOut: rawOut };
  }
  const scale = finalDurationSec / (rawIn + rawOut);
  return {
    fadeIn: Math.floor(rawIn * scale * 1000) / 1000,
    fadeOut: Math.floor(rawOut * scale * 1000) / 1000,
  };
}

/**
 * Builds the pure FFmpeg audio filter graph (`atrim`, `asetpts`, `concat`,
 * `atempo`, `afade`, `loudnorm`) for the given edit plan and processing options.
 */
export function buildAudioFilterGraph(options: AudioFilterOptions): AudioFilterGraphResult {
  const safeDuration = Number.isFinite(options.durationSec) && options.durationSec > 0 ? options.durationSec : 0;
  const speed = clampSpeed(options.speed);
  const normalizedCuts = normalizeCutRegions(options.cuts, safeDuration);
  const keptSegments = computeKeptSegments(safeDuration, normalizedCuts);

  if (safeDuration > 0 && keptSegments.length === 0) {
    throw new Error("All audio is marked for removal. Keep at least one section before exporting.");
  }

  const hasActiveCuts = safeDuration > 0 && normalizedCuts.length > 0;
  const editedDurationSec = hasActiveCuts
    ? keptSegments.reduce((sum, seg) => sum + (seg.end - seg.start), 0)
    : safeDuration;
  const finalDurationSec = editedDurationSec > 0 ? editedDurationSec / speed : 0;

  const { fadeIn, fadeOut } = clampFadePair(options.fadeInSec, options.fadeOutSec, finalDurationSec);

  const postFilters: string[] = [];
  postFilters.push(...buildAtempoChain(speed));

  if (fadeIn > 0) {
    postFilters.push(`afade=t=in:st=0:d=${formatFilterNumber(fadeIn)}`);
  }
  if (fadeOut > 0) {
    if (finalDurationSec > 0) {
      const startTime = Math.max(0, finalDurationSec - fadeOut);
      postFilters.push(`afade=t=out:st=${formatFilterNumber(startTime)}:d=${formatFilterNumber(fadeOut)}`);
    } else {
      postFilters.push(`areverse,afade=t=in:st=0:d=${formatFilterNumber(fadeOut)},areverse`);
    }
  }

  const loudnorm = getLoudnessFilter(options.loudness);
  if (loudnorm) {
    postFilters.push(loudnorm);
  }

  if (!hasActiveCuts && postFilters.length === 0) {
    return {
      filterComplex: null,
      outputMap: "0:a",
      normalizedCuts,
      keptSegments,
      editedDurationSec,
      finalDurationSec,
      effectiveFadeInSec: fadeIn,
      effectiveFadeOutSec: fadeOut,
    };
  }

  if (!hasActiveCuts) {
    return {
      filterComplex: `[0:a]${postFilters.join(",")}[outa]`,
      outputMap: "[outa]",
      normalizedCuts,
      keptSegments,
      editedDurationSec,
      finalDurationSec,
      effectiveFadeInSec: fadeIn,
      effectiveFadeOutSec: fadeOut,
    };
  }

  if (keptSegments.length === 1) {
    const seg = keptSegments[0];
    const trimChain = `atrim=start=${formatFilterNumber(seg.start)}:end=${formatFilterNumber(seg.end)},asetpts=PTS-STARTPTS`;
    const fullChain = postFilters.length > 0 ? `${trimChain},${postFilters.join(",")}` : trimChain;
    return {
      filterComplex: `[0:a]${fullChain}[outa]`,
      outputMap: "[outa]",
      normalizedCuts,
      keptSegments,
      editedDurationSec,
      finalDurationSec,
      effectiveFadeInSec: fadeIn,
      effectiveFadeOutSec: fadeOut,
    };
  }

  const stages: string[] = [];
  const concatInputs: string[] = [];
  for (let i = 0; i < keptSegments.length; i += 1) {
    const seg = keptSegments[i];
    stages.push(
      `[0:a]atrim=start=${formatFilterNumber(seg.start)}:end=${formatFilterNumber(seg.end)},asetpts=PTS-STARTPTS[s${i}]`,
    );
    concatInputs.push(`[s${i}]`);
  }

  if (postFilters.length > 0) {
    stages.push(`${concatInputs.join("")}concat=n=${keptSegments.length}:v=0:a=1[spliced]`);
    stages.push(`[spliced]${postFilters.join(",")}[outa]`);
  } else {
    stages.push(`${concatInputs.join("")}concat=n=${keptSegments.length}:v=0:a=1[outa]`);
  }

  return {
    filterComplex: stages.join(";"),
    outputMap: "[outa]",
    normalizedCuts,
    keptSegments,
    editedDurationSec,
    finalDurationSec,
    effectiveFadeInSec: fadeIn,
    effectiveFadeOutSec: fadeOut,
  };
}

/**
 * Builds the complete FFmpeg CLI argument list for exporting the edited audio.
 */
export function buildFfmpegArgs(inputPath: string, outputPath: string, options: AudioExportOptions): string[] {
  const format = AUDIO_FORMATS[resolveFormat(options.format)];
  const bitrate = resolveBitrate(options.bitrate);
  const graph = buildAudioFilterGraph(options);

  const args: string[] = ["-i", inputPath, "-vn"];
  if (graph.filterComplex) {
    args.push("-filter_complex", graph.filterComplex, "-map", graph.outputMap);
  }
  args.push(...format.codecArgs(bitrate), outputPath);
  return args;
}

export function serializeEditPlan(plan: { readonly durationSec: number; readonly cuts: readonly TimeSpan[] }): string {
  const payload: AudioEditPlan = {
    version: 1,
    durationSec:
      Number.isFinite(plan.durationSec) && plan.durationSec > 0 ? Math.round(plan.durationSec * 1000) / 1000 : 0,
    cuts: plan.cuts
      .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
      .map((c) => ({
        start: Math.round(c.start * 1000) / 1000,
        end: Math.round(c.end * 1000) / 1000,
      })),
  };
  return JSON.stringify(payload);
}

export function parseEditPlan(raw: string | undefined | null): AudioEditPlan {
  if (!raw || !raw.trim()) {
    return { version: 1, durationSec: 0, cuts: [] };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<AudioEditPlan>;
    const durationSec =
      typeof parsed.durationSec === "number" && Number.isFinite(parsed.durationSec) && parsed.durationSec > 0
        ? parsed.durationSec
        : 0;
    const rawCuts = Array.isArray(parsed.cuts) ? parsed.cuts : [];
    const cuts: TimeSpan[] = [];
    for (const item of rawCuts) {
      if (
        item &&
        typeof item === "object" &&
        typeof item.start === "number" &&
        typeof item.end === "number" &&
        Number.isFinite(item.start) &&
        Number.isFinite(item.end) &&
        item.end > item.start
      ) {
        cuts.push({ start: item.start, end: item.end });
      }
    }
    return { version: 1, durationSec, cuts };
  } catch {
    return { version: 1, durationSec: 0, cuts: [] };
  }
}

/**
 * Given a playhead time and normalized cut regions, resolves whether playback
 * should jump forward over a cut region or stop at the end of the track.
 */
export function resolvePlaybackSkip(
  timeSec: number,
  mergedCuts: readonly TimeSpan[],
  durationSec: number,
): { readonly skipped: boolean; readonly nextTimeSec: number; readonly ended: boolean } {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return { skipped: false, nextTimeSec: 0, ended: true };
  }
  const safeTime = Math.max(0, timeSec);
  if (safeTime >= durationSec - 0.01) {
    return { skipped: false, nextTimeSec: durationSec, ended: true };
  }
  for (const cut of mergedCuts) {
    if (safeTime >= cut.start - 0.005 && safeTime < cut.end - 0.005) {
      if (cut.end >= durationSec - 0.01) {
        return { skipped: true, nextTimeSec: durationSec, ended: true };
      }
      return { skipped: true, nextTimeSec: cut.end, ended: false };
    }
  }
  return { skipped: false, nextTimeSec: safeTime, ended: false };
}

export function formatShortDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0.0s";
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  return `${mins}m ${rem.toFixed(1)}s`;
}

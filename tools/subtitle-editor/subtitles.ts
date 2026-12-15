/**
 * Pure SRT / WebVTT subtitle parser, serializer, QA validator, and sync/edit operations.
 * Zero DOM or React dependencies so it runs identically in browser, worker, and Node tests.
 */

export type SubtitleFormat = "srt" | "vtt";

export interface SubtitleCue {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly identifier?: string;
}

export interface ParsedSubtitles {
  readonly format: SubtitleFormat;
  readonly cues: readonly SubtitleCue[];
  readonly warnings: readonly string[];
}

export type CueQaWarningCode =
  | "high-cps"
  | "long-line"
  | "too-many-lines"
  | "too-short"
  | "too-long"
  | "overlap-prev"
  | "overlap-next"
  | "empty-text"
  | "invalid-range";

export interface CueQaWarning {
  readonly code: CueQaWarningCode;
  readonly severity: "warn" | "error";
  readonly shortLabel: string;
  readonly message: string;
}

export interface CueQaReport {
  readonly cps: number;
  readonly charCount: number;
  readonly maxLineLength: number;
  readonly lineCount: number;
  readonly durationMs: number;
  readonly overlapsPrev: boolean;
  readonly overlapsNext: boolean;
  readonly warnings: readonly CueQaWarning[];
}

export interface SubtitleQaSummary {
  readonly totalWarnings: number;
  readonly cuesWithWarnings: number;
  readonly maxCps: number;
  readonly overlapCount: number;
  readonly reports: ReadonlyMap<string, CueQaReport>;
}

export type CaptionVerticalPosition = "bottom" | "top" | "center";

export interface CaptionStyle {
  readonly fontSize: number;
  readonly textColor: string;
  readonly backgroundColor: string;
  readonly backgroundOpacity: number;
  readonly outline: boolean;
  readonly shadow: boolean;
  readonly position: CaptionVerticalPosition;
  readonly marginPx: number;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontSize: 28,
  textColor: "#FFFFFF",
  backgroundColor: "#000000",
  backgroundOpacity: 72,
  outline: true,
  shadow: true,
  position: "bottom",
  marginPx: 44,
};

export const QA_THRESHOLDS = {
  maxCps: 20,
  maxLineLength: 42,
  maxLines: 2,
  minDurationMs: 500,
  maxDurationMs: 7000,
} as const;

export const SAMPLE_SRT = `1
00:00:00,500 --> 00:00:03,400
Welcome to Subtitle & Caption Studio.
Everything runs locally in your browser.

2
00:00:03,600 --> 00:00:07,100
Drop any MP4, WebM, or MOV video alongside an SRT or WebVTT track.

3
00:00:07,300 --> 00:00:11,200
Edit cue text inline, drag blocks on the timeline,
and spot fast reading speeds immediately.

4
00:00:11,400 --> 00:00:15,500
Fix frame-rate drift with two-point resync
or resolve overlapping timestamps in one click.

5
00:00:15,800 --> 00:00:19,800
Export clean SRT, WebVTT, plain transcripts,
or mux toggleable soft-subtitled MP4 files.

6
00:00:20,100 --> 00:00:24,000
Need hardcoded captions for social media?
Burn pixel-exact styled captions directly into MP4.
`;

let cueIdCounter = 0;

export function createCueId(prefix = "cue"): string {
  cueIdCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${cueIdCounter.toString(36)}`;
}

function stripBomAndNormalize(raw: string): string {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

/**
 * Parses SRT or WebVTT timestamps into integer milliseconds.
 * Accepts:
 * - `HH:MM:SS,mmm` / `HH:MM:SS.mmm`
 * - `MM:SS.mmm` / `MM:SS,mmm`
 * - optional 1-3 fractional digits (e.g. `.5` -> 500ms, `.25` -> 250ms)
 * - `HH:MM:SS` or `MM:SS` without fractional digits
 */
export function parseSubtitleTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hms = /^(\d{1,3}):([0-5]\d):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(trimmed);
  if (hms) {
    const hours = Number(hms[1]);
    const minutes = Number(hms[2]);
    const seconds = Number(hms[3]);
    const ms = hms[4] ? Number(hms[4].padEnd(3, "0")) : 0;
    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
  }

  const msOnly = /^(\d{1,3}):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(trimmed);
  if (msOnly) {
    const minutes = Number(msOnly[1]);
    const seconds = Number(msOnly[2]);
    const ms = msOnly[3] ? Number(msOnly[3].padEnd(3, "0")) : 0;
    return (minutes * 60 + seconds) * 1000 + ms;
  }

  return null;
}

function formatParts(ms: number): { hh: string; mm: string; ss: string; mmm: string; hours: number } {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0;
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1_000);
  const millis = safe % 1_000;
  return {
    hours,
    hh: String(hours).padStart(2, "0"),
    mm: String(minutes).padStart(2, "0"),
    ss: String(seconds).padStart(2, "0"),
    mmm: String(millis).padStart(3, "0"),
  };
}

export function formatSrtTimestamp(ms: number): string {
  const { hh, mm, ss, mmm } = formatParts(ms);
  return `${hh}:${mm}:${ss},${mmm}`;
}

export function formatVttTimestamp(ms: number): string {
  const { hh, mm, ss, mmm } = formatParts(ms);
  return `${hh}:${mm}:${ss}.${mmm}`;
}

export function formatCompactTimestamp(ms: number): string {
  const { hours, hh, mm, ss, mmm } = formatParts(ms);
  return hours > 0 ? `${hh}:${mm}:${ss}.${mmm}` : `${mm}:${ss}.${mmm}`;
}

export function detectSubtitleFormat(raw: string, filename?: string): SubtitleFormat {
  if (filename && /\.vtt$/i.test(filename.trim())) return "vtt";
  const normalized = stripBomAndNormalize(raw).trimStart();
  if (/^WEBVTT(?:[ \t\n]|$)/i.test(normalized)) return "vtt";
  if (filename && /\.srt$/i.test(filename.trim())) return "srt";
  // Check first timing line separator if header was omitted
  const timingMatch = /-->\s*\d{1,3}:\d{2}(?::\d{2})?([.,])\d{1,3}/.exec(normalized);
  if (timingMatch?.[1] === ".") return "vtt";
  return "srt";
}

function parseTimingLine(line: string): { startMs: number; endMs: number } | null {
  const arrowIndex = line.indexOf("-->");
  if (arrowIndex === -1) return null;
  const left = line.slice(0, arrowIndex).trim();
  const rightRaw = line.slice(arrowIndex + 3).trim();
  // End timestamp may be followed by WebVTT cue settings or SRT coordinates (e.g. X1:0)
  const rightToken = rightRaw.split(/\s+/)[0] ?? "";
  const startMs = parseSubtitleTimestamp(left);
  const endMs = parseSubtitleTimestamp(rightToken);
  if (startMs === null || endMs === null) return null;
  return { startMs, endMs };
}

function splitBlocks(normalized: string): string[][] {
  const lines = normalized.split("\n");
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") {
      if (current.length > 0) {
        blocks.push(current);
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    blocks.push(current);
  }
  return blocks;
}

export function parseSrt(raw: string): ParsedSubtitles {
  const normalized = stripBomAndNormalize(raw);
  const blocks = splitBlocks(normalized);
  const cues: SubtitleCue[] = [];
  const warnings: string[] = [];

  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex];
    let timingIdx = -1;
    for (let i = 0; i < Math.min(block.length, 2); i += 1) {
      if (block[i].includes("-->")) {
        timingIdx = i;
        break;
      }
    }
    if (timingIdx === -1) {
      warnings.push(`Skipped block ${blockIndex + 1}: missing timing line.`);
      continue;
    }

    const timing = parseTimingLine(block[timingIdx]);
    if (!timing) {
      warnings.push(`Skipped block ${blockIndex + 1}: invalid timestamp format.`);
      continue;
    }

    const text = block.slice(timingIdx + 1).join("\n");
    const identifierLine = timingIdx === 1 ? block[0].trim() : undefined;
    const identifier = identifierLine && !/^\d+$/.test(identifierLine) ? identifierLine : undefined;

    if (timing.endMs <= timing.startMs) {
      warnings.push(`Cue ${cues.length + 1}: end timestamp is not after start timestamp.`);
    }

    cues.push({
      id: `cue_${cues.length + 1}`,
      startMs: timing.startMs,
      endMs: timing.endMs,
      text,
      ...(identifier ? { identifier } : {}),
    });
  }

  return { format: "srt", cues, warnings };
}

export function parseVtt(raw: string): ParsedSubtitles {
  const normalized = stripBomAndNormalize(raw);
  const blocks = splitBlocks(normalized);
  const cues: SubtitleCue[] = [];
  const warnings: string[] = [];

  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex];
    const firstLine = block[0].trim();

    if (blockIndex === 0 && /^WEBVTT(?:[ \t]|$)/i.test(firstLine)) {
      continue;
    }
    if (/^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/i.test(firstLine)) {
      continue;
    }

    let timingIdx = -1;
    for (let i = 0; i < Math.min(block.length, 2); i += 1) {
      if (block[i].includes("-->")) {
        timingIdx = i;
        break;
      }
    }

    if (timingIdx === -1) {
      warnings.push(`Skipped block ${blockIndex + 1}: missing timing line.`);
      continue;
    }

    const timing = parseTimingLine(block[timingIdx]);
    if (!timing) {
      warnings.push(`Skipped block ${blockIndex + 1}: invalid timestamp format.`);
      continue;
    }

    const identifier = timingIdx === 1 ? block[0].trim() || undefined : undefined;
    const text = block.slice(timingIdx + 1).join("\n");

    if (timing.endMs <= timing.startMs) {
      warnings.push(`Cue ${cues.length + 1}: end timestamp is not after start timestamp.`);
    }

    cues.push({
      id: `cue_${cues.length + 1}`,
      startMs: timing.startMs,
      endMs: timing.endMs,
      text,
      ...(identifier ? { identifier } : {}),
    });
  }

  return { format: "vtt", cues, warnings };
}

export function parseSubtitles(raw: string, filename?: string): ParsedSubtitles {
  const format = detectSubtitleFormat(raw, filename);
  return format === "vtt" ? parseVtt(raw) : parseSrt(raw);
}

export function serializeSrt(cues: readonly SubtitleCue[]): string {
  if (cues.length === 0) return "";
  return (
    cues
      .map((cue, index) => {
        const start = formatSrtTimestamp(cue.startMs);
        const end = formatSrtTimestamp(cue.endMs);
        const body = cue.text.replace(/\r\n?/g, "\n");
        return `${index + 1}\n${start} --> ${end}\n${body}`;
      })
      .join("\n\n") + "\n"
  );
}

export function serializeVtt(cues: readonly SubtitleCue[]): string {
  if (cues.length === 0) return "WEBVTT\n";
  const body = cues
    .map((cue) => {
      const start = formatVttTimestamp(cue.startMs);
      const end = formatVttTimestamp(cue.endMs);
      const text = cue.text.replace(/\r\n?/g, "\n");
      const header = cue.identifier ? `${cue.identifier}\n` : "";
      return `${header}${start} --> ${end}\n${text}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

export function serializeTranscript(
  cues: readonly SubtitleCue[],
  options?: { readonly includeTimestamps?: boolean },
): string {
  const includeTimestamps = options?.includeTimestamps ?? false;
  if (cues.length === 0) return "";
  const lines = cues
    .map((cue) => {
      const clean = cue.text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ");
      if (!clean) return "";
      if (!includeTimestamps) return clean;
      return `[${formatCompactTimestamp(cue.startMs)}] ${clean}`;
    })
    .filter(Boolean);
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

export function analyzeCueQa(
  cue: SubtitleCue,
  prevCue?: SubtitleCue | null,
  nextCue?: SubtitleCue | null,
): CueQaReport {
  const durationMs = Math.max(0, cue.endMs - cue.startMs);
  const normalizedText = cue.text.replace(/\r\n?/g, "\n");
  const trimmed = normalizedText.trim();
  const lines = trimmed.length === 0 ? [] : normalizedText.split("\n");
  const lineCount = lines.length;
  const maxLineLength = lines.reduce((max, line) => Math.max(max, line.length), 0);
  const charCount = normalizedText.replace(/\n/g, "").length;
  const cps =
    durationMs > 0
      ? Number((charCount / (durationMs / 1000)).toFixed(1))
      : charCount > 0
        ? Number.POSITIVE_INFINITY
        : 0;
  const overlapsPrev = Boolean(prevCue && cue.startMs < prevCue.endMs);
  const overlapsNext = Boolean(nextCue && cue.endMs > nextCue.startMs);

  const warnings: CueQaWarning[] = [];

  if (cue.endMs <= cue.startMs) {
    warnings.push({
      code: "invalid-range",
      severity: "error",
      shortLabel: "Bad time",
      message: "End time must be later than start time.",
    });
  }

  if (trimmed.length === 0) {
    warnings.push({
      code: "empty-text",
      severity: "warn",
      shortLabel: "Empty",
      message: "Caption text is empty.",
    });
  }

  if (Number.isFinite(cps) && cps > QA_THRESHOLDS.maxCps) {
    warnings.push({
      code: "high-cps",
      severity: "warn",
      shortLabel: `${Math.round(cps)} CPS`,
      message: `${cps} characters/sec — faster than the comfortable ${QA_THRESHOLDS.maxCps} CPS reading limit.`,
    });
  }

  if (maxLineLength > QA_THRESHOLDS.maxLineLength) {
    warnings.push({
      code: "long-line",
      severity: "warn",
      shortLabel: `${maxLineLength} ch`,
      message: `Longest line has ${maxLineLength} characters — keep lines at ${QA_THRESHOLDS.maxLineLength} characters or fewer.`,
    });
  }

  if (lineCount > QA_THRESHOLDS.maxLines) {
    warnings.push({
      code: "too-many-lines",
      severity: "warn",
      shortLabel: `${lineCount} lines`,
      message: `${lineCount} lines — keep captions to ${QA_THRESHOLDS.maxLines} lines so they do not cover the video.`,
    });
  }

  if (durationMs > 0 && durationMs < QA_THRESHOLDS.minDurationMs) {
    warnings.push({
      code: "too-short",
      severity: "warn",
      shortLabel: `${(durationMs / 1000).toFixed(2)}s`,
      message: "Shorter than 0.5 seconds — viewers may miss this caption.",
    });
  } else if (durationMs > QA_THRESHOLDS.maxDurationMs) {
    warnings.push({
      code: "too-long",
      severity: "warn",
      shortLabel: `${(durationMs / 1000).toFixed(1)}s`,
      message: "Longer than 7 seconds — consider splitting into two shorter captions.",
    });
  }

  if (overlapsPrev) {
    warnings.push({
      code: "overlap-prev",
      severity: "error",
      shortLabel: "Overlap",
      message: "Starts before the previous caption finishes.",
    });
  }

  if (overlapsNext) {
    warnings.push({
      code: "overlap-next",
      severity: "error",
      shortLabel: "Overlap",
      message: "Ends after the next caption starts.",
    });
  }

  return {
    cps,
    charCount,
    maxLineLength,
    lineCount,
    durationMs,
    overlapsPrev,
    overlapsNext,
    warnings,
  };
}

export function summarizeQa(cues: readonly SubtitleCue[]): SubtitleQaSummary {
  const reports = new Map<string, CueQaReport>();
  let totalWarnings = 0;
  let cuesWithWarnings = 0;
  let maxCps = 0;
  let overlapCount = 0;

  for (let i = 0; i < cues.length; i += 1) {
    const report = analyzeCueQa(cues[i], i > 0 ? cues[i - 1] : null, i + 1 < cues.length ? cues[i + 1] : null);
    reports.set(cues[i].id, report);
    totalWarnings += report.warnings.length;
    if (report.warnings.length > 0) cuesWithWarnings += 1;
    if (Number.isFinite(report.cps) && report.cps > maxCps) maxCps = report.cps;
    if (report.overlapsNext) overlapCount += 1;
  }

  return {
    totalWarnings,
    cuesWithWarnings,
    maxCps,
    overlapCount,
    reports,
  };
}

export function sortCues(cues: readonly SubtitleCue[]): SubtitleCue[] {
  return [...cues].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

/** Shifts all cues by `offsetMs` (positive or negative), clamping timestamps >= 0. */
export function shiftCues(cues: readonly SubtitleCue[], offsetMs: number): SubtitleCue[] {
  const delta = Number.isFinite(offsetMs) ? Math.round(offsetMs) : 0;
  if (delta === 0) return cues.map((cue) => ({ ...cue }));
  return cues.map((cue) => {
    const startMs = Math.max(0, Math.round(cue.startMs + delta));
    const endMs = Math.max(startMs, Math.round(cue.endMs + delta));
    return { ...cue, startMs, endMs };
  });
}

/**
 * Linearly stretches and shifts cues so the first cue's start moves to `firstActualMs`
 * and the last cue's start moves to `lastActualMs` (compensates for FPS drift like 23.976 vs 25fps).
 */
export function twoPointResync(
  cues: readonly SubtitleCue[],
  firstActualMs: number,
  lastActualMs: number,
): SubtitleCue[] {
  if (cues.length === 0) return [];
  const targetFirst = Math.max(0, Math.round(firstActualMs));
  const targetLast = Math.max(0, Math.round(lastActualMs));
  const origFirst = cues[0].startMs;
  const origLast = cues[cues.length - 1].startMs;

  if (cues.length === 1 || origLast <= origFirst || targetLast <= targetFirst) {
    return shiftCues(cues, targetFirst - origFirst);
  }

  const scale = (targetLast - targetFirst) / (origLast - origFirst);
  const mapTime = (t: number) => Math.max(0, Math.round(targetFirst + (t - origFirst) * scale));

  return cues.map((cue) => {
    const startMs = mapTime(cue.startMs);
    const mappedEnd = mapTime(cue.endMs);
    const minEnd = cue.endMs > cue.startMs ? startMs + 100 : startMs;
    return {
      ...cue,
      startMs,
      endMs: Math.max(minEnd, mappedEnd),
    };
  });
}

/**
 * Resolves overlapping timestamps across sorted cues while preserving a minimum gap (`minGapMs`).
 */
export function fixOverlaps(cues: readonly SubtitleCue[], minGapMs = 40): SubtitleCue[] {
  if (cues.length <= 1) return cues.map((cue) => ({ ...cue }));
  const gap = Math.max(0, Math.round(minGapMs));
  const sorted = sortCues(cues).map((cue) => ({ ...cue }));

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const prev = sorted[i];
    const next = sorted[i + 1];
    const targetPrevEnd = next.startMs - gap;
    if (prev.endMs > targetPrevEnd) {
      const prevMinEnd = prev.startMs + Math.min(200, Math.max(50, prev.endMs - prev.startMs));
      if (targetPrevEnd >= prevMinEnd) {
        sorted[i] = { ...prev, endMs: targetPrevEnd };
      } else {
        // Previous cue would collapse below minimum readable span — trim prev modestly and nudge next forward.
        const clampedPrevEnd = Math.max(prev.startMs + 50, Math.min(prev.endMs, prevMinEnd));
        const nextDuration = Math.max(100, next.endMs - next.startMs);
        const nudgedNextStart = clampedPrevEnd + gap;
        sorted[i] = { ...prev, endMs: clampedPrevEnd };
        sorted[i + 1] = {
          ...next,
          startMs: nudgedNextStart,
          endMs: Math.max(next.endMs, nudgedNextStart + nextDuration),
        };
      }
    }
  }

  return sorted;
}

/**
 * Splits a cue at `splitMs`, proportionally dividing its text near the closest word boundary.
 */
export function splitCueAt(cues: readonly SubtitleCue[], id: string, splitMs: number): SubtitleCue[] {
  const index = cues.findIndex((cue) => cue.id === id);
  if (index === -1) return cues.map((cue) => ({ ...cue }));

  const target = cues[index];
  const roundedSplit = Math.round(splitMs);
  if (roundedSplit <= target.startMs || roundedSplit >= target.endMs) {
    return cues.map((cue) => ({ ...cue }));
  }

  const ratio = (roundedSplit - target.startMs) / (target.endMs - target.startMs);
  const words = target.text.replace(/\r\n?/g, "\n").trim().split(/\s+/).filter(Boolean);

  let firstText = target.text;
  let secondText = "";

  if (words.length >= 2) {
    const totalChars = words.reduce((sum, word) => sum + word.length + 1, -1);
    const targetCharPos = totalChars * ratio;
    let bestSplitWord = 1;
    let bestDist = Number.POSITIVE_INFINITY;
    let running = 0;

    for (let i = 1; i < words.length; i += 1) {
      running += words[i - 1].length + (i > 1 ? 1 : 0);
      const dist = Math.abs(running - targetCharPos);
      if (dist < bestDist) {
        bestDist = dist;
        bestSplitWord = i;
      }
    }
    firstText = words.slice(0, bestSplitWord).join(" ");
    secondText = words.slice(bestSplitWord).join(" ");
  }

  const firstCue: SubtitleCue = {
    ...target,
    endMs: roundedSplit,
    text: firstText,
  };
  const secondCue: SubtitleCue = {
    id: createCueId("cue"),
    startMs: roundedSplit,
    endMs: target.endMs,
    text: secondText,
  };

  return [...cues.slice(0, index), firstCue, secondCue, ...cues.slice(index + 1)];
}

/** Merges the cue with the given `id` with the immediately following cue. */
export function mergeCueWithNext(cues: readonly SubtitleCue[], id: string): SubtitleCue[] {
  const index = cues.findIndex((cue) => cue.id === id);
  if (index === -1 || index >= cues.length - 1) {
    return cues.map((cue) => ({ ...cue }));
  }
  const current = cues[index];
  const next = cues[index + 1];
  const mergedText = [current.text.trim(), next.text.trim()].filter(Boolean).join("\n");
  const merged: SubtitleCue = {
    ...current,
    startMs: Math.min(current.startMs, next.startMs),
    endMs: Math.max(current.endMs, next.endMs),
    text: mergedText,
  };
  return [...cues.slice(0, index), merged, ...cues.slice(index + 2)];
}

/**
 * Wraps caption text into lines of at most `maxChars` characters,
 * balancing two-line splits cleanly for readability.
 */
export function autoWrapCueText(text: string, maxChars = QA_THRESHOLDS.maxLineLength): string {
  const limit = Math.max(8, Math.floor(maxChars));
  const words = text.replace(/\r\n?/g, "\n").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";

  const joined = words.join(" ");
  if (joined.length <= limit) return joined;

  // Try a balanced 2-line split first when text can fit cleanly across 2 lines.
  if (joined.length <= limit * 2) {
    let bestIndex = -1;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let i = 1; i < words.length; i += 1) {
      const line1 = words.slice(0, i).join(" ");
      const line2 = words.slice(i).join(" ");
      if (line1.length <= limit && line2.length <= limit) {
        const diff = Math.abs(line1.length - line2.length);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIndex = i;
        }
      }
    }
    if (bestIndex !== -1) {
      return `${words.slice(0, bestIndex).join(" ")}\n${words.slice(bestIndex).join(" ")}`;
    }
  }

  // Fallback greedy line wrap for longer captions.
  const lines: string[] = [];
  let currentLine = "";
  for (const word of words) {
    if (!currentLine) {
      currentLine = word;
    } else if (currentLine.length + 1 + word.length <= limit) {
      currentLine = `${currentLine} ${word}`;
    } else {
      lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines.join("\n");
}

/** Returns the active cue at `timeMs` (`startMs <= timeMs < endMs`), or `null`. */
export function findActiveCue(cues: readonly SubtitleCue[], timeMs: number): SubtitleCue | null {
  if (!Number.isFinite(timeMs) || cues.length === 0) return null;
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    if (timeMs >= cue.startMs && timeMs < cue.endMs) {
      return cue;
    }
  }
  return null;
}

/**
 * Finds the next non-overlapping time slot at or after `anchorMs`,
 * fitting into open gaps before subsequent cues or advancing past colliding cues.
 */
export function findNextCueSlot(
  cues: readonly SubtitleCue[],
  options: {
    readonly anchorMs: number;
    readonly defaultDurationMs?: number;
    readonly minDurationMs?: number;
    readonly gapMs?: number;
    readonly maxDurationMs?: number;
  },
): { readonly startMs: number; readonly endMs: number } {
  const defaultDurationMs = Math.max(1, Math.round(options.defaultDurationMs ?? 2500));
  const minDurationMs = Math.max(1, Math.round(options.minDurationMs ?? 200));
  const gapMs = Math.max(0, Math.round(options.gapMs ?? 100));
  const sorted = sortCues(cues);

  let cursor = Number.isFinite(options.anchorMs) ? Math.max(0, Math.round(options.anchorMs)) : 0;

  for (const cue of sorted) {
    if (cue.endMs <= cursor) continue;

    if ((cursor >= cue.startMs && cursor < cue.endMs) || cue.startMs - cursor < minDurationMs + gapMs) {
      cursor = Math.max(cursor, cue.endMs + gapMs);
    } else {
      const endMs = Math.min(cursor + defaultDurationMs, cue.startMs - gapMs);
      return {
        startMs: cursor,
        endMs: Math.max(cursor + minDurationMs, endMs),
      };
    }
  }

  let endMs = cursor + defaultDurationMs;
  if (
    options.maxDurationMs !== undefined &&
    Number.isFinite(options.maxDurationMs) &&
    options.maxDurationMs > cursor + minDurationMs
  ) {
    endMs = Math.min(endMs, Math.round(options.maxDurationMs));
  }

  return {
    startMs: cursor,
    endMs: Math.max(cursor + minDurationMs, endMs),
  };
}

/** Computes total timeline span in milliseconds across cues. */
export function getCuesSpanMs(cues: readonly SubtitleCue[]): number {
  let maxEnd = 0;
  for (const cue of cues) {
    if (cue.endMs > maxEnd) maxEnd = cue.endMs;
  }
  return maxEnd;
}

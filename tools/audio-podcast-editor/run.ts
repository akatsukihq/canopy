import { runFfmpegJob } from "../../lib/tool-framework/media/ffmpeg.ts";
import { createOutputFilename } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import {
  AUDIO_FORMATS,
  LOUDNESS_PRESETS,
  buildAudioFilterGraph,
  buildFfmpegArgs,
  clampFadeSeconds,
  clampSpeed,
  computeEditSummary,
  formatShortDuration,
  parseEditPlan,
  resolveBitrate,
  resolveFormat,
  resolveLoudnessPreset,
} from "./audioPlan.ts";

export type AudioPodcastEditorSettings = {
  readonly format: string;
  readonly bitrate: string;
  readonly fadeInSec: number;
  readonly fadeOutSec: number;
  readonly speed: number;
  readonly loudness: string;
};

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "application/ogg": "ogg",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/webm": "webm",
  "video/webm": "webm",
};

function resolveInputExt(name: string, mime: string): string {
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    const ext = name
      .slice(dot + 1)
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
    if (ext) return ext;
  }
  return MIME_TO_EXT[mime.trim().toLowerCase()] ?? "mp3";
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

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function safeErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message && !/ffmpeg|wasm|webassembly|webaudio/i.test(error.message)) {
    return error.message;
  }
  return fallback;
}

export const run: ToolRun<AudioPodcastEditorSettings> = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose an audio file or load the sample clip to edit.", undefined, {
      messageRef: { key: "errors.no-files" },
    });
  }

  const plan = parseEditPlan(ctx.input.text);
  const formatKey = resolveFormat(ctx.settings.format);
  const format = AUDIO_FORMATS[formatKey];
  const bitrate = resolveBitrate(ctx.settings.bitrate);
  const fadeInSec = clampFadeSeconds(ctx.settings.fadeInSec);
  const fadeOutSec = clampFadeSeconds(ctx.settings.fadeOutSec);
  const speed = clampSpeed(ctx.settings.speed);
  const loudness = resolveLoudnessPreset(ctx.settings.loudness);

  const summary = computeEditSummary(plan.durationSec, plan.cuts, speed);
  if (plan.durationSec > 0 && summary.keptSegments.length === 0) {
    throw new ToolError(
      "nothing-left",
      "Every section of this recording is marked for removal.",
      "Disable or remove at least one cut region so some audio remains to export.",
      {
        messageRef: { key: "errors.nothing-left" },
        recoveryMessage: { key: "recovery.nothing-left" },
      },
    );
  }

  const exportOptions = {
    durationSec: plan.durationSec,
    cuts: plan.cuts,
    fadeInSec,
    fadeOutSec,
    speed,
    loudness,
    format: formatKey,
    bitrate,
  };

  // Pre-validate filter graph before reading bytes / loading engine.
  const graph = buildAudioFilterGraph(exportOptions);

  ctx.signal.throwIfAborted();
  ctx.progress({ completed: 0, total: 100, stage: "Reading audio file…" });
  const inputBytes = new Uint8Array(await file.source.arrayBuffer());
  ctx.signal.throwIfAborted();

  let bytes: Uint8Array;
  try {
    bytes = await runFfmpegJob({
      inputBytes,
      inputExt: resolveInputExt(file.name, file.mime),
      outputExt: format.ext,
      args: (inputPath, outputPath) => buildFfmpegArgs(inputPath, outputPath, exportOptions),
      onStatus: (stage) => {
        ctx.progress({ completed: 0, total: 100, stage });
      },
      onProgress: (ratio) => {
        const percent = Math.max(1, Math.min(99, Math.round(ratio * 100)));
        ctx.progress({
          completed: percent,
          total: 100,
          stage:
            loudness !== "off"
              ? `Balancing loudness & exporting ${format.label}…`
              : graph.normalizedCuts.length > 0
                ? `Splicing cuts & exporting ${format.label}…`
                : `Exporting edited ${format.label}…`,
        });
      },
      signal: ctx.signal,
    });
  } catch (error: unknown) {
    if (error instanceof ToolError || isAbortError(error)) throw error;
    throw new ToolError(
      "processing-failed",
      safeErrorMessage(error, "Could not export this audio file."),
      "Check that the file is a valid MP3, WAV, M4A, AAC, OGG, FLAC, or WebM recording and try again.",
      { recoveryMessage: { key: "recovery.processing-failed" } },
    );
  }

  ctx.signal.throwIfAborted();
  ctx.progress({ completed: 100, total: 100, stage: "Finalizing audio file…" });

  const filename = createOutputFilename(file.name, format.ext, "edited");
  const artifact = await ctx.writeArtifact({
    name: filename,
    mime: format.mime,
    source: bytes,
  });

  const stats: { label: string; value: string }[] = [
    {
      label: "Output format",
      value: format.lossless ? `${format.label} (Lossless)` : `${format.label} · ${bitrate.replace("k", "")} kbps`,
    },
  ];
  if (summary.originalSec > 0) {
    stats.push({ label: "Final duration", value: formatShortDuration(summary.finalSec) });
    if (summary.removedSec >= 0.05) {
      stats.push({
        label: "Removed",
        value: `${formatShortDuration(summary.removedSec)} (${summary.cutCount} cut${summary.cutCount === 1 ? "" : "s"})`,
      });
    }
  }
  if (Math.abs(speed - 1) >= 0.01) {
    stats.push({ label: "Speed", value: `${speed.toFixed(2).replace(/\.?0+$/, "")}x` });
  }
  if (loudness !== "off") {
    stats.push({ label: "Loudness", value: LOUDNESS_PRESETS[loudness].label });
  }
  stats.push({ label: "Output size", value: formatBytes(bytes.byteLength) });

  return {
    render: "files",
    files: [artifact],
    inputBytes: file.size,
    outputBytes: bytes.byteLength,
    stats,
  };
};

export default run;

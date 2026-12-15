import { createOutputFilename } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun, type ToolRunFile } from "../../lib/tool-framework/run.ts";
import { burnInSubtitlesMp4, muxSoftSubtitlesMp4 } from "./burnIn.ts";
import {
  DEFAULT_CAPTION_STYLE,
  formatCompactTimestamp,
  getCuesSpanMs,
  parseSubtitles,
  serializeSrt,
  serializeTranscript,
  serializeVtt,
  summarizeQa,
  type CaptionStyle,
  type CaptionVerticalPosition,
} from "./subtitles.ts";

export type SubtitleExportMode = "srt" | "vtt" | "txt" | "soft-mp4" | "burn-mp4";

export type SubtitleRunSettings = {
  readonly exportMode?: string;
  readonly fontSize?: number;
  readonly textColor?: string;
  readonly backgroundColor?: string;
  readonly backgroundOpacity?: number;
  readonly outline?: boolean;
  readonly shadow?: boolean;
  readonly position?: string;
  readonly marginPx?: number;
  readonly videoWidth?: number;
  readonly videoHeight?: number;
};

const SUBTITLE_EXT_RE = /\.(srt|vtt)$/i;
const VIDEO_EXT_RE = /\.(mp4|m4v|webm|mov)$/i;

function isSubtitleFile(file: ToolRunFile): boolean {
  return (
    SUBTITLE_EXT_RE.test(file.name) ||
    file.mime === "text/vtt" ||
    file.mime === "application/x-subrip" ||
    file.mime === "text/srt"
  );
}

function isVideoFile(file: ToolRunFile): boolean {
  return file.mime.startsWith("video/") || VIDEO_EXT_RE.test(file.name);
}

function resolveVideoExt(file: ToolRunFile): string {
  const dot = file.name.lastIndexOf(".");
  if (dot > 0 && dot < file.name.length - 1) {
    const ext = file.name
      .slice(dot + 1)
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
    if (ext) return ext;
  }
  if (file.mime === "video/webm") return "webm";
  if (file.mime === "video/quicktime") return "mov";
  return "mp4";
}

function resolveExportMode(raw: string | undefined): SubtitleExportMode {
  if (raw === "vtt" || raw === "txt" || raw === "soft-mp4" || raw === "burn-mp4") {
    return raw;
  }
  return "srt";
}

function resolveStyle(settings: SubtitleRunSettings): CaptionStyle {
  const pos: CaptionVerticalPosition =
    settings.position === "top" || settings.position === "center" ? settings.position : "bottom";
  return {
    fontSize:
      typeof settings.fontSize === "number" && Number.isFinite(settings.fontSize)
        ? Math.max(14, Math.min(72, settings.fontSize))
        : DEFAULT_CAPTION_STYLE.fontSize,
    textColor:
      typeof settings.textColor === "string" && settings.textColor.trim()
        ? settings.textColor.trim()
        : DEFAULT_CAPTION_STYLE.textColor,
    backgroundColor:
      typeof settings.backgroundColor === "string" && settings.backgroundColor.trim()
        ? settings.backgroundColor.trim()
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
        ? Math.max(8, Math.min(200, settings.marginPx))
        : DEFAULT_CAPTION_STYLE.marginPx,
  };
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
  if (error instanceof Error && error.message && !/ffmpeg|wasm|webassembly/i.test(error.message)) {
    return error.message;
  }
  return fallback;
}

export const run: ToolRun<SubtitleRunSettings> = async (ctx): Promise<ToolResult> => {
  const mode = resolveExportMode(ctx.settings.exportMode);
  const subtitleFile = ctx.input.files.find(isSubtitleFile);
  const videoFile = ctx.input.files.find(isVideoFile);

  let rawSubtitles = ctx.input.text.trim();
  let sourceLabel = videoFile?.name ?? subtitleFile?.name ?? "captions";

  if (!rawSubtitles && subtitleFile) {
    ctx.signal.throwIfAborted();
    rawSubtitles = await subtitleFile.source.text();
  }

  const parsed = parseSubtitles(rawSubtitles, subtitleFile?.name);
  const cues = parsed.cues;

  if (cues.length === 0) {
    throw new ToolError(
      "no-cues",
      "Add or import at least one subtitle cue before exporting.",
      "Upload an .srt or .vtt file, load the sample captions, or add a cue on the timeline.",
      {
        messageRef: { key: "errors.no-cues" },
        recoveryMessage: { key: "recovery.no-cues" },
      },
    );
  }

  const qa = summarizeQa(cues);
  const spanMs = getCuesSpanMs(cues);
  const qaLabel =
    qa.totalWarnings === 0 ? "0 issues" : `${qa.totalWarnings} warning${qa.totalWarnings === 1 ? "" : "s"}`;

  if (mode === "srt" || mode === "vtt" || mode === "txt") {
    const content =
      mode === "srt" ? serializeSrt(cues) : mode === "vtt" ? serializeVtt(cues) : serializeTranscript(cues);
    const mime =
      mode === "srt"
        ? "application/x-subrip;charset=utf-8"
        : mode === "vtt"
          ? "text/vtt;charset=utf-8"
          : "text/plain;charset=utf-8";
    const filename = createOutputFilename(sourceLabel, mode, mode === "txt" ? "transcript" : "captions");
    const bytes = new TextEncoder().encode(content);
    const artifact = await ctx.writeArtifact({
      name: filename,
      mime,
      source: bytes,
    });

    return {
      render: "files",
      files: [artifact],
      inputBytes: subtitleFile?.size ?? bytes.byteLength,
      outputBytes: bytes.byteLength,
      stats: [
        { label: "Cues", value: String(cues.length) },
        { label: "Duration", value: formatCompactTimestamp(spanMs) },
        { label: "QA check", value: qaLabel },
        { label: "Output size", value: formatBytes(bytes.byteLength) },
      ],
      verdict: {
        level: qa.totalWarnings > 0 ? "warn" : "ok",
        label:
          qa.totalWarnings > 0
            ? `Exported ${cues.length} cues as .${mode.toUpperCase()} (${qa.totalWarnings} QA warning${qa.totalWarnings === 1 ? "" : "s"}).`
            : `Exported ${cues.length} clean cues as .${mode.toUpperCase()}.`,
      },
    };
  }

  if (!videoFile) {
    throw new ToolError(
      "no-video",
      "Add a video file (.mp4, .webm, or .mov) to export a subtitled MP4.",
      "Upload a video file or export a standalone .SRT, .VTT, or .TXT subtitle file instead.",
      {
        messageRef: { key: "errors.no-video" },
        recoveryMessage: { key: "recovery.no-video" },
      },
    );
  }

  ctx.signal.throwIfAborted();
  const videoBytes = new Uint8Array(await videoFile.source.arrayBuffer());
  ctx.signal.throwIfAborted();

  const inputExt = resolveVideoExt(videoFile);
  let bytes: Uint8Array;

  try {
    if (mode === "soft-mp4") {
      bytes = await muxSoftSubtitlesMp4({
        videoBytes,
        inputExt,
        cues,
        onStatus: (stage) => ctx.progress({ completed: 0, total: 100, stage }),
        onProgress: (ratio) =>
          ctx.progress({
            completed: Math.round(ratio * 100),
            total: 100,
            stage: "Muxing soft subtitle track",
          }),
        signal: ctx.signal,
      });
    } else {
      const style = resolveStyle(ctx.settings);
      const videoWidth =
        typeof ctx.settings.videoWidth === "number" && ctx.settings.videoWidth > 0 ? ctx.settings.videoWidth : 1280;
      const videoHeight =
        typeof ctx.settings.videoHeight === "number" && ctx.settings.videoHeight > 0 ? ctx.settings.videoHeight : 720;
      bytes = await burnInSubtitlesMp4({
        videoBytes,
        inputExt,
        cues,
        videoWidth,
        videoHeight,
        style,
        onStatus: (stage) => ctx.progress({ completed: 0, total: 100, stage }),
        onProgress: (ratio) =>
          ctx.progress({
            completed: Math.round(ratio * 100),
            total: 100,
            stage: "Burning styled captions into MP4",
          }),
        signal: ctx.signal,
      });
    }
  } catch (error: unknown) {
    if (error instanceof ToolError || isAbortError(error)) throw error;
    throw new ToolError(
      "processing-failed",
      safeErrorMessage(error, "Could not export subtitled MP4 video."),
      mode === "burn-mp4"
        ? "Try Mux Soft-Sub MP4 for a lossless instant export, or check that your video plays cleanly in the monitor."
        : "Try checking your cues for invalid timestamps or exporting a standalone .SRT/.VTT file.",
    );
  }

  ctx.signal.throwIfAborted();

  const filename = createOutputFilename(videoFile.name, "mp4", mode === "burn-mp4" ? "burned-captions" : "subtitled");
  const artifact = await ctx.writeArtifact({
    name: filename,
    mime: "video/mp4",
    source: bytes,
  });

  return {
    render: "files",
    files: [artifact],
    inputBytes: videoFile.size,
    outputBytes: bytes.byteLength,
    stats: [
      { label: "Cues", value: String(cues.length) },
      { label: "Duration", value: formatCompactTimestamp(spanMs) },
      { label: "QA check", value: qaLabel },
      { label: "Output size", value: formatBytes(bytes.byteLength) },
    ],
    verdict: {
      level: qa.totalWarnings > 0 ? "warn" : "ok",
      label:
        mode === "burn-mp4"
          ? `Burned ${cues.length} styled cues into MP4 (${formatBytes(bytes.byteLength)}).`
          : `Muxed ${cues.length} toggleable captions into MP4 (${formatBytes(bytes.byteLength)}).`,
    },
  };
};

export default run;

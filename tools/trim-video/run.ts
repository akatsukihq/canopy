import { formatBytes } from "../../utils/bytes.ts";
import { runFfmpegJob } from "../../lib/tool-framework/media/ffmpeg.ts";
import { createOutputFilename } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { formatSecondsArg, parseTimelineTimestamp } from "../../utils/mediaTimestamp.ts";

type Settings = {
  readonly startTime: string;
  readonly endTime: string;
  readonly mode: string;
};

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

function formatClockTimestamp(seconds: number): string {
  const whole = Math.floor(seconds);
  const fraction = seconds - whole;
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const suffix = fraction >= 0.005 ? fraction.toFixed(2).slice(1).replace(/0+$/, "") : "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}${suffix}` : `${pad(mins)}:${pad(secs)}${suffix}`;
}

function resolveInputExt(name: string, mime: string): string {
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    const ext = name
      .slice(dot + 1)
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
    if (ext) return ext;
  }
  return MIME_TO_EXT[mime.trim().toLowerCase()] ?? "mp4";
}

function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${formatSecondsArg(seconds)}s`;
  }
  return formatClockTimestamp(seconds);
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

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose a video file to trim.", undefined, {
      messageRef: { key: "errors.no-files" },
    });
  }

  const startSeconds = parseTimelineTimestamp(ctx.settings.startTime);
  if (startSeconds === null) {
    throw new ToolError(
      "invalid-start-time",
      "Enter a valid start time in SS, MM:SS, or HH:MM:SS format.",
      "Examples: 5, 00:05, or 01:02:15.",
      {
        messageRef: { key: "errors.invalid-start-time" },
        recoveryMessage: { key: "recovery.invalid-timestamp" },
      },
    );
  }

  const endSeconds = parseTimelineTimestamp(ctx.settings.endTime);
  if (endSeconds === null) {
    throw new ToolError(
      "invalid-end-time",
      "Enter a valid end time in SS, MM:SS, or HH:MM:SS format.",
      "Examples: 15, 00:15, or 01:05:00.",
      {
        messageRef: { key: "errors.invalid-end-time" },
        recoveryMessage: { key: "recovery.invalid-timestamp" },
      },
    );
  }

  if (endSeconds <= startSeconds) {
    throw new ToolError(
      "invalid-range",
      "End time must be after start time.",
      "Increase the end time or lower the start time so the clip has a positive duration.",
      {
        messageRef: { key: "errors.invalid-range" },
        recoveryMessage: { key: "recovery.invalid-range" },
      },
    );
  }

  const durationSeconds = endSeconds - startSeconds;
  const mode = ctx.settings.mode === "accurate" ? "accurate" : "fast";
  const startArg = formatSecondsArg(startSeconds);
  const durationArg = formatSecondsArg(durationSeconds);
  const inputExt = resolveInputExt(file.name, file.mime);

  ctx.signal.throwIfAborted();
  const inputBytes = new Uint8Array(await file.source.arrayBuffer());
  ctx.signal.throwIfAborted();

  let bytes: Uint8Array;
  try {
    bytes = await runFfmpegJob({
      inputBytes,
      inputExt,
      outputExt: "mp4",
      args: (inputPath, outputPath) =>
        mode === "accurate"
          ? [
              "-ss",
              startArg,
              "-i",
              inputPath,
              "-t",
              durationArg,
              "-vf",
              "scale=trunc(iw/2)*2:trunc(ih/2)*2",
              "-c:v",
              "libx264",
              "-preset",
              "veryfast",
              "-crf",
              "20",
              "-pix_fmt",
              "yuv420p",
              "-c:a",
              "aac",
              "-b:a",
              "192k",
              "-movflags",
              "+faststart",
              outputPath,
            ]
          : [
              "-ss",
              startArg,
              "-i",
              inputPath,
              "-t",
              durationArg,
              "-c",
              "copy",
              "-avoid_negative_ts",
              "make_zero",
              "-movflags",
              "+faststart",
              outputPath,
            ],
      onStatus: (stage) => {
        ctx.progress({ completed: 0, total: 100, stage });
      },
      onProgress: (ratio) => {
        ctx.progress({
          completed: Math.round(ratio * 100),
          total: 100,
          stage: mode === "accurate" ? "Re-encoding trimmed clip" : "Trimming video",
        });
      },
      signal: ctx.signal,
    });
  } catch (error: unknown) {
    if (error instanceof ToolError || isAbortError(error)) throw error;
    throw new ToolError(
      "processing-failed",
      safeErrorMessage(error, "Could not trim this video file."),
      mode === "fast"
        ? "Verify the timestamps are within the video length, or switch Trim mode to Frame-accurate (re-encode) for WebM or non-standard clips."
        : "Verify that your start and end timestamps fall within the video length and try again.",
      {
        recoveryMessage: {
          key: mode === "fast" ? "recovery.fast-mode-failed" : "recovery.processing-failed",
        },
      },
    );
  }

  ctx.signal.throwIfAborted();

  const filename = createOutputFilename(file.name, "mp4", "trimmed");
  const artifact = await ctx.writeArtifact({
    name: filename,
    mime: "video/mp4",
    source: bytes,
  });

  return {
    render: "files",
    files: [artifact],
    inputBytes: file.size,
    outputBytes: bytes.byteLength,
    stats: [
      { label: "Range", value: `${formatClockTimestamp(startSeconds)} – ${formatClockTimestamp(endSeconds)}` },
      { label: "Clip duration", value: formatDuration(durationSeconds) },
      { label: "Mode", value: mode === "accurate" ? "Frame-accurate" : "Fast copy" },
      { label: "Output size", value: formatBytes(bytes.byteLength) },
    ],
  };
};

export default run;

import { runFfmpegJob } from "../../lib/tool-framework/media/ffmpeg.ts";
import { createOutputFilename } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { formatSecondsArg, parseMediaTimestamp } from "./timestamp.ts";

type Settings = {
  readonly startTime: string;
  readonly duration: number;
  readonly fps: string;
  readonly width: string;
};

const ALLOWED_FPS = new Set(["10", "12", "15", "20"]);
const ALLOWED_WIDTHS = new Set(["320", "480", "640", "800"]);

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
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
  return MIME_TO_EXT[mime.trim().toLowerCase()] ?? "mp4";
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

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose a video file to convert.", undefined, {
      messageRef: { key: "errors.no-files" },
    });
  }

  const startRaw = ctx.settings.startTime.trim();
  const startSeconds = startRaw === "" ? 0 : parseMediaTimestamp(startRaw);
  if (startSeconds === null) {
    throw new ToolError(
      "invalid-start-time",
      "Enter a valid start time such as 0, 2.5, or 00:05.",
      "Use seconds (for example 5) or MM:SS format (for example 00:05).",
      {
        messageRef: { key: "errors.invalid-start-time" },
        recoveryMessage: { key: "recovery.invalid-start-time" },
      },
    );
  }

  const duration = Number(ctx.settings.duration);
  if (!Number.isFinite(duration) || duration < 1 || duration > 30) {
    throw new ToolError(
      "invalid-duration",
      "Duration must be between 1 and 30 seconds.",
      "Choose a clip duration between 1 and 30 seconds.",
      {
        messageRef: { key: "errors.invalid-duration" },
        recoveryMessage: { key: "recovery.invalid-duration" },
      },
    );
  }

  const fps = ALLOWED_FPS.has(ctx.settings.fps) ? ctx.settings.fps : "12";
  const width = ALLOWED_WIDTHS.has(ctx.settings.width) ? ctx.settings.width : "480";
  const startArg = formatSecondsArg(startSeconds);
  const durationArg = formatSecondsArg(duration);

  ctx.signal.throwIfAborted();
  const inputBytes = new Uint8Array(await file.source.arrayBuffer());
  ctx.signal.throwIfAborted();

  let bytes: Uint8Array;
  try {
    bytes = await runFfmpegJob({
      inputBytes,
      inputExt: resolveInputExt(file.name, file.mime),
      outputExt: "gif",
      args: (inputPath, outputPath) => [
        "-ss",
        startArg,
        "-t",
        durationArg,
        "-i",
        inputPath,
        "-vf",
        `fps=${fps},scale=${width}:-2:flags=lanczos,format=rgba,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5`,
        "-loop",
        "0",
        outputPath,
      ],
      onStatus: (stage) => {
        ctx.progress({ completed: 0, total: 100, stage });
      },
      onProgress: (ratio) => {
        ctx.progress({
          completed: Math.round(ratio * 100),
          total: 100,
          stage: "Generating animated GIF",
        });
      },
      signal: ctx.signal,
    });
  } catch (error: unknown) {
    if (error instanceof ToolError || isAbortError(error)) throw error;
    throw new ToolError(
      "processing-failed",
      safeErrorMessage(error, "Could not convert this video clip to a GIF."),
      "Check that your start time falls within the video length and try again.",
      { recoveryMessage: { key: "recovery.processing-failed" } },
    );
  }

  ctx.signal.throwIfAborted();

  const filename = createOutputFilename(file.name, "gif");
  const artifact = await ctx.writeArtifact({
    name: filename,
    mime: "image/gif",
    source: bytes,
  });

  return {
    render: "files",
    files: [artifact],
    inputBytes: file.size,
    outputBytes: bytes.byteLength,
    stats: [
      { label: "Start time", value: startRaw || "0" },
      { label: "Duration", value: `${durationArg}s` },
      { label: "Frame rate", value: `${fps} fps` },
      { label: "Width", value: `${width} px` },
      { label: "GIF size", value: formatBytes(bytes.byteLength) },
    ],
  };
};

export default run;

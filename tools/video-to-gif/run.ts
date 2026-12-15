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

type CapturedFrames = {
  readonly rawRgb24: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly effectiveDuration: number;
  readonly frameCount: number;
};

const ALLOWED_FPS = new Set(["10", "12", "15", "20"]);
const ALLOWED_WIDTHS = new Set(["320", "480", "640", "800"]);
const MAX_FAST_PATH_RAW_BYTES = 96 * 1024 * 1024; // 96 MiB
const VIDEO_LOAD_TIMEOUT_MS = 5_000;
const VIDEO_SEEK_TIMEOUT_MS = 2_500;

const PALETTE_FILTER =
  "split[s0][s1];[s0]palettegen=reserve_transparent=0:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5";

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

function createAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error && signal.reason.name === "AbortError") {
    return signal.reason;
  }
  const error = new Error("Video conversion was cancelled.");
  error.name = "AbortError";
  return error;
}

function safeErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message && !/ffmpeg|wasm|webassembly/i.test(error.message)) {
    return error.message;
  }
  return fallback;
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  eventName: "loadeddata" | "seeked",
  timeoutMs: number,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(createAbortError(signal));
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(eventName, onSuccess);
      video.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
    };

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };

    const onSuccess = () => finish();
    const onError = () => finish(new Error("Browser video decoder could not read this file."));
    const onAbort = () => finish(createAbortError(signal));
    const timer = setTimeout(() => finish(new Error(`Video ${eventName} timed out.`)), timeoutMs);

    video.addEventListener(eventName, onSuccess, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Tier-1 Fast Path: decodes and downscales frames via the browser's hardware
 * `<video>` decoder + `<canvas>` into a compact `rgb24` buffer so the local
 * media engine only runs palette optimization (typically <0.5s instead of
 * software-decoding 6MP Retina frames).
 *
 * Returns `null` when hardware decode is unavailable or exceeds the memory
 * budget, allowing seamless fallback to the pure software path.
 */
async function captureHardwareFrames(options: {
  source: File;
  startSeconds: number;
  duration: number;
  fps: number;
  requestedWidth: number;
  signal: AbortSignal;
  onProgress: (completed: number, stage: string) => void;
}): Promise<CapturedFrames | null> {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return null;
  }

  const videoUrl = URL.createObjectURL(options.source);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;

  let canvas: HTMLCanvasElement | null = null;

  try {
    const loadPromise = waitForVideoEvent(video, "loadeddata", VIDEO_LOAD_TIMEOUT_MS, options.signal);
    video.src = videoUrl;
    video.load();
    await loadPromise;

    options.signal.throwIfAborted();

    const videoWidth = video.videoWidth;
    const videoHeight = video.videoHeight;
    const videoDuration = video.duration;
    if (
      !Number.isFinite(videoWidth) ||
      videoWidth <= 0 ||
      !Number.isFinite(videoHeight) ||
      videoHeight <= 0 ||
      !Number.isFinite(videoDuration) ||
      videoDuration <= 0
    ) {
      return null;
    }

    if (options.startSeconds >= videoDuration) {
      throw new ToolError(
        "invalid-start-time",
        "Start time is past the end of this video.",
        "Enter a start time shorter than the video duration.",
        {
          messageRef: { key: "errors.invalid-start-time" },
          recoveryMessage: { key: "recovery.invalid-start-time" },
        },
      );
    }

    const outW = Math.max(2, Math.floor(Math.min(options.requestedWidth, videoWidth) / 2) * 2);
    const outH = Math.max(2, Math.round((videoHeight * outW) / videoWidth / 2) * 2);
    const effectiveDuration = Math.min(options.duration, Math.max(0.1, videoDuration - options.startSeconds));
    const frameCount = Math.max(1, Math.round(effectiveDuration * options.fps));
    const frameByteLength = outW * outH * 3;
    const rawBytesNeeded = frameCount * frameByteLength;

    if (rawBytesNeeded > MAX_FAST_PATH_RAW_BYTES) {
      return null;
    }

    canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx2d = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx2d) {
      return null;
    }
    ctx2d.imageSmoothingEnabled = true;
    ctx2d.imageSmoothingQuality = "high";

    const rawRgb24 = new Uint8Array(rawBytesNeeded);
    const maxSeekTime = Math.max(0, videoDuration - 0.001);

    for (let index = 0; index < frameCount; index += 1) {
      options.signal.throwIfAborted();

      const targetTime = Math.min(Math.max(0, options.startSeconds + index / options.fps), maxSeekTime);
      if (Math.abs(video.currentTime - targetTime) >= 0.0005 || video.readyState < 2) {
        const seekPromise = waitForVideoEvent(video, "seeked", VIDEO_SEEK_TIMEOUT_MS, options.signal);
        video.currentTime = targetTime;
        await seekPromise;
      }

      options.signal.throwIfAborted();
      ctx2d.drawImage(video, 0, 0, outW, outH);
      const rgba = ctx2d.getImageData(0, 0, outW, outH).data;

      let dst = index * frameByteLength;
      for (let src = 0; src < rgba.length; src += 4) {
        rawRgb24[dst++] = rgba[src];
        rawRgb24[dst++] = rgba[src + 1];
        rawRgb24[dst++] = rgba[src + 2];
      }

      options.onProgress(Math.round(((index + 1) / frameCount) * 70), `Capturing frames (${index + 1}/${frameCount})`);
    }

    return {
      rawRgb24,
      width: outW,
      height: outH,
      effectiveDuration,
      frameCount,
    };
  } catch (error: unknown) {
    if (error instanceof ToolError || isAbortError(error)) {
      throw error;
    }
    return null;
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(videoUrl);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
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
  const fpsNum = Number(fps);
  const requestedWidth = Number(width);
  const startArg = formatSecondsArg(startSeconds);
  const durationArg = formatSecondsArg(duration);

  ctx.signal.throwIfAborted();

  let bytes: Uint8Array;
  let outputWidth = requestedWidth;
  let actualDurationArg = durationArg;

  try {
    const captured = await captureHardwareFrames({
      source: file.source,
      startSeconds,
      duration,
      fps: fpsNum,
      requestedWidth,
      signal: ctx.signal,
      onProgress: (completed, stage) => {
        ctx.progress({ completed, total: 100, stage });
      },
    });

    ctx.signal.throwIfAborted();

    if (captured) {
      outputWidth = captured.width;
      actualDurationArg = formatSecondsArg(captured.effectiveDuration);
      bytes = await runFfmpegJob({
        inputBytes: captured.rawRgb24,
        inputExt: "raw",
        outputExt: "gif",
        args: (inputPath, outputPath) => [
          "-f",
          "rawvideo",
          "-pixel_format",
          "rgb24",
          "-video_size",
          `${captured.width}x${captured.height}`,
          "-framerate",
          fps,
          "-i",
          inputPath,
          "-vf",
          PALETTE_FILTER,
          "-loop",
          "0",
          outputPath,
        ],
        onStatus: (stage) => {
          ctx.progress({ completed: 70, total: 100, stage });
        },
        onProgress: (ratio) => {
          ctx.progress({
            completed: 70 + Math.round(ratio * 30),
            total: 100,
            stage: "Optimizing GIF palette",
          });
        },
        signal: ctx.signal,
      });
    } else {
      const inputBytes = new Uint8Array(await file.source.arrayBuffer());
      ctx.signal.throwIfAborted();

      bytes = await runFfmpegJob({
        inputBytes,
        inputExt: resolveInputExt(file.name, file.mime),
        outputExt: "gif",
        args: (inputPath, outputPath) => [
          "-ss",
          startArg,
          "-t",
          durationArg,
          "-flags2",
          "fast",
          "-i",
          inputPath,
          "-an",
          "-sn",
          "-dn",
          "-vf",
          `fps=${fps},scale=${width}:-2:flags=bilinear,${PALETTE_FILTER}`,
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
    }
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
      { label: "Duration", value: `${actualDurationArg}s` },
      { label: "Frame rate", value: `${fps} fps` },
      { label: "Width", value: `${outputWidth} px` },
      { label: "GIF size", value: formatBytes(bytes.byteLength) },
    ],
  };
};

export default run;

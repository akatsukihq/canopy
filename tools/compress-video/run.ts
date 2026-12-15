import { runFfmpegJob } from "../../lib/tool-framework/media/ffmpeg.ts";
import { createOutputFilename } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";

type Settings = {
  readonly quality: string;
  readonly maxWidth: string;
  readonly removeAudio: boolean;
};

const QUALITY_PRESETS = {
  high: { crf: "23", label: "High quality" },
  balanced: { crf: "28", label: "Balanced" },
  small: { crf: "33", label: "Small file" },
} as const;

const ALLOWED_WIDTHS = new Set(["1920", "1280", "854", "640"]);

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

function formatSizeChange(inputBytes: number, outputBytes: number): string {
  if (inputBytes <= 0) return "0%";
  const delta = ((inputBytes - outputBytes) / inputBytes) * 100;
  const rounded = Math.abs(Math.round(delta));
  if (rounded === 0) return "Same size";
  return delta > 0 ? `${rounded}% smaller` : `${rounded}% larger`;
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
    throw new ToolError("no-files", "Choose a video file to compress.", undefined, {
      messageRef: { key: "errors.no-files" },
    });
  }

  ctx.signal.throwIfAborted();

  const qualityKey = (
    Object.hasOwn(QUALITY_PRESETS, ctx.settings.quality) ? ctx.settings.quality : "balanced"
  ) as keyof typeof QUALITY_PRESETS;
  const preset = QUALITY_PRESETS[qualityKey];
  const resizeWidth = ALLOWED_WIDTHS.has(ctx.settings.maxWidth) ? ctx.settings.maxWidth : null;
  const removeAudio = Boolean(ctx.settings.removeAudio);

  const inputBytes = new Uint8Array(await file.source.arrayBuffer());
  ctx.signal.throwIfAborted();

  let bytes: Uint8Array;
  try {
    bytes = await runFfmpegJob({
      inputBytes,
      inputExt: resolveInputExt(file.name, file.mime),
      outputExt: "mp4",
      args: (inputPath, outputPath) => {
        const scaleFilter =
          resizeWidth !== null ? `scale='trunc(min(${resizeWidth},iw)/2)*2':-2` : "scale=trunc(iw/2)*2:trunc(ih/2)*2";
        const args = [
          "-i",
          inputPath,
          "-vf",
          scaleFilter,
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          preset.crf,
          "-pix_fmt",
          "yuv420p",
        ];
        if (removeAudio) {
          args.push("-an");
        } else {
          args.push("-c:a", "aac", "-b:a", "128k");
        }
        args.push("-movflags", "+faststart", outputPath);
        return args;
      },
      onStatus: (stage) => {
        ctx.progress({ completed: 0, total: 100, stage });
      },
      onProgress: (ratio) => {
        ctx.progress({
          completed: Math.round(ratio * 100),
          total: 100,
          stage: "Compressing video",
        });
      },
      signal: ctx.signal,
    });
  } catch (error: unknown) {
    if (error instanceof ToolError || isAbortError(error)) throw error;
    throw new ToolError(
      "processing-failed",
      safeErrorMessage(error, "Could not compress this video file."),
      "Try a different video file or choose another quality preset.",
      { recoveryMessage: { key: "recovery.processing-failed" } },
    );
  }

  ctx.signal.throwIfAborted();

  const filename = createOutputFilename(file.name, "mp4", "compressed");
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
      { label: "Original size", value: formatBytes(file.size) },
      { label: "Compressed size", value: formatBytes(bytes.byteLength) },
      { label: "Size change", value: formatSizeChange(file.size, bytes.byteLength) },
      { label: "Quality", value: preset.label },
      { label: "Resolution", value: resizeWidth ? `Up to ${resizeWidth} px wide` : "Original" },
      { label: "Audio", value: removeAudio ? "Removed" : "AAC 128 kbps" },
    ],
  };
};

export default run;

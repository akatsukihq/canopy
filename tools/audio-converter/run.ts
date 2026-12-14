import { runFfmpegJob } from "../../lib/tool-framework/media/ffmpeg.ts";
import { createOutputFilename } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";

type Settings = {
  readonly format: string;
  readonly bitrate: string;
  readonly channels: string;
};

type AudioFormatConfig = {
  readonly ext: string;
  readonly mime: string;
  readonly label: string;
  readonly lossless: boolean;
  readonly codecArgs: (bitrate: string) => string[];
};

const FORMATS: Readonly<Record<string, AudioFormatConfig>> = {
  mp3: {
    ext: "mp3",
    mime: "audio/mpeg",
    label: "MP3",
    lossless: false,
    codecArgs: (bitrate) => ["-c:a", "libmp3lame", "-b:a", bitrate],
  },
  wav: {
    ext: "wav",
    mime: "audio/wav",
    label: "WAV",
    lossless: true,
    codecArgs: () => ["-c:a", "pcm_s16le"],
  },
  ogg: {
    ext: "ogg",
    mime: "audio/ogg",
    label: "OGG",
    lossless: false,
    codecArgs: (bitrate) => ["-c:a", "libvorbis", "-b:a", bitrate],
  },
  flac: {
    ext: "flac",
    mime: "audio/flac",
    label: "FLAC",
    lossless: true,
    codecArgs: () => ["-c:a", "flac"],
  },
  m4a: {
    ext: "m4a",
    mime: "audio/mp4",
    label: "M4A",
    lossless: false,
    codecArgs: (bitrate) => ["-c:a", "aac", "-b:a", bitrate, "-movflags", "+faststart"],
  },
};

const ALLOWED_BITRATES = new Set(["128k", "192k", "256k", "320k"]);

const CHANNEL_OPTIONS = {
  original: { label: "Original", count: null },
  mono: { label: "Mono (1 ch)", count: "1" },
  stereo: { label: "Stereo (2 ch)", count: "2" },
} as const;

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/ogg": "ogg",
  "application/ogg": "ogg",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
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
  if (error instanceof Error && error.message && !/ffmpeg|wasm|webassembly/i.test(error.message)) {
    return error.message;
  }
  return fallback;
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose an audio file to convert.", undefined, {
      messageRef: { key: "errors.no-files" },
    });
  }

  const formatKey = Object.hasOwn(FORMATS, ctx.settings.format) ? ctx.settings.format : "mp3";
  const format = FORMATS[formatKey];
  const bitrate = ALLOWED_BITRATES.has(ctx.settings.bitrate) ? ctx.settings.bitrate : "192k";
  const channelKey = (
    Object.hasOwn(CHANNEL_OPTIONS, ctx.settings.channels) ? ctx.settings.channels : "original"
  ) as keyof typeof CHANNEL_OPTIONS;
  const channelOption = CHANNEL_OPTIONS[channelKey];

  ctx.signal.throwIfAborted();
  const inputBytes = new Uint8Array(await file.source.arrayBuffer());
  ctx.signal.throwIfAborted();

  let bytes: Uint8Array;
  try {
    bytes = await runFfmpegJob({
      inputBytes,
      inputExt: resolveInputExt(file.name, file.mime),
      outputExt: format.ext,
      args: (inputPath, outputPath) => {
        const args = ["-i", inputPath, "-vn"];
        if (channelOption.count !== null) {
          args.push("-ac", channelOption.count);
        }
        args.push(...format.codecArgs(bitrate), outputPath);
        return args;
      },
      onStatus: (stage) => {
        ctx.progress({ completed: 0, total: 100, stage });
      },
      onProgress: (ratio) => {
        ctx.progress({
          completed: Math.round(ratio * 100),
          total: 100,
          stage: `Converting audio to ${format.label}`,
        });
      },
      signal: ctx.signal,
    });
  } catch (error: unknown) {
    if (error instanceof ToolError || isAbortError(error)) throw error;
    throw new ToolError(
      "processing-failed",
      safeErrorMessage(error, "Could not convert this audio file."),
      "Check that the file is a valid MP3, WAV, OGG, FLAC, or M4A recording and try again.",
      { recoveryMessage: { key: "recovery.processing-failed" } },
    );
  }

  ctx.signal.throwIfAborted();

  const filename = createOutputFilename(file.name, format.ext);
  const artifact = await ctx.writeArtifact({
    name: filename,
    mime: format.mime,
    source: bytes,
  });

  return {
    render: "files",
    files: [artifact],
    inputBytes: file.size,
    outputBytes: bytes.byteLength,
    stats: [
      { label: "Output format", value: format.label },
      { label: "Bitrate", value: format.lossless ? "Lossless" : `${bitrate.replace("k", "")} kbps` },
      { label: "Channels", value: channelOption.label },
      { label: "Input size", value: formatBytes(file.size) },
      { label: "Output size", value: formatBytes(bytes.byteLength) },
    ],
  };
};

export default run;

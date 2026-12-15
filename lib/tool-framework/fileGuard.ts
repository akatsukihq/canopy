import { getRuntimeLimits } from "./limits.ts";
import { detectMediaKind, validateMediaSignature, type MediaKind } from "./media/validation.ts";
import { ToolError, type ToolRunFile } from "./run.ts";
import type { ToolFileEngine, ToolInputSpec, ToolSpec } from "./spec.ts";

const ENGINE_KINDS: Record<ToolFileEngine, readonly MediaKind[]> = {
  image: ["jpeg", "png", "webp", "heic", "avif"],
  pdf: ["pdf"],
  "document-image": ["pdf", "jpeg", "png", "webp", "heic", "avif"],
  video: ["mp4", "webm", "mov"],
  audio: ["mp3", "wav", "ogg", "flac", "mp4", "webm", "mov"],
  database: ["sqlite"],
};

const DEFAULT_MAX_FILES = 50;
const SIGNATURE_PREFIX_BYTES = 64 * 1024;

export type FileInputLimits = {
  readonly accept: string;
  readonly maxBytes: number;
  readonly maxFiles: number;
  readonly maxTotalBytes: number;
};

function boundedLimit(value: number | undefined): number {
  const { platformMaxBytes } = getRuntimeLimits();
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), platformMaxBytes)
    : platformMaxBytes;
}

export function resolveFileLimits(input: ToolInputSpec): FileInputLimits | null {
  if (input.kind === "files") {
    return {
      accept: input.accept,
      maxBytes: boundedLimit(input.maxBytes),
      maxFiles:
        typeof input.maxFiles === "number" && input.maxFiles > 0
          ? Math.floor(input.maxFiles)
          : input.multiple
            ? DEFAULT_MAX_FILES
            : 1,
      maxTotalBytes: boundedLimit(input.maxTotalBytes),
    };
  }
  if (input.kind === "text" && input.acceptFiles) {
    return {
      accept: input.acceptFiles.accept,
      maxBytes: boundedLimit(input.acceptFiles.maxBytes),
      maxFiles: 1,
      maxTotalBytes: boundedLimit(input.acceptFiles.maxBytes),
    };
  }
  return null;
}

export function assertFileSizes(
  limits: FileInputLimits,
  files: readonly { readonly size: number; readonly name?: string }[],
): void {
  if (files.length > limits.maxFiles) {
    throw new ToolError(
      "too-many-files",
      `Choose no more than ${limits.maxFiles} file${limits.maxFiles === 1 ? "" : "s"}.`,
      undefined,
      { values: { actualFiles: files.length, maxFiles: limits.maxFiles } },
    );
  }
  for (const file of files) {
    const nameValues: Record<string, string | number> = file.name ? { fileName: file.name } : {};
    if (!Number.isFinite(file.size) || file.size <= 0) {
      throw new ToolError("invalid-size", "A selected file is empty.", undefined, {
        values: { ...nameValues, actualBytes: Number.isFinite(file.size) ? file.size : 0 },
      });
    }
    if (file.size > limits.maxBytes) {
      throw new ToolError(
        "file-too-large",
        `Each file must be ${Math.floor(limits.maxBytes / (1024 * 1024))} MiB or smaller.`,
        undefined,
        { values: { ...nameValues, actualBytes: file.size, maxBytes: limits.maxBytes } },
      );
    }
  }
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > limits.maxTotalBytes) {
    throw new ToolError(
      "total-too-large",
      `Selected files must total ${Math.floor(limits.maxTotalBytes / (1024 * 1024))} MiB or less.`,
      "Remove files or process them in smaller batches.",
      { values: { actualTotalBytes: total, maxTotalBytes: limits.maxTotalBytes, actualFiles: files.length } },
    );
  }
}

export async function assertRunnableFiles(
  spec: Pick<ToolSpec, "input">,
  files: readonly ToolRunFile[],
  signal?: AbortSignal,
): Promise<void> {
  const limits = resolveFileLimits(spec.input);
  if (!limits) {
    if (files.length > 0) {
      throw new ToolError("unexpected-files", "This tool does not accept files.");
    }
    return;
  }
  if (spec.input.kind === "files" && files.length === 0) {
    throw new ToolError("no-files", "Choose at least one file.");
  }
  assertFileSizes(limits, files);

  const engine = spec.input.kind === "files" ? spec.input.engine : undefined;

  for (const file of files) {
    signal?.throwIfAborted();
    if (file.size !== file.source.size) {
      throw new ToolError("invalid-file", "The selected file metadata is invalid.", undefined, {
        values: { fileName: file.name },
      });
    }
    if (!isAccepted(limits.accept, file.mime, file.name)) {
      throw new ToolError("unsupported-type", "This file type is not supported by this tool.", undefined, {
        values: {
          fileName: file.name,
          fileMime: file.mime,
          accept: limits.accept,
          ...(engine ? { engine } : {}),
        },
      });
    }
    const prefix = new Uint8Array(await file.source.slice(0, SIGNATURE_PREFIX_BYTES).arrayBuffer());
    signal?.throwIfAborted();
    if (spec.input.kind === "files") {
      const signature = validateMediaSignature(prefix, file.mime);
      if (!signature.ok) {
        const detectedKind = detectMediaKind(prefix);
        throw new ToolError(signature.code, signature.message, undefined, {
          ...signature.details,
          values: {
            ...signature.details.values,
            fileName: file.name,
            fileMime: file.mime,
            accept: limits.accept,
            engine: spec.input.engine,
            ...(detectedKind ? { detectedKind } : {}),
          },
        });
      }
      const allowedKinds = ENGINE_KINDS[spec.input.engine];
      const matchesEngine = allowedKinds.includes(signature.kind);
      if (!matchesEngine && (!limits.accept.trim() || !isAccepted(limits.accept, signature.mime, ""))) {
        throw new ToolError("unsupported-type", "This file type is not supported by this tool.", undefined, {
          values: {
            fileName: file.name,
            fileMime: file.mime,
            detectedKind: signature.kind,
            accept: limits.accept,
            engine: spec.input.engine,
          },
        });
      }
    } else if (detectMediaKind(prefix)) {
      const signature = validateMediaSignature(prefix, file.mime);
      if (!signature.ok) {
        const detectedKind = detectMediaKind(prefix);
        throw new ToolError(signature.code, signature.message, undefined, {
          ...signature.details,
          values: {
            ...signature.details.values,
            fileName: file.name,
            fileMime: file.mime,
            accept: limits.accept,
            ...(detectedKind ? { detectedKind } : {}),
          },
        });
      }
    }
  }
}

function isAccepted(accept: string, mime: string, name: string): boolean {
  const entries = accept
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (entries.length === 0) return true;
  const declaredMime = mime.trim().toLowerCase();
  const fileName = name.toLowerCase();
  return entries.some((entry) =>
    entry.startsWith(".")
      ? fileName.endsWith(entry)
      : entry.endsWith("/*")
        ? declaredMime.startsWith(entry.slice(0, -1))
        : entry === declaredMime,
  );
}

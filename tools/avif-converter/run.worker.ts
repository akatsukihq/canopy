import { readToolFile } from "../../lib/tool-framework/media/fileBytes.ts";
import { clamp, encodeImage } from "../../lib/tool-framework/media/imageCodec.ts";
import {
  createOutputFilename,
  validateDecodedImageDimensions,
  validateImageSelection,
  validateMediaSignature,
  type MediaKind,
} from "../../lib/tool-framework/media/validation.ts";
import { writeArtifactBatch } from "../../lib/tool-framework/media/zip.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun, type ToolRunFile } from "../../lib/tool-framework/run.ts";

type TargetFormat = "avif" | "png" | "jpeg" | "webp";

type Settings = {
  readonly targetFormat: string;
  readonly quality: number;
  readonly speed: number;
};

const ALLOWED: readonly MediaKind[] = ["avif", "jpeg", "png", "webp"];
const MAX_BATCH_FILES = 25;

let avifEncoderPromise: Promise<import("@jsquash/avif/codec/enc/avif_enc.js").AVIFModule> | null = null;

function normalizeTargetFormat(value: string): TargetFormat {
  if (value === "png" || value === "jpeg" || value === "webp") return value;
  return "avif";
}

function extensionFor(format: TargetFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

function mimeFor(format: TargetFormat): string {
  return `image/${format}`;
}

async function decodeAnySupportedImage(file: ToolRunFile, signal: AbortSignal): Promise<ImageData> {
  const data = await readToolFile(file, signal);
  const bytes = new Uint8Array(data);
  const signature = validateMediaSignature(bytes, file.mime, ALLOWED);
  if (!signature.ok) {
    throw new ToolError(signature.code, signature.message, undefined, signature.details);
  }

  let image: ImageData | null = null;
  if (signature.kind === "avif") {
    const { default: decodeAvif } = await import("@jsquash/avif/decode.js");
    image = await decodeAvif(data);
  } else if (signature.kind === "jpeg") {
    const { decode } = await import("@jsquash/jpeg");
    image = await decode(data, { preserveOrientation: true });
  } else if (signature.kind === "png") {
    const { decode } = await import("@jsquash/png");
    image = await decode(data);
  } else if (signature.kind === "webp") {
    const { decode } = await import("@jsquash/webp");
    image = await decode(data);
  }

  if (!image) {
    throw new ToolError("decode-failed", "Could not decode this image file.", undefined, {
      messageRef: { key: "errors.decodeFailed" },
    });
  }

  const dimensions = validateDecodedImageDimensions(image.width, image.height);
  if (!dimensions.ok) {
    throw new ToolError(dimensions.code, dimensions.message, undefined, dimensions.details);
  }
  return image;
}

/**
 * Loads the single-threaded AVIF encoder directly inside our tool worker.
 * Importing `@jsquash/avif/encode.js` pulls in `avif_enc_mt.js`, whose pthread
 * worker self-imports recursively and can stall static worker bundling.
 */
async function getAvifEncoder() {
  if (!avifEncoderPromise) {
    avifEncoderPromise = (async () => {
      const [{ default: moduleFactory }, { initEmscriptenModule }] = await Promise.all([
        import("@jsquash/avif/codec/enc/avif_enc.js"),
        import("@jsquash/avif/utils.js"),
      ]);
      return initEmscriptenModule(moduleFactory);
    })().catch((error) => {
      avifEncoderPromise = null;
      throw error;
    });
  }
  return avifEncoderPromise;
}

async function encodeToAvif(image: ImageData, quality: number, speed: number): Promise<Uint8Array> {
  const [{ defaultOptions }, encoder] = await Promise.all([import("@jsquash/avif/meta.js"), getAvifEncoder()]);
  const pixels = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const encoded = encoder.encode(pixels, image.width, image.height, {
    ...defaultOptions,
    quality: Math.round(clamp(quality, 10, 100)),
    speed: Math.round(clamp(speed, 0, 10)),
    bitDepth: 8,
  });
  if (!encoded) {
    throw new ToolError("encode-failed", "Could not encode this image to AVIF.", undefined, {
      messageRef: { key: "errors.encodeFailed" },
    });
  }
  return encoded.slice();
}

async function encodeToTarget(
  image: ImageData,
  target: TargetFormat,
  quality: number,
  speed: number,
): Promise<Uint8Array> {
  if (target === "avif") {
    return encodeToAvif(image, quality, speed);
  }
  const buffer = await encodeImage(image, target, clamp(quality, 10, 100) / 100, "#ffffff");
  return new Uint8Array(buffer);
}

function formatSavings(inputBytes: number, convertedBytes: number): string {
  if (inputBytes <= 0) return "0%";
  const delta = Math.round(((convertedBytes - inputBytes) / inputBytes) * 100);
  if (delta === 0) return "No size change";
  return delta < 0 ? `${Math.abs(delta)}% smaller` : `+${delta}% larger`;
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const selection = validateImageSelection(ctx.input.files.map((file) => ({ size: file.size })));
  if (!selection.ok) {
    throw new ToolError(selection.code, selection.message, undefined, selection.details);
  }
  if (ctx.input.files.length > MAX_BATCH_FILES) {
    throw new ToolError("too-many-files", `Choose no more than ${MAX_BATCH_FILES} images.`, undefined, {
      messageRef: { key: "media.validateImageSelection.tooManyFiles", values: { limit: MAX_BATCH_FILES } },
    });
  }

  const targetFormat = normalizeTargetFormat(ctx.settings.targetFormat);
  const quality = clamp(Number.isFinite(ctx.settings.quality) ? ctx.settings.quality : 70, 10, 100);
  const speed = clamp(Number.isFinite(ctx.settings.speed) ? ctx.settings.speed : 6, 0, 10);
  const total = ctx.input.files.length;
  let convertedImageBytes = 0;

  const files = await writeArtifactBatch(
    ctx,
    {
      archiveName: createOutputFilename(ctx.input.files[0].name, "zip", `to-${extensionFor(targetFormat)}`),
      count: total,
      retainEntries: true,
    },
    async (write) => {
      for (let index = 0; index < total; index += 1) {
        ctx.signal.throwIfAborted();
        ctx.progress({
          completed: index,
          total,
          stage: "Decoding image",
          stageMessage: { key: "progress.decodingImage" },
        });
        const input = ctx.input.files[index];
        const image = await decodeAnySupportedImage(input, ctx.signal);
        ctx.signal.throwIfAborted();
        ctx.progress({
          completed: index,
          total,
          stage: "Encoding image",
          stageMessage: { key: "progress.encodingImage" },
        });
        const outputBytes = await encodeToTarget(image, targetFormat, quality, speed);
        convertedImageBytes += outputBytes.byteLength;
        await write({
          name: createOutputFilename(input.name, extensionFor(targetFormat), "converted"),
          mime: mimeFor(targetFormat),
          source: outputBytes,
        });
        ctx.progress({
          completed: index + 1,
          total,
          stage: "Image complete",
          stageMessage: { key: "progress.imageComplete" },
        });
      }
    },
  );

  const inputBytes = ctx.input.files.reduce((sum, file) => sum + file.size, 0);

  return {
    render: "files",
    files,
    inputBytes,
    outputBytes: files[0].size,
    stats: [
      { label: "Converted", value: `${total} ${total === 1 ? "image" : "images"}` },
      { label: "Output format", value: targetFormat.toUpperCase() },
      { label: "Size change", value: formatSavings(inputBytes, convertedImageBytes) },
    ],
  };
};

export default run;

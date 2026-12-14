import { createOutputFilename, validateDecodedImageDimensions } from "@/lib/tool-framework/media/validation";
import type { ToolResult } from "@/lib/tool-framework/result";
import { ToolError, type ToolRun } from "@/lib/tool-framework/run";
import {
  applyBlurRegions,
  normalizeBlurIntensity,
  normalizeBlurMode,
  normalizeFillColor,
  parseBlurRegions,
} from "./regions";

type Settings = {
  readonly mode: string;
  readonly intensity: number;
  readonly fillColor: string;
  readonly outputFormat: string;
  readonly regionsJson: string;
};

type OutputFormat = "png" | "jpeg" | "webp";

type DecodedDrawable = {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly release: () => void;
};

function resolveOutputFormat(requested: string, inputMime: string, inputName: string): OutputFormat {
  if (requested === "png" || requested === "jpeg" || requested === "webp") return requested;
  const mime = inputMime.trim().toLowerCase();
  if (mime === "image/png" || /\.png$/i.test(inputName)) return "png";
  if (mime === "image/webp" || /\.webp$/i.test(inputName)) return "webp";
  return "jpeg";
}

function extensionFor(format: OutputFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

function mimeFor(format: OutputFormat): string {
  return `image/${format}`;
}

async function decodeFileForCanvas(file: File): Promise<DecodedDrawable> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement below.
    }
  }
  if (typeof Image === "undefined") {
    throw new ToolError("canvas-unavailable", "This browser cannot decode this image.", undefined, {
      messageRef: { key: "media.image.canvasUnavailable" },
    });
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Image decode failed."));
      element.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new ToolError("decode-failed", "Could not read this image file.", undefined, {
      messageRef: { key: "errors.decodeFailed" },
    });
  }
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose an image to blur or redact.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }

  const regions = parseBlurRegions(ctx.settings.regionsJson);
  if (regions.length === 0) {
    throw new ToolError("no-regions", "Draw at least one redaction region on the image first.", undefined, {
      messageRef: { key: "errors.noRegions" },
    });
  }

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 0,
    total: 3,
    stage: "Decoding image",
    stageMessage: { key: "progress.decodingImage" },
  });

  const decoded = await decodeFileForCanvas(file.source);
  const width = decoded.width;
  const height = decoded.height;
  const dimensionCheck = validateDecodedImageDimensions(width, height);
  if (!dimensionCheck.ok) {
    decoded.release();
    throw new ToolError(dimensionCheck.code, dimensionCheck.message, undefined, dimensionCheck.details);
  }

  if (typeof document === "undefined") {
    decoded.release();
    throw new ToolError("canvas-unavailable", "This browser cannot create an image canvas.", undefined, {
      messageRef: { key: "media.image.canvasUnavailable" },
    });
  }

  const mode = normalizeBlurMode(ctx.settings.mode);
  const intensity = normalizeBlurIntensity(ctx.settings.intensity);
  const fillColor = normalizeFillColor(ctx.settings.fillColor);
  const format = resolveOutputFormat(ctx.settings.outputFormat, file.mime, file.name);
  const outputMime = mimeFor(format);

  let outputBlob: Blob;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  try {
    ctx.signal.throwIfAborted();
    ctx.progress({
      completed: 1,
      total: 3,
      stage: "Applying redactions",
      stageMessage: { key: "progress.applyingRedactions" },
    });

    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      throw new ToolError("canvas-unavailable", "This browser cannot create an image canvas.", undefined, {
        messageRef: { key: "media.image.canvasUnavailable" },
      });
    }

    if (format === "jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
    }

    applyBlurRegions(context, decoded.source, width, height, regions, {
      mode,
      intensity,
      fillColor,
      naturalWidth: width,
      naturalHeight: height,
    });

    ctx.signal.throwIfAborted();
    ctx.progress({
      completed: 2,
      total: 3,
      stage: "Encoding image",
      stageMessage: { key: "progress.encodingImage" },
    });

    const quality = format === "png" ? undefined : 0.92;
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, outputMime, quality);
    });
    if (!blob) {
      throw new ToolError("encode-failed", "Could not export the redacted image.", undefined, {
        messageRef: { key: "errors.encodeFailed" },
      });
    }
    outputBlob = blob;
  } finally {
    decoded.release();
    canvas.width = 1;
    canvas.height = 1;
  }

  ctx.signal.throwIfAborted();
  const bytes = new Uint8Array(await outputBlob.arrayBuffer());
  const artifact = await ctx.writeArtifact({
    name: createOutputFilename(file.name, extensionFor(format), "blurred"),
    mime: outputMime,
    source: bytes,
  });

  ctx.progress({
    completed: 3,
    total: 3,
    stage: "Image complete",
    stageMessage: { key: "progress.imageComplete" },
  });

  const modeLabel = mode === "blur" ? "Gaussian blur" : mode === "pixelate" ? "Pixelate" : "Solid bar";

  return {
    render: "files",
    files: [artifact],
    inputBytes: file.size,
    outputBytes: bytes.byteLength,
    stats: [
      { label: "Regions redacted", value: String(regions.length) },
      { label: "Style", value: modeLabel },
      { label: "Dimensions", value: `${width} × ${height} px` },
    ],
  };
};

export default run;

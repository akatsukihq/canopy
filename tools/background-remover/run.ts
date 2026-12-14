import { getMediaVendorOrigin, mediaVendorUrl } from "@/lib/tool-framework/media/vendorOrigin";
import { createOutputFilename, validateDecodedImageDimensions } from "@/lib/tool-framework/media/validation";
import type { ToolResult } from "@/lib/tool-framework/result";
import { ToolError, type ToolRun } from "@/lib/tool-framework/run";

type BackgroundMode = "transparent" | "white" | "black" | "custom";
type OutputFormat = "png" | "webp" | "jpeg";

type Settings = {
  readonly background: string;
  readonly backgroundColor: string;
  readonly outputFormat: string;
};

type DecodedDrawable = {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly release: () => void;
};

function normalizeBackground(value: string): BackgroundMode {
  return value === "white" || value === "black" || value === "custom" ? value : "transparent";
}

function normalizeFormat(value: string): OutputFormat {
  return value === "webp" || value === "jpeg" ? value : "png";
}

function safeHexColor(value: string): string {
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "#ffffff";
}

function resolveCompositeFill(mode: BackgroundMode, customColor: string, format: OutputFormat): string | null {
  if (mode === "white") return "#ffffff";
  if (mode === "black") return "#000000";
  if (mode === "custom") return safeHexColor(customColor);
  // JPEG does not support alpha transparency; fall back to crisp white.
  return format === "jpeg" ? "#ffffff" : null;
}

function mimeForFormat(format: OutputFormat): string {
  return `image/${format}`;
}

function extensionForFormat(format: OutputFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

async function decodeBlobForCanvas(blob: Blob): Promise<DecodedDrawable> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement decoding below.
    }
  }
  if (typeof Image === "undefined") {
    throw new ToolError("canvas-unavailable", "This browser cannot decode the processed image.", undefined, {
      messageRef: { key: "media.image.canvasUnavailable" },
    });
  }
  const url = URL.createObjectURL(blob);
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
  } catch (error) {
    URL.revokeObjectURL(url);
    throw new ToolError("decode-failed", "Could not read the processed image.", undefined, {
      messageRef: { key: "errors.decodeFailed" },
    });
  }
}

async function exportCanvasBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, mime, quality);
  });
  if (!blob) {
    throw new ToolError("encode-failed", "Could not export the cutout image.", undefined, {
      messageRef: { key: "errors.encodeFailed" },
    });
  }
  return blob;
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose an image to remove its background.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 0,
    total: 100,
    stage: "Preparing background removal",
    stageMessage: { key: "progress.preparing" },
  });

  const backgroundMode = normalizeBackground(ctx.settings.background);
  const outputFormat = normalizeFormat(ctx.settings.outputFormat);
  const fill = resolveCompositeFill(backgroundMode, ctx.settings.backgroundColor, outputFormat);

  const { removeBackground } = await import("@imgly/background-removal");
  ctx.signal.throwIfAborted();

  const vendorOrigin = getMediaVendorOrigin();
  const config = {
    model: "isnet_quint8" as const,
    output: {
      format: "image/png" as const,
      quality: 1,
    },
    ...(vendorOrigin ? { publicPath: mediaVendorUrl("bg-removal/") } : {}),
    progress: (key: string, current: number, total: number) => {
      if (ctx.signal.aborted) return;
      const ratio = total > 0 ? Math.min(1, Math.max(0, current / total)) : 0;
      const isFetch = key.startsWith("fetch:");
      ctx.progress({
        completed: Math.round(isFetch ? ratio * 55 : 55 + ratio * 35),
        total: 100,
        stage: isFetch ? "Loading model on this device" : "Removing background",
        stageMessage: { key: isFetch ? "progress.loadingModel" : "progress.removingBackground" },
      });
    },
  };

  let cutoutBlob: Blob;
  try {
    cutoutBlob = await removeBackground(file.source, config);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ToolError(
      "removal-failed",
      "Could not remove the background from this image. Try another image or reload the page.",
      "Ensure your browser has enough available memory and network access for the first model load.",
      { messageRef: { key: "errors.removalFailed" } },
    );
  }

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 92,
    total: 100,
    stage: "Finalizing output image",
    stageMessage: { key: "progress.finalizing" },
  });

  const decoded = await decodeBlobForCanvas(cutoutBlob);
  const width = decoded.width;
  const height = decoded.height;
  const dimensionCheck = validateDecodedImageDimensions(width, height);
  if (!dimensionCheck.ok) {
    decoded.release();
    throw new ToolError(dimensionCheck.code, dimensionCheck.message, undefined, dimensionCheck.details);
  }

  const outputMime = mimeForFormat(outputFormat);
  let finalBlob: Blob;

  try {
    const needsCanvasExport = fill !== null || outputFormat !== "png";
    if (!needsCanvasExport) {
      finalBlob = cutoutBlob;
    } else {
      if (typeof document === "undefined") {
        throw new ToolError("canvas-unavailable", "This browser cannot create an image canvas.", undefined, {
          messageRef: { key: "media.image.canvasUnavailable" },
        });
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        throw new ToolError("canvas-unavailable", "This browser cannot create an image canvas.", undefined, {
          messageRef: { key: "media.image.canvasUnavailable" },
        });
      }
      try {
        if (fill !== null) {
          context.fillStyle = fill;
          context.fillRect(0, 0, width, height);
        }
        context.drawImage(decoded.source, 0, 0, width, height);
        const quality = outputFormat === "png" ? undefined : 0.92;
        finalBlob = await exportCanvasBlob(canvas, outputMime, quality);
      } finally {
        canvas.width = 1;
        canvas.height = 1;
      }
    }
  } finally {
    decoded.release();
  }

  ctx.signal.throwIfAborted();
  const bytes = new Uint8Array(await finalBlob.arrayBuffer());
  const artifact = await ctx.writeArtifact({
    name: createOutputFilename(file.name, extensionForFormat(outputFormat), "no-bg"),
    mime: outputMime,
    source: bytes,
  });

  ctx.progress({
    completed: 100,
    total: 100,
    stage: "Background removed",
    stageMessage: { key: "progress.complete" },
  });

  const backgroundLabel =
    fill === null
      ? "Transparent"
      : backgroundMode === "white"
        ? "White (#ffffff)"
        : backgroundMode === "black"
          ? "Black (#000000)"
          : fill.toLowerCase();

  return {
    render: "files",
    files: [artifact],
    inputBytes: file.size,
    outputBytes: bytes.byteLength,
    stats: [
      { label: "Dimensions", value: `${width} × ${height} px` },
      { label: "Format", value: outputFormat.toUpperCase() },
      { label: "Background", value: backgroundLabel },
    ],
  };
};

export default run;

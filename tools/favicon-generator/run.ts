import { validateDecodedImageDimensions, validateImageSelection } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";

type Settings = {
  readonly appName: string;
  readonly themeColor: string;
  readonly backgroundColor: string;
  readonly padding: number;
};

type DecodedSource = {
  readonly width: number;
  readonly height: number;
  readonly drawSource: CanvasImageSource;
  readonly dispose: () => void;
};

type IcoFrame = {
  readonly size: number;
  readonly png: Uint8Array;
};

const ICON_SIZES = [16, 32, 48, 180, 192, 512] as const;

function sanitizeColor(value: string, fallback: string): string {
  const trimmed = value.trim();
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i.test(trimmed)) return trimmed;
  return fallback;
}

function escapeHtmlAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function formatBytes(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1_000)), units.length);
  const value = bytes / 1_000 ** unit;
  return `${value.toFixed(1).replace(/\.0$/, "")} ${units[unit - 1]}`;
}

async function decodeImageFile(file: File): Promise<DecodedSource> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawSource: bitmap,
        dispose: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement below when createImageBitmap rejects a format.
    }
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
      width: img.naturalWidth,
      height: img.naturalHeight,
      drawSource: img,
      dispose: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new ToolError(
      "decode-failed",
      "The selected image could not be decoded.",
      "Choose a valid PNG, JPG, or WebP image and try again.",
    );
  }
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Downscales progressively in halving steps when shrinking by more than 2x so
 * small 16x16 and 32x32 favicons stay crisp without harsh aliasing.
 */
function downscaleToBox(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): HTMLCanvasElement {
  let currentWidth = sourceWidth;
  let currentHeight = sourceHeight;
  let currentSource: CanvasImageSource = source;

  while (currentWidth * 0.5 > targetWidth && currentHeight * 0.5 > targetHeight) {
    const nextWidth = Math.max(targetWidth, Math.round(currentWidth * 0.5));
    const nextHeight = Math.max(targetHeight, Math.round(currentHeight * 0.5));
    const stepCanvas = createCanvas(nextWidth, nextHeight);
    const stepCtx = stepCanvas.getContext("2d");
    if (!stepCtx) {
      throw new ToolError("canvas-unavailable", "2D canvas rendering is unavailable in this browser.");
    }
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = "high";
    stepCtx.drawImage(currentSource, 0, 0, nextWidth, nextHeight);
    currentSource = stepCanvas;
    currentWidth = nextWidth;
    currentHeight = nextHeight;
  }

  const finalCanvas = createCanvas(targetWidth, targetHeight);
  const finalCtx = finalCanvas.getContext("2d");
  if (!finalCtx) {
    throw new ToolError("canvas-unavailable", "2D canvas rendering is unavailable in this browser.");
  }
  finalCtx.imageSmoothingEnabled = true;
  finalCtx.imageSmoothingQuality = "high";
  finalCtx.drawImage(currentSource, 0, 0, targetWidth, targetHeight);
  return finalCanvas;
}

async function renderSquarePng(
  decoded: DecodedSource,
  size: number,
  paddingPercent: number,
  backgroundColor: string,
  forceOpaqueBackground: boolean,
): Promise<Uint8Array> {
  const canvas = createCanvas(size, size);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new ToolError("canvas-unavailable", "2D canvas rendering is unavailable in this browser.");
  }

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";

  const clampedPadding = Math.max(0, Math.min(25, Number.isFinite(paddingPercent) ? paddingPercent : 0));
  if (forceOpaqueBackground || clampedPadding > 0) {
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, size, size);
  } else {
    context.clearRect(0, 0, size, size);
  }

  const inset = Math.round((size * clampedPadding) / 100);
  const innerSize = Math.max(1, size - inset * 2);
  const scale = Math.min(innerSize / decoded.width, innerSize / decoded.height);
  const drawWidth = Math.max(1, Math.round(decoded.width * scale));
  const drawHeight = Math.max(1, Math.round(decoded.height * scale));
  const offsetX = Math.round((size - drawWidth) / 2);
  const offsetY = Math.round((size - drawHeight) / 2);

  const scaled = downscaleToBox(decoded.drawSource, decoded.width, decoded.height, drawWidth, drawHeight);
  context.drawImage(scaled, offsetX, offsetY, drawWidth, drawHeight);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    throw new ToolError("encode-failed", `Could not encode the ${size}×${size} PNG icon.`);
  }
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Builds a standards-compliant multi-entry ICO binary container embedding
 * raw PNG frames (16x16, 32x32, 48x48) per the Microsoft ICO specification.
 */
export function buildIcoContainer(frames: readonly IcoFrame[]): Uint8Array {
  const headerSize = 6;
  const directoryEntrySize = 16;
  const directoryEnd = headerSize + frames.length * directoryEntrySize;
  const totalBytes = frames.reduce((sum, frame) => sum + frame.png.byteLength, directoryEnd);

  const output = new Uint8Array(totalBytes);
  const view = new DataView(output.buffer);

  // ICONDIR header
  view.setUint16(0, 0, true); // Reserved (must be 0)
  view.setUint16(2, 1, true); // Type (1 = ICO)
  view.setUint16(4, frames.length, true); // Image count

  let dataOffset = directoryEnd;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    const entryOffset = headerSize + index * directoryEntrySize;
    const dimensionByte = frame.size >= 256 ? 0 : frame.size;

    view.setUint8(entryOffset + 0, dimensionByte); // Width
    view.setUint8(entryOffset + 1, dimensionByte); // Height
    view.setUint8(entryOffset + 2, 0); // Color palette count (0 for PNG)
    view.setUint8(entryOffset + 3, 0); // Reserved
    view.setUint16(entryOffset + 4, 1, true); // Color planes
    view.setUint16(entryOffset + 6, 32, true); // Bits per pixel
    view.setUint32(entryOffset + 8, frame.png.byteLength, true); // Byte size
    view.setUint32(entryOffset + 12, dataOffset, true); // Offset from start of file

    output.set(frame.png, dataOffset);
    dataOffset += frame.png.byteLength;
  }

  return output;
}

export function buildWebManifest(appName: string, themeColor: string, backgroundColor: string): string {
  const cleanName = appName.trim() || "My App";
  const manifest = {
    name: cleanName,
    short_name: cleanName,
    icons: [
      {
        src: "/android-chrome-192x192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/android-chrome-512x512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
    theme_color: themeColor,
    background_color: backgroundColor,
    display: "standalone",
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function buildHeadTagsHtml(appName: string, themeColor: string): string {
  const cleanName = escapeHtmlAttr(appName.trim() || "My App");
  const cleanTheme = escapeHtmlAttr(themeColor);
  return [
    '<link rel="icon" href="/favicon.ico" sizes="any">',
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/site.webmanifest">',
    `<meta name="theme-color" content="${cleanTheme}">`,
    `<meta name="apple-mobile-web-app-title" content="${cleanName}">`,
    "",
  ].join("\n");
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const selection = validateImageSelection(ctx.input.files.map((file) => ({ size: file.size })));
  if (!selection.ok) throw new ToolError(selection.code, selection.message, undefined, selection.details);

  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose a source image to generate favicons.");
  }

  ctx.signal.throwIfAborted();
  const decoded = await decodeImageFile(file.source);
  try {
    const dimCheck = validateDecodedImageDimensions(decoded.width, decoded.height);
    if (!dimCheck.ok) throw new ToolError(dimCheck.code, dimCheck.message, undefined, dimCheck.details);

    const appName = (ctx.settings.appName ?? "My App").trim() || "My App";
    const themeColor = sanitizeColor(ctx.settings.themeColor, "#0066ff");
    const backgroundColor = sanitizeColor(ctx.settings.backgroundColor, "#ffffff");
    const padding = Number.isFinite(ctx.settings.padding) ? Math.max(0, Math.min(25, ctx.settings.padding)) : 0;

    const pngs = new Map<number, Uint8Array>();
    for (let index = 0; index < ICON_SIZES.length; index += 1) {
      ctx.signal.throwIfAborted();
      const size = ICON_SIZES[index];
      ctx.progress({
        completed: index,
        total: ICON_SIZES.length + 1,
        stage: `Rendering ${size}×${size} icon`,
      });
      // iOS home-screen icons render transparent regions as black, so fill apple-touch-icon.
      const png = await renderSquarePng(decoded, size, padding, backgroundColor, size === 180);
      pngs.set(size, png);
    }

    ctx.signal.throwIfAborted();
    ctx.progress({
      completed: ICON_SIZES.length,
      total: ICON_SIZES.length + 1,
      stage: "Packaging favicon bundle",
    });

    const icoBytes = buildIcoContainer([
      { size: 16, png: pngs.get(16)! },
      { size: 32, png: pngs.get(32)! },
      { size: 48, png: pngs.get(48)! },
    ]);

    const encoder = new TextEncoder();
    const webmanifestBytes = encoder.encode(buildWebManifest(appName, themeColor, backgroundColor));
    const headTagsBytes = encoder.encode(buildHeadTagsHtml(appName, themeColor));

    const { zipSync } = await import("fflate");
    ctx.signal.throwIfAborted();

    const zipBytes = zipSync(
      {
        "favicon.ico": [icoBytes, { level: 0 }],
        "favicon-16x16.png": [pngs.get(16)!, { level: 0 }],
        "favicon-32x32.png": [pngs.get(32)!, { level: 0 }],
        "apple-touch-icon.png": [pngs.get(180)!, { level: 0 }],
        "android-chrome-192x192.png": [pngs.get(192)!, { level: 0 }],
        "android-chrome-512x512.png": [pngs.get(512)!, { level: 0 }],
        "site.webmanifest": [webmanifestBytes, { level: 6 }],
        "head-tags.html": [headTagsBytes, { level: 6 }],
      },
      { level: 6 },
    );

    const zipArtifact = await ctx.writeArtifact({
      name: "favicons.zip",
      mime: "application/zip",
      source: new Uint8Array(zipBytes),
    });

    ctx.progress({
      completed: ICON_SIZES.length + 1,
      total: ICON_SIZES.length + 1,
      stage: "Favicon bundle ready",
    });

    return {
      render: "files",
      files: [zipArtifact],
      inputBytes: file.size,
      outputBytes: zipArtifact.size,
      stats: [
        { label: "Source", value: `${decoded.width} × ${decoded.height} px` },
        { label: "Bundle", value: "8 files" },
        { label: "ICO frames", value: "16, 32, 48 px" },
        { label: "Archive size", value: formatBytes(zipArtifact.size) },
      ],
    };
  } finally {
    decoded.dispose();
  }
};

export default run;

import { validateDecodedImageDimensions, validateImageSelection } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { classifyQrPayload } from "./payload.ts";

type Settings = Record<string, never>;

type DecodedImage = {
  readonly width: number;
  readonly height: number;
  readonly drawSource: CanvasImageSource;
  readonly dispose: () => void;
};

async function decodeImageFile(file: File): Promise<DecodedImage> {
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
      // Fall back to HTMLImageElement below.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Could not decode image."));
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
      "The selected image could not be read.",
      "Choose a valid PNG, JPG, or WebP image and try again.",
    );
  }
}

function readImageDataAtScale(image: DecodedImage, maxSide: number): ImageData {
  const longest = Math.max(image.width, image.height);
  const scale = longest > maxSide ? maxSide / longest : 1;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new ToolError("canvas-unavailable", "2D canvas scanning is unavailable in this browser.");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image.drawSource, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const selection = validateImageSelection(ctx.input.files.map((file) => ({ size: file.size })));
  if (!selection.ok) throw new ToolError(selection.code, selection.message, undefined, selection.details);

  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose or paste an image containing a QR code.");
  }

  ctx.signal.throwIfAborted();
  const decoded = await decodeImageFile(file.source);
  try {
    const dimCheck = validateDecodedImageDimensions(decoded.width, decoded.height);
    if (!dimCheck.ok) throw new ToolError(dimCheck.code, dimCheck.message, undefined, dimCheck.details);

    const { default: jsQR } = await import("jsqr");
    ctx.signal.throwIfAborted();

    // Try high-resolution pass first, then a downscaled pass if a large photo was too noisy.
    const candidateMaxSides = Math.max(decoded.width, decoded.height) > 1200 ? [2048, 1024, 640] : [2048];
    let found: ReturnType<typeof jsQR> = null;
    for (const maxSide of candidateMaxSides) {
      ctx.signal.throwIfAborted();
      const frame = readImageDataAtScale(decoded, maxSide);
      found = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: "attemptBoth" });
      if (found) break;
    }

    if (!found) {
      throw new ToolError(
        "qr-not-found",
        "No QR code was detected in this image.",
        "Use a sharper, higher-contrast image or crop closer to the QR code.",
      );
    }

    const classified = classifyQrPayload(found.data);

    return {
      render: "text",
      text: found.data,
      stats: [
        { label: "Detected", value: classified.label },
        { label: "Characters", value: String(found.data.length) },
        { label: "QR version", value: `v${found.version}` },
      ],
    };
  } finally {
    decoded.dispose();
  }
};

export default run;

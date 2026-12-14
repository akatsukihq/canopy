import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";

type Settings = Record<string, never>;

type DecodedImageInfo = {
  readonly mime: string;
  readonly extension: string;
  readonly byteLength: number;
  readonly dataUri: string;
};

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
};

function formatBytes(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1_000)), units.length);
  const value = bytes / 1_000 ** unit;
  return `${value.toFixed(1).replace(/\.0$/, "")} ${units[unit - 1]}`;
}

function normalizeBase64(raw: string): string {
  const compact = raw.replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/");
  if (!compact) return "";
  const remainder = compact.length % 4;
  if (remainder === 1) return "";
  return remainder === 0 ? compact : compact + "=".repeat(4 - remainder);
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const normalized = normalizeBase64(base64);
  if (!normalized || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    throw new ToolError(
      "invalid-base64",
      "The input is not valid Base64 data.",
      "Paste a complete Data URI (starting with data:image/...) or a valid Base64 string.",
    );
  }
  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    throw new ToolError(
      "invalid-base64",
      "The Base64 string could not be decoded.",
      "Check that the string was not truncated or altered when copied.",
    );
  }
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + step)));
  }
  return btoa(chunks.join(""));
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let index = offset; index < offset + length && index < bytes.length; index += 1) {
    out += String.fromCharCode(bytes[index]);
  }
  return out;
}

function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8) {
    // PNG
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return "image/png";
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 6) {
    const gifHeader = asciiAt(bytes, 0, 6);
    if (gifHeader === "GIF87a" || gifHeader === "GIF89a") return "image/gif";
  }
  if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === "RIFF" && asciiAt(bytes, 8, 4) === "WEBP") {
    return "image/webp";
  }
  if (bytes.length >= 12 && asciiAt(bytes, 4, 4) === "ftyp") {
    const brands = asciiAt(bytes, 8, Math.min(32, bytes.length - 8));
    if (brands.includes("avif") || brands.includes("avis")) return "image/avif";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
    return "image/x-icon";
  }
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 512)).trimStart();
  if (/^(?:<\?xml[\s\S]*?)?<svg[\s>]/i.test(head)) {
    return "image/svg+xml";
  }
  return null;
}

export function decodeBase64ImageInput(rawInput: string): DecodedImageInfo {
  const trimmed = rawInput.trim();
  const dataUriMatch = /^data:([^;,]+)((?:;[^;,=]+(?:=[^;,]+)?)*),(.*)$/is.exec(trimmed);

  if (dataUriMatch) {
    const declaredMime = dataUriMatch[1].trim().toLowerCase();
    const params = dataUriMatch[2].toLowerCase();
    const payload = dataUriMatch[3];
    const isBase64 = params.split(";").some((segment) => segment.trim() === "base64");

    if (!declaredMime.startsWith("image/")) {
      throw new ToolError(
        "unsupported-mime",
        `Data URI type "${declaredMime}" is not an image.`,
        "Paste an image Data URI such as data:image/png;base64,... or raw image Base64.",
      );
    }

    if (isBase64) {
      const normalized = normalizeBase64(payload);
      const bytes = decodeBase64Bytes(normalized);
      const detectedMime = sniffImageMime(bytes);
      const mime = detectedMime ?? (declaredMime === "image/jpg" ? "image/jpeg" : declaredMime);
      const extension = MIME_EXTENSIONS[mime] ?? "png";
      return {
        mime,
        extension,
        byteLength: bytes.byteLength,
        dataUri: `data:${mime};base64,${normalized}`,
      };
    }

    if (declaredMime === "image/svg+xml") {
      let decodedSvg: string;
      try {
        decodedSvg = decodeURIComponent(payload);
      } catch {
        decodedSvg = payload;
      }
      const bytes = new TextEncoder().encode(decodedSvg);
      const base64 = encodeBytesToBase64(bytes);
      return {
        mime: "image/svg+xml",
        extension: "svg",
        byteLength: bytes.byteLength,
        dataUri: `data:image/svg+xml;base64,${base64}`,
      };
    }

    throw new ToolError(
      "unsupported-encoding",
      "Only Base64-encoded image Data URIs (and UTF-8 SVG Data URIs) are supported.",
      "Include ;base64, in the Data URI header or paste raw Base64.",
    );
  }

  const normalized = normalizeBase64(trimmed);
  const bytes = decodeBase64Bytes(normalized);
  const detectedMime = sniffImageMime(bytes);
  if (!detectedMime) {
    throw new ToolError(
      "unrecognized-image",
      "Decoded Base64 does not match a supported image format.",
      "Supported formats: PNG, JPG, WebP, GIF, SVG, AVIF, BMP, and ICO.",
    );
  }

  const extension = MIME_EXTENSIONS[detectedMime] ?? "png";
  return {
    mime: detectedMime,
    extension,
    byteLength: bytes.byteLength,
    dataUri: `data:${detectedMime};base64,${normalized}`,
  };
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const trimmed = ctx.input.text.trim();
  if (!trimmed) {
    return { render: "none" };
  }

  ctx.signal.throwIfAborted();
  const decoded = decodeBase64ImageInput(trimmed);

  return {
    render: "image",
    src: decoded.dataUri,
    mime: decoded.mime,
    alt: `Decoded ${decoded.extension.toUpperCase()} image`,
    downloadName: `decoded-image.${decoded.extension}`,
    stats: [
      { label: "MIME type", value: decoded.mime },
      { label: "Decoded size", value: formatBytes(decoded.byteLength) },
    ],
  };
};

export default run;

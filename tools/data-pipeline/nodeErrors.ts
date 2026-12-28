import { formatBytes } from "../../utils/bytes.ts";
import { ArtifactStorageError } from "../../lib/tool-framework/artifacts.ts";
import { ToolError } from "../../lib/tool-framework/run.ts";
import type { ToolFileEngine } from "../../lib/tool-framework/spec.ts";
import { detectValueSummary } from "./detect.ts";
import { PipelineOperationError, valueByteLength } from "./operations.ts";
import {
  PORT_KIND_LABELS,
  type NodePayload,
  type PortDefinition,
  type PortKind,
  type WorkflowNodeDefinition,
  type WorkflowNodeRecord,
} from "../../lib/workflow/workflowTypes.ts";

export type FormattedNodeError = {
  readonly message: string;
  readonly recovery?: string;
};

export type NodeErrorContext = {
  readonly node: WorkflowNodeRecord;
  readonly definition?: WorkflowNodeDefinition;
  readonly incomingPayload?: NodePayload;
  readonly activeFiles?: readonly File[];
  readonly activePortId?: string;
  readonly mergedSettings?: Readonly<Record<string, unknown>>;
  readonly hasSecondaryConnection?: boolean;
};

export type DescribedFileFormat = {
  /** Human-readable format with extension when known, e.g. `SVG (.svg)`, `PNG (.png)`. */
  readonly label: string;
  /** Short canonical format name, e.g. `SVG`, `PNG`, `JPG`, `HEIC`, `PDF`. */
  readonly shortLabel: string;
  /** Broad family used to choose accurate bridge/converter suggestions. */
  readonly family: "image" | "svg" | "pdf" | "video" | "audio" | "archive" | "text" | "unknown";
};

export type AcceptedFormatsInfo = {
  readonly formats: readonly string[];
  /** Natural English list, e.g. `PNG, JPG, or WebP`. */
  readonly list: string;
};

type FormatTokenEntry = {
  readonly shortLabel: string;
  readonly ext: string;
  readonly family: DescribedFileFormat["family"];
};

const MIME_FORMAT_MAP: Readonly<Record<string, FormatTokenEntry>> = {
  "image/png": { shortLabel: "PNG", ext: ".png", family: "image" },
  "image/jpeg": { shortLabel: "JPG", ext: ".jpg", family: "image" },
  "image/jpg": { shortLabel: "JPG", ext: ".jpg", family: "image" },
  "image/webp": { shortLabel: "WebP", ext: ".webp", family: "image" },
  "image/heic": { shortLabel: "HEIC", ext: ".heic", family: "image" },
  "image/heif": { shortLabel: "HEIF", ext: ".heif", family: "image" },
  "image/avif": { shortLabel: "AVIF", ext: ".avif", family: "image" },
  "image/gif": { shortLabel: "GIF", ext: ".gif", family: "image" },
  "image/bmp": { shortLabel: "BMP", ext: ".bmp", family: "image" },
  "image/svg+xml": { shortLabel: "SVG", ext: ".svg", family: "svg" },
  "image/x-icon": { shortLabel: "ICO", ext: ".ico", family: "image" },
  "image/vnd.microsoft.icon": { shortLabel: "ICO", ext: ".ico", family: "image" },
  "image/tiff": { shortLabel: "TIFF", ext: ".tiff", family: "image" },
  "application/pdf": { shortLabel: "PDF", ext: ".pdf", family: "pdf" },
  "video/mp4": { shortLabel: "MP4", ext: ".mp4", family: "video" },
  "video/x-m4v": { shortLabel: "MP4", ext: ".m4v", family: "video" },
  "video/webm": { shortLabel: "WebM", ext: ".webm", family: "video" },
  "video/quicktime": { shortLabel: "MOV", ext: ".mov", family: "video" },
  "video/x-matroska": { shortLabel: "MKV", ext: ".mkv", family: "video" },
  "video/x-msvideo": { shortLabel: "AVI", ext: ".avi", family: "video" },
  "audio/mpeg": { shortLabel: "MP3", ext: ".mp3", family: "audio" },
  "audio/mp3": { shortLabel: "MP3", ext: ".mp3", family: "audio" },
  "audio/wav": { shortLabel: "WAV", ext: ".wav", family: "audio" },
  "audio/x-wav": { shortLabel: "WAV", ext: ".wav", family: "audio" },
  "audio/wave": { shortLabel: "WAV", ext: ".wav", family: "audio" },
  "audio/ogg": { shortLabel: "OGG", ext: ".ogg", family: "audio" },
  "application/ogg": { shortLabel: "OGG", ext: ".ogg", family: "audio" },
  "audio/flac": { shortLabel: "FLAC", ext: ".flac", family: "audio" },
  "audio/x-flac": { shortLabel: "FLAC", ext: ".flac", family: "audio" },
  "audio/mp4": { shortLabel: "M4A", ext: ".m4a", family: "audio" },
  "audio/x-m4a": { shortLabel: "M4A", ext: ".m4a", family: "audio" },
  "audio/aac": { shortLabel: "AAC", ext: ".aac", family: "audio" },
  "audio/opus": { shortLabel: "Opus", ext: ".opus", family: "audio" },
  "application/zip": { shortLabel: "ZIP archive", ext: ".zip", family: "archive" },
  "application/x-zip-compressed": { shortLabel: "ZIP archive", ext: ".zip", family: "archive" },
  "application/gzip": { shortLabel: "Gzip archive", ext: ".gz", family: "archive" },
  "application/x-gzip": { shortLabel: "Gzip archive", ext: ".gz", family: "archive" },
  "application/x-sqlite3": { shortLabel: "SQLite database", ext: ".sqlite", family: "archive" },
  "application/vnd.sqlite3": { shortLabel: "SQLite database", ext: ".sqlite", family: "archive" },
  "application/json": { shortLabel: "JSON", ext: ".json", family: "text" },
  "text/csv": { shortLabel: "CSV", ext: ".csv", family: "text" },
  "text/tab-separated-values": { shortLabel: "TSV", ext: ".tsv", family: "text" },
  "text/plain": { shortLabel: "plain text", ext: ".txt", family: "text" },
  "text/markdown": { shortLabel: "Markdown", ext: ".md", family: "text" },
  "text/html": { shortLabel: "HTML", ext: ".html", family: "text" },
  "text/css": { shortLabel: "CSS", ext: ".css", family: "text" },
  "application/xml": { shortLabel: "XML", ext: ".xml", family: "text" },
  "text/xml": { shortLabel: "XML", ext: ".xml", family: "text" },
  "text/yaml": { shortLabel: "YAML", ext: ".yaml", family: "text" },
  "application/x-yaml": { shortLabel: "YAML", ext: ".yaml", family: "text" },
  "application/javascript": { shortLabel: "JavaScript", ext: ".js", family: "text" },
  "text/javascript": { shortLabel: "JavaScript", ext: ".js", family: "text" },
  "application/sql": { shortLabel: "SQL", ext: ".sql", family: "text" },
};

const EXT_FORMAT_MAP: Readonly<Record<string, FormatTokenEntry>> = {
  png: { shortLabel: "PNG", ext: ".png", family: "image" },
  jpg: { shortLabel: "JPG", ext: ".jpg", family: "image" },
  jpeg: { shortLabel: "JPG", ext: ".jpeg", family: "image" },
  webp: { shortLabel: "WebP", ext: ".webp", family: "image" },
  heic: { shortLabel: "HEIC", ext: ".heic", family: "image" },
  heif: { shortLabel: "HEIF", ext: ".heif", family: "image" },
  avif: { shortLabel: "AVIF", ext: ".avif", family: "image" },
  gif: { shortLabel: "GIF", ext: ".gif", family: "image" },
  bmp: { shortLabel: "BMP", ext: ".bmp", family: "image" },
  svg: { shortLabel: "SVG", ext: ".svg", family: "svg" },
  ico: { shortLabel: "ICO", ext: ".ico", family: "image" },
  tif: { shortLabel: "TIFF", ext: ".tif", family: "image" },
  tiff: { shortLabel: "TIFF", ext: ".tiff", family: "image" },
  pdf: { shortLabel: "PDF", ext: ".pdf", family: "pdf" },
  mp4: { shortLabel: "MP4", ext: ".mp4", family: "video" },
  m4v: { shortLabel: "MP4", ext: ".m4v", family: "video" },
  webm: { shortLabel: "WebM", ext: ".webm", family: "video" },
  mov: { shortLabel: "MOV", ext: ".mov", family: "video" },
  mkv: { shortLabel: "MKV", ext: ".mkv", family: "video" },
  avi: { shortLabel: "AVI", ext: ".avi", family: "video" },
  mp3: { shortLabel: "MP3", ext: ".mp3", family: "audio" },
  wav: { shortLabel: "WAV", ext: ".wav", family: "audio" },
  ogg: { shortLabel: "OGG", ext: ".ogg", family: "audio" },
  flac: { shortLabel: "FLAC", ext: ".flac", family: "audio" },
  m4a: { shortLabel: "M4A", ext: ".m4a", family: "audio" },
  aac: { shortLabel: "AAC", ext: ".aac", family: "audio" },
  opus: { shortLabel: "Opus", ext: ".opus", family: "audio" },
  zip: { shortLabel: "ZIP archive", ext: ".zip", family: "archive" },
  gz: { shortLabel: "Gzip archive", ext: ".gz", family: "archive" },
  tar: { shortLabel: "TAR archive", ext: ".tar", family: "archive" },
  rar: { shortLabel: "RAR archive", ext: ".rar", family: "archive" },
  "7z": { shortLabel: "7Z archive", ext: ".7z", family: "archive" },
  sqlite: { shortLabel: "SQLite database", ext: ".sqlite", family: "archive" },
  db: { shortLabel: "SQLite database", ext: ".db", family: "archive" },
  wasm: { shortLabel: "WebAssembly binary", ext: ".wasm", family: "archive" },
  bin: { shortLabel: "binary", ext: ".bin", family: "archive" },
  docx: { shortLabel: "Word document", ext: ".docx", family: "archive" },
  xlsx: { shortLabel: "Excel spreadsheet", ext: ".xlsx", family: "archive" },
  pptx: { shortLabel: "PowerPoint file", ext: ".pptx", family: "archive" },
  json: { shortLabel: "JSON", ext: ".json", family: "text" },
  csv: { shortLabel: "CSV", ext: ".csv", family: "text" },
  tsv: { shortLabel: "TSV", ext: ".tsv", family: "text" },
  txt: { shortLabel: "plain text", ext: ".txt", family: "text" },
  log: { shortLabel: "log text", ext: ".log", family: "text" },
  md: { shortLabel: "Markdown", ext: ".md", family: "text" },
  markdown: { shortLabel: "Markdown", ext: ".markdown", family: "text" },
  html: { shortLabel: "HTML", ext: ".html", family: "text" },
  htm: { shortLabel: "HTML", ext: ".htm", family: "text" },
  css: { shortLabel: "CSS", ext: ".css", family: "text" },
  xml: { shortLabel: "XML", ext: ".xml", family: "text" },
  yaml: { shortLabel: "YAML", ext: ".yaml", family: "text" },
  yml: { shortLabel: "YAML", ext: ".yml", family: "text" },
  toml: { shortLabel: "TOML", ext: ".toml", family: "text" },
  js: { shortLabel: "JavaScript", ext: ".js", family: "text" },
  ts: { shortLabel: "TypeScript", ext: ".ts", family: "text" },
  sql: { shortLabel: "SQL", ext: ".sql", family: "text" },
  env: { shortLabel: "ENV", ext: ".env", family: "text" },
};

const MEDIA_KIND_FORMAT_MAP: Readonly<Record<string, FormatTokenEntry>> = {
  pdf: { shortLabel: "PDF", ext: ".pdf", family: "pdf" },
  jpeg: { shortLabel: "JPG", ext: ".jpg", family: "image" },
  png: { shortLabel: "PNG", ext: ".png", family: "image" },
  webp: { shortLabel: "WebP", ext: ".webp", family: "image" },
  heic: { shortLabel: "HEIC", ext: ".heic", family: "image" },
  avif: { shortLabel: "AVIF", ext: ".avif", family: "image" },
  mp4: { shortLabel: "MP4", ext: ".mp4", family: "video" },
  webm: { shortLabel: "WebM", ext: ".webm", family: "video" },
  mov: { shortLabel: "MOV", ext: ".mov", family: "video" },
  mp3: { shortLabel: "MP3", ext: ".mp3", family: "audio" },
  wav: { shortLabel: "WAV", ext: ".wav", family: "audio" },
  ogg: { shortLabel: "OGG", ext: ".ogg", family: "audio" },
  flac: { shortLabel: "FLAC", ext: ".flac", family: "audio" },
  sqlite: { shortLabel: "SQLite database", ext: ".sqlite", family: "archive" },
};

const ENGINE_DEFAULT_FORMATS: Readonly<Record<ToolFileEngine, readonly string[]>> = {
  image: ["JPG", "PNG", "WebP", "HEIC", "AVIF"],
  pdf: ["PDF"],
  "document-image": ["PDF", "PNG", "JPG", "WebP"],
  video: ["MP4", "WebM", "MOV"],
  audio: ["MP3", "WAV", "OGG", "FLAC", "M4A"],
  database: ["SQLite"],
};

const PORT_KIND_DEFAULT_FORMATS: Readonly<Record<PortKind, readonly string[]>> = {
  image: ["PNG", "JPG", "WebP"],
  pdf: ["PDF"],
  video: ["MP4", "WebM", "MOV"],
  audio: ["MP3", "WAV", "OGG", "FLAC", "M4A"],
  "any-file": ["file"],
  text: ["text"],
  any: ["text or file"],
};

const GENERIC_MIMES = new Set(["", "application/octet-stream", "binary/octet-stream"]);

function extensionFromName(fileName?: string): string {
  if (!fileName) return "";
  const leaf = fileName.split(/[\\/]/).at(-1) ?? "";
  const dot = leaf.lastIndexOf(".");
  if (dot <= 0 || dot >= leaf.length - 1) return "";
  return leaf.slice(dot + 1).toLowerCase();
}

export function formatDisjunction(items: readonly string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, or ${items[items.length - 1]}`;
}

function articleFor(phrase: string): "a" | "an" {
  const firstWord = phrase.trim().split(/[\s,/(-]+/)[0] ?? "";
  if (/^(?:mp3|m4a|mkv|svg|sql|xml|html|ico|avi|avif|ogg|opus|env)/i.test(firstWord)) {
    return "an";
  }
  return /^[aeiou]/i.test(firstWord) ? "an" : "a";
}

export function describeAcceptFormats(
  accept?: string,
  engine?: ToolFileEngine,
  portKind?: PortKind,
): AcceptedFormatsInfo {
  const seen = new Set<string>();
  const formats: string[] = [];

  const pushFormat = (label: string) => {
    if (!seen.has(label)) {
      seen.add(label);
      formats.push(label);
    }
  };

  if (accept && accept.trim() && accept.trim() !== "*/*") {
    for (const rawToken of accept.split(",")) {
      const token = rawToken.trim().toLowerCase();
      if (!token || token === "*/*") continue;
      if (token.startsWith(".")) {
        const ext = token.slice(1);
        const mapped = EXT_FORMAT_MAP[ext];
        if (mapped) {
          pushFormat(mapped.shortLabel);
        } else if (ext) {
          pushFormat(ext.toUpperCase());
        }
      } else if (token.endsWith("/*")) {
        const prefix = token.slice(0, -2);
        if (prefix === "image") {
          for (const fmt of ENGINE_DEFAULT_FORMATS.image) pushFormat(fmt);
        } else if (prefix === "video") {
          for (const fmt of ENGINE_DEFAULT_FORMATS.video) pushFormat(fmt);
        } else if (prefix === "audio") {
          for (const fmt of ENGINE_DEFAULT_FORMATS.audio) pushFormat(fmt);
        } else {
          pushFormat(prefix.toUpperCase());
        }
      } else {
        const mapped = MIME_FORMAT_MAP[token];
        if (mapped) {
          pushFormat(mapped.shortLabel);
        } else {
          const subtype = token.split("/")[1];
          if (subtype) pushFormat(subtype.toUpperCase());
        }
      }
    }
  }

  // Collapse HEIC + HEIF unless the tool is strictly a HEIC/HEIF converter.
  if (formats.length > 2 && seen.has("HEIC") && seen.has("HEIF")) {
    const heifIndex = formats.indexOf("HEIF");
    if (heifIndex !== -1) formats.splice(heifIndex, 1);
  }

  if (formats.length === 0 && engine) {
    for (const fmt of ENGINE_DEFAULT_FORMATS[engine]) pushFormat(fmt);
  }
  if (formats.length === 0 && portKind) {
    for (const fmt of PORT_KIND_DEFAULT_FORMATS[portKind]) pushFormat(fmt);
  }

  return {
    formats,
    list: formatDisjunction(formats) || "supported files",
  };
}

export function describeFileFormat(
  file?: { readonly name?: string; readonly type?: string },
  detectedKind?: string,
): DescribedFileFormat {
  if (detectedKind) {
    const byKind = MEDIA_KIND_FORMAT_MAP[detectedKind.trim().toLowerCase()];
    if (byKind) {
      return {
        label: `${byKind.shortLabel} (${byKind.ext})`,
        shortLabel: byKind.shortLabel,
        family: byKind.family,
      };
    }
  }

  const normalizedMime = (file?.type ?? "").trim().toLowerCase().split(";")[0]?.trim() ?? "";
  const ext = extensionFromName(file?.name);
  const byExt = ext ? EXT_FORMAT_MAP[ext] : undefined;
  const byMime = !GENERIC_MIMES.has(normalizedMime) ? MIME_FORMAT_MAP[normalizedMime] : undefined;

  if (byMime) {
    const extSuffix = ext ? `.${ext}` : byMime.ext;
    return {
      label: `${byMime.shortLabel} (${extSuffix})`,
      shortLabel: byMime.shortLabel,
      family: byMime.family,
    };
  }
  if (byExt) {
    return {
      label: `${byExt.shortLabel} (.${ext})`,
      shortLabel: byExt.shortLabel,
      family: byExt.family,
    };
  }
  if (ext) {
    return {
      label: `${ext.toUpperCase()} (.${ext})`,
      shortLabel: ext.toUpperCase(),
      family: "unknown",
    };
  }
  if (normalizedMime && !GENERIC_MIMES.has(normalizedMime)) {
    return {
      label: normalizedMime,
      shortLabel: normalizedMime,
      family: normalizedMime.startsWith("text/")
        ? "text"
        : normalizedMime.startsWith("image/")
          ? "image"
          : normalizedMime.startsWith("video/")
            ? "video"
            : normalizedMime.startsWith("audio/")
              ? "audio"
              : "unknown",
    };
  }
  return {
    label: "unknown file type",
    shortLabel: "unknown",
    family: "unknown",
  };
}

/**
 * Returns true when a file is clearly a binary media/document/archive format
 * (PDF, raster image, video, audio, ZIP, etc.) that cannot meaningfully be read
 * as UTF-8 text by structured-data or text nodes. Text-based files like `.svg`,
 * `.json`, `.csv`, `.xml`, `.yaml`, `.txt`, and `.md` return false.
 */
export function isLikelyBinaryFile(file: Pick<File, "name" | "type">): boolean {
  const described = describeFileFormat(file);
  return (
    described.family === "image" ||
    described.family === "pdf" ||
    described.family === "video" ||
    described.family === "audio" ||
    described.family === "archive"
  );
}

export function describePayload(payload: NodePayload): string {
  if (payload.kind === "text") {
    const detected = detectValueSummary(payload.value);
    const bytes = valueByteLength(payload.value);
    return `${detected.label.toLowerCase()} (${formatBytes(bytes)})`;
  }
  if (payload.files.length === 0) return "an empty file batch";
  if (payload.files.length === 1) {
    const file = payload.files[0];
    const fmt = describeFileFormat(file);
    return file.name ? `${fmt.label} ("${file.name}")` : fmt.label;
  }
  const sampleNames = payload.files
    .slice(0, 2)
    .map((file) => `"${file.name}"`)
    .join(", ");
  const suffix = payload.files.length > 2 ? `, and ${payload.files.length - 2} more` : "";
  return `${payload.files.length} files (${sampleNames}${suffix})`;
}

function getBindingAccept(
  definition?: WorkflowNodeDefinition,
  activePortId?: string,
): {
  readonly accept?: string;
  readonly engine?: ToolFileEngine;
} {
  if (!definition) return {};
  if (definition.binding.kind === "tool-worker" || definition.binding.kind === "tool-main") {
    if (definition.binding.batchMode === "watermark-pdf") {
      if (activePortId === "watermark") {
        return { accept: "image/jpeg,image/png,.jpg,.jpeg,.png", engine: "image" };
      }
      return { accept: "application/pdf,.pdf", engine: "pdf" };
    }
    return { accept: definition.binding.accept, engine: definition.binding.engine };
  }
  if (definition.binding.kind === "native" && definition.binding.handlerId === "blur-image-full") {
    return {
      accept: "image/png,image/jpeg,image/webp,image/gif,image/avif,.png,.jpg,.jpeg,.webp,.gif,.avif",
      engine: "image",
    };
  }
  if (definition.binding.kind === "input-files") {
    return { accept: definition.binding.accept };
  }
  return {};
}

function resolvePort(definition?: WorkflowNodeDefinition, portId?: string): PortDefinition | undefined {
  if (!definition || definition.inputs.length === 0) return undefined;
  if (portId) {
    const exact = definition.inputs.find((port) => port.id === portId);
    if (exact) return exact;
  }
  return definition.inputs[0];
}

function suggestConverterForUnsupportedFile(
  received: DescribedFileFormat,
  accepted: AcceptedFormatsInfo,
  nodeLabel: string,
  portLabel: string,
): string {
  const acceptsSet = new Set(accepted.formats);
  const acceptsRaster = acceptsSet.has("PNG") || acceptsSet.has("JPG") || acceptsSet.has("WebP");
  const acceptsPdf = acceptsSet.has("PDF");
  const acceptsAudio = acceptsSet.has("MP3") || acceptsSet.has("WAV") || acceptsSet.has("OGG") || acceptsSet.has("M4A");

  if (received.shortLabel === "HEIC" || received.shortLabel === "HEIF") {
    if (acceptsSet.has("PNG") || acceptsSet.has("JPG")) {
      return `Connect ${articleFor(accepted.list)} ${accepted.list} image — or insert a HEIC to PNG (or HEIC to JPG) node before "${nodeLabel}".`;
    }
    if (acceptsPdf) {
      return `Connect a PDF file — or insert an Images to PDF node before "${nodeLabel}".`;
    }
  }

  if (received.shortLabel === "AVIF" && acceptsRaster && !acceptsSet.has("AVIF")) {
    return `Connect ${articleFor(accepted.list)} ${accepted.list} image — or insert a Convert Image Format node (set to PNG or JPEG) before "${nodeLabel}".`;
  }

  if (received.shortLabel === "WebP" && (acceptsSet.has("PNG") || acceptsSet.has("JPG")) && !acceptsSet.has("WebP")) {
    return `Connect ${articleFor(accepted.list)} ${accepted.list} image — or insert a Convert Image Format node (set to PNG or JPEG) before "${nodeLabel}".`;
  }

  if (received.family === "svg" && acceptsRaster) {
    return `Export the SVG as PNG first and connect ${articleFor(accepted.list)} ${accepted.list} image — or use SVG Optimizer if you want to clean up SVG markup.`;
  }

  if (received.family === "pdf" && acceptsRaster && !acceptsPdf) {
    return `Connect ${articleFor(accepted.list)} ${accepted.list} image — or insert a PDF to PNG (or PDF to JPG) node first to render PDF pages as images.`;
  }

  if (received.family === "image" && acceptsPdf && !acceptsRaster) {
    return `Connect a PDF file — or insert an Images to PDF node first to convert images into a PDF.`;
  }

  if (received.family === "video" && acceptsAudio) {
    return `Connect ${articleFor(accepted.list)} ${accepted.list} audio file — or insert an Extract Audio node first to pull the audio track from the video.`;
  }

  return `Connect ${articleFor(accepted.list)} ${accepted.list} file to "${nodeLabel}"'s "${portLabel}" port.`;
}

function suggestBridgeForBinaryToText(received: DescribedFileFormat, nodeLabel: string, portLabel: string): string {
  if (received.family === "pdf") {
    return `Connect a Text / Data Input node to "${portLabel}" — or insert a PDF to Text (or PDF / Image OCR) node first to extract text from the PDF.`;
  }
  if (received.family === "image") {
    return `Connect a Text / Data Input node to "${portLabel}" — or insert a PDF / Image OCR (or Image to Base64) node before "${nodeLabel}".`;
  }
  return `Connect a Text / Data Input node or an upstream text-producing node to "${nodeLabel}"'s "${portLabel}" port.`;
}

function suggestBridgeForTextToFile(
  definition: WorkflowNodeDefinition | undefined,
  nodeLabel: string,
  portKind: PortKind,
  accepted: AcceptedFormatsInfo,
): string {
  if (portKind === "image") {
    return `Connect a File Input node with ${articleFor(accepted.list)} ${accepted.list} image — or insert a Base64 to Image node if the text is a Base64 image.`;
  }
  if (portKind === "pdf") {
    return `Connect a File Input node with a PDF — or insert a Markdown to PDF node if you want to convert text into a PDF.`;
  }
  if (portKind === "video" || portKind === "audio") {
    return `Connect a File Input node with ${articleFor(accepted.list)} ${accepted.list} file to "${nodeLabel}".`;
  }
  const isTextToFileTarget =
    definition?.typeId === "output.zip" ||
    definition?.typeId === "flow.rename-files" ||
    definition?.typeId === "flow.file-to-text";
  if (isTextToFileTarget) {
    return `Connect a File Input node — or insert a Text → File node before "${nodeLabel}" to package the text as a file.`;
  }
  return `Connect a File Input or file-producing node to "${nodeLabel}".`;
}

export function buildMissingInputError(
  definition: WorkflowNodeDefinition,
  portId?: string,
  customLabel?: string,
): ToolError {
  const nodeLabel = customLabel?.trim() || definition.name;
  const port = resolvePort(definition, portId);
  const portLabel = port?.label ?? "Input";
  const portKind = port?.kind ?? "any";
  const { accept, engine } = getBindingAccept(definition, port?.id);

  if (portKind === "text") {
    return new ToolError(
      "missing-input",
      `"${nodeLabel}" needs a text or data input on its "${portLabel}" port.`,
      `Connect a Text / Data Input node or an upstream text node to the "${portLabel}" port.`,
    );
  }

  if (portKind === "any") {
    return new ToolError(
      "missing-input",
      `"${nodeLabel}" has nothing connected to its "${portLabel}" port.`,
      `Connect a Text / Data Input, File Input, or upstream node to the "${portLabel}" port.`,
    );
  }

  const accepted = describeAcceptFormats(accept, engine, portKind);
  const formatHint = portKind === "any-file" && (!accept || accept === "*/*") ? "" : ` (accepts ${accepted.list})`;
  const kindWord = portKind === "any-file" ? "file" : `${PORT_KIND_LABELS[portKind].toLowerCase()} file`;

  return new ToolError(
    "missing-input",
    `"${nodeLabel}" needs ${articleFor(kindWord)} ${kindWord} on its "${portLabel}" port${formatHint}.`,
    `Connect a File Input node or an upstream ${portKind === "any-file" ? "file" : PORT_KIND_LABELS[portKind]} node to the "${portLabel}" port.`,
  );
}

export function buildWrongKindError(params: {
  readonly definition?: WorkflowNodeDefinition;
  readonly nodeLabel: string;
  readonly portId?: string;
  readonly expected: "files" | "text";
  readonly receivedPayload: NodePayload;
}): ToolError {
  const { definition, nodeLabel, portId, expected, receivedPayload } = params;
  const port = resolvePort(definition, portId);
  const portLabel = port?.label ?? "Input";
  const portKind = port?.kind ?? (expected === "text" ? "text" : "any-file");

  if (expected === "files") {
    const { accept, engine } = getBindingAccept(definition, port?.id);
    const accepted = describeAcceptFormats(accept, engine, portKind);
    const receivedText = describePayload(receivedPayload);
    const expectedDesc =
      portKind === "any-file" && (!accept || accept === "*/*") ? "file inputs" : `${accepted.list} file inputs`;
    return new ToolError(
      "incompatible-input",
      `"${nodeLabel}" expects ${expectedDesc} on its "${portLabel}" port, but received ${receivedText}.`,
      suggestBridgeForTextToFile(definition, nodeLabel, portKind, accepted),
    );
  }

  const receivedDesc = describePayload(receivedPayload);
  const firstFile = receivedPayload.kind === "files" ? receivedPayload.files[0] : undefined;
  const fileFormat = firstFile
    ? describeFileFormat(firstFile)
    : { label: "file", shortLabel: "file", family: "unknown" as const };
  const recovery =
    fileFormat.family === "text" || fileFormat.family === "svg"
      ? `Insert a File → Text node before "${nodeLabel}" to read the file as UTF-8 text, or connect a Text / Data Input node.`
      : suggestBridgeForBinaryToText(fileFormat, nodeLabel, portLabel);

  return new ToolError(
    "incompatible-input",
    `"${nodeLabel}" expects text data on its "${portLabel}" port, but received ${receivedDesc}.`,
    recovery,
  );
}

function pickFailingFile(
  values: Readonly<Record<string, string | number>> | undefined,
  ctx: NodeErrorContext,
): File | undefined {
  const candidates: readonly File[] =
    ctx.activeFiles && ctx.activeFiles.length > 0
      ? ctx.activeFiles
      : ctx.incomingPayload?.kind === "files"
        ? ctx.incomingPayload.files
        : [];
  if (candidates.length === 0) return undefined;
  const named = typeof values?.fileName === "string" ? values.fileName : undefined;
  if (named) {
    const match = candidates.find((file) => file.name === named);
    if (match) return match;
  }
  return candidates[0];
}

function appendLocationIfMissing(message: string, line?: number, column?: number): string {
  if (!line) return message;
  if (/\bline\s+\d+/i.test(message)) return message;
  const loc = column ? `line ${line}, column ${column}` : `line ${line}`;
  return message.endsWith(".") ? `${message.slice(0, -1)} (${loc}).` : `${message} (${loc})`;
}

function buildPairSecondaryRecovery(
  definition: WorkflowNodeDefinition | undefined,
  hasSecondaryConnection: boolean | undefined,
  mergedSettings: Readonly<Record<string, unknown>> | undefined,
): string | undefined {
  if (!definition || definition.binding.kind === "input-text" || definition.binding.kind === "input-files") {
    return undefined;
  }
  const isPair =
    (definition.binding.kind === "tool-main" || definition.binding.kind === "tool-worker") &&
    definition.binding.batchMode === "text-pair";
  if (!isPair) return undefined;

  const secondaryPort = definition.inputs.find((port) => port.id === "secondary");
  const secondaryField = definition.settingsSpec.fields.secondaryText;
  const inlineSecondary = typeof mergedSettings?.secondaryText === "string" ? mergedSettings.secondaryText.trim() : "";

  if (!hasSecondaryConnection && !inlineSecondary && secondaryPort) {
    const fieldLabel = secondaryField?.label ?? secondaryPort.label;
    return `Connect a text node to the "${secondaryPort.label}" port, or open the Configure tab and fill in "${fieldLabel}".`;
  }
  if (secondaryPort) {
    const primaryLabel = definition.inputs[0]?.label ?? "Primary";
    return `Check both "${primaryLabel}" and "${secondaryPort.label}" inputs (or update settings in the Configure tab), then re-run.`;
  }
  return undefined;
}

function formatLimitText(maxBytes: number | undefined, fallbackMessage: string): string {
  if (typeof maxBytes === "number" && Number.isFinite(maxBytes) && maxBytes > 0) {
    return formatBytes(maxBytes);
  }
  const match = /(\d+(?:\.\d+)?\s*(?:MiB|MB|KiB|KB|GB))/i.exec(fallbackMessage);
  return match ? match[1] : "size";
}

function compressionHintForFamily(family: WorkflowNodeDefinition["family"] | undefined): string {
  if (family === "image") return "Compress Image or Resize Image";
  if (family === "pdf") return "Compress PDF or Split PDF";
  if (family === "video-audio") return "Compress Video or Trim Video";
  return "a compression";
}

/**
 * Converts any execution error thrown by a workflow node into a descriptive,
 * plain-language error message and concrete recovery action tailored to the
 * specific node, its accepted formats/ports, and the actual input received.
 */
export function formatNodeError(error: unknown, ctx: NodeErrorContext): FormattedNodeError {
  const nodeLabel = ctx.node.label?.trim() || ctx.definition?.name || ctx.node.typeId;
  const port = resolvePort(ctx.definition, ctx.activePortId);
  const portLabel = port?.label ?? "Input";
  const bindingMeta = getBindingAccept(ctx.definition, ctx.activePortId);

  if (error instanceof PipelineOperationError) {
    return { message: error.message, recovery: error.recovery };
  }

  if (error instanceof ArtifactStorageError) {
    return {
      message: `"${nodeLabel}" could not save its output: ${error.message}`,
      recovery:
        error.code === "output-too-large"
          ? "Reduce the output size, lower quality/resolution in the Configure tab, or process fewer files at once."
          : "Free browser storage space, keep this tab open, and re-run the workflow.",
    };
  }

  if (error instanceof ToolError) {
    const values = error.details?.values;
    const failingFile = pickFailingFile(values, ctx);
    const fileName = (typeof values?.fileName === "string" && values.fileName) || failingFile?.name || undefined;
    const fileMime = (typeof values?.fileMime === "string" ? values.fileMime : undefined) ?? failingFile?.type;
    const detectedKind = typeof values?.detectedKind === "string" ? values.detectedKind : undefined;
    const acceptStr = (typeof values?.accept === "string" && values.accept) || bindingMeta.accept;
    const engine =
      (typeof values?.engine === "string" ? (values.engine as ToolFileEngine) : undefined) ?? bindingMeta.engine;
    const accepted = describeAcceptFormats(acceptStr, engine, port?.kind);

    switch (error.code) {
      case "unsupported-type": {
        const received = describeFileFormat({ name: fileName, type: fileMime }, detectedKind);
        const declared = describeFileFormat({ name: fileName, type: fileMime });
        const disguised = Boolean(detectedKind && declared.shortLabel !== received.shortLabel);
        const message =
          disguised && fileName
            ? `"${fileName}" actually contains ${received.label} data, which "${nodeLabel}" does not support. Accepted formats: ${accepted.list}.`
            : fileName
              ? `"${nodeLabel}" does not support ${received.label} files (received "${fileName}"). Accepted formats: ${accepted.list}.`
              : `"${nodeLabel}" does not support ${received.label} files. Accepted formats: ${accepted.list}.`;
        return {
          message,
          recovery: suggestConverterForUnsupportedFile(received, accepted, nodeLabel, portLabel),
        };
      }

      case "mime-mismatch": {
        const declared = describeFileFormat({ name: fileName, type: fileMime });
        const actual = describeFileFormat(undefined, detectedKind);
        const fileRef = fileName ? `"${fileName}"` : "The input file";
        const message = detectedKind
          ? `${fileRef} is labeled as ${declared.label}, but its file contents are actually ${actual.shortLabel}.`
          : `${fileRef}'s contents do not match its declared ${declared.label} file type.`;
        const recovery = detectedKind
          ? `Rename ${fileRef} to match its real ${actual.shortLabel} format or re-export it cleanly, then re-run "${nodeLabel}".`
          : `Re-export ${fileRef} in a valid ${accepted.list} format before passing it to "${nodeLabel}".`;
        return { message, recovery };
      }

      case "invalid-signature": {
        const fileRef = fileName ? `"${fileName}"` : "The input file";
        const received = describeFileFormat({ name: fileName, type: fileMime });
        const detail = received.shortLabel !== "unknown" ? ` (labeled as ${received.label})` : "";
        return {
          message: `${fileRef}${detail} is not a valid ${accepted.list} file — its file header is missing or unrecognized.`,
          recovery: `Check that ${fileRef} isn't corrupted, truncated, or renamed from another format, then provide a valid ${accepted.list} file.`,
        };
      }

      case "animated-image": {
        const fileRef = fileName ? `"${fileName}"` : "The input image";
        return {
          message: `${fileRef} is an animated WebP, which "${nodeLabel}" does not support.`,
          recovery: `Connect a static ${accepted.list} image instead.`,
        };
      }

      case "image-sequence": {
        const fileRef = fileName ? `"${fileName}"` : "The input image";
        return {
          message: `${fileRef} is a multi-image HEIC sequence, which "${nodeLabel}" does not support.`,
          recovery: `Provide a single static ${accepted.list} image instead.`,
        };
      }

      case "file-too-large": {
        const actualBytes = typeof values?.actualBytes === "number" ? values.actualBytes : failingFile?.size;
        const maxBytes = typeof values?.maxBytes === "number" ? values.maxBytes : undefined;
        const limitText = formatLimitText(maxBytes, error.message);
        const fileRef = fileName ? `"${fileName}"` : "An input file";
        const sizePart = actualBytes !== undefined ? ` (${formatBytes(actualBytes)})` : "";
        const compressNodes = compressionHintForFamily(ctx.definition?.family);
        return {
          message: `${fileRef}${sizePart} exceeds "${nodeLabel}"'s ${limitText} per-file limit.`,
          recovery: `Use a smaller file, or insert a ${compressNodes} node before "${nodeLabel}".`,
        };
      }

      case "total-too-large": {
        const files = ctx.activeFiles ?? (ctx.incomingPayload?.kind === "files" ? ctx.incomingPayload.files : []);
        const actualTotal =
          typeof values?.actualTotalBytes === "number"
            ? values.actualTotalBytes
            : files.reduce((sum, file) => sum + file.size, 0);
        const maxTotal = typeof values?.maxTotalBytes === "number" ? values.maxTotalBytes : undefined;
        const limitText = formatLimitText(maxTotal, error.message);
        const totalPart = actualTotal > 0 ? ` (${formatBytes(actualTotal)})` : "";
        return {
          message: `The files passed to "${nodeLabel}"${totalPart} exceed its ${limitText} batch limit.`,
          recovery: `Process fewer files in one run or compress them before "${nodeLabel}".`,
        };
      }

      case "too-many-files": {
        const files = ctx.activeFiles ?? (ctx.incomingPayload?.kind === "files" ? ctx.incomingPayload.files : []);
        const actualCount = typeof values?.actualFiles === "number" ? values.actualFiles : files.length;
        const maxFiles = typeof values?.maxFiles === "number" ? values.maxFiles : undefined;
        const limitPart = maxFiles ? `${maxFiles} files` : "the file limit";
        const message =
          actualCount > 0 && maxFiles
            ? `"${nodeLabel}" received ${actualCount} files, but accepts at most ${maxFiles} per run.`
            : `"${nodeLabel}": ${error.message}`;
        return {
          message,
          recovery: `Reduce the input batch to ${limitPart} or split it across separate runs.`,
        };
      }

      case "invalid-size": {
        const fileRef = fileName ? `"${fileName}"` : "An input file";
        return {
          message: `${fileRef} is empty (0 B) and cannot be processed by "${nodeLabel}".`,
          recovery: `Replace ${fileRef} with a non-empty ${accepted.list} file.`,
        };
      }

      case "password-required":
      case "wrong-password": {
        const prefix = fileName && !error.message.includes(fileName) ? `"${fileName}": ` : "";
        const isUnlockNode = ctx.definition?.typeId === "pdf.unlock";
        return {
          message: `${prefix}${error.message}`,
          recovery:
            error.recovery ??
            (isUnlockNode
              ? "Open the Configure tab, enter the correct PDF password, and re-run the workflow."
              : `Insert an Unlock PDF node before "${nodeLabel}" and enter the document's password in its Configure tab.`),
        };
      }

      case "decode-failed":
      case "invalid-image":
      case "invalid-pdf":
      case "invalid-dimensions":
      case "too-many-pixels": {
        const prefix = fileName && !error.message.includes(fileName) ? `"${fileName}": ` : "";
        const fallbackRecovery =
          error.code === "too-many-pixels"
            ? `Resize the image first with a Resize Image node before "${nodeLabel}".`
            : `Verify the file isn't corrupted and matches ${accepted.list}.`;
        return {
          message: `${prefix}${error.message}`,
          recovery: error.recovery ?? fallbackRecovery,
        };
      }

      case "no-files":
      case "missing-input":
      case "empty-input": {
        const pairRecovery = buildPairSecondaryRecovery(ctx.definition, ctx.hasSecondaryConnection, ctx.mergedSettings);
        const alreadySpecific = error.message.includes(nodeLabel) || error.message.includes(`"${portLabel}"`);
        const message = alreadySpecific ? error.message : `"${nodeLabel}": ${error.message}`;
        const recovery =
          pairRecovery ??
          error.recovery ??
          (port?.kind === "text"
            ? `Connect a Text / Data Input or upstream text node to "${nodeLabel}"'s "${portLabel}" port.`
            : `Connect a File Input node (${accepted.list}) to "${nodeLabel}"'s "${portLabel}" port.`);
        return { message, recovery };
      }

      case "incompatible-input": {
        const message = error.message.includes(nodeLabel) ? error.message : `"${nodeLabel}": ${error.message}`;
        return {
          message,
          recovery:
            error.recovery ??
            `Connect an upstream node whose output matches "${nodeLabel}"'s "${portLabel}" port (${accepted.list}).`,
        };
      }

      case "invalid-settings":
      case "invalid-pattern":
      case "invalid-flags":
      case "invalid-regex":
      case "invalid-range":
      case "empty-range":
      case "reversed-range":
      case "page-out-of-range":
      case "duplicate-page":
      case "empty-document": {
        const withLoc = appendLocationIfMissing(error.message, error.details?.line, error.details?.column);
        return {
          message: withLoc,
          recovery:
            error.recovery ??
            `Open the Configure tab on "${nodeLabel}" to adjust the settings, then re-run the workflow.`,
        };
      }

      case "input-too-large": {
        return {
          message: `"${nodeLabel}": ${error.message}`,
          recovery: error.recovery ?? "Shorten the incoming text or split it into smaller batches before this node.",
        };
      }

      case "worker-unavailable":
      case "canvas-unavailable": {
        return {
          message: error.message,
          recovery: error.recovery ?? "Run this workflow in a modern desktop or mobile browser window.",
        };
      }

      default: {
        const withLoc = appendLocationIfMissing(error.message, error.details?.line, error.details?.column);
        const pairRecovery = buildPairSecondaryRecovery(ctx.definition, ctx.hasSecondaryConnection, ctx.mergedSettings);
        const isUnconnectedPairSecondaryError =
          Boolean(pairRecovery) &&
          !ctx.hasSecondaryConnection &&
          !(typeof ctx.mergedSettings?.secondaryText === "string" && ctx.mergedSettings.secondaryText.trim()) &&
          (/(?:^|-)empty$|missing/i.test(error.code) || /\b(?:empty|missing|required|enter)\b/i.test(error.message));
        return {
          message: withLoc,
          recovery: isUnconnectedPairSecondaryError
            ? pairRecovery
            : (error.recovery ??
              pairRecovery ??
              `Inspect the input reaching "${nodeLabel}" or update its settings in the Configure tab, then re-run.`),
        };
      }
    }
  }

  if (error instanceof Error) {
    const rawMessage = error.message.trim();
    const pairRecovery = buildPairSecondaryRecovery(ctx.definition, ctx.hasSecondaryConnection, ctx.mergedSettings);
    return {
      message: rawMessage || `"${nodeLabel}" failed during execution.`,
      recovery:
        pairRecovery ??
        `Inspect the upstream input reaching "${nodeLabel}" and check its settings in the Configure tab.`,
    };
  }

  return {
    message: `"${nodeLabel}" failed unexpectedly.`,
    recovery: `Check "${nodeLabel}"'s settings in the Configure tab and inspect the upstream node's output.`,
  };
}

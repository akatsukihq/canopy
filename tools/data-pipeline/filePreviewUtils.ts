import { unzipSync } from "fflate";

import { toArrayBuffer } from "./operations.ts";

export type PreviewFileKind = "image" | "video" | "audio" | "pdf" | "zip" | "text" | "other";

export const ZIP_PREVIEW_MAX_BYTES = 30 * 1024 * 1024;
export const ZIP_PREVIEW_MAX_UNCOMPRESSED_BYTES = 60 * 1024 * 1024;
export const ZIP_PREVIEW_MAX_ENTRIES = 80;
export const TEXT_PREVIEW_MAX_BYTES = 64 * 1024;
export const ZIP_TEXT_ENTRY_MAX_BYTES = 32 * 1024;

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "avif", "gif", "bmp", "ico", "svg"]);
const UNRENDERABLE_IMAGE_EXTENSIONS = new Set(["heic", "heif"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v", "ogv", "mkv", "avi"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus", "weba"]);
const TEXT_EXTENSIONS = new Set([
  "json",
  "webmanifest",
  "geojson",
  "ndjson",
  "html",
  "htm",
  "xhtml",
  "css",
  "scss",
  "less",
  "js",
  "mjs",
  "cjs",
  "ts",
  "mts",
  "cts",
  "tsx",
  "jsx",
  "xml",
  "rss",
  "atom",
  "plist",
  "yaml",
  "yml",
  "toml",
  "csv",
  "tsv",
  "md",
  "markdown",
  "txt",
  "sql",
  "log",
  "ini",
  "env",
  "conf",
  "cfg",
  "sh",
  "bash",
  "zsh",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "c",
  "cpp",
  "cc",
  "h",
  "hpp",
  "php",
  "graphql",
  "gql",
  "prisma",
  "dbml",
]);

const ZIP_MIMES = new Set(["application/zip", "application/x-zip-compressed", "application/x-zip", "multipart/x-zip"]);

const TEXT_APPLICATION_MIMES = new Set([
  "application/json",
  "application/manifest+json",
  "application/ld+json",
  "application/geo+json",
  "application/x-ndjson",
  "application/xml",
  "application/xhtml+xml",
  "application/javascript",
  "application/x-javascript",
  "application/typescript",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/sql",
  "application/graphql",
]);

function normalizeMime(rawMime?: string): string {
  return (rawMime || "").split(";")[0].trim().toLowerCase();
}

export function getFileBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  return lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
}

function getFileExtension(fileName: string): string {
  const base = getFileBaseName(fileName).toLowerCase();
  if (!base) return "";
  if (base === ".env" || base.startsWith(".env.")) return "env";
  const lastDot = base.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === base.length - 1) return "";
  return base.slice(lastDot + 1);
}

/**
 * Classifies a File (or name/type pair) into a supported inline preview kind.
 */
export function classifyPreviewFile(file: Pick<File, "name" | "type">): PreviewFileKind {
  const mime = normalizeMime(file.type);
  const ext = getFileExtension(file.name);

  if (UNRENDERABLE_IMAGE_EXTENSIONS.has(ext) || mime === "image/heic" || mime === "image/heif") {
    return "other";
  }
  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith("image/")) {
    return "image";
  }
  if (ext === "pdf" || mime === "application/pdf") {
    return "pdf";
  }
  if (ext === "zip" || ZIP_MIMES.has(mime)) {
    return "zip";
  }
  if (VIDEO_EXTENSIONS.has(ext) || mime.startsWith("video/")) {
    return "video";
  }
  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith("audio/")) {
    return "audio";
  }
  if (
    TEXT_EXTENSIONS.has(ext) ||
    mime.startsWith("text/") ||
    TEXT_APPLICATION_MIMES.has(mime) ||
    mime.endsWith("+json") ||
    mime.endsWith("+xml")
  ) {
    return "text";
  }

  return "other";
}

export function isPreviewableKind(kind: PreviewFileKind): boolean {
  return kind !== "other";
}

/**
 * Maps a filename / MIME type to a language registered by Canopy's `SyntaxHighlight`.
 */
export function inferPreviewLanguage(fileName: string, rawMime?: string): string {
  const base = getFileBaseName(fileName).toLowerCase();
  if (base === "robots.txt") return "robots";

  const ext = getFileExtension(base);
  switch (ext) {
    case "json":
    case "webmanifest":
    case "geojson":
    case "ndjson":
      return "json";
    case "html":
    case "htm":
    case "xhtml":
      return "html";
    case "xml":
    case "rss":
    case "atom":
    case "plist":
    case "svg":
      return "xml";
    case "css":
    case "scss":
    case "less":
      return "css";
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return "javascript";
    case "ts":
    case "mts":
    case "cts":
    case "tsx":
      return "typescript";
    case "yaml":
    case "yml":
      return "yaml";
    case "toml":
    case "ini":
    case "env":
    case "conf":
    case "cfg":
      return "ini";
    case "csv":
      return "csv";
    case "tsv":
      return "tsv";
    case "md":
    case "markdown":
      return "markdown";
    case "sql":
      return "sql";
    case "sh":
    case "bash":
    case "zsh":
      return "bash";
    case "py":
      return "python";
    case "rb":
      return "ruby";
    case "go":
      return "go";
    case "rs":
      return "rust";
    case "java":
      return "java";
    case "c":
    case "h":
      return "c";
    case "cpp":
    case "cc":
    case "hpp":
      return "cpp";
    case "php":
      return "php";
    case "graphql":
    case "gql":
      return "graphql";
    case "prisma":
      return "prisma";
    case "dbml":
      return "dbml";
    default:
      break;
  }

  const mime = normalizeMime(rawMime);
  if (mime === "application/json" || mime === "application/manifest+json" || mime.endsWith("+json")) return "json";
  if (mime === "text/html" || mime === "application/xhtml+xml") return "html";
  if (mime === "text/xml" || mime === "application/xml" || mime.endsWith("+xml")) return "xml";
  if (mime === "text/css") return "css";
  if (mime === "text/csv") return "csv";
  if (mime === "text/tab-separated-values") return "tsv";
  if (mime === "text/markdown") return "markdown";
  if (mime === "application/yaml" || mime === "application/x-yaml" || mime === "text/yaml") return "yaml";
  if (mime === "text/javascript" || mime === "application/javascript") return "javascript";
  return "plaintext";
}

export function formatPreviewKindLabel(file: Pick<File, "name" | "type">, knownKind?: PreviewFileKind): string {
  const kind = knownKind ?? classifyPreviewFile(file);
  if (kind === "image") return "Image";
  if (kind === "video") return "Video";
  if (kind === "audio") return "Audio";
  if (kind === "pdf") return "PDF";
  if (kind === "zip") return "ZIP";
  if (kind === "text") {
    const ext = getFileExtension(file.name);
    if (ext === "webmanifest") return "Manifest";
    if (ext === "json" || ext === "geojson" || ext === "ndjson") return "JSON";
    if (ext === "html" || ext === "htm") return "HTML";
    if (ext === "css" || ext === "scss" || ext === "less") return "CSS";
    if (ext === "xml" || ext === "rss" || ext === "atom") return "XML";
    if (ext === "yaml" || ext === "yml") return "YAML";
    if (ext === "csv") return "CSV";
    if (ext === "tsv") return "TSV";
    if (ext === "md" || ext === "markdown") return "Markdown";
    if (ext === "sql") return "SQL";
    if (ext === "js" || ext === "mjs" || ext === "cjs" || ext === "jsx") return "JavaScript";
    if (ext === "ts" || ext === "mts" || ext === "cts" || ext === "tsx") return "TypeScript";
    return "Text";
  }
  return "File";
}

export function inferMimeFromName(fileName: string): string {
  const ext = getFileExtension(fileName);
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "avif":
      return "image/avif";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    case "ico":
      return "image/x-icon";
    case "svg":
      return "image/svg+xml";
    case "pdf":
      return "application/pdf";
    case "zip":
      return "application/zip";
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "ogv":
      return "video/ogg";
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    case "ogg":
      return "audio/ogg";
    case "flac":
      return "audio/flac";
    case "m4a":
      return "audio/mp4";
    case "aac":
      return "audio/aac";
    case "opus":
      return "audio/opus";
    case "json":
    case "geojson":
      return "application/json";
    case "webmanifest":
      return "application/manifest+json";
    case "html":
    case "htm":
      return "text/html;charset=utf-8";
    case "css":
      return "text/css;charset=utf-8";
    case "js":
    case "mjs":
    case "cjs":
      return "text/javascript;charset=utf-8";
    case "xml":
      return "application/xml;charset=utf-8";
    case "yaml":
    case "yml":
      return "application/yaml;charset=utf-8";
    case "csv":
      return "text/csv;charset=utf-8";
    case "tsv":
      return "text/tab-separated-values;charset=utf-8";
    case "md":
    case "markdown":
      return "text/markdown;charset=utf-8";
    case "txt":
    case "log":
    case "sql":
    case "toml":
    case "ini":
    case "env":
    case "ts":
    case "tsx":
    case "jsx":
      return "text/plain;charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

export function isIgnoredZipEntryPath(entryPath: string): boolean {
  const normalized = entryPath.replace(/\\/g, "/");
  if (!normalized || normalized.endsWith("/")) return true;
  if (normalized.startsWith("__MACOSX/") || normalized.includes("/__MACOSX/")) return true;
  const base = getFileBaseName(normalized);
  if (!base || base === ".DS_Store" || base === "Thumbs.db") return true;
  return false;
}

export type ZipPreviewEntry = {
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly kind: PreviewFileKind;
  readonly mime: string;
  readonly language: string;
  readonly file: File;
};

export type ZipInspectionResult =
  | {
      readonly status: "ok";
      readonly entries: readonly ZipPreviewEntry[];
      readonly totalEntries: number;
      readonly omittedEntries: number;
      readonly totalUncompressedBytes: number;
    }
  | {
      readonly status: "too-large";
      readonly message: string;
    }
  | {
      readonly status: "error";
      readonly message: string;
    };

export type InspectZipOptions = {
  readonly maxBytes?: number;
  readonly maxEntries?: number;
  readonly maxUncompressedBytes?: number;
};

/**
 * Lazily unpacks a ZIP archive client-side with size and entry caps,
 * skipping directories and macOS `__MACOSX/` metadata entries.
 */
export async function inspectZipFile(file: File, options: InspectZipOptions = {}): Promise<ZipInspectionResult> {
  const maxBytes = options.maxBytes ?? ZIP_PREVIEW_MAX_BYTES;
  const maxEntries = options.maxEntries ?? ZIP_PREVIEW_MAX_ENTRIES;
  const maxUncompressedBytes = options.maxUncompressedBytes ?? ZIP_PREVIEW_MAX_UNCOMPRESSED_BYTES;

  if (file.size > maxBytes) {
    return {
      status: "too-large",
      message: "Archive is too large to preview inline — download to inspect.",
    };
  }

  if (file.size === 0) {
    return {
      status: "error",
      message: "Archive is empty and cannot be previewed.",
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return {
      status: "error",
      message: "Could not read archive bytes — download to inspect.",
    };
  }

  let totalEntries = 0;
  let extractedCount = 0;
  let totalUncompressedBytes = 0;
  let expandedBudgetExceeded = false;

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes, {
      filter(info) {
        if (isIgnoredZipEntryPath(info.name)) return false;
        totalEntries += 1;
        const entrySize = Number.isFinite(info.originalSize) ? Math.max(0, info.originalSize) : 0;
        totalUncompressedBytes += entrySize;
        if (totalUncompressedBytes > maxUncompressedBytes) {
          expandedBudgetExceeded = true;
          return false;
        }
        if (extractedCount >= maxEntries) return false;
        // fflate only supports stored (0) and deflate (8) entries synchronously.
        if (info.compression !== 0 && info.compression !== 8) return false;
        extractedCount += 1;
        return true;
      },
    });
  } catch {
    return {
      status: "error",
      message: "Could not unpack archive for preview — download to inspect.",
    };
  }

  if (expandedBudgetExceeded && extractedCount === 0) {
    return {
      status: "too-large",
      message: "Archive is too large to preview inline — download to inspect.",
    };
  }

  const entries: ZipPreviewEntry[] = [];
  for (const [entryPath, entryBytes] of Object.entries(unzipped)) {
    if (isIgnoredZipEntryPath(entryPath)) continue;
    const baseName = getFileBaseName(entryPath);
    const mime = inferMimeFromName(baseName);
    const kind = classifyPreviewFile({ name: baseName, type: mime });
    const language = kind === "text" ? inferPreviewLanguage(baseName, mime) : "plaintext";
    const entryFile = new File([toArrayBuffer(entryBytes)], baseName, { type: mime });
    entries.push({
      path: entryPath,
      name: baseName,
      size: entryBytes.byteLength,
      kind,
      mime,
      language,
      file: entryFile,
    });
  }

  const actualExtractedBytes = entries.reduce((sum, entry) => sum + entry.size, 0);
  const reportedBytes = totalUncompressedBytes > 0 ? totalUncompressedBytes : actualExtractedBytes;

  return {
    status: "ok",
    entries,
    totalEntries,
    omittedEntries: Math.max(0, totalEntries - entries.length),
    totalUncompressedBytes: reportedBytes,
  };
}

export type TextPreviewResult = {
  readonly text: string;
  readonly truncated: boolean;
  readonly totalBytes: number;
};

/**
 * Reads at most `maxBytes` of a Blob/File as UTF-8 text so large files stay responsive.
 */
export async function readFileTextPreview(file: Blob, maxBytes = TEXT_PREVIEW_MAX_BYTES): Promise<TextPreviewResult> {
  const truncated = file.size > maxBytes;
  const slice = truncated ? file.slice(0, maxBytes) : file;
  const text = await slice.text();
  return {
    text,
    truncated,
    totalBytes: file.size,
  };
}

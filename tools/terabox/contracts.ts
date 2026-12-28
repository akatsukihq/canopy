/** Browser-safe TeraBox contracts and URL validation. No server-only imports here. */

/** Stable managed_tools identity of `tools/terabox`; the streaming routes gate on it. */
export const TERABOX_TOOL_ID = "downloaders.terabox";

export const TERABOX_SHARE_HOSTS = [
  "terabox.com",
  "www.terabox.com",
  "terabox.app",
  "www.terabox.app",
  "teraboxapp.com",
  "www.teraboxapp.com",
  "1024terabox.com",
  "www.1024terabox.com",
  "1024tera.com",
  "www.1024tera.com",
  "teraboxshare.com",
  "www.teraboxshare.com",
  "teraboxlink.com",
  "www.teraboxlink.com",
  "terasharelink.com",
  "www.terasharelink.com",
  "terafileshare.com",
  "www.terafileshare.com",
  "terasharefile.com",
  "www.terasharefile.com",
  "freeterabox.com",
  "www.freeterabox.com",
  "nephobox.com",
  "www.nephobox.com",
  "momerybox.com",
  "www.momerybox.com",
  "mirrobox.com",
  "www.mirrobox.com",
  "4funbox.com",
  "www.4funbox.com",
  "terabox.fun",
  "www.terabox.fun",
  "dubox.com",
  "www.dubox.com",
] as const;

const SHARE_HOST_SET = new Set<string>(TERABOX_SHARE_HOSTS);

/** Hosts the server may fetch and the browser may load thumbnails from (HTTPS, no port or credentials). */
const ALLOWED_UPSTREAM_HOST_SUFFIXES = [
  "terabox.com",
  "terabox.app",
  "teraboxapp.com",
  "teraboxcdn.com",
  "1024terabox.com",
  "1024tera.com",
  "teraboxshare.com",
  "teraboxlink.com",
  "terasharelink.com",
  "terafileshare.com",
  "terasharefile.com",
  "freeterabox.com",
  "nephobox.com",
  "momerybox.com",
  "mirrobox.com",
  "4funbox.com",
  "terabox.fun",
  "dubox.com",
  "baidupcs.com",
  "bcebos.com",
] as const;

export function isAllowedUpstreamHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host || host === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) {
    return false;
  }
  return ALLOWED_UPSTREAM_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export function isSafeUpstreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    return isAllowedUpstreamHost(parsed.hostname);
  } catch {
    return false;
  }
}

export type TeraBoxFileKind = "video" | "audio" | "image" | "pdf" | "text" | "other";

export interface TeraBoxFileItem {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly sizeBytes: number;
  readonly mime: string;
  readonly kind: TeraBoxFileKind;
  readonly extension: string;
  readonly playableInline: boolean;
  readonly inlineHint: string | null;
  readonly thumbnailUrl: string | null;
  readonly streamUrl: string | null;
  /** Null when TeraBox did not return a download link for this file. */
  readonly downloadUrl: string | null;
  /** HLS playlist proxied from TeraBox's own player; plays videos even when the container is not browser-native. */
  readonly hlsUrl: string | null;
}

export interface TeraBoxResolveResponse {
  readonly shareKey: string;
  readonly expiresAt: string;
  readonly fileCount: number;
  readonly files: readonly TeraBoxFileItem[];
}

export type TeraBoxErrorCode =
  | "INVALID_URL"
  | "RATE_LIMITED"
  | "NOT_CONFIGURED"
  | "PASSWORD_REQUIRED"
  | "VERIFICATION_REQUIRED"
  | "SHARE_NOT_FOUND"
  | "NO_FILES"
  | "UPSTREAM_FAILED"
  | "INVALID_TOKEN"
  | "TOKEN_EXPIRED"
  | "QUALITY_UNAVAILABLE"
  | "TOOL_UNAVAILABLE";

export function extractTeraBoxShareKey(parsed: URL): string | null {
  const querySurl = parsed.searchParams.get("surl")?.trim();
  if (querySurl && /^[A-Za-z0-9_-]{4,64}$/.test(querySurl)) {
    return querySurl;
  }

  const shareMatch = /^\/(?:wap\/)?s\/([A-Za-z0-9_-]{4,64})(?:\/|$)/.exec(parsed.pathname);
  if (shareMatch?.[1]) {
    return shareMatch[1];
  }

  const shortMatch = /^\/sharing\/link$/.test(parsed.pathname) ? parsed.searchParams.get("surl")?.trim() : null;
  if (shortMatch && /^[A-Za-z0-9_-]{4,64}$/.test(shortMatch)) {
    return shortMatch;
  }

  return null;
}

/** Validate a user-entered TeraBox share URL and return a plain-language error or null when valid. */
export function validateTeraBoxShareUrl(rawInput: string): string | null {
  const value = rawInput.trim();
  if (!value) return "Paste a public TeraBox share link.";

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return "Enter a valid web link starting with https://.";
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return "Only http:// or https:// TeraBox links are supported.";
  }

  if (parsed.username || parsed.password || parsed.port) {
    return "Remove extra credentials or port numbers from the link.";
  }

  const host = parsed.hostname.toLowerCase();
  if (!SHARE_HOST_SET.has(host)) {
    return "Use a TeraBox share link (for example, terabox.com/s/... or 1024terabox.com/s/...).";
  }

  if (!extractTeraBoxShareKey(parsed)) {
    return "This link does not look like a TeraBox share link (/s/... or ?surl=...).";
  }

  return null;
}

export function normalizeTeraBoxShareUrl(rawInput: string): { url: string; shareKey: string } | null {
  if (validateTeraBoxShareUrl(rawInput) !== null) return null;
  const parsed = new URL(rawInput.trim());
  const shareKey = extractTeraBoxShareKey(parsed);
  if (!shareKey) return null;
  parsed.protocol = "https:";
  parsed.hash = "";
  return { url: parsed.toString(), shareKey };
}

const VIDEO_INLINE_EXT = new Set(["mp4", "m4v", "webm", "ogv", "mov"]);
const VIDEO_OTHER_EXT = new Set(["mkv", "avi", "flv", "wmv", "ts", "m2ts", "3gp", "mpg", "mpeg"]);
const AUDIO_INLINE_EXT = new Set(["mp3", "wav", "ogg", "m4a", "aac", "flac", "opus", "webm"]);
// SVG is intentionally excluded: it can run script, so it is download-only.
const IMAGE_INLINE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "avif", "bmp"]);
// Shown as plain text in the page (never rendered as HTML), so markup and script formats are safe here.
const TEXT_EXT = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "csv",
  "tsv",
  "log",
  "srt",
  "vtt",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "html",
  "htm",
  "css",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "py",
  "java",
  "kt",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "go",
  "rs",
  "rb",
  "php",
  "swift",
  "sh",
  "bash",
  "sql",
]);
/** Text is always served as UTF-8 plain text, whatever the extension, so the browser never interprets it. */
const TEXT_MIME = "text/plain; charset=utf-8";

const MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  flv: "video/x-flv",
  wmv: "video/x-ms-wmv",
  ts: "video/mp2t",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  opus: "audio/opus",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
};

export function classifyTeraBoxFile(fileName: string): {
  kind: TeraBoxFileKind;
  extension: string;
  mime: string;
  playableInline: boolean;
  inlineHint: string | null;
} {
  const dotIndex = fileName.lastIndexOf(".");
  const extension = dotIndex > 0 && dotIndex < fileName.length - 1 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
  const mime = MIME_BY_EXT[extension] ?? "application/octet-stream";

  if (VIDEO_INLINE_EXT.has(extension)) {
    return { kind: "video", extension, mime, playableInline: true, inlineHint: null };
  }
  if (VIDEO_OTHER_EXT.has(extension)) {
    return {
      kind: "video",
      extension,
      mime,
      playableInline: false,
      inlineHint: `Browsers usually cannot play .${extension} videos inline. Download the file to open it in VLC or your device player.`,
    };
  }
  if (AUDIO_INLINE_EXT.has(extension)) {
    return { kind: "audio", extension, mime, playableInline: true, inlineHint: null };
  }
  if (IMAGE_INLINE_EXT.has(extension)) {
    return { kind: "image", extension, mime, playableInline: true, inlineHint: null };
  }
  if (extension === "pdf") {
    return { kind: "pdf", extension, mime, playableInline: true, inlineHint: null };
  }
  if (TEXT_EXT.has(extension)) {
    return { kind: "text", extension, mime: TEXT_MIME, playableInline: true, inlineHint: null };
  }
  return {
    kind: "other",
    extension,
    mime,
    playableInline: false,
    inlineHint: "Inline preview is unavailable for this file type. Download it to open on your device.",
  };
}

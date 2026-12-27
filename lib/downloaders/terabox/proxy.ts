import { createHmac } from "node:crypto";
import { isAllowedUpstreamHost, isFirstPartyTeraBoxHost, isSafeUpstreamUrl } from "./resolver.ts";
import { signSegmentUrl, verifyMediaCapability, verifySegmentSignature, type StoredMediaRecord } from "./tokens.ts";

/**
 * Streaming media proxy for signed TeraBox capability tokens.
 * Pipes bytes directly from TeraBox CDN to the browser (supports HTTP Range for video seeking)
 * without buffering or saving files to local disk.
 */

const MAX_REDIRECTS = 8;
const SAFE_RANGE_PATTERN = /^bytes=\d*-\d*$/;
const MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024;
const THUMB_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
// Media is served from our origin, so sandbox it; PDFs are exempt because Chrome's viewer breaks under sandbox.
const MEDIA_CSP = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'";

const MEDIA_UPSTREAM_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
  Accept: "*/*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.terabox.com/",
} as const;

const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const SEGMENT_LINK_TTL_MS = 4 * 60 * 60_000;
const SEGMENT_ROUTE = "/api/downloads/terabox/segment";
// Public key embedded in TeraBox's web player; /share/streaming expects sign = HMAC(key, clienttype + channel + browserid + ts).
const TERABOX_STREAM_SIGN_KEY = "iuuPc64E4Fhn0rTXEzrnbLph0o5qyEEa";

type FetchLike = typeof fetch;
export type HlsQuality = "360" | "480";

const PREVIEW_MAX_SECONDS = 60;
const PREVIEW_MIN_FILE_BYTES = 50 * 1024 * 1024;

/** TeraBox answers HTTP 200 with JSON {errno:130} when the account may not stream the requested quality. */
function isQualityUnavailable(body: string): boolean {
  try {
    return (JSON.parse(body) as { errno?: unknown })?.errno === 130;
  } catch {
    return false;
  }
}

/** Total seconds of a finished (ENDLIST) playlist, else null. */
function finishedPlaylistSeconds(playlist: string): number | null {
  if (!playlist.includes("#EXT-X-ENDLIST")) return null;
  let total = 0;
  for (const match of playlist.matchAll(/^#EXTINF:([\d.]+)/gm)) total += Number(match[1]);
  return total;
}

function jsonError(code: string, error: string, status: number): Response {
  return Response.json({ code, error }, { status, headers: { "Cache-Control": "no-store" } });
}

function upstreamStatusError(status: number): Response {
  return status === 403 || status === 410
    ? jsonError(
        "TOKEN_EXPIRED",
        "TeraBox rejected this temporary link. Paste the share link again to get a fresh stream.",
        410,
      )
    : jsonError("UPSTREAM_FAILED", `TeraBox returned HTTP ${status} while streaming this file.`, 502);
}

function sanitizeDownloadFilename(name: string): { ascii: string; encoded: string } {
  const cleaned = name.replace(/[\r\n"/\\]/g, "_").trim() || "download";
  const ascii = cleaned.replace(/[^\x20-\x7e]/g, "_");
  return { ascii: ascii || "download", encoded: encodeURIComponent(cleaned) };
}

/**
 * Fetch an allowlisted upstream URL, following redirects manually (http→https upgrade for allowlisted hosts,
 * every hop re-checked). The cookie, when given, is only ever sent to first-party TeraBox hosts.
 */
async function fetchFollowingSafeRedirects(
  initialUrl: string,
  options: {
    readonly method: "GET" | "HEAD";
    readonly cookieHeader: string | null;
    readonly rangeHeader: string | null;
    readonly fetchImpl: FetchLike;
    readonly signal: AbortSignal;
  },
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isSafeUpstreamUrl(currentUrl)) {
      throw new Error("Blocked redirect to an untrusted host.");
    }

    const headers = new Headers(MEDIA_UPSTREAM_HEADERS);
    if (options.cookieHeader && isFirstPartyTeraBoxHost(new URL(currentUrl).hostname)) {
      headers.set("Cookie", options.cookieHeader);
    }
    if (options.rangeHeader) headers.set("Range", options.rangeHeader);

    const response = await options.fetchImpl(currentUrl, {
      method: options.method,
      headers,
      redirect: "manual",
      signal: options.signal,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return { response, finalUrl: currentUrl };
      const nextUrl = new URL(location, currentUrl);
      if (nextUrl.protocol === "http:" && isAllowedUpstreamHost(nextUrl.hostname)) {
        nextUrl.protocol = "https:";
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error("Too many upstream redirects.");
}

function safeRangeHeader(rangeHeader: string | null): string | null {
  const trimmed = rangeHeader?.trim();
  return trimmed && SAFE_RANGE_PATTERN.test(trimmed) ? trimmed : null;
}

/** Append TeraBox's time-bound sign/timestamp to a stored /share/streaming URL. */
export function signStreamingUrl(
  storedUrl: string,
  cookieHeader: string,
  nowMs = Date.now(),
  quality: HlsQuality = "480",
): string {
  const timestamp = String(Math.floor(nowMs / 1000));
  const browserId = /(?:^|;\s*)browserid=([^;]*)/.exec(cookieHeader)?.[1]?.trim() ?? "";
  const sign = createHmac("sha256", TERABOX_STREAM_SIGN_KEY).update(`0dubox${browserId}${timestamp}`).digest("hex");
  const url = new URL(storedUrl);
  url.searchParams.set("type", `M3U8_AUTO_${quality}`);
  url.searchParams.set("sign", sign);
  url.searchParams.set("timestamp", timestamp);
  return url.toString();
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<string | null> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * Point every playlist URL (segment lines and URI="..." attributes) at our signed segment route.
 * Lines whose URL is not an allowlisted HTTPS TeraBox host are dropped.
 */
export function rewriteHlsPlaylist(
  playlist: string,
  playlistUrl: string,
  clientIp: string,
  options?: { now?: number; env?: Record<string, string | undefined> },
): string {
  const expiresAtMs = (options?.now ?? Date.now()) + SEGMENT_LINK_TTL_MS;
  const proxied = (rawUrl: string): string | null => {
    let absolute: string;
    try {
      absolute = new URL(rawUrl, playlistUrl).toString();
    } catch {
      return null;
    }
    if (!isSafeUpstreamUrl(absolute)) return null;
    const { s, e } = signSegmentUrl(absolute, clientIp, expiresAtMs, { env: options?.env });
    const u = Buffer.from(absolute, "utf8").toString("base64url");
    return `${SEGMENT_ROUTE}?u=${u}&e=${e}&s=${s}`;
  };

  const lines: string[] = [];
  for (const line of playlist.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      lines.push(line);
    } else if (trimmed.startsWith("#")) {
      if (!trimmed.startsWith("#EXT-X-") || !trimmed.includes('URI="')) {
        lines.push(trimmed);
        continue;
      }
      let unsafe = false;
      const rewritten = trimmed.replace(/URI="([^"]*)"/g, (_match, uri: string) => {
        const target = proxied(uri);
        if (!target) unsafe = true;
        return `URI="${target ?? ""}"`;
      });
      if (!unsafe) lines.push(rewritten);
    } else {
      const target = proxied(trimmed);
      if (target) lines.push(target);
    }
  }
  return lines.join("\n");
}

async function serveHlsPlaylist(
  record: StoredMediaRecord,
  options: {
    readonly clientIp: string;
    readonly method: "GET" | "HEAD";
    readonly signal: AbortSignal;
    readonly quality?: HlsQuality;
    readonly env?: Record<string, string | undefined>;
    readonly fetchImpl?: FetchLike;
  },
): Promise<Response> {
  const playlistFailed = () =>
    jsonError(
      "UPSTREAM_FAILED",
      "TeraBox did not return a playable video stream for this file. Try refreshing the link.",
      502,
    );

  let upstream: { response: Response; finalUrl: string };
  let body: string | null;
  try {
    upstream = await fetchFollowingSafeRedirects(
      signStreamingUrl(record.upstreamUrl, record.cookieHeader, Date.now(), options.quality),
      {
        method: "GET",
        cookieHeader: record.cookieHeader,
        rangeHeader: null,
        fetchImpl: options.fetchImpl ?? fetch,
        signal: options.signal,
      },
    );
    if (!upstream.response.ok) return upstreamStatusError(upstream.response.status);
    body = await readBodyWithLimit(upstream.response, MAX_PLAYLIST_BYTES);
  } catch {
    return playlistFailed();
  }
  if (body !== null && !body.trimStart().startsWith("#EXTM3U") && isQualityUnavailable(body)) {
    return jsonError(
      "QUALITY_UNAVAILABLE",
      "This quality isn't available for this video. Choose a lower quality.",
      422,
    );
  }
  if (body === null || !body.trimStart().startsWith("#EXTM3U")) return playlistFailed();

  const playlist = rewriteHlsPlaylist(body, upstream.finalUrl, options.clientIp, { env: options.env });
  const headers = new Headers({
    "Content-Type": "application/vnd.apple.mpegurl",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": MEDIA_CSP,
  });
  const seconds = finishedPlaylistSeconds(body);
  if (seconds !== null && seconds <= PREVIEW_MAX_SECONDS && record.sizeBytes > PREVIEW_MIN_FILE_BYTES) {
    headers.set("X-TeraBox-Preview-Seconds", String(Math.round(seconds)));
  }
  return new Response(options.method === "HEAD" ? null : playlist, { status: 200, headers });
}

export async function handleTeraBoxMediaRequest(options: {
  readonly token: string;
  readonly clientIp: string;
  readonly method: "GET" | "HEAD";
  readonly rangeHeader: string | null;
  readonly signal: AbortSignal;
  readonly quality?: HlsQuality;
  readonly env?: Record<string, string | undefined>;
  readonly fetchImpl?: FetchLike;
}): Promise<Response> {
  const verified = verifyMediaCapability(options.token, options.clientIp, { env: options.env });
  if (!verified.ok) {
    return jsonError(verified.code, verified.message, verified.code === "TOKEN_EXPIRED" ? 410 : 403);
  }

  const { record } = verified;
  if (record.mode === "hls") return serveHlsPlaylist(record, options);

  let upstream: Response;
  try {
    ({ response: upstream } = await fetchFollowingSafeRedirects(record.upstreamUrl, {
      method: options.method,
      cookieHeader: record.cookieHeader,
      rangeHeader: record.mode === "thumb" ? null : safeRangeHeader(options.rangeHeader),
      fetchImpl: options.fetchImpl ?? fetch,
      signal: options.signal,
    }));
  } catch {
    return jsonError(
      "UPSTREAM_FAILED",
      "Could not stream this file from TeraBox right now. Try refreshing the link.",
      502,
    );
  }

  if (!upstream.ok && upstream.status !== 206) return upstreamStatusError(upstream.status);

  const upstreamContentLength = Number.parseInt(upstream.headers.get("content-length") ?? "", 10);
  if (
    record.mode === "thumb" &&
    Number.isFinite(upstreamContentLength) &&
    upstreamContentLength > MAX_THUMBNAIL_BYTES
  ) {
    return Response.json(
      { code: "UPSTREAM_FAILED", error: "Thumbnail exceeded the allowed size." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }

  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
  });

  // Never trust upstream Content-Type for stream/download: record.mime comes from the extension allowlist.
  if (record.mode === "thumb") {
    const upstreamType = upstream.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    headers.set("Content-Type", THUMB_IMAGE_TYPES.has(upstreamType) ? upstreamType : "image/jpeg");
  } else {
    headers.set("Content-Type", record.mime);
  }
  if (record.mime !== "application/pdf") headers.set("Content-Security-Policy", MEDIA_CSP);

  const { ascii, encoded } = sanitizeDownloadFilename(record.fileName);
  if (record.mode === "download") {
    headers.set("Content-Disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`);
  } else {
    headers.set("Content-Disposition", `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`);
  }

  const contentRange = upstream.headers.get("content-range");
  if (contentRange) headers.set("Content-Range", contentRange);

  const contentLength = upstream.headers.get("content-length");
  if (contentLength) headers.set("Content-Length", contentLength);

  return new Response(options.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
}

const SEGMENT_PARAM_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_SEGMENT_PARAM_LENGTH = 4096;

/** Serve one signed HLS segment from the TeraBox CDN (no cookie; the CDN sends no CORS headers, so we proxy it). */
export async function handleTeraBoxSegmentRequest(options: {
  readonly searchParams: URLSearchParams;
  readonly clientIp: string;
  readonly method: "GET" | "HEAD";
  readonly rangeHeader: string | null;
  readonly signal: AbortSignal;
  readonly now?: number;
  readonly env?: Record<string, string | undefined>;
  readonly fetchImpl?: FetchLike;
}): Promise<Response> {
  const invalid = () => jsonError("INVALID_TOKEN", "This video segment link is invalid.", 403);
  const u = options.searchParams.get("u") ?? "";
  const e = options.searchParams.get("e") ?? "";
  const s = options.searchParams.get("s") ?? "";
  if (
    !u ||
    u.length > MAX_SEGMENT_PARAM_LENGTH ||
    !SEGMENT_PARAM_PATTERN.test(u) ||
    !/^\d{1,15}$/.test(e) ||
    !s ||
    s.length > 128 ||
    !SEGMENT_PARAM_PATTERN.test(s)
  ) {
    return invalid();
  }

  const url = Buffer.from(u, "base64url").toString("utf8");
  const verified = verifySegmentSignature(url, options.clientIp, Number(e), s, { now: options.now, env: options.env });
  if (!verified.ok) {
    return verified.code === "TOKEN_EXPIRED"
      ? jsonError("TOKEN_EXPIRED", "This video link has expired. Paste the TeraBox link again to refresh access.", 410)
      : invalid();
  }
  if (!isSafeUpstreamUrl(url)) return invalid();

  let upstream: Response;
  try {
    ({ response: upstream } = await fetchFollowingSafeRedirects(url, {
      method: options.method,
      cookieHeader: null,
      rangeHeader: safeRangeHeader(options.rangeHeader),
      fetchImpl: options.fetchImpl ?? fetch,
      signal: options.signal,
    }));
  } catch {
    return jsonError("UPSTREAM_FAILED", "Could not load this part of the video from TeraBox. Try again.", 502);
  }
  if (upstream.status !== 200 && upstream.status !== 206) return upstreamStatusError(upstream.status);

  const headers = new Headers({
    "Content-Type": "video/mp2t",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=300",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": MEDIA_CSP,
  });
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) headers.set("Content-Length", contentLength);
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) headers.set("Content-Range", contentRange);

  return new Response(options.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
}

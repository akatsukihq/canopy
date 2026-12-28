/**
 * Generic helpers for proxying upstream media through a signed downloader route:
 * safe redirect following, range sanitising, bounded body reads and stream-through responses.
 * Host policy and upstream headers belong to the calling downloader.
 */

const MAX_REDIRECTS = 8;
const SAFE_RANGE_PATTERN = /^bytes=\d*-\d*$/;
// Media is served from our origin, so sandbox it; PDFs are exempt because Chrome's viewer breaks under sandbox.
export const MEDIA_CSP = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'";

export type FetchLike = typeof fetch;

export function jsonError(code: string, error: string, status: number): Response {
  return Response.json({ code, error }, { status, headers: { "Cache-Control": "no-store" } });
}

export function sanitizeDownloadFilename(name: string): { ascii: string; encoded: string } {
  const cleaned = name.replace(/[\r\n"/\\]/g, "_").trim() || "download";
  const ascii = cleaned.replace(/[^\x20-\x7e]/g, "_");
  return { ascii: ascii || "download", encoded: encodeURIComponent(cleaned) };
}

export function safeRangeHeader(rangeHeader: string | null): string | null {
  const trimmed = rangeHeader?.trim();
  return trimmed && SAFE_RANGE_PATTERN.test(trimmed) ? trimmed : null;
}

export async function readBodyWithLimit(response: Response, maxBytes: number): Promise<string | null> {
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
 * Fetch an upstream URL, following redirects manually (http to https upgrade, every hop re-checked with
 * `isAllowedUrl`, which must require https and an allowlisted host). The cookie, when given, is only sent
 * to hosts accepted by `isCookieHost`.
 */
export async function fetchFollowingSafeRedirects(
  initialUrl: string,
  options: {
    readonly method: "GET" | "HEAD";
    readonly upstreamHeaders: HeadersInit;
    readonly isAllowedUrl: (url: string) => boolean;
    readonly isCookieHost: (hostname: string) => boolean;
    readonly cookieHeader: string | null;
    readonly rangeHeader: string | null;
    readonly fetchImpl: FetchLike;
    readonly signal: AbortSignal;
  },
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!options.isAllowedUrl(currentUrl)) {
      throw new Error("Blocked redirect to an untrusted host.");
    }

    const headers = new Headers(options.upstreamHeaders);
    if (options.cookieHeader && options.isCookieHost(new URL(currentUrl).hostname)) {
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
      if (nextUrl.protocol === "http:") nextUrl.protocol = "https:";
      currentUrl = nextUrl.toString();
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error("Too many upstream redirects.");
}

/** Stream the upstream body to the client, carrying over length/range so video seeking works. */
export function streamThroughResponse(upstream: Response, method: "GET" | "HEAD", headers: Headers): Response {
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) headers.set("Content-Range", contentRange);
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) headers.set("Content-Length", contentLength);
  return new Response(method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
}

/** Response for a stored file: caller-trusted MIME (never upstream's), sandbox CSP, inline/attachment disposition. */
export function fileStreamResponse(
  upstream: Response,
  method: "GET" | "HEAD",
  file: { readonly mime: string; readonly fileName: string; readonly download: boolean },
): Response {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Content-Type": file.mime,
  });
  if (file.mime !== "application/pdf") headers.set("Content-Security-Policy", MEDIA_CSP);
  const { ascii, encoded } = sanitizeDownloadFilename(file.fileName);
  headers.set(
    "Content-Disposition",
    `${file.download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encoded}`,
  );
  return streamThroughResponse(upstream, method, headers);
}

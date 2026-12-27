import { randomInt } from "node:crypto";
import {
  classifyTeraBoxFile,
  extractTeraBoxShareKey,
  normalizeTeraBoxShareUrl,
  TERABOX_SHARE_HOSTS,
  type TeraBoxErrorCode,
  type TeraBoxFileItem,
  type TeraBoxResolveResponse,
} from "./contracts.ts";
import { issueMediaCapability, tokenTtlMs } from "./tokens.ts";

/**
 * Server-only TeraBox public share resolver.
 * Uses only operator-configured session cookie(s) from process.env.TERABOX_COOKIES.
 * Never logs cookie values or bypasses CAPTCHA/verification challenges.
 */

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

/** Registrable TeraBox domains that may receive the operator session cookie (CDN/storage hosts never do). */
const FIRST_PARTY_DOMAINS = Array.from(new Set(TERABOX_SHARE_HOSTS.map((host) => host.replace(/^www\./, ""))));
const MAX_REDIRECTS = 10;
const MAX_FOLDER_DEPTH = 3;
const MAX_FILES_PER_SHARE = 50;
const MAX_LIST_REQUESTS = 10;
const REDIRECT_FAILURE_MESSAGE =
  "TeraBox kept redirecting instead of opening this link. The server's TeraBox cookie may be expired — refresh TERABOX_COOKIE and try again.";
const REQUEST_TIMEOUT_MS = 15_000;

const PAGE_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
  "Accept-Language": "en-US,en;q=0.9",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
  "Upgrade-Insecure-Requests": "1",
} as const;

export class TeraBoxResolverError extends Error {
  readonly code: TeraBoxErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly fallbackEligible: boolean;

  constructor(code: TeraBoxErrorCode, message: string, status = 400, retryable = false, fallbackEligible = false) {
    super(message);
    this.name = "TeraBoxResolverError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.fallbackEligible = fallbackEligible;
  }
}

export function isAllowedUpstreamHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host || host === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) {
    return false;
  }
  return ALLOWED_UPSTREAM_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export function isFirstPartyTeraBoxHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return FIRST_PARTY_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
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

/**
 * Parse operator-configured TeraBox cookie header(s) from TERABOX_COOKIE or TERABOX_COOKIES.
 * Each entry (separated by newlines or "||", optional leading "Cookie:") is either a Cookie
 * header that contains `ndus=...`, or a bare ndus value (8–1024 chars, no ";" or whitespace).
 * Anything else is dropped because TeraBox would treat it as logged out.
 */
export function parseConfiguredCookies(env: Record<string, string | undefined> = process.env): string[] {
  const raw = env.TERABOX_COOKIE?.trim() || env.TERABOX_COOKIES?.trim();
  if (!raw) return [];

  const entries = raw
    .split(/(?:\r?\n|\|\|)+/)
    .map((entry) => entry.replace(/^cookie:\s*/i, "").trim())
    .filter(Boolean);

  const normalized: string[] = [];
  for (const entry of entries) {
    if (/(?:^|;)\s*ndus=/.test(entry)) {
      normalized.push(entry);
    } else if (/^[^\s;]{8,1024}$/.test(entry)) {
      normalized.push(`ndus=${entry}`);
    }
  }
  return normalized;
}

export function pickRandomCookie(cookies: readonly string[]): string {
  if (cookies.length === 0) {
    throw new TeraBoxResolverError(
      "NOT_CONFIGURED",
      "TeraBox access is not configured on this server. Set TERABOX_COOKIE in the server environment.",
      503,
      false,
    );
  }
  if (cookies.length === 1) return cookies[0]!;
  return cookies[randomInt(cookies.length)]!;
}

function findBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start);
  if (startIndex === -1) return "";
  const contentStart = startIndex + start.length;
  const endIndex = source.indexOf(end, contentStart);
  if (endIndex === -1) return "";
  return source.slice(contentStart, endIndex);
}

export function extractPageTokens(html: string): { jsToken: string; logid: string; bdstoken: string } {
  const jsToken =
    findBetween(html, "fn%28%22", "%22%29") ||
    findBetween(html, 'fn("', '")') ||
    /jsToken["']?\s*[:=]\s*["']([A-Za-z0-9]{16,128})["']/.exec(html)?.[1] ||
    "";
  const logid =
    findBetween(html, "dp-logid=", "&") || /dp-logid["']?\s*[:=]\s*["']([0-9]{8,40})["']/.exec(html)?.[1] || "";
  const bdstoken =
    findBetween(html, 'bdstoken":"', '"') ||
    /bdstoken["']?\s*[:=]\s*["']([A-Za-z0-9]{8,128})["']/.exec(html)?.[1] ||
    "";

  return { jsToken, logid, bdstoken };
}

type FetchLike = typeof fetch;

function parseCookieMap(cookieHeader: string): Map<string, string> {
  const jar = new Map<string, string>();
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (name) jar.set(name, value);
  }
  return jar;
}

function serializeCookieMap(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

function readSetCookieHeaders(headers: Headers): string[] {
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

/** Merge upstream Set-Cookie pairs into the jar; names in `protectedNames` (operator ndus) are never touched. */
function applySetCookies(jar: Map<string, string>, headers: Headers, protectedNames: ReadonlySet<string>): void {
  for (const raw of readSetCookieHeaders(headers)) {
    const segments = raw.split(";");
    const pair = segments[0]?.trim();
    if (!pair) continue;
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) continue;

    const name = pair.slice(0, eqIndex).trim();
    const value = pair.slice(eqIndex + 1).trim();
    if (!name || protectedNames.has(name)) continue;

    const attrs = segments.slice(1).map((s) => s.trim().toLowerCase());
    const expired =
      value === "" ||
      attrs.some((attr) => attr === "max-age=0" || (attr.startsWith("expires=") && attr.includes("1970")));

    if (expired) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
}

function normalizeRedirectTarget(location: string, currentUrl: string): string {
  let nextUrl: URL;
  try {
    nextUrl = new URL(location, currentUrl);
  } catch {
    throw new TeraBoxResolverError("UPSTREAM_FAILED", "TeraBox returned an invalid redirect.", 502, false);
  }
  // Some TeraBox mirrors (e.g. teraboxapp.com) emit http:// redirect locations for TeraBox hosts.
  if (nextUrl.protocol === "http:" && isAllowedUpstreamHost(nextUrl.hostname)) {
    nextUrl.protocol = "https:";
  }
  return nextUrl.toString();
}

/** Follow redirects manually while enforcing the HTTPS TeraBox host allowlist and merging Set-Cookie across hops. */
async function fetchWithAllowedRedirects(
  initialUrl: string,
  headers: Record<string, string>,
  fetchImpl: FetchLike,
  signal?: AbortSignal,
): Promise<{ response: Response; finalUrl: string; cookieHeader: string }> {
  const { Cookie: initialCookie = "", ...baseHeaders } = headers;
  const cookieJar = parseCookieMap(initialCookie);
  const protectedNames = new Set(cookieJar.has("ndus") ? ["ndus"] : []);
  let currentUrl = initialUrl;
  const visitedStates = new Set<string>();
  const hopTrace: string[] = [];

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isSafeUpstreamUrl(currentUrl)) {
      throw new TeraBoxResolverError(
        "UPSTREAM_FAILED",
        "TeraBox redirected to an unrecognized host. The request was stopped for safety.",
        502,
        false,
        false,
      );
    }

    const currentCookieHeader = serializeCookieMap(cookieJar);
    const stateKey = `${currentUrl}|${currentCookieHeader}`;
    if (visitedStates.has(stateKey)) {
      console.warn("[terabox] redirect loop detected:", hopTrace.join(" -> "));
      throw new TeraBoxResolverError("UPSTREAM_FAILED", REDIRECT_FAILURE_MESSAGE, 502, false, true);
    }
    visitedStates.add(stateKey);

    const parsedCurrent = new URL(currentUrl);
    const firstParty = isFirstPartyTeraBoxHost(parsedCurrent.hostname);
    const requestHeaders: Record<string, string> = { ...baseHeaders };
    if (currentCookieHeader && firstParty) {
      requestHeaders.Cookie = currentCookieHeader;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });

    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: "GET",
        headers: requestHeaders,
        redirect: "manual",
        signal: controller.signal,
      });
    } catch {
      throw new TeraBoxResolverError(
        "UPSTREAM_FAILED",
        "Could not reach TeraBox right now. Check the link and try again.",
        502,
        true,
        true,
      );
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    }

    hopTrace.push(`${response.status} ${parsedCurrent.host}${parsedCurrent.pathname}`);
    const isRedirect = response.status >= 300 && response.status < 400;
    if (firstParty) applySetCookies(cookieJar, response.headers, protectedNames);

    if (isRedirect) {
      const location = response.headers.get("location");
      if (!location) break;
      currentUrl = normalizeRedirectTarget(location, currentUrl);
      continue;
    }

    return { response, finalUrl: currentUrl, cookieHeader: serializeCookieMap(cookieJar) };
  }

  console.warn("[terabox] too many redirects:", hopTrace.join(" -> "));
  throw new TeraBoxResolverError("UPSTREAM_FAILED", REDIRECT_FAILURE_MESSAGE, 502, false, true);
}

interface UpstreamListEntry {
  readonly fs_id?: string | number;
  readonly server_filename?: string;
  readonly path?: string;
  readonly size?: string | number;
  readonly isdir?: string | number;
  readonly category?: string | number;
  readonly dlink?: string;
  readonly thumbs?: {
    readonly url3?: string;
    readonly url2?: string;
    readonly url1?: string;
    readonly icon?: string;
  };
}

interface UpstreamListPayload {
  readonly errno?: number;
  readonly code?: number;
  readonly errmsg?: string;
  readonly list?: UpstreamListEntry[];
}

interface UpstreamShortUrlInfoPayload extends UpstreamListPayload {
  readonly shareid?: string | number;
  readonly uk?: string | number;
  readonly uk_str?: string;
}

function mapUpstreamErrno(errno: number, errmsg: string): TeraBoxResolverError {
  const lowered = errmsg.toLowerCase();
  if (
    errno === 4000020 ||
    errno === 400141 ||
    errno === 460020 ||
    errno === 460030 ||
    lowered.includes("verify") ||
    lowered.includes("captcha")
  ) {
    return new TeraBoxResolverError(
      "VERIFICATION_REQUIRED",
      "TeraBox requires manual verification for this link right now. Open it directly on TeraBox or try another public share link.",
      403,
      false,
    );
  }
  if (errno === -9 || errno === -12 || errno === 105 || lowered.includes("password") || lowered.includes("pwd")) {
    return new TeraBoxResolverError(
      "PASSWORD_REQUIRED",
      "This TeraBox share is password-protected. Enter the share password and try again.",
      403,
      false,
    );
  }
  if (
    errno === -1 ||
    errno === -7 ||
    errno === 2 ||
    errno === 31066 ||
    lowered.includes("not exist") ||
    lowered.includes("expired")
  ) {
    return new TeraBoxResolverError(
      "SHARE_NOT_FOUND",
      "This TeraBox share link was not found or has expired.",
      404,
      false,
    );
  }
  return new TeraBoxResolverError(
    "UPSTREAM_FAILED",
    errmsg ? `TeraBox refused the request (${errmsg}).` : "TeraBox could not return file details for this link.",
    502,
    true,
  );
}

interface ShareApiContext {
  readonly originHost: string;
  readonly surl: string;
  readonly siteReferer: string;
  readonly jsToken: string;
  readonly logid: string;
  readonly cookieHeader: string;
  readonly password?: string;
  readonly fetchImpl: FetchLike;
  readonly signal?: AbortSignal;
}

function shareApiParams(context: ShareApiContext): URLSearchParams {
  const params = new URLSearchParams({
    app_id: "250528",
    web: "1",
    channel: "dubox",
    clienttype: "0",
    jsToken: context.jsToken,
  });
  if (context.logid) params.set("dp-logid", context.logid);
  return params;
}

/** GET a TeraBox share JSON API with the page session cookie and map non-zero errno/code to a resolver error. */
async function fetchShareApiJson<T extends UpstreamListPayload>(
  context: ShareApiContext,
  path: string,
  params: URLSearchParams,
): Promise<T> {
  if (context.password) params.set("pwd", context.password);
  const { response } = await fetchWithAllowedRedirects(
    `https://${context.originHost}${path}?${params.toString()}`,
    {
      ...PAGE_HEADERS,
      Accept: "application/json, text/plain, */*",
      Referer: context.siteReferer,
      Cookie: context.cookieHeader,
    },
    context.fetchImpl,
    context.signal,
  );

  if (!response.ok) {
    throw new TeraBoxResolverError(
      "UPSTREAM_FAILED",
      `TeraBox returned HTTP ${response.status} while listing files.`,
      502,
      true,
    );
  }

  let data: T;
  try {
    data = (await response.json()) as T;
  } catch {
    throw new TeraBoxResolverError("UPSTREAM_FAILED", "TeraBox returned an unexpected response format.", 502, true);
  }

  const upstreamCode =
    typeof data.errno === "number" && data.errno !== 0
      ? data.errno
      : typeof data.code === "number" && data.code !== 0
        ? data.code
        : 0;
  if (upstreamCode !== 0) {
    throw mapUpstreamErrno(upstreamCode, data.errmsg ?? "");
  }
  return data;
}

/** Root listing plus share identity (shareid/uk) the way TeraBox's own share page loads it. */
async function fetchShortUrlInfo(
  context: ShareApiContext,
): Promise<{ entries: UpstreamListEntry[]; shareId: string | null; uk: string | null }> {
  const params = shareApiParams(context);
  params.set("shorturl", `1${context.surl}`);
  params.set("root", "1");
  params.set("scene", "");
  const data = await fetchShareApiJson<UpstreamShortUrlInfoPayload>(context, "/api/shorturlinfo", params);
  const digits = (value: unknown) => (/^\d{1,32}$/.test(String(value ?? "")) ? String(value) : null);
  return {
    entries: Array.isArray(data.list) ? data.list : [],
    shareId: digits(data.shareid),
    uk: digits(data.uk_str) ?? digits(data.uk),
  };
}

/** Subfolder listing; /share/list now answers "need verify" for the share root, so it is only used with dir=. */
async function fetchShareList(context: ShareApiContext, dir: string): Promise<UpstreamListEntry[]> {
  const params = shareApiParams(context);
  params.set("page", "1");
  params.set("num", String(MAX_FILES_PER_SHARE));
  params.set("by", "name");
  params.set("order", "asc");
  params.set("site_referer", context.siteReferer);
  params.set("shorturl", context.surl);
  params.set("root", "0");
  params.set("dir", dir);
  const data = await fetchShareApiJson<UpstreamListPayload>(context, "/share/list", params);
  return Array.isArray(data.list) ? data.list : [];
}

function buildStreamingUrl(originHost: string, uk: string, shareId: string, fsId: string, jsToken: string): string {
  // sign/timestamp are appended per request by the media proxy because they are time-bound.
  const params = new URLSearchParams({
    uk,
    shareid: shareId,
    type: "M3U8_AUTO_480",
    fid: fsId,
    jsToken,
    esl: "1",
    isplayer: "1",
    ehps: "1",
    clienttype: "0",
    app_id: "250528",
    web: "1",
    channel: "dubox",
  });
  return `https://${originHost}/share/streaming?${params.toString()}`;
}

function pickThumbnailUrl(entry: UpstreamListEntry): string | null {
  const candidates = [entry.thumbs?.url3, entry.thumbs?.url2, entry.thumbs?.url1, entry.thumbs?.icon];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && isSafeUpstreamUrl(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Share key in the form /share/list expects. `/s/1abc` and `/wap/s/1abc` paths carry an extra
 * leading "1"; `?surl=abc` is already in list form and is returned unchanged.
 */
function toListShareKey(parsed: URL): string | null {
  const key = extractTeraBoxShareKey(parsed);
  if (!key) return null;
  const fromQuery = key === parsed.searchParams.get("surl")?.trim();
  return !fromQuery && key.startsWith("1") && key.length > 5 ? key.slice(1) : key;
}

export interface ResolveTeraBoxOptions {
  readonly url: string;
  readonly password?: string;
  readonly clientIp: string;
  readonly env?: Record<string, string | undefined>;
  readonly fetchImpl?: FetchLike;
  readonly signal?: AbortSignal;
}

export async function resolveTeraBoxShare(options: ResolveTeraBoxOptions): Promise<TeraBoxResolveResponse> {
  const normalized = normalizeTeraBoxShareUrl(options.url);
  if (!normalized) {
    throw new TeraBoxResolverError("INVALID_URL", "Enter a valid public TeraBox share link.", 400, false);
  }

  const cookies = parseConfiguredCookies(options.env);
  const cookieHeader = pickRandomCookie(cookies);
  const fetchImpl = options.fetchImpl ?? fetch;

  // Step 1: Load share page and follow TeraBox redirects (falling back to canonical sharing mirrors
  // if the user's mirror link loops or resets TLS).
  const initialCleanSurl = toListShareKey(new URL(normalized.url)) ?? normalized.shareKey;

  const candidatePageUrls = Array.from(
    new Set([
      normalized.url,
      `https://www.terabox.app/sharing/link?surl=${encodeURIComponent(initialCleanSurl)}`,
      `https://www.1024terabox.com/sharing/link?surl=${encodeURIComponent(initialCleanSurl)}`,
    ]),
  );

  let pageResult: { response: Response; finalUrl: string; cookieHeader: string } | null = null;
  let lastError: unknown = null;

  for (const candidateUrl of candidatePageUrls) {
    try {
      pageResult = await fetchWithAllowedRedirects(
        candidateUrl,
        { ...PAGE_HEADERS, Cookie: cookieHeader },
        fetchImpl,
        options.signal,
      );
      break;
    } catch (error) {
      lastError = error;
      if (error instanceof TeraBoxResolverError && error.fallbackEligible) {
        continue;
      }
      throw error;
    }
  }

  if (!pageResult) {
    throw lastError instanceof Error
      ? lastError
      : new TeraBoxResolverError("UPSTREAM_FAILED", "Could not open the TeraBox share page.", 502, true);
  }

  if (!pageResult.response.ok) {
    if (pageResult.response.status === 404) {
      throw new TeraBoxResolverError("SHARE_NOT_FOUND", "This TeraBox share link was not found.", 404, false);
    }
    throw new TeraBoxResolverError(
      "UPSTREAM_FAILED",
      `Could not open the TeraBox share page (HTTP ${pageResult.response.status}).`,
      502,
      true,
    );
  }

  const finalParsed = new URL(pageResult.finalUrl);
  if (finalParsed.pathname.includes("/error/404")) {
    throw new TeraBoxResolverError(
      "SHARE_NOT_FOUND",
      "This TeraBox share link was not found or has expired.",
      404,
      false,
    );
  }
  if (/^\/(?:login|passport|account)/i.test(finalParsed.pathname)) {
    throw new TeraBoxResolverError(
      "UPSTREAM_FAILED",
      "TeraBox redirected to sign-in. Your TERABOX_COOKIE may have expired — paste a fresh cookie from a logged-in TeraBox tab.",
      502,
      false,
    );
  }

  const sessionCookieHeader = pageResult.cookieHeader || cookieHeader;
  const finalHost = finalParsed.hostname.toLowerCase();
  // Share APIs live on the host that served the page (e.g. dm.terabox.app); the session cookie is scoped to it.
  const apiHost = isFirstPartyTeraBoxHost(finalHost) ? finalHost : "www.terabox.app";

  const surl = toListShareKey(finalParsed) ?? initialCleanSurl;

  const html = await pageResult.response.text();
  const { jsToken, logid } = extractPageTokens(html);
  if (!jsToken) {
    if (/captcha|verify/i.test(html)) {
      throw new TeraBoxResolverError(
        "VERIFICATION_REQUIRED",
        "TeraBox asked for manual verification before loading this share.",
        403,
        false,
      );
    }
    throw new TeraBoxResolverError(
      "UPSTREAM_FAILED",
      "Could not extract session tokens from TeraBox. Check that TERABOX_COOKIE is fresh and valid.",
      502,
      true,
    );
  }

  // Step 2: Root entries from shorturlinfo, then shallow traversal of shared folders via /share/list.
  const apiContext: ShareApiContext = {
    originHost: apiHost,
    surl,
    siteReferer: pageResult.finalUrl,
    jsToken,
    logid,
    cookieHeader: sessionCookieHeader,
    password: options.password?.trim() || undefined,
    fetchImpl,
    signal: options.signal,
  };
  const shareInfo = await fetchShortUrlInfo(apiContext);

  const collectedFiles: UpstreamListEntry[] = [];
  const foldersQueue: Array<{ dir: string; depth: number }> = [];
  let skippedFolderError: TeraBoxResolverError | null = null;
  let listRequests = 1;

  const collectEntries = (entries: readonly UpstreamListEntry[], depth: number) => {
    for (const entry of entries) {
      if (collectedFiles.length >= MAX_FILES_PER_SHARE) break;
      const isDir = entry.isdir === 1 || entry.isdir === "1";
      if (!isDir) {
        collectedFiles.push(entry);
      } else if (depth < MAX_FOLDER_DEPTH && typeof entry.path === "string" && entry.path.startsWith("/")) {
        foldersQueue.push({ dir: entry.path, depth: depth + 1 });
      }
    }
  };

  collectEntries(shareInfo.entries, 0);

  while (foldersQueue.length > 0 && collectedFiles.length < MAX_FILES_PER_SHARE && listRequests < MAX_LIST_REQUESTS) {
    const current = foldersQueue.shift()!;
    listRequests += 1;
    try {
      collectEntries(await fetchShareList(apiContext, current.dir), current.depth);
    } catch (error) {
      // A verification wall on one subfolder should not discard files already found elsewhere in the share.
      if (error instanceof TeraBoxResolverError && error.code === "VERIFICATION_REQUIRED") {
        skippedFolderError = error;
        continue;
      }
      throw error;
    }
  }

  if (collectedFiles.length === 0) {
    throw (
      skippedFolderError ??
      new TeraBoxResolverError("NO_FILES", "No files were found in this TeraBox share link.", 404, false)
    );
  }

  // Step 3: Mint short-lived, IP-bound HMAC capability URLs for each file.
  let earliestExpiry = "";
  const mintMediaUrl = (record: Omit<Parameters<typeof issueMediaCapability>[0], "cookieHeader" | "clientIp">) => {
    const capability = issueMediaCapability(
      { ...record, cookieHeader: sessionCookieHeader, clientIp: options.clientIp },
      { env: options.env },
    );
    if (!earliestExpiry) earliestExpiry = capability.expiresAt;
    return `/api/downloads/terabox/media/${encodeURIComponent(capability.token)}`;
  };

  const files: TeraBoxFileItem[] = collectedFiles.map((entry, index) => {
    const name = (entry.server_filename?.trim() || `file-${index + 1}`).slice(0, 255);
    const path = typeof entry.path === "string" && entry.path.trim() ? entry.path.trim() : `/${name}`;
    const sizeBytes = Math.max(0, Number.parseInt(String(entry.size ?? 0), 10) || 0);
    const classified = classifyTeraBoxFile(name);
    const fsId = /^\d{1,32}$/.test(String(entry.fs_id ?? "")) ? String(entry.fs_id) : null;
    const dlink = typeof entry.dlink === "string" && isSafeUpstreamUrl(entry.dlink) ? entry.dlink : null;
    const fileRecord = { fileName: name, mime: classified.mime, sizeBytes };

    const downloadUrl = dlink ? mintMediaUrl({ ...fileRecord, upstreamUrl: dlink, mode: "download" }) : null;
    const streamUrl =
      dlink && classified.playableInline ? mintMediaUrl({ ...fileRecord, upstreamUrl: dlink, mode: "stream" }) : null;

    const isVideo = classified.kind === "video" || String(entry.category ?? "") === "1";
    const hlsUrl =
      isVideo && fsId && shareInfo.shareId && shareInfo.uk
        ? mintMediaUrl({
            fileName: name,
            mime: "application/vnd.apple.mpegurl",
            sizeBytes: 0,
            upstreamUrl: buildStreamingUrl(apiHost, shareInfo.uk, shareInfo.shareId, fsId, jsToken),
            mode: "hls",
          })
        : null;

    const rawThumb = pickThumbnailUrl(entry);
    const thumbnailUrl = rawThumb
      ? mintMediaUrl({
          fileName: `${name}.jpg`,
          mime: "image/jpeg",
          sizeBytes: 0,
          upstreamUrl: rawThumb,
          mode: "thumb",
        })
      : null;

    return {
      id: String(entry.fs_id ?? index + 1),
      name,
      path,
      sizeBytes,
      mime: classified.mime,
      kind: classified.kind,
      extension: classified.extension,
      playableInline: classified.playableInline,
      inlineHint: classified.inlineHint,
      thumbnailUrl,
      streamUrl,
      downloadUrl,
      hlsUrl,
    };
  });

  return {
    shareKey: surl,
    expiresAt: earliestExpiry || new Date(Date.now() + tokenTtlMs(options.env)).toISOString(),
    fileCount: files.length,
    files,
  };
}

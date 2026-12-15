export interface HarNameValue {
  name: string;
  value: string;
  comment?: string;
}

export interface HarCookie {
  name: string;
  value: string;
  path?: string;
  domain?: string;
  expires?: string | null;
  httpOnly?: boolean;
  secure?: boolean;
  comment?: string;
}

export interface HarPostDataParam {
  name: string;
  value?: string;
  fileName?: string;
  contentType?: string;
  comment?: string;
}

export interface HarPostData {
  mimeType: string;
  params?: HarPostDataParam[];
  text?: string;
  comment?: string;
}

export interface HarContent {
  size: number;
  compression?: number;
  mimeType?: string;
  text?: string;
  encoding?: string;
  comment?: string;
}

export interface HarTimings {
  blocked?: number;
  dns?: number;
  connect?: number;
  send?: number;
  wait?: number;
  receive?: number;
  ssl?: number;
  comment?: string;
}

export interface HarRequest {
  method: string;
  url: string;
  httpVersion?: string;
  cookies?: HarCookie[];
  headers?: HarNameValue[];
  queryString?: HarNameValue[];
  postData?: HarPostData;
  headersSize?: number;
  bodySize?: number;
  comment?: string;
}

export interface HarResponse {
  status: number;
  statusText?: string;
  httpVersion?: string;
  cookies?: HarCookie[];
  headers?: HarNameValue[];
  content?: HarContent;
  redirectURL?: string;
  headersSize?: number;
  bodySize?: number;
  _transferSize?: number;
  comment?: string;
}

export interface HarEntry {
  pageref?: string;
  startedDateTime?: string;
  time?: number;
  request: HarRequest;
  response: HarResponse;
  cache?: Record<string, unknown>;
  timings?: HarTimings;
  serverIPAddress?: string;
  connection?: string;
  _resourceType?: string;
  comment?: string;
}

export interface HarPage {
  startedDateTime?: string;
  id?: string;
  title?: string;
  pageTimings?: {
    onContentLoad?: number;
    onLoad?: number;
    comment?: string;
  };
  comment?: string;
}

export interface HarLog {
  version?: string;
  creator?: {
    name?: string;
    version?: string;
    comment?: string;
  };
  browser?: {
    name?: string;
    version?: string;
    comment?: string;
  };
  pages?: HarPage[];
  entries: HarEntry[];
  comment?: string;
}

export interface HarDocument {
  log: HarLog;
}

export type ResourceType = "fetch" | "js" | "css" | "img" | "doc" | "font" | "other";
export type StatusClass = "2xx" | "3xx" | "4xx" | "5xx" | "other";
export type DiagnosticKind = "failed-request" | "slow-ttfb" | "large-uncompressed" | "duplicate-get";
export type DiagnosticSeverity = "error" | "warning" | "info";

export interface NormalizedTimings {
  readonly blocked: number;
  readonly dns: number;
  readonly connect: number;
  /** Non-overlapping TCP connect duration (HAR 1.2 includes SSL inside connect). */
  readonly tcpConnect: number;
  readonly ssl: number;
  readonly send: number;
  /** Time to First Byte (TTFB). */
  readonly wait: number;
  readonly receive: number;
  readonly total: number;
}

export interface DiagnosticFlag {
  readonly kind: DiagnosticKind;
  readonly severity: DiagnosticSeverity;
  readonly entryIndex: number;
  readonly url: string;
  readonly label: string;
  readonly detail: string;
  readonly value?: number;
}

export interface NormalizedRequestBody {
  readonly text: string;
  readonly mimeType: string;
  readonly params: readonly HarNameValue[];
}

export interface NormalizedResponseBody {
  readonly text: string;
  readonly decodedText: string | null;
  readonly encoding: string | null;
  readonly mimeType: string;
  readonly size: number;
  readonly isBase64: boolean;
  readonly isBinary: boolean;
}

export interface NormalizedHarEntry {
  readonly index: number;
  readonly id: string;
  readonly startedDateTime: string;
  readonly startedMs: number;
  readonly startOffsetMs: number;
  readonly method: string;
  readonly url: string;
  readonly host: string;
  readonly path: string;
  readonly pathname: string;
  readonly queryString: readonly HarNameValue[];
  readonly httpVersion: string;
  readonly status: number;
  readonly statusText: string;
  readonly statusClass: StatusClass;
  readonly mimeType: string;
  readonly resourceType: ResourceType;
  readonly requestHeaders: readonly HarNameValue[];
  readonly responseHeaders: readonly HarNameValue[];
  readonly requestCookies: readonly HarCookie[];
  readonly responseCookies: readonly HarCookie[];
  readonly requestBodySize: number;
  readonly responseBodySize: number;
  readonly transferSize: number;
  readonly contentEncoding: string | null;
  readonly requestBody: NormalizedRequestBody | null;
  readonly responseBody: NormalizedResponseBody | null;
  readonly timings: NormalizedTimings;
  readonly serverIPAddress: string;
  readonly pageref: string | null;
  readonly duplicateCount: number;
  readonly isDuplicate: boolean;
  readonly diagnostics: readonly DiagnosticFlag[];
  readonly raw: HarEntry;
}

export interface DomainBreakdown {
  readonly host: string;
  readonly count: number;
  readonly errors: number;
  readonly transferBytes: number;
  readonly totalTimeMs: number;
  readonly avgTimeMs: number;
}

export interface SlowRequestRef {
  readonly entryIndex: number;
  readonly method: string;
  readonly url: string;
  readonly totalMs: number;
  readonly ttfbMs: number;
}

export interface HarSummary {
  readonly harVersion: string;
  readonly creator: string;
  readonly pageTitle: string | null;
  readonly totalRequests: number;
  readonly failedRequests: number;
  readonly totalTransferBytes: number;
  readonly totalUncompressedBytes: number;
  readonly captureStartMs: number;
  readonly captureSpanMs: number;
  readonly slowestRequest: SlowRequestRef | null;
  readonly slowestTtfb: SlowRequestRef | null;
  readonly domains: readonly DomainBreakdown[];
  readonly resourceCounts: Readonly<Record<ResourceType, number>>;
  readonly statusCounts: Readonly<Record<StatusClass, number>>;
  readonly diagnostics: readonly DiagnosticFlag[];
}

export interface ParsedHar {
  readonly raw: HarDocument;
  readonly entries: readonly NormalizedHarEntry[];
  readonly summary: HarSummary;
  readonly warnings: readonly string[];
}

export class HarParseError extends Error {
  readonly code: "EMPTY_INPUT" | "INVALID_JSON" | "INVALID_HAR_STRUCTURE";
  readonly recovery: string;

  constructor(code: "EMPTY_INPUT" | "INVALID_JSON" | "INVALID_HAR_STRUCTURE", message: string, recovery: string) {
    super(message);
    this.name = "HarParseError";
    this.code = code;
    this.recovery = recovery;
  }
}

export const SLOW_TTFB_THRESHOLD_MS = 800;
export const LARGE_UNCOMPRESSED_THRESHOLD_BYTES = 100 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePositiveMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100) / 100;
}

function normalizePositiveBytes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

function normalizeNameValueArray(value: unknown): HarNameValue[] {
  if (!Array.isArray(value)) return [];
  const items: HarNameValue[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const name = typeof item.name === "string" ? item.name : "";
    const val = typeof item.value === "string" ? item.value : item.value == null ? "" : String(item.value);
    if (!name && !val) continue;
    items.push({ name, value: val });
  }
  return items;
}

function normalizeCookieArray(value: unknown): HarCookie[] {
  if (!Array.isArray(value)) return [];
  const items: HarCookie[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const name = typeof item.name === "string" ? item.name : "";
    const val = typeof item.value === "string" ? item.value : item.value == null ? "" : String(item.value);
    if (!name && !val) continue;
    items.push({
      name,
      value: val,
      path: typeof item.path === "string" ? item.path : undefined,
      domain: typeof item.domain === "string" ? item.domain : undefined,
      expires: typeof item.expires === "string" ? item.expires : null,
      httpOnly: typeof item.httpOnly === "boolean" ? item.httpOnly : undefined,
      secure: typeof item.secure === "boolean" ? item.secure : undefined,
    });
  }
  return items;
}

function findHeaderValue(headers: readonly HarNameValue[], targetName: string): string | null {
  const lower = targetName.toLowerCase();
  for (const header of headers) {
    if (header.name.toLowerCase() === lower) {
      return header.value;
    }
  }
  return null;
}

function cleanMimeType(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.split(";")[0]?.trim().toLowerCase() ?? "";
}

export function isTextLikeMime(mimeType: string): boolean {
  const mime = cleanMimeType(mimeType);
  if (!mime) return true;
  if (mime.startsWith("text/")) return true;
  return (
    mime.includes("json") ||
    mime.includes("xml") ||
    mime.includes("javascript") ||
    mime.includes("ecmascript") ||
    mime.includes("x-www-form-urlencoded") ||
    mime.includes("graphql") ||
    mime.includes("svg") ||
    mime.includes("yaml") ||
    mime.includes("csv")
  );
}

export function decodeBase64Utf8(base64: string): string | null {
  const cleaned = base64.replace(/\s+/g, "");
  if (!cleaned) return "";
  try {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(cleaned, "base64").toString("utf-8");
    }
    if (typeof atob === "function") {
      const binary = atob(cleaned);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
  } catch {
    return null;
  }
  return null;
}

export function encodeBase64Utf8(text: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(text, "utf-8").toString("base64");
  }
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function classifyStatus(status: number): StatusClass {
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500 && status < 600) return "5xx";
  return "other";
}

function classifyResourceType(
  rawResourceType: string | undefined,
  mimeType: string,
  pathname: string,
  requestHeaders: readonly HarNameValue[],
  method: string,
): ResourceType {
  const hint = rawResourceType?.trim().toLowerCase() ?? "";
  if (hint === "xhr" || hint === "fetch") return "fetch";
  if (hint === "script") return "js";
  if (hint === "stylesheet") return "css";
  if (hint === "image") return "img";
  if (hint === "document") return "doc";
  if (hint === "font") return "font";

  const secFetchDest = findHeaderValue(requestHeaders, "sec-fetch-dest")?.toLowerCase() ?? "";
  if (secFetchDest === "script") return "js";
  if (secFetchDest === "style") return "css";
  if (secFetchDest === "image") return "img";
  if (secFetchDest === "document" || secFetchDest === "iframe") return "doc";
  if (secFetchDest === "font") return "font";

  const mime = cleanMimeType(mimeType);
  if (mime.includes("json") || mime.includes("graphql") || mime === "application/xml" || mime === "text/xml") {
    return "fetch";
  }
  if (mime.includes("javascript") || mime.includes("ecmascript")) return "js";
  if (mime === "text/css") return "css";
  if (mime.startsWith("image/")) return "img";
  if (mime === "text/html" || mime === "application/xhtml+xml") return "doc";
  if (mime.startsWith("font/") || mime.includes("woff") || mime.includes("ttf") || mime.includes("opentype")) {
    return "font";
  }

  const lowerPath = pathname.toLowerCase();
  if (/\.(?:mjs|cjs|js)(?:$|\?)/.test(lowerPath)) return "js";
  if (/\.css(?:$|\?)/.test(lowerPath)) return "css";
  if (/\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp)(?:$|\?)/.test(lowerPath)) return "img";
  if (/\.(?:woff2?|ttf|otf|eot)(?:$|\?)/.test(lowerPath)) return "font";
  if (/\.(?:html?|xhtml)(?:$|\?)/.test(lowerPath)) return "doc";

  const xRequestedWith = findHeaderValue(requestHeaders, "x-requested-with")?.toLowerCase() ?? "";
  if (xRequestedWith === "xmlhttprequest" || secFetchDest === "empty" || method !== "GET") {
    return "fetch";
  }

  return "other";
}

function parseUrlParts(rawUrl: string): {
  host: string;
  path: string;
  pathname: string;
  queryParams: HarNameValue[];
} {
  try {
    const parsed = new URL(rawUrl);
    const queryParams: HarNameValue[] = [];
    parsed.searchParams.forEach((value, name) => {
      queryParams.push({ name, value });
    });
    return {
      host: parsed.hostname || "(unknown)",
      path: `${parsed.pathname}${parsed.search}` || "/",
      pathname: parsed.pathname || "/",
      queryParams,
    };
  } catch {
    return {
      host: "(unknown)",
      path: rawUrl || "/",
      pathname: rawUrl.split("?")[0] || "/",
      queryParams: [],
    };
  }
}

function normalizeTimings(rawTimings: HarTimings | undefined, rawEntryTime: unknown): NormalizedTimings {
  const blocked = normalizePositiveMs(rawTimings?.blocked);
  const dns = normalizePositiveMs(rawTimings?.dns);
  const connect = normalizePositiveMs(rawTimings?.connect);
  const ssl = normalizePositiveMs(rawTimings?.ssl);
  // W3C HAR 1.2: ssl time is also included in connect when both are reported.
  const tcpConnect = ssl > 0 && connect >= ssl ? Math.round((connect - ssl) * 100) / 100 : connect;
  const send = normalizePositiveMs(rawTimings?.send);
  const wait = normalizePositiveMs(rawTimings?.wait);
  const receive = normalizePositiveMs(rawTimings?.receive);

  const phaseSum = Math.round((blocked + dns + tcpConnect + ssl + send + wait + receive) * 100) / 100;
  const reportedTotal = normalizePositiveMs(rawEntryTime);
  const total = reportedTotal > 0 ? reportedTotal : phaseSum;

  return {
    blocked,
    dns,
    connect,
    tcpConnect,
    ssl,
    send,
    wait,
    receive,
    total,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = ((ms % 60_000) / 1000).toFixed(1);
  return `${minutes}m ${seconds}s`;
}

/**
 * Parses and normalizes a W3C HAR 1.2 JSON capture, handling Chrome, Firefox,
 * Safari, and Edge export quirks (negative/missing timings, negative sizes,
 * base64-encoded bodies, and missing `pages` arrays).
 */
export function parseHar(input: string): ParsedHar {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new HarParseError(
      "EMPTY_INPUT",
      "HAR input is empty.",
      "Upload a .har or .har.gz file, paste HAR JSON, or load the built-in sample capture.",
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Syntax error";
    throw new HarParseError(
      "INVALID_JSON",
      `Could not parse HAR JSON: ${detail}`,
      "Check that the file is a valid .har JSON export from browser DevTools (or decompress .har.gz before pasting).",
    );
  }

  if (!isRecord(parsedJson) || !isRecord(parsedJson.log) || !Array.isArray(parsedJson.log.entries)) {
    throw new HarParseError(
      "INVALID_HAR_STRUCTURE",
      'Invalid HAR 1.2 structure: expected an object with "log.entries" array.',
      'Export a HAR file from Chrome, Firefox, Safari, or Edge DevTools Network tab ("Save all as HAR with content").',
    );
  }

  const rawDoc = parsedJson as unknown as HarDocument;
  const log = rawDoc.log;
  const warnings: string[] = [];

  if (!Array.isArray(log.pages) || log.pages.length === 0) {
    warnings.push("Capture has no pages metadata; timeline offsets were derived from entry timestamps.");
  }

  // Filter valid entry objects while tracking malformed ones gracefully.
  const validRawEntries: HarEntry[] = [];
  for (const candidate of log.entries) {
    if (isRecord(candidate) && isRecord(candidate.request) && isRecord(candidate.response)) {
      validRawEntries.push(candidate as HarEntry);
    }
  }
  if (validRawEntries.length !== log.entries.length) {
    warnings.push(`Skipped ${log.entries.length - validRawEntries.length} malformed entries missing request/response.`);
  }

  // First pass: timestamps and duplicate URL detection.
  const parsedTimestamps = validRawEntries.map((entry) => {
    const rawDate = typeof entry.startedDateTime === "string" ? entry.startedDateTime : "";
    const ms = rawDate ? Date.parse(rawDate) : Number.NaN;
    return Number.isFinite(ms) ? ms : 0;
  });
  const positiveTimestamps = parsedTimestamps.filter((ms) => ms > 0);
  const captureStartMs = positiveTimestamps.length > 0 ? Math.min(...positiveTimestamps) : 0;

  const duplicateCounts = new Map<string, number>();
  for (const entry of validRawEntries) {
    const method = (typeof entry.request.method === "string" ? entry.request.method : "GET").toUpperCase();
    const url = typeof entry.request.url === "string" ? entry.request.url : "";
    const key = `${method} ${url}`;
    duplicateCounts.set(key, (duplicateCounts.get(key) ?? 0) + 1);
  }

  let normalizedNegativeTimingsCount = 0;
  const allDiagnostics: DiagnosticFlag[] = [];
  const entries: NormalizedHarEntry[] = [];

  const resourceCounts: Record<ResourceType, number> = {
    fetch: 0,
    js: 0,
    css: 0,
    img: 0,
    doc: 0,
    font: 0,
    other: 0,
  };
  const statusCounts: Record<StatusClass, number> = {
    "2xx": 0,
    "3xx": 0,
    "4xx": 0,
    "5xx": 0,
    other: 0,
  };

  const domainMap = new Map<
    string,
    { host: string; count: number; errors: number; transferBytes: number; totalTimeMs: number }
  >();

  let failedRequests = 0;
  let totalTransferBytes = 0;
  let totalUncompressedBytes = 0;
  let captureSpanMs = 0;
  let slowestRequest: SlowRequestRef | null = null;
  let slowestTtfb: SlowRequestRef | null = null;

  for (let index = 0; index < validRawEntries.length; index += 1) {
    const rawEntry = validRawEntries[index]!;
    const req = rawEntry.request;
    const res = rawEntry.response;

    const method = (typeof req.method === "string" && req.method.trim() ? req.method.trim() : "GET").toUpperCase();
    const url = typeof req.url === "string" ? req.url : "";
    const urlParts = parseUrlParts(url);
    const requestHeaders = normalizeNameValueArray(req.headers);
    const responseHeaders = normalizeNameValueArray(res.headers);
    const requestCookies = normalizeCookieArray(req.cookies);
    const responseCookies = normalizeCookieArray(res.cookies);

    const harQueryString = normalizeNameValueArray(req.queryString);
    const queryString = harQueryString.length > 0 ? harQueryString : urlParts.queryParams;

    const status =
      typeof res.status === "number" && Number.isFinite(res.status) && res.status >= 0 ? Math.trunc(res.status) : 0;
    const statusText = typeof res.statusText === "string" ? res.statusText : "";
    const statusClass = classifyStatus(status);

    const rawMime =
      (typeof res.content?.mimeType === "string" && res.content.mimeType) ||
      findHeaderValue(responseHeaders, "content-type") ||
      "";
    const mimeType = cleanMimeType(rawMime);
    const resourceType = classifyResourceType(
      rawEntry._resourceType,
      mimeType,
      urlParts.pathname,
      requestHeaders,
      method,
    );

    const contentEncodingRaw = findHeaderValue(responseHeaders, "content-encoding");
    const contentEncoding =
      contentEncodingRaw && contentEncodingRaw.trim().toLowerCase() !== "identity"
        ? contentEncodingRaw.trim().toLowerCase()
        : null;

    if (rawEntry.timings && Object.values(rawEntry.timings).some((val) => typeof val === "number" && val < 0)) {
      normalizedNegativeTimingsCount += 1;
    }

    const timings = normalizeTimings(rawEntry.timings, rawEntry.time);
    const startedMs = parsedTimestamps[index] ?? 0;
    const startOffsetMs =
      startedMs > 0 && captureStartMs > 0 ? Math.max(0, Math.round((startedMs - captureStartMs) * 100) / 100) : 0;

    // Sizes (normalize -1 / negative / missing sizes cleanly).
    const requestBodyText = typeof req.postData?.text === "string" ? req.postData.text : "";
    const requestBodyParams = normalizeNameValueArray(req.postData?.params);
    const requestBody =
      req.postData && (requestBodyText.length > 0 || requestBodyParams.length > 0)
        ? {
            text: requestBodyText,
            mimeType:
              typeof req.postData.mimeType === "string" && req.postData.mimeType
                ? req.postData.mimeType
                : (findHeaderValue(requestHeaders, "content-type") ?? "text/plain"),
            params: requestBodyParams,
          }
        : null;

    const requestBodySize =
      normalizePositiveBytes(req.bodySize) ||
      (requestBodyText ? new TextEncoder().encode(requestBodyText).byteLength : 0);

    const rawContentText = typeof res.content?.text === "string" ? res.content.text : "";
    const rawContentEncoding =
      typeof res.content?.encoding === "string" && res.content.encoding.trim()
        ? res.content.encoding.trim().toLowerCase()
        : null;
    const isBase64 = rawContentEncoding === "base64";
    const textLike = isTextLikeMime(mimeType);
    const isBinary =
      !textLike &&
      (isBase64 ||
        mimeType.startsWith("image/") ||
        mimeType.startsWith("font/") ||
        mimeType.startsWith("audio/") ||
        mimeType.startsWith("video/") ||
        mimeType === "application/octet-stream" ||
        mimeType === "application/pdf");

    let decodedText: string | null = null;
    if (rawContentText) {
      if (isBase64) {
        decodedText = textLike ? decodeBase64Utf8(rawContentText) : null;
      } else {
        decodedText = rawContentText;
      }
    }

    const reportedContentSize = normalizePositiveBytes(res.content?.size);
    const reportedBodySize = normalizePositiveBytes(res.bodySize);
    const reportedHeadersSize = normalizePositiveBytes(res.headersSize);
    const reportedTransferSize = normalizePositiveBytes(res._transferSize);

    const computedDecodedBytes = decodedText ? new TextEncoder().encode(decodedText).byteLength : 0;
    const responseBodySize = reportedContentSize || reportedBodySize || computedDecodedBytes;

    let transferSize = reportedTransferSize;
    if (transferSize === 0) {
      if (reportedBodySize > 0) {
        transferSize = reportedBodySize + reportedHeadersSize;
      } else if (reportedContentSize > 0) {
        transferSize = reportedContentSize + reportedHeadersSize;
      } else {
        transferSize = computedDecodedBytes + reportedHeadersSize;
      }
    }

    const responseBody: NormalizedResponseBody | null =
      rawContentText.length > 0 || reportedContentSize > 0
        ? {
            text: rawContentText,
            decodedText,
            encoding: rawContentEncoding,
            mimeType: mimeType || "application/octet-stream",
            size: responseBodySize,
            isBase64,
            isBinary,
          }
        : null;

    const duplicateCount = duplicateCounts.get(`${method} ${url}`) ?? 1;
    const isDuplicate = duplicateCount > 1;

    // Entry-level diagnostics
    const entryDiagnostics: DiagnosticFlag[] = [];
    if (status >= 400) {
      failedRequests += 1;
      entryDiagnostics.push({
        kind: "failed-request",
        severity: status >= 500 ? "error" : "warning",
        entryIndex: index,
        url,
        label: `HTTP ${status}${statusText ? ` ${statusText}` : ""}`,
        detail:
          status >= 500
            ? `Server error (${status}) returned by ${urlParts.host}.`
            : `Client error (${status}) returned for ${method} ${urlParts.pathname}.`,
        value: status,
      });
    }
    if (timings.wait > SLOW_TTFB_THRESHOLD_MS) {
      entryDiagnostics.push({
        kind: "slow-ttfb",
        severity: timings.wait > 2000 ? "error" : "warning",
        entryIndex: index,
        url,
        label: `Slow TTFB (${formatDuration(timings.wait)})`,
        detail: `Server took ${formatDuration(timings.wait)} before sending the first byte (threshold: ${SLOW_TTFB_THRESHOLD_MS} ms).`,
        value: timings.wait,
      });
    }
    if (textLike && responseBodySize > LARGE_UNCOMPRESSED_THRESHOLD_BYTES && !contentEncoding) {
      entryDiagnostics.push({
        kind: "large-uncompressed",
        severity: "warning",
        entryIndex: index,
        url,
        label: `Large uncompressed text (${formatBytes(responseBodySize)})`,
        detail: `Text payload exceeds 100 KB without gzip, Brotli, or zstd Content-Encoding compression.`,
        value: responseBodySize,
      });
    }
    if (method === "GET" && isDuplicate) {
      entryDiagnostics.push({
        kind: "duplicate-get",
        severity: "info",
        entryIndex: index,
        url,
        label: `Duplicate GET (×${duplicateCount})`,
        detail: `Identical GET URL was requested ${duplicateCount} times during this capture; consider caching or deduplication.`,
        value: duplicateCount,
      });
    }

    for (const flag of entryDiagnostics) {
      allDiagnostics.push(flag);
    }

    // Aggregate summary metrics
    resourceCounts[resourceType] += 1;
    statusCounts[statusClass] += 1;
    totalTransferBytes += transferSize;
    totalUncompressedBytes += responseBodySize;

    const endOffset = startOffsetMs + timings.total;
    if (endOffset > captureSpanMs) {
      captureSpanMs = Math.round(endOffset * 100) / 100;
    }

    const ref: SlowRequestRef = {
      entryIndex: index,
      method,
      url,
      totalMs: timings.total,
      ttfbMs: timings.wait,
    };
    if (!slowestRequest || timings.total > slowestRequest.totalMs) {
      slowestRequest = ref;
    }
    if (!slowestTtfb || timings.wait > slowestTtfb.ttfbMs) {
      slowestTtfb = ref;
    }

    const domainAcc = domainMap.get(urlParts.host) ?? {
      host: urlParts.host,
      count: 0,
      errors: 0,
      transferBytes: 0,
      totalTimeMs: 0,
    };
    domainAcc.count += 1;
    if (status >= 400) domainAcc.errors += 1;
    domainAcc.transferBytes += transferSize;
    domainAcc.totalTimeMs = Math.round((domainAcc.totalTimeMs + timings.total) * 100) / 100;
    domainMap.set(urlParts.host, domainAcc);

    entries.push({
      index,
      id: `entry-${index}`,
      startedDateTime: typeof rawEntry.startedDateTime === "string" ? rawEntry.startedDateTime : "",
      startedMs,
      startOffsetMs,
      method,
      url,
      host: urlParts.host,
      path: urlParts.path,
      pathname: urlParts.pathname,
      queryString,
      httpVersion:
        (typeof res.httpVersion === "string" && res.httpVersion) ||
        (typeof req.httpVersion === "string" && req.httpVersion) ||
        "HTTP/1.1",
      status,
      statusText,
      statusClass,
      mimeType,
      resourceType,
      requestHeaders,
      responseHeaders,
      requestCookies,
      responseCookies,
      requestBodySize,
      responseBodySize,
      transferSize,
      contentEncoding,
      requestBody,
      responseBody,
      timings,
      serverIPAddress: typeof rawEntry.serverIPAddress === "string" ? rawEntry.serverIPAddress : "",
      pageref: typeof rawEntry.pageref === "string" ? rawEntry.pageref : null,
      duplicateCount,
      isDuplicate,
      diagnostics: entryDiagnostics,
      raw: rawEntry,
    });
  }

  if (normalizedNegativeTimingsCount > 0) {
    warnings.push(
      `Normalized negative or omitted HAR timing fields (-1) to 0 ms across ${normalizedNegativeTimingsCount} ${normalizedNegativeTimingsCount === 1 ? "entry" : "entries"}.`,
    );
  }

  const domains: DomainBreakdown[] = Array.from(domainMap.values())
    .map((item) => ({
      ...item,
      avgTimeMs: item.count > 0 ? Math.round((item.totalTimeMs / item.count) * 100) / 100 : 0,
    }))
    .sort((a, b) => b.count - a.count || b.transferBytes - a.transferBytes);

  const creatorName = typeof log.creator?.name === "string" ? log.creator.name : "Unknown";
  const creatorVersion = typeof log.creator?.version === "string" ? log.creator.version : "";
  const creator = creatorVersion ? `${creatorName} ${creatorVersion}` : creatorName;
  const pageTitle =
    Array.isArray(log.pages) && typeof log.pages[0]?.title === "string" && log.pages[0].title.trim()
      ? log.pages[0].title.trim()
      : null;

  return {
    raw: rawDoc,
    entries,
    summary: {
      harVersion: typeof log.version === "string" && log.version ? log.version : "1.2",
      creator,
      pageTitle,
      totalRequests: entries.length,
      failedRequests,
      totalTransferBytes,
      totalUncompressedBytes,
      captureStartMs,
      captureSpanMs,
      slowestRequest,
      slowestTtfb,
      domains,
      resourceCounts,
      statusCounts,
      diagnostics: allDiagnostics,
    },
    warnings,
  };
}

/**
 * Realistic built-in sample HAR 1.2 capture showcasing normal API requests,
 * slow TTFB, 401/500 failures, duplicate GET calls, large uncompressed JSON,
 * Bearer JWT authorization, session cookies, and an api_key query parameter.
 */
const SAMPLE_HAR_DOCUMENT: HarDocument = {
  log: {
    version: "1.2",
    creator: {
      name: "Chrome DevTools",
      version: "131.0",
    },
    pages: [
      {
        startedDateTime: "2026-12-14T10:15:00.000Z",
        id: "page_1",
        title: "Northstar Cloud — Workspace Dashboard",
        pageTimings: {
          onContentLoad: 410,
          onLoad: 2480,
        },
      },
    ],
    entries: [
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.000Z",
        time: 142,
        _resourceType: "document",
        serverIPAddress: "203.0.113.14",
        request: {
          method: "GET",
          url: "https://app.northstar.example/dashboard",
          httpVersion: "h2",
          cookies: [{ name: "ns_session", value: "sess_9f8a7c6b5d4e3f2a1b0c9d8e" }],
          headers: [
            { name: "Host", value: "app.northstar.example" },
            { name: "Accept", value: "text/html,application/xhtml+xml" },
            { name: "Cookie", value: "ns_session=sess_9f8a7c6b5d4e3f2a1b0c9d8e; theme=light" },
            { name: "User-Agent", value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
          ],
          queryString: [],
          headersSize: 312,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          cookies: [
            {
              name: "ns_session",
              value: "sess_9f8a7c6b5d4e3f2a1b0c9d8e",
              httpOnly: true,
              secure: true,
              path: "/",
            },
          ],
          headers: [
            { name: "Content-Type", value: "text/html; charset=utf-8" },
            { name: "Content-Encoding", value: "br" },
            { name: "Set-Cookie", value: "ns_session=sess_9f8a7c6b5d4e3f2a1b0c9d8e; Path=/; HttpOnly; Secure" },
            { name: "Cache-Control", value: "private, no-cache" },
          ],
          content: {
            size: 18420,
            mimeType: "text/html",
            text: '<!doctype html><html><head><title>Northstar Cloud</title></head><body><div id="root"></div></body></html>',
          },
          redirectURL: "",
          headersSize: 280,
          bodySize: 6140,
          _transferSize: 6420,
        },
        timings: {
          blocked: 8,
          dns: 14,
          connect: 34,
          ssl: 22,
          send: 2,
          wait: 68,
          receive: 16,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.155Z",
        time: 96,
        _resourceType: "script",
        serverIPAddress: "198.51.100.42",
        request: {
          method: "GET",
          url: "https://cdn.northstar.example/assets/dashboard.bundle.js",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Accept", value: "*/*" },
            { name: "Accept-Encoding", value: "gzip, deflate, br" },
          ],
          queryString: [],
          headersSize: 180,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "application/javascript; charset=utf-8" },
            { name: "Content-Encoding", value: "br" },
            { name: "Cache-Control", value: "public, max-age=31536000, immutable" },
          ],
          content: {
            size: 142800,
            mimeType: "application/javascript",
            text: "export function bootDashboard(){return {ready:true,version:'4.12.0'};}",
          },
          redirectURL: "",
          headersSize: 210,
          bodySize: 41200,
          _transferSize: 41410,
        },
        timings: {
          blocked: 4,
          dns: 11,
          connect: 26,
          ssl: 16,
          send: 1,
          wait: 32,
          receive: 22,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.165Z",
        time: 64,
        _resourceType: "stylesheet",
        serverIPAddress: "198.51.100.42",
        request: {
          method: "GET",
          url: "https://cdn.northstar.example/assets/app.css",
          httpVersion: "h2",
          cookies: [],
          headers: [{ name: "Accept", value: "text/css,*/*;q=0.1" }],
          queryString: [],
          headersSize: 160,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "text/css; charset=utf-8" },
            { name: "Content-Encoding", value: "gzip" },
          ],
          content: {
            size: 28400,
            mimeType: "text/css",
            text: ":root{--brand:#0066ff;--bg:#ffffff;}body{margin:0;font-family:system-ui,sans-serif;}",
          },
          redirectURL: "",
          headersSize: 195,
          bodySize: 7850,
          _transferSize: 8045,
        },
        timings: {
          blocked: 3,
          dns: -1,
          connect: -1,
          ssl: -1,
          send: 1,
          wait: 44,
          receive: 16,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.280Z",
        time: 188,
        _resourceType: "fetch",
        serverIPAddress: "203.0.113.88",
        request: {
          method: "GET",
          url: "https://api.northstar.example/v1/session/me",
          httpVersion: "h2",
          cookies: [
            { name: "ns_session", value: "sess_9f8a7c6b5d4e3f2a1b0c9d8e" },
            { name: "csrf_token", value: "csrf_77aa99bbccddeeff" },
          ],
          headers: [
            { name: "Accept", value: "application/json" },
            {
              name: "Authorization",
              value:
                "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfODQyMSIsImVtYWlsIjoiYWxpY2VAbm9ydGhzdGFyLmV4YW1wbGUiLCJyb2xlIjoiYWRtaW4ifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
            },
            { name: "Cookie", value: "ns_session=sess_9f8a7c6b5d4e3f2a1b0c9d8e; csrf_token=csrf_77aa99bbccddeeff" },
            { name: "X-CSRF-Token", value: "csrf_77aa99bbccddeeff" },
          ],
          queryString: [],
          headersSize: 640,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "application/json; charset=utf-8" },
            { name: "Content-Encoding", value: "gzip" },
          ],
          content: {
            size: 312,
            mimeType: "application/json",
            text: JSON.stringify({
              id: "usr_8421",
              name: "Alice Mercer",
              email: "alice@northstar.example",
              role: "admin",
              workspace: "northstar-prod",
              refresh_token: "rt_live_88f12c9a4b7e3d10aa99bb88",
            }),
          },
          redirectURL: "",
          headersSize: 220,
          bodySize: 245,
          _transferSize: 465,
        },
        timings: {
          blocked: 5,
          dns: 9,
          connect: 28,
          ssl: 18,
          send: 2,
          wait: 132,
          receive: 12,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.320Z",
        time: 215,
        _resourceType: "fetch",
        serverIPAddress: "203.0.113.88",
        request: {
          method: "GET",
          url: "https://api.northstar.example/v1/projects?org=northstar&api_key=ns_live_49a8c7e6f5b4a3d2c1e0",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Accept", value: "application/json" },
            { name: "X-Api-Key", value: "ns_live_49a8c7e6f5b4a3d2c1e0" },
          ],
          queryString: [
            { name: "org", value: "northstar" },
            { name: "api_key", value: "ns_live_49a8c7e6f5b4a3d2c1e0" },
          ],
          headersSize: 290,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "application/json; charset=utf-8" },
            { name: "Content-Encoding", value: "gzip" },
          ],
          content: {
            size: 1120,
            mimeType: "application/json",
            text: JSON.stringify({
              org: "northstar",
              projects: [
                { id: "prj_01", name: "Checkout API", status: "healthy", region: "us-east-1" },
                { id: "prj_02", name: "Search Indexer", status: "degraded", region: "eu-west-1" },
                { id: "prj_03", name: "Billing Worker", status: "healthy", region: "us-east-1" },
              ],
            }),
          },
          redirectURL: "",
          headersSize: 210,
          bodySize: 540,
          _transferSize: 750,
        },
        timings: {
          blocked: 4,
          dns: -1,
          connect: -1,
          ssl: -1,
          send: 2,
          wait: 194,
          receive: 15,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.410Z",
        time: 204,
        _resourceType: "fetch",
        serverIPAddress: "203.0.113.88",
        request: {
          method: "GET",
          url: "https://api.northstar.example/v1/projects?org=northstar&api_key=ns_live_49a8c7e6f5b4a3d2c1e0",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Accept", value: "application/json" },
            { name: "X-Api-Key", value: "ns_live_49a8c7e6f5b4a3d2c1e0" },
          ],
          queryString: [
            { name: "org", value: "northstar" },
            { name: "api_key", value: "ns_live_49a8c7e6f5b4a3d2c1e0" },
          ],
          headersSize: 290,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "application/json; charset=utf-8" },
            { name: "Content-Encoding", value: "gzip" },
          ],
          content: {
            size: 1120,
            mimeType: "application/json",
            text: JSON.stringify({
              org: "northstar",
              projects: [
                { id: "prj_01", name: "Checkout API", status: "healthy", region: "us-east-1" },
                { id: "prj_02", name: "Search Indexer", status: "degraded", region: "eu-west-1" },
                { id: "prj_03", name: "Billing Worker", status: "healthy", region: "us-east-1" },
              ],
            }),
          },
          redirectURL: "",
          headersSize: 210,
          bodySize: 540,
          _transferSize: 750,
        },
        timings: {
          blocked: 6,
          dns: -1,
          connect: -1,
          ssl: -1,
          send: 1,
          wait: 184,
          receive: 13,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.510Z",
        time: 1640,
        _resourceType: "fetch",
        serverIPAddress: "203.0.113.88",
        request: {
          method: "GET",
          url: "https://api.northstar.example/v1/analytics/report?range=90d&granularity=day",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Accept", value: "application/json" },
            {
              name: "Authorization",
              value:
                "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfODQyMSIsImVtYWlsIjoiYWxpY2VAbm9ydGhzdGFyLmV4YW1wbGUiLCJyb2xlIjoiYWRtaW4ifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
            },
          ],
          queryString: [
            { name: "range", value: "90d" },
            { name: "granularity", value: "day" },
          ],
          headersSize: 485,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "application/json; charset=utf-8" },
            { name: "X-Query-Time-Ms", value: "1412" },
          ],
          content: {
            size: 134200,
            mimeType: "application/json",
            text: JSON.stringify({
              range: "90d",
              totalEvents: 4829100,
              p95LatencyMs: 642,
              errorRatePct: 1.84,
              note: "Uncompressed 131 KB report payload — enable gzip or Brotli on /v1/analytics/report.",
            }),
          },
          redirectURL: "",
          headersSize: 230,
          bodySize: 134200,
          _transferSize: 134430,
        },
        timings: {
          blocked: 7,
          dns: -1,
          connect: -1,
          ssl: -1,
          send: 3,
          wait: 1425,
          receive: 205,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.890Z",
        time: 268,
        _resourceType: "fetch",
        serverIPAddress: "203.0.113.88",
        request: {
          method: "POST",
          url: "https://api.northstar.example/v1/auth/reverify",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "application/json" },
            { name: "Accept", value: "application/json" },
          ],
          queryString: [],
          postData: {
            mimeType: "application/json",
            text: JSON.stringify({
              email: "alice@northstar.example",
              password: "SuperSecretPassword!2026",
              mfaCode: "482910",
            }),
          },
          headersSize: 240,
          bodySize: 94,
        },
        response: {
          status: 401,
          statusText: "Unauthorized",
          httpVersion: "h2",
          cookies: [],
          headers: [{ name: "Content-Type", value: "application/json; charset=utf-8" }],
          content: {
            size: 118,
            mimeType: "application/json",
            text: JSON.stringify({
              error: "INVALID_CREDENTIALS",
              message: "Password verification failed. Check credentials and retry.",
            }),
          },
          redirectURL: "",
          headersSize: 190,
          bodySize: 118,
          _transferSize: 308,
        },
        timings: {
          blocked: 5,
          dns: -1,
          connect: -1,
          ssl: -1,
          send: 4,
          wait: 248,
          receive: 11,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:01.210Z",
        time: 1035,
        _resourceType: "fetch",
        serverIPAddress: "203.0.113.91",
        request: {
          method: "POST",
          url: "https://billing.northstar.example/v1/webhooks/dispatch",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "application/json" },
            { name: "Accept", value: "application/json" },
            {
              name: "Authorization",
              value: "Bearer sk-proj-abc123def456ghi789jkl012mno345pqr678",
            },
          ],
          queryString: [],
          postData: {
            mimeType: "application/json",
            text: JSON.stringify({
              event: "invoice.payment_failed",
              invoiceId: "inv_99281",
              webhook_secret: "whsec_live_4829abcdef0123456789",
              providerKey: "sk-proj-abc123def456ghi789jkl012mno345pqr678",
            }),
          },
          headersSize: 390,
          bodySize: 162,
        },
        response: {
          status: 500,
          statusText: "Internal Server Error",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "application/json; charset=utf-8" },
            { name: "X-Request-Id", value: "req_01JFX9K2M8" },
          ],
          content: {
            size: 168,
            mimeType: "application/json",
            text: JSON.stringify({
              error: "UPSTREAM_TIMEOUT",
              message: "Payment gateway did not respond within 950ms.",
              requestId: "req_01JFX9K2M8",
            }),
          },
          redirectURL: "",
          headersSize: 210,
          bodySize: 168,
          _transferSize: 378,
        },
        timings: {
          blocked: 6,
          dns: 12,
          connect: 31,
          ssl: 20,
          send: 4,
          wait: 965,
          receive: 17,
        },
      },
      {
        pageref: "page_1",
        startedDateTime: "2026-12-14T10:15:00.210Z",
        time: 52,
        _resourceType: "image",
        serverIPAddress: "198.51.100.42",
        request: {
          method: "GET",
          url: "https://cdn.northstar.example/assets/logo.svg",
          httpVersion: "h2",
          cookies: [],
          headers: [{ name: "Accept", value: "image/avif,image/webp,image/svg+xml,*/*" }],
          queryString: [],
          headersSize: 170,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "image/svg+xml" },
            { name: "Cache-Control", value: "public, max-age=86400" },
          ],
          content: {
            size: 412,
            mimeType: "image/svg+xml",
            text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#0066FF"/></svg>',
          },
          redirectURL: "",
          headersSize: 185,
          bodySize: 412,
          _transferSize: 597,
        },
        timings: {
          blocked: 2,
          dns: -1,
          connect: -1,
          ssl: -1,
          send: 1,
          wait: 39,
          receive: 10,
        },
      },
    ],
  },
};

export const SAMPLE_HAR_JSON: string = JSON.stringify(SAMPLE_HAR_DOCUMENT, null, 2);

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * Short-lived HMAC capability tokens and bounded server-side media record store.
 *
 * The browser never receives or supplies raw upstream TeraBox media URLs or cookies
 * (public CDN thumbnails are the exception: they load directly from TeraBox).
 * Every /api/downloads/terabox/media/[token] request must carry an unexpired,
 * IP-bound HMAC token pointing to a server-verified record in memory.
 */

export type MediaTokenMode = "stream" | "download" | "hls";

export interface StoredMediaRecord {
  readonly id: string;
  readonly upstreamUrl: string;
  readonly cookieHeader: string;
  readonly fileName: string;
  readonly mime: string;
  readonly sizeBytes: number;
  readonly clientIp: string;
  readonly mode: MediaTokenMode;
  readonly expiresAtMs: number;
}

const DEFAULT_TOKEN_TTL_MS = 20 * 60_000;
const MAX_STORED_RECORDS = 20_000;

const mediaRecords = new Map<string, StoredMediaRecord>();

// Process-local fallback secret when TERABOX_SIGNING_SECRET / BETTER_AUTH_SECRET are unset.
// Because StoredMediaRecord lives in this process's memory, a process-scoped fallback stays consistent.
let fallbackSecret: string | null = null;

function signingSecret(env: Record<string, string | undefined> = process.env): string {
  const configured = env.TERABOX_SIGNING_SECRET?.trim() || env.BETTER_AUTH_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  if (!fallbackSecret) fallbackSecret = randomBytes(32).toString("hex");
  return fallbackSecret;
}

export function tokenTtlMs(env: Record<string, string | undefined> = process.env): number {
  const raw = env.TERABOX_TOKEN_TTL_SECONDS?.trim();
  if (!raw) return DEFAULT_TOKEN_TTL_MS;
  const seconds = Number.parseInt(raw, 10);
  if (!Number.isFinite(seconds) || seconds < 60 || seconds > 7_200) return DEFAULT_TOKEN_TTL_MS;
  return seconds * 1000;
}

function signPayload(payloadB64: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadB64).digest("base64url");
}

function sweepExpired(now = Date.now()) {
  for (const [id, record] of mediaRecords) {
    if (record.expiresAtMs <= now) mediaRecords.delete(id);
  }
  while (mediaRecords.size > MAX_STORED_RECORDS) {
    const oldestKey = mediaRecords.keys().next().value;
    if (oldestKey === undefined) break;
    mediaRecords.delete(oldestKey);
  }
}

export function issueMediaCapability(
  input: Omit<StoredMediaRecord, "id" | "expiresAtMs">,
  options?: { ttlMs?: number; now?: number; env?: Record<string, string | undefined> },
): { token: string; expiresAt: string } {
  const now = options?.now ?? Date.now();
  const ttl = options?.ttlMs ?? tokenTtlMs(options?.env);
  const expiresAtMs = now + ttl;
  const id = randomUUID();

  sweepExpired(now);
  mediaRecords.set(id, { ...input, id, expiresAtMs });

  const payload = JSON.stringify({
    id,
    m: input.mode,
    exp: expiresAtMs,
  });
  const payloadB64 = Buffer.from(payload, "utf8").toString("base64url");
  const signature = signPayload(payloadB64, signingSecret(options?.env));

  return {
    token: `${payloadB64}.${signature}`,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export type VerifyCapabilityResult =
  | { readonly ok: true; readonly record: StoredMediaRecord }
  | { readonly ok: false; readonly code: "INVALID_TOKEN" | "TOKEN_EXPIRED"; readonly message: string };

export function verifyMediaCapability(
  token: string,
  clientIp: string,
  options?: { now?: number; env?: Record<string, string | undefined> },
): VerifyCapabilityResult {
  const now = options?.now ?? Date.now();
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) {
    return { ok: false, code: "INVALID_TOKEN", message: "This media link is invalid." };
  }

  const payloadB64 = token.slice(0, dot);
  const providedSig = token.slice(dot + 1);
  if (!payloadB64 || !providedSig) {
    return { ok: false, code: "INVALID_TOKEN", message: "This media link is invalid." };
  }

  const expectedSig = signPayload(payloadB64, signingSecret(options?.env));
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return { ok: false, code: "INVALID_TOKEN", message: "This media link is invalid." };
  }

  let parsed: { id?: unknown; m?: unknown; exp?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      id?: unknown;
      m?: unknown;
      exp?: unknown;
    };
  } catch {
    return { ok: false, code: "INVALID_TOKEN", message: "This media link is invalid." };
  }

  if (typeof parsed.id !== "string" || typeof parsed.m !== "string" || typeof parsed.exp !== "number") {
    return { ok: false, code: "INVALID_TOKEN", message: "This media link is invalid." };
  }

  if (parsed.exp <= now) {
    mediaRecords.delete(parsed.id);
    return {
      ok: false,
      code: "TOKEN_EXPIRED",
      message: "This media link has expired. Paste the TeraBox link again to refresh access.",
    };
  }

  const record = mediaRecords.get(parsed.id);
  if (!record || record.expiresAtMs <= now) {
    mediaRecords.delete(parsed.id);
    return {
      ok: false,
      code: "TOKEN_EXPIRED",
      message: "This media link has expired. Paste the TeraBox link again to refresh access.",
    };
  }

  if (record.mode !== parsed.m || record.clientIp !== clientIp) {
    return { ok: false, code: "INVALID_TOKEN", message: "This media link cannot be used from this session." };
  }

  return { ok: true, record };
}

function segmentSignature(url: string, clientIp: string, expiresAtMs: number, secret: string): string {
  return createHmac("sha256", secret).update(`segment|${expiresAtMs}|${clientIp}|${url}`).digest("base64url");
}

/** Stateless IP-bound signature for one HLS segment URL, so playlists can reference segments without stored records. */
export function signSegmentUrl(
  url: string,
  clientIp: string,
  expiresAtMs: number,
  options?: { env?: Record<string, string | undefined> },
): { s: string; e: number } {
  return { s: segmentSignature(url, clientIp, expiresAtMs, signingSecret(options?.env)), e: expiresAtMs };
}

export type VerifySegmentResult =
  { readonly ok: true } | { readonly ok: false; readonly code: "INVALID_TOKEN" | "TOKEN_EXPIRED" };

export function verifySegmentSignature(
  url: string,
  clientIp: string,
  e: number,
  s: string,
  options?: { now?: number; env?: Record<string, string | undefined> },
): VerifySegmentResult {
  const expected = Buffer.from(segmentSignature(url, clientIp, e, signingSecret(options?.env)), "utf8");
  const provided = Buffer.from(s, "utf8");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, code: "INVALID_TOKEN" };
  }
  if (e <= (options?.now ?? Date.now())) return { ok: false, code: "TOKEN_EXPIRED" };
  return { ok: true };
}

export function clearMediaCapabilityStore(): void {
  mediaRecords.clear();
}

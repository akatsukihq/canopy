/**
 * Server-only HTTP, CORS, rate-limiting, and DB lookup helpers for `/api/mock/[slug]/...`.
 */
import { NextResponse } from "next/server";
import { and, eq, isNotNull } from "drizzle-orm";
import redis from "redis";
import { db, toolSavesTable, type ToolSavePayload, type ToolSaveVisibility } from "@/db/index.ts";
import { getOptionalSession } from "@/lib/auth/session.ts";
import config from "@/lib/config/config.ts";
import { checkRateLimit, type RateLimitResult } from "@/lib/rateLimit.ts";
import { SAVE_SLUG_PATTERN } from "@/lib/tool-saves/constants.ts";
import { hashClientIdentifier } from "@/lib/tool-saves/session.ts";
import { MAX_API_BODY_BYTES, parseControlParams } from "./mockApi.ts";

export const MOCK_API_TOOL_ID = "devtools.mock-data-generator";

const IP_RATE_LIMIT = 120;
const SLUG_RATE_LIMIT = 300;
const RATE_WINDOW_MS = 60_000;

export const MOCK_API_CORS_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, X-Requested-With",
  "Access-Control-Expose-Headers": "X-Total-Count, X-Mock-Seed, X-Mock-Save-Slug, X-RateLimit-Remaining, Retry-After",
  "Access-Control-Max-Age": "86400",
};

const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}`;

function connectRedis() {
  const client = redis.createClient({
    url: config.redisUrl?.trim(),
    socket: { connectTimeout: 1_000, reconnectStrategy: false },
    disableOfflineQueue: true,
  });
  client.on("error", () => {});
  return { client, ready: client.connect() };
}

let redisConnection: ReturnType<typeof connectRedis> | undefined;

async function checkRedisWindow(key: string, limit: number, windowMs: number): Promise<RateLimitResult | null> {
  if (!config.redisUrl?.trim()) return null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const current = redisConnection?.client.isOpen ? redisConnection : (redisConnection = connectRedis());
    const result = await Promise.race([
      current.ready.then(() => current.client.sendCommand(["EVAL", RATE_LIMIT_LUA, "1", key, String(windowMs)])),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          reject(new Error("Redis rate-limit timeout"));
          if (current.client.isOpen) current.client.destroy();
        }, 750);
      }),
    ]);
    if (!Array.isArray(result) || result.length < 2) return null;
    const count = Number(result[0]);
    const ttlMs = Math.max(1, Number(result[1]));
    const resetAt = Date.now() + ttlMs;
    if (count > limit) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)), resetAt };
    }
    return { allowed: true, remaining: Math.max(0, limit - count), resetAt };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function checkWindow(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const redisResult = await checkRedisWindow(`mock-api:rl:${key}`, limit, windowMs);
  if (redisResult) return redisResult;
  return checkRateLimit(`mock-api:${key}`, { limit, windowMs });
}

function extractClientIpFromHeaders(requestHeaders: Headers): string {
  return (
    requestHeaders.get("x-forwarded-for")?.split(",", 1)[0]?.trim() ||
    requestHeaders.get("x-real-ip")?.trim() ||
    "unknown-client"
  );
}

/**
 * Enforces 120 req/min per client IP hash + 300 req/min per save slug using Redis Lua
 * with automatic in-memory fallback.
 */
export async function checkMockApiRateLimit(requestHeaders: Headers, slug: string): Promise<RateLimitResult> {
  const ipHash = hashClientIdentifier(extractClientIpFromHeaders(requestHeaders), "mock-api");
  const checks: readonly [string, number, number][] = [
    [`ip:${ipHash}`, IP_RATE_LIMIT, RATE_WINDOW_MS],
    [`slug:${slug}`, SLUG_RATE_LIMIT, RATE_WINDOW_MS],
  ];

  let bestRemaining = Number.POSITIVE_INFINITY;
  let latestResetAt = 0;

  for (const [key, limit, windowMs] of checks) {
    const result = await checkWindow(key, limit, windowMs);
    if (!result.allowed) return result;
    bestRemaining = Math.min(bestRemaining, result.remaining);
    latestResetAt = Math.max(latestResetAt, result.resetAt);
  }

  return {
    allowed: true,
    remaining: Number.isFinite(bestRemaining) ? bestRemaining : 0,
    resetAt: latestResetAt,
  };
}

export interface LoadedMockApiSave {
  readonly id: string;
  readonly slug: string;
  readonly userId: string;
  readonly title: string;
  readonly visibility: ToolSaveVisibility;
  readonly payload: ToolSavePayload;
  readonly updatedAt: Date;
}

/**
 * Loads an active, permanent (signed-in user) Mock Data Generator save by slug.
 * Read-only (no `touch` write). Public/unlisted saves bypass auth DB lookups completely.
 * Private saves require the authenticated owner's session and otherwise return `null`.
 */
export async function loadMockApiSave(slug: string, requestHeaders: Headers): Promise<LoadedMockApiSave | null> {
  if (!SAVE_SLUG_PATTERN.test(slug)) return null;

  const rows = await db
    .select({
      id: toolSavesTable.id,
      slug: toolSavesTable.slug,
      userId: toolSavesTable.userId,
      title: toolSavesTable.title,
      visibility: toolSavesTable.visibility,
      payload: toolSavesTable.payload,
      updatedAt: toolSavesTable.updatedAt,
    })
    .from(toolSavesTable)
    .where(
      and(
        eq(toolSavesTable.slug, slug),
        eq(toolSavesTable.toolId, MOCK_API_TOOL_ID),
        eq(toolSavesTable.status, "active"),
        isNotNull(toolSavesTable.userId),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row || !row.userId) return null;

  if (row.visibility === "private") {
    const session = await getOptionalSession(requestHeaders);
    if (!session || session.user.id !== row.userId) {
      return null;
    }
  }

  return {
    id: row.id,
    slug: row.slug,
    userId: row.userId,
    title: row.title,
    visibility: row.visibility,
    payload: row.payload,
    updatedAt: row.updatedAt,
  };
}

export function mockOptionsResponse(): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: MOCK_API_CORS_HEADERS,
  });
}

export function mockJsonResponse(
  data: unknown,
  init?: { readonly status?: number; readonly headers?: Readonly<Record<string, string>> },
): NextResponse {
  return NextResponse.json(data, {
    status: init?.status ?? 200,
    headers: {
      ...MOCK_API_CORS_HEADERS,
      ...(init?.headers ?? {}),
    },
  });
}

export function mockErrorResponse(
  status: number,
  code: string,
  message: string,
  extraHeaders?: Readonly<Record<string, string>>,
): NextResponse {
  return mockJsonResponse(
    { error: { code, message } },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...(extraHeaders ?? {}),
      },
    },
  );
}

export function mockRateLimitResponse(retryAfterSeconds: number): NextResponse {
  return mockErrorResponse(
    429,
    "RATE_LIMIT_EXCEEDED",
    `Too many mock API requests. Retry after ${retryAfterSeconds} seconds.`,
    {
      "Retry-After": String(retryAfterSeconds),
      "X-RateLimit-Remaining": "0",
    },
  );
}

export function buildCacheControlHeader(
  visibility: ToolSaveVisibility,
  method: string,
  hasSimulatedControls: boolean,
): string {
  if (
    method.toUpperCase() === "GET" &&
    (visibility === "public" || visibility === "unlisted") &&
    !hasSimulatedControls
  ) {
    return "public, max-age=15, s-maxage=30, stale-while-revalidate=60";
  }
  return "no-store";
}

export type SafeJsonBodyResult =
  { readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly response: NextResponse };

export async function readJsonBodySafe(request: Request, maxBytes = MAX_API_BODY_BYTES): Promise<SafeJsonBodyResult> {
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null) {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return {
        ok: false,
        response: mockErrorResponse(
          413,
          "PAYLOAD_TOO_LARGE",
          `Request body must be ${Math.floor(maxBytes / 1024)} KiB or smaller.`,
        ),
      };
    }
  }

  let bytes: Uint8Array;
  try {
    if (request.body) {
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            return {
              ok: false,
              response: mockErrorResponse(
                413,
                "PAYLOAD_TOO_LARGE",
                `Request body must be ${Math.floor(maxBytes / 1024)} KiB or smaller.`,
              ),
            };
          }
          chunks.push(value);
        }
      }
      bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > maxBytes) {
        return {
          ok: false,
          response: mockErrorResponse(
            413,
            "PAYLOAD_TOO_LARGE",
            `Request body must be ${Math.floor(maxBytes / 1024)} KiB or smaller.`,
          ),
        };
      }
      bytes = new Uint8Array(buffer);
    }
  } catch {
    return {
      ok: false,
      response: mockErrorResponse(400, "INVALID_JSON", "Could not read request body."),
    };
  }

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      response: mockErrorResponse(400, "INVALID_JSON", "Request body must be a valid JSON object."),
    };
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return {
      ok: false,
      response: mockErrorResponse(400, "INVALID_JSON", "Request body must be valid UTF-8 JSON."),
    };
  }
}

function sleepCancellable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function applySimulatedControls(
  searchParams: URLSearchParams,
  signal?: AbortSignal,
): Promise<{ readonly hasControls: boolean; readonly response: NextResponse | null }> {
  const { delayMs, simulatedStatus } = parseControlParams(searchParams);
  if (delayMs > 0) {
    await sleepCancellable(delayMs, signal);
  }
  if (simulatedStatus !== null) {
    return {
      hasControls: true,
      response: mockErrorResponse(
        simulatedStatus,
        "SIMULATED_STATUS",
        `Simulated HTTP ${simulatedStatus} response via _status query parameter.`,
      ),
    };
  }
  return { hasControls: delayMs > 0, response: null };
}

export function resolveRequestBaseUrl(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",", 1)[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim();
  if (host && !host.startsWith("0.0.0.0")) {
    const proto =
      request.headers.get("x-forwarded-proto")?.split(",", 1)[0]?.trim() ||
      (request.url.startsWith("https://") ? "https" : "http");
    return `${proto}://${host}`;
  }
  try {
    const parsed = new URL(request.url);
    if (parsed.hostname !== "0.0.0.0") return parsed.origin;
  } catch {
    // Fall back to configured appUrl below.
  }
  return new URL(config.appUrl).origin;
}

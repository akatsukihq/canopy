/**
 * Simple in-memory IP sliding-window rate limiter for TeraBox endpoints.
 * Reads Cloudflare's CF-Connecting-IP header first, with safe fallbacks for local dev.
 */

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 15;
const MAX_TRACKED_IPS = 10_000;

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly limit: number;
  readonly retryAfterSeconds: number;
}

export interface IpRateLimiterOptions {
  readonly windowMs?: number;
  readonly maxRequests?: number;
}

const ipBuckets = new Map<string, number[]>();

function readPositiveInt(value: string | undefined, fallback: number, min: number, max: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function rateLimitConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): Required<IpRateLimiterOptions> {
  return {
    windowMs: readPositiveInt(env.TERABOX_RATE_LIMIT_WINDOW_MS, DEFAULT_WINDOW_MS, 5_000, 3_600_000),
    maxRequests: readPositiveInt(env.TERABOX_RATE_LIMIT_MAX, DEFAULT_MAX_REQUESTS, 1, 1_000),
  };
}

/** Extract client IP from Cloudflare or reverse-proxy headers. */
export function extractClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;

  return "local";
}

function pruneOldEntries(now: number, windowMs: number) {
  if (ipBuckets.size <= MAX_TRACKED_IPS) return;
  const cutoff = now - windowMs;
  for (const [ip, timestamps] of ipBuckets) {
    const active = timestamps.filter((stamp) => stamp > cutoff);
    if (active.length === 0) ipBuckets.delete(ip);
    else ipBuckets.set(ip, active);
  }
  while (ipBuckets.size > MAX_TRACKED_IPS) {
    const oldestKey = ipBuckets.keys().next().value;
    if (oldestKey === undefined) break;
    ipBuckets.delete(oldestKey);
  }
}

export function checkIpRateLimit(ip: string, options?: IpRateLimiterOptions, now = Date.now()): RateLimitResult {
  const defaults = rateLimitConfigFromEnv();
  const windowMs = options?.windowMs ?? defaults.windowMs;
  const maxRequests = options?.maxRequests ?? defaults.maxRequests;
  const cutoff = now - windowMs;

  const existing = ipBuckets.get(ip) ?? [];
  const active = existing.filter((stamp) => stamp > cutoff);

  if (active.length >= maxRequests) {
    ipBuckets.set(ip, active);
    const oldestActive = active[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldestActive + windowMs - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      limit: maxRequests,
      retryAfterSeconds,
    };
  }

  active.push(now);
  ipBuckets.set(ip, active);
  pruneOldEntries(now, windowMs);

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - active.length),
    limit: maxRequests,
    retryAfterSeconds: 0,
  };
}

export function resetIpRateLimiter(): void {
  ipBuckets.clear();
}

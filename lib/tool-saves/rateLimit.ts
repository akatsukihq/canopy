import redis from "redis";
import config from "../config/config.ts";
import { checkRateLimit, type RateLimitResult } from "../rateLimit.ts";
import {
  CREATE_BURST_LIMIT,
  CREATE_BURST_WINDOW_MS,
  CREATE_DAILY_LIMIT,
  CREATE_DAILY_WINDOW_MS,
  REPORT_RATE_LIMIT,
  REPORT_RATE_WINDOW_MS,
} from "./constants.ts";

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

let connection: ReturnType<typeof connectRedis> | undefined;

async function checkRedisWindow(key: string, limit: number, windowMs: number): Promise<RateLimitResult | null> {
  if (!config.redisUrl?.trim()) return null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const current = connection?.client.isOpen ? connection : (connection = connectRedis());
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
  const redisResult = await checkRedisWindow(`tool-saves:rl:${key}`, limit, windowMs);
  if (redisResult) return redisResult;
  return checkRateLimit(`tool-saves:${key}`, { limit, windowMs });
}

export async function checkCreateSaveRateLimit(keys: { ipHash: string; ownerKey: string }): Promise<RateLimitResult> {
  const checks: readonly [string, number, number][] = [
    [`create:burst:ip:${keys.ipHash}`, CREATE_BURST_LIMIT, CREATE_BURST_WINDOW_MS],
    [`create:burst:owner:${keys.ownerKey}`, CREATE_BURST_LIMIT, CREATE_BURST_WINDOW_MS],
    [`create:daily:ip:${keys.ipHash}`, CREATE_DAILY_LIMIT, CREATE_DAILY_WINDOW_MS],
    [`create:daily:owner:${keys.ownerKey}`, CREATE_DAILY_LIMIT, CREATE_DAILY_WINDOW_MS],
  ];
  let bestRemaining = Number.POSITIVE_INFINITY;
  let latestResetAt = 0;
  for (const [key, limit, windowMs] of checks) {
    const result = await checkWindow(key, limit, windowMs);
    if (!result.allowed) return result;
    bestRemaining = Math.min(bestRemaining, result.remaining);
    latestResetAt = Math.max(latestResetAt, result.resetAt);
  }
  return { allowed: true, remaining: Number.isFinite(bestRemaining) ? bestRemaining : 0, resetAt: latestResetAt };
}

export async function checkReportSaveRateLimit(ipHash: string): Promise<RateLimitResult> {
  return checkWindow(`report:ip:${ipHash}`, REPORT_RATE_LIMIT, REPORT_RATE_WINDOW_MS);
}

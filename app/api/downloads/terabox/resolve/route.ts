import { NextResponse } from "next/server";
import {
  teraBoxResolveRequestSchema,
  validateTeraBoxShareUrl,
  type TeraBoxErrorPayload,
} from "@/lib/downloaders/terabox/contracts";
import { checkIpRateLimit, extractClientIp } from "@/lib/downloaders/terabox/rateLimit";
import { resolveTeraBoxShare, TeraBoxResolverError } from "@/lib/downloaders/terabox/resolver";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const requestOrigin = new URL(request.url).origin;
    const forwardedHost = request.headers.get("host");
    const originUrl = new URL(origin);
    if (origin === requestOrigin) return true;
    if (forwardedHost && originUrl.host.toLowerCase() === forwardedHost.toLowerCase()) return true;
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && originUrl.origin === new URL(appUrl).origin) return true;
  } catch {
    return false;
  }
  return false;
}

function errorJson(payload: TeraBoxErrorPayload, status: number, extraHeaders?: HeadersInit) {
  const headers = new Headers(extraHeaders);
  headers.set("Cache-Control", "no-store");
  return NextResponse.json(payload, { status, headers });
}

export async function POST(request: Request) {
  if (!isTrustedOrigin(request)) {
    return errorJson({ code: "INVALID_URL", error: "Requests must come from this site." }, 403);
  }

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    return errorJson({ code: "INVALID_URL", error: "Send a JSON request body." }, 415);
  }

  const clientIp = extractClientIp(request.headers);
  const limit = checkIpRateLimit(clientIp);
  if (!limit.allowed) {
    return errorJson(
      {
        code: "RATE_LIMITED",
        error: `Too many requests from your IP. Wait ${limit.retryAfterSeconds} seconds and try again.`,
        retryable: true,
        retryAfterSeconds: limit.retryAfterSeconds,
      },
      429,
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorJson({ code: "INVALID_URL", error: "Invalid JSON payload." }, 400);
  }

  const parsed = teraBoxResolveRequestSchema.safeParse(body);
  if (!parsed.success) {
    return errorJson(
      { code: "INVALID_URL", error: parsed.error.issues[0]?.message ?? "Enter a valid TeraBox share link." },
      400,
    );
  }

  const urlError = validateTeraBoxShareUrl(parsed.data.url);
  if (urlError) {
    return errorJson({ code: "INVALID_URL", error: urlError }, 400);
  }

  try {
    const resolved = await resolveTeraBoxShare({
      url: parsed.data.url,
      password: parsed.data.password,
      clientIp,
      signal: request.signal,
    });
    return NextResponse.json(resolved, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "X-RateLimit-Remaining": String(limit.remaining),
      },
    });
  } catch (error) {
    console.error("Error resolving TeraBox share:", error);
    if (error instanceof TeraBoxResolverError) {
      return errorJson(
        {
          code: error.code,
          error: error.message,
          retryable: error.retryable,
        },
        error.status,
      );
    }
    return errorJson(
      {
        code: "UPSTREAM_FAILED",
        error: "Could not resolve this TeraBox link right now. Please try again.",
        retryable: true,
      },
      502,
    );
  }
}

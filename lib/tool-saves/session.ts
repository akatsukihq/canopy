import { createHash, randomBytes } from "node:crypto";
import config from "../config/config.ts";
import { getSession } from "../auth/session.ts";
import { getSubdomainOrigins } from "../routing/subdomains.ts";
import { ANON_HASH_PREFIX, ANON_TOKEN_PATTERN, ANON_TTL_SECONDS, SAVE_COOKIE_NAME } from "./constants.ts";

export class ToolSaveSessionError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 403) {
    super(message);
    this.name = "ToolSaveSessionError";
    this.code = code;
    this.status = status;
  }
}

export type SaveActor = {
  userId: string | null;
  anonToken: string | null;
  anonHash: string | null;
};

export function hashAnonToken(token: string): string {
  return `${ANON_HASH_PREFIX}${createHash("sha256").update(token).digest("hex")}`;
}

export function mintAnonSession(): { token: string; anonHash: string } {
  const token = randomBytes(32).toString("hex");
  return { token, anonHash: hashAnonToken(token) };
}

export function parseAnonCookieHeader(
  cookieHeader: string | null | undefined,
): { token: string; anonHash: string } | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${SAVE_COOKIE_NAME}=`)) continue;
    const raw = trimmed.slice(SAVE_COOKIE_NAME.length + 1).trim();
    if (ANON_TOKEN_PATTERN.test(raw)) {
      return { token: raw, anonHash: hashAnonToken(raw) };
    }
    return null;
  }
  return null;
}

export async function resolveSaveActor(requestHeaders: Headers): Promise<SaveActor> {
  const anon = parseAnonCookieHeader(requestHeaders.get("cookie"));
  let authenticated: Awaited<ReturnType<typeof getSession>> = null;
  try {
    authenticated = await getSession(requestHeaders, { includeAdmin: false });
  } catch {
    // When auth service is temporarily unavailable for anonymous reads, fail closed for signed-in ops only if needed.
    authenticated = null;
  }
  if (authenticated) {
    if (authenticated.user.status !== "active") {
      throw new ToolSaveSessionError("account-suspended", "Your account cannot create or manage saves.", 403);
    }
    return {
      userId: authenticated.user.id,
      anonToken: anon?.token ?? null,
      anonHash: anon?.anonHash ?? null,
    };
  }
  return {
    userId: null,
    anonToken: anon?.token ?? null,
    anonHash: anon?.anonHash ?? null,
  };
}

export function assertSameOriginWrite(request: Request): void {
  const origin = request.headers.get("origin");
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (!origin || secFetchSite === "cross-site") {
    throw new ToolSaveSessionError("cross-origin", "A same-origin request is required.", 403);
  }

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    throw new ToolSaveSessionError("cross-origin", "A same-origin request is required.", 403);
  }

  const requestOrigin = new URL(request.url).origin;
  if (originUrl.origin === requestOrigin) return;

  // Behind a reverse proxy, Next.js sets request.url to its internal bind address (e.g. http://0.0.0.0:3000),
  // while the browser sends Origin matching the public Host / configured app origins.
  const host = request.headers.get("host")?.trim().toLowerCase();
  if (
    host &&
    originUrl.host.toLowerCase() === host &&
    (originUrl.protocol === "https:" || originUrl.protocol === "http:")
  ) {
    return;
  }

  const trustedOrigins = new Set<string>([new URL(config.appUrl).origin, ...getSubdomainOrigins()]);
  if (trustedOrigins.has(originUrl.origin)) return;

  throw new ToolSaveSessionError("cross-origin", "A same-origin request is required.", 403);
}

function isSecureCookie(requestUrl: string): boolean {
  try {
    return new URL(requestUrl).protocol === "https:" || config.environment === "production";
  } catch {
    return config.environment === "production";
  }
}

export function buildSaveCookieHeader(token: string, requestUrl: string): string {
  const secure = isSecureCookie(requestUrl) ? "; Secure" : "";
  return `${SAVE_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ANON_TTL_SECONDS}${secure}`;
}

export function buildClearSaveCookieHeader(requestUrl: string): string {
  const secure = isSecureCookie(requestUrl) ? "; Secure" : "";
  return `${SAVE_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export function extractClientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim() || "unknown-client";
}

export function hashClientIdentifier(identifier: string, scope = "tool-saves"): string {
  const salt = config.auth.secret?.trim() || "canopy-tool-saves-salt";
  return createHash("sha256").update(`${scope}:${salt}:${identifier}`).digest("hex");
}

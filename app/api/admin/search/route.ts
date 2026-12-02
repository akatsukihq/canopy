import { z } from "zod";
import { captureException } from "@sentry/core";
import { AuthServiceError, getSession } from "@/lib/auth/session.ts";
import { AuthorizationError, getUserAuthorization } from "@/lib/admin/index.ts";
import { hasPermission } from "@/lib/authorization/index.ts";
import { ADMIN_SEARCH_SCOPES, getAdminSearchSuggestions, searchAdmin } from "@/lib/admin/search.ts";
import { logError } from "@/lib/observability/logger.ts";
import { errorMessage } from "@/utils/errorMessage";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const searchParamsSchema = z.object({
  q: z
    .string()
    .trim()
    .max(120, "Search query is too long.")
    .refine((value) => value.isWellFormed() && !value.includes("\u0000"), "Search query contains invalid characters.")
    .default(""),
  scope: z.enum(ADMIN_SEARCH_SCOPES).default("all"),
  suggestions: z.enum(["1"]).optional(),
});

function jsonNoStore(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET(request: Request) {
  try {
    let session;
    try {
      session = await getSession(request.headers);
    } catch (error) {
      if (error instanceof AuthServiceError) {
        captureException(error);
        logError("api.admin.search.auth_failed", error);
        return jsonNoStore({ error: errorMessage(error, "Authentication service unavailable") }, 503);
      }
      throw error;
    }

    if (!session) {
      return jsonNoStore({ error: "Authentication required" }, 401);
    }

    let access;
    try {
      const authorization = await getUserAuthorization(session.user.id);
      if (!hasPermission(authorization.access, "admin", "enter")) {
        throw new AuthorizationError("Missing permission: admin.enter");
      }
      access = authorization.access;
    } catch (error) {
      if (error instanceof AuthorizationError) {
        return jsonNoStore({ error: errorMessage(error, "Forbidden") }, 403);
      }
      throw error;
    }

    const searchParams = new URL(request.url).searchParams;
    const rawParams = {
      q: searchParams.get("q") ?? undefined,
      scope: searchParams.get("scope") ?? undefined,
      suggestions: searchParams.get("suggestions") ?? undefined,
    };

    const parsed = searchParamsSchema.safeParse(rawParams);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? "Invalid search parameters.";
      return jsonNoStore({ error: firstIssue }, 400);
    }

    const { q, scope, suggestions } = parsed.data;

    if (!q && suggestions === "1") {
      return jsonNoStore(getAdminSearchSuggestions(access, scope));
    }

    const response = await searchAdmin({ query: q, scope, access });
    return jsonNoStore(response);
  } catch (error) {
    captureException(error);
    logError("api.admin.search.failed", error);
    return jsonNoStore({ error: errorMessage(error, "Unable to search admin") }, 500);
  }
}

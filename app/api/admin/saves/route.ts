import { NextResponse } from "next/server";
import { z } from "zod";
import { captureException } from "@sentry/core";
import { AuthorizationError, requirePermission } from "@/lib/admin/index.ts";
import { getSession } from "@/lib/auth/session.ts";
import { logError } from "@/lib/observability/logger.ts";
import {
  listAdminToolSaves,
  moderateToolSave,
  ToolSaveNotFoundError,
  type AdminToolSaveFilter,
} from "@/lib/tool-saves/repository.ts";
import { assertSameOriginWrite, ToolSaveSessionError } from "@/lib/tool-saves/session.ts";

export const runtime = "nodejs";

const VALID_FILTERS = new Set<AdminToolSaveFilter>(["flagged", "reported", "active", "deleted", "all"]);

const moderateBodySchema = z.object({
  saveId: z.string().trim().min(1).max(128),
  action: z.enum(["restore", "delete"]),
});

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const session = await getSession(request.headers);
    if (!session) {
      return NextResponse.json({ error: { code: "unauthorized", message: "Sign in required." } }, { status: 401 });
    }
    await requirePermission(session.user.id, "saves", "view");

    const { searchParams } = new URL(request.url);
    const rawFilter = searchParams.get("filter") ?? "flagged";
    const filter: AdminToolSaveFilter = VALID_FILTERS.has(rawFilter as AdminToolSaveFilter)
      ? (rawFilter as AdminToolSaveFilter)
      : "flagged";
    const search = searchParams.get("q") ?? "";

    const data = await listAdminToolSaves({ filter, search });
    return NextResponse.json(data, { status: 200, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: { code: "forbidden", message: error.message } }, { status: 403 });
    }
    captureException(error);
    logError("api.admin.saves.list_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Unable to load tool saves." } },
      { status: 500 },
    );
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    assertSameOriginWrite(request);
    const session = await getSession(request.headers);
    if (!session) {
      return NextResponse.json({ error: { code: "unauthorized", message: "Sign in required." } }, { status: 401 });
    }
    await requirePermission(session.user.id, "saves", "moderate");

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: { code: "invalid-request", message: "Body must be JSON." } }, { status: 400 });
    }

    const parsed = moderateBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "validation-error", message: parsed.error.issues[0]?.message ?? "Invalid request." } },
        { status: 400 },
      );
    }

    const result = await moderateToolSave({
      saveId: parsed.data.saveId,
      action: parsed.data.action,
      actorUserId: session.user.id,
    });
    return NextResponse.json(result, { status: 200, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ToolSaveSessionError) {
      return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: error.status });
    }
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: { code: "forbidden", message: error.message } }, { status: 403 });
    }
    if (error instanceof ToolSaveNotFoundError) {
      return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 404 });
    }
    captureException(error);
    logError("api.admin.saves.moderate_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Unable to apply moderation action." } },
      { status: 500 },
    );
  }
}

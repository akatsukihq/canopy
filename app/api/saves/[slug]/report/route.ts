import { NextResponse } from "next/server";
import { captureException } from "@sentry/core";
import { log, logError } from "@/lib/observability/logger.ts";
import { SAVE_SLUG_PATTERN } from "@/lib/tool-saves/constants.ts";
import { checkReportSaveRateLimit } from "@/lib/tool-saves/rateLimit.ts";
import { reportToolSave, ToolSaveNotFoundError } from "@/lib/tool-saves/repository.ts";
import {
  assertSameOriginWrite,
  extractClientIp,
  hashClientIdentifier,
  resolveSaveActor,
  ToolSaveSessionError,
} from "@/lib/tool-saves/session.ts";
import { reportSaveBodySchema } from "@/lib/tool-saves/validation.ts";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  try {
    assertSameOriginWrite(request);
    const { slug } = await params;
    if (!SAVE_SLUG_PATTERN.test(slug)) {
      return NextResponse.json(
        { error: { code: "not-found", message: "This saved snapshot does not exist or has expired." } },
        { status: 404, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const ipHash = hashClientIdentifier(extractClientIp(request), "tool-saves-report-ip");
    const rateLimit = await checkReportSaveRateLimit(ipHash);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: {
            code: "rate-limited",
            message: "Too many reports submitted recently. Please wait before trying again.",
            retryAfterSeconds: rateLimit.retryAfterSeconds,
          },
        },
        {
          status: 429,
          headers: {
            "Cache-Control": "private, no-store",
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        },
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: { code: "invalid-request", message: "Request body must be valid JSON." } },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const parsed = reportSaveBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json(
        { error: { code: "validation-error", message: issue?.message ?? "Invalid report details." } },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const actor = await resolveSaveActor(request.headers);
    const reporterHash = actor.userId ? hashClientIdentifier(`user:${actor.userId}`, "tool-saves-reporter") : ipHash;

    const result = await reportToolSave({
      slug,
      reporterHash,
      reason: parsed.data.reason,
      note: parsed.data.note,
    });

    log("info", "api.saves.reported", { slug, reason: parsed.data.reason, flagged: result.flagged });
    return NextResponse.json(result, {
      status: 202,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof ToolSaveSessionError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (error instanceof ToolSaveNotFoundError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: 404, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    captureException(error);
    logError("api.saves.report_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Unable to submit your report right now." } },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

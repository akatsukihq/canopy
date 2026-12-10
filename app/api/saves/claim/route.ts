import { NextResponse } from "next/server";
import { captureException } from "@sentry/core";
import { log, logError } from "@/lib/observability/logger.ts";
import { claimAnonymousSaves } from "@/lib/tool-saves/repository.ts";
import {
  assertSameOriginWrite,
  buildClearSaveCookieHeader,
  resolveSaveActor,
  ToolSaveSessionError,
} from "@/lib/tool-saves/session.ts";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    assertSameOriginWrite(request);
    const actor = await resolveSaveActor(request.headers);
    if (!actor.userId) {
      return NextResponse.json(
        { error: { code: "unauthorized", message: "Sign in to claim your browser saves." } },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const result = await claimAnonymousSaves(actor.userId, actor.anonHash);
    const response = NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "private, no-store" },
    });

    if (actor.anonToken && result.overflowCount === 0) {
      response.headers.append("Set-Cookie", buildClearSaveCookieHeader(request.url));
    }

    if (result.claimedCount > 0 || result.overflowCount > 0) {
      log("info", "api.saves.claimed", {
        claimedCount: result.claimedCount,
        overflowCount: result.overflowCount,
        used: result.used,
      });
    }
    return response;
  } catch (error) {
    if (error instanceof ToolSaveSessionError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    captureException(error);
    logError("api.saves.claim_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Unable to transfer browser saves right now." } },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

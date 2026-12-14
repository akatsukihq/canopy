import { NextResponse } from "next/server";
import { captureException } from "@sentry/core";
import { and, eq } from "drizzle-orm";
import { db, managedToolsTable } from "@/db/index.ts";
import { loadSpec, definitionKeyOf } from "@/lib/tool-framework/catalog.ts";
import { log, logError } from "@/lib/observability/logger.ts";
import { MAX_SAVE_PAYLOAD_BYTES } from "@/lib/tool-saves/constants.ts";
import { checkCreateSaveRateLimit } from "@/lib/tool-saves/rateLimit.ts";
import { createToolSave, listOwnedToolSaves, ToolSaveQuotaError } from "@/lib/tool-saves/repository.ts";
import {
  assertSameOriginWrite,
  buildSaveCookieHeader,
  extractClientIp,
  hashClientIdentifier,
  mintAnonSession,
  resolveSaveActor,
  ToolSaveSessionError,
} from "@/lib/tool-saves/session.ts";
import { verifyTurnstileToken } from "@/lib/tool-saves/turnstile.ts";
import {
  createSaveBodySchema,
  isToolSaveEligible,
  normalizeTags,
  validateSavePayload,
} from "@/lib/tool-saves/validation.ts";

export const runtime = "nodejs";

const MAX_REQUEST_BYTES = MAX_SAVE_PAYLOAD_BYTES + 64 * 1024;

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const actor = await resolveSaveActor(request.headers);
    const result = await listOwnedToolSaves(actor);
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof ToolSaveSessionError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    captureException(error);
    logError("api.saves.list_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Unable to load your saved items right now." } },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    assertSameOriginWrite(request);

    if (Number(request.headers.get("content-length") ?? 0) > MAX_REQUEST_BYTES) {
      return NextResponse.json(
        {
          error: {
            code: "payload-too-large",
            message: `Saved content must be ${Math.floor(MAX_SAVE_PAYLOAD_BYTES / 1024)} KB or smaller.`,
          },
        },
        { status: 413, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const baseActor = await resolveSaveActor(request.headers);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: { code: "invalid-request", message: "Request body must be valid JSON." } },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const parsedBody = createSaveBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      const issue = parsedBody.error.issues[0];
      return NextResponse.json(
        {
          error: {
            code: "validation-error",
            message: issue?.message ?? "Invalid save details.",
            field: issue?.path?.[0] ? String(issue.path[0]) : undefined,
          },
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const tagResult = normalizeTags(parsedBody.data.tags);
    if ("error" in tagResult) {
      return NextResponse.json(
        { error: { code: "validation-error", message: tagResult.error, field: "tags" } },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const [toolRow] = await db
      .select({
        toolId: managedToolsTable.toolId,
        slug: managedToolsTable.slug,
        name: managedToolsTable.name,
        enabled: managedToolsTable.enabled,
        archived: managedToolsTable.archived,
      })
      .from(managedToolsTable)
      .where(and(eq(managedToolsTable.toolId, parsedBody.data.toolId), eq(managedToolsTable.archived, false)))
      .limit(1);

    const spec = toolRow?.enabled ? await loadSpec(toolRow.toolId) : null;
    const definitionKey = toolRow ? definitionKeyOf(toolRow.toolId) : null;
    if (!toolRow || !toolRow.enabled || !spec || !definitionKey) {
      return NextResponse.json(
        { error: { code: "unknown-tool", message: "This tool is not available for saving." } },
        { status: 404, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    if (!isToolSaveEligible(spec)) {
      return NextResponse.json(
        { error: { code: "unsupported-tool", message: "This tool does not support saving snapshots." } },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const payloadValidation = validateSavePayload(spec, parsedBody.data.payload);
    if ("error" in payloadValidation) {
      return NextResponse.json(
        { error: { code: payloadValidation.code, message: payloadValidation.error } },
        {
          status: payloadValidation.code === "payload-too-large" ? 413 : 400,
          headers: { "Cache-Control": "private, no-store" },
        },
      );
    }

    const clientIp = extractClientIp(request);
    if (!baseActor.userId) {
      const turnstile = await verifyTurnstileToken(parsedBody.data.turnstileToken, clientIp);
      if (!turnstile.ok) {
        return NextResponse.json(
          { error: { code: "turnstile-failed", message: turnstile.error } },
          { status: 403, headers: { "Cache-Control": "private, no-store" } },
        );
      }
    }

    const minted = !baseActor.userId && !baseActor.anonToken ? mintAnonSession() : null;
    const actor = minted ? { userId: null, anonToken: minted.token, anonHash: minted.anonHash } : baseActor;

    const ipHash = hashClientIdentifier(clientIp, "tool-saves-ip");
    const ownerKey = actor.userId ? `user:${actor.userId}` : `anon:${actor.anonHash}`;
    const rateLimit = await checkCreateSaveRateLimit({ ipHash, ownerKey });
    if (!rateLimit.allowed) {
      log("warn", "api.saves.rate_limited", { toolId: toolRow.toolId, retryAfterSeconds: rateLimit.retryAfterSeconds });
      return NextResponse.json(
        {
          error: {
            code: "rate-limited",
            message: "You are saving too quickly. Please wait a bit before saving again.",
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

    const toolSlug = toolRow.slug ?? definitionKey;
    const created = await createToolSave({
      actor,
      toolId: toolRow.toolId,
      definitionKey,
      toolSlug,
      toolName: toolRow.name,
      title: parsedBody.data.title,
      description: parsedBody.data.description,
      tags: tagResult.tags,
      visibility: parsedBody.data.visibility,
      payload: payloadValidation.payload,
      byteSize: payloadValidation.byteSize,
    });

    const response = NextResponse.json(
      {
        save: created.save,
        used: created.used,
        limit: created.limit,
        sharePath: `/${spec.app}/${toolSlug}/${created.save.slug}`,
      },
      { status: 201, headers: { "Cache-Control": "private, no-store" } },
    );

    if (!actor.userId && actor.anonToken) {
      response.headers.append("Set-Cookie", buildSaveCookieHeader(actor.anonToken, request.url));
    }

    log("info", "api.saves.created", {
      toolId: toolRow.toolId,
      visibility: created.save.visibility,
      isAnonymous: created.save.isAnonymous,
      byteSize: created.save.byteSize,
    });
    return response;
  } catch (error) {
    if (error instanceof ToolSaveSessionError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (error instanceof ToolSaveQuotaError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            used: error.used,
            limit: error.limit,
            isAuthenticated: error.isAuthenticated,
          },
        },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    captureException(error);
    logError("api.saves.create_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Could not save your work right now. Please try again." } },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

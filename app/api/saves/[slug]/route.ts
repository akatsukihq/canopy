import { NextResponse } from "next/server";
import { captureException } from "@sentry/core";
import { loadSpec } from "@/lib/tool-framework/catalog.ts";
import { logError } from "@/lib/observability/logger.ts";
import { MAX_SAVE_PAYLOAD_BYTES, SAVE_SLUG_PATTERN } from "@/lib/tool-saves/constants.ts";
import {
  getToolSaveBySlug,
  softDeleteToolSave,
  ToolSaveForbiddenError,
  ToolSaveNotFoundError,
  updateToolSave,
} from "@/lib/tool-saves/repository.ts";
import {
  assertSameOriginWrite,
  buildSaveCookieHeader,
  resolveSaveActor,
  ToolSaveSessionError,
} from "@/lib/tool-saves/session.ts";
import { normalizeTags, updateSaveBodySchema, validateSavePayload } from "@/lib/tool-saves/validation.ts";

export const runtime = "nodejs";

const MAX_REQUEST_BYTES = MAX_SAVE_PAYLOAD_BYTES + 64 * 1024;

function notFoundResponse(): NextResponse {
  return NextResponse.json(
    { error: { code: "not-found", message: "This saved snapshot does not exist or has expired." } },
    { status: 404, headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  try {
    const { slug } = await params;
    if (!SAVE_SLUG_PATTERN.test(slug)) return notFoundResponse();

    const actor = await resolveSaveActor(request.headers);
    const save = await getToolSaveBySlug(slug, actor);
    if (!save) return notFoundResponse();

    return NextResponse.json(
      { save },
      {
        status: 200,
        headers: {
          "Cache-Control": save.visibility === "private" ? "private, no-store" : "private, no-cache",
        },
      },
    );
  } catch (error) {
    if (error instanceof ToolSaveSessionError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    captureException(error);
    logError("api.saves.get_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Could not load this saved snapshot." } },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  try {
    assertSameOriginWrite(request);
    const { slug } = await params;
    if (!SAVE_SLUG_PATTERN.test(slug)) return notFoundResponse();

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

    const actor = await resolveSaveActor(request.headers);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: { code: "invalid-request", message: "Request body must be valid JSON." } },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const parsedBody = updateSaveBodySchema.safeParse(rawBody);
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

    let normalizedTags: string[] | undefined;
    if (parsedBody.data.tags !== undefined) {
      const tagResult = normalizeTags(parsedBody.data.tags);
      if ("error" in tagResult) {
        return NextResponse.json(
          { error: { code: "validation-error", message: tagResult.error, field: "tags" } },
          { status: 400, headers: { "Cache-Control": "private, no-store" } },
        );
      }
      normalizedTags = tagResult.tags;
    }

    let validatedPayload: ReturnType<typeof validateSavePayload> | undefined;
    if (parsedBody.data.payload !== undefined) {
      const existing = await getToolSaveBySlug(slug, actor, { touch: false });
      if (!existing) return notFoundResponse();
      if (!existing.isOwner) {
        return NextResponse.json(
          { error: { code: "forbidden", message: "You do not have permission to modify this save." } },
          { status: 403, headers: { "Cache-Control": "private, no-store" } },
        );
      }
      const spec = await loadSpec(existing.toolId);
      if (!spec) return notFoundResponse();
      validatedPayload = validateSavePayload(spec, parsedBody.data.payload);
      if ("error" in validatedPayload) {
        return NextResponse.json(
          { error: { code: validatedPayload.code, message: validatedPayload.error } },
          {
            status: validatedPayload.code === "payload-too-large" ? 413 : 400,
            headers: { "Cache-Control": "private, no-store" },
          },
        );
      }
    }

    const updated = await updateToolSave({
      slug,
      actor,
      title: parsedBody.data.title,
      description: parsedBody.data.description,
      tags: normalizedTags,
      visibility: parsedBody.data.visibility,
      ...(validatedPayload && "payload" in validatedPayload
        ? { payload: validatedPayload.payload, byteSize: validatedPayload.byteSize }
        : {}),
    });

    const response = NextResponse.json(
      { save: updated },
      { status: 200, headers: { "Cache-Control": "private, no-store" } },
    );
    if (!actor.userId && actor.anonToken) {
      response.headers.append("Set-Cookie", buildSaveCookieHeader(actor.anonToken, request.url));
    }
    return response;
  } catch (error) {
    if (error instanceof ToolSaveSessionError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (error instanceof ToolSaveNotFoundError) return notFoundResponse();
    if (error instanceof ToolSaveForbiddenError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    captureException(error);
    logError("api.saves.update_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Could not update this save right now." } },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  try {
    assertSameOriginWrite(request);
    const { slug } = await params;
    if (!SAVE_SLUG_PATTERN.test(slug)) return notFoundResponse();

    const actor = await resolveSaveActor(request.headers);
    await softDeleteToolSave(slug, actor);
    return NextResponse.json({ deleted: true }, { status: 200, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ToolSaveSessionError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (error instanceof ToolSaveNotFoundError) return notFoundResponse();
    if (error instanceof ToolSaveForbiddenError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    captureException(error);
    logError("api.saves.delete_failed", error);
    return NextResponse.json(
      { error: { code: "internal-error", message: "Could not delete this save right now." } },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

import { NextResponse } from "next/server";
import { dispatchInteractiveInput } from "@/lib/code-execution/interactive";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 128 * 1024;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await params;
  if (!SESSION_ID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: { code: "session-not-found", message: "This run has already finished." } },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: { code: "stdin-too-large", message: "Input is too large." } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: "invalid-request", message: "Request body must be JSON." } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!isRecord(body)) {
    return NextResponse.json(
      { error: { code: "invalid-request", message: "Request body must be JSON." } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const token = typeof body.token === "string" ? body.token : "";
  const action = body.action;
  if (action !== "write" && action !== "eof" && action !== "kill") {
    return NextResponse.json(
      { error: { code: "invalid-request", message: "Action must be write, eof, or kill." } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const data = typeof body.data === "string" ? body.data : undefined;
  const result = dispatchInteractiveInput(id, token, action, data);
  if (!result.ok) {
    return NextResponse.json(
      { error: { code: result.code, message: result.message } },
      { status: result.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json({ ok: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
}

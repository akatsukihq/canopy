import { NextResponse } from "next/server";
import { loadRuntimeSettings } from "@/lib/config/runtimeSettings.ts";
import { CODE_LANGUAGES, getCodeLanguage } from "@/lib/code-execution/languages";
import { runInteractiveCodeSession, type InteractiveEvent } from "@/lib/code-execution/interactive";
import { validateCliArgs, validateProjectFiles, type CodeProjectFile } from "@/lib/code-execution/projectFiles";
import { validateCodeInput } from "@/lib/code-execution/validate";
import { log } from "@/lib/observability/logger.ts";
import { checkRateLimit } from "@/lib/rateLimit";
import { ToolError } from "@/lib/tool-framework/run";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;
const SSE_KEEPALIVE_MS = 15_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorJson(code: string, message: string, status: number, recovery?: string, headers?: HeadersInit) {
  return NextResponse.json(
    { error: { code, message, ...(recovery ? { recovery } : {}) } },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

export async function POST(request: Request): Promise<Response> {
  const clientKey = request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim() || "unknown-client";

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return errorJson("invalid-request", "The request is too large. Reduce the code and try again.", 400);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorJson("invalid-request", "Request body must be JSON.", 400);
  }
  if (!isRecord(body)) {
    return errorJson("invalid-request", "Request body must be JSON.", 400);
  }

  const tool = typeof body.tool === "string" ? body.tool : "";
  const source = typeof body.text === "string" ? body.text : "";
  const versionId = typeof body.version === "string" && body.version ? body.version : undefined;

  const language = Object.hasOwn(CODE_LANGUAGES, tool) ? getCodeLanguage(tool, versionId) : null;
  if (!language) {
    return errorJson("unknown-tool", "This compiler is not available.", 404);
  }

  let extraFiles: readonly CodeProjectFile[] | undefined;
  const rawFiles = body.files ?? body.extraFiles;
  if (rawFiles !== undefined) {
    if (!Array.isArray(rawFiles)) {
      return errorJson("invalid-request", "Files must be an array of { name, content } objects.", 400);
    }
    const parsedFiles: CodeProjectFile[] = [];
    for (const item of rawFiles) {
      if (!isRecord(item) || typeof item.name !== "string" || typeof item.content !== "string") {
        return errorJson("file-name-invalid", "Each file must include a string name and content.", 400);
      }
      parsedFiles.push({ name: item.name, content: item.content });
    }
    extraFiles = parsedFiles;
  }

  let args: readonly string[] | undefined;
  if (body.args !== undefined) {
    if (!Array.isArray(body.args) || body.args.some((item) => typeof item !== "string")) {
      return errorJson("args-invalid", "CLI arguments must be an array of strings.", 400);
    }
    args = body.args as string[];
  }

  let stdin: string | undefined;
  if (body.stdin !== undefined) {
    if (typeof body.stdin !== "string") {
      return errorJson("invalid-request", "Standard input must be text.", 400);
    }
    stdin = body.stdin;
  }

  const runtime = await loadRuntimeSettings();
  const rateLimit = checkRateLimit(`code-exec:${clientKey}`, {
    limit: Number(runtime["traffic.codeRunsPerMinute"].value),
  });
  if (!rateLimit.allowed) {
    log("warn", "api.code_execution.rate_limited", { tool, retryAfterSeconds: rateLimit.retryAfterSeconds });
    return errorJson(
      "rate-limited",
      "Too many requests. Please try again shortly.",
      429,
      "Wait before running this tool again.",
      { "Retry-After": String(rateLimit.retryAfterSeconds) },
    );
  }

  try {
    validateCodeInput(source, stdin ?? "");
    validateProjectFiles(language.fileName, source, extraFiles);
    if (args) validateCliArgs(args);
  } catch (error) {
    if (error instanceof ToolError) {
      return errorJson(error.code, error.message, 400, error.recovery);
    }
    return errorJson("invalid-request", "Invalid source code.", 400);
  }

  const encoder = new TextEncoder();
  const abortController = new AbortController();
  const onRequestAbort = () => abortController.abort(request.signal.reason);
  if (request.signal.aborted) {
    abortController.abort(request.signal.reason);
  } else {
    request.signal.addEventListener("abort", onRequestAbort, { once: true });
  }

  let keepalive: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
          abortController.abort();
        }
      };
      const safeClose = () => {
        if (closed) return;
        closed = true;
        if (keepalive) {
          clearInterval(keepalive);
          keepalive = null;
        }
        request.signal.removeEventListener("abort", onRequestAbort);
        try {
          controller.close();
        } catch {
          // Stream already closed.
        }
      };

      const emit = (event: InteractiveEvent) => {
        safeEnqueue(`data: ${JSON.stringify(event)}\n\n`);
      };

      keepalive = setInterval(() => safeEnqueue(": keepalive\n\n"), SSE_KEEPALIVE_MS);

      void runInteractiveCodeSession({
        definitionKey: tool,
        source,
        extraFiles,
        args,
        stdin,
        versionId,
        clientKey,
        signal: abortController.signal,
        emit,
      })
        .catch(() => {
          emit({
            type: "error",
            code: "engine-error",
            message: "The interactive execution session ended unexpectedly.",
          });
        })
        .finally(safeClose);
    },
    cancel() {
      if (keepalive) {
        clearInterval(keepalive);
        keepalive = null;
      }
      request.signal.removeEventListener("abort", onRequestAbort);
      abortController.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

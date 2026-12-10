import crypto from "node:crypto";
import { log } from "@/lib/observability/logger";
import { ToolError } from "@/lib/tool-framework/run";
import { readCodeExecutionConfig, type CodeExecutionConfig } from "./config";
import { getCodeLanguage, type CodeLanguage } from "./languages";
import { normalizeExecution } from "./normalize";
import { assertRuntimeAvailable, executeOnPiston, PistonUnavailableError, type UnavailableReason } from "./piston";
import { validateCliArgs, validateProjectFiles, type CodeProjectFile } from "./projectFiles";
import { getSharedExecutionSemaphore } from "./semaphore";
import { MAX_STDIN_BYTES, validateCodeInput } from "./validate";

// eslint-disable-next-line no-control-regex
const OSC_SEQUENCE = /\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g;
// eslint-disable-next-line no-control-regex
const CSI_SEQUENCE = /\u001B\[[0-?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const SGR_SEQUENCE = /^\u001B\[[0-9;]*m$/;
// eslint-disable-next-line no-control-regex
const OTHER_ESC_SEQUENCE = /\u001B[@-Z\\\]^_]/g;
// eslint-disable-next-line no-control-regex
const DANGEROUS_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001A\u001C-\u001F\u007F]/g;
// eslint-disable-next-line no-control-regex
const STRAY_ESC = /\u001B(?!\[[0-9;]*m)/g;

/** Keeps SGR ANSI color/style codes intact while removing non-SGR escapes and control bytes. */
export function sanitizeInteractiveOutput(value: string): string {
  return value
    .replace(OSC_SEQUENCE, "")
    .replace(CSI_SEQUENCE, (seq) => (SGR_SEQUENCE.test(seq) ? seq : ""))
    .replace(OTHER_ESC_SEQUENCE, "")
    .replace(DANGEROUS_CONTROLS, "")
    .replace(STRAY_ESC, "");
}

export const INTERACTIVE_WALL_TIMEOUT_MS = 60_000;
export const INTERACTIVE_IDLE_TIMEOUT_MS = 30_000;
export const INTERACTIVE_MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_ACTIVE_PER_CLIENT = 2;
const QUEUE_WAIT_MS = 5_000;
const BUSY_RETRY_SECONDS = 5;

export type InteractiveOutcome =
  "ok" | "compile-error" | "runtime-error" | "killed" | "time-limit" | "idle-timeout" | "output-limit" | "cancelled";

export type InteractiveEvent =
  | { readonly type: "session"; readonly id: string; readonly token: string }
  | { readonly type: "stage"; readonly stage: "compile" | "run" }
  | { readonly type: "data"; readonly stream: "stdout" | "stderr"; readonly data: string }
  | {
      readonly type: "exit";
      readonly stage: "compile" | "run";
      readonly code: number | null;
      readonly signal: string | null;
    }
  | {
      readonly type: "done";
      readonly outcome: InteractiveOutcome;
      readonly durationMs: number;
      readonly exitCode: number | null;
      readonly signal: string | null;
      readonly truncated: boolean;
      readonly memoryBytes?: number | null;
      readonly cpuTimeMs?: number | null;
    }
  | {
      readonly type: "error";
      readonly code: "unavailable" | "busy" | "unsupported" | "engine-error";
      readonly reason?: UnavailableReason;
      readonly message: string;
      readonly retryAfterSeconds?: number;
    };

export type InteractiveSessionOptions = {
  readonly wallTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly maxActivePerClient?: number;
  readonly config?: CodeExecutionConfig | null;
};

type ActiveSession = {
  readonly id: string;
  readonly tokenBuf: Buffer;
  readonly clientKey: string;
  stdinBytes: number;
  readonly sendStdin: (data: string) => void;
  readonly sendEof: () => void;
  readonly kill: () => void;
};

type InteractiveStore = {
  readonly sessions: Map<string, ActiveSession>;
  readonly activeByClient: Map<string, number>;
};

const STORE_KEY = Symbol.for("canopy.codeExecution.interactiveSessions");

function getStore(): InteractiveStore {
  const g = globalThis as Record<symbol, InteractiveStore | undefined>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = { sessions: new Map(), activeByClient: new Map() };
  }
  return g[STORE_KEY];
}

function toWebSocketUrl(httpBaseUrl: string): string {
  const url = new URL(`${httpBaseUrl}/api/v2/connect`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check whether Piston's gate explicitly rejects `/api/v2/connect` with 404 (not yet enabled). */
async function probeConnectUnsupported(config: CodeExecutionConfig, signal: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch(`${config.url}/api/v2/connect`, {
      method: "GET",
      redirect: "error",
      headers: { authorization: `Bearer ${config.token}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(3_000)]),
    });
    return res.status === 404;
  } catch {
    return false;
  }
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  // Avoid splitting a multi-byte UTF-8 sequence.
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return buf.subarray(0, end).toString("utf8");
}

function isValidStdinChunk(value: string): "ok" | "encoding" | "nul" {
  if (value.includes("\0")) return "nul";
  if (!value.isWellFormed()) return "encoding";
  return "ok";
}

function safeTokenEqual(expected: Buffer, provided: string): boolean {
  const providedBuf = Buffer.from(provided, "utf8");
  if (providedBuf.length !== expected.length) return false;
  return crypto.timingSafeEqual(expected, providedBuf);
}

export type StdinActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 400 | 403 | 404; readonly code: string; readonly message: string };

export function dispatchInteractiveInput(
  sessionId: string,
  token: string,
  action: "write" | "eof" | "kill",
  data?: string,
): StdinActionResult {
  const session = getStore().sessions.get(sessionId);
  if (!session) {
    return { ok: false, status: 404, code: "session-not-found", message: "This run has already finished." };
  }
  if (!token || !safeTokenEqual(session.tokenBuf, token)) {
    return { ok: false, status: 403, code: "invalid-token", message: "Invalid session token." };
  }
  if (action === "kill") {
    session.kill();
    return { ok: true };
  }
  if (action === "eof") {
    session.sendEof();
    return { ok: true };
  }
  if (typeof data !== "string") {
    return { ok: false, status: 400, code: "invalid-stdin", message: "Input must be text." };
  }
  const validity = isValidStdinChunk(data);
  if (validity === "nul") {
    return { ok: false, status: 400, code: "stdin-nul", message: "Input contains a NUL character." };
  }
  if (validity === "encoding") {
    return { ok: false, status: 400, code: "stdin-encoding", message: "Input is not valid UTF-8 text." };
  }
  const bytes = Buffer.byteLength(data, "utf8");
  if (session.stdinBytes + bytes > MAX_STDIN_BYTES) {
    return { ok: false, status: 400, code: "stdin-too-large", message: "Input exceeds the 64 KiB session limit." };
  }
  session.stdinBytes += bytes;
  session.sendStdin(data);
  return { ok: true };
}

export function buildInteractiveInitPayload(
  language: CodeLanguage,
  source: string,
  files?: readonly CodeProjectFile[],
  args?: readonly string[],
): Record<string, unknown> {
  const limits = language.limits;
  const payloadFiles =
    files && files.length > 0
      ? files.map((file) => ({ name: file.name, content: file.content }))
      : [{ name: language.fileName, content: source }];
  return {
    type: "init",
    language: language.language,
    version: language.version,
    files: payloadFiles,
    ...(args && args.length > 0 && { args: [...args] }),
    ...(limits?.runCpuTimeMs && { run_cpu_time: limits.runCpuTimeMs }),
    ...(limits?.compileTimeoutMs && { compile_timeout: limits.compileTimeoutMs }),
    ...(limits?.compileCpuTimeMs && { compile_cpu_time: limits.compileCpuTimeMs }),
    ...(limits?.runMemoryBytes && { run_memory_limit: limits.runMemoryBytes }),
    ...(limits?.compileMemoryBytes && { compile_memory_limit: limits.compileMemoryBytes }),
  };
}

/**
 * Starts an interactive Piston `/api/v2/connect` session (or batch `/api/v2/execute`
 * when pre-filled `stdin` is supplied) and emits typed events into `emit`.
 * Validates input before acquiring any slot; throws `ToolError` only for unknown
 * tool/version or invalid source/files/args/stdin.
 */
export async function runInteractiveCodeSession(params: {
  readonly definitionKey: string;
  readonly source: string;
  readonly extraFiles?: readonly CodeProjectFile[];
  readonly args?: readonly string[];
  readonly stdin?: string;
  readonly versionId?: string;
  readonly clientKey: string;
  readonly signal: AbortSignal;
  readonly emit: (event: InteractiveEvent) => void;
  readonly options?: InteractiveSessionOptions;
}): Promise<void> {
  const { definitionKey, source, extraFiles, args, stdin, versionId, clientKey, signal, emit, options } = params;
  const language = getCodeLanguage(definitionKey, versionId);
  if (!language) throw new ToolError("unknown-tool", "This tool is not available.");

  const validated = validateCodeInput(source, stdin ?? "");
  const projectFiles = validateProjectFiles(language.fileName, validated.source, extraFiles);
  const validatedArgs = validateCliArgs(args ?? []);
  const config = options?.config !== undefined ? options.config : readCodeExecutionConfig();
  if (!config) {
    emit({
      type: "error",
      code: "unavailable",
      reason: "not-configured",
      message: "Code execution is switched off on this server.",
    });
    return;
  }

  const maxPerClient = options?.maxActivePerClient ?? MAX_ACTIVE_PER_CLIENT;
  const store = getStore();
  const currentForClient = store.activeByClient.get(clientKey) ?? 0;
  if (currentForClient >= maxPerClient) {
    emit({
      type: "error",
      code: "busy",
      message: "Too many active runs at once. Stop an existing run or wait a few seconds.",
      retryAfterSeconds: BUSY_RETRY_SECONDS,
    });
    return;
  }

  store.activeByClient.set(clientKey, currentForClient + 1);
  let clientSlotHeld = true;
  const releaseClientSlot = () => {
    if (!clientSlotHeld) return;
    clientSlotHeld = false;
    const count = store.activeByClient.get(clientKey) ?? 0;
    if (count <= 1) store.activeByClient.delete(clientKey);
    else store.activeByClient.set(clientKey, count - 1);
  };

  let releaseGlobalSlot: (() => void) | null = null;
  const startedAt = performance.now();

  try {
    releaseGlobalSlot = await getSharedExecutionSemaphore(config.maxConcurrent).acquire(signal, QUEUE_WAIT_MS);
    if (!releaseGlobalSlot) {
      emit({
        type: "error",
        code: "busy",
        message: "The execution server is busy. Try again in a few seconds.",
        retryAfterSeconds: BUSY_RETRY_SECONDS,
      });
      return;
    }

    try {
      await assertRuntimeAvailable(config, language, signal);
    } catch (error) {
      if (error instanceof PistonUnavailableError) {
        emit({
          type: "error",
          code: "unavailable",
          reason: error.reason,
          message:
            error.reason === "runtime-missing"
              ? "This language version is not installed on the execution server."
              : "The execution server did not respond.",
        });
        return;
      }
      throw error;
    }

    const maxOutputBytes = options?.maxOutputBytes ?? INTERACTIVE_MAX_OUTPUT_BYTES;
    if (validated.stdin.length > 0) {
      await runBatchOverInteractiveStream({
        config,
        language,
        source: validated.source,
        stdin: validated.stdin,
        files: projectFiles,
        args: validatedArgs,
        definitionKey,
        signal,
        emit,
        startedAt,
        maxOutputBytes,
      });
      return;
    }

    await bridgePistonWebSocket({
      config,
      language,
      source: validated.source,
      files: projectFiles,
      args: validatedArgs,
      definitionKey,
      clientKey,
      signal,
      emit,
      startedAt,
      wallTimeoutMs: options?.wallTimeoutMs ?? INTERACTIVE_WALL_TIMEOUT_MS,
      idleTimeoutMs: options?.idleTimeoutMs ?? INTERACTIVE_IDLE_TIMEOUT_MS,
      maxOutputBytes,
    });
  } catch (error) {
    if (signal.aborted) return;
    log("error", "code_execution.interactive_failed", {
      tool: definitionKey,
      errorName: error instanceof Error ? error.name : typeof error,
    });
    emit({
      type: "error",
      code: "engine-error",
      message: "The interactive execution session ended unexpectedly.",
    });
  } finally {
    releaseGlobalSlot?.();
    releaseClientSlot();
  }
}

function readRawStage(value: unknown): {
  readonly stdout: string;
  readonly stderr: string;
  readonly output: string;
  readonly code: number | null;
  readonly signal: string | null;
} | null {
  if (!isRecord(value)) return null;
  const stdout = typeof value.stdout === "string" ? value.stdout : "";
  const stderr = typeof value.stderr === "string" ? value.stderr : "";
  const output = typeof value.output === "string" ? value.output : stdout + stderr;
  const code = typeof value.code === "number" && Number.isFinite(value.code) ? value.code : null;
  const sig = typeof value.signal === "string" && value.signal ? value.signal : null;
  return { stdout, stderr, output, code, signal: sig };
}

async function runBatchOverInteractiveStream(ctx: {
  readonly config: CodeExecutionConfig;
  readonly language: CodeLanguage;
  readonly source: string;
  readonly stdin: string;
  readonly files: readonly CodeProjectFile[];
  readonly args: readonly string[];
  readonly definitionKey: string;
  readonly signal: AbortSignal;
  readonly emit: (event: InteractiveEvent) => void;
  readonly startedAt: number;
  readonly maxOutputBytes: number;
}): Promise<void> {
  const { config, language, source, stdin, files, args, definitionKey, signal, emit, startedAt, maxOutputBytes } = ctx;
  let rawResponse: unknown;
  try {
    rawResponse = await executeOnPiston(
      config,
      language,
      { source, stdin, files, ...(args.length > 0 ? { args } : {}) },
      signal,
    );
  } catch (error) {
    if (error instanceof PistonUnavailableError) {
      emit({
        type: "error",
        code: "unavailable",
        reason: error.reason,
        message:
          error.reason === "runtime-missing"
            ? "This language version is not installed on the execution server."
            : "The execution server did not respond.",
      });
      return;
    }
    throw error;
  }

  const normalized = normalizeExecution(language, rawResponse);
  if (!normalized || normalized.status === "unavailable") {
    emit({
      type: "error",
      code: "unavailable",
      reason: normalized?.status === "unavailable" ? normalized.reason : "engine-error",
      message: "The execution server did not respond.",
    });
    return;
  }

  let outputBytes = 0;
  let streamTruncated = false;
  const emitStream = (stream: "stdout" | "stderr", raw: string) => {
    if (!raw) return;
    const clean = sanitizeInteractiveOutput(raw);
    if (!clean) return;
    const bytes = Buffer.byteLength(clean, "utf8");
    if (outputBytes + bytes > maxOutputBytes) {
      const remaining = maxOutputBytes - outputBytes;
      if (remaining > 0) {
        emit({ type: "data", stream, data: truncateUtf8(clean, remaining) });
        outputBytes = maxOutputBytes;
      }
      streamTruncated = true;
      return;
    }
    outputBytes += bytes;
    emit({ type: "data", stream, data: clean });
  };

  const rawRecord = isRecord(rawResponse) ? rawResponse : {};
  const rawCompile = readRawStage(rawRecord.compile);
  const rawRun = readRawStage(rawRecord.run);

  if (rawCompile) {
    emit({ type: "stage", stage: "compile" });
    if (rawCompile.stdout || rawCompile.stderr) {
      emitStream("stdout", rawCompile.stdout);
      emitStream("stderr", rawCompile.stderr);
    } else if (rawCompile.output) {
      emitStream("stderr", rawCompile.output);
    }
    emit({ type: "exit", stage: "compile", code: rawCompile.code, signal: rawCompile.signal });
  }

  if (normalized.status !== "compile-error" && rawRun) {
    emit({ type: "stage", stage: "run" });
    if (rawRun.stdout || rawRun.stderr) {
      emitStream("stdout", rawRun.stdout);
      emitStream("stderr", rawRun.stderr);
    } else if (rawRun.output) {
      emitStream("stdout", rawRun.output);
    }
    emit({ type: "exit", stage: "run", code: normalized.exitCode, signal: normalized.signal });
  }

  const outcome: InteractiveOutcome =
    streamTruncated && normalized.status === "ok"
      ? "output-limit"
      : normalized.status === "busy"
        ? "runtime-error"
        : normalized.status;
  const durationMs =
    normalized.wallTimeMs !== null ? Math.round(normalized.wallTimeMs) : Math.round(performance.now() - startedAt);

  emit({
    type: "done",
    outcome,
    durationMs,
    exitCode: normalized.exitCode,
    signal: normalized.signal,
    truncated: normalized.truncated || streamTruncated,
    memoryBytes: normalized.memoryBytes,
    cpuTimeMs: normalized.cpuTimeMs,
  });

  log("info", "code_execution.interactive_completed", {
    tool: definitionKey,
    version: language.versionId,
    outcome,
    durationMs,
    sourceChars: source.length,
    outputBytes,
    mode: "batch",
  });
}

type StageExit = {
  code: number | null;
  signal: string | null;
  memoryBytes: number | null;
  cpuTimeMs: number | null;
};

async function bridgePistonWebSocket(ctx: {
  readonly config: CodeExecutionConfig;
  readonly language: CodeLanguage;
  readonly source: string;
  readonly files: readonly CodeProjectFile[];
  readonly args: readonly string[];
  readonly definitionKey: string;
  readonly clientKey: string;
  readonly signal: AbortSignal;
  readonly emit: (event: InteractiveEvent) => void;
  readonly startedAt: number;
  readonly wallTimeoutMs: number;
  readonly idleTimeoutMs: number;
  readonly maxOutputBytes: number;
}): Promise<void> {
  const { config, language, source, files, args, definitionKey, clientKey, signal, emit, startedAt } = ctx;
  const store = getStore();
  const sessionId = crypto.randomBytes(18).toString("base64url");
  const token = crypto.randomBytes(24).toString("base64url");
  const tokenBuf = Buffer.from(token, "utf8");

  const wsUrl = toWebSocketUrl(config.url);
  // Node 24/26 Undici WebSocket supports `{ headers }` for server-to-server bearer auth.
  const WebSocketCtor = globalThis.WebSocket as unknown as new (
    url: string,
    init?: { headers?: Record<string, string> },
  ) => WebSocket;
  const ws = new WebSocketCtor(wsUrl, {
    headers: { authorization: `Bearer ${config.token}` },
  });

  await new Promise<void>((resolve) => {
    let opened = false;
    let settled = false;
    let outputBytes = 0;
    let truncated = false;
    let forcedOutcome: InteractiveOutcome | null = null;
    let compileExit: StageExit | null = null;
    let runExit: StageExit | null = null;
    let errorMessage: string | null = null;

    let wallTimer: ReturnType<typeof setTimeout> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const sendJson = (payload: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(payload));
        } catch {
          // Socket may already be closing.
        }
      }
    };

    const forceStop = (outcome: InteractiveOutcome) => {
      if (!forcedOutcome) forcedOutcome = outcome;
      sendJson({ type: "signal", signal: "SIGKILL" });
      try {
        ws.close(1000, outcome);
      } catch {
        // Ignore close errors.
      }
    };

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => forceStop("idle-timeout"), ctx.idleTimeoutMs);
    };

    const cleanup = () => {
      if (wallTimer) clearTimeout(wallTimer);
      if (idleTimer) clearTimeout(idleTimer);
      wallTimer = null;
      idleTimer = null;
      store.sessions.delete(sessionId);
      signal.removeEventListener("abort", onAbort);
    };

    const finish = (outcome: InteractiveOutcome | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      const durationMs = Math.round(performance.now() - startedAt);
      if (outcome !== null) {
        const finalExit = runExit ?? compileExit;
        emit({
          type: "done",
          outcome,
          durationMs,
          exitCode: finalExit?.code ?? null,
          signal: finalExit?.signal ?? null,
          truncated,
          memoryBytes: finalExit?.memoryBytes ?? null,
          cpuTimeMs: finalExit?.cpuTimeMs ?? null,
        });
        log("info", "code_execution.interactive_completed", {
          tool: definitionKey,
          version: language.versionId,
          outcome,
          durationMs,
          sourceChars: source.length,
          outputBytes,
        });
      }
      resolve();
    };

    const onAbort = () => {
      forceStop("cancelled");
      finish("cancelled");
    };

    if (signal.aborted) {
      try {
        ws.close();
      } catch {}
      finish("cancelled");
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });

    ws.addEventListener("open", () => {
      opened = true;
      store.sessions.set(sessionId, {
        id: sessionId,
        tokenBuf,
        clientKey,
        stdinBytes: 0,
        sendStdin: (data) => {
          resetIdleTimer();
          sendJson({ type: "data", stream: "stdin", data });
        },
        sendEof: () => {
          resetIdleTimer();
          sendJson({ type: "eof" });
        },
        kill: () => {
          forceStop("cancelled");
        },
      });

      emit({ type: "session", id: sessionId, token });
      wallTimer = setTimeout(() => forceStop("time-limit"), ctx.wallTimeoutMs);
      resetIdleTimer();
      sendJson(buildInteractiveInitPayload(language, source, files, args));
    });

    ws.addEventListener("message", (event) => {
      if (settled) return;
      resetIdleTimer();
      let msg: unknown;
      try {
        msg = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
      } catch {
        return;
      }
      if (!isRecord(msg) || typeof msg.type !== "string") return;

      if (msg.type === "stage" && (msg.stage === "compile" || msg.stage === "run")) {
        emit({ type: "stage", stage: msg.stage });
        return;
      }

      if (msg.type === "data" && (msg.stream === "stdout" || msg.stream === "stderr") && typeof msg.data === "string") {
        const clean = sanitizeInteractiveOutput(msg.data);
        const bytes = Buffer.byteLength(clean, "utf8");
        if (outputBytes + bytes > ctx.maxOutputBytes) {
          const remaining = ctx.maxOutputBytes - outputBytes;
          if (remaining > 0) {
            emit({ type: "data", stream: msg.stream, data: truncateUtf8(clean, remaining) });
            outputBytes = ctx.maxOutputBytes;
          }
          truncated = true;
          forceStop("output-limit");
          return;
        }
        outputBytes += bytes;
        emit({ type: "data", stream: msg.stream, data: clean });
        return;
      }

      if (msg.type === "exit" && (msg.stage === "compile" || msg.stage === "run")) {
        const code = typeof msg.code === "number" && Number.isFinite(msg.code) ? msg.code : null;
        const sig = typeof msg.signal === "string" && msg.signal ? msg.signal : null;
        const memoryBytes = typeof msg.memory === "number" && Number.isFinite(msg.memory) ? msg.memory : null;
        const cpuTimeMs = typeof msg.cpu_time === "number" && Number.isFinite(msg.cpu_time) ? msg.cpu_time : null;
        if (msg.stage === "compile") compileExit = { code, signal: sig, memoryBytes, cpuTimeMs };
        else runExit = { code, signal: sig, memoryBytes, cpuTimeMs };
        emit({ type: "exit", stage: msg.stage, code, signal: sig });
        return;
      }

      if (msg.type === "error" && typeof msg.message === "string") {
        errorMessage = msg.message;
      }
    });

    ws.addEventListener("error", () => {
      // Handled deterministically in `close` (after handshake probe if `!opened`).
    });

    ws.addEventListener("close", async () => {
      if (settled) return;
      if (!opened) {
        cleanup();
        const unsupported = await probeConnectUnsupported(config, signal);
        if (unsupported) {
          emit({
            type: "error",
            code: "unsupported",
            message: "Interactive console is not enabled on the execution server.",
          });
        } else {
          emit({
            type: "error",
            code: "unavailable",
            reason: "unreachable",
            message: "Could not open an interactive connection to the execution server.",
          });
        }
        finish(null);
        return;
      }

      if (forcedOutcome) {
        finish(forcedOutcome);
        return;
      }

      if (errorMessage && !runExit && !compileExit) {
        cleanup();
        emit({
          type: "error",
          code: "engine-error",
          message: "The execution server rejected the interactive run.",
        });
        finish(null);
        return;
      }

      let outcome: InteractiveOutcome = "ok";
      if (compileExit && compileExit.code !== 0 && !runExit) {
        outcome = compileExit.signal === "SIGKILL" ? "time-limit" : "compile-error";
      } else if (runExit) {
        if (runExit.signal) {
          outcome =
            runExit.signal === "SIGKILL" && performance.now() - startedAt >= ctx.wallTimeoutMs - 500
              ? "time-limit"
              : "killed";
        } else if (runExit.code !== 0) {
          outcome = "runtime-error";
        }
      }
      finish(outcome);
    });
  });
}

import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  ROOT_CONTEXT,
  context as otelContext,
  trace as otelTrace,
  type Context,
  type ContextManager,
  type SpanContext,
} from "@opentelemetry/api";
import { TracerProvider, type SpanExporter } from "@opentelemetry/sdk-trace";
import { LangfuseSpanProcessor, isDefaultExportSpan } from "@langfuse/otel";
import {
  getActiveSpanId,
  getActiveTraceId,
  propagateAttributes,
  setLangfuseTracerProvider,
  startActiveObservation,
  startObservation,
  updateActiveObservation,
  type LangfuseAgent,
  type LangfuseGeneration,
  type LangfuseGenerationAttributes,
  type LangfuseObservationType,
  type LangfuseRetriever,
  type LangfuseSpanAttributes,
  type LangfuseTool,
} from "@langfuse/tracing";
import type { Telemetry } from "ai";
import config from "../config/config.ts";
import { errorMessage } from "../../utils/errorMessage.ts";
import { log } from "./logger.ts";

/**
 * Minimal Node.js AsyncLocalStorage ContextManager so nested async observations
 * keep parent-child hierarchy even when Sentry's OTel SDK is disabled.
 */
class NodeAsyncContextManager implements ContextManager {
  private storage = new AsyncLocalStorage<Context>();
  active(): Context {
    return this.storage.getStore() ?? ROOT_CONTEXT;
  }
  with<A extends unknown[], F extends (...args: A) => ReturnType<F>>(
    ctx: Context,
    fn: F,
    thisArg?: ThisParameterType<F>,
    ...args: A
  ): ReturnType<F> {
    return this.storage.run(ctx, () => fn.apply(thisArg, args));
  }
  bind<T>(ctx: Context, target: T): T {
    if (typeof target === "function") {
      return ((...args: unknown[]) =>
        this.storage.run(ctx, () => (target as (...inner: unknown[]) => unknown)(...args))) as unknown as T;
    }
    return target;
  }
  enable(): this {
    return this;
  }
  disable(): this {
    this.storage.disable();
    return this;
  }
}

const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|x-api-key|api[-_]?key|secret|password|passwd|token|access[-_]?token|refresh[-_]?token|id[-_]?token|private[-_]?key|encryption[-_]?key|credentials?)$/i;

function sanitizeString(value: string): string {
  return value
    .replace(/#share=[^\s"'<>]*/gi, "#share=[Filtered]")
    .replace(/\b(postgres(?:ql)?|rediss?|https?):\/\/[^\s/@]+:[^\s/@]*@/gi, "$1://[Filtered]@")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [Filtered]")
    .replace(/\b(sk-lf-|pk-lf-|sk-ant-|sk-proj-|sk-)[A-Za-z0-9_-]{8,}/g, "$1[Filtered]")
    .replace(/\b(password|token|secret|authorization|api[_-]?key)\s*([=:])\s*([^\s&,;"'}]+)/gi, "$1$2[Filtered]");
}

/**
 * Masks secrets, tokens, credentials, and raw binary payloads before any span leaves the server.
 * Handles circular references and caps traversal depth.
 */
export function sanitizeLangfuseData(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return sanitizeString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) return `[binary ${value.byteLength} bytes]`;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error)
    return { name: value.name, message: sanitizeString(errorMessage(value, "Unknown error")) };
  if (typeof value !== "object") return String(value);
  if (depth >= 8) return "[truncated]";
  if (seen.has(value)) return "[circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    const capped = value.slice(0, 100).map((item) => sanitizeLangfuseData(item, depth + 1, seen));
    if (value.length > 100) capped.push(`[+${value.length - 100} more items]`);
    return capped;
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = "[Filtered]";
    } else if (key.toLowerCase() === "headers" && entry && typeof entry === "object" && !Array.isArray(entry)) {
      const safeHeaders: Record<string, unknown> = {};
      for (const [headerName, headerValue] of Object.entries(entry as Record<string, unknown>)) {
        safeHeaders[headerName] = SENSITIVE_KEY_PATTERN.test(headerName)
          ? "[Filtered]"
          : sanitizeLangfuseData(headerValue, depth + 1, seen);
      }
      sanitized[key] = safeHeaders;
    } else {
      sanitized[key] = sanitizeLangfuseData(entry, depth + 1, seen);
    }
  }
  return sanitized;
}

/** Converts any slug, kebab-case, snake_case, or camelCase identifier into a readable label. */
export function humanizeName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  if (!cleaned) return "Unknown";
  return cleaned[0].toUpperCase() + cleaned.slice(1);
}

/** Human-readable root trace name derived dynamically from integration, operation, and agent metadata. */
export function formatRunTraceName(params: {
  integrationKey: string;
  operation: string;
  agentName?: string;
  isResume?: boolean;
}): string {
  const area = humanizeName(params.integrationKey);
  if (params.isResume) return `${area} · Resume approved tool`;
  if (params.agentName?.trim()) return `${area} · ${params.agentName.trim()}`;
  return `${area} · ${humanizeName(params.operation)}`;
}

export type ToolTraceLabel = {
  /** Human-readable name displayed in the Langfuse waterfall (e.g. "Custom tool · Fetch SEO data"). */
  displayName?: string;
  kind?: "skill" | "delegate" | "custom" | "mcp" | "builtin" | "tool";
  rawName?: string;
  serverName?: string;
  agentName?: string;
  metadata?: Record<string, unknown>;
};

/** Builds a human-readable observation name for any dynamic tool without hardcoding tool lists. */
export function formatToolObservationName(toolName: string, label?: ToolTraceLabel, input?: unknown): string {
  if (label?.displayName?.trim()) return label.displayName.trim();
  if (toolName === "load_skill") {
    const key =
      input && typeof input === "object" && "key" in input && typeof (input as { key?: unknown }).key === "string"
        ? (input as { key: string }).key
        : undefined;
    return key ? `Load skill · ${humanizeName(key)}` : "Load skill";
  }
  if (toolName.startsWith("delegate_")) {
    const target = label?.agentName?.trim() || humanizeName(toolName.slice("delegate_".length));
    return `Subagent · ${target}`;
  }
  if (toolName.startsWith("cs_")) {
    const target = label?.rawName?.trim() || humanizeName(toolName.slice("cs_".length));
    return `Custom tool · ${target}`;
  }
  if (toolName.startsWith("mcp_")) {
    const fallbackTool = humanizeName(toolName.replace(/^mcp_[a-zA-Z0-9]+_/, ""));
    const raw = label?.rawName?.trim() || fallbackTool;
    return label?.serverName?.trim() ? `MCP · ${label.serverName.trim()} / ${raw}` : `MCP · ${raw}`;
  }
  return `Tool · ${label?.rawName?.trim() || humanizeName(toolName)}`;
}

type LangfuseRuntime = {
  provider: TracerProvider;
  processor: LangfuseSpanProcessor;
  baseUrl: string;
};

type GlobalLangfuseState = {
  runtime: LangfuseRuntime | null;
  contextManagerInstalled: boolean;
  parentStorage: AsyncLocalStorage<SpanContext>;
};

const GLOBAL_STATE_KEY = Symbol.for("canopy.langfuse.state");

/**
 * Shared via globalThis so `initializeLangfuse()` in `instrumentation.ts` and
 * tracing calls inside bundled Next.js route chunks always see the same runtime.
 */
function langfuseState(): GlobalLangfuseState {
  const host = globalThis as typeof globalThis & { [GLOBAL_STATE_KEY]?: GlobalLangfuseState };
  if (!host[GLOBAL_STATE_KEY]) {
    host[GLOBAL_STATE_KEY] = {
      runtime: null,
      contextManagerInstalled: false,
      parentStorage: new AsyncLocalStorage<SpanContext>(),
    };
  } else if (!host[GLOBAL_STATE_KEY].parentStorage) {
    host[GLOBAL_STATE_KEY].parentStorage = new AsyncLocalStorage<SpanContext>();
  }
  return host[GLOBAL_STATE_KEY];
}

/**
 * Tracks the innermost active Langfuse span independently of third-party OTel spans
 * (such as Sentry's Vercel AI / HTTP spans on Sentry's own TracerProvider) so child
 * Langfuse observations never inherit an unexported parent span and become detached roots.
 */
function activeLangfuseParent(): SpanContext | undefined {
  return langfuseState().parentStorage.getStore();
}

function withLangfuseParent<T>(spanContext: SpanContext, fn: () => T): T {
  return langfuseState().parentStorage.run(spanContext, fn);
}

function ensureContextManager() {
  const state = langfuseState();
  if (state.contextManagerInstalled) return;
  // Returns false (safe no-op) if Sentry or another OTel SDK already registered a ContextManager.
  otelContext.setGlobalContextManager(new NodeAsyncContextManager());
  state.contextManagerInstalled = true;
}

export function isLangfuseEnabled(): boolean {
  return langfuseState().runtime !== null;
}

/**
 * Initializes Langfuse tracing on an isolated OpenTelemetry TracerProvider so it
 * coexists cleanly with Sentry without overwriting Sentry's global TracerProvider.
 */
export function initializeLangfuse(): boolean {
  const state = langfuseState();
  if (state.runtime) return true;
  const settings = config.langfuse;
  if (!settings.enabled || !settings.publicKey || !settings.secretKey) {
    log("info", "langfuse.disabled", { reason: "missing_credentials" });
    return false;
  }
  ensureContextManager();
  const processor = new LangfuseSpanProcessor({
    publicKey: settings.publicKey,
    secretKey: settings.secretKey,
    baseUrl: settings.baseUrl,
    environment: settings.environment,
    release: process.env.RELEASE_SHA?.trim() || process.env.VERCEL_GIT_COMMIT_SHA?.trim() || undefined,
    shouldExportSpan: ({ otelSpan }) => isDefaultExportSpan(otelSpan),
    mask: ({ data }) => sanitizeLangfuseData(data),
  });
  const provider = new TracerProvider({ spanProcessors: [processor] });
  setLangfuseTracerProvider(provider);
  state.runtime = { provider, processor, baseUrl: settings.baseUrl };
  log("info", "langfuse.initialized", {
    baseUrl: settings.baseUrl,
    environment: settings.environment,
  });
  return true;
}

/** Test-only initializer using an in-memory exporter so unit tests assert real OTel spans. */
export function initializeLangfuseForTest(exporter: SpanExporter, options?: { environment?: string }): void {
  ensureContextManager();
  const processor = new LangfuseSpanProcessor({
    exporter,
    exportMode: "immediate",
    environment: options?.environment ?? "test",
    shouldExportSpan: ({ otelSpan }) => isDefaultExportSpan(otelSpan),
    mask: ({ data }) => sanitizeLangfuseData(data),
  });
  const provider = new TracerProvider({ spanProcessors: [processor] });
  setLangfuseTracerProvider(provider);
  langfuseState().runtime = { provider, processor, baseUrl: "https://langfuse.test" };
}

export async function flushLangfuse(): Promise<void> {
  const active = langfuseState().runtime;
  if (!active) return;
  try {
    await active.processor.forceFlush();
  } catch (error) {
    log("warn", "langfuse.flush_failed", { error: errorMessage(error, "Flush failed") });
  }
}

export async function shutdownLangfuse(): Promise<void> {
  const state = langfuseState();
  const active = state.runtime;
  state.runtime = null;
  setLangfuseTracerProvider(null);
  if (!active) return;
  try {
    await active.provider.shutdown();
  } catch {
    /* Ignore shutdown errors during process exit. */
  }
}

/** Returns the active OpenTelemetry trace/span IDs (from Langfuse or Sentry) for log correlation. */
export function activeTraceContext(): { traceId: string; spanId: string } | null {
  const spanContext = otelTrace.getActiveSpan()?.spanContext();
  if (spanContext && spanContext.traceId && !/^0+$/.test(spanContext.traceId)) {
    return { traceId: spanContext.traceId, spanId: spanContext.spanId };
  }
  const traceId = getActiveTraceId();
  const spanId = getActiveSpanId();
  return traceId && spanId ? { traceId, spanId } : null;
}

export function langfuseTraceUrl(traceId: string | undefined): string | undefined {
  const active = langfuseState().runtime;
  if (!traceId || !active) return undefined;
  return `${active.baseUrl}/trace/${traceId}`;
}

export interface TraceHandle {
  readonly traceId: string | undefined;
  readonly spanId: string | undefined;
  update(attributes: LangfuseSpanAttributes & Partial<LangfuseGenerationAttributes>): void;
}

const NOOP_HANDLE: TraceHandle = {
  traceId: undefined,
  spanId: undefined,
  update() {},
};

/**
 * Wraps a top-level assistant/AI run in a named Langfuse trace with propagated
 * session, user, tags, and metadata so every nested stage, agent, LLM call,
 * skill, and tool nests into one waterfall.
 */
export async function traceRun<T>(
  params: {
    name: string;
    sessionId?: string | null;
    userId?: string | null;
    tags?: string[];
    metadata?: Record<string, string>;
    input?: unknown;
  },
  fn: (handle: TraceHandle) => Promise<T>,
): Promise<T> {
  if (!isLangfuseEnabled()) return fn(NOOP_HANDLE);
  const safeMetadata = params.metadata ? (sanitizeLangfuseData(params.metadata) as Record<string, string>) : undefined;
  return propagateAttributes(
    {
      traceName: params.name,
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
      ...(params.userId ? { userId: params.userId } : {}),
      ...(params.tags?.length ? { tags: params.tags } : {}),
      ...(safeMetadata ? { metadata: safeMetadata } : {}),
    },
    () =>
      startActiveObservation(
        params.name,
        async (observation) => {
          if (params.input !== undefined) observation.update({ input: params.input });
          const handle: TraceHandle = {
            traceId: observation.traceId,
            spanId: observation.id,
            update(attributes) {
              observation.update(attributes);
            },
          };
          try {
            return await withLangfuseParent(observation.otelSpan.spanContext(), () => fn(handle));
          } catch (error) {
            observation.update({
              level: "ERROR",
              statusMessage: errorMessage(error, "Run failed"),
            });
            throw error;
          }
        },
        { asType: "agent" },
      ),
  );
}

/**
 * Wraps any dynamic step (agent, subagent, pipeline stage, tool, skill, generation, or span)
 * as a child observation in the active trace. Safe no-op when Langfuse is disabled.
 */
export async function traceObservation<T>(
  name: string,
  options: {
    asType?: Exclude<LangfuseObservationType, "event">;
    input?: unknown;
    metadata?: Record<string, unknown>;
    model?: string;
    modelParameters?: Record<string, string | number>;
  },
  fn: (handle: TraceHandle) => Promise<T>,
): Promise<T> {
  if (!isLangfuseEnabled()) return fn(NOOP_HANDLE);
  const asType = options.asType ?? "span";
  const parentSpanContext = activeLangfuseParent();
  const run = async (observation: {
    traceId: string;
    id: string;
    otelSpan: { spanContext: () => SpanContext };
    update: (attrs: LangfuseSpanAttributes & Partial<LangfuseGenerationAttributes>) => unknown;
  }) => {
    observation.update({
      ...(options.input !== undefined ? { input: options.input } : {}),
      ...(options.metadata ? { metadata: options.metadata } : {}),
      ...(options.model ? { model: options.model } : {}),
      ...(options.modelParameters ? { modelParameters: options.modelParameters } : {}),
    });
    const handle: TraceHandle = {
      traceId: observation.traceId,
      spanId: observation.id,
      update(attributes) {
        observation.update(attributes);
      },
    };
    try {
      return await withLangfuseParent(observation.otelSpan.spanContext(), () => fn(handle));
    } catch (error) {
      observation.update({
        level: "ERROR",
        statusMessage: errorMessage(error, "Operation failed"),
      });
      throw error;
    }
  };
  const obsOpts = parentSpanContext ? { parentSpanContext } : {};
  switch (asType) {
    case "generation":
      return startActiveObservation(name, run, { ...obsOpts, asType: "generation" });
    case "agent":
      return startActiveObservation(name, run, { ...obsOpts, asType: "agent" });
    case "tool":
      return startActiveObservation(name, run, { ...obsOpts, asType: "tool" });
    case "chain":
      return startActiveObservation(name, run, { ...obsOpts, asType: "chain" });
    case "retriever":
      return startActiveObservation(name, run, { ...obsOpts, asType: "retriever" });
    case "evaluator":
      return startActiveObservation(name, run, { ...obsOpts, asType: "evaluator" });
    case "guardrail":
      return startActiveObservation(name, run, { ...obsOpts, asType: "guardrail" });
    case "embedding":
      return startActiveObservation(name, run, { ...obsOpts, asType: "embedding" });
    default:
      return startActiveObservation(name, run, { ...obsOpts, asType: "span" });
  }
}

/** Emits a point-in-time event (e.g. approval pause, retry backoff, non-fatal tool failure). */
export function recordTraceEvent(
  name: string,
  attributes?: Pick<LangfuseSpanAttributes, "input" | "output" | "metadata" | "level" | "statusMessage">,
): void {
  if (!isLangfuseEnabled()) return;
  const parentSpanContext = activeLangfuseParent();
  startObservation(name, attributes ?? {}, {
    asType: "event",
    ...(parentSpanContext ? { parentSpanContext } : {}),
  });
}

/** Enriches the currently active observation (no-op when disabled or outside a trace). */
export function enrichActiveObservation(
  attributes: LangfuseSpanAttributes,
  asType: "span" | "tool" | "agent" | "chain" | "retriever" = "span",
): void {
  if (!isLangfuseEnabled() || !getActiveSpanId()) return;
  switch (asType) {
    case "tool":
      updateActiveObservation(attributes, { asType: "tool" });
      break;
    case "agent":
      updateActiveObservation(attributes, { asType: "agent" });
      break;
    case "chain":
      updateActiveObservation(attributes, { asType: "chain" });
      break;
    case "retriever":
      updateActiveObservation(attributes, { asType: "retriever" });
      break;
    default:
      updateActiveObservation(attributes, { asType: "span" });
      break;
  }
}

function usageToLangfuse(usage: {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number; noCacheTokens?: number };
  outputTokenDetails?: { textTokens?: number; reasoningTokens?: number };
}): Record<string, number> | undefined {
  const details: Record<string, number> = {};
  if (typeof usage.inputTokens === "number") details.input = usage.inputTokens;
  if (typeof usage.outputTokens === "number") details.output = usage.outputTokens;
  if (typeof usage.totalTokens === "number") details.total = usage.totalTokens;
  if (typeof usage.inputTokenDetails?.cacheReadTokens === "number")
    details.input_cache_read = usage.inputTokenDetails.cacheReadTokens;
  if (typeof usage.inputTokenDetails?.cacheWriteTokens === "number")
    details.input_cache_write = usage.inputTokenDetails.cacheWriteTokens;
  if (typeof usage.outputTokenDetails?.reasoningTokens === "number")
    details.output_reasoning = usage.outputTokenDetails.reasoningTokens;
  return Object.keys(details).length ? details : undefined;
}

/**
 * AI SDK v7 `Telemetry` integration: automatically traces every LLM step and every
 * tool execution (skills, custom tools, MCP tools, builtin tools, subagent delegations)
 * into the active Langfuse trace with human-readable names and nested context propagation.
 */
export function createLangfuseAITelemetry(options: {
  provider: string;
  stageLabel?: string;
  metadata?: Record<string, string>;
  toolLabels?: Record<string, ToolTraceLabel>;
}): Telemetry | undefined {
  if (!isLangfuseEnabled()) return undefined;

  const activeCalls = new Map<string, LangfuseGeneration>();
  const activeTools = new Map<string, LangfuseTool | LangfuseAgent | LangfuseRetriever>();
  // Capture the enclosing Langfuse parent and OTel baggage before streamText/generateText starts
  // so neither Sentry's AI SDK tracingChannel spans nor Web Stream boundaries can orphan child spans.
  const capturedParent = activeLangfuseParent();
  const capturedOtelContext = otelContext.active();

  const startInLangfuseParent = <T>(fn: (parentSpanContext?: SpanContext) => T): T => {
    const liveParent = activeLangfuseParent();
    if (liveParent) return fn(liveParent);
    if (capturedParent) return otelContext.with(capturedOtelContext, () => fn(capturedParent));
    return fn(undefined);
  };

  const startGenerationForCall = (event: {
    callId: string;
    modelId?: string;
    provider?: string;
    instructions?: unknown;
    messages?: unknown;
    tools?: ReadonlyArray<unknown>;
  }): LangfuseGeneration => {
    const existing = activeCalls.get(event.callId);
    if (existing) return existing;
    const modelId = event.modelId || "unknown";
    const providerName = event.provider || options.provider;
    const obsName = options.stageLabel
      ? `LLM · ${options.stageLabel} (${modelId})`
      : `LLM · ${humanizeName(providerName)} (${modelId})`;

    const generation = startInLangfuseParent((parentSpanContext) =>
      startObservation(
        obsName,
        {
          model: modelId,
          input: {
            ...(event.instructions !== undefined ? { instructions: event.instructions } : {}),
            ...(event.messages !== undefined ? { messages: event.messages } : {}),
          },
          metadata: {
            provider: providerName,
            ...(options.metadata ?? {}),
            ...(event.tools?.length ? { toolCount: event.tools.length } : {}),
          },
        },
        { asType: "generation", ...(parentSpanContext ? { parentSpanContext } : {}) },
      ),
    );
    activeCalls.set(event.callId, generation);
    return generation;
  };

  const startToolForCall = (event: {
    callId: string;
    toolCallId: string;
    toolName: string;
    input?: unknown;
  }): LangfuseTool | LangfuseAgent | LangfuseRetriever => {
    const key = `${event.callId}:${event.toolCallId}`;
    const existing = activeTools.get(key);
    if (existing) return existing;
    const label = options.toolLabels?.[event.toolName];
    const obsName = formatToolObservationName(event.toolName, label, event.input);
    const attrs = {
      input: event.input,
      metadata: {
        toolName: event.toolName,
        toolCallId: event.toolCallId,
        ...(label?.kind ? { toolKind: label.kind } : {}),
        ...(label?.serverName ? { mcpServer: label.serverName } : {}),
        ...(label?.agentName ? { subagent: label.agentName } : {}),
        ...(label?.metadata ?? {}),
      },
    };
    // Follow Langfuse observation-type best practices: subagent dispatches are `agent` nodes
    // (driving Agent Graphs without duplicate tool+agent wrappers), skill lookups are `retriever`.
    const toolObs: LangfuseTool | LangfuseAgent | LangfuseRetriever = startInLangfuseParent((parentSpanContext) => {
      const parentOpts = parentSpanContext ? { parentSpanContext } : {};
      return label?.kind === "delegate" || event.toolName.startsWith("delegate_")
        ? startObservation(obsName, attrs, { ...parentOpts, asType: "agent" })
        : label?.kind === "skill" || event.toolName === "load_skill"
          ? startObservation(obsName, attrs, { ...parentOpts, asType: "retriever" })
          : startObservation(obsName, attrs, { ...parentOpts, asType: "tool" });
    });
    activeTools.set(key, toolObs);
    return toolObs;
  };

  const closeDangling = (error?: unknown, aborted = false) => {
    for (const [id, generation] of activeCalls) {
      if (error !== undefined) {
        generation.update({ level: "ERROR", statusMessage: errorMessage(error, "Language model call failed") });
      } else if (aborted) {
        generation.update({ level: "WARNING", statusMessage: "Aborted" });
      }
      generation.end();
      activeCalls.delete(id);
    }
    for (const [key, toolObs] of activeTools) {
      if (error !== undefined) {
        toolObs.update({ level: "ERROR", statusMessage: errorMessage(error, "Tool execution failed") });
      } else if (aborted) {
        toolObs.update({ level: "WARNING", statusMessage: "Aborted" });
      }
      toolObs.end();
      activeTools.delete(key);
    }
  };

  return {
    onLanguageModelCallStart(event) {
      startGenerationForCall(event);
    },

    async executeLanguageModelCall(call) {
      const generation = startGenerationForCall(call);
      const baseCtx = activeLangfuseParent() ? otelContext.active() : capturedOtelContext;
      const ctx = otelTrace.setSpan(baseCtx, generation.otelSpan);
      try {
        return await withLangfuseParent(generation.otelSpan.spanContext(), () =>
          otelContext.with(ctx, () => call.execute()),
        );
      } catch (error) {
        generation.update({
          level: "ERROR",
          statusMessage: errorMessage(error, "Language model call failed"),
        });
        throw error;
      }
    },

    onLanguageModelCallEnd(event) {
      const generation = activeCalls.get(event.callId);
      if (!generation) return;
      activeCalls.delete(event.callId);

      const textParts = event.content
        .filter((part): part is Extract<typeof part, { type: "text" }> => part.type === "text")
        .map((part) => part.text);
      const toolCalls = event.content
        .filter((part): part is Extract<typeof part, { type: "tool-call" }> => part.type === "tool-call")
        .map((part) => ({ id: part.toolCallId, name: part.toolName, input: part.input }));
      const reasoningParts = event.content
        .filter((part): part is Extract<typeof part, { type: "reasoning" }> => part.type === "reasoning")
        .map((part) => part.text);

      const output: Record<string, unknown> = {};
      if (textParts.length) output.text = textParts.join("");
      if (toolCalls.length) output.toolCalls = toolCalls;
      if (reasoningParts.length) output.reasoning = reasoningParts.join("");

      generation.update({
        model: event.modelId,
        output: Object.keys(output).length ? output : null,
        usageDetails: usageToLangfuse(event.usage),
        metadata: {
          finishReason: event.finishReason,
          responseId: event.responseId,
          responseTimeMs: event.performance.responseTimeMs,
          ...(event.performance.effectiveOutputTokensPerSecond !== undefined &&
          Number.isFinite(event.performance.effectiveOutputTokensPerSecond)
            ? { outputTokensPerSecond: Math.round(event.performance.effectiveOutputTokensPerSecond) }
            : {}),
        },
      });
      generation.end();
    },

    onToolExecutionStart(event) {
      startToolForCall({
        callId: event.callId,
        toolCallId: event.toolCall.toolCallId,
        toolName: event.toolCall.toolName,
        input: event.toolCall.input,
      });
    },

    async executeTool(call) {
      const toolName = call.toolCall?.toolName ?? "tool";
      const toolObs = startToolForCall({
        callId: call.callId,
        toolCallId: call.toolCallId,
        toolName,
        input: call.toolCall?.input,
      });
      const baseCtx = activeLangfuseParent() ? otelContext.active() : capturedOtelContext;
      const ctx = otelTrace.setSpan(baseCtx, toolObs.otelSpan);
      try {
        return await withLangfuseParent(toolObs.otelSpan.spanContext(), () =>
          otelContext.with(ctx, () => call.execute()),
        );
      } catch (error) {
        toolObs.update({
          level: "ERROR",
          statusMessage: errorMessage(error, `Tool "${toolName}" failed`),
        });
        throw error;
      }
    },

    onToolExecutionEnd(event) {
      const key = `${event.callId}:${event.toolCall.toolCallId}`;
      const toolObs = activeTools.get(key);
      if (!toolObs) return;
      activeTools.delete(key);

      if (event.toolOutput.type === "tool-error") {
        toolObs.update({
          level: "ERROR",
          statusMessage: errorMessage(event.toolOutput.error, "Tool execution error"),
          output: { error: errorMessage(event.toolOutput.error, "Tool execution error") },
          metadata: { toolExecutionMs: event.toolExecutionMs },
        });
      } else {
        toolObs.update({
          output: event.toolOutput.output,
          metadata: { toolExecutionMs: event.toolExecutionMs },
        });
      }
      toolObs.end();
    },

    onAbort() {
      closeDangling(undefined, true);
    },

    onError(error) {
      closeDangling(error);
    },

    onEnd() {
      closeDangling();
    },
  };
}

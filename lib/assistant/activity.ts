import type {
  AssistantActivityStatus,
  AssistantActivityStep,
  AssistantClientActionCall,
  AssistantClientActionResult,
  AssistantEvent,
  AssistantMessagePart,
} from "./types.ts";

export const MAX_ACTIVITY_STEPS = 80;
const MAX_ACTIVITY_TEXT_CHARS = 8_000;
const MAX_VALUE_STRING_CHARS = 1_200;
const MAX_ARRAY_ITEMS = 16;
const MAX_OBJECT_KEYS = 24;
const MAX_VALUE_DEPTH = 4;

export type SanitizeOptions = {
  maxDepth?: number;
  maxArrayItems?: number;
  maxObjectKeys?: number;
  maxStringChars?: number;
  redactHeaders?: boolean;
};

export const SENSITIVE_KEY_PATTERN =
  /(secret|password|passwd|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|bearer[-_]?token|session[-_]?token|private[-_]?key|encryption[-_]?key|credential|authorization|cookie|^token$)/i;

export function isSensitiveKey(key: string, redactHeaders = true): boolean {
  return SENSITIVE_KEY_PATTERN.test(key) || (redactHeaders && /^headers?$/i.test(key));
}

function scrubStringText(value: string): string {
  return value
    .replace(/#share=[^\s"'<>]*/gi, "#share=[Filtered]")
    .replace(/\b(postgres(?:ql)?|rediss?|https?):\/\/[^\s/@]+:[^\s/@]*@/gi, "$1://[Filtered]@")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [Filtered]")
    .replace(/\b(sk-lf-|pk-lf-|sk-ant-|sk-proj-|sk-)[A-Za-z0-9_-]{8,}/g, "$1[Filtered]")
    .replace(
      /("[^"]*(?:secret|password|passwd|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|bearer[-_]?token|session[-_]?token|private[-_]?key|encryption[-_]?key|credential|authorization|cookie)[^"]*"|"token")\s*:\s*"(?:[^"\\]|\\.)*"?/gi,
      '$1:"[Filtered]"',
    )
    .replace(
      /\b([A-Za-z0-9_-]*(?:password|passwd|secret|authorization|credential|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|bearer[-_]?token|session[-_]?token|private[-_]?key|encryption[-_]?key)|token)\s*([=:])\s*([^\s&,;"'}]+)/gi,
      "$1$2[Filtered]",
    );
}

/**
 * Redacts secrets/credentials inside plain strings and JSON-encoded objects/arrays.
 * Safe for both server observability and client/browser activity payloads.
 */
export function sanitizeString(
  value: string,
  options?: SanitizeOptions,
  depth = 0,
  seen = new WeakSet<object>(),
): string {
  const maxDepth = options?.maxDepth ?? MAX_VALUE_DEPTH;
  const trimmed = value.trim();
  let scrubbed: string | undefined;
  if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && depth + 1 < maxDepth) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        scrubbed = JSON.stringify(sanitizeValue(parsed, options, depth + 1, seen));
      }
    } catch {
      // Truncated or non-JSON string; fall through to string-level redaction.
    }
  }
  scrubbed ??= scrubStringText(value);
  const maxChars = options?.maxStringChars;
  if (maxChars !== undefined && scrubbed.length > maxChars) {
    return `${scrubbed.slice(0, maxChars)}… [+${scrubbed.length - maxChars} chars]`;
  }
  return scrubbed;
}

function capText(value: string, max = MAX_ACTIVITY_TEXT_CHARS): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

/**
 * Recursively redacts secrets, credentials, binary buffers, cycles, and oversized structures.
 */
export function sanitizeValue(
  value: unknown,
  options: SanitizeOptions = {},
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  const maxDepth = options.maxDepth ?? MAX_VALUE_DEPTH;
  const maxArrayItems = options.maxArrayItems ?? MAX_ARRAY_ITEMS;
  const maxObjectKeys = options.maxObjectKeys ?? MAX_OBJECT_KEYS;
  const redactHeaders = options.redactHeaders ?? true;

  if (value === null || value === undefined) return value;
  if (typeof value === "string") return sanitizeString(value, options, depth, seen);
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return `[binary ${value.byteLength} bytes]`;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return { name: value.name, message: sanitizeString(value.message || "Error", options, depth + 1, seen) };
  }
  if (typeof value !== "object") return sanitizeString(String(value), options, depth, seen);
  if (depth >= maxDepth) return "[truncated]";
  if (seen.has(value)) return "[circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    const out = value.slice(0, maxArrayItems).map((item) => sanitizeValue(item, options, depth + 1, seen));
    if (value.length > maxArrayItems) out.push(`[+${value.length - maxArrayItems} more items]`);
    return out;
  }

  const entries = Object.entries(value as Record<string, unknown>);
  const out: Record<string, unknown> = {};
  const limit = Math.min(entries.length, maxObjectKeys);
  for (let i = 0; i < limit; i += 1) {
    const [key, item] = entries[i];
    out[key] = isSensitiveKey(key, redactHeaders) ? "[Filtered]" : sanitizeValue(item, options, depth + 1, seen);
  }
  if (entries.length > maxObjectKeys) {
    out._truncatedKeys = entries.length - maxObjectKeys;
  }
  return out;
}

const ACTIVITY_SANITIZE_OPTIONS: SanitizeOptions = {
  maxDepth: MAX_VALUE_DEPTH,
  maxArrayItems: MAX_ARRAY_ITEMS,
  maxObjectKeys: MAX_OBJECT_KEYS,
  maxStringChars: MAX_VALUE_STRING_CHARS,
  redactHeaders: true,
};

/**
 * Redacts secrets/credentials and caps nesting, array lengths, keys, and string lengths so
 * activity payloads are safe to stream to the browser and store in Postgres JSONB.
 */
export function sanitizeActivityValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  return sanitizeValue(value, ACTIVITY_SANITIZE_OPTIONS, depth, seen);
}

/** Plain-language label for a tool or browser `ui_*` action name. */
export function humanizeActivityToolName(name: string): string {
  let cleaned = name.trim();
  if (cleaned.startsWith("ui_")) cleaned = cleaned.slice(3);
  else if (cleaned.startsWith("admin_")) cleaned = cleaned.slice(6);
  else if (cleaned.startsWith("mcp__")) {
    const parts = cleaned.split("__").filter(Boolean);
    cleaned = parts.at(-1) ?? cleaned;
  }
  const words = cleaned
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return name;
  return words
    .map((word, index) => {
      const isAcronym = word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word);
      if (isAcronym) return word;
      const lower = word.toLowerCase();
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(" ");
}

/** Extracts the latest bold step heading from model reasoning text, if present. */
export function extractReasoningHeading(text: string): string | undefined {
  const match = [...text.matchAll(/\*\*([^*\n]{1,80})\*\*/g)].at(-1)?.[1]?.trim();
  return match || undefined;
}

/** Short single-line argument hint shown next to a tool step in the timeline. */
export function summarizeActivityInput(toolName: string, input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  const truncate = (s: string, max = 56) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
  const summarizeKeys = (keys: string[]) => {
    const safe = keys.filter((k) => !isSensitiveKey(k));
    if (safe.length === 1) return truncate(safe[0]);
    if (safe.length > 1 && safe.length <= 3) return truncate(safe.join(", "));
    if (safe.length > 3) return `${safe.length} fields`;
    return undefined;
  };

  const safeString = (value: unknown) => {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed && trimmed !== "[Filtered]" ? trimmed : undefined;
  };

  if (toolName === "loadSkill") {
    const target = safeString(record.keyOrId);
    return target ? truncate(target) : undefined;
  }

  if (toolName === "runAgent") {
    const target = safeString(record.agentIdOrKey);
    return target ? truncate(target) : undefined;
  }

  if (toolName === "runCustomTool") {
    const target = safeString(record.toolIdOrKey);
    return target ? truncate(target) : undefined;
  }

  if (toolName === "runMcpTool") {
    const server = safeString(record.serverIdOrName);
    const tool = safeString(record.toolName);
    if (server && tool) return truncate(`${server} / ${tool}`);
    return server ? truncate(server) : tool ? truncate(tool) : undefined;
  }

  if (toolName === "generate_image") {
    const label = safeString(record.alt) ?? safeString(record.caption);
    return label ? truncate(label) : undefined;
  }

  if (toolName === "ui_navigate" && typeof record.path === "string" && record.path.trim()) {
    return truncate(record.path.trim());
  }

  if (toolName === "ui_setFields" && typeof record.fieldsJson === "string") {
    try {
      const parsed = JSON.parse(record.fieldsJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return summarizeKeys(Object.keys(parsed as Record<string, unknown>));
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  if (toolName === "ui_unsetFields") {
    if (record.discardAll === true) return "discard all";
    if (Array.isArray(record.fields)) {
      const names = record.fields
        .filter((f): f is string => typeof f === "string" && f.trim().length > 0)
        .map((f) => f.trim());
      return summarizeKeys(names);
    }
  }

  if (record.fields && typeof record.fields === "object" && !Array.isArray(record.fields)) {
    const summary = summarizeKeys(Object.keys(record.fields as Record<string, unknown>));
    if (summary) return summary;
  }

  const preferredKeys = ["path", "slug", "name", "title", "query", "id", "key", "url", "section", "email"];
  for (const key of preferredKeys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() && value !== "[Filtered]") {
      return truncate(value.trim());
    }
  }

  const keys = Object.keys(record).filter((k) => !k.startsWith("_") && !isSensitiveKey(k));
  if (keys.length === 0) return undefined;
  if (keys.length === 1) {
    const value = record[keys[0]];
    if (typeof value === "string" && value.trim() && value !== "[Filtered]") return truncate(value.trim());
    if (typeof value === "number" || typeof value === "boolean") return `${keys[0]}: ${String(value)}`;
    return truncate(keys[0]);
  }
  return keys.length <= 3 ? truncate(keys.join(", ")) : `${keys.length} fields`;
}

export function formatActivityDuration(durationMs?: number): string | undefined {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) return undefined;
  if (durationMs === 0) return "<1ms";
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  const seconds = durationMs / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return rem > 0 ? `${minutes}m ${rem}s` : `${minutes}m`;
}

function durationSince(startedAt: string | undefined, nowMs: number): number | undefined {
  if (!startedAt) return undefined;
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return undefined;
  return Math.max(0, Math.round(nowMs - start));
}

type ToolActivityStep = Extract<AssistantActivityStep, { kind: "tool" }>;

function pushBounded(steps: AssistantActivityStep[], step: AssistantActivityStep): AssistantActivityStep[] {
  const next = [...steps, step];
  return next.length > MAX_ACTIVITY_STEPS ? next.slice(next.length - MAX_ACTIVITY_STEPS) : next;
}

function nextStepSeq(steps: AssistantActivityStep[]): number {
  let max = steps.length;
  for (const step of steps) {
    const match = /-(\d+)$/.exec(step.id);
    if (match) {
      const value = Number(match[1]);
      if (Number.isSafeInteger(value) && value > max) max = value;
    }
  }
  return max + 1;
}

function upsertToolStep(
  steps: AssistantActivityStep[],
  toolCallId: string,
  update: (existing: ToolActivityStep) => ToolActivityStep,
  create: () => ToolActivityStep,
): AssistantActivityStep[] {
  const index = steps.findIndex((step) => step.kind === "tool" && step.toolCallId === toolCallId);
  if (index >= 0) {
    const existing = steps[index];
    if (existing.kind === "tool") {
      return [...steps.slice(0, index), update(existing), ...steps.slice(index + 1)];
    }
    return steps;
  }
  return pushBounded(steps, create());
}

/** Detects tool outputs representing an error (Error instance or structured failure payload). */
export function isErrorToolOutput(output: unknown): boolean {
  if (output instanceof Error) return true;
  if (!output || typeof output !== "object" || Array.isArray(output)) return false;
  const record = output as Record<string, unknown>;
  if (record.isError === true || record.ok === false) return true;
  if (record.status === "failed" || record.status === "error") return true;
  return typeof record.error === "string" && record.error.length > 0;
}

/**
 * Pure reducer that folds a streamed `AssistantEvent` into the chronological activity timeline.
 * Shared by both the server run tracker and the live browser `useAssistant` hook.
 */
export function applyAssistantEventToActivity(
  steps: AssistantActivityStep[],
  event: AssistantEvent,
  nowMs = Date.now(),
): AssistantActivityStep[] {
  const nowIso = new Date(nowMs).toISOString();

  if (event.type === "reasoning-delta") {
    if (!event.text) return steps;
    const last = steps.at(-1);
    if (last && last.kind === "thinking" && last.status === "running") {
      const text = capText(last.text + event.text);
      const summary = extractReasoningHeading(text) ?? last.summary;
      return [...steps.slice(0, -1), { ...last, text, ...(summary ? { summary } : {}) }];
    }
    const text = capText(event.text);
    const summary = extractReasoningHeading(text);
    return pushBounded(steps, {
      id: `thinking-${nextStepSeq(steps)}`,
      kind: "thinking",
      status: "running",
      text,
      ...(summary ? { summary } : {}),
      startedAt: nowIso,
    });
  }

  if (event.type === "step") {
    const base = finalizeRunningActivitySteps(steps, nowMs);
    return pushBounded(base, {
      id: `stage-${event.index}-${nextStepSeq(base)}`,
      kind: "stage",
      label: event.label,
      status: "running",
      startedAt: nowIso,
    });
  }

  if (event.type === "tool-call") {
    const base = finalizeRunningActivitySteps(steps, nowMs, { closeStages: false });
    const source: "server" | "client" = event.source ?? (event.name.startsWith("ui_") ? "client" : "server");
    return upsertToolStep(
      base,
      event.id,
      (existing) => ({
        ...existing,
        source,
        input: event.input !== undefined ? sanitizeActivityValue(event.input) : existing.input,
      }),
      () => ({
        id: `tool-${event.id}`,
        kind: "tool",
        source,
        toolCallId: event.id,
        toolName: event.name,
        status: "running",
        input: sanitizeActivityValue(event.input),
        startedAt: nowIso,
      }),
    );
  }

  if (event.type === "tool-result") {
    const base = finalizeRunningActivitySteps(steps, nowMs, { closeStages: false });
    const sanitizedOutput = sanitizeActivityValue(event.output);
    const failed = Boolean(event.isError) || isErrorToolOutput(sanitizedOutput);
    return upsertToolStep(
      base,
      event.id,
      (existing) => ({
        ...existing,
        status: failed ? "failed" : "completed",
        output: sanitizedOutput,
        isError: failed || undefined,
        durationMs: event.durationMs ?? existing.durationMs ?? durationSince(existing.startedAt, nowMs),
      }),
      () => ({
        id: `tool-${event.id}`,
        kind: "tool",
        source: event.name.startsWith("ui_") ? "client" : "server",
        toolCallId: event.id,
        toolName: event.name,
        status: failed ? "failed" : "completed",
        output: sanitizedOutput,
        isError: failed || undefined,
        startedAt: nowIso,
        durationMs: event.durationMs,
      }),
    );
  }

  if (event.type === "citation") {
    const url = event.citation.url?.trim();
    if (!url) return steps;
    if (steps.some((step) => step.kind === "citation" && step.url === url)) return steps;
    return pushBounded(steps, {
      id: `citation-${nextStepSeq(steps)}`,
      kind: "citation",
      url,
      title: event.citation.title?.trim() || url,
      startedAt: nowIso,
    });
  }

  if (event.type === "text-delta" || event.type === "text") {
    return finalizeRunningActivitySteps(steps, nowMs, { closeStages: false });
  }

  return steps;
}

/** Appends a non-empty intermediate commentary note from the model before a tool call or pause. */
export function appendNoteStep(
  steps: AssistantActivityStep[],
  text: string,
  nowMs = Date.now(),
): AssistantActivityStep[] {
  const trimmed = text.trim();
  if (!trimmed) return steps;
  const capped = capText(trimmed, 1_500);
  const last = steps.at(-1);
  if (last && last.kind === "note" && last.text === capped) return steps;
  const base = finalizeRunningActivitySteps(steps, nowMs, { closeStages: false });
  return pushBounded(base, {
    id: `note-${nextStepSeq(base)}`,
    kind: "note",
    text: capped,
    startedAt: new Date(nowMs).toISOString(),
  });
}

/** Closes open thinking/stage steps (and optionally marks still-running server tools failed). */
export function finalizeRunningActivitySteps(
  steps: AssistantActivityStep[],
  nowMs = Date.now(),
  options?: { closeStages?: boolean; markRunningToolsFailed?: boolean; keepClientToolsRunning?: boolean },
): AssistantActivityStep[] {
  const closeStages = options?.closeStages ?? true;
  let changed = false;
  const next = steps.map((step) => {
    if (step.kind === "thinking" && step.status === "running") {
      changed = true;
      return {
        ...step,
        status: "completed" as const,
        durationMs: step.durationMs ?? durationSince(step.startedAt, nowMs),
      };
    }
    if (closeStages && step.kind === "stage" && step.status === "running") {
      changed = true;
      return {
        ...step,
        status: "completed" as const,
        durationMs: step.durationMs ?? durationSince(step.startedAt, nowMs),
      };
    }
    if (step.kind === "tool" && step.status === "running") {
      if (options?.keepClientToolsRunning && step.source === "client") return step;
      if (options?.markRunningToolsFailed) {
        changed = true;
        return {
          ...step,
          status: "failed" as const,
          isError: true,
          durationMs: step.durationMs ?? durationSince(step.startedAt, nowMs),
        };
      }
    }
    return step;
  });
  return changed ? next : steps;
}

/** Marks paused client-action calls as running `client` tools in the timeline. */
export function applyClientActionPauseToActivity(
  steps: AssistantActivityStep[],
  calls: AssistantClientActionCall[],
  nowMs = Date.now(),
): AssistantActivityStep[] {
  let next = finalizeRunningActivitySteps(steps, nowMs, { closeStages: false });
  const nowIso = new Date(nowMs).toISOString();
  for (const call of calls) {
    next = upsertToolStep(
      next,
      call.toolCallId,
      (existing) => ({
        ...existing,
        source: "client",
        status: "running",
        input: call.input !== undefined ? sanitizeActivityValue(call.input) : existing.input,
      }),
      () => ({
        id: `tool-${call.toolCallId}`,
        kind: "tool",
        source: "client",
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        status: "running",
        input: sanitizeActivityValue(call.input),
        startedAt: nowIso,
      }),
    );
  }
  return next;
}

/** Applies completed browser action results (output, error state, durationMs) into the timeline. */
export function applyClientActionResultsToActivity(
  steps: AssistantActivityStep[],
  results: AssistantClientActionResult[],
  nowMs = Date.now(),
): AssistantActivityStep[] {
  let next = steps;
  const nowIso = new Date(nowMs).toISOString();
  for (const result of results) {
    const sanitizedOutput = sanitizeActivityValue(result.output);
    const failed = Boolean(result.isError) || isErrorToolOutput(sanitizedOutput);
    const durationMs =
      typeof result.durationMs === "number" && Number.isFinite(result.durationMs)
        ? Math.max(0, Math.round(result.durationMs))
        : undefined;
    next = upsertToolStep(
      next,
      result.toolCallId,
      (existing) => ({
        ...existing,
        source: "client",
        status: failed ? "failed" : "completed",
        output: sanitizedOutput,
        isError: failed || undefined,
        durationMs: durationMs ?? existing.durationMs ?? durationSince(existing.startedAt, nowMs),
      }),
      () => ({
        id: `tool-${result.toolCallId}`,
        kind: "tool",
        source: "client",
        toolCallId: result.toolCallId,
        toolName: result.toolName,
        status: failed ? "failed" : "completed",
        output: sanitizedOutput,
        isError: failed || undefined,
        startedAt: nowIso,
        durationMs,
      }),
    );
  }
  return next;
}

/** Marks approval-gated calls as awaiting-approval and adds an approval gate step. */
export function applyApprovalPauseToActivity(
  steps: AssistantActivityStep[],
  calls: Array<{ toolCallId: string; toolName: string; input: unknown }>,
  nowMs = Date.now(),
): AssistantActivityStep[] {
  let next = finalizeRunningActivitySteps(steps, nowMs, { closeStages: false });
  const nowIso = new Date(nowMs).toISOString();
  for (const call of calls) {
    next = upsertToolStep(
      next,
      call.toolCallId,
      (existing) => ({
        ...existing,
        status: "awaiting-approval",
        input: call.input !== undefined ? sanitizeActivityValue(call.input) : existing.input,
      }),
      () => ({
        id: `tool-${call.toolCallId}`,
        kind: "tool",
        source: "server",
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        status: "awaiting-approval",
        input: sanitizeActivityValue(call.input),
        startedAt: nowIso,
      }),
    );
  }
  const toolNames = [...new Set(calls.map((call) => call.toolName))];
  if (toolNames.length > 0) {
    next = pushBounded(next, {
      id: `approval-${nextStepSeq(next)}`,
      kind: "approval",
      status: "awaiting-approval",
      toolNames,
      startedAt: nowIso,
    });
  }
  return next;
}

/** Updates an approval gate and its paused tools after the user approves or rejects. */
export function applyApprovalDecisionToActivity(
  steps: AssistantActivityStep[],
  calls: Array<{ toolCallId: string; toolName: string }>,
  approved: boolean,
  reason?: string,
  nowMs = Date.now(),
): AssistantActivityStep[] {
  const callIds = new Set(calls.map((call) => call.toolCallId));
  let updatedApproval = false;
  const safeReason = reason?.trim() ? sanitizeString(reason.trim(), ACTIVITY_SANITIZE_OPTIONS) : undefined;
  const next = steps.map((step) => {
    if (step.kind === "tool" && callIds.has(step.toolCallId) && step.status === "awaiting-approval") {
      return {
        ...step,
        status: (approved ? "running" : "denied") as AssistantActivityStatus,
        ...(approved ? {} : { durationMs: step.durationMs ?? durationSince(step.startedAt, nowMs) }),
      };
    }
    if (step.kind === "approval" && step.status === "awaiting-approval" && !updatedApproval) {
      updatedApproval = true;
      return {
        ...step,
        status: (approved ? "completed" : "denied") as "completed" | "denied",
        ...(safeReason ? { reason: safeReason } : {}),
        durationMs: step.durationMs ?? durationSince(step.startedAt, nowMs),
      };
    }
    return step;
  });
  if (!updatedApproval && calls.length > 0) {
    return pushBounded(next, {
      id: `approval-${nextStepSeq(next)}`,
      kind: "approval",
      status: approved ? "completed" : "denied",
      toolNames: [...new Set(calls.map((call) => call.toolName))],
      ...(safeReason ? { reason: safeReason } : {}),
      startedAt: new Date(nowMs).toISOString(),
    });
  }
  return next;
}

const VALID_TOOL_STATUSES = new Set<AssistantActivityStatus>([
  "running",
  "completed",
  "failed",
  "awaiting-approval",
  "denied",
]);

/** Defensive parser for persisted `continuation.activity` JSONB rows. */
export function parseActivitySteps(raw: unknown): AssistantActivityStep[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: AssistantActivityStep[] = [];
  for (const item of raw.slice(0, MAX_ACTIVITY_STEPS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" && record.id ? record.id : `step-${out.length + 1}`;
    const startedAt = typeof record.startedAt === "string" ? record.startedAt : undefined;
    const durationMs =
      typeof record.durationMs === "number" && Number.isFinite(record.durationMs) && record.durationMs >= 0
        ? Math.round(record.durationMs)
        : undefined;

    if (record.kind === "thinking" && typeof record.text === "string") {
      const status = record.status === "running" ? "running" : "completed";
      const summary = typeof record.summary === "string" && record.summary ? record.summary : undefined;
      out.push({ id, kind: "thinking", status, text: record.text, summary, startedAt, durationMs });
      continue;
    }

    if (record.kind === "tool" && typeof record.toolCallId === "string" && typeof record.toolName === "string") {
      const source = record.source === "client" ? "client" : "server";
      const status = VALID_TOOL_STATUSES.has(record.status as AssistantActivityStatus)
        ? (record.status as AssistantActivityStatus)
        : "completed";
      out.push({
        id,
        kind: "tool",
        source,
        toolCallId: record.toolCallId,
        toolName: record.toolName,
        status,
        ...(record.input !== undefined ? { input: record.input } : {}),
        ...(record.output !== undefined ? { output: record.output } : {}),
        ...(record.isError === true ? { isError: true } : {}),
        startedAt,
        durationMs,
      });
      continue;
    }

    if (record.kind === "approval" && Array.isArray(record.toolNames)) {
      const toolNames = record.toolNames.filter((name): name is string => typeof name === "string" && name.length > 0);
      const status = record.status === "awaiting-approval" || record.status === "denied" ? record.status : "completed";
      const reason = typeof record.reason === "string" && record.reason ? record.reason : undefined;
      out.push({ id, kind: "approval", status, toolNames, reason, startedAt, durationMs });
      continue;
    }

    if (record.kind === "stage" && typeof record.label === "string") {
      const status = record.status === "running" ? "running" : "completed";
      out.push({ id, kind: "stage", label: record.label, status, startedAt, durationMs });
      continue;
    }

    if (record.kind === "note" && typeof record.text === "string" && record.text.trim()) {
      out.push({ id, kind: "note", text: record.text, startedAt });
      continue;
    }

    if (record.kind === "citation" && typeof record.url === "string" && record.url.trim()) {
      const title = typeof record.title === "string" && record.title.trim() ? record.title : record.url;
      out.push({ id, kind: "citation", url: record.url, title, startedAt });
    }
  }
  return out.length > 0 ? out : undefined;
}

/** Derives a best-effort tool timeline from legacy `assistant_messages.parts` when `run.activity` is absent. */
export function fallbackActivityFromParts(parts: AssistantMessagePart[] | undefined): AssistantActivityStep[] {
  if (!parts || parts.length === 0) return [];
  const byId = new Map<string, Extract<AssistantActivityStep, { kind: "tool" }>>();
  const ordered: Extract<AssistantActivityStep, { kind: "tool" }>[] = [];
  for (const part of parts) {
    if (part.type === "tool-call") {
      const step: Extract<AssistantActivityStep, { kind: "tool" }> = {
        id: `tool-${part.id}`,
        kind: "tool",
        source: part.name.startsWith("ui_") ? "client" : "server",
        toolCallId: part.id,
        toolName: part.name,
        status: "completed",
        input: sanitizeActivityValue(part.input),
      };
      byId.set(part.id, step);
      ordered.push(step);
    } else if (part.type === "tool-result") {
      const sanitized = sanitizeActivityValue(part.output);
      const failed = isErrorToolOutput(sanitized);
      const existing = byId.get(part.id);
      if (existing) {
        existing.output = sanitized;
        existing.status = failed ? "failed" : "completed";
        if (failed) existing.isError = true;
      } else {
        const step: Extract<AssistantActivityStep, { kind: "tool" }> = {
          id: `tool-${part.id}`,
          kind: "tool",
          source: part.name.startsWith("ui_") ? "client" : "server",
          toolCallId: part.id,
          toolName: part.name,
          status: failed ? "failed" : "completed",
          output: sanitized,
          ...(failed ? { isError: true } : {}),
        };
        byId.set(part.id, step);
        ordered.push(step);
      }
    }
  }
  return ordered;
}

export type ActivityFlowSummary = {
  headline: string;
  activeStep?: AssistantActivityStep;
  totalDurationMs?: number;
  hasError: boolean;
  counts: {
    thinking: number;
    serverTools: number;
    clientActions: number;
    approvals: number;
    stages: number;
    notes: number;
    citations: number;
  };
};

/** Computes a Claude/ChatGPT-style one-line summary for either a live or completed agent flow. */
export function summarizeActivityFlow(steps: AssistantActivityStep[], live: boolean): ActivityFlowSummary {
  const counts = {
    thinking: 0,
    serverTools: 0,
    clientActions: 0,
    approvals: 0,
    stages: 0,
    notes: 0,
    citations: 0,
  };
  let hasError = false;
  let durationSum = 0;
  let hasDuration = false;
  let earliestStartMs = Number.POSITIVE_INFINITY;
  let latestEndMs = Number.NEGATIVE_INFINITY;
  let activeStep: AssistantActivityStep | undefined;

  for (const step of steps) {
    const stepDuration =
      "durationMs" in step &&
      typeof step.durationMs === "number" &&
      Number.isFinite(step.durationMs) &&
      step.durationMs >= 0
        ? step.durationMs
        : undefined;
    if (step.startedAt) {
      const startMs = Date.parse(step.startedAt);
      if (Number.isFinite(startMs)) {
        const endMs = startMs + (stepDuration ?? 0);
        if (startMs < earliestStartMs) earliestStartMs = startMs;
        if (endMs > latestEndMs) latestEndMs = endMs;
      }
    }

    if (step.kind === "thinking") {
      counts.thinking += 1;
      if (step.status === "running") activeStep = step;
      if (stepDuration !== undefined) {
        durationSum += stepDuration;
        hasDuration = true;
      }
    } else if (step.kind === "tool") {
      if (step.source === "client") counts.clientActions += 1;
      else counts.serverTools += 1;
      if (step.status === "running" || step.status === "awaiting-approval") activeStep = step;
      if (step.status === "failed" || step.status === "denied" || step.isError) hasError = true;
      if (stepDuration !== undefined) {
        durationSum += stepDuration;
        hasDuration = true;
      }
    } else if (step.kind === "approval") {
      counts.approvals += 1;
      if (step.status === "awaiting-approval") activeStep = step;
      if (step.status === "denied") hasError = true;
    } else if (step.kind === "stage") {
      counts.stages += 1;
      if (step.status === "running") activeStep = step;
      if (stepDuration !== undefined) {
        durationSum += stepDuration;
        hasDuration = true;
      }
    } else if (step.kind === "note") {
      counts.notes += 1;
    } else if (step.kind === "citation") {
      counts.citations += 1;
    }
  }

  let headline = "Thinking…";
  if (live) {
    if (activeStep?.kind === "tool") {
      const label = humanizeActivityToolName(activeStep.toolName);
      if (activeStep.status === "awaiting-approval") headline = `Waiting for approval · ${label}`;
      else if (activeStep.source === "client") headline = `Updating screen · ${label}…`;
      else headline = `Running ${label}…`;
    } else if (activeStep?.kind === "approval") {
      headline = "Waiting for your approval";
    } else if (activeStep?.kind === "stage") {
      headline = `${activeStep.label}…`;
    } else if (activeStep?.kind === "thinking") {
      headline = activeStep.summary ? `Thinking · ${activeStep.summary}` : "Thinking…";
    } else if (steps.length > 0) {
      headline = "Working on response…";
    }
  } else {
    const parts: string[] = [];
    if (counts.thinking > 0 && counts.serverTools === 0 && counts.clientActions === 0) {
      parts.push("Thought process");
    }
    if (counts.serverTools > 0) {
      parts.push(counts.serverTools === 1 ? "1 tool" : `${counts.serverTools} tools`);
    }
    if (counts.clientActions > 0) {
      parts.push(counts.clientActions === 1 ? "1 screen action" : `${counts.clientActions} screen actions`);
    }
    if (counts.approvals > 0) {
      parts.push(counts.approvals === 1 ? "1 approval" : `${counts.approvals} approvals`);
    }
    if (parts.length === 0) {
      if (counts.stages > 0) parts.push(counts.stages === 1 ? "1 step" : `${counts.stages} steps`);
      else if (counts.citations > 0) parts.push(counts.citations === 1 ? "1 source" : `${counts.citations} sources`);
      else parts.push("Agent activity");
    } else if (counts.serverTools > 0 || counts.clientActions > 0) {
      parts[0] = `Used ${parts[0]}`;
    }
    headline = parts.join(" · ");
  }

  const wallClockSpan =
    Number.isFinite(earliestStartMs) && latestEndMs > earliestStartMs
      ? Math.round(latestEndMs - earliestStartMs)
      : undefined;
  const totalDurationMs =
    wallClockSpan !== undefined && hasDuration
      ? Math.max(wallClockSpan, durationSum)
      : (wallClockSpan ?? (hasDuration ? durationSum : undefined));

  return {
    headline,
    activeStep,
    totalDurationMs,
    hasError,
    counts,
  };
}

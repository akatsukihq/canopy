import "server-only";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";
import { z } from "zod";
import { AIError } from "../errors.ts";
import type { AICapabilities, AIProvider, AIRequest, AIResult, AIStreamEvent } from "../types.ts";
import { resultFromSteps, sdkOptions, streamEvents } from "./sdk.ts";

const chunk = z.object({ id: z.string(), model: z.string() });
const ACCOUNT_ID = /^[a-zA-Z0-9]+$/;
const GATEWAY_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const MISTRAL_TOOL_CALL_ID = /^[0-9A-Za-z]{9}$/;
const TOOL_CALL_ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

type JsonRecord = Record<string, unknown>;

const CLOUDFLARE_ERROR_STATUS: Record<number, number> = {
  3003: 400,
  3006: 413,
  3007: 408,
  3008: 408,
  3023: 403,
  3036: 429,
  3039: 400,
  3040: 429,
  3041: 403,
  3042: 404,
  5004: 400,
  5005: 405,
  5006: 400,
  5007: 400,
  5016: 403,
  5018: 403,
  5019: 405,
};

function isJsonRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stripJsonSchemaMeta(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(stripJsonSchemaMeta);
  if (!isJsonRecord(schema)) return schema;
  const out: JsonRecord = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "$schema") continue;
    out[key] = stripJsonSchemaMeta(value);
  }
  return out;
}

function hashedMistralId(original: string, salt: number): string {
  let state = (0x811c9dc5 ^ salt) >>> 0;
  for (let i = 0; i < original.length; i++) {
    state = Math.imul(state ^ original.charCodeAt(i), 0x01000193) >>> 0;
  }
  let id = "";
  for (let i = 0; i < 9; i++) {
    state = Math.imul(state ^ (state >>> 15), 0x01000193) >>> 0;
    id += TOOL_CALL_ID_ALPHABET[state % TOOL_CALL_ID_ALPHABET.length];
  }
  return id;
}

function planMistralToolCallIds(messages: unknown[]): Map<string, string> {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id !== "string" || !id || seen.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };
  for (const entry of messages) {
    if (!isJsonRecord(entry)) continue;
    if (Array.isArray(entry.tool_calls)) {
      for (const call of entry.tool_calls) {
        if (isJsonRecord(call)) add(call.id);
      }
    }
    add(entry.tool_call_id);
  }
  const taken = new Set(ordered.filter((id) => MISTRAL_TOOL_CALL_ID.test(id)));
  const plan = new Map<string, string>();
  for (const id of ordered) {
    if (taken.has(id)) continue;
    let candidate = hashedMistralId(id, 0);
    for (let salt = 1; taken.has(candidate) && salt <= 64; salt++) {
      candidate = hashedMistralId(id, salt);
    }
    taken.add(candidate);
    plan.set(id, candidate);
  }
  return plan;
}

function flattenTextOnlyContent(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  if (content.length === 0) return "";
  const texts: string[] = [];
  for (const part of content) {
    if (!isJsonRecord(part) || part.type !== "text" || typeof part.text !== "string") return content;
    texts.push(part.text);
  }
  return texts.join("\n");
}

function unwrapDoubleEncodedJsonObject(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) return value;
  try {
    const once: unknown = JSON.parse(trimmed);
    if (typeof once !== "string") return value;
    const twice: unknown = JSON.parse(once);
    if (isJsonRecord(twice)) return once;
  } catch {
    // Keep original text when it is not a double-encoded JSON object.
  }
  return value;
}

function normalizeArgumentsString(raw: unknown, fallbackWhenEmpty: string): string {
  if (typeof raw === "string") return unwrapDoubleEncodedJsonObject(raw);
  if (raw === null || raw === undefined) return fallbackWhenEmpty;
  return JSON.stringify(raw);
}

/**
 * Normalizes an OpenAI Chat Completions request body for Cloudflare Workers AI's
 * `/ai/v1/chat/completions` endpoint:
 * - Rewrites `content: null`/omitted on assistant tool-call turns to `""` and flattens
 *   text-only content arrays to strings (Workers AI rejects `null` and arrays with HTTP 400).
 * - Populates `name` on `role: "tool"` messages from the matching `assistant.tool_calls` entry.
 * - Strips `$schema` and OpenAI-only `strict` flags from tool schemas and `response_format`.
 * - Applies documented per-family Workers AI quirks (Mistral 9-char alphanumeric tool call IDs
 *   and assistant separator after tool turns, Granite `additionalProperties`/`title` double-encoding,
 *   GLM-4.7-Flash `tool_choice: "required"`).
 */
export function normalizeCloudflareRequestBody(body: JsonRecord, fallbackModel: string): JsonRecord {
  const model = typeof body.model === "string" ? body.model : fallbackModel;
  const isMistral = model.startsWith("@cf/mistralai/");
  const isGranite = model.startsWith("@cf/ibm-granite/");
  const isGlm47Flash = model.startsWith("@cf/zai-org/glm-4.7-flash");

  const next: JsonRecord = { ...body };

  if (Array.isArray(next.tools)) {
    next.tools = next.tools.map((entry) => {
      if (!isJsonRecord(entry) || entry.type !== "function" || !isJsonRecord(entry.function)) return entry;
      const { strict: _strict, parameters, ...fnRest } = entry.function;
      let normalizedParameters = parameters;
      if (isJsonRecord(parameters)) {
        const cleaned = stripJsonSchemaMeta(parameters) as JsonRecord;
        if (isGranite) {
          delete cleaned.title;
          delete cleaned.additionalProperties;
        }
        if (cleaned.type === undefined) cleaned.type = "object";
        if (cleaned.type === "object" && !isJsonRecord(cleaned.properties)) cleaned.properties = {};
        normalizedParameters = cleaned;
      }
      return {
        ...entry,
        function: {
          ...fnRest,
          ...(normalizedParameters !== undefined ? { parameters: normalizedParameters } : {}),
        },
      };
    });
  }

  if (isGlm47Flash && next.tool_choice === "required") {
    const tools = Array.isArray(next.tools) ? next.tools : [];
    const single = tools.length === 1 && isJsonRecord(tools[0]) ? tools[0] : undefined;
    const singleName =
      single && isJsonRecord(single.function) && typeof single.function.name === "string"
        ? single.function.name
        : undefined;
    if (singleName) {
      next.tool_choice = { type: "function", function: { name: singleName } };
    } else {
      delete next.tool_choice;
    }
  }

  if (isJsonRecord(next.response_format) && next.response_format.type === "json_schema") {
    if (isJsonRecord(next.response_format.json_schema)) {
      const { strict: _strict, schema, ...envelope } = next.response_format.json_schema;
      next.response_format = {
        ...next.response_format,
        json_schema: {
          ...envelope,
          ...(schema !== undefined ? { schema: stripJsonSchemaMeta(schema) } : {}),
        },
      };
    }
  }

  if (Array.isArray(next.messages)) {
    const toolNamesById = new Map<string, string>();
    for (const entry of next.messages) {
      if (!isJsonRecord(entry) || entry.role !== "assistant" || !Array.isArray(entry.tool_calls)) continue;
      for (const call of entry.tool_calls) {
        if (
          isJsonRecord(call) &&
          typeof call.id === "string" &&
          isJsonRecord(call.function) &&
          typeof call.function.name === "string"
        ) {
          toolNamesById.set(call.id, call.function.name);
        }
      }
    }

    const idPlan = isMistral ? planMistralToolCallIds(next.messages) : new Map<string, string>();
    const normalizedMessages: JsonRecord[] = [];
    let previousRole: unknown;

    for (const entry of next.messages) {
      if (!isJsonRecord(entry)) continue;
      const message: JsonRecord = { ...entry };
      const originalToolCallId = typeof message.tool_call_id === "string" ? message.tool_call_id : undefined;

      if (idPlan.size > 0) {
        if (Array.isArray(message.tool_calls)) {
          message.tool_calls = message.tool_calls.map((call) => {
            if (!isJsonRecord(call) || typeof call.id !== "string") return call;
            const mapped = idPlan.get(call.id);
            return mapped ? { ...call, id: mapped } : call;
          });
        }
        if (originalToolCallId) {
          const mapped = idPlan.get(originalToolCallId);
          if (mapped) message.tool_call_id = mapped;
        }
      }

      if (message.content === null || message.content === undefined) {
        message.content = "";
      } else {
        message.content = flattenTextOnlyContent(message.content);
      }

      if (message.role === "tool") {
        if (typeof message.content !== "string") {
          message.content = JSON.stringify(message.content);
        }
        if ((!message.name || typeof message.name !== "string") && originalToolCallId) {
          const toolName = toolNamesById.get(originalToolCallId);
          if (toolName) message.name = toolName;
        }
      }

      if (isMistral && previousRole === "tool" && message.role === "user") {
        normalizedMessages.push({ role: "assistant", content: "" });
      }

      normalizedMessages.push(message);
      previousRole = message.role;
    }

    next.messages = normalizedMessages;
  }

  return next;
}

type ExtractedError = { message: string; code?: string | number };

function firstErrorObject(value: unknown): JsonRecord | null {
  if (Array.isArray(value)) {
    const first = value.find(isJsonRecord);
    return first ?? null;
  }
  return isJsonRecord(value) ? value : null;
}

function formatErrorMessage(message: string, code: unknown): ExtractedError {
  const cleanCode = typeof code === "number" || typeof code === "string" ? code : undefined;
  const trimmed = message.trim();
  const formatted =
    cleanCode !== undefined && !trimmed.startsWith(`${cleanCode}:`) ? `${cleanCode}: ${trimmed}` : trimmed;
  return cleanCode !== undefined ? { message: formatted, code: cleanCode } : { message: formatted };
}

function extractCloudflareError(body: unknown, status: number, statusText: string): ExtractedError {
  if (isJsonRecord(body)) {
    const fromErrors = firstErrorObject(body.errors);
    if (fromErrors && typeof fromErrors.message === "string" && fromErrors.message.trim()) {
      return formatErrorMessage(fromErrors.message, fromErrors.code);
    }
    const fromError = firstErrorObject(body.error);
    if (fromError && typeof fromError.message === "string" && fromError.message.trim()) {
      return formatErrorMessage(fromError.message, fromError.code);
    }
    if (typeof body.error === "string" && body.error.trim()) {
      return formatErrorMessage(body.error, body.code);
    }
    if (typeof body.message === "string" && body.message.trim()) {
      return formatErrorMessage(body.message, body.code);
    }
    if (typeof body.description === "string" && body.description.trim()) {
      return formatErrorMessage(body.description, body.code);
    }
  } else if (Array.isArray(body)) {
    const first = firstErrorObject(body);
    if (first && typeof first.message === "string" && first.message.trim()) {
      return formatErrorMessage(first.message, first.code);
    }
  } else if (typeof body === "string" && body.trim()) {
    const trimmed = body.trim();
    return { message: trimmed.length > 500 ? `${trimmed.slice(0, 500)}…` : trimmed };
  }
  return { message: statusText.trim() ? `HTTP ${status} ${statusText.trim()}` : `HTTP ${status}` };
}

function isOpenAIErrorEnvelope(body: unknown): boolean {
  return (
    isJsonRecord(body) &&
    isJsonRecord(body.error) &&
    typeof body.error.message === "string" &&
    body.error.message.trim().length > 0
  );
}

function copyHeadersWithoutEncoding(source: Headers, contentType?: string): Headers {
  const headers = new Headers(source);
  headers.delete("content-length");
  headers.delete("content-encoding");
  if (contentType) headers.set("content-type", contentType);
  return headers;
}

async function normalizeCloudflareErrorResponse(response: Response): Promise<Response> {
  const rawText = await response.text().catch(() => "");
  let parsed: unknown = rawText;
  if (rawText.trim()) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }
  }
  if (isOpenAIErrorEnvelope(parsed)) {
    return new Response(rawText, {
      status: response.status,
      statusText: response.statusText,
      headers: copyHeadersWithoutEncoding(response.headers),
    });
  }
  const extracted = extractCloudflareError(parsed, response.status, response.statusText);
  return new Response(
    JSON.stringify({
      error: {
        message: extracted.message,
        ...(extracted.code !== undefined ? { code: extracted.code } : {}),
      },
    }),
    {
      status: response.status,
      statusText: response.statusText,
      headers: copyHeadersWithoutEncoding(response.headers, "application/json"),
    },
  );
}

function normalizeCompletedToolCall(entry: unknown, index: number): JsonRecord | null {
  if (!isJsonRecord(entry)) return null;
  const fn = isJsonRecord(entry.function) ? entry.function : null;
  const name = typeof fn?.name === "string" ? fn.name : typeof entry.name === "string" ? entry.name : null;
  if (!name) return null;
  const rawArgs = fn && "arguments" in fn ? fn.arguments : entry.arguments;
  return {
    ...(typeof entry.id === "string" && entry.id ? { id: entry.id } : { id: `cf_call_${index}` }),
    type: "function",
    function: {
      name,
      arguments: normalizeArgumentsString(rawArgs, "{}"),
    },
  };
}

function normalizeContentValue(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function normalizeCloudflareChatResponse(
  body: unknown,
  fallbackModel: string,
): { ok: true; body: unknown } | { ok: false; status: number; error: ExtractedError } {
  if (!isJsonRecord(body)) return { ok: true, body };

  // Cloudflare occasionally returns a `{ success: false, errors: [...] }` envelope with HTTP 200.
  if (body.success === false && (Array.isArray(body.errors) || body.error !== undefined)) {
    const error = extractCloudflareError(body, 502, "");
    const numericCode = typeof error.code === "number" ? error.code : Number.parseInt(String(error.code ?? ""), 10);
    const status = Number.isFinite(numericCode) ? (CLOUDFLARE_ERROR_STATUS[numericCode] ?? 502) : 502;
    return { ok: false, status, error };
  }

  if (Array.isArray(body.choices)) {
    const choices = body.choices.map((choice, idx) => {
      if (!isJsonRecord(choice)) return choice;
      const message = isJsonRecord(choice.message) ? { ...choice.message } : choice.message;
      let hasToolCalls = false;
      if (isJsonRecord(message)) {
        if ("content" in message) message.content = normalizeContentValue(message.content);
        if (Array.isArray(message.tool_calls)) {
          const normalizedCalls = message.tool_calls
            .map((call, callIdx) => normalizeCompletedToolCall(call, callIdx))
            .filter((call): call is JsonRecord => call !== null);
          hasToolCalls = normalizedCalls.length > 0;
          if (hasToolCalls) message.tool_calls = normalizedCalls;
          else delete message.tool_calls;
        }
      }
      return {
        ...choice,
        index: typeof choice.index === "number" ? choice.index : idx,
        message,
        ...(choice.finish_reason == null && hasToolCalls ? { finish_reason: "tool_calls" } : {}),
      };
    });
    return { ok: true, body: { ...body, choices } };
  }

  // Native Workers AI response shape `{ response, tool_calls, usage }`.
  if ("response" in body || "tool_calls" in body) {
    const toolCalls = Array.isArray(body.tool_calls)
      ? body.tool_calls
          .map((call, idx) => normalizeCompletedToolCall(call, idx))
          .filter((call): call is JsonRecord => call !== null)
      : [];
    const { response: nativeText, tool_calls: _rawCalls, usage, ...rest } = body;
    return {
      ok: true,
      body: {
        ...rest,
        model: typeof body.model === "string" ? body.model : fallbackModel,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: normalizeContentValue(nativeText),
              ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
            },
            finish_reason:
              typeof body.finish_reason === "string" ? body.finish_reason : toolCalls.length ? "tool_calls" : "stop",
          },
        ],
        ...(isJsonRecord(usage) ? { usage } : {}),
      },
    };
  }

  return { ok: true, body };
}

function isNullFinalizationToolCallDelta(tc: JsonRecord): boolean {
  // Workers AI emits `{ id: null, type: null, function: { name: null, arguments: "" } }` without `index`.
  // Indexed continuation chunks (e.g. `{ index: 0, function: { arguments: "" } }`) are valid and kept.
  if (typeof tc.index === "number") return false;
  const fn = isJsonRecord(tc.function) ? tc.function : null;
  const name = fn?.name ?? tc.name ?? null;
  const args = fn?.arguments ?? tc.arguments ?? null;
  const id = tc.id ?? null;
  return !id && !name && (args === null || args === undefined || args === "");
}

function normalizeCloudflareEventStream(
  source: ReadableStream<Uint8Array>,
  fallbackModel: string,
): ReadableStream<Uint8Array> {
  let held = "";
  let streamId: string | undefined;
  let streamModel: string = fallbackModel;
  let streamCreated: number | undefined;
  const activeToolCallIds = new Map<number, string>();
  let nextToolCallSeq = 0;

  const normalizeToolCallDelta = (entry: unknown, arrayIdx: number): JsonRecord | null => {
    if (!isJsonRecord(entry)) return null;
    if (isNullFinalizationToolCallDelta(entry)) return null;

    const index = typeof entry.index === "number" ? entry.index : arrayIdx;
    const fn = isJsonRecord(entry.function) ? entry.function : null;
    const rawName = fn ? fn.name : entry.name;
    const name = typeof rawName === "string" && rawName.length > 0 ? rawName : undefined;
    const hasArgs = fn
      ? "arguments" in fn && fn.arguments !== null && fn.arguments !== undefined
      : "arguments" in entry && entry.arguments !== null && entry.arguments !== undefined;
    const rawArgs = fn ? fn.arguments : entry.arguments;
    const args = hasArgs ? normalizeArgumentsString(rawArgs, "") : undefined;

    let id = typeof entry.id === "string" && entry.id.length > 0 ? entry.id : undefined;
    const isNew = !activeToolCallIds.has(index);
    if (isNew && name) {
      id ??= `cf_call_${index}_${++nextToolCallSeq}`;
      activeToolCallIds.set(index, id);
    } else if (id) {
      activeToolCallIds.set(index, id);
    }

    const type = entry.type === "function" ? "function" : isNew && name ? "function" : null;
    return {
      index,
      ...(id !== undefined ? { id } : {}),
      ...(type !== null ? { type } : {}),
      function: {
        ...(name !== undefined ? { name } : {}),
        ...(args !== undefined ? { arguments: args } : {}),
      },
    };
  };

  const normalizeLine = (line: string): string => {
    if (!line.startsWith("data:")) return line;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return line;

    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return line;
    }
    if (!isJsonRecord(parsed)) return line;

    if (typeof parsed.id === "string") streamId ??= parsed.id;
    if (typeof parsed.model === "string") streamModel = parsed.model;
    if (typeof parsed.created === "number") streamCreated ??= parsed.created;

    if (parsed.error !== undefined || (parsed.success === false && Array.isArray(parsed.errors))) {
      if (isOpenAIErrorEnvelope(parsed)) return line;
      const extracted = extractCloudflareError(parsed, 502, "");
      return `data: ${JSON.stringify({
        error: {
          message: extracted.message,
          ...(extracted.code !== undefined ? { code: extracted.code } : {}),
        },
      })}`;
    }

    if (Array.isArray(parsed.choices)) {
      const choices = parsed.choices.map((choice, idx) => {
        if (!isJsonRecord(choice)) return choice;
        const delta = isJsonRecord(choice.delta) ? { ...choice.delta } : choice.delta;
        if (isJsonRecord(delta)) {
          if (typeof delta.content === "number" || typeof delta.content === "boolean") {
            delta.content = String(delta.content);
          }
          if (Array.isArray(delta.tool_calls)) {
            const normalizedCalls = delta.tool_calls
              .map((call, callIdx) => normalizeToolCallDelta(call, callIdx))
              .filter((call): call is JsonRecord => call !== null);
            if (normalizedCalls.length > 0) delta.tool_calls = normalizedCalls;
            else delete delta.tool_calls;
          }
        }
        return {
          ...choice,
          index: typeof choice.index === "number" ? choice.index : idx,
          delta,
        };
      });
      return `data: ${JSON.stringify({ ...parsed, choices })}`;
    }

    // Native Workers AI SSE event (including the cumulative `{ response: "", usage }` tail).
    if ("response" in parsed || "tool_calls" in parsed || "usage" in parsed) {
      const text =
        typeof parsed.response === "string"
          ? parsed.response
          : typeof parsed.response === "number" || typeof parsed.response === "boolean"
            ? String(parsed.response)
            : "";
      const calls = Array.isArray(parsed.tool_calls)
        ? parsed.tool_calls
            .map((call, callIdx) => normalizeToolCallDelta(call, callIdx))
            .filter((call): call is JsonRecord => call !== null)
        : [];
      const choices =
        text.length > 0 || calls.length > 0
          ? [
              {
                index: 0,
                delta: {
                  ...(text.length > 0 ? { content: text } : {}),
                  ...(calls.length > 0 ? { tool_calls: calls } : {}),
                },
                finish_reason: typeof parsed.finish_reason === "string" ? parsed.finish_reason : null,
              },
            ]
          : [];
      return `data: ${JSON.stringify({
        ...(streamId ? { id: streamId } : {}),
        object: "chat.completion.chunk",
        ...(streamCreated !== undefined ? { created: streamCreated } : {}),
        model: streamModel,
        choices,
        ...(isJsonRecord(parsed.usage) ? { usage: parsed.usage } : {}),
      })}`;
    }

    return line;
  };

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const emitLine = (
    rawLine: string,
    withNewline: boolean,
    controller: TransformStreamDefaultController<Uint8Array>,
  ) => {
    const hasCr = rawLine.endsWith("\r");
    const clean = hasCr ? rawLine.slice(0, -1) : rawLine;
    const suffix = withNewline ? (hasCr ? "\r\n" : "\n") : hasCr ? "\r" : "";
    controller.enqueue(encoder.encode(`${normalizeLine(clean)}${suffix}`));
  };

  return source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(bytes, controller) {
        held += decoder.decode(bytes, { stream: true });
        const lines = held.split("\n");
        held = lines.pop() ?? "";
        for (const rawLine of lines) {
          emitLine(rawLine, true, controller);
        }
      },
      flush(controller) {
        held += decoder.decode();
        if (!held) return;
        const lines = held.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const isLast = i === lines.length - 1;
          if (isLast && lines[i] === "") continue;
          emitLine(lines[i], !isLast, controller);
        }
        held = "";
      },
    }),
  );
}

function createCloudflareFetch(fallbackModel: string): typeof globalThis.fetch {
  return async (input, init) => {
    let nextInit = init;
    let effectiveModel = fallbackModel;

    if (init && typeof init.body === "string") {
      try {
        const parsed: unknown = JSON.parse(init.body);
        if (isJsonRecord(parsed)) {
          if (typeof parsed.model === "string") effectiveModel = parsed.model;
          const normalized = normalizeCloudflareRequestBody(parsed, effectiveModel);
          nextInit = { ...init, body: JSON.stringify(normalized) };
        }
      } catch {
        // Non-JSON request body; forward untouched.
      }
    }

    const response = await globalThis.fetch(input, nextInit);

    if (!response.ok) {
      return normalizeCloudflareErrorResponse(response);
    }

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("text/event-stream") && response.body) {
      return new Response(normalizeCloudflareEventStream(response.body, effectiveModel), {
        status: response.status,
        statusText: response.statusText,
        headers: copyHeadersWithoutEncoding(response.headers),
      });
    }

    if (contentType.includes("application/json")) {
      const rawText = await response.text().catch(() => "");
      if (!rawText.trim()) {
        return new Response(rawText, {
          status: response.status,
          statusText: response.statusText,
          headers: copyHeadersWithoutEncoding(response.headers),
        });
      }
      try {
        const parsed: unknown = JSON.parse(rawText);
        const normalized = normalizeCloudflareChatResponse(parsed, effectiveModel);
        if (!normalized.ok) {
          return new Response(
            JSON.stringify({
              error: {
                message: normalized.error.message,
                ...(normalized.error.code !== undefined ? { code: normalized.error.code } : {}),
              },
            }),
            {
              status: normalized.status,
              headers: copyHeadersWithoutEncoding(response.headers, "application/json"),
            },
          );
        }
        return new Response(JSON.stringify(normalized.body), {
          status: response.status,
          statusText: response.statusText,
          headers: copyHeadersWithoutEncoding(response.headers, "application/json"),
        });
      } catch {
        return new Response(rawText, {
          status: response.status,
          statusText: response.statusText,
          headers: copyHeadersWithoutEncoding(response.headers),
        });
      }
    }

    return response;
  };
}

export function isValidCloudflareGatewayId(gatewayId: string): boolean {
  return GATEWAY_ID.test(gatewayId);
}

export function cloudflareAIBaseUrl(accountId: string, gatewayId?: string): string {
  const cleanGatewayId = gatewayId?.trim();
  if (cleanGatewayId && GATEWAY_ID.test(cleanGatewayId)) {
    return `https://gateway.ai.cloudflare.com/v1/${encodeURIComponent(accountId)}/${encodeURIComponent(cleanGatewayId)}/workers-ai/v1`;
  }
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`;
}

/**
 * Cloudflare Workers AI via its OpenAI-compatible Chat Completions endpoint.
 * Optionally routes through Cloudflare AI Gateway when `gatewayId` is set.
 * Supports text, streaming, tools, and JSON Schema structured outputs; no hosted
 * web search or Files API.
 */
export class CloudflareProvider implements AIProvider {
  readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly accountId: string | undefined;
  private readonly gatewayId: string | undefined;
  private readonly invalidGatewayId: boolean;
  private readonly gatewayToken: string | undefined;

  constructor(
    model = process.env.CLOUDFLARE_AI_MODEL ?? "",
    apiKey?: string,
    accountId?: string,
    gatewayId?: string,
    gatewayToken?: string,
  ) {
    this.model = model;
    this.apiKey = (apiKey ?? process.env.CLOUDFLARE_AI_API_TOKEN)?.trim() || undefined;
    const resolvedAccountId = (
      accountId ??
      process.env.CLOUDFLARE_AI_ACCOUNT_ID ??
      process.env.CLOUDFLARE_ACCOUNT_ID
    )?.trim();
    this.accountId = resolvedAccountId && ACCOUNT_ID.test(resolvedAccountId) ? resolvedAccountId : undefined;
    const resolvedGatewayId = (gatewayId ?? process.env.CLOUDFLARE_AI_GATEWAY_ID)?.trim();
    this.invalidGatewayId = Boolean(resolvedGatewayId && !GATEWAY_ID.test(resolvedGatewayId));
    this.gatewayId = resolvedGatewayId && GATEWAY_ID.test(resolvedGatewayId) ? resolvedGatewayId : undefined;
    this.gatewayToken = (gatewayToken ?? process.env.CLOUDFLARE_AI_GATEWAY_TOKEN)?.trim() || undefined;
  }

  getCapabilities(): AICapabilities {
    return {
      provider: "cloudflare",
      model: this.model,
      configured: Boolean(this.accountId && this.apiKey && this.model),
      images: false,
      structuredOutput: true,
      webSearch: false,
      urlRetrieval: false,
      tools: true,
      imageGeneration: false,
    };
  }

  private sdkOptions(request: AIRequest) {
    if (!this.accountId || !this.apiKey) throw new AIError("CONFIGURATION", "The AI provider is not configured.", 503);
    if (this.invalidGatewayId) {
      throw new AIError(
        "VALIDATION",
        "Cloudflare AI Gateway ID may contain only letters, digits, hyphens, and underscores (up to 64 characters).",
        400,
      );
    }
    const model = request.model ?? this.model;
    const headers =
      this.gatewayId && this.gatewayToken ? { "cf-aig-authorization": `Bearer ${this.gatewayToken}` } : undefined;
    const provider = createOpenAI({
      apiKey: this.apiKey,
      baseURL: cloudflareAIBaseUrl(this.accountId, this.gatewayId),
      ...(headers ? { headers } : {}),
      name: "cloudflare",
      fetch: createCloudflareFetch(model),
    });
    return sdkOptions(request, {
      name: "cloudflare",
      model: provider.chat(model),
      webSearch: () => {
        throw new AIError("CAPABILITY", "This AI provider does not support web search.", 400);
      },
      providerOptions: {},
    });
  }

  async generate(request: AIRequest): Promise<AIResult> {
    const generated = await generateText(this.sdkOptions(request));
    return resultFromSteps("cloudflare", generated.steps, generated.usage, request, []);
  }

  stream(request: AIRequest): AsyncIterable<AIStreamEvent> {
    return streamEvents(request, (next) => this.sdkOptions(next), {
      handle(part) {
        if (part.type !== "raw") return null;
        const first = chunk.safeParse(part.rawValue);
        return first.success
          ? { id: first.data.id, provider: "cloudflare", model: first.data.model, status: "running" }
          : null;
      },
      result: (steps, usage) => resultFromSteps("cloudflare", steps, usage, request, []),
    });
  }

  /** Chat Completions stores nothing, so there is nothing to delete. */
  async deleteResponse() {}

  async uploadFile(): Promise<never> {
    throw new AIError("CAPABILITY", "The selected AI model does not support images.", 400);
  }

  async deleteFile() {}
}

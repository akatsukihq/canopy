import "server-only";
import {
  asSchema,
  generateText,
  jsonSchema,
  streamText,
  stepCountIs,
  modelMessageSchema,
  Output,
  tool,
  type JSONSchema7,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
  type StepResult,
  type LanguageModelUsage,
  type TextStreamPart,
} from "ai";
import { z } from "zod";
import { AIError, normalizeAIError } from "../errors.ts";
import { createLangfuseAITelemetry, type ToolTraceLabel } from "../../observability/langfuse.ts";
import { errorDetails, logError } from "../../observability/logger.ts";
import type { AICitation, AIHandle, AIMessage, AIRequest, AIResult, AIStreamEvent } from "../types.ts";

/** Shared Vercel AI SDK adapter code for providers that run through `generateText`/`streamText`. */

export type SearchEvidence = { completed: boolean; sources: { url: string; title?: string }[] };

export function citation(value: { url: string; title?: string }): AICitation | null {
  try {
    const url = new URL(value.url);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    return { url: url.href, title: value.title || url.hostname };
  } catch {
    return null;
  }
}

export function fileId(id: string) {
  if (!/^file[-_][A-Za-z0-9_-]+$/.test(id)) throw new AIError("VALIDATION", "Invalid AI file reference.", 400);
  return id;
}

export function resultFromSteps(
  provider: string,
  steps: StepResult<ToolSet>[],
  usage: LanguageModelUsage,
  request: AIRequest,
  searches: SearchEvidence[],
): AIResult {
  const final = steps.at(-1);
  if (!final) throw new AIError("INVALID_OUTPUT", "The AI provider returned no response.");
  const calls = steps.flatMap((step) =>
    step.toolCalls.map((call) => {
      const output = step.toolResults.find((result) => result.toolCallId === call.toolCallId);
      return {
        id: call.toolCallId,
        name: call.toolName,
        input: call.input,
        ...(output ? { output: output.output } : {}),
      };
    }),
  );
  const citations = steps.flatMap((step) =>
    step.sources.flatMap((source) => {
      const value = source.sourceType === "url" ? citation(source) : null;
      return value ? [value] : [];
    }),
  );
  for (const search of searches)
    for (const source of search.sources) {
      const value = citation(source);
      if (value) citations.push(value);
    }
  const result: AIResult = {
    id: final.response.id,
    provider,
    model: final.response.modelId,
    status: "completed",
    text: steps.map((step) => step.text).join(""),
    output: null,
    toolCalls: calls,
    citations: citations.filter((source, index) => citations.findIndex((other) => other.url === source.url) === index),
    searchStatus: searches.length
      ? searches.every((search) => search.completed)
        ? "completed"
        : "failed"
      : "not_requested",
    metadata: request.metadata ?? {},
    details: {
      finishReason: final.finishReason,
      responses: steps.map((step) => ({ id: step.response.id, model: step.response.modelId })),
    },
    usage: {
      ...(usage.inputTokens === undefined ? {} : { inputTokens: usage.inputTokens }),
      ...(usage.outputTokens === undefined ? {} : { outputTokens: usage.outputTokens }),
      ...(usage.totalTokens === undefined ? {} : { totalTokens: usage.totalTokens }),
    },
  };
  // A failed hosted search is reported through searchStatus, not as a failed caller tool.
  const toolErrors = steps.flatMap((step) =>
    step.content.flatMap((part) => (part.type === "tool-error" && part.toolName !== "web_search" ? [part] : [])),
  );
  // The loop stops after the step whose tool calls need a person's approval or browser execution.
  const approvals = final.content.flatMap((part) =>
    part.type === "tool-approval-request" && !part.isAutomatic
      ? [
          {
            approvalId: part.approvalId,
            toolCallId: part.toolCall.toolCallId,
            toolName: part.toolCall.toolName,
            input: part.toolCall.input,
          },
        ]
      : [],
  );
  const answeredIds = new Set(final.toolResults.map((r) => r.toolCallId));
  const approvalIds = new Set(approvals.map((a) => a.toolCallId));
  const clientCalls = final.toolCalls.filter(
    (call) =>
      !answeredIds.has(call.toolCallId) &&
      !approvalIds.has(call.toolCallId) &&
      Boolean(request.tools?.[call.toolName]) &&
      !request.tools?.[call.toolName]?.execute,
  );
  for (const part of toolErrors)
    logError("ai.tool_failed", part.error, { provider, toolName: part.toolName, ...(request.metadata ?? {}) });
  if (toolErrors.length) {
    result.details = {
      ...result.details,
      toolErrors: toolErrors.map((part) => ({ toolName: part.toolName, error: errorDetails(part.error) })),
    };
    result.status = "failed";
    result.error = { code: "TOOL_FAILED", message: "An AI tool could not complete. Try again." };
  } else if (approvals.length && clientCalls.length) {
    result.status = "failed";
    result.error = {
      code: "TOOL_FAILED",
      message: "Cannot mix approval-gated tools and browser actions in one step. Try again.",
    };
  } else if (approvals.length) {
    result.status = "failed";
    result.error = {
      code: "APPROVAL_REQUIRED",
      message: "A tool call needs a person's approval, which this agent cannot ask for.",
    };
    result.approval = { requests: approvals, messages: [] };
  } else if (clientCalls.length) {
    result.status = "failed";
    result.error = {
      code: "CLIENT_ACTION_REQUIRED",
      message: "A browser action needs to run before this request can continue.",
    };
    result.clientAction = {
      calls: clientCalls.map((c) => ({ toolCallId: c.toolCallId, toolName: c.toolName, input: c.input })),
      messages: [],
    };
  } else if (["length", "error", "content-filter"].includes(final.finishReason)) {
    result.status = "failed";
    result.error = { code: "INCOMPLETE", message: "The AI response did not complete. Your input is preserved." };
  } else if (!result.text.trim() && !calls.length) {
    result.status = "failed";
    result.error = { code: "EMPTY_OUTPUT", message: "The AI provider returned no content. Try again." };
  } else if (request.schema) {
    try {
      const parsed = request.schema.safeParse(JSON.parse(final.text));
      if (!parsed.success) throw new Error("Invalid structured output");
      result.output = parsed.data;
    } catch {
      result.status = "failed";
      result.error = { code: "INVALID_OUTPUT", message: "The generated result did not match the requested format." };
    }
  }
  return result;
}

/** `fileReference` maps an uploaded file id to the SDK provider reference object. */
function sdkMessages(messages: AIMessage[], fileReference: (id: string) => Record<string, string>): ModelMessage[] {
  return messages.map((message): ModelMessage => {
    if (typeof message.content === "string") {
      if (message.role === "tool")
        throw new AIError("VALIDATION", "Tool messages require a matching call result.", 400);
      return { role: message.role, content: message.content };
    }
    const parts = message.content;
    if (message.role === "system") {
      if (parts.some((part) => part.type !== "text"))
        throw new AIError("VALIDATION", "System context must contain text.", 400);
      return { role: "system", content: parts.map((part) => (part.type === "text" ? part.text : "")).join("\n") };
    }
    if (message.role === "user")
      return {
        role: "user",
        content: parts.map((part) => {
          if (part.type === "text") return part;
          if (part.type === "image")
            return {
              type: "file" as const,
              mediaType: part.mimeType,
              data: { type: "reference" as const, reference: fileReference(part.fileId) },
            };
          throw new AIError("VALIDATION", "User messages cannot contain tool commands.", 400);
        }),
      };
    if (message.role === "assistant")
      return {
        role: "assistant",
        content: parts.map((part) => {
          if (part.type === "text") return part;
          if (part.type === "tool-call")
            return { type: "tool-call" as const, toolCallId: part.id, toolName: part.name, input: part.input };
          throw new AIError("VALIDATION", "Invalid assistant message content.", 400);
        }),
      };
    return {
      role: "tool",
      content: parts.map((part) => {
        if (part.type !== "tool-result")
          throw new AIError("VALIDATION", "Tool messages require a matching call result.", 400);
        return {
          type: "tool-result" as const,
          toolCallId: part.id,
          toolName: part.name,
          output: { type: "text" as const, value: JSON.stringify(part.output) ?? "null" },
        };
      }),
    };
  });
}

/** The saved messages of a paused loop, followed by approval decisions or client-action tool results. */
function resumeMessages({ resume }: AIRequest): ModelMessage[] {
  if (!resume) return [];
  const saved = z.array(modelMessageSchema).safeParse(resume.messages);
  if (resume.kind === "client-action") {
    if (!saved.success || !resume.results.length)
      throw new AIError("VALIDATION", "The paused request can no longer continue. Run the agent again.", 400);
    const toolResultParts = resume.results.map(({ toolCallId, toolName, output, isError }) => ({
      type: "tool-result" as const,
      toolCallId,
      toolName,
      output: isError
        ? {
            type: "error-text" as const,
            value: typeof output === "string" ? output : (JSON.stringify(output) ?? "Action failed."),
          }
        : { type: "text" as const, value: JSON.stringify(output) ?? "null" },
    }));
    const last = saved.data.at(-1);
    if (last && last.role === "tool" && Array.isArray(last.content)) {
      return [...saved.data.slice(0, -1), { ...last, content: [...last.content, ...toolResultParts] }];
    }
    return [...saved.data, { role: "tool", content: toolResultParts }];
  }
  if (!saved.success || !resume.responses.length)
    throw new AIError("VALIDATION", "The paused request can no longer continue. Run the agent again.", 400);
  return [
    ...saved.data,
    {
      role: "tool",
      content: resume.responses.map(({ approvalId, approved, reason }) => ({
        type: "tool-approval-response" as const,
        approvalId,
        approved,
        ...(reason ? { reason } : {}),
      })),
    },
  ];
}

type JsonRecord = Record<string, unknown>;

function isJsonRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function dedupeSchemas(schemas: JsonRecord[]): JsonRecord[] {
  const seen = new Set<string>();
  const unique: JsonRecord[] = [];
  for (const schema of schemas) {
    const key = JSON.stringify(schema);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(schema);
    }
  }
  return unique;
}

function scalarValues(schema: JsonRecord): unknown[] | null {
  if (typeof schema.type !== "string" || !["string", "number", "integer"].includes(schema.type)) return null;
  const keys = Object.keys(schema);
  if (keys.some((k) => !["type", "const", "enum", "description"].includes(k))) return null;
  if ("const" in schema) return [schema.const];
  if (Array.isArray(schema.enum)) return schema.enum;
  return null;
}

function mergePropertySchemas(schemas: JsonRecord[]): JsonRecord {
  const unique = dedupeSchemas(schemas);
  if (unique.length === 1) return unique[0];

  // Combine identical scalar types with const/enum values (e.g. "primary" | "secondary" | "long-tail").
  const firstType = unique[0].type;
  if (typeof firstType === "string" && unique.every((s) => s.type === firstType)) {
    const literals = unique.map(scalarValues);
    if (literals.every((v): v is unknown[] => v !== null)) {
      const mergedValues: unknown[] = [];
      for (const list of literals) {
        for (const item of list) {
          if (!mergedValues.includes(item)) mergedValues.push(item);
        }
      }
      const description = unique.find((s) => typeof s.description === "string")?.description;
      return {
        type: firstType,
        ...(mergedValues.length === 1 ? { const: mergedValues[0] } : { enum: mergedValues }),
        ...(typeof description === "string" ? { description } : {}),
      };
    }

    // Same primitive/array type differing only in numeric bounds (e.g. minLength/maxLength/minItems/maxItems).
    const boundKeys = new Set(["minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum"]);
    const stripBounds = (s: JsonRecord) => Object.fromEntries(Object.entries(s).filter(([k]) => !boundKeys.has(k)));
    const baseShape = stripBounds(unique[0]);
    const baseKey = JSON.stringify(baseShape);
    if (unique.every((s) => JSON.stringify(stripBounds(s)) === baseKey)) {
      const merged: JsonRecord = { ...baseShape };
      for (const minKey of ["minLength", "minItems", "minimum"] as const) {
        if (unique.every((s) => typeof s[minKey] === "number")) {
          merged[minKey] = Math.min(...unique.map((s) => s[minKey] as number));
        }
      }
      for (const maxKey of ["maxLength", "maxItems", "maximum"] as const) {
        if (unique.every((s) => typeof s[maxKey] === "number")) {
          merged[maxKey] = Math.max(...unique.map((s) => s[maxKey] as number));
        }
      }
      return merged;
    }
  }

  const mergedObj = mergeHomogeneousObjects(unique);
  if (mergedObj) return mergedObj;

  return { anyOf: unique };
}

function mergeHomogeneousObjects(schemas: JsonRecord[]): JsonRecord | null {
  if (schemas.length < 2) return null;
  if (!schemas.every((s) => s.type === "object" && isJsonRecord(s.properties))) return null;
  const firstKeys = Object.keys(schemas[0].properties as JsonRecord).sort();
  if (!firstKeys.length) return null;
  const keySignature = JSON.stringify(firstKeys);
  if (!schemas.every((s) => JSON.stringify(Object.keys(s.properties as JsonRecord).sort()) === keySignature)) {
    return null;
  }

  const properties: JsonRecord = {};
  for (const key of firstKeys) {
    const propBranches = schemas.map((s) => (s.properties as JsonRecord)[key]).filter(isJsonRecord);
    properties[key] = mergePropertySchemas(propBranches);
  }

  // Keep a property required if every branch requires it.
  const required = firstKeys.filter((key) =>
    schemas.every((s) => Array.isArray(s.required) && s.required.includes(key)),
  );
  return {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  };
}

function extractOrderHint(prefixSchemas: JsonRecord[]): string | undefined {
  if (prefixSchemas.length < 2) return undefined;
  if (!prefixSchemas.every((s) => s.type === "object" && isJsonRecord(s.properties))) return undefined;
  const keys = Object.keys(prefixSchemas[0].properties as JsonRecord);
  for (const key of keys) {
    const values = prefixSchemas.map((s) => {
      const prop = (s.properties as JsonRecord)[key];
      return isJsonRecord(prop) && typeof prop.const === "string" ? prop.const : undefined;
    });
    if (values.every((v): v is string => typeof v === "string")) {
      return `Expected order by ${key}: ${values.join(", ")}.`;
    }
  }
  return undefined;
}

/**
 * Rewrites JSON Schema constructs that OpenAI Structured Outputs rejects (tuple `items: [...]`,
 * `prefixItems`, `additionalItems`, multi-branch `allOf` intersections, and loose
 * `additionalProperties: {}`) into a provider-compatible schema while Zod still enforces
 * the full original schema on the returned value.
 */
export function normalizeProviderJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(normalizeProviderJsonSchema);
  if (!isJsonRecord(schema)) return schema;

  // 1. Flatten `allOf` intersections into a single merged object schema.
  if (Array.isArray(schema.allOf)) {
    const normalizedBranches = schema.allOf.map(normalizeProviderJsonSchema).filter(isJsonRecord);
    const { allOf: _ignored, ...siblings } = schema;
    const objectBranches = normalizedBranches.filter((b) => b.type === "object" && isJsonRecord(b.properties));
    if (objectBranches.length) {
      const mergedProps: JsonRecord = {};
      const requiredSet = new Set<string>();
      for (const branch of objectBranches) {
        Object.assign(mergedProps, branch.properties as JsonRecord);
        if (Array.isArray(branch.required)) {
          for (const key of branch.required) {
            if (typeof key === "string") requiredSet.add(key);
          }
        }
      }
      // Drop constraint-only `anyOf` refinement branches (e.g. "text or items non-empty") that
      // OpenAI strict mode forbids; Zod's validate() enforces them after the model responds.
      return normalizeProviderJsonSchema({
        ...siblings,
        type: "object",
        properties: mergedProps,
        required: [...requiredSet],
        additionalProperties: false,
      });
    }
    if (normalizedBranches.length === 1) {
      return normalizeProviderJsonSchema({ ...siblings, ...normalizedBranches[0] });
    }
  }

  const out: JsonRecord = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "properties" && isJsonRecord(value)) {
      const normalizedProps: JsonRecord = {};
      for (const [propKey, propSchema] of Object.entries(value)) {
        normalizedProps[propKey] = normalizeProviderJsonSchema(propSchema);
      }
      out.properties = normalizedProps;
    } else if (key === "anyOf" && Array.isArray(value)) {
      const flattened: unknown[] = [];
      for (const branch of value) {
        const normalized = normalizeProviderJsonSchema(branch);
        if (isJsonRecord(normalized) && Array.isArray(normalized.anyOf) && Object.keys(normalized).length === 1) {
          flattened.push(...normalized.anyOf);
        } else {
          flattened.push(normalized);
        }
      }
      const records = flattened.filter(isJsonRecord);
      out.anyOf = records.length === flattened.length ? dedupeSchemas(records) : flattened;
    } else {
      out[key] = normalizeProviderJsonSchema(value);
    }
  }

  // 2. Convert tuple array schemas (`items: [...]` or `prefixItems: [...]`) into a single `items` object schema.
  const hasTupleItems = Array.isArray(out.items) || Array.isArray(out.prefixItems);
  if (hasTupleItems) {
    const prefixSchemas = (Array.isArray(out.prefixItems) ? out.prefixItems : (out.items as unknown[])).filter(
      isJsonRecord,
    );
    const restSchemas: JsonRecord[] = [];
    if (isJsonRecord(out.additionalItems)) restSchemas.push(out.additionalItems);
    if (Array.isArray(out.prefixItems) && isJsonRecord(out.items)) restSchemas.push(out.items);

    delete out.prefixItems;
    delete out.additionalItems;

    const allItemSchemas = dedupeSchemas([...prefixSchemas, ...restSchemas]);
    const orderHint = extractOrderHint(prefixSchemas);
    if (orderHint) {
      out.description =
        typeof out.description === "string" && out.description.trim()
          ? `${out.description.trim()} ${orderHint}`
          : orderHint;
    }

    if (allItemSchemas.length === 0) {
      out.items = { type: "string" };
    } else if (allItemSchemas.length === 1) {
      out.items = allItemSchemas[0];
    } else {
      out.items = mergeHomogeneousObjects(allItemSchemas) ?? { anyOf: allItemSchemas };
    }
  } else if ("additionalItems" in out) {
    delete out.additionalItems;
  }

  // 3. OpenAI strict Structured Outputs requires `additionalProperties: false` on every object schema.
  if (out.type === "object" && isJsonRecord(out.properties)) {
    out.additionalProperties = false;
  }

  return out;
}

function providerOutputSchema(schema: z.ZodType) {
  const raw = asSchema(schema).jsonSchema;
  const normalized = normalizeProviderJsonSchema(raw) as JSONSchema7;
  return jsonSchema<unknown>(normalized, {
    validate(value) {
      const parsed = schema.safeParse(value);
      return parsed.success ? { success: true, value: parsed.data } : { success: false, error: parsed.error };
    },
  });
}

type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]["providerOptions"]>;

export function sdkOptions(
  request: AIRequest,
  provider: {
    name: string;
    model: LanguageModel;
    webSearch: () => ToolSet[string];
    providerOptions: ProviderOptions;
    fileReference?: (id: string) => Record<string, string>;
  },
) {
  const tools: ToolSet = {};
  const toolLabels: Record<string, ToolTraceLabel> = { ...(request.trace?.toolLabels ?? {}) };
  for (const [name, definition] of Object.entries(request.tools ?? {})) {
    if (!/^[A-Za-z0-9_-]+$/.test(name) || name === "web_search")
      throw new AIError("VALIDATION", "Invalid or reserved AI tool name.", 400);
    if (definition.trace && !(name in toolLabels)) toolLabels[name] = definition.trace;
    const execute = definition.execute;
    tools[name] = execute
      ? tool<unknown, unknown, Record<string, unknown>>({
          description: definition.description,
          inputSchema: definition.inputSchema,
          ...(definition.outputSchema ? { outputSchema: definition.outputSchema } : {}),
          ...(definition.needsApproval ? { needsApproval: true } : {}),
          execute: (input, options) => execute(input, { toolCallId: options.toolCallId, signal: options.abortSignal }),
        })
      : tool<unknown, Record<string, unknown>>({
          description: definition.description,
          inputSchema: definition.inputSchema,
        });
  }
  if (request.webSearch) tools.web_search = provider.webSearch();
  const messages = sdkMessages(request.messages, provider.fileReference ?? ((id) => ({ [provider.name]: fileId(id) })));
  const aiTelemetry = createLangfuseAITelemetry({
    provider: provider.name,
    stageLabel: request.trace?.label,
    metadata: request.metadata,
    toolLabels,
  });
  return {
    model: provider.model,
    instructions: messages.filter((message) => message.role === "system"),
    messages: [...messages.filter((message) => message.role !== "system"), ...resumeMessages(request)],
    tools,
    ...(request.schema ? { output: Output.object({ schema: providerOutputSchema(request.schema) }) } : {}),
    stopWhen: stepCountIs(5),
    maxRetries: 0,
    // The SDK maps this per provider: Anthropic adaptive thinking, OpenAI reasoning effort + summary.
    // It has no generic "max"; providers that offer it set it in providerOptions.
    ...(request.effort && request.effort !== "max" ? { reasoning: request.effort } : {}),
    ...(aiTelemetry
      ? {
          telemetry: {
            isEnabled: true,
            functionId: request.trace?.label ?? request.metadata?.feature,
            integrations: [aiTelemetry],
          },
        }
      : {}),
    abortSignal: request.signal,
    providerOptions: provider.providerOptions,
  };
}

export async function* streamEvents(
  request: AIRequest,
  build: (request: AIRequest) => ReturnType<typeof sdkOptions>,
  hooks: {
    /** Returns the provider handle when a stream part first reveals it. */
    handle(part: TextStreamPart<ToolSet>): AIHandle | null;
    result(steps: StepResult<ToolSet>[], usage: LanguageModelUsage): AIResult;
  },
): AsyncIterable<AIStreamEvent> {
  const reportedUsage = new Map<string, LanguageModelUsage>();
  const controller = new AbortController();
  const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal;
  let reader: ReadableStreamDefaultReader<TextStreamPart<ToolSet>> | null = null;
  let partialReader: ReadableStreamDefaultReader<unknown> | null = null;
  try {
    const generated = streamText({
      ...build({ ...request, signal }),
      include: { rawChunks: true },
      onError: () => {},
      onStepEnd: (step) => {
        reportedUsage.set(step.response.id, step.usage);
      },
    });
    let handleSent = false;
    const partReader = generated.stream.getReader();
    reader = partReader;
    const outputReader = request.schema ? generated.partialOutputStream.getReader() : null;
    partialReader = outputReader;
    const nextPart = () =>
      partReader.read().then(
        (value) => ({ type: "part" as const, value }),
        (error) => ({ type: "error" as const, error }),
      );
    const nextOutput = () =>
      outputReader!.read().then(
        (value) => ({ type: "output" as const, value }),
        (error) => ({ type: "error" as const, error }),
      );
    let pendingPart: ReturnType<typeof nextPart> | null = nextPart();
    let pendingOutput: ReturnType<typeof nextOutput> | null = outputReader ? nextOutput() : null;
    while (pendingPart || pendingOutput) {
      const next: Awaited<ReturnType<typeof nextPart>> | Awaited<ReturnType<typeof nextOutput>> = await Promise.race([
        ...(pendingPart ? [pendingPart] : []),
        ...(pendingOutput ? [pendingOutput] : []),
      ]);
      if (next.type === "error") throw next.error;
      if (next.type === "output") {
        pendingOutput = next.value.done ? null : nextOutput();
        if (!next.value.done) yield { type: "output", output: next.value.value };
        continue;
      }
      pendingPart = next.value.done ? null : nextPart();
      if (next.value.done) continue;
      const part = next.value.value;
      const handle = handleSent ? null : hooks.handle(part);
      if (handle) {
        yield { type: "response", response: handle };
        handleSent = true;
      }
      if (part.type === "text-delta") yield { type: "text-delta", text: part.text };
      else if (part.type === "reasoning-delta" && part.text) yield { type: "reasoning-delta", text: part.text };
      else if (part.type === "tool-call")
        yield { type: "tool-call", call: { id: part.toolCallId, name: part.toolName, input: part.input } };
      else if (part.type === "tool-result")
        yield {
          type: "tool-result",
          call: { id: part.toolCallId, name: part.toolName, input: part.input, output: part.output },
        };
      else if (part.type === "tool-error")
        yield {
          type: "tool-result",
          call: {
            id: part.toolCallId,
            name: part.toolName,
            input: part.input,
            output: part.error instanceof Error ? part.error : { isError: true, error: String(part.error) },
          },
        };
      else if (part.type === "source" && part.sourceType === "url") {
        const source = citation(part);
        if (source) yield { type: "citation", citation: source };
      } else if (part.type === "error") throw part.error;
      else if (part.type === "abort") throw new AIError("CANCELLED", "The AI request was cancelled.", 409);
    }
    const result = hooks.result(await generated.steps, await generated.usage);
    // Everything after the request's own messages, so the caller can resume this exact loop later.
    if (result.approval)
      result.approval = {
        ...result.approval,
        messages: [...resumeMessages(request), ...(await generated.responseMessages)],
      };
    if (result.clientAction)
      result.clientAction = {
        ...result.clientAction,
        messages: [...resumeMessages(request), ...(await generated.responseMessages)],
      };
    if (!handleSent) yield { type: "response", response: result };
    yield { type: "completed", result };
  } catch (error) {
    const normalized = normalizeAIError(error);
    for (const key of ["inputTokens", "outputTokens", "totalTokens"] as const) {
      const values = [...reportedUsage.values()].flatMap((usage) => (usage[key] === undefined ? [] : [usage[key]]));
      if (values.length) (normalized.usage ??= {})[key] = values.reduce((sum, value) => sum + value, 0);
    }
    throw normalized;
  } finally {
    controller.abort();
    // SDK keeps an internal tee for result promises; awaiting branch cancellation can wait on that retained branch.
    const cancellations = [...(reader ? [reader.cancel()] : []), ...(partialReader ? [partialReader.cancel()] : [])];
    if (cancellations.length) void Promise.allSettled(cancellations);
    reader?.releaseLock();
    partialReader?.releaseLock();
  }
}

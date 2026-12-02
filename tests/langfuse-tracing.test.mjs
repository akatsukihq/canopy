import { afterEach, describe, expect, test, vi } from "vitest";
import { context as otelContext, trace as otelTrace } from "@opentelemetry/api";
import { InMemorySpanExporter, TracerProvider } from "@opentelemetry/sdk-trace";
import { generateText, tool } from "ai";
import { z } from "zod";

vi.mock("server-only", () => ({}));
vi.mock("../lib/config/integrations.ts", () => ({
  createAIClient: async () => ({ model: "claude-sonnet-4-6", generate: vi.fn() }),
}));

const {
  activeTraceContext,
  createLangfuseAITelemetry,
  enrichActiveObservation,
  flushLangfuse,
  formatRunTraceName,
  formatToolObservationName,
  humanizeName,
  initializeLangfuseForTest,
  isLangfuseEnabled,
  langfuseTraceUrl,
  recordTraceEvent,
  sanitizeLangfuseData,
  shutdownLangfuse,
  traceObservation,
  traceRun,
} = await import("../lib/observability/langfuse.ts");
const { log } = await import("../lib/observability/logger.ts");
const { resultFromSteps, sdkOptions, streamEvents } = await import("../lib/ai/providers/sdk.ts");

afterEach(async () => {
  await shutdownLangfuse();
  vi.restoreAllMocks();
});

function attr(span, key) {
  return span.attributes[key];
}

function metaAttr(span, key) {
  const raw = span.attributes[`langfuse.observation.metadata.${key}`];
  return typeof raw === "string" ? JSON.parse(raw) : raw;
}

function parentSpanId(span) {
  return span.parentSpanContext?.spanId;
}

describe("Langfuse tracing — disabled/no-op mode", () => {
  test("is a zero-overhead no-op when uninitialized and preserves return values and errors", async () => {
    expect(isLangfuseEnabled()).toBe(false);
    expect(langfuseTraceUrl("abc")).toBeUndefined();
    expect(createLangfuseAITelemetry({ provider: "openai" })).toBeUndefined();

    const value = await traceRun({ name: "Blog · Draft", sessionId: "s1", userId: "u1" }, async (handle) => {
      expect(handle.traceId).toBeUndefined();
      expect(handle.spanId).toBeUndefined();
      handle.update({ output: "ignored" });
      recordTraceEvent("Event ignored");
      enrichActiveObservation({ metadata: { x: 1 } });
      return traceObservation("Nested step", { asType: "span" }, async (child) => {
        expect(child.traceId).toBeUndefined();
        return 42;
      });
    });
    expect(value).toBe(42);
    await expect(flushLangfuse()).resolves.toBeUndefined();

    await expect(
      traceRun({ name: "Failing run" }, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });
});

describe("Langfuse tracing — privacy redaction", () => {
  test("masks tokens, API keys, URL credentials, share links, sensitive keys, headers, binary buffers, and cycles", () => {
    const circular = { label: "self" };
    circular.self = circular;

    const sanitized = sanitizeLangfuseData({
      prompt:
        "Use Bearer eyJhbGciOiJIUzI1NiJ9.secret and Basic dXNlcjpwYXNz with sk-lf-1234567890abcdef and pk-lf-abcdef1234567890",
      dbUrl: "postgres://admin:supersecret@db.internal:5432/canopy",
      shareUrl: "https://smarttools.lol/tool#share=sensitivePayload123",
      apiKey: "sk-proj-secretkeyvalue12345",
      nested: {
        password: "my-password",
        authorization: "Bearer topsecret12345678",
        safeField: "visible",
      },
      headers: {
        Authorization: "Bearer header-token-12345678",
        "X-Api-Key": "secret-header-key",
        "Content-Type": "application/json",
      },
      bytes: new Uint8Array([1, 2, 3, 4, 5]),
      buf: Buffer.from("hello"),
      date: new Date("2026-12-01T00:00:00.000Z"),
      big: 9007199254740993n,
      err: new Error("Failed with token=abc123456789"),
      circular,
    });

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(serialized).not.toContain("dXNlcjpwYXNz");
    expect(serialized).not.toContain("1234567890abcdef");
    expect(serialized).not.toContain("abcdef1234567890");
    expect(serialized).not.toContain("admin:supersecret");
    expect(serialized).not.toContain("sensitivePayload123");
    expect(serialized).not.toContain("my-password");
    expect(serialized).not.toContain("topsecret12345678");
    expect(serialized).not.toContain("header-token-12345678");
    expect(serialized).not.toContain("secret-header-key");
    expect(serialized).not.toContain("abc123456789");

    expect(sanitized.apiKey).toBe("[Filtered]");
    expect(sanitized.nested.password).toBe("[Filtered]");
    expect(sanitized.nested.safeField).toBe("visible");
    expect(sanitized.headers.Authorization).toBe("[Filtered]");
    expect(sanitized.headers["X-Api-Key"]).toBe("[Filtered]");
    expect(sanitized.headers["Content-Type"]).toBe("application/json");
    expect(sanitized.bytes).toBe("[binary 5 bytes]");
    expect(sanitized.buf).toBe("[binary 5 bytes]");
    expect(sanitized.date).toBe("2026-12-01T00:00:00.000Z");
    expect(sanitized.big).toBe("9007199254740993");
    expect(sanitized.circular.self).toBe("[circular]");
  });

  test("caps deep recursion and large arrays cleanly", () => {
    let deep = { leaf: "ok" };
    for (let i = 0; i < 12; i += 1) deep = { child: deep };
    const sanitizedDeep = sanitizeLangfuseData(deep);
    expect(JSON.stringify(sanitizedDeep)).toContain("[truncated]");

    const large = Array.from({ length: 120 }, (_, i) => i);
    const sanitizedArr = sanitizeLangfuseData(large);
    expect(sanitizedArr).toHaveLength(101);
    expect(sanitizedArr[100]).toBe("[+20 more items]");
  });
});

describe("Langfuse tracing — dynamic human-readable naming (zero hardcoding)", () => {
  test("humanizes arbitrary slugs, camelCase, snake_case, and kebab-case", () => {
    expect(humanizeName("blog-editor")).toBe("Blog editor");
    expect(humanizeName("fetchCompetitorPrices")).toBe("Fetch Competitor Prices");
    expect(humanizeName("seo_audit_v2")).toBe("Seo audit v2");
    expect(humanizeName("   ")).toBe("Unknown");
  });

  test("formats trace names dynamically for any future integration, agent, or approval resume", () => {
    expect(formatRunTraceName({ integrationKey: "newsletter-studio", operation: "draft-issue" })).toBe(
      "Newsletter studio · Draft issue",
    );
    expect(formatRunTraceName({ integrationKey: "blog", operation: "agent", agentName: "SEO Strategist" })).toBe(
      "Blog · SEO Strategist",
    );
    expect(formatRunTraceName({ integrationKey: "support-desk", operation: "agent", isResume: true })).toBe(
      "Support desk · Resume approved tool",
    );
  });

  test("formats tool observation names dynamically for skills, subagents, custom tools, MCP servers, and unknown tools", () => {
    expect(formatToolObservationName("load_skill", undefined, { key: "brand-voice-guide" })).toBe(
      "Load skill · Brand voice guide",
    );
    expect(formatToolObservationName("load_skill")).toBe("Load skill");
    expect(formatToolObservationName("delegate_fact_checker", { agentName: "Fact Checker" })).toBe(
      "Subagent · Fact Checker",
    );
    expect(formatToolObservationName("delegate_market_analyst")).toBe("Subagent · Market analyst");
    expect(formatToolObservationName("cs_fetch_pricing", { rawName: "Fetch Pricing" })).toBe(
      "Custom tool · Fetch Pricing",
    );
    expect(formatToolObservationName("cs_sync_crm")).toBe("Custom tool · Sync crm");
    expect(
      formatToolObservationName("mcp_a1b2c3d4_query_metrics", { serverName: "PostHog", rawName: "query_metrics" }),
    ).toBe("MCP · PostHog / query_metrics");
    expect(formatToolObservationName("mcp_99ff_list_issues")).toBe("MCP · List issues");
    expect(formatToolObservationName("anything_custom", { displayName: "Builtin tool · Generate Image" })).toBe(
      "Builtin tool · Generate Image",
    );
    expect(formatToolObservationName("run_quantum_sim")).toBe("Tool · Run quantum sim");
  });
});

describe("Langfuse tracing — OpenTelemetry waterfall & AI SDK v7 integration", () => {
  test("creates a complete nested parent-child trace waterfall with propagated attributes, usage, enrichment, and redaction", async () => {
    const exporter = new InMemorySpanExporter();
    initializeLangfuseForTest(exporter);
    expect(isLangfuseEnabled()).toBe(true);

    let rootTraceId;
    let rootSpanId;

    await traceRun(
      {
        name: "Blog · Research Lead",
        sessionId: "thread-99",
        userId: "user-42",
        tags: ["blog", "agent", "provider:anthropic"],
        metadata: { runId: "run-7", integration: "blog", apiKey: "sk-proj-shouldnotleak12345" },
        input: { message: "Write a guide with Bearer secret-token-999999" },
      },
      async (root) => {
        rootTraceId = root.traceId;
        rootSpanId = root.spanId;
        expect(rootTraceId).toBeTruthy();
        expect(langfuseTraceUrl(rootTraceId)).toBe(`https://langfuse.test/trace/${rootTraceId}`);

        await traceObservation(
          "Stage 1 · Research Lead",
          {
            asType: "agent",
            metadata: { agentId: "ag-research", agentKey: "research-lead" },
          },
          async () => {
            const telemetry = createLangfuseAITelemetry({
              provider: "anthropic",
              stageLabel: "Stage 1 · Research Lead",
              metadata: { runId: "run-7" },
              toolLabels: {
                load_skill: { kind: "skill", rawName: "load_skill" },
                delegate_fact_checker: {
                  displayName: "Subagent · Fact Checker",
                  kind: "delegate",
                  agentName: "Fact Checker",
                },
                cs_verify_claim: {
                  displayName: "Custom tool · Verify Claim",
                  kind: "custom",
                  rawName: "Verify Claim",
                },
              },
            });
            expect(telemetry).toBeDefined();

            // 1. Model call
            await telemetry.onLanguageModelCallStart({
              callId: "call-1",
              provider: "anthropic",
              modelId: "claude-sonnet-4-6",
              instructions: "You are a researcher.",
              messages: [{ role: "user", content: "Research OTel tracing" }],
              tools: [{ name: "load_skill" }, { name: "delegate_fact_checker" }],
            });
            await telemetry.executeLanguageModelCall({
              callId: "call-1",
              provider: "anthropic",
              modelId: "claude-sonnet-4-6",
              execute: async () => "ok",
            });
            await telemetry.onLanguageModelCallEnd({
              callId: "call-1",
              provider: "anthropic",
              modelId: "claude-sonnet-4-6",
              finishReason: "tool-calls",
              responseId: "resp-1",
              usage: {
                inputTokens: 1200,
                outputTokens: 180,
                totalTokens: 1380,
                inputTokenDetails: { cacheReadTokens: 800, cacheWriteTokens: 0, noCacheTokens: 400 },
                outputTokenDetails: { textTokens: 120, reasoningTokens: 60 },
              },
              content: [
                { type: "text", text: "Let me check the skill and delegate." },
                { type: "tool-call", toolCallId: "tc-skill", toolName: "load_skill", input: { key: "seo-checklist" } },
              ],
              performance: { responseTimeMs: 412, effectiveOutputTokensPerSecond: 43.7 },
            });

            // 2. Dynamic skill lookup (`retriever` per Langfuse best practices) with active observation enrichment
            const skillCall = { toolCallId: "tc-skill", toolName: "load_skill", input: { key: "seo-checklist" } };
            await telemetry.onToolExecutionStart({ callId: "call-1", toolCall: skillCall, messages: [] });
            await telemetry.executeTool({
              callId: "call-1",
              toolCallId: "tc-skill",
              toolCall: skillCall,
              execute: async () => {
                enrichActiveObservation({ metadata: { skillKey: "seo-checklist", found: true } }, "retriever");
                return { found: true, body: "Checklist..." };
              },
            });
            await telemetry.onToolExecutionEnd({
              callId: "call-1",
              toolCall: skillCall,
              messages: [],
              toolExecutionMs: 9,
              toolOutput: {
                type: "tool-result",
                toolCallId: "tc-skill",
                toolName: "load_skill",
                input: { key: "seo-checklist" },
                output: { found: true },
              },
            });

            // 3. Delegated subagent (`agent` node directly, no duplicate dispatch+execution wrapper)
            const delegateCall = {
              toolCallId: "tc-sub",
              toolName: "delegate_fact_checker",
              input: { task: "Verify OTel spec version" },
            };
            await telemetry.onToolExecutionStart({ callId: "call-1", toolCall: delegateCall, messages: [] });
            await telemetry.executeTool({
              callId: "call-1",
              toolCallId: "tc-sub",
              toolCall: delegateCall,
              execute: async () => {
                enrichActiveObservation({ metadata: { agentId: "ag-fact", depth: 1 } }, "agent");
                const subTelemetry = createLangfuseAITelemetry({
                  provider: "openai",
                  stageLabel: "Fact Checker",
                  toolLabels: {
                    cs_verify_claim: { displayName: "Custom tool · Verify Claim", kind: "custom" },
                  },
                });
                await subTelemetry.onLanguageModelCallStart({
                  callId: "sub-call-1",
                  provider: "openai",
                  modelId: "gpt-5.4",
                  instructions: "Verify claims.",
                  messages: [{ role: "user", content: "Verify OTel spec version" }],
                  tools: [],
                });
                await subTelemetry.executeLanguageModelCall({
                  callId: "sub-call-1",
                  provider: "openai",
                  modelId: "gpt-5.4",
                  execute: async () => "verified",
                });
                await subTelemetry.onLanguageModelCallEnd({
                  callId: "sub-call-1",
                  provider: "openai",
                  modelId: "gpt-5.4",
                  finishReason: "stop",
                  responseId: "sub-resp-1",
                  usage: { inputTokens: 300, outputTokens: 50, totalTokens: 350 },
                  content: [{ type: "text", text: "Verified." }],
                  performance: { responseTimeMs: 180 },
                });

                const customCall = {
                  toolCallId: "tc-custom",
                  toolName: "cs_verify_claim",
                  input: { claim: "OTel 1.x" },
                };
                await subTelemetry.onToolExecutionStart({
                  callId: "sub-call-1",
                  toolCall: customCall,
                  messages: [],
                });
                await subTelemetry.executeTool({
                  callId: "sub-call-1",
                  toolCallId: "tc-custom",
                  toolCall: customCall,
                  execute: async () => {
                    enrichActiveObservation({ metadata: { httpStatus: 200, customToolKind: "http" } }, "tool");
                    return { ok: true };
                  },
                });
                await subTelemetry.onToolExecutionEnd({
                  callId: "sub-call-1",
                  toolCall: customCall,
                  messages: [],
                  toolExecutionMs: 35,
                  toolOutput: {
                    type: "tool-result",
                    toolCallId: "tc-custom",
                    toolName: "cs_verify_claim",
                    input: { claim: "OTel 1.x" },
                    output: { ok: true },
                  },
                });
                return { summary: "Verified." };
              },
            });
            await telemetry.onToolExecutionEnd({
              callId: "call-1",
              toolCall: delegateCall,
              messages: [],
              toolExecutionMs: 250,
              toolOutput: {
                type: "tool-result",
                toolCallId: "tc-sub",
                toolName: "delegate_fact_checker",
                input: { task: "Verify OTel spec version" },
                output: { summary: "Verified." },
              },
            });

            // 4. Point-in-time event
            recordTraceEvent("Pause for user approval", {
              level: "WARNING",
              metadata: { count: 1 },
            });
          },
        );

        root.update({ output: { status: "completed" } });
      },
    );

    await flushLangfuse();
    const spans = exporter.getFinishedSpans();

    // Every exported span belongs to the single traceId
    expect(spans).toHaveLength(8);
    for (const span of spans) {
      expect(span.spanContext().traceId).toBe(rootTraceId);
    }

    const byName = (name) => spans.find((s) => s.name === name);
    const rootSpan = byName("Blog · Research Lead");
    const stageSpan = byName("Stage 1 · Research Lead");
    const llmSpan = byName("LLM · Stage 1 · Research Lead (claude-sonnet-4-6)");
    const skillSpan = byName("Load skill · Seo checklist");
    const subagentSpans = spans.filter((s) => s.name === "Subagent · Fact Checker");
    const subagentSpan = subagentSpans[0];
    const subLlmSpan = byName("LLM · Fact Checker (gpt-5.4)");
    const customToolSpan = byName("Custom tool · Verify Claim");
    const eventSpan = byName("Pause for user approval");

    expect(rootSpan).toBeDefined();
    expect(stageSpan).toBeDefined();
    expect(llmSpan).toBeDefined();
    expect(skillSpan).toBeDefined();
    // Single `agent` node for subagent dispatch (no duplicate tool+agent wrapper)
    expect(subagentSpans).toHaveLength(1);
    expect(attr(subagentSpan, "langfuse.observation.type")).toBe("agent");
    // Skill lookup typed as `retriever`
    expect(attr(skillSpan, "langfuse.observation.type")).toBe("retriever");
    expect(subLlmSpan).toBeDefined();
    expect(customToolSpan).toBeDefined();
    expect(eventSpan).toBeDefined();

    // Verify exact parent-child waterfall links
    expect(rootSpan.spanContext().spanId).toBe(rootSpanId);
    expect(parentSpanId(stageSpan)).toBe(rootSpan.spanContext().spanId);
    expect(parentSpanId(llmSpan)).toBe(stageSpan.spanContext().spanId);
    expect(parentSpanId(skillSpan)).toBe(stageSpan.spanContext().spanId);
    expect(parentSpanId(subagentSpan)).toBe(stageSpan.spanContext().spanId);
    expect(parentSpanId(subLlmSpan)).toBe(subagentSpan.spanContext().spanId);
    expect(parentSpanId(customToolSpan)).toBe(subagentSpan.spanContext().spanId);
    expect(parentSpanId(eventSpan)).toBe(stageSpan.spanContext().spanId);

    // Propagated trace attributes
    expect(attr(rootSpan, "session.id")).toBe("thread-99");
    expect(attr(rootSpan, "user.id")).toBe("user-42");
    expect(attr(rootSpan, "langfuse.trace.name")).toBe("Blog · Research Lead");
    expect(attr(rootSpan, "langfuse.trace.tags")).toEqual(["blog", "agent", "provider:anthropic"]);

    // Generation usage details
    const usage = JSON.parse(String(attr(llmSpan, "langfuse.observation.usage_details")));
    expect(usage).toEqual({
      input: 1200,
      output: 180,
      total: 1380,
      input_cache_read: 800,
      input_cache_write: 0,
      output_reasoning: 60,
    });

    // Active observation enrichment on dynamic skill & custom tool
    expect(metaAttr(skillSpan, "skillKey")).toBe("seo-checklist");
    expect(metaAttr(skillSpan, "found")).toBe(true);
    expect(metaAttr(customToolSpan, "httpStatus")).toBe(200);
    expect(metaAttr(customToolSpan, "customToolKind")).toBe("http");

    // Secrets redacted by processor mask on exported spans
    const allExported = JSON.stringify(spans.map((s) => s.attributes));
    expect(allExported).not.toContain("secret-token-999999");
    expect(allExported).not.toContain("shouldnotleak12345");
  });

  test("works end-to-end with real AI SDK v7 generateText + sdkOptions including nested tool execution", async () => {
    const exporter = new InMemorySpanExporter();
    initializeLangfuseForTest(exporter);

    let step = 0;
    const fakeModel = {
      specificationVersion: "v3",
      provider: "openai.responses",
      modelId: "gpt-5.4-mini",
      supportedUrls: {},
      async doGenerate() {
        step += 1;
        if (step === 1) {
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "call_tool_1",
                toolName: "cs_fetch_docs",
                input: JSON.stringify({ query: "langfuse" }),
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: {
              inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 20, text: 20, reasoning: 0 },
            },
            warnings: [],
            response: { id: "resp_step_1", timestamp: new Date(), modelId: "gpt-5.4-mini" },
          };
        }
        return {
          content: [{ type: "text", text: "Here is the summary." }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: {
            inputTokens: { total: 150, noCache: 150, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 15, text: 15, reasoning: 0 },
          },
          warnings: [],
          response: { id: "resp_step_2", timestamp: new Date(), modelId: "gpt-5.4-mini" },
        };
      },
      async doStream() {
        throw new Error("not used");
      },
    };

    const options = sdkOptions(
      {
        messages: [{ role: "user", content: "Summarize Langfuse" }],
        maxSteps: 3,
        trace: { label: "Docs Assistant" },
        tools: {
          cs_fetch_docs: {
            description: "Fetch docs",
            inputSchema: z.object({ query: z.string() }),
            trace: { displayName: "Custom tool · Fetch Docs", kind: "custom", rawName: "Fetch Docs" },
            execute: async (input) => {
              enrichActiveObservation({ metadata: { queryTerm: input.query } }, "tool");
              return traceObservation("HTTP fetch docs", { asType: "span" }, async () => ({
                hits: 3,
              }));
            },
          },
        },
      },
      {
        name: "openai",
        model: fakeModel,
        webSearch: () => tool({ description: "web", inputSchema: z.object({}) }),
        providerOptions: {},
      },
    );

    expect(options.telemetry?.isEnabled).toBe(true);
    expect(options.telemetry?.integrations).toHaveLength(1);

    let traceId;
    const response = await traceRun({ name: "Docs · Assistant" }, async (handle) => {
      traceId = handle.traceId;
      return generateText(options);
    });

    expect(response.text).toBe("Here is the summary.");
    await flushLangfuse();

    const spans = exporter.getFinishedSpans();
    const generations = spans.filter((s) => attr(s, "langfuse.observation.type") === "generation");
    const toolSpan = spans.find((s) => s.name === "Custom tool · Fetch Docs");
    const innerSpan = spans.find((s) => s.name === "HTTP fetch docs");

    expect(generations).toHaveLength(2);
    expect(generations[0].name).toBe("LLM · Docs Assistant (gpt-5.4-mini)");
    expect(toolSpan).toBeDefined();
    expect(innerSpan).toBeDefined();
    // Nested span inside tool.execute inherits the tool span as its parent!
    expect(parentSpanId(innerSpan)).toBe(toolSpan.spanContext().spanId);
    expect(metaAttr(toolSpan, "queryTerm")).toBe("langfuse");
    expect(toolSpan.spanContext().traceId).toBe(traceId);
    expect(innerSpan.spanContext().traceId).toBe(traceId);
  });

  test("records ERROR level on failed observations, failed tools, and closes dangling spans on error/abort", async () => {
    const exporter = new InMemorySpanExporter();
    initializeLangfuseForTest(exporter);

    await expect(
      traceRun({ name: "Blog · Broken Run" }, async () => {
        const telemetry = createLangfuseAITelemetry({ provider: "openai" });

        // Tool error path
        const brokenTool = { toolCallId: "tc-err", toolName: "cs_broken", input: {} };
        await telemetry.onToolExecutionStart({ callId: "c-err", toolCall: brokenTool, messages: [] });
        await telemetry.onToolExecutionEnd({
          callId: "c-err",
          toolCall: brokenTool,
          messages: [],
          toolExecutionMs: 12,
          toolOutput: {
            type: "tool-error",
            toolCallId: "tc-err",
            toolName: "cs_broken",
            input: {},
            error: new Error("Upstream 503"),
          },
        });

        // Dangling LLM call closed by onError
        await telemetry.onLanguageModelCallStart({
          callId: "c-dangle",
          provider: "openai",
          modelId: "gpt-5.4",
          messages: [],
          tools: [],
        });
        await telemetry.onError(new Error("Rate limit exceeded"));

        throw new Error("Run aborted after upstream error");
      }),
    ).rejects.toThrow("Run aborted after upstream error");

    await flushLangfuse();
    const spans = exporter.getFinishedSpans();
    const rootSpan = spans.find((s) => s.name === "Blog · Broken Run");
    const toolSpan = spans.find((s) => s.name === "Custom tool · Broken");
    const llmSpan = spans.find((s) => s.name === "LLM · Openai (gpt-5.4)");

    expect(attr(rootSpan, "langfuse.observation.level")).toBe("ERROR");
    expect(attr(rootSpan, "langfuse.observation.status_message")).toContain("Run aborted");
    expect(attr(toolSpan, "langfuse.observation.level")).toBe("ERROR");
    expect(attr(toolSpan, "langfuse.observation.status_message")).toContain("Upstream 503");
    expect(attr(llmSpan, "langfuse.observation.level")).toBe("ERROR");
    expect(attr(llmSpan, "langfuse.observation.status_message")).toContain("Rate limit exceeded");
  });
});

describe("Langfuse tracing — automatic structured log correlation", () => {
  test("attaches traceId and spanId to structured logs inside an active span and omits them outside", async () => {
    const exporter = new InMemorySpanExporter();
    initializeLangfuseForTest(exporter);
    const out = vi.spyOn(console, "log").mockImplementation(() => {});

    log("info", "outside.span");
    const outsideLine = JSON.parse(out.mock.calls[0][0]);
    expect(outsideLine.traceId).toBeUndefined();
    expect(outsideLine.spanId).toBeUndefined();

    let expectedTraceId;
    let expectedChildSpanId;
    await traceRun({ name: "Blog · Correlated" }, async (root) => {
      expectedTraceId = root.traceId;
      await traceObservation("Inner work", { asType: "span" }, async (child) => {
        expectedChildSpanId = child.spanId;
        expect(activeTraceContext()).toEqual({ traceId: expectedTraceId, spanId: expectedChildSpanId });
        log("info", "inside.span", { step: 1 });
      });
    });

    const insideLine = JSON.parse(out.mock.calls[1][0]);
    expect(insideLine).toMatchObject({
      level: "info",
      event: "inside.span",
      step: 1,
      traceId: expectedTraceId,
      spanId: expectedChildSpanId,
    });
  });
});

describe("Langfuse tracing — dynamic agent, skill, builtin & custom tool metadata", () => {
  test("attaches dynamic human-readable trace metadata to arbitrary builtin and custom tools without hardcoding", async () => {
    const { builtinTools } = await import("../lib/agents/builtinTools.ts");
    const { customAITools } = await import("../lib/agents/toolRuntime.ts");

    const builtins = builtinTools(["generate_image"], {
      actorUserId: "u1",
      provider: "openai",
      reportToolFailure: () => {},
    });
    expect(builtins.generate_image.trace).toMatchObject({
      displayName: "Builtin tool · Generate image",
      kind: "builtin",
      rawName: "generate_image",
    });

    const customs = customAITools(
      [
        {
          tool: {
            id: "tool-abc",
            key: "fetch_serp_rankings",
            name: "Fetch SERP Rankings",
            description: "Fetches keyword rankings",
            kind: "http",
            enabled: true,
            requiresApproval: false,
            argsSchema: { type: "object", properties: {} },
            output: { schema: null },
            inputs: [],
            http: { method: "GET", url: "https://api.example.com/serp", headers: {}, timeoutMs: 5000 },
            code: null,
            version: 1,
            updatedAt: "2026-12-01T00:00:00Z",
            updatedBy: null,
          },
          inputs: {},
        },
      ],
      {},
    );
    expect(customs.cs_fetch_serp_rankings.trace).toMatchObject({
      displayName: "Custom tool · Fetch SERP Rankings",
      kind: "custom",
      rawName: "Fetch SERP Rankings",
      metadata: { toolId: "tool-abc", toolKey: "fetch_serp_rankings", customToolKind: "http" },
    });
  });

  test("compileAgent dynamically populates stage, skill, subagent, and custom tool trace metadata and enriches load_skill", async () => {
    const exporter = new InMemorySpanExporter();
    initializeLangfuseForTest(exporter);

    const { compileAgent } = await import("../lib/agents/compile.ts");
    const makeAgent = (id, key, name, overrides = {}) => ({
      id,
      key,
      name,
      description: `Handles ${name}`,
      command: null,
      aliases: [],
      persona: `You are ${name}.`,
      model: null,
      effort: "medium",
      sections: ["blog-editor"],
      defaultFor: [],
      outputSchema: null,
      proposesDocument: false,
      requiresDocument: false,
      webSearch: false,
      builtinTools: [],
      customToolIds: [],
      skillIds: [],
      mcpTools: [],
      subagents: { mode: "none", agentIds: [] },
      enabled: true,
      version: 1,
      updatedAt: "2026-12-01T00:00:00Z",
      updatedBy: null,
      ...overrides,
    });

    const sub = makeAgent("ag-sub", "pricing-analyst", "Pricing Analyst");
    const root = makeAgent("ag-root", "research-coordinator", "Research Coordinator", {
      skillIds: ["sk-1"],
      customToolIds: ["ct-1"],
      subagents: { mode: "delegate", agentIds: ["ag-sub"] },
    });
    const skill = {
      id: "sk-1",
      key: "competitor-matrix",
      name: "Competitor Matrix",
      description: "How to compare competitors",
      body: "Always compare pricing tiers.",
      enabled: true,
      version: 1,
      updatedAt: "2026-12-01T00:00:00Z",
      updatedBy: null,
    };
    const customTool = {
      id: "ct-1",
      key: "fetch_pricing",
      name: "Fetch Pricing",
      description: "Gets live prices",
      kind: "http",
      enabled: true,
      requiresApproval: false,
      argsSchema: { type: "object", properties: {} },
      output: { schema: null },
      inputs: [],
      http: { method: "GET", url: "https://api.example.com/pricing", headers: {}, timeoutMs: 5000 },
      code: null,
      version: 1,
      updatedAt: "2026-12-01T00:00:00Z",
      updatedBy: null,
    };

    const stage = await compileAgent(
      {
        agent: root,
        agents: { [root.id]: root, [sub.id]: sub },
        skills: { [skill.id]: skill },
        mcpServers: {},
        customTools: { [root.id]: [{ tool: customTool, inputs: {} }] },
      },
      {
        messages: [{ role: "user", content: "Compare plans" }],
        signal: new AbortController().signal,
        actorUserId: "u1",
        provider: "anthropic",
        reportToolFailure: () => {},
      },
    );

    expect(stage.trace?.label).toBe("Research Coordinator");
    expect(stage.trace?.metadata).toMatchObject({
      agentId: "ag-root",
      agentKey: "research-coordinator",
      agentName: "Research Coordinator",
      depth: 0,
      subagentsMode: "delegate",
      attachedSkills: [{ key: "competitor-matrix", name: "Competitor Matrix" }],
    });
    expect(stage.tools?.load_skill?.trace).toMatchObject({ kind: "skill" });
    expect(stage.tools?.["delegate_pricing-analyst"]?.trace).toMatchObject({
      displayName: "Subagent · Pricing Analyst",
      kind: "delegate",
      agentName: "Pricing Analyst",
    });
    expect(stage.tools?.cs_fetch_pricing?.trace).toMatchObject({
      displayName: "Custom tool · Fetch Pricing",
      kind: "custom",
      rawName: "Fetch Pricing",
    });

    // Running load_skill inside a retriever span enriches that active span with skill metadata
    await traceRun({ name: "Blog · Research Coordinator" }, async () =>
      traceObservation("Load skill · Competitor matrix", { asType: "retriever" }, async () => {
        const body = await stage.tools.load_skill.execute({ key: "competitor-matrix" }, { toolCallId: "tc-1" });
        expect(body).toContain("Always compare pricing tiers.");
      }),
    );
    await flushLangfuse();

    const skillSpan = exporter.getFinishedSpans().find((s) => s.name === "Load skill · Competitor matrix");
    expect(skillSpan).toBeDefined();
    expect(attr(skillSpan, "langfuse.observation.type")).toBe("retriever");
    expect(metaAttr(skillSpan, "skillKey")).toBe("competitor-matrix");
    expect(metaAttr(skillSpan, "skillId")).toBe("sk-1");
    expect(metaAttr(skillSpan, "skillName")).toBe("Competitor Matrix");
    expect(metaAttr(skillSpan, "found")).toBe(true);
  });

  test("streamEvents nests LLM and tool spans under the active Langfuse stage even with intervening third-party OTel spans", async () => {
    const exporter = new InMemorySpanExporter();
    initializeLangfuseForTest(exporter);

    // Simulates Sentry's separate TracerProvider creating an unexported ai.streamText span on global OTel context.
    const foreignProvider = new TracerProvider();
    const foreignTracer = foreignProvider.getTracer("sentry-vercel-ai");

    let step = 0;
    const streamingModel = {
      specificationVersion: "v3",
      provider: "openai.responses",
      modelId: "gpt-5.4-mini",
      supportedUrls: {},
      async doGenerate() {
        throw new Error("not used");
      },
      async doStream() {
        step += 1;
        if (step === 1) {
          return {
            stream: new ReadableStream({
              start(controller) {
                controller.enqueue({
                  type: "response-metadata",
                  id: "resp_stream_1",
                  timestamp: new Date(),
                  modelId: "gpt-5.4-mini",
                });
                controller.enqueue({
                  type: "tool-call",
                  toolCallId: "tc_stream_1",
                  toolName: "proposeEdit",
                  input: JSON.stringify({ title: "Intro" }),
                });
                controller.enqueue({
                  type: "finish",
                  finishReason: { unified: "tool-calls", raw: "tool_calls" },
                  usage: {
                    inputTokens: { total: 80, noCache: 80, cacheRead: 0, cacheWrite: 0 },
                    outputTokens: { total: 15, text: 15, reasoning: 0 },
                  },
                });
                controller.close();
              },
            }),
          };
        }
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({
                type: "response-metadata",
                id: "resp_stream_2",
                timestamp: new Date(),
                modelId: "gpt-5.4-mini",
              });
              controller.enqueue({ type: "text-start", id: "txt_1" });
              controller.enqueue({ type: "text-delta", id: "txt_1", delta: "Updated intro." });
              controller.enqueue({ type: "text-end", id: "txt_1" });
              controller.enqueue({
                type: "finish",
                finishReason: { unified: "stop", raw: "stop" },
                usage: {
                  inputTokens: { total: 110, noCache: 110, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 10, text: 10, reasoning: 0 },
                },
              });
              controller.close();
            },
          }),
        };
      },
    };

    let rootTraceId;
    let stageSpanId;

    await traceRun(
      {
        name: "Blog · Chat",
        sessionId: "thread-stream-1",
        userId: "user-stream-1",
        tags: ["blog", "chat", "openai"],
        input: { message: "Improve intro" },
      },
      async (root) => {
        rootTraceId = root.traceId;
        await traceObservation("Chat", { asType: "agent", input: { message: "Improve intro" } }, async (stageObs) => {
          stageSpanId = stageObs.spanId;
          // Wrap the streaming call in an unexported foreign OTel span (like Sentry's vercelAIIntegration).
          await foreignTracer.startActiveSpan("ai.streamText", async (foreignSpan) => {
            try {
              const req = {
                messages: [{ role: "user", content: "Improve intro" }],
                trace: { label: "Chat" },
                tools: {
                  proposeEdit: {
                    description: "Propose edit",
                    inputSchema: z.object({ title: z.string() }),
                    execute: async (input) => {
                      // Even if another foreign span wraps nested work inside a tool, Langfuse keeps parent = toolSpan.
                      return foreignTracer.startActiveSpan("db.query", async (innerForeign) => {
                        try {
                          return await traceObservation("Validate proposal", { asType: "span" }, async () => ({
                            ok: true,
                            title: input.title,
                          }));
                        } finally {
                          innerForeign.end();
                        }
                      });
                    },
                  },
                },
              };
              const events = [];
              for await (const event of streamEvents(
                req,
                (built) =>
                  sdkOptions(built, {
                    name: "openai",
                    model: streamingModel,
                    webSearch: () => tool({ description: "web", inputSchema: z.object({}) }),
                    providerOptions: {},
                  }),
                {
                  handle: () => null,
                  result: (steps, usage) => resultFromSteps("openai", steps, usage, req, []),
                },
              )) {
                events.push(event);
              }
              const completed = events.find((e) => e.type === "completed");
              expect(completed?.result.text).toBe("Updated intro.");
            } finally {
              foreignSpan.end();
            }
          });
        });
      },
    );

    await foreignProvider.shutdown();
    await flushLangfuse();

    const spans = exporter.getFinishedSpans();
    const rootSpan = spans.find((s) => s.name === "Blog · Chat");
    const chatSpan = spans.find((s) => s.name === "Chat");
    const generations = spans.filter((s) => attr(s, "langfuse.observation.type") === "generation");
    const toolSpan = spans.find((s) => s.name === "Tool · Propose Edit");
    const nestedSpan = spans.find((s) => s.name === "Validate proposal");

    expect(rootSpan).toBeDefined();
    expect(chatSpan).toBeDefined();
    expect(generations).toHaveLength(2);
    expect(toolSpan).toBeDefined();
    expect(nestedSpan).toBeDefined();

    // Every span stays in the same trace and NEVER links to an unexported foreign/Sentry span
    for (const span of spans) {
      expect(span.spanContext().traceId).toBe(rootTraceId);
    }
    expect(parentSpanId(chatSpan)).toBe(rootSpan.spanContext().spanId);
    for (const gen of generations) {
      expect(gen.name).toBe("LLM · Chat (gpt-5.4-mini)");
      expect(parentSpanId(gen)).toBe(stageSpanId);
      expect(attr(gen, "session.id")).toBe("thread-stream-1");
    }
    expect(parentSpanId(toolSpan)).toBe(stageSpanId);
    expect(parentSpanId(nestedSpan)).toBe(toolSpan.spanContext().spanId);
    expect(otelTrace.getSpan(otelContext.active())).toBeUndefined();
  });
});

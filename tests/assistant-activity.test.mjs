import { describe, expect, test } from "vitest";
import {
  MAX_ACTIVITY_STEPS,
  appendNoteStep,
  applyApprovalDecisionToActivity,
  applyApprovalPauseToActivity,
  applyAssistantEventToActivity,
  applyClientActionPauseToActivity,
  applyClientActionResultsToActivity,
  fallbackActivityFromParts,
  humanizeActivityToolName,
  parseActivitySteps,
  sanitizeActivityValue,
  sanitizeString,
  sanitizeValue,
  summarizeActivityFlow,
  summarizeActivityInput,
} from "../lib/assistant/activity.ts";

describe("sanitizeActivityValue", () => {
  test("redacts sensitive keys, inline tokens/keys, and caps deep nesting, strings, and arrays", () => {
    const circular = { label: "root" };
    circular.self = circular;

    const longString = "x".repeat(1_500);
    const longArray = Array.from({ length: 22 }, (_, index) => index);
    const deepObject = { a: { b: { c: { d: { e: "too-deep" } } } } };

    const sanitized = sanitizeActivityValue({
      apiKey: "sk-proj-secretkeyvalue12345",
      secret: "top-secret-value",
      authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload",
      headers: {
        Authorization: "Bearer header-secret-12345678",
        "Content-Type": "application/json",
      },
      note: "Send Bearer abcdefgh12345678 with sk-ant-secretkey123456 and sk-live1234567890",
      dbUrl: "postgres://admin:supersecret@db.internal:5432/canopy",
      shareUrl: "https://smarttools.lol/tool#share=privatePayload",
      safeField: "visible",
      longString,
      longArray,
      deepObject,
      bytes: new Uint8Array([1, 2, 3, 4]),
      date: new Date("2026-12-03T07:00:00.000Z"),
      big: 42n,
      err: new Error("Rejected token=secret12345678"),
      circular,
    });

    const serialized = JSON.stringify(sanitized);
    for (const leaked of [
      "secretkeyvalue12345",
      "top-secret-value",
      "eyJhbGciOiJIUzI1NiJ9",
      "header-secret-12345678",
      "abcdefgh12345678",
      "secretkey123456",
      "live1234567890",
      "admin:supersecret",
      "privatePayload",
      "secret12345678",
    ]) {
      expect(serialized).not.toContain(leaked);
    }

    expect(sanitized.apiKey).toBe("[Filtered]");
    expect(sanitized.secret).toBe("[Filtered]");
    expect(sanitized.authorization).toBe("[Filtered]");
    expect(sanitized.headers).toBe("[Filtered]");
    expect(sanitized.safeField).toBe("visible");
    expect(sanitized.note).toContain("Bearer [Filtered]");
    expect(sanitized.note).toContain("sk-ant-[Filtered]");
    expect(sanitized.note).toContain("sk-[Filtered]");
    expect(sanitized.longString).toMatch(/^x{1200}… \[\+300 chars\]$/);
    expect(sanitized.longArray).toHaveLength(17);
    expect(sanitized.longArray[16]).toBe("[+6 more items]");
    expect(sanitized.deepObject).toEqual({ a: { b: { c: "[truncated]" } } });
    expect(sanitized.bytes).toBe("[binary 4 bytes]");
    expect(sanitized.date).toBe("2026-12-03T07:00:00.000Z");
    expect(sanitized.big).toBe("42");
    expect(sanitized.err).toEqual({ name: "Error", message: "Rejected token=[Filtered]" });
    expect(sanitized.circular.self).toBe("[circular]");
  });

  test("redacts JSON-encoded secrets inside fieldsJson/argsJson, compound keys, and truncated JSON while preserving token metrics", () => {
    const payload = sanitizeValue({
      fieldsJson: JSON.stringify({
        password: "super-secret",
        apiKey: "sk-123",
        token: "ghp_abc",
        name: "safe",
      }),
      argsJson: JSON.stringify({
        clientSecret: "cs-nested-999",
        city: "Austin",
      }),
      smtpPassword: "smtp-secret-value",
      webhookSecret: "whsec-secret-value",
      clientSecret: "client-secret-value",
      githubAccessToken: "gho-access-secret",
      inputTokens: 1200,
      outputTokens: 340,
      totalTokens: 1540,
    });

    const serialized = JSON.stringify(payload);
    for (const leaked of [
      "super-secret",
      "sk-123",
      "ghp_abc",
      "cs-nested-999",
      "smtp-secret-value",
      "whsec-secret-value",
      "client-secret-value",
      "gho-access-secret",
    ]) {
      expect(serialized).not.toContain(leaked);
    }

    expect(JSON.parse(payload.fieldsJson)).toEqual({
      password: "[Filtered]",
      apiKey: "[Filtered]",
      token: "[Filtered]",
      name: "safe",
    });
    expect(JSON.parse(payload.argsJson)).toEqual({
      clientSecret: "[Filtered]",
      city: "Austin",
    });
    expect(payload.smtpPassword).toBe("[Filtered]");
    expect(payload.webhookSecret).toBe("[Filtered]");
    expect(payload.clientSecret).toBe("[Filtered]");
    expect(payload.githubAccessToken).toBe("[Filtered]");
    expect(payload.inputTokens).toBe(1200);
    expect(payload.outputTokens).toBe(340);
    expect(payload.totalTokens).toBe(1540);

    // Truncated / invalid JSON strings still scrub embedded secret fields
    const truncated = sanitizeString('{"name":"safe","password":"truncated-secret-value');
    expect(truncated).not.toContain("truncated-secret-value");
    expect(truncated).toContain('"name":"safe"');
    expect(truncated).toContain('"password":"[Filtered]"');

    const malformed = sanitizeString('prefix {"apiKey":"raw-api-key-999","token":"raw-tok-888"');
    expect(malformed).not.toContain("raw-api-key-999");
    expect(malformed).not.toContain("raw-tok-888");
    expect(malformed).toContain('"apiKey":"[Filtered]"');
    expect(malformed).toContain('"token":"[Filtered]"');
  });
});

describe("humanizeActivityToolName", () => {
  test("converts ui_, admin_, mcp__, camelCase, and snake_case tool names into readable labels", () => {
    expect(humanizeActivityToolName("ui_setCustomToolFields")).toBe("Set custom tool fields");
    expect(humanizeActivityToolName("admin_list_agents")).toBe("List agents");
    expect(humanizeActivityToolName("ui_navigate")).toBe("Navigate");
    expect(humanizeActivityToolName("mcp__github__list_pull_requests")).toBe("List pull requests");
    expect(humanizeActivityToolName("listMCPServers")).toBe("List MCP servers");
  });
});

describe("summarizeActivityInput", () => {
  test("summarizes ui_navigate path, fields objects, and preferred keys without leaking [Filtered]", () => {
    expect(summarizeActivityInput("ui_navigate", { path: "/admin/agents/tools/new" })).toBe("/admin/agents/tools/new");
    expect(summarizeActivityInput("ui_setCustomToolFields", { fields: { name: "Weather API" } })).toBe("name");
    expect(
      summarizeActivityInput("ui_setCustomToolFields", {
        fields: { name: "Weather API", key: "weather_api", apiKey: "[Filtered]" },
      }),
    ).toBe("name, key");
    expect(
      summarizeActivityInput("ui_setCustomToolFields", {
        fields: { name: "A", key: "b", description: "c", method: "GET", secret: "[Filtered]" },
      }),
    ).toBe("4 fields");

    expect(summarizeActivityInput("listTools", { query: "invoice", limit: 20 })).toBe("invoice");
    expect(summarizeActivityInput("getBlogPost", { slug: "launch-notes" })).toBe("launch-notes");

    // Never leaks "[Filtered]" for preferred keys or single-key fallbacks
    expect(summarizeActivityInput("updateConnection", { name: "[Filtered]", id: "conn-42" })).toBe("conn-42");
    expect(summarizeActivityInput("updateConnection", { apiKey: "[Filtered]", secret: "[Filtered]" })).toBeUndefined();
    expect(summarizeActivityInput("updateConnection", { value: "[Filtered]" })).toBe("value");
    expect(summarizeActivityInput("listTools", null)).toBeUndefined();
    expect(summarizeActivityInput("listTools", ["a"])).toBeUndefined();
  });

  test("summarizes ui_setFields fieldsJson without leaking secret values and ui_unsetFields for discardAll or fields", () => {
    expect(
      summarizeActivityInput("ui_setFields", {
        fieldsJson: JSON.stringify({ name: "SerpAPI Search" }),
      }),
    ).toBe("name");

    const setWithSecret = summarizeActivityInput("ui_setFields", {
      fieldsJson: JSON.stringify({
        name: "SerpAPI Search",
        method: "GET",
        apiKey: "sk-proj-rawsecretvalue999",
        password: "super-secret-password",
      }),
    });
    expect(setWithSecret).toBe("name, method");
    expect(setWithSecret).not.toContain("sk-proj-rawsecretvalue999");
    expect(setWithSecret).not.toContain("super-secret-password");

    expect(
      summarizeActivityInput("ui_setFields", {
        fieldsJson: JSON.stringify({
          name: "A",
          key: "a",
          description: "desc",
          method: "POST",
          secret: "raw-secret-123",
        }),
      }),
    ).toBe("4 fields");

    // Sensitive-only or malformed fieldsJson returns undefined without leaking anything
    expect(
      summarizeActivityInput("ui_setFields", {
        fieldsJson: JSON.stringify({ apiKey: "sk-proj-never-leak", token: "tok-123456" }),
      }),
    ).toBeUndefined();
    expect(summarizeActivityInput("ui_setFields", { fieldsJson: "{not-json" })).toBeUndefined();
    expect(summarizeActivityInput("ui_setFields", { fieldsJson: '["a","b"]' })).toBeUndefined();

    // ui_unsetFields
    expect(summarizeActivityInput("ui_unsetFields", { discardAll: true })).toBe("discard all");
    expect(summarizeActivityInput("ui_unsetFields", { discardAll: true, fields: ["name"] })).toBe("discard all");
    expect(summarizeActivityInput("ui_unsetFields", { fields: ["name"] })).toBe("name");
    expect(summarizeActivityInput("ui_unsetFields", { fields: [" name ", "method", "apiKey", "   "] })).toBe(
      "name, method",
    );
    expect(
      summarizeActivityInput("ui_unsetFields", { fields: ["name", "key", "description", "method", "password"] }),
    ).toBe("4 fields");
    expect(summarizeActivityInput("ui_unsetFields", { fields: ["apiKey", "secret"] })).toBeUndefined();
  });

  test("summarizes universal execution tools safely without leaking argsJson, inputs, task, or image prompts", () => {
    // loadSkill
    expect(summarizeActivityInput("loadSkill", { keyOrId: "seo-checklist" })).toBe("seo-checklist");
    expect(summarizeActivityInput("loadSkill", { keyOrId: "[Filtered]" })).toBeUndefined();
    expect(summarizeActivityInput("loadSkill", {})).toBeUndefined();

    // runAgent
    const runAgentSummary = summarizeActivityInput("runAgent", {
      agentIdOrKey: "blog-writer",
      task: "Draft a secret launch post mentioning tok_never_leak_task",
    });
    expect(runAgentSummary).toBe("blog-writer");
    expect(runAgentSummary).not.toContain("tok_never_leak_task");
    expect(summarizeActivityInput("runAgent", { task: "tok_only_task" })).toBeUndefined();

    // runCustomTool: never leaks argsJson or inputs (even when toolIdOrKey is absent)
    const customToolSummary = summarizeActivityInput("runCustomTool", {
      toolIdOrKey: "cs_weather_lookup",
      argsJson: JSON.stringify({ city: "Austin", token: "sk-proj-fake-args-token-12345" }),
      inputs: [{ key: "apiKey", value: "tok_fake_input_secret_67890" }],
    });
    expect(customToolSummary).toBe("cs_weather_lookup");
    expect(customToolSummary).not.toContain("sk-proj-fake-args-token-12345");
    expect(customToolSummary).not.toContain("tok_fake_input_secret_67890");
    expect(customToolSummary).not.toContain("Austin");
    expect(
      summarizeActivityInput("runCustomTool", {
        argsJson: JSON.stringify({ secret: "sk-proj-never-fallback-leak" }),
        inputs: [{ key: "token", value: "tok_never_fallback_leak" }],
      }),
    ).toBeUndefined();

    // runMcpTool: combines serverIdOrName / toolName and never leaks argsJson
    const mcpSummary = summarizeActivityInput("runMcpTool", {
      serverIdOrName: "GitHub MCP",
      toolName: "list_pull_requests",
      argsJson: JSON.stringify({ repo: "canopy", token: "ghp_fake_mcp_secret_99999" }),
    });
    expect(mcpSummary).toBe("GitHub MCP / list_pull_requests");
    expect(mcpSummary).not.toContain("ghp_fake_mcp_secret_99999");
    expect(mcpSummary).not.toContain("canopy");
    expect(summarizeActivityInput("runMcpTool", { serverIdOrName: "GitHub MCP" })).toBe("GitHub MCP");
    expect(summarizeActivityInput("runMcpTool", { toolName: "list_pull_requests" })).toBe("list_pull_requests");
    expect(
      summarizeActivityInput("runMcpTool", {
        argsJson: JSON.stringify({ token: "ghp_never_fallback_mcp_secret" }),
      }),
    ).toBeUndefined();

    // generate_image: uses alt (or caption fallback) and never leaks raw prompt
    const imageWithAlt = summarizeActivityInput("generate_image", {
      prompt: "PRIVATE_PROMPT_BRIEF_XYZ123 ultra-detailed studio photograph",
      alt: "Minimal cedar desk in morning light",
      caption: "Studio workspace",
    });
    expect(imageWithAlt).toBe("Minimal cedar desk in morning light");
    expect(imageWithAlt).not.toContain("PRIVATE_PROMPT_BRIEF_XYZ123");

    const imageWithCaption = summarizeActivityInput("generate_image", {
      prompt: "PRIVATE_PROMPT_BRIEF_ABC456 neon skyline",
      alt: "   ",
      caption: "Evening skyline illustration",
    });
    expect(imageWithCaption).toBe("Evening skyline illustration");
    expect(imageWithCaption).not.toContain("PRIVATE_PROMPT_BRIEF_ABC456");

    expect(
      summarizeActivityInput("generate_image", {
        prompt: "PRIVATE_PROMPT_BRIEF_NEVER_SHOWN",
      }),
    ).toBeUndefined();
  });
});

describe("applyAssistantEventToActivity", () => {
  test("folds a multi-step reasoning, server tool, client tool, citation, and text stream in chronological order", () => {
    let steps = [];

    steps = applyAssistantEventToActivity(
      steps,
      { type: "reasoning-delta", text: "**Inspect tools**\nChecking" },
      1_000,
    );
    steps = applyAssistantEventToActivity(steps, { type: "reasoning-delta", text: " existing catalog." }, 1_150);

    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      kind: "thinking",
      status: "running",
      summary: "Inspect tools",
      text: "**Inspect tools**\nChecking existing catalog.",
    });

    // Server tool call closes open thinking block with durationMs
    steps = applyAssistantEventToActivity(
      steps,
      {
        type: "tool-call",
        id: "srv-1",
        name: "listTools",
        input: { query: "weather", apiKey: "sk-proj-secret123456" },
      },
      1_500,
    );

    expect(steps[0]).toMatchObject({ kind: "thinking", status: "completed", durationMs: 500 });
    expect(steps[1]).toMatchObject({
      kind: "tool",
      source: "server",
      toolCallId: "srv-1",
      toolName: "listTools",
      status: "running",
      input: { query: "weather", apiKey: "[Filtered]" },
    });

    // Server tool result completes the tool step with elapsed durationMs
    steps = applyAssistantEventToActivity(
      steps,
      {
        type: "tool-result",
        id: "srv-1",
        name: "listTools",
        output: { count: 1, authorization: "Bearer should-be-filtered-99" },
      },
      1_850,
    );

    expect(steps[1]).toMatchObject({
      kind: "tool",
      source: "server",
      toolCallId: "srv-1",
      status: "completed",
      durationMs: 350,
      output: { count: 1, authorization: "[Filtered]" },
    });

    // Second thinking block followed by a browser ui_* tool call
    steps = applyAssistantEventToActivity(
      steps,
      { type: "reasoning-delta", text: "**Open form**\nNavigating." },
      2_000,
    );
    steps = applyAssistantEventToActivity(
      steps,
      {
        type: "tool-call",
        id: "cli-1",
        name: "ui_navigate",
        input: { path: "/admin/agents/tools/new" },
      },
      2_250,
    );

    expect(steps[2]).toMatchObject({ kind: "thinking", status: "completed", summary: "Open form", durationMs: 250 });
    expect(steps[3]).toMatchObject({
      kind: "tool",
      source: "client",
      toolCallId: "cli-1",
      toolName: "ui_navigate",
      status: "running",
      input: { path: "/admin/agents/tools/new" },
    });

    // Citation added and deduplicated on repeat URL
    steps = applyAssistantEventToActivity(
      steps,
      { type: "citation", citation: { url: "https://docs.example.com/tools", title: "Custom Tools" } },
      2_300,
    );
    steps = applyAssistantEventToActivity(
      steps,
      { type: "citation", citation: { url: "https://docs.example.com/tools", title: "Duplicate" } },
      2_350,
    );

    // Trailing thinking block closed by text-delta
    steps = applyAssistantEventToActivity(steps, { type: "reasoning-delta", text: "Summarizing changes." }, 2_400);
    steps = applyAssistantEventToActivity(steps, { type: "text-delta", text: "I opened the new tool form." }, 2_700);

    expect(steps.map((step) => step.kind)).toEqual(["thinking", "tool", "thinking", "tool", "citation", "thinking"]);
    expect(steps[4]).toMatchObject({
      kind: "citation",
      url: "https://docs.example.com/tools",
      title: "Custom Tools",
    });
    expect(steps[5]).toMatchObject({ kind: "thinking", status: "completed", durationMs: 300 });
  });

  test("keeps activity step IDs unique past MAX_ACTIVITY_STEPS (80)", () => {
    let steps = [];
    for (let i = 0; i < 35; i += 1) {
      steps = applyAssistantEventToActivity(steps, { type: "reasoning-delta", text: `Thought ${i}` }, 1_000 + i * 10);
      steps = applyAssistantEventToActivity(steps, { type: "text-delta", text: `Reply ${i}` }, 1_005 + i * 10);
    }
    for (let i = 0; i < 30; i += 1) {
      steps = appendNoteStep(steps, `Intermediate note ${i}`, 2_000 + i * 10);
    }
    for (let i = 0; i < 30; i += 1) {
      steps = applyAssistantEventToActivity(
        steps,
        { type: "citation", citation: { url: `https://example.com/doc-${i}`, title: `Doc ${i}` } },
        3_000 + i * 10,
      );
    }

    expect(steps).toHaveLength(MAX_ACTIVITY_STEPS);
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
  });
});

describe("client-action and approval activity transitions", () => {
  test("applyClientActionPauseToActivity and applyClientActionResultsToActivity track durationMs and errors", () => {
    let steps = applyAssistantEventToActivity([], { type: "reasoning-delta", text: "Drafting fields" }, 1_000);
    steps = applyClientActionPauseToActivity(
      steps,
      [
        { toolCallId: "ui-1", toolName: "ui_navigate", input: { path: "/admin/agents/tools/new" } },
        { toolCallId: "ui-2", toolName: "ui_setCustomToolFields", input: { fields: { name: "Weather" } } },
      ],
      1_400,
    );

    expect(steps[0]).toMatchObject({ kind: "thinking", status: "completed", durationMs: 400 });
    expect(steps[1]).toMatchObject({ kind: "tool", source: "client", toolCallId: "ui-1", status: "running" });
    expect(steps[2]).toMatchObject({ kind: "tool", source: "client", toolCallId: "ui-2", status: "running" });

    steps = applyClientActionResultsToActivity(
      steps,
      [
        {
          toolCallId: "ui-1",
          toolName: "ui_navigate",
          output: { ok: true, path: "/admin/agents/tools/new" },
          durationMs: 84.6,
        },
        {
          toolCallId: "ui-2",
          toolName: "ui_setCustomToolFields",
          output: { ok: false, error: "Read-only form for apiKey=sk-secret123456" },
          isError: true,
          durationMs: 12.2,
        },
      ],
      1_600,
    );

    expect(steps[1]).toMatchObject({
      status: "completed",
      durationMs: 85,
      output: { ok: true, path: "/admin/agents/tools/new" },
    });
    expect(steps[1].isError).toBeUndefined();

    expect(steps[2]).toMatchObject({
      status: "failed",
      isError: true,
      durationMs: 12,
      output: { ok: false, error: "Read-only form for apiKey=[Filtered]" },
    });
  });

  test("applyApprovalPauseToActivity and applyApprovalDecisionToActivity handle approval and denial with reason", () => {
    const paused = applyApprovalPauseToActivity(
      [],
      [{ toolCallId: "ap-1", toolName: "setToolEnabled", input: { toolId: "json-formatter", enabled: false } }],
      10_000,
    );

    expect(paused).toHaveLength(2);
    expect(paused[0]).toMatchObject({
      kind: "tool",
      source: "server",
      toolCallId: "ap-1",
      status: "awaiting-approval",
    });
    expect(paused[1]).toMatchObject({
      kind: "approval",
      status: "awaiting-approval",
      toolNames: ["setToolEnabled"],
    });

    const approved = applyApprovalDecisionToActivity(
      paused,
      [{ toolCallId: "ap-1", toolName: "setToolEnabled" }],
      true,
      undefined,
      12_500,
    );
    expect(approved[0]).toMatchObject({ kind: "tool", toolCallId: "ap-1", status: "running" });
    expect(approved[1]).toMatchObject({ kind: "approval", status: "completed", durationMs: 2_500 });

    const denied = applyApprovalDecisionToActivity(
      paused,
      [{ toolCallId: "ap-1", toolName: "setToolEnabled" }],
      false,
      "Keep enabled; token=sensitive123456",
      11_200,
    );
    expect(denied[0]).toMatchObject({ kind: "tool", toolCallId: "ap-1", status: "denied", durationMs: 1_200 });
    expect(denied[1]).toMatchObject({
      kind: "approval",
      status: "denied",
      reason: "Keep enabled; token=[Filtered]",
      durationMs: 1_200,
    });
  });
});

describe("parseActivitySteps and fallbackActivityFromParts", () => {
  test("parseActivitySteps round-trips valid steps and ignores malformed entries", () => {
    const validSteps = [
      { id: "t-1", kind: "thinking", status: "completed", text: "Planning", summary: "Plan", durationMs: 120 },
      {
        id: "tool-1",
        kind: "tool",
        source: "client",
        toolCallId: "c-1",
        toolName: "ui_navigate",
        status: "completed",
        input: { path: "/admin/agents/tools/new" },
        output: { ok: true },
        durationMs: 40,
      },
      { id: "ap-1", kind: "approval", status: "denied", toolNames: ["setToolEnabled"], reason: "Not now" },
      { id: "st-1", kind: "stage", label: "Drafting", status: "completed", durationMs: 200 },
      { id: "n-1", kind: "note", text: "Opening custom tool editor." },
      { id: "cit-1", kind: "citation", url: "https://example.com/docs", title: "Docs" },
    ];

    const parsed = parseActivitySteps([
      ...validSteps,
      null,
      "bad-entry",
      [],
      { kind: "unknown", id: "x" },
      { kind: "tool", toolCallId: "missing-name" },
      { kind: "note", text: "   " },
      { kind: "citation", url: "" },
    ]);

    expect(parsed).toEqual(validSteps);
    expect(parseActivitySteps([])).toBeUndefined();
    expect(parseActivitySteps("not-an-array")).toBeUndefined();
    expect(parseActivitySteps([{ kind: "bogus" }])).toBeUndefined();
  });

  test("fallbackActivityFromParts reconstructs tool steps from legacy tool-call and tool-result parts", () => {
    const steps = fallbackActivityFromParts([
      { type: "text", text: "Checking tools" },
      { type: "tool-call", id: "tc-1", name: "listTools", input: { query: "pdf", apiKey: "sk-secret123456" } },
      { type: "tool-result", id: "tc-1", name: "listTools", output: { ok: true, total: 2 } },
      { type: "tool-call", id: "tc-2", name: "ui_setCustomToolFields", input: { fields: { name: "PDF" } } },
      { type: "tool-result", id: "tc-2", name: "ui_setCustomToolFields", output: { ok: false, error: "Locked" } },
      { type: "tool-result", id: "tc-3", name: "getRole", output: { id: "role-1" } },
    ]);

    expect(steps).toEqual([
      {
        id: "tool-tc-1",
        kind: "tool",
        source: "server",
        toolCallId: "tc-1",
        toolName: "listTools",
        status: "completed",
        input: { query: "pdf", apiKey: "[Filtered]" },
        output: { ok: true, total: 2 },
      },
      {
        id: "tool-tc-2",
        kind: "tool",
        source: "client",
        toolCallId: "tc-2",
        toolName: "ui_setCustomToolFields",
        status: "failed",
        isError: true,
        input: { fields: { name: "PDF" } },
        output: { ok: false, error: "Locked" },
      },
      {
        id: "tool-tc-3",
        kind: "tool",
        source: "server",
        toolCallId: "tc-3",
        toolName: "getRole",
        status: "completed",
        output: { id: "role-1" },
      },
    ]);
    expect(fallbackActivityFromParts(undefined)).toEqual([]);
  });
});

describe("summarizeActivityFlow", () => {
  test("produces accurate live headlines, completed summary, counts, duration, and error flags", () => {
    const liveClient = summarizeActivityFlow(
      [
        {
          id: "tool-1",
          kind: "tool",
          source: "client",
          toolCallId: "ui-1",
          toolName: "ui_setCustomToolFields",
          status: "running",
        },
      ],
      true,
    );
    expect(liveClient.headline).toBe("Updating screen · Set custom tool fields…");
    expect(liveClient.hasError).toBe(false);

    const liveServer = summarizeActivityFlow(
      [
        {
          id: "tool-2",
          kind: "tool",
          source: "server",
          toolCallId: "srv-1",
          toolName: "admin_list_agents",
          status: "running",
        },
      ],
      true,
    );
    expect(liveServer.headline).toBe("Running List agents…");
    expect(liveServer.hasError).toBe(false);

    const completedOk = summarizeActivityFlow(
      [
        { id: "th-1", kind: "thinking", status: "completed", text: "Plan", durationMs: 100 },
        {
          id: "tool-srv",
          kind: "tool",
          source: "server",
          toolCallId: "srv-1",
          toolName: "listTools",
          status: "completed",
          durationMs: 250,
        },
        {
          id: "tool-cli",
          kind: "tool",
          source: "client",
          toolCallId: "ui-1",
          toolName: "ui_navigate",
          status: "completed",
          durationMs: 50,
        },
      ],
      false,
    );
    expect(completedOk.headline).toBe("Used 1 tool · 1 screen action");
    expect(completedOk.hasError).toBe(false);
    expect(completedOk.totalDurationMs).toBe(400);
    expect(completedOk.counts).toMatchObject({ thinking: 1, serverTools: 1, clientActions: 1 });

    const completedWithError = summarizeActivityFlow(
      [
        {
          id: "tool-srv",
          kind: "tool",
          source: "server",
          toolCallId: "srv-1",
          toolName: "listTools",
          status: "completed",
          durationMs: 120,
        },
        {
          id: "tool-cli",
          kind: "tool",
          source: "client",
          toolCallId: "ui-1",
          toolName: "ui_setCustomToolFields",
          status: "failed",
          isError: true,
          durationMs: 30,
        },
      ],
      false,
    );
    expect(completedWithError.headline).toBe("Used 1 tool · 1 screen action");
    expect(completedWithError.hasError).toBe(true);
    expect(completedWithError.totalDurationMs).toBe(150);
  });

  test("computes wall-clock totalDurationMs across startedAt + durationMs and includes stage durations", () => {
    const longTurn = summarizeActivityFlow(
      [
        {
          id: "tool-1",
          kind: "tool",
          source: "client",
          toolCallId: "ui-1",
          toolName: "ui_getScreenState",
          status: "completed",
          startedAt: "2026-12-03T10:00:00.000Z",
          durationMs: 15,
        },
        {
          id: "tool-2",
          kind: "tool",
          source: "client",
          toolCallId: "ui-2",
          toolName: "ui_setFields",
          status: "completed",
          startedAt: "2026-12-03T10:00:12.000Z",
          durationMs: 25,
        },
      ],
      false,
    );

    // Summed tool time is 40ms, but wall-clock span is 12,025ms
    expect(longTurn.totalDurationMs).toBe(12_025);
    expect(longTurn.headline).toBe("Used 2 screen actions");

    // Stage durations are counted when wall-clock timestamps are absent or narrower
    const stagesOnly = summarizeActivityFlow(
      [
        { id: "stage-1", kind: "stage", label: "Plan", status: "completed", durationMs: 650 },
        { id: "stage-2", kind: "stage", label: "Draft", status: "completed", durationMs: 1_350 },
      ],
      false,
    );
    expect(stagesOnly.totalDurationMs).toBe(2_000);
    expect(stagesOnly.headline).toBe("2 steps");
    expect(stagesOnly.counts.stages).toBe(2);

    // Wall-clock span also accounts for stage startedAt + durationMs
    const stageWithWallClock = summarizeActivityFlow(
      [
        {
          id: "stage-1",
          kind: "stage",
          label: "Research",
          status: "completed",
          startedAt: "2026-12-03T10:00:00.000Z",
          durationMs: 3_000,
        },
        {
          id: "stage-2",
          kind: "stage",
          label: "Write",
          status: "completed",
          startedAt: "2026-12-03T10:00:04.500Z",
          durationMs: 2_500,
        },
      ],
      false,
    );
    expect(stageWithWallClock.totalDurationMs).toBe(7_000);
  });

  test("preserves and scrubs JSON strings at depth maxDepth - 1 instead of replacing them with [truncated]", () => {
    const scrubbed = sanitizeActivityValue({
      ok: true,
      resource: {
        http: {
          body: '{"query":"test","apiKey":"sk_live_secret_999"}',
        },
      },
    });
    expect(scrubbed.resource.http.body).toContain('"query":"test"');
    expect(scrubbed.resource.http.body).not.toContain("sk_live_secret_999");
    expect(scrubbed.resource.http.body).not.toBe('"[truncated]"');
  });
});

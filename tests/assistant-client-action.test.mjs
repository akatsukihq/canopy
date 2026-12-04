import assert from "node:assert/strict";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { test, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));

const dbTestState = vi.hoisted(() => ({
  transaction: null,
}));

vi.mock("../db/index.ts", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    db: {
      transaction: (...args) => {
        if (!dbTestState.transaction) throw new Error("Unexpected db.transaction call in test");
        return dbTestState.transaction(...args);
      },
    },
  };
});

const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};
const finish = (unified) => ({ type: "finish", finishReason: { unified, raw: unified }, usage });

/** Each call to the mock model answers with the next scripted step. */
function scriptedModel(steps) {
  const prompts = [];
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      prompts.push(prompt);
      const step = steps.shift();
      return { stream: simulateReadableStream({ chunks: [{ type: "stream-start", warnings: [] }, ...step] }) };
    },
  });
  return { model, prompts };
}

const toolCallStep = (...calls) => [
  ...calls.map(({ toolCallId, toolName, input }) => ({
    type: "tool-call",
    toolCallId,
    toolName,
    input: JSON.stringify(input),
  })),
  finish("tool-calls"),
];

const answer = (text) => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  finish("stop"),
];

async function runLoop(model, request) {
  const { sdkOptions, streamEvents, resultFromSteps } = await import("../lib/ai/providers/sdk.ts");
  const build = (next) => sdkOptions(next, { name: "test", model, webSearch: () => ({}), providerOptions: {} });
  const events = [];
  for await (const event of streamEvents(request, build, {
    handle: () => null,
    result: (steps, total) => resultFromSteps("test", steps, total, request, []),
  }))
    events.push(event);
  return events.find((event) => event.type === "completed").result;
}

const uiNavigateTool = {
  description: "Navigate to an admin route",
  inputSchema: z.object({ pathname: z.string() }),
};

const uiSetAgentFieldsTool = {
  description: "Update agent form fields in the browser",
  inputSchema: z.object({ name: z.string(), key: z.string().optional() }),
};

test("a client-only tool pauses the loop and resumes with the browser result to complete the turn", async () => {
  const baseRequest = {
    messages: [{ role: "user", content: "Open the new agent screen" }],
    tools: { ui_navigate: uiNavigateTool },
  };

  const first = scriptedModel([
    toolCallStep({ toolCallId: "call-nav-1", toolName: "ui_navigate", input: { pathname: "/admin/agents/new" } }),
  ]);
  const paused = await runLoop(first.model, baseRequest);

  assert.equal(paused.status, "failed");
  assert.equal(paused.error.code, "CLIENT_ACTION_REQUIRED");
  assert.deepEqual(paused.clientAction.calls, [
    { toolCallId: "call-nav-1", toolName: "ui_navigate", input: { pathname: "/admin/agents/new" } },
  ]);
  assert.ok(Array.isArray(paused.clientAction.messages) && paused.clientAction.messages.length > 0);

  const second = scriptedModel([answer("Opened the new agent form.")]);
  const resumed = await runLoop(second.model, {
    ...baseRequest,
    resume: {
      kind: "client-action",
      messages: paused.clientAction.messages,
      results: [
        {
          toolCallId: "call-nav-1",
          toolName: "ui_navigate",
          output: { ok: true, pathname: "/admin/agents/new" },
        },
      ],
    },
  });

  assert.equal(resumed.status, "completed");
  assert.equal(resumed.text, "Opened the new agent form.");
  const toolParts = second.prompts[0].flatMap((message) => (message.role === "tool" ? message.content : []));
  const navResult = toolParts.find((part) => part.type === "tool-result" && part.toolCallId === "call-nav-1");
  assert.ok(navResult);
  assert.equal(navResult.toolName, "ui_navigate");
  assert.equal(navResult.output.type, "text");
  assert.deepEqual(JSON.parse(navResult.output.value), { ok: true, pathname: "/admin/agents/new" });
});

test("chains multiple client-action rounds in order before completing the turn", async () => {
  const baseRequest = {
    messages: [{ role: "user", content: "Go to new agent and prefill Support Bot" }],
    tools: {
      ui_navigate: uiNavigateTool,
      ui_setAgentFields: uiSetAgentFieldsTool,
    },
  };

  const round1Model = scriptedModel([
    toolCallStep({ toolCallId: "call-1", toolName: "ui_navigate", input: { pathname: "/admin/agents/new" } }),
  ]);
  const round1 = await runLoop(round1Model.model, baseRequest);
  assert.equal(round1.status, "failed");
  assert.equal(round1.error.code, "CLIENT_ACTION_REQUIRED");
  assert.deepEqual(round1.clientAction.calls, [
    { toolCallId: "call-1", toolName: "ui_navigate", input: { pathname: "/admin/agents/new" } },
  ]);

  const round2Model = scriptedModel([
    toolCallStep({
      toolCallId: "call-2",
      toolName: "ui_setAgentFields",
      input: { name: "Support Bot", key: "support-bot" },
    }),
  ]);
  const round2 = await runLoop(round2Model.model, {
    ...baseRequest,
    resume: {
      kind: "client-action",
      messages: round1.clientAction.messages,
      results: [{ toolCallId: "call-1", toolName: "ui_navigate", output: { navigated: true } }],
    },
  });
  assert.equal(round2.status, "failed");
  assert.equal(round2.error.code, "CLIENT_ACTION_REQUIRED");
  assert.deepEqual(round2.clientAction.calls, [
    { toolCallId: "call-2", toolName: "ui_setAgentFields", input: { name: "Support Bot", key: "support-bot" } },
  ]);
  assert.ok(round2.clientAction.messages.length > round1.clientAction.messages.length);

  const round3Model = scriptedModel([answer("Navigated and prefilled Support Bot. Review and click Save.")]);
  const round3 = await runLoop(round3Model.model, {
    ...baseRequest,
    resume: {
      kind: "client-action",
      messages: round2.clientAction.messages,
      results: [{ toolCallId: "call-2", toolName: "ui_setAgentFields", output: { updatedFields: ["name", "key"] } }],
    },
  });

  assert.equal(round3.status, "completed");
  assert.equal(round3.text, "Navigated and prefilled Support Bot. Review and click Save.");

  const deliveredResults = round3Model.prompts[0].flatMap((message) =>
    message.role === "tool" ? message.content.filter((part) => part.type === "tool-result") : [],
  );
  assert.deepEqual(
    deliveredResults.map((part) => ({
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      output: JSON.parse(part.output.value),
    })),
    [
      { toolCallId: "call-1", toolName: "ui_navigate", output: { navigated: true } },
      { toolCallId: "call-2", toolName: "ui_setAgentFields", output: { updatedFields: ["name", "key"] } },
    ],
  );
});

test("mixed server and client step runs the server tool, pauses only for the client tool, and merges results into the trailing tool message", async () => {
  const serverExecuted = [];
  const baseRequest = {
    messages: [{ role: "user", content: "Load template defaults and fill the form" }],
    tools: {
      getAgentTemplate: {
        description: "Reads a default template on the server",
        inputSchema: z.object({ id: z.string() }),
        execute: async (input) => {
          serverExecuted.push(input);
          return { defaultName: "Ops Helper" };
        },
      },
      ui_setAgentFields: uiSetAgentFieldsTool,
    },
  };

  const first = scriptedModel([
    toolCallStep(
      { toolCallId: "srv-1", toolName: "getAgentTemplate", input: { id: "tpl-1" } },
      { toolCallId: "cli-1", toolName: "ui_setAgentFields", input: { name: "Ops Helper" } },
    ),
  ]);
  const paused = await runLoop(first.model, baseRequest);

  assert.deepEqual(serverExecuted, [{ id: "tpl-1" }]);
  assert.equal(paused.status, "failed");
  assert.equal(paused.error.code, "CLIENT_ACTION_REQUIRED");
  assert.deepEqual(paused.clientAction.calls, [
    { toolCallId: "cli-1", toolName: "ui_setAgentFields", input: { name: "Ops Helper" } },
  ]);

  const second = scriptedModel([answer("Loaded template and filled the form.")]);
  const resumed = await runLoop(second.model, {
    ...baseRequest,
    resume: {
      kind: "client-action",
      messages: paused.clientAction.messages,
      results: [{ toolCallId: "cli-1", toolName: "ui_setAgentFields", output: { ok: true, applied: ["name"] } }],
    },
  });

  assert.equal(resumed.status, "completed");
  assert.equal(resumed.text, "Loaded template and filled the form.");

  const prompt = second.prompts[0];
  for (let i = 1; i < prompt.length; i++) {
    assert.notEqual(
      prompt[i - 1].role === "tool" && prompt[i].role === "tool",
      true,
      "Prompt must not contain consecutive role: 'tool' messages",
    );
  }
  const toolMessages = prompt.filter((message) => message.role === "tool");
  assert.equal(toolMessages.length, 1);
  assert.deepEqual(
    toolMessages[0].content.map((part) => part.toolCallId),
    ["srv-1", "cli-1"],
  );
});

test("error tool results map to error-text and let the model recover gracefully", async () => {
  const baseRequest = {
    messages: [{ role: "user", content: "Set the agent name" }],
    tools: { ui_setAgentFields: uiSetAgentFieldsTool },
  };

  const first = scriptedModel([
    toolCallStep({ toolCallId: "call-err-1", toolName: "ui_setAgentFields", input: { name: "Ops", key: "ops" } }),
  ]);
  const paused = await runLoop(first.model, baseRequest);
  assert.equal(paused.error.code, "CLIENT_ACTION_REQUIRED");

  const stringErrorModel = scriptedModel([answer("The key field is read-only; I skipped updating it.")]);
  const recoveredFromString = await runLoop(stringErrorModel.model, {
    ...baseRequest,
    resume: {
      kind: "client-action",
      messages: paused.clientAction.messages,
      results: [
        {
          toolCallId: "call-err-1",
          toolName: "ui_setAgentFields",
          output: "Field 'key' is read-only.",
          isError: true,
        },
      ],
    },
  });

  assert.equal(recoveredFromString.status, "completed");
  assert.equal(recoveredFromString.text, "The key field is read-only; I skipped updating it.");
  const stringErrorPart = stringErrorModel.prompts[0]
    .flatMap((message) => (message.role === "tool" ? message.content : []))
    .find((part) => part.type === "tool-result");
  assert.deepEqual(stringErrorPart.output, { type: "error-text", value: "Field 'key' is read-only." });

  const objectErrorModel = scriptedModel([answer("Unable to update because the form is locked.")]);
  const recoveredFromObject = await runLoop(objectErrorModel.model, {
    ...baseRequest,
    resume: {
      kind: "client-action",
      messages: paused.clientAction.messages,
      results: [
        {
          toolCallId: "call-err-1",
          toolName: "ui_setAgentFields",
          output: { reason: "locked" },
          isError: true,
        },
      ],
    },
  });

  assert.equal(recoveredFromObject.status, "completed");
  const objectErrorPart = objectErrorModel.prompts[0]
    .flatMap((message) => (message.role === "tool" ? message.content : []))
    .find((part) => part.type === "tool-result");
  assert.deepEqual(objectErrorPart.output, { type: "error-text", value: JSON.stringify({ reason: "locked" }) });
});

test("mixing an approval-gated tool and a client-only tool in the same step fails cleanly with TOOL_FAILED", async () => {
  const executed = [];
  const request = {
    messages: [{ role: "user", content: "Delete agent and navigate away" }],
    tools: {
      deleteAgent: {
        description: "Deletes an agent",
        inputSchema: z.object({ id: z.string() }),
        needsApproval: true,
        execute: async (input) => {
          executed.push(input);
          return { deleted: true };
        },
      },
      ui_navigate: uiNavigateTool,
    },
  };

  const { model } = scriptedModel([
    toolCallStep(
      { toolCallId: "ap-1", toolName: "deleteAgent", input: { id: "agent-1" } },
      { toolCallId: "cli-1", toolName: "ui_navigate", input: { pathname: "/admin/agents" } },
    ),
  ]);
  const result = await runLoop(model, request);

  assert.equal(result.status, "failed");
  assert.equal(result.error.code, "TOOL_FAILED");
  assert.equal(result.approval, undefined);
  assert.equal(result.clientAction, undefined);
  assert.equal(executed.length, 0);
});

test("resuming a client-action loop with malformed saved messages fails with VALIDATION", async () => {
  const { model } = scriptedModel([answer("unused")]);
  await assert.rejects(
    runLoop(model, {
      messages: [{ role: "user", content: "Open agents" }],
      tools: { ui_navigate: uiNavigateTool },
      resume: {
        kind: "client-action",
        messages: [{ role: "nobody" }],
        results: [{ toolCallId: "call-1", toolName: "ui_navigate", output: { ok: true } }],
      },
    }),
    { code: "VALIDATION" },
  );

  await assert.rejects(
    runLoop(model, {
      messages: [{ role: "user", content: "Open agents" }],
      tools: { ui_navigate: uiNavigateTool },
      resume: {
        kind: "client-action",
        messages: [],
        results: [],
      },
    }),
    { code: "VALIDATION" },
  );
});

test("clientActionView returns browser-safe call data and strips private continuation metadata", async () => {
  const { clientActionView } = await import("../lib/assistant/threads.ts");

  const pending = clientActionView({
    runId: "run-private-top",
    paused: true,
    messages: [{ role: "assistant", content: "private-transcript" }],
    clientAction: {
      calls: [
        {
          toolCallId: "call-1",
          toolName: "ui_navigate",
          input: { pathname: "/admin/agents/new" },
          secretToken: "must-not-leak",
        },
      ],
      runId: "run-private-nested",
      paused: true,
      messages: [{ role: "tool", content: "private-tool-state" }],
    },
  });

  assert.deepEqual(pending, {
    calls: [{ toolCallId: "call-1", toolName: "ui_navigate", input: { pathname: "/admin/agents/new" } }],
  });
  assert.equal("completed" in pending, false);
  const serializedPending = JSON.stringify(pending);
  for (const forbidden of ["runId", "run-private", "paused", "private-", "must-not-leak", "messages"]) {
    assert.equal(serializedPending.includes(forbidden), false, `Unexpected leaked metadata: ${forbidden}`);
  }

  const completed = clientActionView({
    clientAction: {
      calls: [{ toolCallId: "call-2", toolName: "ui_setAgentFields", input: { name: "Alpha" } }],
      completed: true,
      runId: "run-private-completed",
      paused: false,
    },
  });

  assert.deepEqual(completed, {
    calls: [{ toolCallId: "call-2", toolName: "ui_setAgentFields", input: { name: "Alpha" } }],
    completed: true,
  });
  assert.equal(JSON.stringify(completed).includes("run-private-completed"), false);
  assert.equal(JSON.stringify(completed).includes("paused"), false);

  assert.equal(clientActionView({}), undefined);
  assert.equal(clientActionView({ clientAction: { calls: [] } }), undefined);
});

test("streamAssistantRun accepts tool-call, tool-result (with durationMs), and citation NDJSON events cleanly", async () => {
  const { streamAssistantRun } = await import("../lib/assistant/client.ts");
  const originalFetch = globalThis.fetch;
  const encode = (value) => new TextEncoder().encode(JSON.stringify(value) + "\n");
  const completedRun = { id: "run-stream-1", status: "completed" };
  let postedUrl;
  let postedBody;

  try {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encode({
            type: "tool-call",
            id: "srv-1",
            name: "listTools",
            source: "server",
            input: { query: "invoice" },
          }),
        );
        controller.enqueue(
          encode({
            type: "tool-result",
            id: "srv-1",
            name: "listTools",
            output: { total: 2 },
            durationMs: 145,
          }),
        );
        controller.enqueue(
          encode({
            type: "tool-call",
            id: "cli-1",
            name: "ui_navigate",
            source: "client",
            input: { path: "/admin/agents/tools/new" },
          }),
        );
        controller.enqueue(
          encode({
            type: "citation",
            citation: { url: "https://docs.example.com/custom-tools", title: "Custom Tools" },
          }),
        );
        controller.enqueue(encode({ type: "completed", run: completedRun }));
        controller.close();
      },
    });

    globalThis.fetch = async (url, options) => {
      postedUrl = url;
      postedBody = JSON.parse(options.body);
      return new Response(stream);
    };

    const events = [];
    const payload = {
      results: [
        {
          toolCallId: "cli-prev",
          toolName: "ui_navigate",
          output: { ok: true, path: "/admin/agents/tools/new" },
          durationMs: 62,
        },
      ],
      context: { pathname: "/admin/agents/tools/new" },
    };

    const result = await streamAssistantRun(
      "admin",
      payload,
      new AbortController().signal,
      (event) => events.push(event),
      "/runs/run-paused/client-action",
    );

    assert.equal(postedUrl, "/api/assistant/admin/runs/run-paused/client-action");
    assert.deepEqual(postedBody, payload);
    assert.deepEqual(result, completedRun);
    assert.deepEqual(
      events.map((event) => event.type),
      ["tool-call", "tool-result", "tool-call", "citation", "completed"],
    );
    assert.equal(events[1].durationMs, 145);
    assert.deepEqual(events[3].citation, {
      url: "https://docs.example.com/custom-tools",
      title: "Custom Tools",
    });

    // Rejects malformed tool and citation stream lines
    globalThis.fetch = async () => new Response(encode({ type: "tool-call", id: 123, name: "listTools" }));
    await assert.rejects(
      streamAssistantRun("admin", payload, new AbortController().signal, () => {}, "/runs/run-paused/client-action"),
      /Invalid tool update/,
    );

    globalThis.fetch = async () => new Response(encode({ type: "citation", citation: { title: "Missing URL" } }));
    await assert.rejects(
      streamAssistantRun("admin", payload, new AbortController().signal, () => {}, "/runs/run-paused/client-action"),
      /Invalid citation update/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("runView exposes parsed activity from continuation.activity and omits absent or malformed activity", async () => {
  const { createAssistantThreads } = await import("../lib/assistant/threads.ts");
  const { runView } = createAssistantThreads({
    key: "admin",
    defaultSettings: {},
    validateSettings: (v) => v,
    validateRequest: (v) => v,
    operation: () => ({
      executionMode: "conversational",
      threadType: "chat",
      includeHistory: true,
      structuredOutput: false,
    }),
    operationLabel: (op) => op,
    authorize: async () => {},
    authorizeConfiguration: async () => {},
    retryRequest: (orig) => orig,
    isArtifact: () => false,
    artifactDetail: () => ({}),
    buildRequest: async () => ({ messages: [] }),
    validateResult: () => ({ response: { text: "", proposals: [] } }),
  });

  const now = new Date("2026-12-03T07:00:00.000Z");
  const baseRow = {
    id: "run-act-1",
    threadId: "thread-1",
    resourceId: null,
    integrationKey: "admin",
    operation: "chat",
    executionMode: "conversational",
    status: "completed",
    provider: "openai",
    model: "gpt-5.4",
    request: { schemaVersion: 1, clientRequestId: "req-1", operation: "chat", message: "Create tool" },
    response: { text: "Drafted on screen.", citations: [], proposals: [] },
    inputMessageId: "msg-in-1",
    errorMessage: null,
    continuation: {
      assistantMessageId: "msg-out-1",
      clientAction: {
        calls: [{ toolCallId: "ui-1", toolName: "ui_navigate", input: { path: "/admin/agents/tools/new" } }],
        completed: true,
      },
      activity: [
        { id: "th-1", kind: "thinking", status: "completed", text: "Open creation form", durationMs: 90 },
        {
          id: "tool-ui-1",
          kind: "tool",
          source: "client",
          toolCallId: "ui-1",
          toolName: "ui_navigate",
          status: "completed",
          input: { path: "/admin/agents/tools/new" },
          output: { ok: true },
          durationMs: 42,
        },
        { kind: "malformed-entry" },
      ],
    },
    createdAt: now,
    updatedAt: now,
    completedAt: now,
  };

  const withActivity = runView(baseRow);
  assert.deepEqual(withActivity.activity, [
    {
      id: "th-1",
      kind: "thinking",
      status: "completed",
      text: "Open creation form",
      summary: undefined,
      startedAt: undefined,
      durationMs: 90,
    },
    {
      id: "tool-ui-1",
      kind: "tool",
      source: "client",
      toolCallId: "ui-1",
      toolName: "ui_navigate",
      status: "completed",
      input: { path: "/admin/agents/tools/new" },
      output: { ok: true },
      startedAt: undefined,
      durationMs: 42,
    },
  ]);
  assert.deepEqual(withActivity.clientAction, {
    calls: [{ toolCallId: "ui-1", toolName: "ui_navigate", input: { path: "/admin/agents/tools/new" } }],
    completed: true,
  });

  const withoutActivity = runView({ ...baseRow, continuation: {} });
  assert.equal("activity" in withoutActivity, false);

  const invalidActivityOnly = runView({ ...baseRow, continuation: { activity: [{ kind: "invalid" }] } });
  assert.equal("activity" in invalidActivityOnly, false);
});

test("erasedRunContinuation strips private continuation state while preserving operational cleanup metadata", async () => {
  const { erasedRunContinuation } = await import("../lib/assistant/threads.ts");

  const erased = erasedRunContinuation(
    {
      handles: ["resp-1", "resp-2"],
      retainUntil: "2027-01-01T00:00:00.000Z",
      cleared: false,
      contentExpired: false,
      providerDeleted: true,
      activity: [{ id: "th-1", kind: "thinking", status: "completed", text: "Private thought" }],
      paused: { messages: [{ role: "user", content: "Private prompt" }], providerMessages: [], proposals: [] },
      resume: { kind: "client-action", messages: [], results: [] },
      clientAction: { calls: [{ toolCallId: "ui-1", toolName: "ui_navigate", input: { path: "/admin" } }] },
      approval: { calls: [{ approvalId: "ap-1", toolCallId: "tc-1", toolName: "deleteRole", input: {} }] },
      submissionHash: "abc123",
      assistantMessageId: "msg-1",
    },
    { cleared: true },
  );

  assert.deepEqual(erased, {
    handles: ["resp-1", "resp-2"],
    retainUntil: "2027-01-01T00:00:00.000Z",
    cleared: true,
    contentExpired: false,
    providerDeleted: true,
  });
  for (const forbidden of ["activity", "paused", "resume", "clientAction", "approval", "submissionHash"]) {
    assert.equal(forbidden in erased, false, `Expected "${forbidden}" to be stripped`);
  }
});

test("respondToClientAction rejects oversized outputs with 400 VALIDATION and cancelRun cancels awaiting-client-action runs", async () => {
  const { createAssistantThreads } = await import("../lib/assistant/threads.ts");
  const { createAssistantRuns } = await import("../lib/assistant/runs.ts");

  const integration = {
    key: "admin",
    defaultSettings: {},
    validateSettings: (v) => v,
    validateRequest: (v) => v,
    operation: () => ({
      executionMode: "conversational",
      threadType: "chat",
      includeHistory: true,
      structuredOutput: false,
    }),
    operationLabel: (op) => op,
    authorize: async () => {},
    authorizeConfiguration: async () => {},
    retryRequest: (orig) => orig,
    isArtifact: () => false,
    artifactDetail: () => ({}),
    buildRequest: async () => ({ messages: [] }),
    validateResult: () => ({ response: { text: "", proposals: [] } }),
  };

  const storage = createAssistantThreads(integration);
  const runsApi = createAssistantRuns(integration, storage);
  const signal = new AbortController().signal;

  // Oversized single item (> 64 KiB) fails with 400 VALIDATION before touching DB
  await assert.rejects(
    runsApi.respondToClientAction(
      "user-1",
      "00000000-0000-4000-8000-000000000001",
      {
        results: [
          {
            toolCallId: "ui-big",
            toolName: "ui_getScreenState",
            output: { dump: "a".repeat(65 * 1024) },
          },
        ],
      },
      signal,
    ),
    (error) => error.code === "VALIDATION" && error.status === 400,
  );

  // Oversized combined results (> 128 KiB across multiple <64 KiB items) fails with 400 VALIDATION
  await assert.rejects(
    runsApi.respondToClientAction(
      "user-1",
      "00000000-0000-4000-8000-000000000001",
      {
        results: [
          { toolCallId: "ui-1", toolName: "ui_getScreenState", output: "a".repeat(50 * 1024) },
          { toolCallId: "ui-2", toolName: "ui_getScreenState", output: "b".repeat(50 * 1024) },
          { toolCallId: "ui-3", toolName: "ui_getScreenState", output: "c".repeat(40 * 1024) },
        ],
      },
      signal,
    ),
    (error) => error.code === "VALIDATION" && error.status === 400,
  );

  // cancelRun accepts awaiting-client-action, strips continuation.paused, and marks running tools failed
  const runId = "00000000-0000-4000-8000-000000000002";
  const now = new Date("2026-12-03T10:00:00.000Z");
  const pausedRow = {
    id: runId,
    threadId: null,
    resourceId: null,
    integrationKey: "admin",
    ownerId: "user-1",
    inputMessageId: null,
    clientRequestId: "req-cancel-1",
    operation: "chat",
    executionMode: "conversational",
    provider: "openai",
    model: "gpt-5.4",
    status: "awaiting-client-action",
    request: { schemaVersion: 1, clientRequestId: "req-cancel-1", operation: "chat", message: "Open tools" },
    response: { text: "", citations: [], proposals: [] },
    errorMessage: null,
    continuation: {
      assistantMessageId: "msg-out-1",
      paused: { messages: [{ role: "user", content: "secret-loop" }], providerMessages: [], proposals: [] },
      clientAction: {
        calls: [{ toolCallId: "ui-1", toolName: "ui_navigate", input: { path: "/admin/tools" } }],
      },
      activity: [
        {
          id: "tool-ui-1",
          kind: "tool",
          source: "client",
          toolCallId: "ui-1",
          toolName: "ui_navigate",
          status: "running",
          startedAt: now.toISOString(),
        },
      ],
    },
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };

  let currentRow = pausedRow;
  let capturedUpdate = null;
  const txMock = {
    select: () => ({
      from: () => ({
        where: () => {
          const promise = Promise.resolve([currentRow]);
          promise.for = () => Promise.resolve([currentRow]);
          return promise;
        },
      }),
    }),
    update: () => ({
      set: (patch) => {
        capturedUpdate = patch;
        return {
          where: () => ({
            returning: () => Promise.resolve([{ ...currentRow, ...patch }]),
          }),
        };
      },
    }),
  };

  dbTestState.transaction = async (callback) => callback(txMock);
  try {
    const cancelled = await runsApi.cancelRun("user-1", runId);
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.errorMessage, "Request cancelled.");
    assert.ok(capturedUpdate, "Expected db update for awaiting-client-action cancellation");
    assert.equal("paused" in capturedUpdate.continuation, false, "Should strip continuation.paused on cancel");
    assert.equal(capturedUpdate.continuation.activity[0].status, "failed");
    assert.equal(capturedUpdate.continuation.activity[0].isError, true);

    // Already completed runs remain untouched
    capturedUpdate = null;
    currentRow = { ...pausedRow, status: "completed", completedAt: now };
    const unchanged = await runsApi.cancelRun("user-1", runId);
    assert.equal(unchanged.status, "completed");
    assert.equal(capturedUpdate, null);
  } finally {
    dbTestState.transaction = null;
  }
});

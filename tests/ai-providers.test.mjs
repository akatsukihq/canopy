import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));

import { AIClient } from "@/lib/ai/client.ts";
import { AIError } from "@/lib/ai/errors.ts";
import { AI_PROVIDERS, effortLevels, listModelEntries, listModels, pickerModels } from "@/lib/ai/models.ts";
import { cloudflareAIBaseUrl, normalizeCloudflareRequestBody } from "@/lib/ai/providers/cloudflare.ts";
import { sizeToAspectRatio } from "@/lib/ai/providers/gemini.ts";
import { resultFromSteps, sdkOptions, streamEvents } from "@/lib/ai/providers/sdk.ts";

const KEY = "sk-secret-fixture-key";
const ENV = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "GEMINI_IMAGE_MODEL",
  "CLOUDFLARE_AI_ACCOUNT_ID",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_AI_API_TOKEN",
  "CLOUDFLARE_AI_MODEL",
  "CLOUDFLARE_AI_GATEWAY_ID",
  "CLOUDFLARE_AI_GATEWAY_TOKEN",
];
const saved = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let calls;

function mockFetch(responder) {
  calls = [];
  vi.stubGlobal("fetch", async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return responder(String(url), options);
  });
}

beforeEach(() => {
  for (const name of ENV) delete process.env[name];
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ENV)
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
});

test("exports the supported providers", () => {
  expect(AI_PROVIDERS).toEqual(["openai", "anthropic", "gemini", "cloudflare", "compatible"]);
});

test("OpenAI model list keeps chat models only, sorted and deduplicated", async () => {
  const ids = [
    "gpt-5.6-terra",
    "o3-mini",
    "chatgpt-4o-latest",
    "gpt-4o-audio-preview",
    "gpt-4o-realtime-preview",
    "gpt-4o-transcribe",
    "gpt-4o-mini-tts",
    "gpt-image-1",
    "text-embedding-3-small",
    "omni-moderation-latest",
    "gpt-4o-search-preview",
    "dall-e-3",
    "whisper-1",
    "o1",
    "o4-mini",
    "o1",
  ];
  mockFetch(() => json({ data: ids.map((id) => ({ id })) }));
  expect(await listModels("openai", KEY)).toEqual(["chatgpt-4o-latest", "gpt-5.6-terra", "o1", "o3-mini", "o4-mini"]);
  expect(calls[0].url).toBe("https://api.openai.com/v1/models");
  expect(calls[0].options.headers.authorization).toBe(`Bearer ${KEY}`);
});

test("Anthropic model list follows pagination", async () => {
  mockFetch((url) =>
    new URL(url).searchParams.get("after_id") === "claude-b"
      ? json({ data: [{ id: "claude-a" }, { id: "claude-c" }], has_more: false, last_id: "claude-c" })
      : json({ data: [{ id: "claude-b" }], has_more: true, last_id: "claude-b" }),
  );
  expect(await listModels("anthropic", KEY)).toEqual(["claude-a", "claude-b", "claude-c"]);
  expect(calls).toHaveLength(2);
  expect(calls[0].options.headers).toMatchObject({ "x-api-key": KEY, "anthropic-version": "2023-06-01" });
});

test("a rejected key maps to a configuration error without leaking the key or body", async () => {
  for (const status of [401, 403]) {
    mockFetch(() => json({ error: { message: `Incorrect API key provided: ${KEY}` } }, status));
    const error = await listModels("openai", KEY).catch((failure) => failure);
    expect(error).toBeInstanceOf(AIError);
    expect(error).toMatchObject({ code: "CONFIGURATION", status: 400, message: "The API key was rejected." });
    expect(JSON.stringify({ message: error.message, cause: String(error.cause) })).not.toContain(KEY);
  }
});

test("other upstream failures never expose the key or body", async () => {
  mockFetch(() => new Response(`server exploded for ${KEY}`, { status: 500 }));
  const failed = await listModels("anthropic", KEY).catch((failure) => failure);
  expect(failed).toMatchObject({ code: "PROVIDER", status: 502 });
  expect(failed.message).not.toContain(KEY);

  mockFetch(() => Promise.reject(new TypeError(`connect failed ${KEY}`)));
  const unreachable = await listModels("openai", KEY).catch((failure) => failure);
  expect(unreachable).toMatchObject({ code: "PROVIDER" });
  expect(unreachable.message).not.toContain(KEY);
});

test("an explicit API key configures each keyed provider without env", () => {
  for (const provider of ["openai", "anthropic", "gemini"]) {
    expect(new AIClient(provider).getCapabilities().configured).toBe(false);
    expect(new AIClient(provider, { apiKey: KEY }).getCapabilities()).toMatchObject({ provider, configured: true });
  }
  expect(new AIClient("anthropic").model).toBe("claude-sonnet-5-5");
  expect(new AIClient("gemini").model).toBe("gemini-4-neon");
  expect(new AIClient("gemini", { apiKey: KEY }).getCapabilities()).toMatchObject({
    provider: "gemini",
    configured: true,
    images: true,
    structuredOutput: true,
    webSearch: true,
    tools: true,
    imageGeneration: true,
  });
  process.env.ANTHROPIC_API_KEY = "env-key";
  process.env.GEMINI_API_KEY = "env-gemini-key";
  expect(new AIClient("anthropic").getCapabilities().configured).toBe(true);
  expect(new AIClient("gemini").getCapabilities().configured).toBe(true);
});

test("unknown providers are rejected", () => {
  expect(() => new AIClient("cohere")).toThrow(AIError);
  expect(() => new AIClient("__proto__")).toThrow("This AI provider is not supported.");
});

test("Anthropic generate uses the supplied key and model", async () => {
  mockFetch(() =>
    json({
      id: "msg_fixture",
      type: "message",
      role: "assistant",
      model: "claude-test",
      content: [{ type: "text", text: "Hello from Claude" }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 2, output_tokens: 3 },
    }),
  );
  const result = await new AIClient("anthropic", { apiKey: KEY, model: "claude-test" }).generate({
    messages: [
      { role: "system", content: "Be brief." },
      { role: "user", content: "Hi" },
    ],
  });
  expect(result).toMatchObject({
    id: "msg_fixture",
    provider: "anthropic",
    status: "completed",
    text: "Hello from Claude",
    usage: { inputTokens: 2, outputTokens: 3 },
  });
  expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
  const headers = new Headers(calls[0].options.headers);
  expect(headers.get("x-api-key")).toBe(KEY);
  expect(JSON.parse(calls[0].options.body)).toMatchObject({ model: "claude-test" });
});

test("OpenAI-compatible model list uses the base URL and sends a key only when given", async () => {
  mockFetch(() => json({ data: [{ id: "llama-3" }, { id: "qwen" }, { id: "llama-3" }] }));
  expect(await listModels("compatible", "", undefined, "http://localhost:11434/v1/")).toEqual(["llama-3", "qwen"]);
  expect(calls[0].url).toBe("http://localhost:11434/v1/models");
  expect(calls[0].options.headers).toEqual({});
  await listModels("compatible", KEY, undefined, "https://openrouter.ai/api/v1");
  expect(calls[1].options.headers).toEqual({ authorization: `Bearer ${KEY}` });
  await expect(listModels("compatible", KEY)).rejects.toBeInstanceOf(AIError);
});

test("OpenAI-compatible is configured by base URL and model, not by key", () => {
  const ready = new AIClient("compatible", { baseUrl: "http://localhost:11434/v1", model: "llama-3", apiKey: "" });
  expect(ready.getCapabilities()).toMatchObject({ configured: true, webSearch: false, images: false });
  expect(new AIClient("compatible", { baseUrl: "", model: "llama-3" }).getCapabilities().configured).toBe(false);
});

test("OpenAI-compatible generate posts chat completions to the base URL", async () => {
  mockFetch(() =>
    json({
      id: "chatcmpl-1",
      object: "chat.completion",
      created: 1,
      model: "llama-3",
      choices: [{ index: 0, message: { role: "assistant", content: "Hi" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
  );
  const client = new AIClient("compatible", { baseUrl: "http://localhost:11434/v1", model: "llama-3" });
  const result = await client.generate({ messages: [{ role: "user", content: "Hello" }] });
  expect(result.text).toBe("Hi");
  expect(calls[0].url).toBe("http://localhost:11434/v1/chat/completions");
  expect(JSON.parse(calls[0].options.body).model).toBe("llama-3");
});

test("Cloudflare Workers AI model list queries the native Text Generation search endpoint and validates account ID", async () => {
  mockFetch(() =>
    json({
      success: true,
      result: [
        { name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
        { name: "@cf/qwen/qwen2.5-coder-32b-instruct" },
        { name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
      ],
      result_info: { page: 1, per_page: 100, total_count: 3 },
    }),
  );
  expect(await listModels("cloudflare", KEY, undefined, undefined, "acc123")).toEqual([
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "@cf/qwen/qwen2.5-coder-32b-instruct",
  ]);
  expect(calls[0].url).toBe(
    "https://api.cloudflare.com/client/v4/accounts/acc123/ai/models/search?task=Text+Generation&per_page=100&page=1",
  );
  expect(calls[0].options.headers).toEqual({ authorization: `Bearer ${KEY}` });
  await expect(listModels("cloudflare", KEY)).rejects.toBeInstanceOf(AIError);
  await expect(listModels("cloudflare", KEY, undefined, undefined, "bad/id")).rejects.toBeInstanceOf(AIError);
  await expect(listModels("cloudflare", "", undefined, undefined, "acc123")).rejects.toBeInstanceOf(AIError);
});

test("Cloudflare Workers AI requires account ID, API token, and model, and generates via /ai/v1/chat/completions", async () => {
  const ready = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  });
  expect(ready.getCapabilities()).toMatchObject({
    provider: "cloudflare",
    configured: true,
    tools: true,
    structuredOutput: true,
    webSearch: false,
    images: false,
  });
  expect(
    new AIClient("cloudflare", {
      accountId: "",
      apiKey: KEY,
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    }).getCapabilities().configured,
  ).toBe(false);
  expect(
    new AIClient("cloudflare", {
      accountId: "acc123",
      apiKey: "",
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    }).getCapabilities().configured,
  ).toBe(false);

  mockFetch(() =>
    json({
      id: "chatcmpl-cf-1",
      object: "chat.completion",
      created: 1,
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      choices: [{ index: 0, message: { role: "assistant", content: "Hello from Workers AI" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 },
    }),
  );
  const result = await ready.generate({ messages: [{ role: "user", content: "Hi" }] });
  expect(result.text).toBe("Hello from Workers AI");
  expect(calls[0].url).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions");
  const headers = new Headers(calls[0].options.headers);
  expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
  expect(headers.get("cf-aig-authorization")).toBeNull();
  expect(JSON.parse(calls[0].options.body).model).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
});

test("Cloudflare AI Gateway base URL and routing send cf-aig-authorization only when gateway is active and reject malformed IDs", async () => {
  expect(cloudflareAIBaseUrl("acc123")).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1");
  expect(cloudflareAIBaseUrl("acc123", "")).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1");
  expect(cloudflareAIBaseUrl("acc123", "  ")).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1");
  expect(cloudflareAIBaseUrl("acc123", "canopy_prod-1")).toBe(
    "https://gateway.ai.cloudflare.com/v1/acc123/canopy_prod-1/workers-ai/v1",
  );
  // Malformed gateway IDs never interpolate into the AI Gateway URL.
  expect(cloudflareAIBaseUrl("acc123", "../evil")).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1");
  expect(cloudflareAIBaseUrl("acc123", "a".repeat(65))).toBe(
    "https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1",
  );

  const okChat = () =>
    json({
      id: "chatcmpl-cf-gw",
      object: "chat.completion",
      created: 1,
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      choices: [{ index: 0, message: { role: "assistant", content: "Via gateway" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
    });

  // 1. Gateway ID + Gateway Token: routes through AI Gateway and includes cf-aig-authorization.
  mockFetch(okChat);
  const authenticated = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    gatewayId: "my-gw_01",
    gatewayToken: "gw-secret-token",
  });
  const resAuth = await authenticated.generate({ messages: [{ role: "user", content: "Hi" }] });
  expect(resAuth.text).toBe("Via gateway");
  expect(calls[0].url).toBe("https://gateway.ai.cloudflare.com/v1/acc123/my-gw_01/workers-ai/v1/chat/completions");
  const authHeaders = new Headers(calls[0].options.headers);
  expect(authHeaders.get("authorization")).toBe(`Bearer ${KEY}`);
  expect(authHeaders.get("cf-aig-authorization")).toBe("Bearer gw-secret-token");

  // 2. Gateway ID without token: routes through AI Gateway without cf-aig-authorization.
  mockFetch(okChat);
  const unauthenticated = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    gatewayId: "my-gw_01",
  });
  await unauthenticated.generate({ messages: [{ role: "user", content: "Hi" }] });
  expect(calls[0].url).toBe("https://gateway.ai.cloudflare.com/v1/acc123/my-gw_01/workers-ai/v1/chat/completions");
  expect(new Headers(calls[0].options.headers).get("cf-aig-authorization")).toBeNull();

  // 3. Gateway token without gateway ID: routes directly to api.cloudflare.com and NEVER sends cf-aig-authorization.
  mockFetch(okChat);
  const directWithDanglingToken = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    gatewayId: "",
    gatewayToken: "gw-secret-token",
  });
  await directWithDanglingToken.generate({ messages: [{ role: "user", content: "Hi" }] });
  expect(calls[0].url).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions");
  expect(new Headers(calls[0].options.headers).get("cf-aig-authorization")).toBeNull();

  // 4. Env fallback + explicit empty string overriding env.
  process.env.CLOUDFLARE_AI_GATEWAY_ID = "env-gw";
  process.env.CLOUDFLARE_AI_GATEWAY_TOKEN = "env-gw-token";
  mockFetch(okChat);
  await new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  }).generate({ messages: [{ role: "user", content: "Hi" }] });
  expect(calls[0].url).toBe("https://gateway.ai.cloudflare.com/v1/acc123/env-gw/workers-ai/v1/chat/completions");
  expect(new Headers(calls[0].options.headers).get("cf-aig-authorization")).toBe("Bearer env-gw-token");

  mockFetch(okChat);
  await new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    gatewayId: "",
    gatewayToken: "",
  }).generate({ messages: [{ role: "user", content: "Hi" }] });
  expect(calls[0].url).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions");
  expect(new Headers(calls[0].options.headers).get("cf-aig-authorization")).toBeNull();

  // 5. Malformed gateway IDs fail cleanly with VALIDATION before any network request.
  for (const badId of ["../evil", "a/b", "gw?x=1", "gw#frag", "my gw", "a".repeat(65)]) {
    mockFetch(okChat);
    const badClient = new AIClient("cloudflare", {
      accountId: "acc123",
      apiKey: KEY,
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      gatewayId: badId,
    });
    const error = await badClient.generate({ messages: [{ role: "user", content: "Hi" }] }).catch((err) => err);
    expect(error).toBeInstanceOf(AIError);
    expect(error).toMatchObject({ code: "VALIDATION", status: 400 });
    expect(calls).toHaveLength(0);
  }
});

test("Cloudflare Workers AI multi-step generate normalizes tool schemas, object/double-encoded arguments, assistant content, and tool names", async () => {
  const client = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  });
  let executedInput = null;
  mockFetch(() => {
    if (calls.length === 1) {
      // Workers AI may omit `type: "function"` and return object arguments on non-streaming tool calls.
      return json({
        id: "chatcmpl-cf-step-1",
        object: "chat.completion",
        created: 1,
        model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "call_cf_1", function: { name: "searchAdmin", arguments: { query: "blog" } } }],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
      });
    }
    return json({
      id: "chatcmpl-cf-step-2",
      object: "chat.completion",
      created: 2,
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Found 2 blog posts." },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
    });
  });

  const result = await client.generate({
    messages: [
      { role: "system", content: "Be concise." },
      {
        role: "user",
        content: [
          { type: "text", text: "Search admin" },
          { type: "text", text: "for blog posts." },
        ],
      },
    ],
    tools: {
      searchAdmin: {
        description: "Search admin records",
        inputSchema: z.object({ query: z.string().min(1) }).strict(),
        execute: async (input) => {
          executedInput = input;
          return { ok: true, count: 2 };
        },
      },
    },
  });

  expect(executedInput).toEqual({ query: "blog" });
  expect(result.status).toBe("completed");
  expect(result.text).toBe("Found 2 blog posts.");
  expect(result.toolCalls).toEqual([
    { id: "call_cf_1", name: "searchAdmin", input: { query: "blog" }, output: { ok: true, count: 2 } },
  ]);
  expect(result.usage).toEqual({ inputTokens: 30, outputTokens: 14, totalTokens: 44 });

  // Step 1 request: $schema stripped from tool parameters, multi-part user text flattened to string.
  const step1Body = JSON.parse(calls[0].options.body);
  expect(step1Body.messages[1]).toEqual({ role: "user", content: "Search admin\nfor blog posts." });
  expect(step1Body.tools[0].function.parameters.$schema).toBeUndefined();
  expect(step1Body.tools[0].function.strict).toBeUndefined();

  // Step 2 request: replayed assistant message uses content: "" (never null) and tool message includes name.
  const step2Body = JSON.parse(calls[1].options.body);
  const assistantTurn = step2Body.messages.find((m) => m.role === "assistant");
  const toolTurn = step2Body.messages.find((m) => m.role === "tool");
  expect(assistantTurn.content).toBe("");
  expect(assistantTurn.tool_calls[0]).toMatchObject({
    id: "call_cf_1",
    type: "function",
    function: { name: "searchAdmin", arguments: '{"query":"blog"}' },
  });
  expect(toolTurn).toEqual({
    role: "tool",
    tool_call_id: "call_cf_1",
    name: "searchAdmin",
    content: '{"ok":true,"count":2}',
  });
});

test("Cloudflare Workers AI multi-step stream handles tool-call sentinels, missing IDs, numeric tokens, and native usage tails", async () => {
  const client = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  });
  mockFetch(() => {
    if (calls.length === 1) {
      const sse = [
        // Initial tool-call chunk without id or type
        {
          id: "chatcmpl-stream-1",
          object: "chat.completion.chunk",
          created: 1,
          model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          choices: [
            {
              index: 0,
              delta: {
                role: "assistant",
                tool_calls: [{ index: 0, function: { name: "lookupCount", arguments: "" } }],
              },
              finish_reason: null,
            },
          ],
        },
        // Indexed continuation delta with empty arguments (must NOT terminate the call early)
        {
          id: "chatcmpl-stream-1",
          object: "chat.completion.chunk",
          created: 1,
          model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index: 0, id: null, function: { arguments: "" } }] },
              finish_reason: null,
            },
          ],
        },
        // Actual argument fragments
        {
          id: "chatcmpl-stream-1",
          object: "chat.completion.chunk",
          created: 1,
          model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index: 0, id: null, function: { arguments: '{"scope":' } }] },
              finish_reason: null,
            },
          ],
        },
        {
          id: "chatcmpl-stream-1",
          object: "chat.completion.chunk",
          created: 1,
          model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index: 0, id: null, function: { arguments: '"tools"}' } }] },
              finish_reason: null,
            },
          ],
        },
        // Workers AI null-finalization sentinel without `index`
        {
          id: "chatcmpl-stream-1",
          object: "chat.completion.chunk",
          created: 1,
          model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ id: null, type: null, function: { name: null, arguments: "" } }] },
              finish_reason: "tool_calls",
            },
          ],
        },
        // Native Workers AI cumulative usage tail without `choices`
        { response: "", usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } },
      ]
        .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
        .join("")
        .concat("data: [DONE]\n\n");
      return new Response(sse, { headers: { "content-type": "text/event-stream" } });
    }

    const sse = [
      {
        id: "chatcmpl-stream-2",
        object: "chat.completion.chunk",
        created: 2,
        model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        choices: [{ index: 0, delta: { role: "assistant", content: "Count is " }, finish_reason: null }],
      },
      // Workers AI numeric-token quirk (cloudflare/ai#651): delta.content arrives as JSON number 6
      {
        id: "chatcmpl-stream-2",
        object: "chat.completion.chunk",
        created: 2,
        model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        choices: [{ index: 0, delta: { content: 6 }, finish_reason: null }],
      },
      {
        id: "chatcmpl-stream-2",
        object: "chat.completion.chunk",
        created: 2,
        model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        choices: [{ index: 0, delta: { content: "." }, finish_reason: "stop" }],
      },
      { response: "", usage: { prompt_tokens: 18, completion_tokens: 5, total_tokens: 23 } },
    ]
      .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
      .join("")
      .concat("data: [DONE]\n\n");
    return new Response(sse, { headers: { "content-type": "text/event-stream" } });
  });

  const events = [];
  for await (const event of client.stream({
    messages: [{ role: "user", content: "How many tools?" }],
    tools: {
      lookupCount: {
        description: "Count items by scope",
        inputSchema: z.object({ scope: z.string() }).strict(),
        execute: async ({ scope }) => ({ scope, count: 6 }),
      },
    },
  })) {
    events.push(event);
  }

  expect(events[0]).toEqual({
    type: "response",
    response: {
      id: "chatcmpl-stream-1",
      provider: "cloudflare",
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      status: "running",
    },
  });
  expect(events.find((e) => e.type === "tool-call")?.call).toMatchObject({
    name: "lookupCount",
    input: { scope: "tools" },
  });
  expect(events.find((e) => e.type === "tool-result")?.call).toMatchObject({
    name: "lookupCount",
    output: { scope: "tools", count: 6 },
  });
  expect(
    events
      .filter((e) => e.type === "text-delta")
      .map((e) => e.text)
      .join(""),
  ).toBe("Count is 6.");
  expect(events.at(-1)).toMatchObject({
    type: "completed",
    result: {
      status: "completed",
      text: "Count is 6.",
      usage: { inputTokens: 30, outputTokens: 9, totalTokens: 39 },
    },
  });

  // Step 2 replayed assistant turn must have empty-string content (not null) and named tool result.
  const step2Body = JSON.parse(calls[1].options.body);
  expect(step2Body.messages[1].content).toBe("");
  expect(step2Body.messages[2]).toMatchObject({ role: "tool", name: "lookupCount" });
});

test("Cloudflare Workers AI strips strict/meta schema fields and applies model-specific tool quirks", async () => {
  // Structured output strips OpenAI-only strict flag and $schema
  mockFetch(() =>
    json({
      id: "chatcmpl-cf-struct",
      object: "chat.completion",
      created: 1,
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      choices: [{ index: 0, message: { role: "assistant", content: '{"summary":"Ready"}' }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
    }),
  );
  const llama = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  });
  const structured = await llama.generate({
    messages: [{ role: "user", content: "Summarize" }],
    schema: z.object({ summary: z.string() }),
  });
  expect(structured.output).toEqual({ summary: "Ready" });
  const structBody = JSON.parse(calls[0].options.body);
  expect(structBody.response_format.json_schema.strict).toBeUndefined();
  expect(structBody.response_format.json_schema.schema.$schema).toBeUndefined();

  // Granite strips title/additionalProperties and unwraps double-encoded JSON arguments
  mockFetch(() =>
    json({
      id: "chatcmpl-granite",
      object: "chat.completion",
      created: 1,
      model: "@cf/ibm-granite/granite-4.0-h-micro",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id: "call_g1",
                type: "function",
                function: { name: "lookupOrder", arguments: JSON.stringify('{"orderId":"A100"}') },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
    }),
  );
  const granite = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/ibm-granite/granite-4.0-h-micro",
  });
  const graniteRes = await granite.generate({
    messages: [{ role: "user", content: "Look up A100" }],
    tools: {
      lookupOrder: {
        description: "Look up an order",
        inputSchema: z.object({ orderId: z.string() }).strict(),
      },
    },
  });
  expect(graniteRes.clientAction?.calls).toEqual([
    { toolCallId: "call_g1", toolName: "lookupOrder", input: { orderId: "A100" } },
  ]);
  const graniteBody = JSON.parse(calls[0].options.body);
  expect(graniteBody.tools[0].function.parameters.additionalProperties).toBeUndefined();
  expect(graniteBody.tools[0].function.parameters.title).toBeUndefined();

  // Mistral: 9-char alphanumeric tool_call_id rewriting + assistant turn between tool and user
  const mistralBody = normalizeCloudflareRequestBody(
    {
      model: "@cf/mistralai/mistral-small-3.1-24b-instruct",
      messages: [
        { role: "user", content: "Check order" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call_long_id_1", type: "function", function: { name: "lookupOrder", arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: "call_long_id_1", content: '{"ok":true}' },
        { role: "user", content: "Thanks, check another" },
      ],
    },
    "@cf/mistralai/mistral-small-3.1-24b-instruct",
  );
  const rewrittenId = mistralBody.messages[1].tool_calls[0].id;
  expect(rewrittenId).toMatch(/^[0-9A-Za-z]{9}$/);
  expect(mistralBody.messages[2].tool_call_id).toBe(rewrittenId);
  expect(mistralBody.messages[2].name).toBe("lookupOrder");
  expect(mistralBody.messages[3]).toEqual({ role: "assistant", content: "" });
  expect(mistralBody.messages[4]).toEqual({ role: "user", content: "Thanks, check another" });

  // GLM-4.7-Flash: rewrites tool_choice: "required" to named function (1 tool) or drops it (>1 tools)
  const glmSingle = normalizeCloudflareRequestBody(
    {
      model: "@cf/zai-org/glm-4.7-flash",
      tool_choice: "required",
      tools: [{ type: "function", function: { name: "onlyTool", parameters: { type: "object", properties: {} } } }],
    },
    "@cf/zai-org/glm-4.7-flash",
  );
  expect(glmSingle.tool_choice).toEqual({ type: "function", function: { name: "onlyTool" } });
  const glmMulti = normalizeCloudflareRequestBody(
    {
      model: "@cf/zai-org/glm-4.7-flash",
      tool_choice: "required",
      tools: [
        { type: "function", function: { name: "toolA", parameters: { type: "object", properties: {} } } },
        { type: "function", function: { name: "toolB", parameters: { type: "object", properties: {} } } },
      ],
    },
    "@cf/zai-org/glm-4.7-flash",
  );
  expect(glmMulti.tool_choice).toBeUndefined();
});

test("Cloudflare Workers AI preserves real upstream error messages instead of falling back to empty statusText", async () => {
  const client = new AIClient("cloudflare", {
    accountId: "acc123",
    apiKey: KEY,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  });

  // HTTP/2 400 with empty statusText and Cloudflare v4 `{ errors: [...] }` envelope
  mockFetch(
    () =>
      new Response(
        JSON.stringify({
          success: false,
          result: {},
          messages: [],
          errors: [
            { code: 5006, message: "AiError: Bad input: required properties at '/messages/1' are 'role,content'" },
          ],
        }),
        { status: 400, statusText: "", headers: { "content-type": "application/json" } },
      ),
  );
  const badRequest = await client.generate({ messages: [{ role: "user", content: "Hi" }] }).catch((err) => err);
  expect(badRequest).toBeInstanceOf(AIError);
  expect(badRequest).toMatchObject({ code: "VALIDATION", status: 400 });
  expect(badRequest.cause?.message).toBe(
    "5006: AiError: Bad input: required properties at '/messages/1' are 'role,content'",
  );

  // HTTP 200 Cloudflare failure envelope with Workers AI capacity code 3040 maps to RATE_LIMIT
  mockFetch(() =>
    json({
      success: false,
      errors: [{ code: 3040, message: "Capacity temporarily exceeded" }],
    }),
  );
  const overloaded = await client.generate({ messages: [{ role: "user", content: "Hi" }] }).catch((err) => err);
  expect(overloaded).toBeInstanceOf(AIError);
  expect(overloaded).toMatchObject({ code: "RATE_LIMIT", status: 429, retryable: true });
  expect(overloaded.cause?.message).toBe("3040: Capacity temporarily exceeded");

  // Streaming HTTP/2 400 also preserves the Cloudflare error message on the AIError cause
  mockFetch(
    () =>
      new Response(
        JSON.stringify({
          error: [{ code: 5004, message: "Invalid data in tool schema" }],
        }),
        { status: 400, statusText: "", headers: { "content-type": "application/json" } },
      ),
  );
  const streamError = await (async () => {
    for await (const _event of client.stream({ messages: [{ role: "user", content: "Hi" }] })) {
      // consume stream
    }
  })().catch((err) => err);
  expect(streamError).toBeInstanceOf(AIError);
  expect(streamError).toMatchObject({ code: "VALIDATION", status: 400 });
  expect(streamError.cause?.message).toBe("5004: Invalid data in tool schema");
});

test("each model offers only the efforts it accepts", () => {
  expect(effortLevels("anthropic", "claude-opus-5-5")).toEqual(["low", "medium", "high", "xhigh", "max"]);
  expect(effortLevels("anthropic", "claude-haiku-5-5")).toEqual(["low", "medium", "high"]);
  expect(effortLevels("anthropic", "claude-3-5-haiku-latest")).toEqual([]);
  expect(effortLevels("openai", "gpt-5.6-terra")).toEqual(["low", "medium", "high"]);
  expect(effortLevels("openai", "gpt-4.1")).toEqual([]);
  expect(effortLevels("openai", "gpt-6.1-sol")).toEqual(["low", "medium", "high"]);
  expect(effortLevels("openai", "gpt-5-chat-latest")).toEqual([]);
  expect(effortLevels("gemini", "gemini-4-neon")).toEqual(["low", "medium", "high", "xhigh"]);
  expect(effortLevels("gemini", "gemini-4-hydrogen")).toEqual(["low", "medium", "high", "xhigh"]);
  expect(effortLevels("gemini", "gemini-4-carbon")).toEqual(["low", "medium", "high"]);
  expect(effortLevels("gemini", "gemini-3.8-flash")).toEqual(["low", "medium", "high"]);
  expect(effortLevels("gemini", "gemini-2.5-pro")).toEqual(["low", "medium", "high"]);
  expect(effortLevels("gemini", "gemini-2.5-flash-lite")).toEqual([]);
  expect(effortLevels("gemini", "gemini-2.0-flash")).toEqual([]);
  expect(effortLevels("cloudflare", "@cf/meta/llama-3.3-70b-instruct-fp8-fast")).toEqual([]);
  expect(effortLevels("compatible", "o4-mini")).toEqual([]);
});

test("the assistant picker offers a short, readable model list", () => {
  const anthropic = pickerModels(
    "anthropic",
    [
      { id: "claude-3-5-haiku-20241022", name: "Claude Haiku 3.5" },
      { id: "claude-opus-4-8", name: "Claude Opus 4.8" },
      { id: "claude-opus-5", name: "Claude Opus 5" },
      { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
      { id: "claude-sonnet-5-5-20260901", name: "Claude Sonnet 5.5" },
    ],
    "claude-opus-4-8",
  );
  // Newest Opus versions, snapshots and Claude 3 dropped.
  expect(anthropic.map((model) => model.name)).toEqual([
    "Claude Opus 5.5",
    "Claude Opus 5",
    "Claude Opus 4.8",
    "Claude Sonnet 5.5",
  ]);
  const openai = pickerModels("openai", [{ id: "gpt-4.1" }, { id: "gpt-5.6-terra" }, { id: "o3" }], "gpt-5.6-terra");
  expect(openai).toEqual([{ id: "gpt-5.6-terra", name: "GPT-5.6 Terra", efforts: ["low", "medium", "high"] }]);
  expect(
    pickerModels(
      "cloudflare",
      [{ id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" }],
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    ),
  ).toEqual([
    { id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", efforts: [] },
  ]);
  expect(pickerModels("compatible", [{ id: "llama-3" }], "llama-3")).toEqual([
    { id: "llama-3", name: "llama-3", efforts: [] },
  ]);
  const gemini = pickerModels(
    "gemini",
    [
      { id: "gemini-2.0-flash", name: "Gemini 2.0 Flash" },
      { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
      { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash" },
      { id: "gemini-3.6-flash", name: "Gemini 3.6 Flash" },
      { id: "gemini-3.7-flash", name: "Gemini 3.7 Flash" },
      { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
      { id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro Preview" },
      { id: "gemini-4-carbon" },
      { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
      { id: "gemini-4-neon", name: "Gemini 4 Neon" },
    ],
    "gemini-4-neon",
  );
  // Keeps newest 3 flash models and Gemini 4 lineup; drops previews and Gemini 2.0.
  expect(gemini.map((model) => ({ id: model.id, name: model.name, efforts: model.efforts }))).toEqual([
    { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", efforts: ["low", "medium", "high"] },
    { id: "gemini-3.7-flash", name: "Gemini 3.7 Flash", efforts: ["low", "medium", "high"] },
    { id: "gemini-3.6-flash", name: "Gemini 3.6 Flash", efforts: ["low", "medium", "high"] },
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon", efforts: ["low", "medium", "high"] },
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"] },
    { id: "gemini-4-neon", name: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] },
  ]);
});

test("Anthropic effort turns on readable thinking and streams it as reasoning", async () => {
  const sse = [
    [
      "message_start",
      {
        type: "message_start",
        message: {
          id: "msg_t",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      },
    ],
    [
      "content_block_start",
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
    ],
    [
      "content_block_delta",
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: "Checking the title length." },
      },
    ],
    [
      "content_block_delta",
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
    ],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ["content_block_start", { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Done." } }],
    ["content_block_stop", { type: "content_block_stop", index: 1 }],
    [
      "message_delta",
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } },
    ],
    ["message_stop", { type: "message_stop" }],
  ]
    .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join("");
  mockFetch(() => new Response(sse, { headers: { "content-type": "text/event-stream" } }));
  const events = [];
  for await (const event of new AIClient("anthropic", { apiKey: KEY, model: "claude-sonnet-5" }).stream({
    messages: [{ role: "user", content: "Hi" }],
    effort: "high",
  }))
    events.push(event);
  const body = JSON.parse(calls[0].options.body);
  expect(body.thinking).toMatchObject({ type: "adaptive", display: "summarized" });
  expect(body.output_config).toMatchObject({ effort: "high" });
  expect(events.filter((event) => event.type === "reasoning-delta").map((event) => event.text)).toEqual([
    "Checking the title length.",
  ]);
  expect(events.at(-1)).toMatchObject({ type: "completed", result: { text: "Done." } });
});

test("requests without effort leave the provider's reasoning settings alone", async () => {
  mockFetch(() =>
    json({
      id: "msg_fixture",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5",
      content: [{ type: "text", text: "Hi" }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
  );
  await new AIClient("anthropic", { apiKey: KEY, model: "claude-sonnet-5" }).generate({
    messages: [{ role: "user", content: "Hi" }],
  });
  const body = JSON.parse(calls[0].options.body);
  expect(body.thinking).toBeUndefined();
  expect(body.output_config?.effort).toBeUndefined();
});

test("Max effort reaches Anthropic as its own effort with readable thinking", async () => {
  mockFetch(() =>
    json({
      id: "msg_fixture",
      type: "message",
      role: "assistant",
      model: "claude-opus-5",
      content: [{ type: "text", text: "Hi" }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
  );
  await new AIClient("anthropic", { apiKey: KEY, model: "claude-opus-5" }).generate({
    messages: [{ role: "user", content: "Hi" }],
    effort: "max",
  });
  const body = JSON.parse(calls[0].options.body);
  expect(body.thinking).toMatchObject({ type: "adaptive", display: "summarized" });
  expect(body.output_config).toMatchObject({ effort: "max" });
});

test("streamEvents catches synchronous build() errors and normalizes them into AIError", async () => {
  const setupError = new TypeError("Unsupported schema keyword during setup");
  const hooks = {
    handle: () => null,
    result: () => {
      throw new Error("should not reach hooks.result");
    },
  };
  const consume = async (build) => {
    for await (const _event of streamEvents({ messages: [{ role: "user", content: "Hi" }] }, build, hooks)) {
      // consume stream
    }
  };

  const caughtRaw = await consume(() => {
    throw setupError;
  }).catch((error) => error);
  expect(caughtRaw).toBeInstanceOf(AIError);
  expect(caughtRaw).toMatchObject({ code: "PROVIDER", status: 502, retryable: true });
  expect(caughtRaw.cause).toBe(setupError);

  const validationError = new AIError("VALIDATION", "Invalid or reserved AI tool name.", 400);
  const caughtValidation = await consume(() => {
    throw validationError;
  }).catch((error) => error);
  expect(caughtValidation).toBe(validationError);
});

test("streamEvents converts tool-error parts into tool-result events carrying the error", async () => {
  const usage = {
    inputTokens: { total: 4, noCache: 4, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 3, text: 3, reasoning: 0 },
  };
  const steps = [
    [
      {
        type: "tool-call",
        toolCallId: "ws-err-1",
        toolName: "web_search",
        input: JSON.stringify({ query: "canopy" }),
        providerExecuted: true,
      },
      {
        type: "tool-result",
        toolCallId: "ws-err-1",
        toolName: "web_search",
        result: "search_quota_exceeded",
        isError: true,
      },
      { type: "text-start", id: "t-1" },
      { type: "text-delta", id: "t-1", delta: "Fallback answer without search." },
      { type: "text-end", id: "t-1" },
      { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
    ],
  ];
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: [{ type: "stream-start", warnings: [] }, ...steps.shift()] }),
    }),
  });

  const request = {
    messages: [{ role: "user", content: "Search the web" }],
    webSearch: true,
  };
  const build = (next) =>
    sdkOptions(next, {
      name: "test",
      model,
      webSearch: () => ({
        type: "provider",
        id: "test.web_search",
        args: {},
        inputSchema: z.object({ query: z.string() }),
        outputSchema: z.unknown(),
      }),
      providerOptions: {},
    });

  const events = [];
  for await (const event of streamEvents(request, build, {
    handle: () => null,
    result: (allSteps, total) => resultFromSteps("test", allSteps, total, request, []),
  })) {
    events.push(event);
  }

  const toolCallEvent = events.find((event) => event.type === "tool-call" && event.call.id === "ws-err-1");
  const toolResultEvent = events.find((event) => event.type === "tool-result" && event.call.id === "ws-err-1");
  expect(toolCallEvent).toBeDefined();
  expect(toolResultEvent).toBeDefined();
  expect(toolResultEvent.call).toMatchObject({
    id: "ws-err-1",
    name: "web_search",
    output: { isError: true, error: "search_quota_exceeded" },
  });
  expect(events.at(-1)).toMatchObject({
    type: "completed",
    result: { status: "completed", text: "Fallback answer without search." },
  });
});

test("Gemini model list follows pagination, sends x-goog-api-key header, and keeps chat models only", async () => {
  mockFetch((url) =>
    new URL(url).searchParams.get("pageToken") === "page-2"
      ? json({
          models: [
            {
              name: "models/gemini-4-neon",
              displayName: "Gemini 4 Neon",
              supportedGenerationMethods: ["generateContent"],
            },
            {
              name: "models/gemini-nano-banana-3",
              displayName: "Nano Banana 3",
              supportedGenerationMethods: ["generateContent"],
            },
            {
              name: "models/gemini-embedding-2",
              displayName: "Gemini Embedding 2",
              supportedGenerationMethods: ["embedContent"],
            },
            { name: "models/gemma-3-27b-it", displayName: "Gemma 3", supportedGenerationMethods: ["generateContent"] },
          ],
        })
      : json({
          models: [
            {
              name: "models/gemini-3.8-flash",
              displayName: "Gemini 3.8 Flash",
              supportedGenerationMethods: ["generateContent"],
            },
            { name: "models/gemini-3.8-flash-tts", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-2.5-flash-image", supportedGenerationMethods: ["generateContent"] },
            {
              name: "models/gemini-4-neon",
              displayName: "Gemini 4 Neon",
              supportedGenerationMethods: ["generateContent"],
            },
          ],
          nextPageToken: "page-2",
        }),
  );
  const entries = await listModelEntries("gemini", KEY);
  expect(entries).toEqual([
    { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
    { id: "gemini-4-neon", name: "Gemini 4 Neon" },
  ]);
  expect(calls).toHaveLength(2);
  expect(calls[0].url).toContain("https://generativelanguage.googleapis.com/v1beta/models?");
  expect(calls[0].url).not.toContain(KEY);
  expect(calls[0].options.headers).toMatchObject({ "x-goog-api-key": KEY });
});

test("Gemini generate uses the supplied key, model, and system instructions", async () => {
  mockFetch(() =>
    json({
      responseId: "resp_gemini_1",
      modelVersion: "gemini-4-neon",
      candidates: [
        {
          content: { role: "model", parts: [{ text: "Hello from Gemini" }] },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 5, totalTokenCount: 9 },
    }),
  );
  const result = await new AIClient("gemini", { apiKey: KEY, model: "gemini-4-neon" }).generate({
    messages: [
      { role: "system", content: "Be concise." },
      { role: "user", content: "Hi" },
    ],
  });
  expect(result).toMatchObject({
    id: "resp_gemini_1",
    provider: "gemini",
    status: "completed",
    text: "Hello from Gemini",
    usage: { inputTokens: 4, outputTokens: 5, totalTokens: 9 },
  });
  expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent");
  expect(new Headers(calls[0].options.headers).get("x-goog-api-key")).toBe(KEY);
  expect(JSON.parse(calls[0].options.body).systemInstruction).toEqual({ parts: [{ text: "Be concise." }] });
});

test("Gemini webSearch enables Google Search grounding and reports searchStatus and citations", async () => {
  mockFetch(() =>
    json({
      responseId: "resp_gemini_search",
      candidates: [
        {
          content: { role: "model", parts: [{ text: "Grounded answer." }] },
          finishReason: "STOP",
          groundingMetadata: {
            webSearchQueries: ["canopy smarttools"],
            groundingChunks: [{ web: { uri: "https://example.com/article", title: "Example Article" } }],
          },
        },
      ],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4, totalTokenCount: 7 },
    }),
  );
  const result = await new AIClient("gemini", { apiKey: KEY, model: "gemini-4-neon" }).generate({
    messages: [{ role: "user", content: "Search for canopy" }],
    webSearch: true,
  });
  expect(JSON.parse(calls[0].options.body).tools).toEqual([{ googleSearch: {} }]);
  expect(result.searchStatus).toBe("completed");
  expect(result.citations).toEqual([{ url: "https://example.com/article", title: "Example Article" }]);
});

test("Gemini effort enables thinking summaries and streams reasoning-delta events", async () => {
  const chunks = [
    {
      responseId: "resp_gemini_stream",
      modelVersion: "gemini-4-neon",
      candidates: [{ content: { role: "model", parts: [{ text: "Weighing options.", thought: true }] } }],
    },
    {
      responseId: "resp_gemini_stream",
      modelVersion: "gemini-4-neon",
      candidates: [
        {
          content: { role: "model", parts: [{ text: "Done." }] },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 6, totalTokenCount: 8 },
    },
  ];
  const sse = chunks.map((entry) => `data: ${JSON.stringify(entry)}\n\n`).join("");
  mockFetch(() => new Response(sse, { headers: { "content-type": "text/event-stream" } }));
  const events = [];
  for await (const event of new AIClient("gemini", { apiKey: KEY, model: "gemini-4-neon" }).stream({
    messages: [{ role: "user", content: "Think briefly" }],
    effort: "high",
  }))
    events.push(event);
  const body = JSON.parse(calls[0].options.body);
  expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "high", includeThoughts: true });
  expect(events[0]).toEqual({
    type: "response",
    response: { id: "resp_gemini_stream", provider: "gemini", model: "gemini-4-neon", status: "running" },
  });
  expect(events.filter((event) => event.type === "reasoning-delta").map((event) => event.text)).toEqual([
    "Weighing options.",
  ]);
  expect(events.at(-1)).toMatchObject({ type: "completed", result: { text: "Done.", provider: "gemini" } });
});

test("Gemini file upload, image attachment references, and idempotent delete work end to end", async () => {
  mockFetch((url, options) => {
    if (url.endsWith("/upload/v1beta/files")) {
      return new Response(null, {
        status: 200,
        headers: { "x-goog-upload-url": "https://generativelanguage.googleapis.com/upload/session/1" },
      });
    }
    if (url === "https://generativelanguage.googleapis.com/upload/session/1") {
      return json({
        file: {
          name: "files/abc123",
          displayName: "diagram.png",
          mimeType: "image/png",
          sizeBytes: "3",
          state: "ACTIVE",
          uri: "https://generativelanguage.googleapis.com/v1beta/files/abc123",
        },
      });
    }
    if (url.includes(":generateContent")) {
      return json({
        responseId: "resp_img_read",
        candidates: [{ content: { role: "model", parts: [{ text: "It is a diagram." }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 },
      });
    }
    if (options.method === "DELETE") return new Response(null, { status: 404 });
    throw new Error(`Unexpected URL: ${url}`);
  });

  const client = new AIClient("gemini", { apiKey: KEY, model: "gemini-4-neon" });
  const uploaded = await client.uploadFile({
    filename: "diagram.png",
    mimeType: "image/png",
    data: new Uint8Array([1, 2, 3]),
  });
  expect(uploaded).toEqual({ id: "files/abc123", provider: "gemini", filename: "diagram.png", sizeBytes: 3 });

  const result = await client.generate({
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Describe this" },
          { type: "image", fileId: uploaded.id, mimeType: "image/png" },
        ],
      },
    ],
  });
  expect(result.text).toBe("It is a diagram.");
  const generateCall = calls.find((entry) => entry.url.includes(":generateContent"));
  expect(JSON.parse(generateCall.options.body).contents[0].parts[1]).toEqual({
    fileData: {
      mimeType: "image/png",
      fileUri: "https://generativelanguage.googleapis.com/v1beta/files/abc123",
    },
  });

  await client.deleteFile(uploaded.id);
  const deleteCall = calls.find((entry) => entry.options.method === "DELETE");
  expect(deleteCall.url).toBe("https://generativelanguage.googleapis.com/v1beta/files/abc123");
  expect(deleteCall.options.headers).toEqual({ "x-goog-api-key": KEY });
  await expect(client.deleteFile("../escape")).rejects.toMatchObject({ code: "VALIDATION" });
});

test("Gemini generateImage maps size to aspectRatio and returns image bytes", async () => {
  expect(sizeToAspectRatio("1536x1024")).toBe("3:2");
  expect(sizeToAspectRatio("1024x1024")).toBe("1:1");
  expect(sizeToAspectRatio("1024x1536")).toBe("2:3");
  expect(sizeToAspectRatio("1920x1080")).toBe("16:9");

  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  mockFetch(() =>
    json({
      responseId: "resp_img_gen",
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from(pngBytes).toString("base64") } }],
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 10, totalTokenCount: 15 },
    }),
  );

  const client = new AIClient("gemini", { apiKey: KEY, model: "gemini-4-neon" });
  const image = await client.generateImage({ prompt: "Clean editorial illustration", size: "1536x1024" });
  expect(image.mimeType).toBe("image/png");
  expect(Array.from(image.data)).toEqual(Array.from(pngBytes));
  expect(calls[0].url).toBe(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent",
  );
  expect(JSON.parse(calls[0].options.body).generationConfig).toMatchObject({
    responseModalities: ["IMAGE"],
    imageConfig: { aspectRatio: "3:2", imageSize: "1K" },
  });
});

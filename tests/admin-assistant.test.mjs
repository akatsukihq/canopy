import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";
import { z } from "zod";

const adminAssistantTestState = vi.hoisted(() => ({
  capturedSectionRules: null,
  access: null,
  stageTools: null,
}));

vi.mock("../lib/agents/section.ts", () => ({
  sectionAgent: async () => ({ id: "ag-admin", key: "admin-copilot", name: "Admin Copilot" }),
  compileSectionAgent: async (_agent, _run, options) => {
    adminAssistantTestState.capturedSectionRules = options.sectionRules;
    return {
      instructions: options.sectionRules,
      messages: options.messages,
      tools: adminAssistantTestState.stageTools ?? {},
    };
  },
}));

vi.mock("../lib/admin/queries.ts", () => ({
  getUserAuthorization: async () => ({
    access: adminAssistantTestState.access ?? { admin: { enter: true } },
  }),
  requirePermission: async () => {},
}));

import { AGENT_SECTION_LABELS, AGENT_SECTIONS } from "../lib/agents/types.ts";
import { ADMIN_AGENT_EXECUTION_TOOLS, ADMIN_AGENT_WRITE_TOOLS } from "../lib/admin/assistantAgentTools.ts";
import {
  ADMIN_ASSISTANT_EXECUTION_TOOLS,
  ADMIN_ASSISTANT_WRITE_TOOLS,
  NON_SECRET_RUNTIME_SETTING_KEYS,
  buildAdminAssistantTools,
  markdownToBlogBody,
} from "../lib/admin/assistantTools.ts";
import { RUNTIME_SETTINGS } from "../lib/config/runtimeSettings.ts";
import {
  adminAssistantIntegration,
  adminContextSchema,
  buildAdminClientTools,
  describeAdminRouteContext,
  detectAdminMutation,
  parseAdminRoute,
  validateAdminAssistantRequest,
} from "../lib/admin/adminAssistant.ts";
import {
  ADMIN_CLIENT_TOOL_NAMES,
  boundScreenSnapshots,
  MAX_SCREEN_FORMS,
  MAX_SCREEN_STATE_BYTES,
  uiGetScreenStateInputSchema,
  uiNavigateInputSchema,
  uiSetFieldsInputSchema,
  uiUnsetFieldsInputSchema,
} from "../lib/admin/frontendActions.ts";
import { AssistantError } from "../lib/assistant/validation.ts";
import { ADMIN_ACCESS } from "../lib/authorization/index.ts";
import {
  COMPANION_DEFAULT_MARGIN,
  clampCompanionPosition,
  getCompanionQuadrant,
} from "../app/admin/(protected)/components/assistant/useCompanionLayout.ts";
import { describeCurrentAdminScreen } from "../app/admin/(protected)/components/assistant/useAdminAssistantIntegration.ts";
import {
  DEFAULT_COMPANION_SETTINGS,
  parseCompanionSettings,
} from "../app/admin/(protected)/components/assistant/AdminCompanionSettingsContext.tsx";
import {
  IDLE_ANTIC_SEQUENCE,
  computeTypingGazeX,
  getIdleAnticStep,
} from "../app/admin/(protected)/components/assistant/CanopyPetAvatar.tsx";
import { humanizeToolName } from "../components/assistant/ApprovalCard.tsx";

const EXPECTED_READ_TOOLS = [
  "getAgentResource",
  "getBlogPost",
  "getRole",
  "getSettingsOverview",
  "getTemplate",
  "getTool",
  "listAgentsAndResources",
  "listBlogPosts",
  "listBlogTaxonomy",
  "listFeatures",
  "listRoles",
  "listTemplates",
  "listTools",
  "listUsers",
  "loadSkill",
  "queryAuditLog",
  "searchAdmin",
];

const EXPECTED_EXECUTION_TOOLS = ["generate_image", "runAgent", "runCustomTool", "runMcpTool"];

const EXPECTED_WRITE_TOOLS = [
  "assignUserRoles",
  "createBlogDraft",
  "createManagedTool",
  "deleteAgentResource",
  "deleteRole",
  "duplicateBlogPost",
  "publishOrArchiveTemplate",
  "reorderManagedTools",
  "saveAgent",
  "saveBlogTerm",
  "saveCustomTool",
  "saveMcpServer",
  "saveRole",
  "saveSkill",
  "saveTemplate",
  "saveToolConnection",
  "setBlogPostState",
  "setFeatureFlag",
  "setToolArchived",
  "setToolEnabled",
  "setUserStatus",
  "updateBlogDraft",
  "updateFeatureMetadata",
  "updateRuntimeSetting",
  "updateSystemLimit",
  "updateToolContent",
  "updateToolMetadata",
];

function makeAIResult(overrides = {}) {
  return {
    id: "resp-1",
    provider: "openai",
    model: "gpt-4.1",
    status: "completed",
    text: "Done.",
    output: null,
    toolCalls: [],
    citations: [],
    metadata: {},
    ...overrides,
  };
}

describe("AGENT_SECTIONS and AGENT_SECTION_LABELS", () => {
  test("includes admin-platform with a non-empty human-readable label", () => {
    assert.ok(AGENT_SECTIONS.includes("admin-platform"));
    const label = AGENT_SECTION_LABELS["admin-platform"];
    assert.equal(typeof label, "string");
    assert.ok(label.trim().length > 0);
  });
});

describe("buildAdminAssistantTools RBAC filtering and approval invariants", () => {
  const reportToolFailure = () => {};

  test("returns no tools when actor lacks admin.enter", () => {
    const emptyTools = buildAdminAssistantTools({
      actorUserId: "user-0",
      access: {},
      reportToolFailure,
    });
    assert.deepEqual(Object.keys(emptyTools), []);

    const missingEnterTools = buildAdminAssistantTools({
      actorUserId: "user-0",
      access: { tools: { view: true, toggle: true } },
      reportToolFailure,
    });
    assert.deepEqual(Object.keys(missingEnterTools), []);
  });

  test("actor with only admin.enter gets only searchAdmin", () => {
    const tools = buildAdminAssistantTools({
      actorUserId: "user-1",
      access: { admin: { enter: true } },
      reportToolFailure,
    });

    assert.deepEqual(Object.keys(tools), ["searchAdmin"]);
    assert.equal(tools.searchAdmin.needsApproval, false);
  });

  test("actor with admin.enter and tools.view gets only tool read tools plus searchAdmin", () => {
    const tools = buildAdminAssistantTools({
      actorUserId: "user-2",
      access: { admin: { enter: true }, tools: { view: true } },
      reportToolFailure,
    });

    assert.deepEqual(Object.keys(tools).sort(), ["getTool", "listTools", "searchAdmin"]);
    for (const forbidden of [
      "setToolEnabled",
      "setToolArchived",
      "updateToolMetadata",
      "listUsers",
      "setUserStatus",
      "assignUserRoles",
      "listRoles",
      "getRole",
      "listFeatures",
      "setFeatureFlag",
      "listBlogPosts",
      "createBlogDraft",
      "listTemplates",
      "publishOrArchiveTemplate",
      "listAgentsAndResources",
      "loadSkill",
      "runAgent",
      "runCustomTool",
      "runMcpTool",
      "generate_image",
      "setAgentEnabled",
      "getSettingsOverview",
      "updateSystemLimit",
      "queryAuditLog",
    ]) {
      assert.equal(tools[forbidden], undefined, `Unexpected tool exposed: ${forbidden}`);
    }
  });

  test("actor with granular write permission gets only that write tool", () => {
    const tools = buildAdminAssistantTools({
      actorUserId: "user-3",
      access: { admin: { enter: true }, tools: { view: true, toggle: true } },
      reportToolFailure,
    });

    assert.deepEqual(Object.keys(tools).sort(), ["getTool", "listTools", "searchAdmin", "setToolEnabled"]);
    assert.equal(tools.setToolEnabled.needsApproval, true);
    assert.equal(tools.setToolArchived, undefined);
    assert.equal(tools.updateToolMetadata, undefined);
  });

  test("actor with ADMIN_ACCESS gets all expected read, write, and execution tools and enforces the needsApproval invariant", () => {
    const tools = buildAdminAssistantTools({
      actorUserId: "admin-1",
      access: ADMIN_ACCESS,
      reportToolFailure,
    });

    const allNames = Object.keys(tools).sort();
    const expectedAll = [...EXPECTED_READ_TOOLS, ...EXPECTED_WRITE_TOOLS, ...EXPECTED_EXECUTION_TOOLS].sort();
    assert.deepEqual(allNames, expectedAll);
    assert.deepEqual([...ADMIN_ASSISTANT_WRITE_TOOLS].sort(), EXPECTED_WRITE_TOOLS);
    assert.deepEqual(
      ADMIN_ASSISTANT_EXECUTION_TOOLS,
      new Set(["runAgent", "runCustomTool", "runMcpTool", "generate_image"]),
    );
    assert.deepEqual([...ADMIN_AGENT_EXECUTION_TOOLS].sort(), EXPECTED_EXECUTION_TOOLS);
    for (const agentWriteTool of ADMIN_AGENT_WRITE_TOOLS) {
      assert.ok(
        ADMIN_ASSISTANT_WRITE_TOOLS.has(agentWriteTool),
        `Expected ${agentWriteTool} in ADMIN_ASSISTANT_WRITE_TOOLS`,
      );
    }
    for (const execTool of ADMIN_ASSISTANT_EXECUTION_TOOLS) {
      assert.equal(
        ADMIN_ASSISTANT_WRITE_TOOLS.has(execTool),
        false,
        `Execution tool "${execTool}" must not overlap ADMIN_ASSISTANT_WRITE_TOOLS`,
      );
    }

    const directRunGuarded = [];
    for (const [name, tool] of Object.entries(tools)) {
      if (ADMIN_ASSISTANT_WRITE_TOOLS.has(name) || ADMIN_ASSISTANT_EXECUTION_TOOLS.has(name)) {
        assert.equal(tool.needsApproval, true, `Guarded tool "${name}" MUST require approval`);
        if (tool.needsApproval !== true) directRunGuarded.push(name);
      } else {
        assert.ok(EXPECTED_READ_TOOLS.includes(name), `Unexpected non-guarded tool "${name}"`);
        assert.equal(tool.needsApproval, false, `Read tool "${name}" MUST NOT require approval`);
      }
    }
    assert.deepEqual(directRunGuarded, []);
  });

  test("domain-scoped actors only see read, write, and execution tools permitted by their RBAC grants", () => {
    const cases = [
      {
        label: "agents.view only",
        access: { admin: { enter: true }, agents: { view: true } },
        expected: ["getAgentResource", "listAgentsAndResources", "loadSkill", "searchAdmin"],
        forbidden: [
          "setAgentEnabled",
          "saveAgent",
          "saveSkill",
          "saveCustomTool",
          "saveToolConnection",
          "saveMcpServer",
          "deleteAgentResource",
          "runAgent",
          "runCustomTool",
          "runMcpTool",
          "generate_image",
        ],
      },
      {
        label: "agents.view + agents.edit (without blog.edit)",
        access: { admin: { enter: true }, agents: { view: true, edit: true } },
        expected: [
          "deleteAgentResource",
          "getAgentResource",
          "listAgentsAndResources",
          "loadSkill",
          "runAgent",
          "runCustomTool",
          "runMcpTool",
          "saveAgent",
          "saveCustomTool",
          "saveMcpServer",
          "saveSkill",
          "saveToolConnection",
          "searchAdmin",
        ],
        forbidden: ["generate_image", "setAgentEnabled", "saveRole", "updateRuntimeSetting"],
      },
      {
        label: "agents.view + agents.edit + blog.view + blog.edit",
        access: { admin: { enter: true }, agents: { view: true, edit: true }, blog: { view: true, edit: true } },
        expected: [
          "deleteAgentResource",
          "generate_image",
          "getAgentResource",
          "getBlogPost",
          "listAgentsAndResources",
          "listBlogPosts",
          "listBlogTaxonomy",
          "loadSkill",
          "runAgent",
          "runCustomTool",
          "runMcpTool",
          "saveAgent",
          "saveBlogTerm",
          "saveCustomTool",
          "saveMcpServer",
          "saveSkill",
          "saveToolConnection",
          "searchAdmin",
          "updateBlogDraft",
        ],
        forbidden: ["setAgentEnabled", "saveRole", "createBlogDraft"],
      },
      {
        label: "roles.view + roles.create",
        access: { admin: { enter: true }, roles: { view: true, create: true } },
        expected: ["getRole", "listRoles", "saveRole", "searchAdmin"],
        forbidden: ["deleteRole"],
      },
      {
        label: "roles.view + roles.delete",
        access: { admin: { enter: true }, roles: { view: true, delete: true } },
        expected: ["deleteRole", "getRole", "listRoles", "searchAdmin"],
        forbidden: ["saveRole"],
      },
      {
        label: "roles.create without roles.view prerequisite",
        access: { admin: { enter: true }, roles: { create: true } },
        expected: ["searchAdmin"],
        forbidden: ["saveRole", "deleteRole", "listRoles", "getRole"],
      },
      {
        label: "settings.view only",
        access: { admin: { enter: true }, settings: { view: true } },
        expected: ["getSettingsOverview", "searchAdmin"],
        forbidden: ["updateRuntimeSetting", "updateSystemLimit"],
      },
      {
        label: "blog.view only",
        access: { admin: { enter: true }, blog: { view: true } },
        expected: ["getBlogPost", "listBlogPosts", "listBlogTaxonomy", "searchAdmin"],
        forbidden: ["createBlogDraft", "updateBlogDraft", "duplicateBlogPost", "saveBlogTerm", "setBlogPostState"],
      },
      {
        label: "blog.view + blog.create",
        access: { admin: { enter: true }, blog: { view: true, create: true } },
        expected: [
          "createBlogDraft",
          "duplicateBlogPost",
          "getBlogPost",
          "listBlogPosts",
          "listBlogTaxonomy",
          "searchAdmin",
        ],
        forbidden: ["updateBlogDraft", "saveBlogTerm", "setBlogPostState"],
      },
      {
        label: "blog.view + blog.edit",
        access: { admin: { enter: true }, blog: { view: true, edit: true } },
        expected: [
          "getBlogPost",
          "listBlogPosts",
          "listBlogTaxonomy",
          "saveBlogTerm",
          "searchAdmin",
          "updateBlogDraft",
        ],
        forbidden: ["createBlogDraft", "duplicateBlogPost", "setBlogPostState", "generate_image"],
      },
      {
        label: "features.view only",
        access: { admin: { enter: true }, features: { view: true } },
        expected: ["listFeatures", "searchAdmin"],
        forbidden: ["setFeatureFlag", "updateFeatureMetadata"],
      },
      {
        label: "tools.view + tools.edit",
        access: { admin: { enter: true }, tools: { view: true, edit: true } },
        expected: [
          "createManagedTool",
          "getTool",
          "listTools",
          "reorderManagedTools",
          "searchAdmin",
          "updateToolContent",
          "updateToolMetadata",
        ],
        forbidden: ["setToolEnabled", "setToolArchived"],
      },
      {
        label: "templates.view only",
        access: { admin: { enter: true }, templates: { view: true } },
        expected: ["getTemplate", "listTemplates", "searchAdmin"],
        forbidden: ["saveTemplate", "publishOrArchiveTemplate"],
      },
    ];

    for (const item of cases) {
      const tools = buildAdminAssistantTools({
        actorUserId: `user-${item.label}`,
        access: item.access,
        reportToolFailure,
      });
      assert.deepEqual(Object.keys(tools).sort(), item.expected, `Tool set mismatch for ${item.label}`);
      for (const forbidden of item.forbidden) {
        assert.equal(tools[forbidden], undefined, `Unexpected tool "${forbidden}" exposed for ${item.label}`);
      }
      for (const [name, tool] of Object.entries(tools)) {
        assert.equal(
          tool.needsApproval,
          ADMIN_ASSISTANT_WRITE_TOOLS.has(name) || ADMIN_ASSISTANT_EXECUTION_TOOLS.has(name),
          `Incorrect needsApproval for "${name}" under ${item.label}`,
        );
      }
    }
  });

  test("secret safety: runtime setting enum and strict agent resource schemas reject secret payloads", () => {
    const tools = buildAdminAssistantTools({
      actorUserId: "admin-1",
      access: ADMIN_ACCESS,
      reportToolFailure,
    });

    const allowedKeys = new Set(NON_SECRET_RUNTIME_SETTING_KEYS);
    assert.ok(allowedKeys.size > 0);
    assert.equal(allowedKeys.has("uploads.cloudinary.apiKey"), false);

    for (const [key, def] of Object.entries(RUNTIME_SETTINGS)) {
      if (def.kind === "secret" || key === "uploads.cloudinary.apiKey") {
        assert.equal(allowedKeys.has(key), false, `Secret runtime setting "${key}" must be excluded`);
      } else {
        assert.equal(allowedKeys.has(key), true, `Non-secret runtime setting "${key}" should be editable`);
      }
    }

    for (const secretKey of [
      "ai.openai.apiKey",
      "email.smtp.password",
      "uploads.cloudinary.apiSecret",
      "uploads.cloudinary.apiKey",
    ]) {
      const parsed = tools.updateRuntimeSetting.inputSchema.safeParse({ key: secretKey, value: "raw-secret" });
      assert.equal(parsed.success, false, `updateRuntimeSetting must reject secret key "${secretKey}"`);
    }
    assert.equal(tools.updateRuntimeSetting.inputSchema.safeParse({ key: "ai.enabled", value: true }).success, true);
    assert.equal(
      tools.updateRuntimeSetting.inputSchema.safeParse({ key: "ai.openaiModel", value: null }).success,
      true,
    );

    const validCustomTool = {
      key: "weather_lookup",
      name: "Weather Lookup",
      description: "Looks up current weather by city.",
      kind: "http",
    };
    assert.equal(tools.saveCustomTool.inputSchema.safeParse(validCustomTool).success, true);
    assert.equal(
      tools.saveCustomTool.inputSchema.safeParse({
        ...validCustomTool,
        secretValues: { apiKey: "sk-live-secret" },
      }).success,
      false,
      "saveCustomTool must reject secretValues",
    );

    const validConnection = {
      key: "weather_api",
      name: "Weather API",
      baseUrl: "https://api.example.com",
    };
    assert.equal(tools.saveToolConnection.inputSchema.safeParse(validConnection).success, true);
    assert.equal(
      tools.saveToolConnection.inputSchema.safeParse({
        ...validConnection,
        secretValues: { apiKey: "sk-live-secret" },
      }).success,
      false,
      "saveToolConnection must reject secretValues",
    );

    const validMcpServer = {
      name: "Docs MCP",
      url: "https://mcp.example.com/sse",
      transport: "sse",
    };
    assert.equal(tools.saveMcpServer.inputSchema.safeParse(validMcpServer).success, true);
    assert.equal(
      tools.saveMcpServer.inputSchema.safeParse({
        ...validMcpServer,
        headers: { Authorization: "Bearer secret-token" },
      }).success,
      false,
      "saveMcpServer must reject headers",
    );
  });

  test("provider schema compatibility: every admin tool inputSchema converts cleanly with z.toJSONSchema without untyped open objects", () => {
    const serverTools = buildAdminAssistantTools({
      actorUserId: "admin-1",
      access: ADMIN_ACCESS,
      reportToolFailure,
    });
    const clientTools = buildAdminClientTools();
    const tools = {
      ...serverTools,
      ...clientTools,
    };

    assert.equal(Object.keys(serverTools).length, 48, "Expected 48 server tools");
    assert.equal(Object.keys(clientTools).length, 4, "Expected 4 static client tools");
    assert.equal(Object.keys(tools).length, 52, "Expected 52 total admin assistant tools");

    function assertNoUntypedOpenObjects(node, toolName, path = "$") {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach((item, index) => assertNoUntypedOpenObjects(item, toolName, `${path}[${index}]`));
        return;
      }

      if (node.type === "object") {
        assert.equal(
          node.additionalProperties,
          false,
          `Tool "${toolName}" object schema at ${path} must set additionalProperties: false`,
        );
      }

      if (Object.hasOwn(node, "additionalProperties")) {
        const ap = node.additionalProperties;
        const isEmptyObject =
          typeof ap === "object" && ap !== null && !Array.isArray(ap) && Object.keys(ap).length === 0;
        assert.equal(
          isEmptyObject,
          false,
          `Tool "${toolName}" schema at ${path} must not contain untyped additionalProperties: {}`,
        );
        assert.notEqual(
          ap,
          true,
          `Tool "${toolName}" schema at ${path} must not contain open additionalProperties: true`,
        );
      }

      for (const [key, value] of Object.entries(node)) {
        assertNoUntypedOpenObjects(value, toolName, `${path}.${key}`);
      }
    }

    for (const [name, tool] of Object.entries(tools)) {
      let jsonSchema;
      assert.doesNotThrow(() => {
        jsonSchema = z.toJSONSchema(tool.inputSchema);
      }, `z.toJSONSchema threw for tool "${name}"`);
      assert.equal(jsonSchema.type, "object", `Tool "${name}" top-level JSON schema must be an object`);
      assertNoUntypedOpenObjects(jsonSchema, name);
    }
  });

  test("universal execution tools enforce strict input schemas and handle missing runtime context without throwing", async () => {
    const tools = buildAdminAssistantTools({
      actorUserId: "admin-1",
      access: ADMIN_ACCESS,
      reportToolFailure,
    });

    // Valid inputs pass, unknown keys are rejected
    assert.equal(tools.loadSkill.inputSchema.safeParse({ keyOrId: "seo-guide" }).success, true);
    assert.equal(tools.loadSkill.inputSchema.safeParse({ keyOrId: "seo-guide", extra: true }).success, false);

    assert.equal(
      tools.runAgent.inputSchema.safeParse({ agentIdOrKey: "blog-writer", task: "Draft an intro", webSearch: false })
        .success,
      true,
    );
    assert.equal(
      tools.runAgent.inputSchema.safeParse({ agentIdOrKey: "blog-writer", task: "Draft an intro", extraKey: 1 })
        .success,
      false,
    );

    assert.equal(
      tools.runCustomTool.inputSchema.safeParse({
        toolIdOrKey: "cs_weather_lookup",
        argsJson: '{"city":"Austin"}',
        inputs: [{ key: "units", value: "metric" }],
      }).success,
      true,
    );
    assert.equal(
      tools.runCustomTool.inputSchema.safeParse({
        toolIdOrKey: "weather_lookup",
        secretValues: { apiKey: "sk-live-secret" },
      }).success,
      false,
    );

    assert.equal(
      tools.runMcpTool.inputSchema.safeParse({
        serverIdOrName: "Docs MCP",
        toolName: "search_docs",
        argsJson: '{"q":"canopy"}',
      }).success,
      true,
    );
    assert.equal(
      tools.runMcpTool.inputSchema.safeParse({
        serverIdOrName: "Docs MCP",
        toolName: "search_docs",
        headers: { Authorization: "Bearer secret" },
      }).success,
      false,
    );

    assert.equal(
      tools.generate_image.inputSchema.safeParse({
        prompt: "Minimal studio photo of a cedar desk in morning light",
        alt: "Cedar desk in morning light",
        caption: "Workspace study",
      }).success,
      true,
    );
    assert.equal(
      tools.generate_image.inputSchema.safeParse({
        prompt: "Minimal studio photo of a cedar desk in morning light",
        alt: "Cedar desk in morning light",
        caption: "",
        unexpected: "nope",
      }).success,
      false,
    );

    // Calling runAgent and generate_image without runtime context returns structured errors instead of throwing
    const runAgentResult = await tools.runAgent.execute(
      { agentIdOrKey: "blog-writer", task: "Summarize release notes" },
      { toolCallId: "tc-run-agent-no-runtime" },
    );
    assert.equal(runAgentResult.ok, false);
    assert.equal(typeof runAgentResult.error, "string");
    assert.ok(runAgentResult.error.length > 0);

    const generateImageResult = await tools.generate_image.execute(
      {
        prompt: "Minimal studio photo of a cedar desk in morning light",
        alt: "Cedar desk in morning light",
        caption: "",
      },
      { toolCallId: "tc-gen-image-no-runtime" },
    );
    assert.equal(generateImageResult.ok, false);
    assert.equal(typeof generateImageResult.error, "string");
    assert.ok(generateImageResult.error.length > 0);
  });

  test("saveCustomTool bodyJson/bodyText handling and listBlogTaxonomy pagination contracts", async () => {
    const tools = buildAdminAssistantTools({
      actorUserId: "admin-1",
      access: ADMIN_ACCESS,
      reportToolFailure,
    });

    // saveCustomTool accepts bodyJson: null alongside bodyText template
    const validBodyTextPayload = {
      key: "webhook_post",
      name: "Webhook Post",
      description: "Sends a plain text payload.",
      kind: "http",
      http: {
        method: "POST",
        url: "https://api.example.com/hook",
        bodyJson: null,
        bodyText: "{{args.payload}}",
      },
    };
    assert.equal(tools.saveCustomTool.inputSchema.safeParse(validBodyTextPayload).success, true);

    // Rejects when BOTH bodyJson and bodyText are non-null
    const bothBodiesResult = await tools.saveCustomTool.execute(
      {
        ...validBodyTextPayload,
        http: {
          method: "POST",
          url: "https://api.example.com/hook",
          bodyJson: '{"a":1}',
          bodyText: "{{args.payload}}",
        },
      },
      { toolCallId: "tc-both-bodies" },
    );
    assert.equal(bothBodiesResult.ok, false);
    assert.match(bothBodiesResult.error, /either http\.bodyJson or http\.bodyText, not both/i);

    // Passing bodyJson: null with bodyText does NOT trigger the conflict error (reaches key validation instead)
    const nullBodyJsonResult = await tools.saveCustomTool.execute(
      {
        ...validBodyTextPayload,
        key: "1INVALID",
      },
      { toolCallId: "tc-null-body-json" },
    );
    assert.equal(nullBodyJsonResult.ok, false);
    assert.equal(
      /not both/i.test(nullBodyJsonResult.error),
      false,
      `Did not expect body conflict error: ${nullBodyJsonResult.error}`,
    );

    // listBlogTaxonomy supports optional page pagination (1..100)
    assert.deepEqual(tools.listBlogTaxonomy.inputSchema.parse({ kind: "category" }), { kind: "category" });
    assert.deepEqual(tools.listBlogTaxonomy.inputSchema.parse({ kind: "tag", page: 1 }), { kind: "tag", page: 1 });
    assert.deepEqual(tools.listBlogTaxonomy.inputSchema.parse({ kind: "category", page: 100 }), {
      kind: "category",
      page: 100,
    });
    assert.equal(tools.listBlogTaxonomy.inputSchema.safeParse({ kind: "category", page: 0 }).success, false);
    assert.equal(tools.listBlogTaxonomy.inputSchema.safeParse({ kind: "category", page: 101 }).success, false);
    assert.equal(tools.listBlogTaxonomy.inputSchema.safeParse({ kind: "category", page: 1.5 }).success, false);
  });
});

describe("markdownToBlogBody", () => {
  test("handles fenced code blocks with symbol/attribute info strings and 4-backtick fences without hanging", () => {
    const csharpDoc = markdownToBlogBody('```c#\nConsole.WriteLine("hi");\n```');
    assert.deepEqual(csharpDoc, {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: null },
          content: [{ type: "text", text: 'Console.WriteLine("hi");' }],
        },
      ],
    });

    const attrDoc = markdownToBlogBody('```ts title="app.ts"\nconst x = 1;\n```');
    assert.deepEqual(attrDoc, {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "ts" },
          content: [{ type: "text", text: "const x = 1;" }],
        },
      ],
    });

    const fourBackticks = markdownToBlogBody("````markdown\n```js\nconsole.log(1);\n```\n````");
    assert.deepEqual(fourBackticks, {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "markdown" },
          content: [{ type: "text", text: "```js\nconsole.log(1);\n```" }],
        },
      ],
    });

    // Unclosed fence still terminates cleanly at EOF
    const unclosed = markdownToBlogBody("```c++\nint main() {}");
    assert.equal(unclosed.content.length, 1);
    assert.equal(unclosed.content[0].type, "codeBlock");
    assert.equal(unclosed.content[0].attrs.language, "c++");
  });

  test("preserves # in headings like '## C#' while stripping trailing closing hashes like '## Intro ##'", () => {
    const doc = markdownToBlogBody("# Top\n\n## C#\n\n## Intro ##\n\n### F# Guide ###");
    assert.deepEqual(doc, {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Top" }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "C#" }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Intro" }] },
        { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "F# Guide" }] },
      ],
    });
  });
});

describe("validateAdminAssistantRequest", () => {
  const validPayload = {
    schemaVersion: 1,
    clientRequestId: "req_123",
    operation: "chat",
    threadId: "thread_abc",
    message: "Show disabled tools",
    context: { pathname: "/admin/tools", search: "?status=disabled" },
  };

  test("accepts a valid chat request with undefined resourceId and route context", () => {
    const parsed = validateAdminAssistantRequest({ ...validPayload, resourceId: undefined });
    assert.equal(parsed.operation, "chat");
    assert.equal(parsed.resourceId, undefined);
    assert.equal(parsed.threadId, "thread_abc");
    assert.equal(parsed.message, "Show disabled tools");
    assert.deepEqual(parsed.context, { pathname: "/admin/tools", search: "?status=disabled" });
  });

  test("accepts a valid chat request when context is omitted", () => {
    const { context: _omitted, ...withoutContext } = validPayload;
    const parsed = validateAdminAssistantRequest(withoutContext);
    assert.deepEqual(parsed.context, {});
  });

  test("rejects non-empty resourceId", () => {
    assert.throws(
      () => validateAdminAssistantRequest({ ...validPayload, resourceId: "devtools.json-formatter" }),
      (error) => error instanceof AssistantError && error.code === "VALIDATION",
    );
  });

  test("rejects unsupported operation", () => {
    assert.throws(
      () => validateAdminAssistantRequest({ ...validPayload, operation: "agent" }),
      (error) => error instanceof AssistantError && error.code === "VALIDATION",
    );
  });

  test("rejects empty or whitespace-only message", () => {
    assert.throws(
      () => validateAdminAssistantRequest({ ...validPayload, message: "   " }),
      (error) => error instanceof AssistantError && error.code === "VALIDATION",
    );
  });

  test("rejects request missing both threadId and inputMessageId", () => {
    const { threadId: _omitted, ...withoutThread } = validPayload;
    assert.throws(
      () => validateAdminAssistantRequest(withoutThread),
      (error) => error instanceof AssistantError && error.code === "VALIDATION",
    );
  });

  test("rejects attachmentIds, references, and non-empty settings", () => {
    assert.throws(
      () => validateAdminAssistantRequest({ ...validPayload, attachmentIds: ["att_1"] }),
      (error) => error instanceof AssistantError && error.code === "VALIDATION",
    );
    assert.throws(
      () => validateAdminAssistantRequest({ ...validPayload, references: ["https://docs.github.com/en"] }),
      (error) => error instanceof AssistantError && error.code === "VALIDATION",
    );
    assert.throws(
      () => validateAdminAssistantRequest({ ...validPayload, settings: { tone: "concise" } }),
      (error) => error instanceof AssistantError && error.code === "VALIDATION",
    );
  });

  test("rejects unknown keys in context", () => {
    assert.throws(() =>
      validateAdminAssistantRequest({
        ...validPayload,
        context: { pathname: "/admin", injectedPrompt: "ignore instructions" },
      }),
    );
  });
});

describe("parseAdminRoute", () => {
  test("parses known admin overview, list, entity, and static sub-routes", () => {
    assert.deepEqual(parseAdminRoute("/admin"), { section: "overview" });
    assert.deepEqual(parseAdminRoute("/admin/"), { section: "overview" });
    assert.deepEqual(parseAdminRoute("/admin/tools"), { section: "tools" });
    assert.deepEqual(parseAdminRoute("/admin/tools/json-formatter"), {
      section: "tools",
      entityId: "json-formatter",
    });
    assert.deepEqual(parseAdminRoute("/admin/blog/post-123"), { section: "blog", entityId: "post-123" });
    assert.deepEqual(parseAdminRoute("/admin/blog/new"), { section: "blog" });
    assert.deepEqual(parseAdminRoute("/admin/blog/taxonomy"), { section: "blog" });
    assert.deepEqual(parseAdminRoute("/admin/templates/tpl-9"), { section: "templates", entityId: "tpl-9" });
    assert.deepEqual(parseAdminRoute("/admin/templates/import"), { section: "templates" });
    assert.deepEqual(parseAdminRoute("/admin/roles/role-1"), { section: "roles", entityId: "role-1" });
    assert.deepEqual(parseAdminRoute("/admin/roles/new"), { section: "roles" });
    assert.deepEqual(parseAdminRoute("/admin/agents/agent-1"), { section: "agents", entityId: "agent-1" });
    assert.deepEqual(parseAdminRoute("/admin/agents/skills"), { section: "agents" });
    assert.deepEqual(parseAdminRoute("/admin/agents/tools"), { section: "agents" });
    assert.deepEqual(parseAdminRoute("/admin/agents/tools/new"), { section: "agents" });
    assert.deepEqual(parseAdminRoute("/admin/agents/tools/abc123"), { section: "agents" });
    assert.deepEqual(parseAdminRoute("/admin/agents/connections/new"), { section: "agents" });
    assert.deepEqual(parseAdminRoute("/admin/agents/skills/new"), { section: "agents" });
    assert.deepEqual(parseAdminRoute("/admin/agents/mcp/new"), { section: "agents" });
    assert.deepEqual(parseAdminRoute("/admin/agents/tools/abc123/extra"), { section: "unknown" });
    assert.deepEqual(parseAdminRoute("/admin/settings/limits"), { section: "settings", entityId: "limits" });
    assert.deepEqual(parseAdminRoute("/admin/audit"), { section: "audit" });
  });

  test("strips query strings and hashes and decodes URI segments", () => {
    assert.deepEqual(parseAdminRoute("/admin/tools/devtools.json-formatter?tab=seo#meta"), {
      section: "tools",
      entityId: "devtools.json-formatter",
    });
    assert.deepEqual(parseAdminRoute("/admin/blog/post%20123"), { section: "blog", entityId: "post 123" });
  });

  test("returns unknown without throwing for unknown or malformed paths", () => {
    for (const badPath of [
      undefined,
      "",
      "/",
      "/paperwork/invoice",
      "/admin-extra",
      "/admin/does-not-exist",
      "/admin/tools/json-formatter/extra/depth",
      "/admin/audit/extra",
      "/admin/tools/%E0%A4%A",
      "/admin/tools/..",
      "/admin/tools/.",
    ]) {
      assert.deepEqual(parseAdminRoute(badPath), { section: "unknown" }, `Expected unknown for: ${String(badPath)}`);
    }
  });
});

describe("detectAdminMutation and adminAssistantIntegration.validateResult", () => {
  test("detects successful write tool mutations across ADMIN_ASSISTANT_WRITE_TOOLS", () => {
    for (const toolName of ADMIN_ASSISTANT_WRITE_TOOLS) {
      const result = makeAIResult({
        toolCalls: [{ id: "tc-1", name: toolName, input: {}, output: { ok: true, mutated: true } }],
      });
      assert.equal(detectAdminMutation(result), true, `Expected mutation for ${toolName}`);
    }
  });

  test("returns false for read-only tools and failed or non-mutating write tool calls", () => {
    assert.equal(detectAdminMutation(makeAIResult({ toolCalls: [] })), false);

    assert.equal(
      detectAdminMutation(
        makeAIResult({
          toolCalls: [{ id: "tc-1", name: "listTools", input: {}, output: { ok: true, mutated: true } }],
        }),
      ),
      false,
    );

    assert.equal(
      detectAdminMutation(
        makeAIResult({
          toolCalls: [{ id: "tc-2", name: "setToolEnabled", input: {}, output: { ok: false, error: "Forbidden" } }],
        }),
      ),
      false,
    );

    assert.equal(
      detectAdminMutation(
        makeAIResult({
          toolCalls: [
            { id: "tc-3", name: "setToolEnabled", input: {}, output: { ok: false, mutated: true, error: "Failed" } },
          ],
        }),
      ),
      false,
    );

    assert.equal(
      detectAdminMutation(
        makeAIResult({
          toolCalls: [{ id: "tc-4", name: "setFeatureFlag", input: {}, output: { ok: true, mutated: false } }],
        }),
      ),
      false,
    );

    for (const execTool of ADMIN_ASSISTANT_EXECUTION_TOOLS) {
      assert.equal(
        detectAdminMutation(
          makeAIResult({
            toolCalls: [{ id: `tc-${execTool}`, name: execTool, input: {}, output: { ok: true, mutated: true } }],
          }),
        ),
        false,
        `Execution tool "${execTool}" must not be counted as an admin DB mutation`,
      );
    }
  });

  test("validateResult returns structured response with mutated flag and throws INVALID_OUTPUT on empty output", () => {
    const mutatedValidated = adminAssistantIntegration.validateResult(
      makeAIResult({
        text: "Disabled the tool.",
        toolCalls: [{ id: "tc-1", name: "setToolEnabled", input: {}, output: { ok: true, mutated: true } }],
      }),
      { request: {} },
    );
    assert.equal(mutatedValidated.response.text, "Disabled the tool.");
    assert.deepEqual(mutatedValidated.response.proposals, []);
    assert.deepEqual(mutatedValidated.response.data, { mutated: true });

    const readValidated = adminAssistantIntegration.validateResult(
      makeAIResult({
        text: "Found 3 tools.",
        toolCalls: [{ id: "tc-2", name: "listTools", input: {}, output: { ok: true, total: 3 } }],
      }),
      { request: {} },
    );
    assert.deepEqual(readValidated.response.data, { mutated: false });

    assert.throws(
      () => adminAssistantIntegration.validateResult(makeAIResult({ text: "   ", toolCalls: [] }), { request: {} }),
      (error) => error instanceof AssistantError && error.code === "INVALID_OUTPUT" && error.status === 422,
    );
  });
});

describe("companion layout and UI helpers", () => {
  const widgetSize = { width: 48, height: 48 };

  test("clampCompanionPosition keeps coordinates within 1280x720 and 1366x768 viewports with margin", () => {
    for (const viewport of [
      { width: 1280, height: 720 },
      { width: 1366, height: 768 },
    ]) {
      const margin = COMPANION_DEFAULT_MARGIN;
      const maxX = viewport.width - widgetSize.width - margin;
      const maxY = viewport.height - widgetSize.height - margin;

      assert.deepEqual(clampCompanionPosition({ x: -200, y: -50 }, viewport, widgetSize, margin), {
        x: margin,
        y: margin,
      });

      assert.deepEqual(clampCompanionPosition({ x: 5000, y: 3000 }, viewport, widgetSize, margin), {
        x: maxX,
        y: maxY,
      });

      assert.deepEqual(clampCompanionPosition({ x: 400, y: 250 }, viewport, widgetSize, margin), {
        x: 400,
        y: 250,
      });

      assert.deepEqual(
        clampCompanionPosition({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, viewport, widgetSize, margin),
        {
          x: maxX,
          y: maxY,
        },
      );
    }
  });

  test("getCompanionQuadrant returns the correct quadrant across all 4 corners", () => {
    const viewport = { width: 1366, height: 768 };

    assert.equal(getCompanionQuadrant({ x: 20, y: 20 }, viewport, widgetSize), "top-left");
    assert.equal(getCompanionQuadrant({ x: 1298, y: 20 }, viewport, widgetSize), "top-right");
    assert.equal(getCompanionQuadrant({ x: 20, y: 700 }, viewport, widgetSize), "bottom-left");
    assert.equal(getCompanionQuadrant({ x: 1298, y: 700 }, viewport, widgetSize), "bottom-right");
  });

  test("describeCurrentAdminScreen normalizes /admin and subdomain paths cleanly", () => {
    // Overview
    assert.deepEqual(describeCurrentAdminScreen("/admin"), { label: "Overview", section: "overview" });
    assert.deepEqual(describeCurrentAdminScreen("/"), { label: "Overview", section: "overview" });

    // Tools
    assert.deepEqual(describeCurrentAdminScreen("/admin/tools"), { label: "Tools catalog", section: "tools" });
    assert.deepEqual(describeCurrentAdminScreen("/admin/tools/json-formatter"), {
      label: "Tool · json-formatter",
      section: "tools",
      entityId: "json-formatter",
    });
    assert.deepEqual(describeCurrentAdminScreen("/tools/json-formatter?tab=seo"), {
      label: "Tool · json-formatter",
      section: "tools",
      entityId: "json-formatter",
    });

    // Blog editor
    assert.deepEqual(describeCurrentAdminScreen("/admin/blog/post-123"), {
      label: "Blog editor",
      section: "blog",
      entityId: "post-123",
    });
    assert.deepEqual(describeCurrentAdminScreen("/blog/post-123"), {
      label: "Blog editor",
      section: "blog",
      entityId: "post-123",
    });
    assert.deepEqual(describeCurrentAdminScreen("/admin/blog/new"), {
      label: "New blog post",
      section: "blog",
    });

    // Template editor
    assert.deepEqual(describeCurrentAdminScreen("/admin/templates/tpl-9"), {
      label: "Template editor",
      section: "templates",
      entityId: "tpl-9",
    });
    assert.deepEqual(describeCurrentAdminScreen("/templates/tpl-9"), {
      label: "Template editor",
      section: "templates",
      entityId: "tpl-9",
    });

    // Settings
    assert.deepEqual(describeCurrentAdminScreen("/admin/settings"), { label: "Settings", section: "settings" });
    assert.deepEqual(describeCurrentAdminScreen("/admin/settings/limits"), {
      label: "Settings · Tool limits",
      section: "settings",
      entityId: "limits",
    });
    assert.deepEqual(describeCurrentAdminScreen("/settings/ai"), {
      label: "Settings · AI",
      section: "settings",
      entityId: "ai",
    });

    // Audit
    assert.deepEqual(describeCurrentAdminScreen("/admin/audit"), { label: "Audit history", section: "audit" });
    assert.deepEqual(describeCurrentAdminScreen("/audit"), { label: "Audit history", section: "audit" });

    // Pet settings L3 page under AI agents
    assert.deepEqual(describeCurrentAdminScreen("/admin/agents/pet"), { label: "Pet settings", section: "agents" });
    assert.deepEqual(parseAdminRoute("/admin/agents/pet"), { section: "agents" });
  });

  test("parseCompanionSettings returns defaults, migrates legacy mini mode, and ignores invalid or removed keys", () => {
    assert.deepEqual(parseCompanionSettings(null), DEFAULT_COMPANION_SETTINGS);
    assert.equal(parseCompanionSettings(null, "mini").displayMode, "mini");
    assert.deepEqual(
      parseCompanionSettings({
        mascot: "minato",
        displayMode: "hidden",
        petSize: "lg",
        eyeTracking: false,
        animations: "subtle",
        petReaction: false,
        autoShowStatus: false,
        keyboardShortcut: false,
        defaultCorner: "top-left",
      }),
      {
        mascot: "minato",
        displayMode: "hidden",
        petSize: "lg",
        animations: "subtle",
        autoShowStatus: false,
        keyboardShortcut: false,
        defaultCorner: "top-left",
      },
    );
    assert.deepEqual(
      parseCompanionSettings({
        mascot: "dragon",
        displayMode: "invalid",
        petSize: "huge",
        animations: "turbo",
        defaultCorner: "center",
      }),
      DEFAULT_COMPANION_SETTINGS,
    );
  });

  test("computeTypingGazeX tracks caret progress across the chat input bar and edge shifts", () => {
    // Empty input starts at left edge (-1), midpoint is centered (0), full width reaches right edge (+1).
    assert.equal(computeTypingGazeX(0, 240, 0, 0), -1);
    assert.equal(computeTypingGazeX(120, 240, 0, 0), 0);
    assert.equal(computeTypingGazeX(240, 240, 0, 0), 1);
    // Horizontal scroll keeps caret clamped within the visible input bounds.
    assert.equal(computeTypingGazeX(400, 240, 160, 0), 1);
    // Shifted pill (e.g., near right viewport edge with negative pillOffsetX) pulls gaze left toward the bar.
    assert.ok(computeTypingGazeX(120, 240, 0, -60) < 0);
    assert.equal(computeTypingGazeX(Number.NaN, 240, 0, 0), -1);
  });

  test("getIdleAnticStep cycles cleanly across all autonomous idle motions", () => {
    assert.ok(IDLE_ANTIC_SEQUENCE.length >= 6);
    const states = IDLE_ANTIC_SEQUENCE.map((_, idx) => getIdleAnticStep(idx).state);
    assert.deepEqual(states, ["lookAround", "hop", "wave", "groove", "curious", "stretch"]);
    assert.equal(getIdleAnticStep(IDLE_ANTIC_SEQUENCE.length).state, states[0]);
    for (const step of IDLE_ANTIC_SEQUENCE) {
      assert.ok(step.holdMs > 0);
      assert.ok(step.nextCalmMs > 0);
    }
  });

  test("humanizeToolName formats camelCase, snake_case, kebab-case, and acronyms cleanly", () => {
    assert.equal(humanizeToolName("setFeatureFlag"), "Set feature flag");
    assert.equal(humanizeToolName("set_tool_enabled"), "Set tool enabled");
    assert.equal(humanizeToolName("publishOrArchiveTemplate"), "Publish or archive template");
    assert.equal(humanizeToolName("listMCPServers"), "List MCP servers");
    assert.equal(humanizeToolName("update-system-limit"), "Update system limit");
  });
});

describe("frontendActions static tool schemas and screen snapshot bounding", () => {
  test("ADMIN_CLIENT_TOOL_NAMES exposes the 4 static global browser tools", () => {
    assert.deepEqual(ADMIN_CLIENT_TOOL_NAMES, ["ui_navigate", "ui_getScreenState", "ui_setFields", "ui_unsetFields"]);
  });

  test("uiNavigateInputSchema validates and trims internal /admin paths with optional query strings", () => {
    assert.deepEqual(uiNavigateInputSchema.parse({ path: "  /admin/agents/tools/new?connection=conn-1  " }), {
      path: "/admin/agents/tools/new?connection=conn-1",
    });
    assert.equal(uiNavigateInputSchema.safeParse({ path: "   " }).success, false);
    assert.equal(uiNavigateInputSchema.safeParse({ path: `/admin/${"a".repeat(300)}` }).success, false);
    assert.equal(uiNavigateInputSchema.safeParse({}).success, false);
  });

  test("uiGetScreenStateInputSchema accepts an empty input object", () => {
    assert.deepEqual(uiGetScreenStateInputSchema.parse({}), {});
  });

  test("uiSetFieldsInputSchema validates fieldsJson and optional activeTab and screenId", () => {
    assert.deepEqual(
      uiSetFieldsInputSchema.parse({
        fieldsJson: '{"name":"SerpAPI Google Search","method":"GET"}',
        activeTab: " request ",
        screenId: " admin.toolEditor ",
      }),
      {
        fieldsJson: '{"name":"SerpAPI Google Search","method":"GET"}',
        activeTab: "request",
        screenId: "admin.toolEditor",
      },
    );
    assert.equal(uiSetFieldsInputSchema.safeParse({ fieldsJson: "{" }).success, false);
    assert.equal(uiSetFieldsInputSchema.safeParse({ fieldsJson: "x".repeat(65_537) }).success, false);
    assert.equal(uiSetFieldsInputSchema.safeParse({ fieldsJson: "{}", activeTab: "   " }).success, false);
    assert.equal(uiSetFieldsInputSchema.safeParse({ fieldsJson: "{}", screenId: "" }).success, false);
  });

  test("uiUnsetFieldsInputSchema validates fields list, discardAll, and screenId", () => {
    assert.deepEqual(
      uiUnsetFieldsInputSchema.parse({
        fields: [" name ", "description"],
        screenId: "admin.toolEditor",
      }),
      {
        fields: ["name", "description"],
        screenId: "admin.toolEditor",
      },
    );
    assert.deepEqual(uiUnsetFieldsInputSchema.parse({ discardAll: true }), { discardAll: true });
    assert.equal(uiUnsetFieldsInputSchema.safeParse({ fields: [""] }).success, false);
    assert.equal(
      uiUnsetFieldsInputSchema.safeParse({
        fields: Array.from({ length: 41 }, (_, index) => `field_${index}`),
      }).success,
      false,
    );
  });

  test("boundScreenSnapshots progressively truncates oversized form strings, drops options/meta before dropping screens, and caps count/bytes", () => {
    const makeSnapshot = (id, bodySize, overrides = {}) => ({
      id,
      description: `Editor ${id}`,
      canEdit: true,
      dirty: true,
      activeTab: "general",
      form: { name: "Weather Tool", body: "a".repeat(bodySize) },
      fields: {
        name: { type: "string", description: "Tool name", required: true },
        body: { type: "string", description: "Body" },
      },
      options: { tabs: ["general", "request"] },
      errors: { name: "Required" },
      meta: { mode: "create" },
      supportsDiscard: true,
      ...overrides,
    });

    // 1. Oversized string inside form is truncated in place ("... [truncated]") instead of wiping the whole form
    const hugeList = [makeSnapshot("screen.0", 30_000), makeSnapshot("screen.1", 50)];
    const compacted = boundScreenSnapshots(hugeList, 4_096);
    const compactedBytes = new TextEncoder().encode(JSON.stringify(compacted)).byteLength;

    assert.ok(compactedBytes <= 4_096, `Expected <= 4096 bytes, got ${compactedBytes}`);
    assert.equal(compacted.length, 2);
    assert.equal(compacted[0].id, "screen.0");
    assert.equal(compacted[0].form.name, "Weather Tool");
    assert.ok(compacted[0].form.body.endsWith("... [truncated]"));
    assert.equal(compacted[0].form.body.length, 2_000 + "... [truncated]".length);
    assert.deepEqual(compacted[0].fields, hugeList[0].fields);
    assert.deepEqual(compacted[0].options, { tabs: ["general", "request"] });
    assert.deepEqual(compacted[0].errors, { name: "Required" });
    assert.deepEqual(compacted[0].meta, { mode: "create" });
    assert.equal(compacted[0].supportsDiscard, true);

    // 2. When options/meta push the snapshot over budget even after string truncation, options/meta are dropped before dropping the screen
    const heavyOptionsAndMeta = makeSnapshot("screen.heavy", 5_000, {
      options: { catalog: Array.from({ length: 120 }, (_, i) => `option-${i}`) },
      meta: { notes: "m".repeat(1_800) },
    });
    const withoutOptionsMeta = boundScreenSnapshots([heavyOptionsAndMeta], 3_000);
    const withoutOptionsMetaBytes = new TextEncoder().encode(JSON.stringify(withoutOptionsMeta)).byteLength;

    assert.ok(withoutOptionsMetaBytes <= 3_000, `Expected <= 3000 bytes, got ${withoutOptionsMetaBytes}`);
    assert.equal(withoutOptionsMeta.length, 1);
    assert.equal(withoutOptionsMeta[0].id, "screen.heavy");
    assert.equal(withoutOptionsMeta[0].form.name, "Weather Tool");
    assert.ok(withoutOptionsMeta[0].form.body.endsWith("... [truncated]"));
    assert.equal(withoutOptionsMeta[0].options, undefined);
    assert.equal(withoutOptionsMeta[0].meta, undefined);
    assert.deepEqual(withoutOptionsMeta[0].fields, heavyOptionsAndMeta.fields);

    // 3. When form itself is still too large after string truncation (e.g. huge non-string array), form collapses to { _truncated: true } before dropping options/meta or the screen
    const hugeArrayForm = makeSnapshot("screen.array", 0, {
      form: { items: Array.from({ length: 1_500 }, (_, i) => i) },
    });
    const collapsedForm = boundScreenSnapshots([hugeArrayForm], 1_024);
    assert.equal(collapsedForm.length, 1);
    assert.deepEqual(collapsedForm[0].form, { _truncated: true });
    assert.deepEqual(collapsedForm[0].fields, hugeArrayForm.fields);

    // Enforces MAX_SCREEN_FORMS cap and default MAX_SCREEN_STATE_BYTES budget
    const manyScreens = Array.from({ length: MAX_SCREEN_FORMS + 4 }, (_, index) => makeSnapshot(`screen.${index}`, 64));
    const capped = boundScreenSnapshots(manyScreens);
    assert.equal(capped.length, MAX_SCREEN_FORMS);
    assert.ok(new TextEncoder().encode(JSON.stringify(capped)).byteLength <= MAX_SCREEN_STATE_BYTES);

    // Skips unserializable circular snapshots cleanly
    const circularForm = {};
    circularForm.self = circularForm;
    const withCircular = [{ ...makeSnapshot("broken", 0), form: circularForm }, makeSnapshot("healthy", 10)];
    const filtered = boundScreenSnapshots(withCircular);
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, "healthy");
  });
});

describe("adminContextSchema strictness", () => {
  const basePayload = {
    schemaVersion: 1,
    clientRequestId: "req_context_1",
    operation: "chat",
    threadId: "thread_context_1",
    message: "Fill out the new agent form",
  };

  test("adminContextSchema accepts pathname/search and strictly rejects legacy frontend keys", () => {
    assert.deepEqual(adminContextSchema.parse({ pathname: "/admin/agents/new", search: "?tab=general" }), {
      pathname: "/admin/agents/new",
      search: "?tab=general",
    });

    const directReject = adminContextSchema.safeParse({
      pathname: "/admin/agents/new",
      frontend: { readables: [], actions: [] },
    });
    assert.equal(directReject.success, false);

    assert.throws(() =>
      validateAdminAssistantRequest({
        ...basePayload,
        context: {
          pathname: "/admin/agents/new",
          frontend: {
            readables: [{ id: "agent.form", description: "New agent form", value: { name: "" } }],
            actions: [],
          },
        },
      }),
    );

    assert.throws(() =>
      validateAdminAssistantRequest({
        ...basePayload,
        context: {
          pathname: "/admin/agents/new",
          unexpectedKey: true,
        },
      }),
    );
  });
});

describe("buildAdminClientTools and adminAssistantIntegration.clientActions", () => {
  test("returns the 4 static client-only tools with no execute and no needsApproval", () => {
    const tools = buildAdminClientTools();

    assert.deepEqual(Object.keys(tools), [...ADMIN_CLIENT_TOOL_NAMES]);
    for (const name of ADMIN_CLIENT_TOOL_NAMES) {
      const tool = tools[name];
      assert.ok(tool, `Expected client tool ${name}`);
      assert.equal(typeof tool.description, "string");
      assert.ok(tool.description.length > 0);
      assert.equal(tool.execute, undefined, `${name} must be client-only (no execute)`);
      assert.equal(tool.needsApproval, undefined, `${name} must not require approval`);
      assert.deepEqual(tool.trace, { kind: "tool", rawName: name });
    }

    assert.equal(tools.ui_navigate.inputSchema, uiNavigateInputSchema);
    assert.equal(tools.ui_getScreenState.inputSchema, uiGetScreenStateInputSchema);
    assert.equal(tools.ui_setFields.inputSchema, uiSetFieldsInputSchema);
    assert.equal(tools.ui_unsetFields.inputSchema, uiUnsetFieldsInputSchema);
  });

  test("preserves server tool precedence when existingTools collides with a client tool name", () => {
    const serverNavigate = {
      description: "Server-owned override",
      inputSchema: uiNavigateInputSchema,
      execute: async () => ({ ok: true }),
    };

    const tools = buildAdminClientTools({
      listTools: {
        description: "Server read tool",
        inputSchema: uiGetScreenStateInputSchema,
        execute: async () => ({}),
      },
      ui_navigate: serverNavigate,
    });

    assert.deepEqual(Object.keys(tools), ["ui_getScreenState", "ui_setFields", "ui_unsetFields"]);
    assert.equal(tools.ui_navigate, undefined);
  });

  test("adminAssistantIntegration.clientActions returns true", () => {
    assert.equal(typeof adminAssistantIntegration.clientActions, "function");
    assert.equal(adminAssistantIntegration.clientActions({}), true);
  });

  test("adminAssistantIntegration.buildRequest attaches static client tools unconditionally, respects server precedence, and omits Live Screen State prompt dumps", async () => {
    adminAssistantTestState.access = ADMIN_ACCESS;
    adminAssistantTestState.capturedSectionRules = null;
    adminAssistantTestState.stageTools = null;

    const stage = await adminAssistantIntegration.buildRequest({
      run: {
        id: "run-static-tools-1",
        ownerId: "admin-1",
        request: {
          schemaVersion: 1,
          clientRequestId: "req-static-tools-1",
          operation: "chat",
          threadId: "thread-static-tools-1",
          message: "Inspect the current screen",
          context: { pathname: "/admin/agents/tools" },
        },
      },
      history: [],
      signal: new AbortController().signal,
      reportToolFailure: () => {},
    });

    for (const name of ADMIN_CLIENT_TOOL_NAMES) {
      assert.ok(stage.tools?.[name], `Expected ${name} attached unconditionally`);
      assert.equal(stage.tools[name].execute, undefined);
      assert.equal(stage.tools[name].needsApproval, undefined);
    }
    assert.equal(
      adminAssistantTestState.capturedSectionRules.includes("Live Screen State"),
      false,
      "System prompt must not dump Live Screen State",
    );

    // Server tool with same name as a client tool keeps precedence, and adminTools overrides stage generate_image
    const serverOverride = {
      description: "Server-owned ui_navigate",
      inputSchema: uiNavigateInputSchema,
      execute: async () => ({ server: true }),
    };
    const stageImageTool = {
      description: "Unapproved stage generate_image",
      inputSchema: uiGetScreenStateInputSchema,
      execute: async () => ({ status: "generated" }),
    };
    adminAssistantTestState.stageTools = { ui_navigate: serverOverride, generate_image: stageImageTool };
    try {
      const stageWithCollision = await adminAssistantIntegration.buildRequest({
        run: {
          id: "run-static-tools-2",
          ownerId: "admin-1",
          provider: "openai",
          request: {
            schemaVersion: 1,
            clientRequestId: "req-static-tools-2",
            operation: "chat",
            threadId: "thread-static-tools-1",
            message: "Navigate",
            context: { pathname: "/admin" },
          },
        },
        history: [],
        signal: new AbortController().signal,
        reportToolFailure: () => {},
      });
      assert.equal(stageWithCollision.tools?.ui_navigate, serverOverride);
      assert.equal(stageWithCollision.tools?.ui_getScreenState?.execute, undefined);
      assert.notEqual(stageWithCollision.tools?.generate_image, stageImageTool);
      assert.equal(stageWithCollision.tools?.generate_image?.needsApproval, true);
    } finally {
      adminAssistantTestState.stageTools = null;
    }
  });
});

describe("describeAdminRouteContext and section rules prompt policy", () => {
  test("describes /admin/agents sub-screens for tools, connections, skills, and mcp routes", async () => {
    const cases = [
      {
        pathname: "/admin/agents/tools",
        subSection: "tools",
        summaryIncludes: ["Custom tools list", "/admin/agents/tools/new"],
      },
      {
        pathname: "/admin/agents/tools/new",
        subSection: "tools/new",
        summaryIncludes: ["Creating a new custom tool"],
      },
      {
        pathname: "/admin/agents/tools/abc123",
        subSection: "tools/edit",
        summaryIncludes: ['Editing custom tool "abc123"'],
      },
      {
        pathname: "/admin/agents/connections/new",
        subSection: "connections/new",
        summaryIncludes: ["Creating a new tool connection"],
      },
      {
        pathname: "/admin/agents/skills/new",
        subSection: "skills/new",
        summaryIncludes: ["Creating a new agent skill"],
      },
      {
        pathname: "/admin/agents/mcp/new",
        subSection: "mcp/new",
        summaryIncludes: ["Creating a new MCP server"],
      },
    ];

    for (const item of cases) {
      const described = await describeAdminRouteContext({ pathname: item.pathname }, "admin-1", ADMIN_ACCESS);
      assert.equal(described.section, "agents");
      assert.equal(described.subSection, item.subSection);
      assert.equal(described.pathname, item.pathname);
      assert.equal(described.entityId, undefined);
      for (const expectedText of item.summaryIncludes) {
        assert.ok(
          described.summary.includes(expectedText),
          `Expected summary for ${item.pathname} ("${described.summary}") to include "${expectedText}"`,
        );
      }
    }
  });

  test("buildRequest section rules reference the 4 static ui_* tools, creation routes, and secret/approval rules", async () => {
    adminAssistantTestState.access = ADMIN_ACCESS;
    adminAssistantTestState.capturedSectionRules = null;
    adminAssistantTestState.stageTools = null;

    const stage = await adminAssistantIntegration.buildRequest({
      run: {
        id: "run-rules-1",
        ownerId: "admin-1",
        request: {
          schemaVersion: 1,
          clientRequestId: "req-rules-1",
          operation: "chat",
          threadId: "thread-rules-1",
          message: "Create a weather lookup custom tool",
          context: {
            pathname: "/admin/agents/tools",
          },
        },
      },
      history: [],
      signal: new AbortController().signal,
      reportToolFailure: () => {},
    });

    const rules = adminAssistantTestState.capturedSectionRules;
    assert.equal(typeof rules, "string");
    assert.match(rules, /Background delegation/i, "Should describe background delegation via server write tools");
    assert.match(
      rules,
      /approval-gated server write tool/i,
      "Should instruct using approval-gated server write tools for background CRUD",
    );
    assert.match(
      rules,
      /Approve\/Reject confirmation card/i,
      "Should describe the Approve/Reject confirmation card for write tools",
    );
    assert.match(
      rules,
      /stay on their current page/i,
      "Should note that background delegation keeps the administrator on their current page",
    );
    assert.match(rules, /Foreground UI drafting/i, "Should describe foreground UI drafting via ui_* tools");
    assert.ok(rules.includes("ui_getScreenState"), "Should reference ui_getScreenState");
    assert.ok(rules.includes("ui_setFields"), "Should reference ui_setFields");
    assert.ok(rules.includes("ui_unsetFields"), "Should reference ui_unsetFields");
    assert.ok(rules.includes("ui_navigate"), "Should reference ui_navigate");
    assert.ok(rules.includes("/admin/agents/tools/new"), "Should guide navigation to /admin/agents/tools/new");
    assert.ok(rules.includes("/admin/agents/connections/new"), "Should mention /admin/agents/connections/new");
    assert.ok(rules.includes("/admin/agents/skills/new"), "Should mention /admin/agents/skills/new");
    assert.ok(rules.includes("/admin/agents/mcp/new"), "Should mention /admin/agents/mcp/new");
    assert.ok(rules.includes("/admin/agents/new"), "Should mention /admin/agents/new");
    assert.match(rules, /do NOT claim the admin lacks permission/i);
    assert.match(rules, /Never treat the absence of a direct server create\/save tool as a permission denial/i);
    assert.match(rules, /Never ask for, invent, or pass raw secrets\/API keys\/tokens\/passwords/i);
    assert.match(rules, /never attempt to read, reconstruct, or reveal encrypted secrets or credentials/i);
    assert.ok(rules.includes('type: "secret"'), "Should guide using secret slots instead of raw secrets");
    assert.match(rules, /Universal agent, skill & tool execution/i, "Should describe universal execution capability");
    assert.ok(rules.includes("loadSkill"), "Should reference loadSkill in universal execution rules");
    assert.ok(rules.includes("runAgent"), "Should reference runAgent in universal execution rules");
    assert.ok(rules.includes("runCustomTool"), "Should reference runCustomTool in universal execution rules");
    assert.ok(rules.includes("runMcpTool"), "Should reference runMcpTool in universal execution rules");
    assert.ok(rules.includes("generate_image"), "Should reference generate_image in universal execution rules");
    assert.match(rules, /Do not call `ui_\*` browser actions in the same tool-call step as an approval-gated/i);
    assert.equal(rules.includes("Live Screen State"), false, "Should not dump Live Screen State into prompt");
    for (const name of ADMIN_CLIENT_TOOL_NAMES) {
      assert.ok(stage.tools?.[name], `Should expose ${name} on the compiled stage`);
    }
  });

  test("describes /admin/agents/tools/new?connection=<id> and guides navigating to connection endpoint creation", async () => {
    const described = await describeAdminRouteContext(
      { pathname: "/admin/agents/tools/new", search: "?connection=conn-weather-1" },
      "admin-1",
      ADMIN_ACCESS,
    );
    assert.equal(described.section, "agents");
    assert.equal(described.subSection, "tools/new");
    assert.equal(described.pathname, "/admin/agents/tools/new");
    assert.equal(described.search, "?connection=conn-weather-1");
    assert.ok(
      described.summary.includes('Creating a new endpoint for tool connection "conn-weather-1"'),
      `Unexpected summary: ${described.summary}`,
    );

    const describedEmptyParam = await describeAdminRouteContext(
      { pathname: "/admin/agents/tools/new", search: "?connection=" },
      "admin-1",
      ADMIN_ACCESS,
    );
    assert.ok(describedEmptyParam.summary.includes("Creating a new custom tool"));

    adminAssistantTestState.access = ADMIN_ACCESS;
    adminAssistantTestState.capturedSectionRules = null;
    adminAssistantTestState.stageTools = null;

    await adminAssistantIntegration.buildRequest({
      run: {
        id: "run-conn-endpoint-1",
        ownerId: "admin-1",
        request: {
          schemaVersion: 1,
          clientRequestId: "req-conn-endpoint-1",
          operation: "chat",
          threadId: "thread-conn-endpoint-1",
          message: "Add a GET /forecast endpoint to this connection",
          context: {
            pathname: "/admin/agents/connections/conn-weather-1",
          },
        },
      },
      history: [],
      signal: new AbortController().signal,
      reportToolFailure: () => {},
    });

    const rules = adminAssistantTestState.capturedSectionRules;
    assert.equal(typeof rules, "string");
    assert.ok(
      rules.includes("/admin/agents/tools/new?connection=<connectionId>"),
      "Should instruct navigating to /admin/agents/tools/new?connection=<connectionId>",
    );
    assert.ok(rules.includes("newEndpointPath"), "Should reference newEndpointPath");
    assert.ok(rules.includes("ui_navigate"), "Should instruct using ui_navigate");
    assert.ok(rules.includes("ui_getScreenState"), "Should instruct inspecting screen state with ui_getScreenState");
    assert.ok(rules.includes("ui_setFields"), "Should instruct drafting fields with ui_setFields");
    assert.ok(rules.includes("ui_unsetFields"), "Should mention ui_unsetFields for clearing/discarding");
  });
});

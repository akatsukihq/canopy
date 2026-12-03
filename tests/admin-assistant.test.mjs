import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { AGENT_SECTION_LABELS, AGENT_SECTIONS } from "../lib/agents/types.ts";
import { ADMIN_ASSISTANT_WRITE_TOOLS, buildAdminAssistantTools } from "../lib/admin/assistantTools.ts";
import {
  adminAssistantIntegration,
  detectAdminMutation,
  parseAdminRoute,
  validateAdminAssistantRequest,
} from "../lib/admin/adminAssistant.ts";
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
import { humanizeToolName } from "../components/assistant/ApprovalCard.tsx";

const EXPECTED_READ_TOOLS = [
  "getBlogPost",
  "getRole",
  "getSettingsOverview",
  "getTemplate",
  "getTool",
  "listAgentsAndResources",
  "listBlogPosts",
  "listFeatures",
  "listRoles",
  "listTemplates",
  "listTools",
  "listUsers",
  "queryAuditLog",
  "searchAdmin",
];

const EXPECTED_WRITE_TOOLS = [
  "assignUserRoles",
  "createBlogDraft",
  "publishOrArchiveTemplate",
  "setAgentEnabled",
  "setBlogPostState",
  "setFeatureFlag",
  "setToolArchived",
  "setToolEnabled",
  "setUserStatus",
  "updateSystemLimit",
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

  test("actor with ADMIN_ACCESS gets all expected read and write tools and enforces the needsApproval invariant", () => {
    const tools = buildAdminAssistantTools({
      actorUserId: "admin-1",
      access: ADMIN_ACCESS,
      reportToolFailure,
    });

    const allNames = Object.keys(tools).sort();
    const expectedAll = [...EXPECTED_READ_TOOLS, ...EXPECTED_WRITE_TOOLS].sort();
    assert.deepEqual(allNames, expectedAll);
    assert.deepEqual([...ADMIN_ASSISTANT_WRITE_TOOLS].sort(), EXPECTED_WRITE_TOOLS);

    for (const [name, tool] of Object.entries(tools)) {
      if (ADMIN_ASSISTANT_WRITE_TOOLS.has(name)) {
        assert.equal(tool.needsApproval, true, `Write tool "${name}" MUST require approval`);
      } else {
        assert.equal(tool.needsApproval, false, `Read tool "${name}" MUST NOT require approval`);
      }
    }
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

  test("parseCompanionSettings returns defaults, migrates legacy mini mode, and ignores invalid values", () => {
    assert.deepEqual(parseCompanionSettings(null), DEFAULT_COMPANION_SETTINGS);
    assert.equal(parseCompanionSettings(null, "mini").displayMode, "mini");
    assert.deepEqual(
      parseCompanionSettings({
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
        displayMode: "hidden",
        petSize: "lg",
        eyeTracking: false,
        animations: "subtle",
        petReaction: false,
        autoShowStatus: false,
        keyboardShortcut: false,
        defaultCorner: "top-left",
      },
    );
    assert.deepEqual(
      parseCompanionSettings({
        displayMode: "invalid",
        petSize: "huge",
        animations: "turbo",
        defaultCorner: "center",
        eyeTracking: "yes",
      }),
      DEFAULT_COMPANION_SETTINGS,
    );
  });

  test("humanizeToolName formats camelCase, snake_case, kebab-case, and acronyms cleanly", () => {
    assert.equal(humanizeToolName("setFeatureFlag"), "Set feature flag");
    assert.equal(humanizeToolName("set_tool_enabled"), "Set tool enabled");
    assert.equal(humanizeToolName("publishOrArchiveTemplate"), "Publish or archive template");
    assert.equal(humanizeToolName("listMCPServers"), "List MCP servers");
    assert.equal(humanizeToolName("update-system-limit"), "Update system limit");
  });
});

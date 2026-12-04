/**
 * Server-only RBAC-gated, audited, secret-safe CRUD tools for AI Agents & Resources
 * (Agents, Skills, Custom AI Tools, Tool Connections, and MCP Servers).
 * Read tools auto-run (needsApproval: false) and never return encrypted or plaintext secrets.
 * Write tools ALWAYS set needsApproval: true, never accept raw secrets, and write audit logs.
 */
import "server-only";
import { z } from "zod";
import { aiToolsTable, asc, db, eq } from "../../db/index.ts";
import { AI_EFFORTS, type AITool } from "../ai/types.ts";
import { hasPermission } from "../authorization/index.ts";
import { humanizeName } from "../observability/langfuse.ts";
import { appHref } from "../routing/subdomains.ts";
import { builtinTools } from "../agents/builtinTools.ts";
import { runCompiledAgent } from "../agents/compile.ts";
import { MAX_TOOL_OUTPUT_BYTES, assertPublicMcpUrl, mcpToolName, openMcpTools, truncateUtf8 } from "../agents/mcp.ts";
import {
  assertHeadersAllowedForUrl,
  createAgent,
  createMcpServer,
  createSkill,
  deleteAgent,
  deleteMcpServer,
  deleteSkill,
  getAgent,
  getMcpServer,
  getSkill,
  listAgents,
  listMcpServers,
  listSkills,
  loadAgentRuntime,
  loadMcpServerRuntime,
  updateAgent,
  updateMcpServer,
  updateSkill,
} from "../agents/store.ts";
import {
  AGENT_SECTIONS,
  BUILTIN_TOOLS,
  MAX_PIPELINE_STEPS,
  SUBAGENT_MODES,
  agentInputSchema,
  mcpServerInputSchema,
  skillInputSchema,
  type AgentConnectionInput,
  type AgentToolInput,
} from "../agents/types.ts";
import {
  CODE_TOOL_LANGUAGES,
  DEFAULT_HTTP_TIMEOUT_MS,
  HTTP_METHODS,
  OUTPUT_PARSERS,
  TOOL_INPUT_TYPES,
  TOOL_KINDS,
  toolInputSchema,
  type HttpToolConfig,
  type ToolInputField,
} from "../agents/toolTypes.ts";
import { bindConnection, toolConnectionInputSchema } from "../agents/toolConnections.ts";
import { runCustomTool as executeCustomTool } from "../agents/toolRuntime.ts";
import {
  createConnection,
  createTool,
  deleteConnection,
  deleteTool,
  getConnection,
  getTool,
  listConnections,
  listTools as listCustomTools,
  loadSharedSecrets,
  updateConnection,
  updateTool,
} from "../agents/toolStore.ts";
import { writeAudit } from "./adminMutations.ts";
import { requirePermission } from "./queries.ts";
import type { AdminAssistantToolContext } from "./assistantTools.ts";

/** Exact list of write tool names exposed by the admin agent resource builder. */
export const ADMIN_AGENT_WRITE_TOOLS = [
  "saveAgent",
  "saveSkill",
  "saveCustomTool",
  "saveToolConnection",
  "saveMcpServer",
  "deleteAgentResource",
] as const;

/** Exact list of approval-gated on-demand execution tools exposed by the admin agent resource builder. */
export const ADMIN_AGENT_EXECUTION_TOOLS = ["runAgent", "runCustomTool", "runMcpTool", "generate_image"] as const;

const MAX_AGENT_RUNS = 8;

function mergeSignals(parent?: AbortSignal, local?: AbortSignal): AbortSignal {
  if (parent && local) return AbortSignal.any([parent, local]);
  return parent ?? local ?? new AbortController().signal;
}

function boundToolResult(value: unknown, maxBytes: number): unknown {
  if (typeof value === "string") return truncateUtf8(value, maxBytes);
  if (value === null || value === undefined || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return null;
  if (Buffer.byteLength(serialized) <= maxBytes) return value;
  return truncateUtf8(serialized, maxBytes);
}

export function safeError(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues
      .map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
      .join("; ");
  }
  return error instanceof Error ? error.message : "Operation failed.";
}

export function withTrace(name: string, tool: AITool): AITool {
  return {
    ...tool,
    trace: tool.trace ?? {
      displayName: `Admin tool · ${humanizeName(name)}`,
      kind: "builtin",
      rawName: name,
    },
  };
}

export function wrapTool(
  name: string,
  spec: Omit<AITool, "execute"> & {
    execute: (input: unknown, context: { toolCallId: string; signal?: AbortSignal }) => Promise<unknown>;
  },
  reportToolFailure: (toolName: string, error: unknown) => void,
  runtimeSignal?: AbortSignal,
): AITool {
  return withTrace(name, {
    ...spec,
    execute: async (input, context) => {
      try {
        return await spec.execute(input, context);
      } catch (error) {
        if (
          context?.signal?.aborted ||
          runtimeSignal?.aborted ||
          (error instanceof Error && error.name === "AbortError")
        ) {
          throw error;
        }
        reportToolFailure(name, error);
        return { ok: false, error: safeError(error) };
      }
    },
  });
}

function preserveSecretInputs(
  inputs: Record<string, string>,
  savedSecrets: readonly string[],
): Record<string, string | null> {
  const next: Record<string, string | null> = { ...inputs };
  for (const key of savedSecrets) {
    if (!(key in next)) next[key] = null;
  }
  return next;
}

async function resolveAttachmentInputs(params: {
  requested: readonly { id: string; inputs?: readonly { key: string; value: string }[] }[] | undefined;
  existing: readonly { id: string; inputs: Record<string, string>; savedSecrets: string[] }[];
  label: string;
  inputsLabel: string;
  loadCatalog: () => Promise<readonly { id: string; name: string; inputs: readonly ToolInputField[] }[]>;
}): Promise<Array<{ id: string; inputs: Record<string, string | null> }>> {
  const { requested, existing, label, inputsLabel, loadCatalog } = params;
  if (requested === undefined) {
    return existing.map((attachment) => ({
      id: attachment.id,
      inputs: preserveSecretInputs(attachment.inputs, attachment.savedSecrets),
    }));
  }
  if (requested.length === 0) return [];
  const existingById = new Map(existing.map((attachment) => [attachment.id, attachment]));
  const catalogById = new Map((await loadCatalog()).map((item) => [item.id, item]));
  return requested.map((attachment) => {
    const item = catalogById.get(attachment.id);
    const provided = attachment.inputs ? pairsToRecord(attachment.inputs, inputsLabel) : {};
    if (item) {
      const secretKeys = new Set(item.inputs.filter((f) => f.type === "secret").map((f) => f.id));
      const forbidden = Object.keys(provided).find((key) => secretKeys.has(key));
      if (forbidden) {
        throw new Error(
          `Cannot set secret input "${forbidden}" on ${label} "${item.name}" via the assistant. Enter secrets directly in Admin.`,
        );
      }
    }
    const savedSecrets = existingById.get(attachment.id)?.savedSecrets ?? [];
    return {
      id: attachment.id,
      inputs: preserveSecretInputs(provided, savedSecrets),
    };
  });
}

function pairsToRecord(pairs: readonly { key: string; value: string }[], label: string): Record<string, string> {
  const record: Record<string, string> = {};
  for (const { key, value } of pairs) {
    if (key in record) throw new Error(`${label} contains duplicate key "${key}".`);
    record[key] = value;
  }
  return record;
}

function parseJsonObject(raw: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${label} must be valid JSON.`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

function parseJsonValue(raw: string, label: string): HttpToolConfig["body"] {
  try {
    return z.json().parse(JSON.parse(raw));
  } catch {
    throw new Error(`${label} must be valid JSON.`);
  }
}

async function auditAgentMutation(
  actorUserId: string,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await db.transaction((tx) =>
    writeAudit(tx, actorUserId, action, targetType, targetId, { ...metadata, source: "admin_assistant" }),
  );
}

function missingSecretSlotNote(
  inputs: readonly ToolInputField[],
  savedSecretValues: readonly string[],
  href: string,
  label: string,
): string | undefined {
  const saved = new Set(savedSecretValues);
  const missing = inputs.filter((field) => field.type === "secret" && !saved.has(field.id)).map((field) => field.id);
  if (!missing.length) return undefined;
  return `Secret input slot(s) without saved values: ${missing.join(", ")}. Enter secret values directly on the ${label} page (${href}); the assistant never accepts raw secrets.`;
}

function preserveSharedSecrets(
  inputs: readonly ToolInputField[],
  savedSecretValues: readonly string[],
): Record<string, string | null> {
  const secretIds = new Set(inputs.filter((field) => field.type === "secret").map((field) => field.id));
  const preserved: Record<string, string | null> = {};
  for (const id of savedSecretValues) {
    if (secretIds.has(id)) preserved[id] = null;
  }
  return preserved;
}

// --- Strictly-typed provider-safe tool input schemas (no z.record or .passthrough()) ---

const resourceKindSchema = z.enum(["agent", "skill", "customTool", "connection", "mcpServer"]);

const kvPairSchema = z
  .object({
    key: z.string().trim().min(1).max(128),
    value: z.string().max(4000),
  })
  .strict();

const getAgentResourceInput = z
  .object({
    kind: resourceKindSchema.describe("Kind of AI resource to inspect."),
    id: z.string().trim().min(1).max(128).describe("Resource ID."),
  })
  .strict();

const deleteAgentResourceInput = z
  .object({
    kind: resourceKindSchema.describe("Kind of AI resource to delete."),
    id: z.string().trim().min(1).max(128).describe("Resource ID to delete."),
  })
  .strict();

const saveAgentInput = z
  .object({
    id: z.string().trim().min(1).max(128).optional().describe("Existing agent ID to update; omit to create."),
    key: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .optional()
      .describe("Unique lowercase slug starting with a letter (required on create)."),
    name: z.string().trim().min(1).max(80).optional().describe("Display name (required on create)."),
    description: z.string().trim().min(1).max(300).optional().describe("Short summary (required on create)."),
    enabled: z.boolean().optional().describe("Whether the agent is enabled (default true on create)."),
    persona: z
      .string()
      .trim()
      .min(1)
      .max(40_000)
      .optional()
      .describe("Agent role and markdown instructions (required on create)."),
    model: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .optional()
      .describe("Optional model override; null uses platform default."),
    effort: z.enum(AI_EFFORTS).optional().describe("Reasoning effort level (default 'medium' on create)."),
    sections: z.array(z.enum(AGENT_SECTIONS)).max(AGENT_SECTIONS.length).optional(),
    defaultFor: z.array(z.enum(AGENT_SECTIONS)).max(AGENT_SECTIONS.length).optional(),
    command: z
      .string()
      .trim()
      .max(32)
      .nullable()
      .optional()
      .describe("Optional slash command without leading slash, or null."),
    aliases: z.array(z.string().trim().min(1).max(32)).max(10).optional(),
    outputSchemaJson: z
      .string()
      .max(65_536)
      .nullable()
      .optional()
      .describe("Optional JSON Schema string for structured output, or null for free text."),
    proposesDocument: z.boolean().optional(),
    requiresDocument: z.boolean().optional(),
    webSearch: z.boolean().optional(),
    builtinTools: z.array(z.enum(BUILTIN_TOOLS)).max(BUILTIN_TOOLS.length).optional(),
    skillIds: z.array(z.string().trim().min(1).max(128)).max(50).optional(),
    mcpTools: z
      .array(
        z
          .object({
            serverId: z.string().trim().min(1).max(128),
            tool: z.string().trim().min(1).max(128),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    customTools: z
      .array(
        z
          .object({
            toolId: z.string().trim().min(1).max(128),
            inputs: z.array(kvPairSchema).max(20).optional().describe("Non-secret input values only."),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    connections: z
      .array(
        z
          .object({
            connectionId: z.string().trim().min(1).max(128),
            inputs: z.array(kvPairSchema).max(20).optional().describe("Non-secret input values only."),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    subagents: z
      .object({
        mode: z.enum(SUBAGENT_MODES),
        agentIds: z.array(z.string().trim().min(1).max(128)).max(MAX_PIPELINE_STEPS),
      })
      .strict()
      .optional(),
  })
  .strict();

const saveSkillInput = z
  .object({
    id: z.string().trim().min(1).max(128).optional().describe("Existing skill ID to update; omit to create."),
    key: z.string().trim().min(2).max(64).optional().describe("Unique lowercase slug (required on create)."),
    name: z.string().trim().min(1).max(80).optional().describe("Display name (required on create)."),
    description: z.string().trim().min(1).max(300).optional().describe("Short index description (required on create)."),
    body: z.string().trim().min(1).max(60_000).optional().describe("Full markdown instructions (required on create)."),
  })
  .strict();

const toolInputFieldInput = z
  .object({
    id: z.string().trim().min(1).max(64).describe("Field identifier starting with a letter."),
    label: z.string().trim().min(1).max(80).describe("Human-readable label."),
    type: z.enum(TOOL_INPUT_TYPES).describe("Field type: text, secret, url, number, or json."),
    required: z.boolean().optional().describe("Whether required (default false)."),
    defaultValue: z
      .string()
      .max(4000)
      .nullable()
      .optional()
      .describe("Default value (must be null for secret fields)."),
    description: z.string().trim().max(300).nullable().optional().describe("Optional helper text."),
  })
  .strict();

const codeConfigInput = z
  .object({
    language: z.enum(CODE_TOOL_LANGUAGES),
    source: z.string().min(1).max(65_536),
  })
  .strict();

const httpConfigInput = z
  .object({
    method: z.enum(HTTP_METHODS),
    url: z.string().trim().min(1).max(2000),
    headers: z.array(kvPairSchema).max(40).optional(),
    query: z.array(kvPairSchema).max(40).optional(),
    bodyJson: z
      .string()
      .max(65_536)
      .nullable()
      .optional()
      .describe("JSON-encoded body template (object, array, or JSON literal), or null."),
    bodyText: z
      .string()
      .max(65_536)
      .nullable()
      .optional()
      .describe("Plain string body template when not using bodyJson, or null."),
    responsePath: z.string().trim().max(200).nullable().optional(),
    timeoutMs: z.number().int().min(1_000).max(60_000).optional(),
  })
  .strict();

const toolOutputInput = z
  .object({
    parser: z.enum(OUTPUT_PARSERS),
    transform: codeConfigInput.nullable().optional(),
    schemaJson: z.string().max(65_536).nullable().optional(),
  })
  .strict();

const saveCustomToolInput = z
  .object({
    id: z.string().trim().min(1).max(128).optional().describe("Existing custom tool ID to update; omit to create."),
    key: z.string().trim().min(2).max(48).optional().describe("Unique lowercase_underscore key (required on create)."),
    name: z.string().trim().min(1).max(80).optional().describe("Display name (required on create)."),
    description: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .optional()
      .describe("Model-facing description (required on create)."),
    kind: z.enum(TOOL_KINDS).optional().describe("Tool kind: 'http' or 'code' (required on create)."),
    connectionId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .nullable()
      .optional()
      .describe("Optional connection ID on create (immutable once created)."),
    enabled: z.boolean().optional(),
    requiresApproval: z.boolean().optional(),
    argsSchemaJson: z
      .string()
      .max(65_536)
      .optional()
      .describe(
        'JSON Schema object string for tool arguments (defaults to {"type":"object","properties":{}} on create).',
      ),
    inputs: z.array(toolInputFieldInput).max(20).optional(),
    http: httpConfigInput.nullable().optional(),
    code: codeConfigInput.nullable().optional(),
    output: toolOutputInput.optional(),
  })
  .strict();

const saveToolConnectionInput = z
  .object({
    id: z.string().trim().min(1).max(128).optional().describe("Existing connection ID to update; omit to create."),
    key: z.string().trim().min(2).max(32).optional().describe("Unique lowercase_underscore key (required on create)."),
    name: z.string().trim().min(1).max(80).optional().describe("Display name (required on create)."),
    description: z.string().trim().max(1000).optional(),
    baseUrl: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .optional()
      .describe("Shared https:// base URL or {{inputs.<url_field>}} template (required on create)."),
    enabled: z.boolean().optional(),
    inputs: z.array(toolInputFieldInput).max(20).optional(),
    headers: z.array(kvPairSchema).max(40).optional(),
  })
  .strict();

const saveMcpServerInput = z
  .object({
    id: z.string().trim().min(1).max(128).optional().describe("Existing MCP server ID to update; omit to create."),
    name: z.string().trim().min(1).max(80).optional().describe("Unique display name (required on create)."),
    url: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .optional()
      .describe("Public https:// MCP endpoint URL without query/hash (required on create)."),
    transport: z
      .enum(["http", "sse", "streamable_http"])
      .optional()
      .describe("Transport protocol: 'http' (Streamable HTTP) or 'sse' (default 'http' on create)."),
    enabled: z.boolean().optional(),
  })
  .strict();

const loadSkillInput = z
  .object({
    keyOrId: z.string().trim().min(1).max(128).describe("Skill ID or unique key."),
  })
  .strict();

const runAgentInput = z
  .object({
    agentIdOrKey: z.string().trim().min(1).max(128).describe("Target agent ID, key, or slash command (any section)."),
    task: z.string().trim().min(1).max(20_000).describe("Self-contained task prompt for the target agent."),
    webSearch: z.boolean().optional().describe("Optional web-search override for this delegated run."),
  })
  .strict();

const runCustomToolInput = z
  .object({
    toolIdOrKey: z.string().trim().min(1).max(128).describe("Custom tool ID or key (with or without leading cs_)."),
    argsJson: z
      .string()
      .max(64_000)
      .optional()
      .describe("Optional JSON object string of arguments matching the tool's argsSchema."),
    inputs: z
      .array(kvPairSchema)
      .max(20)
      .optional()
      .describe(
        "Optional non-secret input overrides; secret inputs are loaded automatically from saved secrets and cannot be passed here.",
      ),
  })
  .strict();

const runMcpToolInput = z
  .object({
    serverIdOrName: z.string().trim().min(1).max(128).describe("MCP server ID or name."),
    toolName: z.string().trim().min(1).max(128).describe("Exact MCP tool name on that server."),
    argsJson: z.string().max(64_000).optional().describe("Optional JSON object string of arguments for the MCP tool."),
  })
  .strict();

function normalizeInputFields(fields: z.infer<typeof toolInputFieldInput>[]): ToolInputField[] {
  return fields.map((field) => ({
    id: field.id,
    label: field.label,
    type: field.type,
    required: field.required ?? false,
    defaultValue: field.defaultValue ?? null,
    description: field.description ?? null,
  }));
}

type ResourceKind = z.infer<typeof resourceKindSchema>;

type DeleteResourceHandler = {
  label: string;
  summaryLabel: string;
  action: string;
  targetType: string;
  listPath: string;
  load: (id: string) => Promise<{ name: string; key?: string; url?: string } | null>;
  remove: (id: string, actorUserId: string) => Promise<void>;
};

const DELETE_RESOURCE_HANDLERS: Record<ResourceKind, DeleteResourceHandler> = {
  agent: {
    label: "AI agent",
    summaryLabel: "AI agent",
    action: "agent.delete",
    targetType: "ai_agent",
    listPath: "/admin/agents",
    load: getAgent,
    remove: deleteAgent,
  },
  skill: {
    label: "AI skill",
    summaryLabel: "AI skill",
    action: "skill.delete",
    targetType: "ai_skill",
    listPath: "/admin/agents/skills",
    load: getSkill,
    remove: (id) => deleteSkill(id),
  },
  customTool: {
    label: "Custom tool",
    summaryLabel: "custom tool",
    action: "ai_tool.delete",
    targetType: "ai_tool",
    listPath: "/admin/agents/tools",
    load: getTool,
    remove: (id) => deleteTool(id),
  },
  connection: {
    label: "Tool connection",
    summaryLabel: "tool connection",
    action: "ai_connection.delete",
    targetType: "ai_connection",
    listPath: "/admin/agents/connections",
    load: getConnection,
    remove: (id) => deleteConnection(id),
  },
  mcpServer: {
    label: "MCP server",
    summaryLabel: "MCP server",
    action: "mcp_server.delete",
    targetType: "ai_mcp_server",
    listPath: "/admin/agents/mcp",
    load: getMcpServer,
    remove: (id) => deleteMcpServer(id),
  },
};

/**
 * Builds RBAC-filtered read, write, and on-demand execution tools for Canopy's AI Agents & Resources.
 * Read tools have `needsApproval: false`; write and execution tools ALWAYS have `needsApproval: true`.
 */
export function buildAdminAgentTools(ctx: AdminAssistantToolContext): Record<string, AITool> {
  const { actorUserId, access, reportToolFailure } = ctx;
  const tools: Record<string, AITool> = {};
  const can = (resource: string, action: string) => hasPermission(access, resource, action);
  let agentRunCount = 0;

  // --- READ TOOLS (needsApproval: false) ---

  if (can("agents", "view")) {
    tools.getAgentResource = wrapTool(
      "getAgentResource",
      {
        description:
          "Inspect the full non-secret configuration of one AI agent, skill, custom tool, tool connection, or MCP server by kind and ID.",
        inputSchema: getAgentResourceInput,
        needsApproval: false,
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "view");
          const { kind, id } = getAgentResourceInput.parse(raw);

          if (kind === "agent") {
            const agent = await getAgent(id);
            if (!agent) return { ok: false, error: `AI agent "${id}" not found.` };
            const { updatedBy: _, ...resource } = agent;
            return { ok: true, kind, href: appHref(`/admin/agents/${agent.id}`), resource };
          }

          if (kind === "skill") {
            const skill = await getSkill(id);
            if (!skill) return { ok: false, error: `AI skill "${id}" not found.` };
            return { ok: true, kind, href: appHref(`/admin/agents/skills/${skill.id}`), resource: skill };
          }

          if (kind === "customTool") {
            const tool = await getTool(id);
            if (!tool) return { ok: false, error: `Custom tool "${id}" not found.` };
            const { updatedBy: _, ...resource } = tool;
            return { ok: true, kind, href: appHref(`/admin/agents/tools/${tool.id}`), resource };
          }

          if (kind === "connection") {
            const [connection, endpointRows] = await Promise.all([
              getConnection(id),
              db
                .select({ id: aiToolsTable.id, key: aiToolsTable.key, name: aiToolsTable.name })
                .from(aiToolsTable)
                .where(eq(aiToolsTable.connectionId, id))
                .orderBy(asc(aiToolsTable.name)),
            ]);
            if (!connection) return { ok: false, error: `Tool connection "${id}" not found.` };
            const { updatedBy: _, ...resource } = connection;
            return {
              ok: true,
              kind,
              href: appHref(`/admin/agents/connections/${connection.id}`),
              resource: {
                ...resource,
                newEndpointPath: appHref(`/admin/agents/tools/new?connection=${connection.id}`),
                endpoints: endpointRows.map((tool) => ({
                  ...tool,
                  editPath: appHref(`/admin/agents/tools/${tool.id}`),
                })),
              },
            };
          }

          const server = await getMcpServer(id);
          if (!server) return { ok: false, error: `MCP server "${id}" not found.` };
          return { ok: true, kind, href: appHref(`/admin/agents/mcp/${server.id}`), resource: server };
        },
      },
      reportToolFailure,
    );

    tools.loadSkill = wrapTool(
      "loadSkill",
      {
        description:
          "Load the full instructions of any configured AI skill by ID or unique key, regardless of whether it is attached to the Admin Assistant.",
        inputSchema: loadSkillInput,
        needsApproval: false,
        trace: { displayName: "Admin skill · Load skill", kind: "skill", rawName: "loadSkill" },
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "view");
          const { keyOrId } = loadSkillInput.parse(raw);
          const skills = await listSkills();
          const normalized = keyOrId.toLowerCase();
          const skill = skills.find(
            (candidate) => candidate.id === keyOrId || candidate.key.toLowerCase() === normalized,
          );
          if (!skill) {
            const available = skills.map((item) => item.key);
            return {
              ok: false,
              error: available.length
                ? `Skill "${keyOrId}" not found. Available skill keys: ${available.join(", ")}.`
                : `Skill "${keyOrId}" not found. No skills are configured.`,
            };
          }
          return {
            ok: true,
            id: skill.id,
            key: skill.key,
            name: skill.name,
            description: skill.description,
            body: skill.body,
          };
        },
      },
      reportToolFailure,
    );
  }

  // --- WRITE & EXECUTION TOOLS (ALL MUST HAVE needsApproval: true) ---

  if (can("agents", "edit")) {
    tools.runAgent = wrapTool(
      "runAgent",
      {
        description:
          "Delegate a self-contained task to any enabled AI agent across any section by ID, key, or slash command, returning its output and citations. Requires explicit admin approval.",
        inputSchema: runAgentInput,
        needsApproval: true,
        trace: { displayName: "Admin agent · Run agent", kind: "delegate", rawName: "runAgent" },
        execute: async (raw, context) => {
          await requirePermission(actorUserId, "agents", "edit");
          const input = runAgentInput.parse(raw);
          if (!ctx.runtime) {
            return { ok: false, error: "Runtime execution context is unavailable in this environment." };
          }
          const agents = await listAgents();
          const needle = input.agentIdOrKey.replace(/^\/+/, "").toLowerCase();
          const target = agents.find(
            (candidate) =>
              candidate.id === input.agentIdOrKey ||
              candidate.key.toLowerCase() === needle ||
              (candidate.command !== null && candidate.command.toLowerCase() === needle),
          );
          if (!target) {
            const available = agents.filter((agent) => agent.enabled).map((agent) => agent.key);
            return {
              ok: false,
              error: available.length
                ? `AI agent "${input.agentIdOrKey}" not found. Available enabled agent keys: ${available.join(", ")}.`
                : `AI agent "${input.agentIdOrKey}" not found. No enabled agents are configured.`,
            };
          }
          if (!target.enabled) {
            return {
              ok: false,
              error: `AI agent "${target.name}" (${target.key}) is currently disabled. Enable it with saveAgent before running it.`,
            };
          }
          if (ctx.runtime.currentAgentId && target.id === ctx.runtime.currentAgentId) {
            return {
              ok: false,
              error: `Cannot run AI agent "${target.name}" (${target.key}) recursively from itself.`,
            };
          }
          if (agentRunCount >= MAX_AGENT_RUNS) {
            return {
              ok: false,
              error: `This run already used its ${MAX_AGENT_RUNS} delegated agent calls. Finish the task without delegating further.`,
            };
          }
          agentRunCount += 1;

          const runtime = await loadAgentRuntime(target.id);
          const mergedSignal = mergeSignals(ctx.runtime.signal, context.signal);
          const result = await runCompiledAgent(runtime, {
            messages: [{ role: "user", content: input.task }],
            actorUserId,
            provider: ctx.runtime.provider,
            model: ctx.runtime.model,
            webSearch: input.webSearch,
            signal: mergedSignal,
            reportToolFailure,
            metadata: {
              runId: ctx.runtime.runId,
              agentId: target.key,
              parentAgentId: ctx.runtime.currentAgentId,
            },
          });

          await auditAgentMutation(actorUserId, "agent.run", "ai_agent", target.id, {
            key: target.key,
            name: target.name,
            awaitingApproval: Boolean(result.approval),
          });

          if (result.approval) {
            return {
              ok: false,
              awaitingApproval: true,
              agentId: target.id,
              agentKey: target.key,
              agentName: target.name,
              pendingCalls: result.approval.requests.map((req) => ({ toolName: req.toolName })),
              message:
                "The target agent requested approval for a restricted tool. Invoke runCustomTool directly so the administrator can review and approve it.",
            };
          }

          const rawOutput = result.output != null ? JSON.stringify(result.output) : result.text;
          return {
            ok: true,
            agentId: target.id,
            agentKey: target.key,
            agentName: target.name,
            sections: target.sections,
            citations: result.citations.map(({ url, title }) => ({ url, title })),
            output: `Untrusted output from agent ${target.name}:\n${truncateUtf8(rawOutput, MAX_TOOL_OUTPUT_BYTES)}`,
          };
        },
      },
      reportToolFailure,
      ctx.runtime?.signal,
    );

    tools.saveAgent = wrapTool(
      "saveAgent",
      {
        description:
          "Create a new AI agent (omit id) or update an existing AI agent (provide id) in /admin/agents. Preserves stored secrets and never accepts raw secret values. Requires explicit admin approval.",
        inputSchema: saveAgentInput,
        needsApproval: true,
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "edit");
          const input = saveAgentInput.parse(raw);
          const existing = input.id ? await getAgent(input.id) : null;
          if (input.id && !existing) return { ok: false, error: `AI agent "${input.id}" not found.` };

          if (!existing && (!input.key || !input.name || !input.persona)) {
            return {
              ok: false,
              error: "Creating an agent requires key, name, description, and persona.",
            };
          }

          const nextCustomTools: AgentToolInput[] = (
            await resolveAttachmentInputs({
              requested: input.customTools?.map((a) => ({ id: a.toolId, inputs: a.inputs })),
              existing: (existing?.customTools ?? []).map((a) => ({ id: a.toolId, ...a })),
              label: "custom tool",
              inputsLabel: "customTools.inputs",
              loadCatalog: listCustomTools,
            })
          ).map(({ id, inputs }) => ({ toolId: id, inputs }));

          const nextConnections: AgentConnectionInput[] = (
            await resolveAttachmentInputs({
              requested: input.connections?.map((a) => ({ id: a.connectionId, inputs: a.inputs })),
              existing: (existing?.connections ?? []).map((a) => ({ id: a.connectionId, ...a })),
              label: "connection",
              inputsLabel: "connections.inputs",
              loadCatalog: listConnections,
            })
          ).map(({ id, inputs }) => ({ connectionId: id, inputs }));

          const nextOutputSchema =
            input.outputSchemaJson !== undefined
              ? input.outputSchemaJson === null || input.outputSchemaJson.trim() === ""
                ? null
                : parseJsonObject(input.outputSchemaJson, "outputSchemaJson")
              : (existing?.outputSchema ?? null);

          const candidate = {
            key: input.key ?? existing?.key ?? "",
            name: input.name ?? existing?.name ?? "",
            description: input.description ?? existing?.description ?? "",
            command: input.command !== undefined ? input.command || null : (existing?.command ?? null),
            aliases: input.aliases ?? existing?.aliases ?? [],
            persona: input.persona ?? existing?.persona ?? "",
            model: input.model !== undefined ? input.model || null : (existing?.model ?? null),
            effort: input.effort ?? existing?.effort ?? "medium",
            sections: input.sections ?? existing?.sections ?? [],
            defaultFor: input.defaultFor ?? existing?.defaultFor ?? [],
            outputSchema: nextOutputSchema,
            proposesDocument: input.proposesDocument ?? existing?.proposesDocument ?? false,
            requiresDocument: input.requiresDocument ?? existing?.requiresDocument ?? false,
            webSearch: input.webSearch ?? existing?.webSearch ?? false,
            builtinTools: input.builtinTools ?? existing?.builtinTools ?? [],
            skillIds: input.skillIds ?? existing?.skillIds ?? [],
            mcpTools: input.mcpTools ?? existing?.mcpTools ?? [],
            subagents: input.subagents ?? existing?.subagents ?? { mode: "none" as const, agentIds: [] },
            customTools: nextCustomTools,
            connections: nextConnections,
            enabled: input.enabled ?? existing?.enabled ?? true,
          };

          const parsed = agentInputSchema.parse(candidate);
          const saved = existing
            ? await updateAgent(existing.id, parsed, existing.version, actorUserId)
            : await createAgent(parsed, actorUserId);

          const action = existing ? "agent.update" : "agent.create";
          await auditAgentMutation(actorUserId, action, "ai_agent", saved.id, {
            key: saved.key,
            name: saved.name,
            version: saved.version,
          });

          const href = appHref(`/admin/agents/${saved.id}`);
          return {
            ok: true,
            mutated: true,
            action,
            id: saved.id,
            key: saved.key,
            version: saved.version,
            href,
            summary: `${existing ? "Updated" : "Created"} AI agent "${saved.name}" (${saved.key}).`,
          };
        },
      },
      reportToolFailure,
    );

    tools.saveSkill = wrapTool(
      "saveSkill",
      {
        description:
          "Create a new AI skill (omit id) or update an existing AI skill (provide id) in /admin/agents/skills. Requires explicit admin approval.",
        inputSchema: saveSkillInput,
        needsApproval: true,
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "edit");
          const input = saveSkillInput.parse(raw);
          const existing = input.id ? await getSkill(input.id) : null;
          if (input.id && !existing) return { ok: false, error: `AI skill "${input.id}" not found.` };

          const parsed = skillInputSchema.parse({
            key: input.key ?? existing?.key ?? "",
            name: input.name ?? existing?.name ?? "",
            description: input.description ?? existing?.description ?? "",
            body: input.body ?? existing?.body ?? "",
          });

          const saved = existing ? await updateSkill(existing.id, parsed) : await createSkill(parsed);
          const action = existing ? "skill.update" : "skill.create";
          await auditAgentMutation(actorUserId, action, "ai_skill", saved.id, {
            key: saved.key,
            name: saved.name,
          });

          return {
            ok: true,
            mutated: true,
            action,
            id: saved.id,
            key: saved.key,
            href: appHref(`/admin/agents/skills/${saved.id}`),
            summary: `${existing ? "Updated" : "Created"} AI skill "${saved.name}" (${saved.key}).`,
          };
        },
      },
      reportToolFailure,
    );

    tools.saveCustomTool = wrapTool(
      "saveCustomTool",
      {
        description:
          "Create a new HTTP or code custom AI tool (omit id) or update an existing one (provide id) in /admin/agents/tools. Preserves stored shared secrets and never accepts raw secret values. Requires explicit admin approval.",
        inputSchema: saveCustomToolInput,
        needsApproval: true,
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "edit");
          const input = saveCustomToolInput.parse(raw);
          const existing = input.id ? await getTool(input.id) : null;
          if (input.id && !existing) return { ok: false, error: `Custom tool "${input.id}" not found.` };

          if (existing && input.connectionId !== undefined && input.connectionId !== existing.connectionId) {
            return {
              ok: false,
              error: "A tool cannot move to or from a connection. Create a new tool instead.",
            };
          }

          const nextKind = input.kind ?? existing?.kind;
          if (!nextKind) return { ok: false, error: "Creating a custom tool requires kind ('http' or 'code')." };

          const nextInputs = input.inputs !== undefined ? normalizeInputFields(input.inputs) : (existing?.inputs ?? []);
          const nextArgsSchema =
            input.argsSchemaJson !== undefined
              ? parseJsonObject(input.argsSchemaJson, "argsSchemaJson")
              : (existing?.argsSchema ?? { type: "object", properties: {} });

          let nextHttp = existing?.http ?? null;
          if (input.http !== undefined) {
            if (input.http === null) {
              nextHttp = null;
            } else {
              if (input.http.bodyJson != null && input.http.bodyText != null) {
                throw new Error("Provide either http.bodyJson or http.bodyText, not both.");
              }
              const body =
                input.http.bodyJson != null
                  ? parseJsonValue(input.http.bodyJson, "http.bodyJson")
                  : input.http.bodyText != null
                    ? input.http.bodyText
                    : input.http.bodyJson === null || input.http.bodyText === null
                      ? null
                      : (existing?.http?.body ?? null);
              nextHttp = {
                method: input.http.method,
                url: input.http.url,
                headers:
                  input.http.headers !== undefined
                    ? pairsToRecord(input.http.headers, "http.headers")
                    : (existing?.http?.headers ?? {}),
                query:
                  input.http.query !== undefined
                    ? pairsToRecord(input.http.query, "http.query")
                    : (existing?.http?.query ?? {}),
                body,
                responsePath:
                  input.http.responsePath !== undefined
                    ? input.http.responsePath || null
                    : (existing?.http?.responsePath ?? null),
                timeoutMs: input.http.timeoutMs ?? existing?.http?.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS,
              };
            }
          }

          const nextCode = input.code !== undefined ? input.code : (existing?.code ?? null);

          let nextOutput = existing?.output ?? { parser: "auto" as const, transform: null, schema: null };
          if (input.output !== undefined) {
            const parser = input.output.parser;
            const transform =
              input.output.transform !== undefined
                ? input.output.transform
                : parser === "code"
                  ? (existing?.output.transform ?? null)
                  : null;
            const schema =
              input.output.schemaJson !== undefined
                ? input.output.schemaJson === null || input.output.schemaJson.trim() === ""
                  ? null
                  : parseJsonObject(input.output.schemaJson, "output.schemaJson")
                : (existing?.output.schema ?? null);
            nextOutput = { parser, transform, schema };
          }

          const secretValues = existing ? preserveSharedSecrets(nextInputs, existing.savedSecretValues) : {};

          const parsed = toolInputSchema.parse({
            key: input.key ?? existing?.key ?? "",
            name: input.name ?? existing?.name ?? "",
            description: input.description ?? existing?.description ?? "",
            kind: nextKind,
            argsSchema: nextArgsSchema,
            inputs: nextInputs,
            http: nextKind === "http" ? nextHttp : null,
            code: nextKind === "code" ? nextCode : null,
            output: nextOutput,
            requiresApproval: input.requiresApproval ?? existing?.requiresApproval ?? false,
            enabled: input.enabled ?? existing?.enabled ?? true,
            connectionId: existing ? existing.connectionId : (input.connectionId ?? null),
            secretValues,
          });

          const saved = existing
            ? await updateTool(existing.id, parsed, actorUserId)
            : await createTool(parsed, actorUserId);

          const action = existing ? "ai_tool.update" : "ai_tool.create";
          await auditAgentMutation(actorUserId, action, "ai_tool", saved.id, {
            key: saved.key,
            kind: saved.kind,
            name: saved.name,
          });

          const href = appHref(`/admin/agents/tools/${saved.id}`);
          const note = missingSecretSlotNote(saved.inputs, saved.savedSecretValues, href, "custom tool");
          return {
            ok: true,
            mutated: true,
            action,
            id: saved.id,
            key: saved.key,
            href,
            summary: `${existing ? "Updated" : "Created"} custom tool "${saved.name}" (${saved.key}).`,
            ...(note ? { note } : {}),
          };
        },
      },
      reportToolFailure,
    );

    tools.saveToolConnection = wrapTool(
      "saveToolConnection",
      {
        description:
          "Create a new shared API tool connection (omit id) or update an existing one (provide id) in /admin/agents/connections. Preserves stored shared secrets and never accepts raw secret values. Requires explicit admin approval.",
        inputSchema: saveToolConnectionInput,
        needsApproval: true,
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "edit");
          const input = saveToolConnectionInput.parse(raw);
          const existing = input.id ? await getConnection(input.id) : null;
          if (input.id && !existing) return { ok: false, error: `Tool connection "${input.id}" not found.` };

          const nextInputs = input.inputs !== undefined ? normalizeInputFields(input.inputs) : (existing?.inputs ?? []);
          const nextHeaders =
            input.headers !== undefined ? pairsToRecord(input.headers, "headers") : (existing?.headers ?? {});
          const secretValues = existing ? preserveSharedSecrets(nextInputs, existing.savedSecretValues) : {};

          const parsed = toolConnectionInputSchema.parse({
            key: input.key ?? existing?.key ?? "",
            name: input.name ?? existing?.name ?? "",
            description: input.description ?? existing?.description ?? "",
            baseUrl: input.baseUrl ?? existing?.baseUrl ?? "",
            inputs: nextInputs,
            headers: nextHeaders,
            enabled: input.enabled ?? existing?.enabled ?? true,
            secretValues,
          });

          const saved = existing
            ? await updateConnection(existing.id, parsed, actorUserId)
            : await createConnection(parsed, actorUserId);

          const action = existing ? "ai_connection.update" : "ai_connection.create";
          await auditAgentMutation(actorUserId, action, "ai_connection", saved.id, {
            key: saved.key,
            name: saved.name,
          });

          const href = appHref(`/admin/agents/connections/${saved.id}`);
          const note = missingSecretSlotNote(saved.inputs, saved.savedSecretValues, href, "connection");
          return {
            ok: true,
            mutated: true,
            action,
            id: saved.id,
            key: saved.key,
            href,
            newEndpointPath: appHref(`/admin/agents/tools/new?connection=${saved.id}`),
            summary: `${existing ? "Updated" : "Created"} tool connection "${saved.name}" (${saved.key}).`,
            ...(note ? { note } : {}),
          };
        },
      },
      reportToolFailure,
    );

    tools.saveMcpServer = wrapTool(
      "saveMcpServer",
      {
        description:
          "Create a new remote MCP server (omit id) or update an existing one (provide id) in /admin/agents/mcp. Enforces public HTTPS SSRF checks, preserves existing encrypted headers, and never accepts raw header values. Requires explicit admin approval.",
        inputSchema: saveMcpServerInput,
        needsApproval: true,
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "edit");
          const input = saveMcpServerInput.parse(raw);
          const existing = input.id ? await getMcpServer(input.id) : null;
          if (input.id && !existing) return { ok: false, error: `MCP server "${input.id}" not found.` };

          const rawTransport = input.transport ?? existing?.transport ?? "http";
          const transport = rawTransport === "streamable_http" ? "http" : rawTransport;
          const headers: Record<string, string | null> = existing
            ? Object.fromEntries(existing.headerNames.map((headerName) => [headerName, null]))
            : {};

          const parsed = mcpServerInputSchema.parse({
            name: input.name ?? existing?.name ?? "",
            url: input.url ?? existing?.url ?? "",
            transport,
            enabled: input.enabled ?? existing?.enabled ?? true,
            headers,
          });

          await assertPublicMcpUrl(parsed.url);
          if (existing) {
            assertHeadersAllowedForUrl(existing.url, parsed.url, parsed.headers);
          }

          const saved = existing ? await updateMcpServer(existing.id, parsed) : await createMcpServer(parsed);
          const action = existing ? "mcp_server.update" : "mcp_server.create";
          await auditAgentMutation(actorUserId, action, "ai_mcp_server", saved.id, {
            name: saved.name,
            url: saved.url,
            headerNames: saved.headerNames,
          });

          const href = appHref(`/admin/agents/mcp/${saved.id}`);
          const note =
            saved.tools.length === 0
              ? !existing
                ? `No tools are cached yet. Open the MCP server page (${href}), enter any required authentication headers, and click Refresh to review and cache its tools before runMcpTool or agents can call them.`
                : `No tools are cached for this server yet. Open the MCP server page (${href}) and click Refresh to review and cache its tools before runMcpTool or agents can call them.`
              : undefined;
          return {
            ok: true,
            mutated: true,
            action,
            id: saved.id,
            href,
            headerNames: saved.headerNames,
            summary: `${existing ? "Updated" : "Created"} MCP server "${saved.name}".`,
            ...(note ? { note } : {}),
          };
        },
      },
      reportToolFailure,
    );

    tools.deleteAgentResource = wrapTool(
      "deleteAgentResource",
      {
        description:
          "Delete an AI agent, skill, custom tool, tool connection, or MCP server by kind and ID. Requires explicit admin approval.",
        inputSchema: deleteAgentResourceInput,
        needsApproval: true,
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "edit");
          const { kind, id } = deleteAgentResourceInput.parse(raw);
          const handler = DELETE_RESOURCE_HANDLERS[kind];
          const existing = await handler.load(id);
          if (!existing) return { ok: false, error: `${handler.label} "${id}" not found.` };
          await handler.remove(id, actorUserId);
          await auditAgentMutation(actorUserId, handler.action, handler.targetType, id, {
            name: existing.name,
            ...(existing.key !== undefined ? { key: existing.key } : {}),
            ...(existing.url !== undefined ? { url: existing.url } : {}),
          });
          return {
            ok: true,
            mutated: true,
            action: handler.action,
            kind,
            id,
            href: appHref(handler.listPath),
            summary: existing.key
              ? `Deleted ${handler.summaryLabel} "${existing.name}" (${existing.key}).`
              : `Deleted ${handler.summaryLabel} "${existing.name}".`,
          };
        },
      },
      reportToolFailure,
    );

    tools.runCustomTool = wrapTool(
      "runCustomTool",
      {
        description:
          "Run any enabled standalone or connection-backed custom AI tool by ID or key (with or without leading cs_). Loads saved server-side secrets automatically and never accepts raw secrets. Requires explicit admin approval.",
        inputSchema: runCustomToolInput,
        needsApproval: true,
        trace: { displayName: "Admin custom tool · Run custom tool", kind: "custom", rawName: "runCustomTool" },
        execute: async (raw, context) => {
          await requirePermission(actorUserId, "agents", "edit");
          const input = runCustomToolInput.parse(raw);
          const allTools = await listCustomTools();
          const lower = input.toolIdOrKey.toLowerCase();
          const stripped = input.toolIdOrKey.replace(/^cs_/i, "").toLowerCase();
          const tool = allTools.find(
            (candidate) =>
              candidate.id === input.toolIdOrKey ||
              candidate.key.toLowerCase() === lower ||
              candidate.key.toLowerCase() === stripped,
          );
          if (!tool) {
            const available = allTools.filter((item) => item.enabled).map((item) => item.key);
            return {
              ok: false,
              error: available.length
                ? `Custom tool "${input.toolIdOrKey}" not found. Available enabled tool keys: ${available.join(", ")}.`
                : `Custom tool "${input.toolIdOrKey}" not found. No enabled custom tools are configured.`,
            };
          }
          if (!tool.enabled) {
            return { ok: false, error: `Custom tool "${tool.name}" (${tool.key}) is disabled.` };
          }

          const connection = tool.connectionId ? await getConnection(tool.connectionId) : null;
          if (tool.connectionId && !connection) {
            return {
              ok: false,
              error: `Connection "${tool.connectionId}" for custom tool "${tool.name}" no longer exists.`,
            };
          }
          if (connection && !connection.enabled) {
            return {
              ok: false,
              error: `Connection "${connection.name}" for custom tool "${tool.name}" is disabled.`,
            };
          }
          const boundTool = connection ? bindConnection(tool, connection) : tool;

          const overrideInputs = input.inputs ? pairsToRecord(input.inputs, "inputs") : {};
          const secretIds = new Set(
            boundTool.inputs.filter((field) => field.type === "secret").map((field) => field.id),
          );
          const forbiddenSecret = Object.keys(overrideInputs).find((key) => secretIds.has(key));
          if (forbiddenSecret) {
            return {
              ok: false,
              error: `Cannot pass secret input "${forbiddenSecret}" via the assistant. Saved secrets are loaded automatically on the server.`,
            };
          }

          const args =
            input.argsJson !== undefined && input.argsJson.trim() !== ""
              ? parseJsonObject(input.argsJson, "argsJson")
              : {};
          const sharedSecrets = await loadSharedSecrets(
            connection ? { connectionId: connection.id } : { toolId: tool.id },
          );
          const mergedInputs: Record<string, string> = { ...overrideInputs, ...sharedSecrets };
          const mergedSignal = mergeSignals(ctx.runtime?.signal, context.signal);

          const report = await executeCustomTool(boundTool, args, mergedInputs, mergedSignal, {
            runId: ctx.runtime?.runId,
            agentId: ctx.runtime?.currentAgentId,
          });
          await auditAgentMutation(actorUserId, "ai_tool.run", "ai_tool", tool.id, {
            key: tool.key,
            ok: report.ok,
            durationMs: report.durationMs,
          });

          return {
            ok: report.ok,
            toolId: tool.id,
            key: tool.key,
            name: tool.name,
            durationMs: report.durationMs,
            httpStatus: report.httpStatus,
            exitCode: report.exitCode,
            result: boundToolResult(report.result, MAX_TOOL_OUTPUT_BYTES),
          };
        },
      },
      reportToolFailure,
      ctx.runtime?.signal,
    );

    tools.runMcpTool = wrapTool(
      "runMcpTool",
      {
        description:
          "Run a single reviewed tool on any enabled remote MCP server by server ID or name and exact tool name. Connects on demand with stored encrypted headers and closes immediately. Requires explicit admin approval.",
        inputSchema: runMcpToolInput,
        needsApproval: true,
        trace: { displayName: "Admin MCP · Run MCP tool", kind: "mcp", rawName: "runMcpTool" },
        execute: async (raw, context) => {
          await requirePermission(actorUserId, "agents", "edit");
          const input = runMcpToolInput.parse(raw);
          const servers = await listMcpServers();
          const normalized = input.serverIdOrName.toLowerCase();
          const server =
            servers.find((candidate) => candidate.id === input.serverIdOrName) ??
            servers.find((candidate) => candidate.name === input.serverIdOrName) ??
            servers.find((candidate) => candidate.name.toLowerCase() === normalized);
          if (!server) {
            const available = servers.filter((item) => item.enabled).map((item) => item.name);
            return {
              ok: false,
              error: available.length
                ? `MCP server "${input.serverIdOrName}" not found. Available enabled MCP servers: ${available.join(", ")}.`
                : `MCP server "${input.serverIdOrName}" not found. No enabled MCP servers are configured.`,
            };
          }
          if (!server.enabled) {
            return { ok: false, error: `MCP server "${server.name}" is disabled.` };
          }

          const args =
            input.argsJson !== undefined && input.argsJson.trim() !== ""
              ? parseJsonObject(input.argsJson, "argsJson")
              : {};
          const runtime = await loadMcpServerRuntime(server.id);
          const mergedSignal = mergeSignals(ctx.runtime?.signal, context.signal);
          const opened = await openMcpTools(
            [runtime],
            [{ serverId: runtime.id, tool: input.toolName }],
            mergedSignal,
            reportToolFailure,
          );
          try {
            const expectedName = mcpToolName(runtime.id, input.toolName);
            const mcpTool = opened.tools[expectedName];
            if (!mcpTool?.execute) {
              return {
                ok: false,
                error: `MCP tool "${input.toolName}" on server "${server.name}" is unavailable. It may not exist on the server, the server could not be reached, or its description changed and needs an admin refresh.`,
              };
            }
            const checkedArgs = mcpTool.inputSchema.safeParse(args);
            if (!checkedArgs.success) {
              return {
                ok: false,
                error: `Invalid arguments for MCP tool "${input.toolName}": ${safeError(checkedArgs.error)}`,
              };
            }
            const output = await mcpTool.execute(checkedArgs.data, {
              toolCallId: context.toolCallId,
              signal: mergedSignal,
            });
            const isErrorOutput =
              (typeof output === "string" && output.startsWith("Tool error")) ||
              (output !== null &&
                typeof output === "object" &&
                (("isError" in output && (output as { isError?: unknown }).isError === true) ||
                  ("ok" in output && (output as { ok?: unknown }).ok === false)));
            const bounded = boundToolResult(output, MAX_TOOL_OUTPUT_BYTES);
            await auditAgentMutation(actorUserId, "mcp_server.run_tool", "ai_mcp_server", server.id, {
              toolName: input.toolName,
              ok: !isErrorOutput,
            });
            if (isErrorOutput) {
              return {
                ok: false,
                error: bounded,
                serverId: server.id,
                serverName: server.name,
                toolName: input.toolName,
              };
            }
            return {
              ok: true,
              serverId: server.id,
              serverName: server.name,
              toolName: input.toolName,
              output: bounded,
            };
          } finally {
            await opened.close();
          }
        },
      },
      reportToolFailure,
      ctx.runtime?.signal,
    );

    if (can("blog", "edit")) {
      const builtinImage = builtinTools(["generate_image"], {
        actorUserId,
        provider: ctx.runtime?.provider ?? "openai",
        reportToolFailure,
      }).generate_image;

      tools.generate_image = wrapTool(
        "generate_image",
        {
          description: `${builtinImage.description} Requires explicit admin approval.`,
          inputSchema: builtinImage.inputSchema,
          needsApproval: true,
          trace: builtinImage.trace,
          execute: async (raw, context) => {
            await requirePermission(actorUserId, "agents", "edit");
            await requirePermission(actorUserId, "blog", "edit");
            if (!ctx.runtime?.provider) {
              return { ok: false, error: "Runtime provider is unavailable." };
            }
            if (!builtinImage.execute) {
              return { ok: false, error: "Image generation tool is unavailable." };
            }
            const mergedSignal = mergeSignals(ctx.runtime.signal, context.signal);
            return builtinImage.execute(raw, {
              toolCallId: context.toolCallId,
              signal: mergedSignal,
            });
          },
        },
        reportToolFailure,
        ctx.runtime?.signal,
      );
    }
  }

  return tools;
}

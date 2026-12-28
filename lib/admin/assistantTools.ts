/**
 * Server-only RBAC-scoped tool registry for the platform-level Admin Assistant.
 * Read tools auto-run (needsApproval: false) and never return encrypted secrets.
 * Write tools ALWAYS set needsApproval: true and execute through audited domain mutations.
 */
import "server-only";
import { z } from "zod";
import {
  and,
  blogPostsTable,
  blogPublishedPostTagsTable,
  count,
  db,
  eq,
  getToolContentRow,
  inArray,
  managedToolsTable,
  sql,
  systemLimitsTable,
} from "../../db/index.ts";
import type { AITool } from "../ai/types.ts";
import { assertAccessPrerequisites, hasPermission, PERMISSION_CATALOG, type Access } from "../authorization/index.ts";
import { RUNTIME_SETTINGS, type RuntimeSettingKey } from "../config/runtimeSettings.ts";
import {
  getDefaultTemplateConfigByFamily,
  type LayoutFamily,
  type TemplateCategory,
} from "../invoice-templates/index.ts";
import { appHref } from "../routing/subdomains.ts";
import { slugFromName } from "../tool-catalog/index.ts";
import { CATEGORY_KEYS, TOOL_CATEGORIES } from "../tool-framework/categories.ts";
import { getAdminTools } from "../tool-framework/manifest.ts";
import { LIMIT_CEILINGS } from "../tool-framework/limits.ts";
import { DATABASE_SYSTEM_LIMITS, loadSystemLimits } from "../tool-framework/systemLimits.ts";
import { locales } from "../i18n/config.ts";
import {
  archiveDocumentTemplate,
  assignUserRoles,
  createCustomRole,
  createInvoiceTemplate,
  createManagedTool,
  deleteCustomRole,
  duplicateDocumentTemplate,
  publishDocumentTemplate,
  reorderManagedTools,
  setDefaultDocumentTemplate,
  setFeatureEnabled,
  setManagedToolArchived,
  setManagedToolEnabled,
  setUserStatus,
  updateCustomRole,
  updateDocumentTemplate,
  updateFeature,
  updateManagedTool,
  updateToolContent,
} from "./adminMutations.ts";
import {
  ADMIN_AGENT_EXECUTION_TOOLS,
  ADMIN_AGENT_WRITE_TOOLS,
  buildAdminAgentTools,
  safeError,
  withTrace,
  wrapTool,
} from "./assistantAgentTools.ts";
export { safeError, withTrace, wrapTool };
import { getRole, getTemplate, listAuditEventsPage, listRoles, listTemplates, listUsers } from "./data.ts";
import { featureManifest, getFeatures, requirePermission } from "./queries.ts";
import { activateProvider, getRuntimeSettingsCardProps, updateRuntimeSetting } from "./runtimeSettings.ts";
import { ADMIN_SEARCH_SCOPES, searchAdmin } from "./search.ts";
import { updateSystemLimit } from "./systemLimits.ts";
import type { BlogDocument, BlogNode } from "../blog/document.ts";
import {
  cancelBlogSchedule,
  createBlogPost,
  duplicateBlogPost,
  publishBlogPost,
  restoreTrashedBlogPost,
  saveBlogDraft,
  saveBlogTerm,
  scheduleBlogPost,
  trashBlogPost,
  unpublishBlogPost,
} from "../blog/mutations.ts";
import { getBlogPost, listBlogPosts, listBlogTaxonomy } from "../blog/queries.ts";
import { listAgents, listMcpServers, listSkills } from "../agents/store.ts";
import { listConnections, listTools as listCustomTools } from "../agents/toolStore.ts";

export type AdminAssistantRuntimeContext = {
  runId: string;
  provider: string;
  model?: string;
  currentAgentId: string;
  signal: AbortSignal;
};

export type AdminAssistantToolContext = {
  actorUserId: string;
  access: Access;
  reportToolFailure: (toolName: string, error: unknown) => void;
  runtime?: AdminAssistantRuntimeContext;
};

/** Exact set of write tool names exposed by the platform admin assistant. */
export const ADMIN_ASSISTANT_WRITE_TOOLS = new Set<string>([
  "setToolEnabled",
  "setToolArchived",
  "updateToolMetadata",
  "createManagedTool",
  "updateToolContent",
  "reorderManagedTools",
  "setFeatureFlag",
  "updateFeatureMetadata",
  "setUserStatus",
  "assignUserRoles",
  "saveRole",
  "deleteRole",
  "createBlogDraft",
  "updateBlogDraft",
  "duplicateBlogPost",
  "saveBlogTerm",
  "setBlogPostState",
  "saveTemplate",
  "publishOrArchiveTemplate",
  "updateSystemLimit",
  "updateRuntimeSetting",
  ...ADMIN_AGENT_WRITE_TOOLS,
]);

/** Exact set of approval-gated external/runtime execution tool names exposed by the platform admin assistant. */
export const ADMIN_ASSISTANT_EXECUTION_TOOLS = new Set<string>([...ADMIN_AGENT_EXECUTION_TOOLS]);

/** Non-secret runtime setting keys editable via the admin assistant (never secrets or Cloudinary API key). */
export const NON_SECRET_RUNTIME_SETTING_KEYS = Object.entries(RUNTIME_SETTINGS)
  .filter(([key, def]) => def.kind !== "secret" && key !== "uploads.cloudinary.apiKey")
  .map(([key]) => key) as [string, ...string[]];

const PERMISSION_CATALOG_ENTRIES: Record<string, { actions: Record<string, unknown> }> = PERMISSION_CATALOG;
const TEMPLATE_CATEGORIES = ["simple", "professional", "creative", "service", "modern", "classic"] as const;
const TEMPLATE_LAYOUT_FAMILIES = ["classic", "modern", "compact", "bold", "minimal", "service"] as const;

function permissionsToAccess(permissions: readonly string[]): Access {
  const access: Access = { admin: { enter: true } };
  for (const rawKey of permissions) {
    const key = rawKey.trim();
    const parts = key.split(".");
    if (parts.length !== 2) {
      throw new Error(`Invalid permission key "${key}". Use "<resource>.<action>" format, e.g. "blog.view".`);
    }
    const [resource, action] = parts;
    if (
      !Object.hasOwn(PERMISSION_CATALOG_ENTRIES, resource) ||
      !Object.hasOwn(PERMISSION_CATALOG_ENTRIES[resource].actions, action)
    ) {
      throw new Error(`Unknown permission key "${key}".`);
    }
    (access[resource] ??= {})[action] = true;
  }
  assertAccessPrerequisites(access);
  return access;
}

function makeParagraphNode(text: string): BlogNode {
  const cleaned = text.trim();
  return cleaned ? { type: "paragraph", content: [{ type: "text", text: cleaned }] } : { type: "paragraph" };
}

/** Converts simple Markdown text into a validated-shape TipTap/ProseMirror BlogNode tree. */
export function markdownToBlogBody(markdown: string): BlogNode {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: BlogNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block (3+ backticks; info string may include extra attributes after language token)
    const fenceMatch = /^(`{3,})(.*)$/.exec(trimmed);
    if (fenceMatch) {
      const fenceLen = fenceMatch[1].length;
      const firstToken = fenceMatch[2].trim().split(/\s+/, 1)[0] ?? "";
      const lang = /^[a-zA-Z0-9_+-]{1,40}$/.test(firstToken) ? firstToken : null;
      const closeFence = new RegExp(`^\`{${fenceLen},}\\s*$`);
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !closeFence.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing fence
      const code = codeLines.join("\n");
      blocks.push({
        type: "codeBlock",
        attrs: { language: lang },
        content: code ? [{ type: "text", text: code }] : [],
      });
      continue;
    }

    // Horizontal rule
    if (/^(?:---|\*\*\*|___)\s*$/.test(trimmed)) {
      blocks.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    // Heading (h1 is clamped to level 2 because BlogDocument headings allow levels 2..6)
    const headingMatch = /^(#{1,6})\s+(.+?)(?:\s+#+)?$/.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(6, Math.max(2, headingMatch[1].length));
      const text = headingMatch[2].trim();
      blocks.push({
        type: "heading",
        attrs: { level },
        content: text ? [{ type: "text", text }] : [],
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteParagraphs: BlogNode[] = [];
      let currentLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        const inner = lines[i].trim().replace(/^>\s?/, "").trim();
        if (inner) {
          currentLines.push(inner);
        } else if (currentLines.length) {
          quoteParagraphs.push(makeParagraphNode(currentLines.join(" ")));
          currentLines = [];
        }
        i += 1;
      }
      if (currentLines.length) quoteParagraphs.push(makeParagraphNode(currentLines.join(" ")));
      blocks.push({
        type: "blockquote",
        content: quoteParagraphs.length ? quoteParagraphs : [{ type: "paragraph" }],
      });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+(.+)$/.test(trimmed)) {
      const items: BlogNode[] = [];
      while (i < lines.length && /^[-*+]\s+(.+)$/.test(lines[i].trim())) {
        const match = /^[-*+]\s+(.+)$/.exec(lines[i].trim())!;
        items.push({ type: "listItem", content: [makeParagraphNode(match[1])] });
        i += 1;
      }
      if (items.length) blocks.push({ type: "bulletList", content: items });
      continue;
    }

    // Ordered list
    const orderedFirst = /^(\d+)\.\s+(.+)$/.exec(trimmed);
    if (orderedFirst) {
      const startNum = Number(orderedFirst[1]);
      const start = Number.isSafeInteger(startNum) && startNum >= 1 && startNum <= 1_000_000 ? startNum : 1;
      const items: BlogNode[] = [];
      while (i < lines.length && /^\d+\.\s+(.+)$/.test(lines[i].trim())) {
        const match = /^\d+\.\s+(.+)$/.exec(lines[i].trim())!;
        items.push({ type: "listItem", content: [makeParagraphNode(match[1])] });
        i += 1;
      }
      if (items.length) blocks.push({ type: "orderedList", attrs: { start }, content: items });
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i].trim();
      if (
        !current ||
        /^`{3,}/.test(current) ||
        /^(?:---|\*\*\*|___)\s*$/.test(current) ||
        /^#{1,6}\s+/.test(current) ||
        /^>\s?/.test(current) ||
        /^[-*+]\s+/.test(current) ||
        /^\d+\.\s+/.test(current)
      ) {
        break;
      }
      paraLines.push(current);
      i += 1;
    }
    if (paraLines.length === 0) {
      paraLines.push(trimmed);
      i += 1;
    }
    blocks.push(makeParagraphNode(paraLines.join(" ")));
  }

  return {
    type: "doc",
    content: blocks.length ? blocks : [{ type: "paragraph" }],
  };
}

const searchAdminInput = z
  .object({
    query: z.string().trim().min(1).max(120).describe("Search term across permitted admin workspaces."),
    scope: z.enum(ADMIN_SEARCH_SCOPES).optional().describe("Optional scope filter; defaults to 'all'."),
  })
  .strict();

const listToolsInput = z
  .object({
    app: z.enum(["paperwork", "devtools", "media"]).optional(),
    status: z.enum(["all", "enabled", "disabled", "archived"]).optional(),
    query: z.string().trim().max(120).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

const getToolInput = z
  .object({
    toolId: z.string().trim().min(1).max(160).describe("Stable managed toolId."),
  })
  .strict();

const listUsersInput = z
  .object({
    search: z.string().trim().max(120).optional().describe("Optional name or email filter."),
    status: z.enum(["all", "active", "suspended"]).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

const getRoleInput = z
  .object({
    roleId: z.string().trim().min(1).max(120),
  })
  .strict();

const listBlogPostsInput = z
  .object({
    search: z.string().trim().max(120).optional(),
    status: z.enum(["draft", "published", "scheduled", "trash"]).optional(),
    page: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const getBlogPostInput = z
  .object({
    postId: z.string().trim().min(1).max(120),
  })
  .strict();

const listBlogTaxonomyInput = z
  .object({
    kind: z.enum(["category", "tag"]),
    search: z.string().trim().max(120).optional(),
    page: z.number().int().min(1).max(100).optional(),
  })
  .strict();

const listTemplatesInput = z
  .object({
    status: z.enum(["all", "draft", "published", "archived"]).optional(),
    documentType: z.string().trim().max(60).optional(),
    query: z.string().trim().max(120).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

const getTemplateInput = z
  .object({
    templateId: z.string().trim().min(1).max(120),
  })
  .strict();

const queryAuditLogInput = z
  .object({
    query: z.string().trim().max(120).optional().describe("Matches actor, action, target, or metadata."),
    action: z.string().trim().max(120).optional().describe("Exact audit action filter, e.g. 'tool.toggle'."),
    hoursBack: z
      .number()
      .int()
      .min(1)
      .max(24 * 365)
      .optional()
      .describe("Limit to events within the last N hours."),
    page: z.number().int().min(1).max(50).optional(),
    pageSize: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const setToolEnabledInput = z
  .object({
    toolId: z.string().trim().min(1).max(160),
    enabled: z.boolean(),
  })
  .strict();

const setToolArchivedInput = z
  .object({
    toolId: z.string().trim().min(1).max(160),
    archived: z.boolean(),
  })
  .strict();

const updateToolMetadataInput = z
  .object({
    toolId: z.string().trim().min(1).max(160),
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((v) => v.name !== undefined || v.description !== undefined, "Provide name and/or description.");

const setFeatureFlagInput = z
  .object({
    app: z.enum(["paperwork", "devtools"]),
    key: z.string().trim().min(1).max(120),
    enabled: z.boolean(),
  })
  .strict();

const setUserStatusInput = z
  .object({
    targetUserId: z.string().trim().min(1).max(120),
    status: z.enum(["active", "suspended"]),
  })
  .strict();

const assignUserRolesInput = z
  .object({
    targetUserId: z.string().trim().min(1).max(120),
    roleIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20),
  })
  .strict();

const createBlogDraftInput = z
  .object({
    title: z.string().trim().min(1).max(200),
  })
  .strict();

const setBlogPostStateInput = z
  .object({
    postId: z.string().trim().min(1).max(120),
    action: z.enum(["publish", "unpublish", "schedule", "cancel_schedule", "trash", "restore_trash"]),
    scheduledAt: z
      .string()
      .datetime()
      .optional()
      .describe("Required ISO-8601 UTC timestamp when action is 'schedule'."),
  })
  .strict()
  .refine((v) => v.action !== "schedule" || Boolean(v.scheduledAt), "scheduledAt is required for action 'schedule'.");

const publishOrArchiveTemplateInput = z
  .object({
    templateId: z.string().trim().min(1).max(120),
    action: z.enum(["publish", "set_default", "archive"]),
  })
  .strict();

const updateSystemLimitInput = z
  .object({
    key: z.string().trim().min(1).max(120),
    value: z.number().int().min(1),
  })
  .strict();

const saveRoleInput = z
  .object({
    id: z.string().trim().min(1).max(128).optional().describe("Omit to create a custom role; provide to update one."),
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().min(1).max(2000).optional(),
    permissions: z
      .array(z.string().trim().min(1).max(80))
      .max(100)
      .optional()
      .describe(
        'Permission keys in "<resource>.<action>" format from PERMISSION_CATALOG (e.g. "blog.view", "blog.edit"). Always includes "admin.enter".',
      ),
  })
  .strict();

const deleteRoleInput = z
  .object({
    roleId: z.string().trim().min(1).max(128).describe("Custom role ID to delete (must be non-system and unassigned)."),
  })
  .strict();

const updateBlogDraftInput = z
  .object({
    postId: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(200).optional(),
    excerpt: z.string().trim().max(500).optional(),
    categoryId: z.string().trim().min(1).max(100).nullable().optional(),
    tagIds: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    relatedToolIds: z.array(z.string().trim().min(1).max(150)).max(12).optional(),
    seoTitle: z.string().trim().max(160).nullable().optional(),
    seoDescription: z.string().trim().max(320).nullable().optional(),
    bodyMarkdown: z
      .string()
      .max(200_000)
      .optional()
      .describe("Optional Markdown body that replaces the draft article body."),
  })
  .strict()
  .refine(
    (v) =>
      v.title !== undefined ||
      v.excerpt !== undefined ||
      v.categoryId !== undefined ||
      v.tagIds !== undefined ||
      v.relatedToolIds !== undefined ||
      v.seoTitle !== undefined ||
      v.seoDescription !== undefined ||
      v.bodyMarkdown !== undefined,
    "Provide at least one field to update on the blog draft.",
  );

const duplicateBlogPostInput = z
  .object({
    postId: z.string().trim().min(1).max(128),
  })
  .strict();

const saveBlogTermInput = z
  .object({
    kind: z.enum(["category", "tag"]),
    id: z.string().trim().min(1).max(100).optional().describe("Omit to create; provide to rename an existing term."),
    name: z.string().trim().min(1).max(100),
  })
  .strict();

const saveTemplateInput = z
  .object({
    id: z.string().trim().min(1).max(120).optional().describe("Existing template ID to update metadata."),
    sourceTemplateId: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Existing template ID to duplicate into a new draft."),
    name: z.string().trim().min(2).max(160).optional(),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^[a-z0-9-]+$/, "Slug must contain only lowercase letters, numbers, and hyphens.")
      .optional(),
    description: z.string().trim().max(500).optional(),
    category: z.enum(TEMPLATE_CATEGORIES).optional(),
    family: z.enum(TEMPLATE_LAYOUT_FAMILIES).optional(),
  })
  .strict();

const updateRuntimeSettingInput = z
  .object({
    key: z.enum(NON_SECRET_RUNTIME_SETTING_KEYS).describe("Non-secret platform runtime setting key."),
    value: z
      .union([z.string(), z.number(), z.boolean(), z.null()])
      .describe("Setting value, or null to clear the admin override and fall back to the environment default."),
  })
  .strict();

const createManagedToolInput = z
  .object({
    app: z.enum(["devtools", "media", "pdf", "design", "downloaders"]),
    key: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Folder key must be lowercase words joined by single hyphens.")
      .describe('Folder key under tools/ (creates toolId "<app>.<key>", e.g. "json-formatter").'),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(2000),
    slug: z.string().trim().min(1).max(120).optional().describe("Optional URL slug; defaults to slug from name."),
    category: z.enum(CATEGORY_KEYS as [string, ...string[]]).describe("Registered category key for the chosen app."),
    relatedToolIds: z
      .array(z.string().trim().min(1).max(200))
      .max(20)
      .optional()
      .describe("Optional list of existing managed toolIds to link as related tools."),
  })
  .strict();

const updateToolContentInput = z
  .object({
    toolId: z.string().trim().min(1).max(160),
    category: z
      .enum(CATEGORY_KEYS as [string, ...string[]])
      .nullable()
      .describe("Registered category key, or null to inherit from the tool spec."),
    relatedToolIds: z
      .array(z.string().trim().min(1).max(200))
      .max(20)
      .describe("List of related managed toolIds (not slugs). Pass [] to clear."),
  })
  .strict();

const reorderManagedToolsInput = z
  .object({
    app: z.enum(["paperwork", "devtools", "media", "pdf", "design", "downloaders"]),
    toolIds: z
      .array(z.string().trim().min(1).max(160))
      .min(1)
      .max(500)
      .describe("Complete ordered list of every registered toolId for this app, each appearing once."),
  })
  .strict();

const updateFeatureMetadataInput = z
  .object({
    app: z.enum(["paperwork", "devtools"]),
    key: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().min(1).max(2000).optional(),
  })
  .strict()
  .refine((v) => v.name !== undefined || v.description !== undefined, "Provide name and/or description.");

const emptyInput = z.object({}).strict();

/**
 * Builds the exact permission-filtered tool map for an admin assistant run.
 * Every read tool has `needsApproval: false`; every write tool has `needsApproval: true`.
 */
export function buildAdminAssistantTools(ctx: AdminAssistantToolContext): Record<string, AITool> {
  const { actorUserId, access, reportToolFailure } = ctx;
  const tools: Record<string, AITool> = {};
  const can = (resource: string, action: string) => hasPermission(access, resource, action);

  // --- READ / INSPECTION TOOLS (needsApproval: false) ---

  if (can("admin", "enter")) {
    tools.searchAdmin = wrapTool(
      "searchAdmin",
      {
        description:
          "Search across permitted Admin pages, settings, tools, templates, blog posts, users, roles, AI agents, and feature flags.",
        inputSchema: searchAdminInput,
        needsApproval: false,
        execute: async (raw) => {
          const { query, scope } = searchAdminInput.parse(raw);
          const result = await searchAdmin({ query, scope: scope ?? "all", access });
          return {
            ok: true,
            query: result.query,
            scope: result.scope,
            groups: result.groups.map((group) => ({
              id: group.id,
              label: group.label,
              hasMore: Boolean(group.hasMore),
              viewAllHref: group.viewAllHref,
              items: group.items.map((item) => ({
                id: item.id,
                kind: item.kind,
                title: item.title,
                subtitle: item.subtitle,
                badge: item.badge,
                href: item.href,
              })),
            })),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("tools", "view")) {
    tools.listTools = wrapTool(
      "listTools",
      {
        description: "List managed tools in the catalog, with optional filters by app, status, or search text.",
        inputSchema: listToolsInput,
        needsApproval: false,
        execute: async (raw) => {
          await requirePermission(actorUserId, "tools", "view");
          const { app, status = "all", query, limit = 40 } = listToolsInput.parse(raw);
          const q = query?.toLowerCase() ?? "";
          const all = await getAdminTools();
          const filtered = all.filter((tool) => {
            if (app && tool.app !== app) return false;
            if (status === "enabled" && (!tool.enabled || tool.archived)) return false;
            if (status === "disabled" && (tool.enabled || tool.archived)) return false;
            if (status === "archived" && !tool.archived) return false;
            if (
              q &&
              !tool.toolId.toLowerCase().includes(q) &&
              !tool.name.toLowerCase().includes(q) &&
              !(tool.slug ?? "").toLowerCase().includes(q) &&
              !tool.description.toLowerCase().includes(q)
            ) {
              return false;
            }
            return true;
          });
          return {
            ok: true,
            total: filtered.length,
            truncated: filtered.length > limit,
            tools: filtered.slice(0, limit).map((tool) => ({
              toolId: tool.toolId,
              app: tool.app,
              name: tool.name,
              slug: tool.slug,
              enabled: tool.enabled,
              archived: tool.archived,
              hasDefinition: tool.hasDefinition,
              hasSpecDraft: tool.hasSpecDraft,
              href: appHref(`/admin/tools/${tool.toolId}`),
            })),
          };
        },
      },
      reportToolFailure,
    );

    tools.getTool = wrapTool(
      "getTool",
      {
        description:
          "Inspect a single managed tool's metadata, SEO content summary, spec draft status, and translation coverage.",
        inputSchema: getToolInput,
        needsApproval: false,
        execute: async (raw) => {
          await requirePermission(actorUserId, "tools", "view");
          const { toolId } = getToolInput.parse(raw);
          const [row] = await db.select().from(managedToolsTable).where(eq(managedToolsTable.toolId, toolId)).limit(1);
          if (!row) return { ok: false, error: `Tool "${toolId}" not found.` };
          const content = await getToolContentRow(toolId);
          const translations = Object.fromEntries(
            locales.map((locale) => {
              const entry = row.translations?.[locale];
              return [
                locale,
                entry
                  ? { status: entry.status, messageCount: Object.keys(entry.messages ?? {}).length }
                  : { status: "missing", messageCount: 0 },
              ];
            }),
          );
          return {
            ok: true,
            tool: {
              toolId: row.toolId,
              app: row.app,
              name: row.name,
              slug: row.slug,
              description: row.description,
              enabled: row.enabled,
              archived: row.archived,
              hasSpecDraft: Boolean(row.specDraft),
              updatedAt: row.updatedAt.toISOString(),
              href: appHref(`/admin/tools/${row.toolId}`),
              content: content
                ? {
                    category: content.category,
                    keywords: content.keywords,
                    seoTitle: content.seoTitle,
                    seoDescription: content.seoDescription,
                  }
                : null,
              translations,
            },
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("features", "view")) {
    tools.listFeatures = wrapTool(
      "listFeatures",
      {
        description: "List all registered feature flags with their current enabled state and overrides.",
        inputSchema: emptyInput,
        needsApproval: false,
        execute: async () => {
          await requirePermission(actorUserId, "features", "view");
          const features = await getFeatures(featureManifest);
          return {
            ok: true,
            count: features.length,
            href: appHref("/admin/features"),
            features: features.map((flag) => ({
              app: flag.app,
              key: flag.key,
              name: flag.name,
              defaultName: flag.defaultName,
              description: flag.description,
              enabled: flag.enabled,
            })),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("users", "view")) {
    tools.listUsers = wrapTool(
      "listUsers",
      {
        description: "Search or list admin/platform users along with their account status and assigned roles.",
        inputSchema: listUsersInput,
        needsApproval: false,
        execute: async (raw) => {
          await requirePermission(actorUserId, "users", "view");
          const { search = "", status = "all", limit = 40 } = listUsersInput.parse(raw);
          const users = await listUsers(search);
          const filtered = status === "all" ? users : users.filter((u) => u.status === status);
          return {
            ok: true,
            total: filtered.length,
            truncated: filtered.length > limit,
            href: appHref(search ? `/admin/users?q=${encodeURIComponent(search)}` : "/admin/users"),
            users: filtered.slice(0, limit).map((user) => ({
              id: user.id,
              name: user.name,
              email: user.email,
              status: user.status,
              roles: user.roles,
            })),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("roles", "view")) {
    tools.listRoles = wrapTool(
      "listRoles",
      {
        description: "List all system and custom roles with descriptions and assigned user counts.",
        inputSchema: emptyInput,
        needsApproval: false,
        execute: async () => {
          await requirePermission(actorUserId, "roles", "view");
          const roles = await listRoles();
          return {
            ok: true,
            count: roles.length,
            href: appHref("/admin/roles"),
            roles: roles.map((role) => ({
              id: role.id,
              name: role.name,
              description: role.description,
              isSystem: role.isSystem,
              assignedUsers: role.assignedUsers,
              href: appHref(`/admin/roles/${role.id}`),
            })),
          };
        },
      },
      reportToolFailure,
    );

    tools.getRole = wrapTool(
      "getRole",
      {
        description: "Inspect a specific role's permission matrix and assigned user count.",
        inputSchema: getRoleInput,
        needsApproval: false,
        execute: async (raw) => {
          await requirePermission(actorUserId, "roles", "view");
          const { roleId } = getRoleInput.parse(raw);
          const role = await getRole(roleId);
          if (!role) return { ok: false, error: `Role "${roleId}" not found.` };
          return {
            ok: true,
            role: {
              id: role.id,
              name: role.name,
              description: role.description,
              isSystem: role.isSystem,
              assignedUsers: role.assignedUsers,
              access: role.access,
              href: appHref(`/admin/roles/${role.id}`),
            },
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("blog", "view")) {
    tools.listBlogPosts = wrapTool(
      "listBlogPosts",
      {
        description: "List blog posts in the admin panel, filterable by search query, status, and page.",
        inputSchema: listBlogPostsInput,
        needsApproval: false,
        execute: async (raw) => {
          const { search, status, page } = listBlogPostsInput.parse(raw);
          const result = await listBlogPosts(actorUserId, {
            ...(search ? { search } : {}),
            ...(status ? { status } : {}),
            ...(page ? { page } : {}),
          });
          return {
            ok: true,
            total: result.total,
            page: result.page,
            pageCount: result.pageCount,
            href: appHref("/admin/blog"),
            posts: result.items.map((post) => ({
              id: post.id,
              title: post.title,
              slug: post.slug,
              status: post.trashedAt
                ? "trash"
                : post.publishedRevisionId
                  ? "published"
                  : post.schedule
                    ? "scheduled"
                    : "draft",
              firstPublishedAt: post.firstPublishedAt ? post.firstPublishedAt.toISOString() : null,
              scheduledAt: post.schedule?.scheduledAt ? post.schedule.scheduledAt.toISOString() : null,
              hasUnpublishedChanges: post.hasUnpublishedChanges,
              updatedAt: post.updatedAt.toISOString(),
              href: appHref(`/admin/blog/${post.id}`),
            })),
          };
        },
      },
      reportToolFailure,
    );

    tools.getBlogPost = wrapTool(
      "getBlogPost",
      {
        description:
          "Inspect one blog post's title, slug, status, schedule, SEO metadata, categories, tags, and version.",
        inputSchema: getBlogPostInput,
        needsApproval: false,
        execute: async (raw) => {
          const { postId } = getBlogPostInput.parse(raw);
          const post = await getBlogPost(actorUserId, postId);
          if (!post) return { ok: false, error: `Blog post "${postId}" not found.` };
          const status = post.trashedAt
            ? "trash"
            : post.publishedRevisionId
              ? "published"
              : post.schedule
                ? "scheduled"
                : "draft";
          return {
            ok: true,
            post: {
              id: post.id,
              slug: post.slug,
              status,
              version: post.version,
              title: post.draftDocument.title,
              excerpt: post.draftDocument.excerpt,
              seoTitle: post.draftDocument.seoTitle,
              seoDescription: post.draftDocument.seoDescription,
              authorName: post.draftDocument.authorName,
              category: post.draftDocument.category,
              tags: post.draftDocument.tags,
              firstPublishedAt: post.firstPublishedAt ? post.firstPublishedAt.toISOString() : null,
              schedule: post.schedule,
              updatedAt: post.updatedAt.toISOString(),
              href: appHref(`/admin/blog/${post.id}`),
            },
          };
        },
      },
      reportToolFailure,
    );

    tools.listBlogTaxonomy = wrapTool(
      "listBlogTaxonomy",
      {
        description: "List blog categories or tags with their slugs and published post counts.",
        inputSchema: listBlogTaxonomyInput,
        needsApproval: false,
        execute: async (raw) => {
          const { kind, search, page = 1 } = listBlogTaxonomyInput.parse(raw);
          const result = await listBlogTaxonomy(actorUserId, kind, {
            ...(search ? { search } : {}),
            page,
          });
          const ids = result.items.map((item) => item.id);
          const countById = new Map<string, number>();
          if (ids.length > 0) {
            if (kind === "category") {
              const rows = await db
                .select({
                  id: blogPostsTable.publishedCategoryId,
                  postCount: count(blogPostsTable.id),
                })
                .from(blogPostsTable)
                .where(
                  and(
                    inArray(blogPostsTable.publishedCategoryId, ids),
                    sql`${blogPostsTable.publishedRevisionId} IS NOT NULL`,
                    sql`${blogPostsTable.trashedAt} IS NULL`,
                  ),
                )
                .groupBy(blogPostsTable.publishedCategoryId);
              for (const row of rows) {
                if (row.id) countById.set(row.id, row.postCount);
              }
            } else {
              const rows = await db
                .select({
                  id: blogPublishedPostTagsTable.tagId,
                  postCount: count(blogPublishedPostTagsTable.postId),
                })
                .from(blogPublishedPostTagsTable)
                .innerJoin(blogPostsTable, eq(blogPostsTable.id, blogPublishedPostTagsTable.postId))
                .where(
                  and(
                    inArray(blogPublishedPostTagsTable.tagId, ids),
                    sql`${blogPostsTable.publishedRevisionId} IS NOT NULL`,
                    sql`${blogPostsTable.trashedAt} IS NULL`,
                  ),
                )
                .groupBy(blogPublishedPostTagsTable.tagId);
              for (const row of rows) {
                countById.set(row.id, row.postCount);
              }
            }
          }
          return {
            ok: true,
            kind,
            count: result.total,
            page: result.page,
            pageCount: result.pageCount,
            truncated: result.page < result.pageCount,
            href: appHref("/admin/blog/taxonomy"),
            items: result.items.map((item) => ({
              id: item.id,
              name: item.name,
              slug: item.slug,
              postCount: countById.get(item.id) ?? 0,
            })),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("templates", "view")) {
    tools.listTemplates = wrapTool(
      "listTemplates",
      {
        description: "List invoice and document templates with optional filters by status, documentType, or query.",
        inputSchema: listTemplatesInput,
        needsApproval: false,
        execute: async (raw) => {
          await requirePermission(actorUserId, "templates", "view");
          const { status = "all", documentType, query, limit = 40 } = listTemplatesInput.parse(raw);
          const q = query?.toLowerCase() ?? "";
          const rows = await listTemplates();
          const filtered = rows.filter((row) => {
            if (status !== "all" && row.status !== status) return false;
            if (documentType && row.documentType !== documentType) return false;
            if (
              q &&
              !row.name.toLowerCase().includes(q) &&
              !row.slug.toLowerCase().includes(q) &&
              !(row.description ?? "").toLowerCase().includes(q)
            ) {
              return false;
            }
            return true;
          });
          return {
            ok: true,
            total: filtered.length,
            truncated: filtered.length > limit,
            href: appHref("/admin/templates"),
            templates: filtered.slice(0, limit).map((row) => ({
              id: row.id,
              name: row.name,
              slug: row.slug,
              documentType: row.documentType,
              category: row.category,
              status: row.status,
              isDefault: row.isDefault,
              updatedAt: row.updatedAt.toISOString(),
              href: appHref(`/admin/templates/${row.id}`),
            })),
          };
        },
      },
      reportToolFailure,
    );

    tools.getTemplate = wrapTool(
      "getTemplate",
      {
        description: "Inspect a single document/invoice template's metadata, status, layout family, and default flag.",
        inputSchema: getTemplateInput,
        needsApproval: false,
        execute: async (raw) => {
          await requirePermission(actorUserId, "templates", "view");
          const { templateId } = getTemplateInput.parse(raw);
          const template = await getTemplate(templateId);
          if (!template) return { ok: false, error: `Template "${templateId}" not found.` };
          return {
            ok: true,
            template: {
              id: template.id,
              name: template.name,
              slug: template.slug,
              description: template.description,
              documentType: template.documentType,
              category: template.category,
              layoutFamily: template.layoutFamily,
              status: template.status,
              isDefault: template.isDefault,
              updatedAt: template.updatedAt.toISOString(),
              href: appHref(`/admin/templates/${template.id}`),
            },
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("agents", "view")) {
    tools.listAgentsAndResources = wrapTool(
      "listAgentsAndResources",
      {
        description:
          "List configured AI agents, skills, MCP servers, custom tools, and tool connections (metadata only, never secrets or auth headers).",
        inputSchema: emptyInput,
        needsApproval: false,
        execute: async () => {
          await requirePermission(actorUserId, "agents", "view");
          const [agents, skills, mcpServers, customTools, connections] = await Promise.all([
            listAgents(),
            listSkills(),
            listMcpServers(),
            listCustomTools(),
            listConnections(),
          ]);
          return {
            ok: true,
            href: appHref("/admin/agents"),
            agents: agents.map((a) => ({
              id: a.id,
              key: a.key,
              name: a.name,
              command: a.command,
              enabled: a.enabled,
              sections: a.sections,
              defaultFor: a.defaultFor,
              model: a.model,
              effort: a.effort,
              subagentsMode: a.subagents.mode,
              href: appHref(`/admin/agents/${a.id}`),
            })),
            skills: skills.map((s) => ({
              id: s.id,
              key: s.key,
              name: s.name,
              description: s.description,
              href: appHref(`/admin/agents/skills/${s.id}`),
            })),
            mcpServers: mcpServers.map((m) => ({
              id: m.id,
              name: m.name,
              url: m.url,
              enabled: m.enabled,
              headerNames: m.headerNames,
              cachedToolCount: m.tools.length,
              lastError: m.lastError,
              href: appHref(`/admin/agents/mcp/${m.id}`),
            })),
            customTools: customTools.map((t) => ({
              id: t.id,
              key: t.key,
              name: t.name,
              kind: t.kind,
              method: t.http?.method ?? null,
              enabled: t.enabled,
              requiresApproval: t.requiresApproval,
              href: appHref(`/admin/agents/tools/${t.id}`),
            })),
            connections: connections.map((c) => ({
              id: c.id,
              key: c.key,
              name: c.name,
              baseUrl: c.baseUrl,
              savedSecretKeys: c.savedSecretValues,
              href: appHref(`/admin/agents/connections/${c.id}`),
            })),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("settings", "view")) {
    tools.getSettingsOverview = wrapTool(
      "getSettingsOverview",
      {
        description:
          "Inspect editable system limits and non-secret platform runtime setting statuses (secret values are always masked).",
        inputSchema: emptyInput,
        needsApproval: false,
        execute: async () => {
          await requirePermission(actorUserId, "settings", "view");
          const [runtimeProps, limits, limitRows] = await Promise.all([
            getRuntimeSettingsCardProps(can("settings", "edit")),
            loadSystemLimits(),
            db.select().from(systemLimitsTable),
          ]);
          const updatedAtByKey = new Map(limitRows.map((row) => [row.key, row.updatedAt.toISOString()]));
          return {
            ok: true,
            href: appHref("/admin/settings"),
            systemLimits: DATABASE_SYSTEM_LIMITS.map((key) => ({
              key,
              value: limits[key],
              ceiling: LIMIT_CEILINGS[key] ?? null,
              updatedAt: updatedAtByKey.get(key) ?? null,
            })),
            runtimeSettings: runtimeProps.settings.map((setting) => {
              const isSecret = setting.kind === "secret";
              return {
                key: setting.key,
                label: setting.label,
                kind: setting.kind,
                secret: isSecret,
                source: setting.source,
                configured: isSecret ? Boolean(setting.secretSet) : setting.value !== "" && setting.value !== null,
                value: isSecret ? (setting.secretSet ? "[CONFIGURED_SECRET]" : null) : setting.value,
              };
            }),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("audit", "view")) {
    tools.queryAuditLog = wrapTool(
      "queryAuditLog",
      {
        description:
          "Query recent Admin audit events by search text, exact action, or time window to see who changed what and when.",
        inputSchema: queryAuditLogInput,
        needsApproval: false,
        execute: async (raw) => {
          await requirePermission(actorUserId, "audit", "view");
          const { query = "", action = "", hoursBack, page = 1, pageSize = 20 } = queryAuditLogInput.parse(raw);
          const cutoff = hoursBack ? new Date(Date.now() - hoursBack * 60 * 60 * 1000) : null;
          const result = await listAuditEventsPage({ page, pageSize, query, action, cutoff });
          const params = new URLSearchParams();
          if (query) params.set("q", query);
          if (action) params.set("action", action);
          const qs = params.toString();
          return {
            ok: true,
            total: result.total,
            page: result.page,
            pageCount: result.pageCount,
            href: appHref(qs ? `/admin/audit?${qs}` : "/admin/audit"),
            events: result.events.map((event) => ({
              id: event.id,
              createdAt: event.createdAt.toISOString(),
              action: event.action,
              actorName: event.actorName,
              actorEmail: event.actorEmail,
              targetType: event.targetType,
              targetId: event.targetId,
              targetUserName: event.targetUserName,
              targetUserEmail: event.targetUserEmail,
              metadata: event.metadata,
            })),
          };
        },
      },
      reportToolFailure,
    );
  }

  // --- WRITE / MUTATING TOOLS (ALL MUST HAVE needsApproval: true) ---

  if (can("tools", "toggle")) {
    tools.setToolEnabled = wrapTool(
      "setToolEnabled",
      {
        description: "Enable or disable a managed tool in the catalog. Requires explicit admin approval.",
        inputSchema: setToolEnabledInput,
        needsApproval: true,
        execute: async (raw) => {
          const { toolId, enabled } = setToolEnabledInput.parse(raw);
          await setManagedToolEnabled(actorUserId, toolId, enabled);
          return {
            ok: true,
            mutated: true,
            summary: `${enabled ? "Enabled" : "Disabled"} tool "${toolId}".`,
            href: appHref(`/admin/tools/${toolId}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("tools", "archive")) {
    tools.setToolArchived = wrapTool(
      "setToolArchived",
      {
        description:
          "Archive or unarchive a managed tool (archiving also disables it). Requires explicit admin approval.",
        inputSchema: setToolArchivedInput,
        needsApproval: true,
        execute: async (raw) => {
          const { toolId, archived } = setToolArchivedInput.parse(raw);
          await setManagedToolArchived(actorUserId, toolId, archived);
          return {
            ok: true,
            mutated: true,
            summary: `${archived ? "Archived" : "Restored"} tool "${toolId}".`,
            href: appHref(`/admin/tools/${toolId}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("tools", "edit")) {
    tools.updateToolMetadata = wrapTool(
      "updateToolMetadata",
      {
        description: "Update a managed tool's display name and/or short description. Requires explicit admin approval.",
        inputSchema: updateToolMetadataInput,
        needsApproval: true,
        execute: async (raw) => {
          const { toolId, name, description } = updateToolMetadataInput.parse(raw);
          await updateManagedTool(actorUserId, toolId, {
            ...(name !== undefined ? { name } : {}),
            ...(description !== undefined ? { description } : {}),
          });
          return {
            ok: true,
            mutated: true,
            summary: `Updated metadata for tool "${toolId}".`,
            href: appHref(`/admin/tools/${toolId}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("features", "toggle")) {
    tools.setFeatureFlag = wrapTool(
      "setFeatureFlag",
      {
        description: "Enable or disable a registered feature flag. Requires explicit admin approval.",
        inputSchema: setFeatureFlagInput,
        needsApproval: true,
        execute: async (raw) => {
          const { app, key, enabled } = setFeatureFlagInput.parse(raw);
          await setFeatureEnabled(actorUserId, app, key, enabled, featureManifest);
          return {
            ok: true,
            mutated: true,
            summary: `${enabled ? "Enabled" : "Disabled"} feature flag "${app}:${key}".`,
            href: appHref("/admin/features"),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("users", "suspend")) {
    tools.setUserStatus = wrapTool(
      "setUserStatus",
      {
        description:
          "Suspend or reactivate a user account (respects last-active-admin protection). Requires explicit admin approval.",
        inputSchema: setUserStatusInput,
        needsApproval: true,
        execute: async (raw) => {
          const { targetUserId, status } = setUserStatusInput.parse(raw);
          await setUserStatus(actorUserId, targetUserId, status);
          return {
            ok: true,
            mutated: true,
            summary: `Set user "${targetUserId}" status to ${status}.`,
            href: appHref("/admin/users"),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("users", "assignRoles")) {
    tools.assignUserRoles = wrapTool(
      "assignUserRoles",
      {
        description:
          "Replace a user's assigned role IDs (always retains 'user' and protects the last admin). Requires explicit admin approval.",
        inputSchema: assignUserRolesInput,
        needsApproval: true,
        execute: async (raw) => {
          const { targetUserId, roleIds } = assignUserRolesInput.parse(raw);
          await assignUserRoles(actorUserId, targetUserId, roleIds);
          return {
            ok: true,
            mutated: true,
            summary: `Updated roles for user "${targetUserId}" to [${roleIds.join(", ")}].`,
            href: appHref("/admin/users"),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("blog", "create")) {
    tools.createBlogDraft = wrapTool(
      "createBlogDraft",
      {
        description: "Create a new unpublished blog post draft with the given title. Requires explicit admin approval.",
        inputSchema: createBlogDraftInput,
        needsApproval: true,
        execute: async (raw) => {
          const { title } = createBlogDraftInput.parse(raw);
          const post = await createBlogPost(actorUserId, { title });
          return {
            ok: true,
            mutated: true,
            postId: post.id,
            slug: post.slug,
            summary: `Created blog draft "${title}".`,
            href: appHref(`/admin/blog/${post.id}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("blog", "publish") || can("blog", "archive")) {
    tools.setBlogPostState = wrapTool(
      "setBlogPostState",
      {
        description:
          "Change a blog post's lifecycle state (publish, unpublish, schedule, cancel_schedule, trash, restore_trash). Requires explicit admin approval.",
        inputSchema: setBlogPostStateInput,
        needsApproval: true,
        execute: async (raw) => {
          const { postId, action, scheduledAt } = setBlogPostStateInput.parse(raw);
          const current = await getBlogPost(actorUserId, postId);
          if (!current) return { ok: false, error: `Blog post "${postId}" not found.` };
          const payload = { postId, version: current.version };
          if (action === "publish") await publishBlogPost(actorUserId, payload);
          else if (action === "unpublish") await unpublishBlogPost(actorUserId, payload);
          else if (action === "schedule") await scheduleBlogPost(actorUserId, { ...payload, scheduledAt });
          else if (action === "cancel_schedule") await cancelBlogSchedule(actorUserId, payload);
          else if (action === "trash") await trashBlogPost(actorUserId, payload);
          else await restoreTrashedBlogPost(actorUserId, payload);
          return {
            ok: true,
            mutated: true,
            postId,
            summary: `Applied "${action}" to blog post "${current.draftDocument.title}".`,
            href: appHref(`/admin/blog/${postId}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("templates", "publish") || can("templates", "archive")) {
    tools.publishOrArchiveTemplate = wrapTool(
      "publishOrArchiveTemplate",
      {
        description:
          "Publish a document/invoice template, mark a published template as default, or archive a template. Requires explicit admin approval.",
        inputSchema: publishOrArchiveTemplateInput,
        needsApproval: true,
        execute: async (raw) => {
          const { templateId, action } = publishOrArchiveTemplateInput.parse(raw);
          if (action === "publish") await publishDocumentTemplate(actorUserId, templateId);
          else if (action === "set_default") await setDefaultDocumentTemplate(actorUserId, templateId);
          else await archiveDocumentTemplate(actorUserId, templateId);
          return {
            ok: true,
            mutated: true,
            templateId,
            summary: `Applied "${action}" to template "${templateId}".`,
            href: appHref(`/admin/templates/${templateId}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("settings", "edit")) {
    tools.updateSystemLimit = wrapTool(
      "updateSystemLimit",
      {
        description:
          "Update an editable database system limit (capped at its hard safety ceiling). Requires explicit admin approval.",
        inputSchema: updateSystemLimitInput,
        needsApproval: true,
        execute: async (raw) => {
          const { key, value } = updateSystemLimitInput.parse(raw);
          const [row] = await db
            .select({ updatedAt: systemLimitsTable.updatedAt })
            .from(systemLimitsTable)
            .where(eq(systemLimitsTable.key, key))
            .limit(1);
          if (!row) return { ok: false, error: `Unknown system limit "${key}".` };
          const saved = await updateSystemLimit(actorUserId, key, {
            value,
            updatedAt: row.updatedAt.toISOString(),
          });
          return {
            ok: true,
            mutated: true,
            key,
            value: saved.value,
            summary: `Updated system limit "${key}" to ${saved.value}.`,
            href: appHref("/admin/settings/limits"),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("roles", "create") || can("roles", "edit")) {
    tools.saveRole = wrapTool(
      "saveRole",
      {
        description:
          'Create a new custom role (omit id) or update an existing non-system role (provide id), including permission keys in "<resource>.<action>" format. Requires explicit admin approval.',
        inputSchema: saveRoleInput,
        needsApproval: true,
        execute: async (raw) => {
          const { id, name, description, permissions } = saveRoleInput.parse(raw);
          if (!id) {
            if (!name || !description) {
              return { ok: false, error: "Both name and description are required when creating a custom role." };
            }
            let nextAccess: Access | undefined;
            if (permissions && permissions.length > 0) {
              await requirePermission(actorUserId, "roles", "edit");
              nextAccess = permissionsToAccess(permissions);
            }
            const created = await createCustomRole(actorUserId, { name, description });
            if (nextAccess) {
              await updateCustomRole(actorUserId, created.id, { access: nextAccess });
            }
            return {
              ok: true,
              mutated: true,
              action: "created",
              id: created.id,
              name: created.name,
              href: appHref(`/admin/roles/${created.id}`),
              summary: `Created custom role "${created.name}".`,
            };
          }

          if (name === undefined && description === undefined && permissions === undefined) {
            return { ok: false, error: "Provide at least one field to update (name, description, or permissions)." };
          }
          const nextAccess = permissions !== undefined ? permissionsToAccess(permissions) : undefined;
          const updated = await updateCustomRole(actorUserId, id, {
            ...(name !== undefined ? { name } : {}),
            ...(description !== undefined ? { description } : {}),
            ...(nextAccess !== undefined ? { access: nextAccess } : {}),
          });
          return {
            ok: true,
            mutated: true,
            action: "updated",
            id: updated.id,
            name: updated.name,
            href: appHref(`/admin/roles/${updated.id}`),
            summary: `Updated custom role "${updated.name}".`,
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("roles", "delete")) {
    tools.deleteRole = wrapTool(
      "deleteRole",
      {
        description:
          "Delete an unassigned custom role (system roles cannot be deleted). Requires explicit admin approval.",
        inputSchema: deleteRoleInput,
        needsApproval: true,
        execute: async (raw) => {
          const { roleId } = deleteRoleInput.parse(raw);
          await deleteCustomRole(actorUserId, roleId);
          return {
            ok: true,
            mutated: true,
            roleId,
            summary: `Deleted custom role "${roleId}".`,
            href: appHref("/admin/roles"),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("blog", "edit")) {
    tools.updateBlogDraft = wrapTool(
      "updateBlogDraft",
      {
        description:
          "Update fields on an existing blog post draft (title, excerpt, categoryId, tagIds, relatedToolIds, seoTitle, seoDescription, and/or bodyMarkdown). Post slugs are managed automatically from the title. Requires explicit admin approval.",
        inputSchema: updateBlogDraftInput,
        needsApproval: true,
        execute: async (raw) => {
          const { postId, title, excerpt, categoryId, tagIds, relatedToolIds, seoTitle, seoDescription, bodyMarkdown } =
            updateBlogDraftInput.parse(raw);
          const post = await getBlogPost(actorUserId, postId);
          if (!post) return { ok: false, error: `Blog post "${postId}" not found.` };
          const nextDoc: BlogDocument = {
            ...post.draftDocument,
            ...(title !== undefined ? { title } : {}),
            ...(excerpt !== undefined ? { excerpt } : {}),
            ...(categoryId !== undefined
              ? { category: categoryId === null ? null : { id: categoryId, label: categoryId } }
              : {}),
            ...(tagIds !== undefined ? { tags: tagIds.map((id) => ({ id, label: id })) } : {}),
            ...(relatedToolIds !== undefined ? { relatedToolIds } : {}),
            ...(seoTitle !== undefined ? { seoTitle: seoTitle || null } : {}),
            ...(seoDescription !== undefined ? { seoDescription: seoDescription || null } : {}),
            ...(bodyMarkdown !== undefined ? { body: markdownToBlogBody(bodyMarkdown) } : {}),
          };
          const saved = await saveBlogDraft(actorUserId, {
            postId,
            version: post.version,
            document: nextDoc,
            mode: "manual",
          });
          return {
            ok: true,
            mutated: true,
            postId: saved.id,
            slug: saved.slug,
            version: saved.version,
            summary: `Updated blog draft "${nextDoc.title}".`,
            href: appHref(`/admin/blog/${saved.id}`),
          };
        },
      },
      reportToolFailure,
    );

    tools.saveBlogTerm = wrapTool(
      "saveBlogTerm",
      {
        description: "Create a new blog category/tag or rename an existing one. Requires explicit admin approval.",
        inputSchema: saveBlogTermInput,
        needsApproval: true,
        execute: async (raw) => {
          const parsed = saveBlogTermInput.parse(raw);
          const saved = await saveBlogTerm(actorUserId, parsed);
          return {
            ok: true,
            mutated: true,
            action: parsed.id ? "updated" : "created",
            kind: parsed.kind,
            id: saved.id,
            name: saved.name,
            slug: saved.slug,
            summary: `${parsed.id ? "Renamed" : "Created"} blog ${parsed.kind} "${saved.name}".`,
            href: appHref("/admin/blog/taxonomy"),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("blog", "create") && can("blog", "view")) {
    tools.duplicateBlogPost = wrapTool(
      "duplicateBlogPost",
      {
        description: "Duplicate an existing blog post into a new unpublished draft. Requires explicit admin approval.",
        inputSchema: duplicateBlogPostInput,
        needsApproval: true,
        execute: async (raw) => {
          const { postId } = duplicateBlogPostInput.parse(raw);
          const copy = await duplicateBlogPost(actorUserId, { postId });
          return {
            ok: true,
            mutated: true,
            sourcePostId: postId,
            postId: copy.id,
            slug: copy.slug,
            summary: `Duplicated blog post "${postId}" to new draft "${copy.slug}".`,
            href: appHref(`/admin/blog/${copy.id}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("templates", "create") || can("templates", "edit")) {
    tools.saveTemplate = wrapTool(
      "saveTemplate",
      {
        description:
          "Create a new invoice template draft, duplicate an existing template (provide sourceTemplateId), or update a template's metadata (provide id). Requires explicit admin approval.",
        inputSchema: saveTemplateInput,
        needsApproval: true,
        execute: async (raw) => {
          const { id, sourceTemplateId, name, slug, description, category, family } = saveTemplateInput.parse(raw);
          if (id && sourceTemplateId) {
            return {
              ok: false,
              error: "Provide either id (to update metadata) or sourceTemplateId (to duplicate), not both.",
            };
          }
          if (id) {
            if (slug !== undefined || family !== undefined) {
              const immutable = [slug !== undefined ? "slug" : null, family !== undefined ? "family" : null]
                .filter(Boolean)
                .join(" and ");
              throw new Error(`Cannot change ${immutable} when updating an existing template.`);
            }
            if (name === undefined && description === undefined && category === undefined) {
              return { ok: false, error: "Provide name, description, and/or category when updating a template." };
            }
            const saved = await updateDocumentTemplate(actorUserId, id, {
              ...(name !== undefined ? { name } : {}),
              ...(description !== undefined ? { description } : {}),
              ...(category !== undefined ? { category } : {}),
            });
            return {
              ok: true,
              mutated: true,
              action: "updated",
              templateId: saved.id,
              slug: saved.slug,
              name: saved.name,
              summary: `Updated template "${saved.name}".`,
              href: appHref(
                saved.layoutFamily === "advanced"
                  ? `/admin/templates/${saved.id}/advanced`
                  : `/admin/templates/${saved.id}`,
              ),
            };
          }
          if (sourceTemplateId) {
            if (!name) return { ok: false, error: "name is required when duplicating a template." };
            const nextSlug = slug ?? slugFromName(name);
            const saved = await duplicateDocumentTemplate(actorUserId, sourceTemplateId, { name, slug: nextSlug });
            return {
              ok: true,
              mutated: true,
              action: "duplicated",
              templateId: saved.id,
              slug: saved.slug,
              name: saved.name,
              summary: `Duplicated template "${sourceTemplateId}" to "${saved.name}".`,
              href: appHref(
                saved.layoutFamily === "advanced"
                  ? `/admin/templates/${saved.id}/advanced`
                  : `/admin/templates/${saved.id}`,
              ),
            };
          }
          if (!name) return { ok: false, error: "name is required when creating a template." };
          const layoutFamily: LayoutFamily = family ?? "classic";
          const nextCategory: TemplateCategory = category ?? "professional";
          const nextSlug = slug ?? slugFromName(name);
          const saved = await createInvoiceTemplate(actorUserId, {
            name,
            slug: nextSlug,
            description: description ?? "",
            category: nextCategory,
            layoutFamily,
            config: getDefaultTemplateConfigByFamily(layoutFamily),
          });
          return {
            ok: true,
            mutated: true,
            action: "created",
            templateId: saved.id,
            slug: saved.slug,
            name: saved.name,
            summary: `Created invoice template "${saved.name}".`,
            href: appHref(`/admin/templates/${saved.id}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("settings", "edit")) {
    tools.updateRuntimeSetting = wrapTool(
      "updateRuntimeSetting",
      {
        description:
          "Update or clear a non-secret platform runtime setting (or activate an already-configured AI/email provider). Secret API keys/tokens/passwords cannot be set here and must be entered directly in Admin Settings. Requires explicit admin approval.",
        inputSchema: updateRuntimeSettingInput,
        needsApproval: true,
        execute: async (raw) => {
          const { key, value } = updateRuntimeSettingInput.parse(raw);
          const definition = RUNTIME_SETTINGS[key as RuntimeSettingKey];
          if (!definition || definition.kind === "secret" || key === "uploads.cloudinary.apiKey") {
            return { ok: false, error: "Secret settings must be entered directly in Admin Settings." };
          }
          if ((key === "ai.provider" || key === "email.provider") && typeof value === "string") {
            await activateProvider(actorUserId, key, value);
          } else {
            await updateRuntimeSetting(actorUserId, key, value);
          }
          const sectionSlug = definition.group === "site" ? "email" : definition.group;
          return {
            ok: true,
            mutated: true,
            key,
            value,
            summary:
              value === null
                ? `Cleared admin override for runtime setting "${key}".`
                : `Updated runtime setting "${key}" to ${JSON.stringify(value)}.`,
            href: appHref(`/admin/settings/${sectionSlug}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("tools", "edit")) {
    tools.createManagedTool = wrapTool(
      "createManagedTool",
      {
        description:
          "Create a new disabled managed tool database row for devtools or media (folder key becomes '<app>.<key>'). Requires explicit admin approval.",
        inputSchema: createManagedToolInput,
        needsApproval: true,
        execute: async (raw) => {
          const { app, key, name, description, slug, category, relatedToolIds } = createManagedToolInput.parse(raw);
          if (TOOL_CATEGORIES[category as keyof typeof TOOL_CATEGORIES]?.app !== app) {
            return { ok: false, error: `Category "${category}" is not registered for "${app}".` };
          }
          if (relatedToolIds && relatedToolIds.length > 0) {
            await requirePermission(actorUserId, "tools", "edit");
            const candidateToolId = `${app}.${key}`;
            if (relatedToolIds.includes(candidateToolId)) {
              return { ok: false, error: "A tool cannot be related to itself." };
            }
            const uniqueIds = [...new Set(relatedToolIds)];
            const existingRows = await db
              .select({ toolId: managedToolsTable.toolId })
              .from(managedToolsTable)
              .where(inArray(managedToolsTable.toolId, uniqueIds));
            const knownIds = new Set(existingRows.map((row) => row.toolId));
            const missing = uniqueIds.find((relatedId) => !knownIds.has(relatedId));
            if (missing) {
              return {
                ok: false,
                error: `Related tools must be tool ids, not slugs: ${missing} is not registered.`,
              };
            }
          }
          const created = await createManagedTool(actorUserId, {
            app,
            key,
            name,
            description,
            ...(slug !== undefined ? { slug } : {}),
            category,
          });
          if (relatedToolIds && relatedToolIds.length > 0) {
            await updateToolContent(actorUserId, created.toolId, { category, relatedToolIds });
          }
          return {
            ok: true,
            mutated: true,
            toolId: created.toolId,
            app: created.app,
            slug: created.slug,
            summary: `Created disabled managed tool "${created.name}" (${created.toolId}).`,
            href: appHref(`/admin/tools/${created.toolId}`),
          };
        },
      },
      reportToolFailure,
    );

    tools.updateToolContent = wrapTool(
      "updateToolContent",
      {
        description:
          "Update a managed tool's catalog category and curated relatedToolIds list. Requires explicit admin approval.",
        inputSchema: updateToolContentInput,
        needsApproval: true,
        execute: async (raw) => {
          const { toolId, category, relatedToolIds } = updateToolContentInput.parse(raw);
          await updateToolContent(actorUserId, toolId, { category, relatedToolIds });
          return {
            ok: true,
            mutated: true,
            toolId,
            category,
            relatedToolIds,
            summary: `Updated content settings for tool "${toolId}".`,
            href: appHref(`/admin/tools/${toolId}`),
          };
        },
      },
      reportToolFailure,
    );

    tools.reorderManagedTools = wrapTool(
      "reorderManagedTools",
      {
        description:
          "Reorder all registered managed tools within one app (must list every registered toolId for that app exactly once). Requires explicit admin approval.",
        inputSchema: reorderManagedToolsInput,
        needsApproval: true,
        execute: async (raw) => {
          const { app, toolIds } = reorderManagedToolsInput.parse(raw);
          await reorderManagedTools(actorUserId, app, toolIds);
          return {
            ok: true,
            mutated: true,
            app,
            count: toolIds.length,
            summary: `Reordered ${toolIds.length} ${app} tools.`,
            href: appHref("/admin/tools"),
          };
        },
      },
      reportToolFailure,
    );
  }

  if (can("features", "edit")) {
    tools.updateFeatureMetadata = wrapTool(
      "updateFeatureMetadata",
      {
        description:
          "Update a registered feature flag's display name and/or description. Requires explicit admin approval.",
        inputSchema: updateFeatureMetadataInput,
        needsApproval: true,
        execute: async (raw) => {
          const { app, key, name, description } = updateFeatureMetadataInput.parse(raw);
          const saved = await updateFeature(
            actorUserId,
            app,
            key,
            {
              ...(name !== undefined ? { name } : {}),
              ...(description !== undefined ? { description } : {}),
            },
            featureManifest,
          );
          return {
            ok: true,
            mutated: true,
            app: saved.app,
            key: saved.key,
            name: saved.name,
            summary: `Updated feature flag metadata for "${saved.app}:${saved.key}".`,
            href: appHref("/admin/features"),
          };
        },
      },
      reportToolFailure,
    );
  }

  Object.assign(tools, buildAdminAgentTools(ctx));

  return tools;
}

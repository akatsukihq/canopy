/**
 * Server-only RBAC-scoped tool registry for the platform-level Admin Assistant.
 * Read tools auto-run (needsApproval: false) and never return encrypted secrets.
 * Write tools ALWAYS set needsApproval: true and execute through audited domain mutations.
 */
import "server-only";
import { z } from "zod";
import { db, eq, getToolContentRow, managedToolsTable, systemLimitsTable } from "../../db/index.ts";
import type { AITool } from "../ai/types.ts";
import { hasPermission, type Access } from "../authorization/index.ts";
import { humanizeName } from "../observability/langfuse.ts";
import { appHref } from "../routing/subdomains.ts";
import { getAdminTools } from "../tool-framework/manifest.ts";
import { LIMIT_CEILINGS } from "../tool-framework/limits.ts";
import { DATABASE_SYSTEM_LIMITS, loadSystemLimits } from "../tool-framework/systemLimits.ts";
import { locales } from "../i18n/config.ts";
import {
  archiveDocumentTemplate,
  assignUserRoles,
  publishDocumentTemplate,
  setDefaultDocumentTemplate,
  setFeatureEnabled,
  setManagedToolArchived,
  setManagedToolEnabled,
  setUserStatus,
  updateManagedTool,
  writeAudit,
} from "./adminMutations.ts";
import { getRole, getTemplate, listAuditEventsPage, listRoles, listTemplates, listUsers } from "./data.ts";
import { featureManifest, getFeatures, requirePermission } from "./queries.ts";
import { getRuntimeSettingsCardProps } from "./runtimeSettings.ts";
import { ADMIN_SEARCH_SCOPES, searchAdmin } from "./search.ts";
import { updateSystemLimit } from "./systemLimits.ts";
import {
  cancelBlogSchedule,
  createBlogPost,
  publishBlogPost,
  restoreTrashedBlogPost,
  scheduleBlogPost,
  trashBlogPost,
  unpublishBlogPost,
} from "../blog/mutations.ts";
import { getBlogPost, listBlogPosts } from "../blog/queries.ts";
import { getAgent, listAgents, listMcpServers, listSkills, updateAgent } from "../agents/store.ts";
import { listConnections, listTools as listCustomTools } from "../agents/toolStore.ts";
import type { AgentInput } from "../agents/types.ts";

export type AdminAssistantToolContext = {
  actorUserId: string;
  access: Access;
  reportToolFailure: (toolName: string, error: unknown) => void;
};

/** Exact set of write tool names exposed by the platform admin assistant. */
export const ADMIN_ASSISTANT_WRITE_TOOLS = new Set<string>([
  "setToolEnabled",
  "setToolArchived",
  "updateToolMetadata",
  "setFeatureFlag",
  "setUserStatus",
  "assignUserRoles",
  "createBlogDraft",
  "setBlogPostState",
  "publishOrArchiveTemplate",
  "updateSystemLimit",
  "setAgentEnabled",
]);

function safeError(error: unknown): string {
  return error instanceof Error ? error.message : "Operation failed.";
}

function withTrace(name: string, tool: AITool): AITool {
  return {
    ...tool,
    trace: tool.trace ?? {
      displayName: `Admin tool · ${humanizeName(name)}`,
      kind: "builtin",
      rawName: name,
    },
  };
}

function wrapTool(
  name: string,
  spec: Omit<AITool, "execute"> & {
    execute: (input: unknown, context: { toolCallId: string; signal?: AbortSignal }) => Promise<unknown>;
  },
  reportToolFailure: (toolName: string, error: unknown) => void,
): AITool {
  return withTrace(name, {
    ...spec,
    execute: async (input, context) => {
      try {
        return await spec.execute(input, context);
      } catch (error) {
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

const setAgentEnabledInput = z
  .object({
    agentId: z.string().trim().min(1).max(120),
    enabled: z.boolean(),
  })
  .strict();

const emptyInput = z.object({}).strict();

/**
 * Builds the exact permission-filtered tool map for an admin assistant run.
 * Every read tool has `needsApproval: false`; every write tool has `needsApproval: true`.
 */
export function buildAdminAssistantTools({
  actorUserId,
  access,
  reportToolFailure,
}: AdminAssistantToolContext): Record<string, AITool> {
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

  if (can("agents", "edit")) {
    tools.setAgentEnabled = wrapTool(
      "setAgentEnabled",
      {
        description: "Enable or disable an AI agent in /admin/agents. Requires explicit admin approval.",
        inputSchema: setAgentEnabledInput,
        needsApproval: true,
        execute: async (raw) => {
          await requirePermission(actorUserId, "agents", "edit");
          const { agentId, enabled } = setAgentEnabledInput.parse(raw);
          const existing = await getAgent(agentId);
          if (!existing) return { ok: false, error: `AI agent "${agentId}" not found.` };
          const nextInput: AgentInput = {
            key: existing.key,
            name: existing.name,
            description: existing.description,
            command: existing.command,
            aliases: existing.aliases,
            persona: existing.persona,
            model: existing.model,
            effort: existing.effort,
            sections: existing.sections,
            defaultFor: existing.defaultFor,
            outputSchema: existing.outputSchema,
            proposesDocument: existing.proposesDocument,
            requiresDocument: existing.requiresDocument,
            webSearch: existing.webSearch,
            builtinTools: existing.builtinTools,
            skillIds: existing.skillIds,
            mcpTools: existing.mcpTools,
            customTools: existing.customTools.map((attachment) => ({
              toolId: attachment.toolId,
              inputs: preserveSecretInputs(attachment.inputs, attachment.savedSecrets),
            })),
            connections: existing.connections.map((attachment) => ({
              connectionId: attachment.connectionId,
              inputs: preserveSecretInputs(attachment.inputs, attachment.savedSecrets),
            })),
            subagents: existing.subagents,
            enabled,
          };
          const updated = await updateAgent(agentId, nextInput, existing.version, actorUserId);
          await db.transaction((tx) =>
            writeAudit(tx, actorUserId, "agent.update", "ai_agent", updated.id, {
              key: updated.key,
              name: updated.name,
              enabled: updated.enabled,
              source: "admin_assistant",
            }),
          );
          return {
            ok: true,
            mutated: true,
            agentId: updated.id,
            summary: `${updated.enabled ? "Enabled" : "Disabled"} AI agent "${updated.name}".`,
            href: appHref(`/admin/agents/${updated.id}`),
          };
        },
      },
      reportToolFailure,
    );
  }

  return tools;
}

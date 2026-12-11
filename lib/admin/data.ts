import {
  aiAgentsTable,
  aiMcpServersTable,
  aiSkillsTable,
  aiToolConnectionsTable,
  aiToolsTable,
  alias,
  and,
  auditEventsTable,
  authUser,
  blogCategoriesTable,
  blogPostsTable,
  blogTagsTable,
  count,
  db,
  desc,
  eq,
  featureOverridesTable,
  ilike,
  inArray,
  invoiceTemplatesTable,
  managedToolsTable,
  or,
  rolesTable,
  sql,
  userRolesTable,
} from "../../db/index.ts";
import { Cache, CACHE_NAMESPACES } from "../cache/index.ts";
import { appHref } from "../routing/subdomains.ts";
import { limitLabel, SETTINGS_SECTIONS } from "./settingsSections.ts";
import { isDeletedAuditAction } from "./auditActions.ts";

const rolesCache = new Cache(CACHE_NAMESPACES.ROLES);
const auditActor = alias(authUser, "audit_actor");
const auditTargetUser = alias(authUser, "audit_target_user");
export async function listUsers(search = "") {
  const query = search.trim();
  const rows = await db
    .select({
      id: authUser.id,
      name: authUser.name,
      email: authUser.email,
      image: authUser.image,
      status: authUser.status,
      roleId: userRolesTable.roleId,
    })
    .from(authUser)
    .leftJoin(userRolesTable, eq(userRolesTable.userId, authUser.id))
    .where(query ? or(ilike(authUser.name, `%${query}%`), ilike(authUser.email, `%${query}%`)) : undefined)
    .orderBy(authUser.email);

  const users = new Map<
    string,
    {
      id: string;
      name: string;
      email: string;
      image: string | null;
      status: "active" | "suspended";
      roles: string[];
    }
  >();
  for (const row of rows) {
    const user = users.get(row.id) ?? { ...row, roles: [] };
    if (row.roleId) user.roles.push(row.roleId);
    users.set(row.id, user);
  }
  return [...users.values()];
}

export async function listRoleUsers(roleId: string, assigned: boolean, search = "", offset = 0) {
  const query = search.trim().replace(/[\\%_]/g, "\\$&");
  const membership = sql`exists (select 1 from ${userRolesTable} where ${userRolesTable.userId} = ${authUser.id} and ${userRolesTable.roleId} = ${roleId})`;
  const filter = and(
    assigned ? membership : sql`not ${membership}`,
    query ? or(ilike(authUser.name, `%${query}%`), ilike(authUser.email, `%${query}%`)) : undefined,
  );
  const users = await db
    .select({
      id: authUser.id,
      name: authUser.name,
      email: authUser.email,
      image: authUser.image,
      status: authUser.status,
    })
    .from(authUser)
    .where(filter)
    .orderBy(authUser.name, authUser.id)
    .limit(25)
    .offset(offset);
  const [total] = await db.select({ value: count() }).from(authUser).where(filter);
  return { users, total: total.value, hasMore: offset + users.length < total.value };
}

export type RoleUser = Awaited<ReturnType<typeof listRoleUsers>>["users"][number];
export type RoleUsersPage = Awaited<ReturnType<typeof listRoleUsers>>;

export async function listRoles() {
  const [roles, memberships] = await Promise.all([
    rolesCache.remember(
      "all",
      async () =>
        db
          .select({
            id: rolesTable.id,
            name: rolesTable.name,
            description: rolesTable.description,
            access: rolesTable.access,
            isSystem: rolesTable.isSystem,
          })
          .from(rolesTable)
          .orderBy(rolesTable.isSystem, rolesTable.name),
      24 * 60 * 60,
    ),
    db
      .select({ roleId: userRolesTable.roleId, assignedUsers: count(userRolesTable.userId) })
      .from(userRolesTable)
      .groupBy(userRolesTable.roleId),
  ]);
  const counts = new Map(memberships.map(({ roleId, assignedUsers }) => [roleId, assignedUsers]));
  return roles.map((role) => ({ ...role, assignedUsers: counts.get(role.id) ?? 0 }));
}

export async function getRole(roleId: string) {
  return (await listRoles()).find((role) => role.id === roleId);
}

export async function listTemplates() {
  return db.select().from(invoiceTemplatesTable).orderBy(desc(invoiceTemplatesTable.updatedAt));
}

export async function getTemplate(templateId: string) {
  const [template] = await db
    .select()
    .from(invoiceTemplatesTable)
    .where(eq(invoiceTemplatesTable.id, templateId))
    .limit(1);
  return template;
}

function auditEventsQuery() {
  return db
    .select({
      id: auditEventsTable.id,
      actorUserId: auditEventsTable.actorUserId,
      actorName: auditActor.name,
      actorEmail: auditActor.email,
      action: auditEventsTable.action,
      targetType: auditEventsTable.targetType,
      targetId: auditEventsTable.targetId,
      targetUserName: auditTargetUser.name,
      targetUserEmail: auditTargetUser.email,
      metadata: auditEventsTable.metadata,
      createdAt: auditEventsTable.createdAt,
    })
    .from(auditEventsTable)
    .leftJoin(auditActor, eq(auditActor.id, auditEventsTable.actorUserId))
    .leftJoin(
      auditTargetUser,
      and(eq(auditEventsTable.targetType, "user"), eq(auditTargetUser.id, auditEventsTable.targetId)),
    );
}

const NON_AUTOSAVE_AUDIT_EVENT = sql`NOT (${auditEventsTable.action} = 'blog.save' AND ${auditEventsTable.metadata}->>'mode' = 'autosave')`;

export type ResolvedAuditTarget = {
  typeLabel: string;
  name: string;
  secondary?: string;
  href?: string;
  deleted?: boolean;
};

export type AuditTargetLookups = {
  tools: Map<string, { name: string; slug: string | null }>;
  templates: Map<string, { name: string; slug: string }>;
  roles: Map<string, { name: string }>;
  features: Map<string, { name: string }>;
  blogPosts: Map<string, { title: string; slug: string; trashedAt?: Date | null }>;
  blogCategories: Map<string, { name: string; slug: string }>;
  blogTags: Map<string, { name: string; slug: string }>;
  agents: Map<string, { name: string; key: string }>;
  skills: Map<string, { name: string; key: string }>;
  mcpServers: Map<string, { name: string; url: string }>;
  aiTools: Map<string, { name: string; key: string }>;
  aiConnections: Map<string, { name: string; key: string }>;
};

const TOOL_APP_LABELS: Record<string, string> = {
  paperwork: "Paperwork tools",
  devtools: "DevTools",
  media: "Media tools",
};

function metadataString(metadata: Record<string, unknown> | null | undefined, key: string): string | undefined {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function humanizeTargetType(targetType: string): string {
  const words = targetType.trim().replace(/[_-]+/g, " ").toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : "Target";
}

function findSettingSectionForKey(
  key: string,
): { sectionSlug: string; sectionLabel: string; groupTitle: string } | null {
  for (const section of SETTINGS_SECTIONS) {
    for (const group of section.groups) {
      if ((group.keys as readonly string[]).includes(key)) {
        return { sectionSlug: section.slug, sectionLabel: section.label, groupTitle: group.title };
      }
      if ("provider" in group && group.provider.setting === key) {
        return { sectionSlug: section.slug, sectionLabel: section.label, groupTitle: group.title };
      }
    }
  }
  return null;
}

export function resolveAuditTarget(
  event: {
    action?: string;
    targetType: string;
    targetId: string;
    targetUserName?: string | null;
    targetUserEmail?: string | null;
    metadata?: Record<string, unknown> | null;
  },
  lookups: Partial<AuditTargetLookups> = {},
): ResolvedAuditTarget {
  const target = resolveRawAuditTarget(event, lookups);
  if (event.action && isDeletedAuditAction(event.action)) {
    const { href: _omitted, ...withoutHref } = target;
    return { ...withoutHref, deleted: true };
  }
  return target;
}

function resolveRawAuditTarget(
  event: {
    targetType: string;
    targetId: string;
    targetUserName?: string | null;
    targetUserEmail?: string | null;
    metadata?: Record<string, unknown> | null;
  },
  lookups: Partial<AuditTargetLookups> = {},
): ResolvedAuditTarget {
  const { targetType, targetId, metadata } = event;

  switch (targetType) {
    case "user": {
      const exists = Boolean(event.targetUserName || event.targetUserEmail);
      return {
        typeLabel: "User",
        name: event.targetUserName ?? event.targetUserEmail ?? "Deleted user",
        secondary: event.targetUserEmail ?? targetId,
        href: event.targetUserEmail
          ? appHref(`/admin/users?q=${encodeURIComponent(event.targetUserEmail)}`)
          : undefined,
        deleted: !exists,
      };
    }
    case "tool": {
      const tool = lookups.tools?.get(targetId);
      if (tool) {
        return {
          typeLabel: "Tool",
          name: tool.name,
          secondary: tool.slug ?? targetId,
          href: appHref(`/admin/tools/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "Tool",
        name: metadataString(metadata, "name") ?? targetId,
        secondary: metadataString(metadata, "name") ? targetId : undefined,
        deleted: true,
      };
    }
    case "tool-list": {
      const label = TOOL_APP_LABELS[targetId];
      return {
        typeLabel: "Tool catalog",
        name: label ?? `${humanizeTargetType(targetId)} tools`,
        secondary: targetId,
        href: label ? appHref(`/admin/tools?app=${encodeURIComponent(targetId)}`) : appHref("/admin/tools"),
      };
    }
    case "template": {
      const template = lookups.templates?.get(targetId);
      if (template) {
        return {
          typeLabel: "Template",
          name: template.name,
          secondary: template.slug,
          href: appHref(`/admin/templates/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "Template",
        name: metadataString(metadata, "name") ?? "Deleted template",
        secondary: targetId,
        deleted: true,
      };
    }
    case "role": {
      const role = lookups.roles?.get(targetId);
      if (role) {
        return {
          typeLabel: "Role",
          name: role.name,
          secondary: targetId,
          href: appHref(`/admin/roles/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "Role",
        name: metadataString(metadata, "name") ?? "Deleted role",
        secondary: targetId,
        deleted: true,
      };
    }
    case "feature": {
      const feature = lookups.features?.get(targetId);
      const fallbackKey = targetId.includes(":") ? targetId.slice(targetId.indexOf(":") + 1) : targetId;
      return {
        typeLabel: "Feature flag",
        name: feature?.name ?? metadataString(metadata, "name") ?? fallbackKey,
        secondary: targetId,
        href: appHref("/admin/features"),
      };
    }
    case "blog_post": {
      const post = lookups.blogPosts?.get(targetId);
      if (post) {
        if (post.trashedAt) {
          return {
            typeLabel: "Blog post",
            name: post.title || post.slug,
            secondary: `/${post.slug}`,
            deleted: true,
          };
        }
        return {
          typeLabel: "Blog post",
          name: post.title || post.slug,
          secondary: `/${post.slug}`,
          href: appHref(`/admin/blog/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "Blog post",
        name: metadataString(metadata, "title") ?? metadataString(metadata, "slug") ?? "Deleted blog post",
        secondary: targetId,
        deleted: true,
      };
    }
    case "blog_category": {
      const category = lookups.blogCategories?.get(targetId);
      if (category) {
        return {
          typeLabel: "Blog category",
          name: category.name,
          secondary: category.slug,
          href: appHref("/admin/blog/taxonomy?kind=category"),
        };
      }
      return {
        typeLabel: "Blog category",
        name: metadataString(metadata, "name") ?? "Deleted category",
        secondary: targetId,
        deleted: true,
      };
    }
    case "blog_tag": {
      const tag = lookups.blogTags?.get(targetId);
      if (tag) {
        return {
          typeLabel: "Blog tag",
          name: tag.name,
          secondary: tag.slug,
          href: appHref("/admin/blog/taxonomy?kind=tag"),
        };
      }
      return {
        typeLabel: "Blog tag",
        name: metadataString(metadata, "name") ?? "Deleted tag",
        secondary: targetId,
        deleted: true,
      };
    }
    case "blog-image": {
      const basename = targetId.split("/").filter(Boolean).pop() ?? targetId;
      return {
        typeLabel: "Blog image",
        name: metadataString(metadata, "alt") ?? basename,
        secondary: targetId,
      };
    }
    case "ai_agent": {
      const agent = lookups.agents?.get(targetId);
      if (agent) {
        return {
          typeLabel: "AI agent",
          name: agent.name,
          secondary: agent.key,
          href: appHref(`/admin/agents/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "AI agent",
        name: metadataString(metadata, "key") ?? "Deleted AI agent",
        secondary: targetId,
        deleted: true,
      };
    }
    case "ai_skill": {
      const skill = lookups.skills?.get(targetId);
      if (skill) {
        return {
          typeLabel: "AI skill",
          name: skill.name,
          secondary: skill.key,
          href: appHref(`/admin/agents/skills/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "AI skill",
        name: metadataString(metadata, "key") ?? "Deleted AI skill",
        secondary: targetId,
        deleted: true,
      };
    }
    case "ai_mcp_server": {
      const server = lookups.mcpServers?.get(targetId);
      if (server) {
        return {
          typeLabel: "MCP server",
          name: server.name,
          secondary: server.url,
          href: appHref(`/admin/agents/mcp/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "MCP server",
        name: metadataString(metadata, "name") ?? metadataString(metadata, "url") ?? "Deleted MCP server",
        secondary: targetId,
        deleted: true,
      };
    }
    case "ai_tool": {
      const aiTool = lookups.aiTools?.get(targetId);
      if (aiTool) {
        return {
          typeLabel: "Custom AI tool",
          name: aiTool.name,
          secondary: aiTool.key,
          href: appHref(`/admin/agents/tools/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "Custom AI tool",
        name: metadataString(metadata, "key") ?? "Deleted AI tool",
        secondary: targetId,
        deleted: true,
      };
    }
    case "ai_connection": {
      const connection = lookups.aiConnections?.get(targetId);
      if (connection) {
        return {
          typeLabel: "Tool connection",
          name: connection.name,
          secondary: connection.key,
          href: appHref(`/admin/agents/connections/${encodeURIComponent(targetId)}`),
        };
      }
      return {
        typeLabel: "Tool connection",
        name: metadataString(metadata, "key") ?? "Deleted connection",
        secondary: targetId,
        deleted: true,
      };
    }
    case "platform-setting": {
      const match = findSettingSectionForKey(targetId);
      if (match) {
        return {
          typeLabel: `${match.sectionLabel} setting`,
          name: match.groupTitle,
          secondary: targetId,
          href: appHref(`/admin/settings/${match.sectionSlug}`),
        };
      }
      return {
        typeLabel: "Platform setting",
        name: targetId,
        href: appHref("/admin/settings/limits"),
      };
    }
    case "system-limit": {
      return {
        typeLabel: "Tool limit",
        name: limitLabel(targetId),
        secondary: targetId,
        href: appHref("/admin/settings/limits"),
      };
    }
    case "tool_save": {
      const title = metadataString(metadata, "title");
      const slug = metadataString(metadata, "slug");
      return {
        typeLabel: "Tool save",
        name: title ?? slug ?? targetId,
        secondary: slug && slug !== title ? slug : targetId,
      };
    }
    default:
      return {
        typeLabel: humanizeTargetType(targetType),
        name: targetId,
      };
  }
}

async function enrichAuditEvents<
  T extends {
    action: string;
    targetType: string;
    targetId: string;
    targetUserName: string | null;
    targetUserEmail: string | null;
    metadata: Record<string, unknown>;
  },
>(events: T[]): Promise<Array<T & { target: ResolvedAuditTarget }>> {
  if (!events.length) return [];

  const idsByType = (type: string) => [
    ...new Set(events.filter((event) => event.targetType === type && event.targetId).map((event) => event.targetId)),
  ];

  const toolIds = idsByType("tool");
  const templateIds = idsByType("template");
  const roleIds = idsByType("role");
  const hasFeatures = idsByType("feature").length > 0;
  const blogPostIds = idsByType("blog_post");
  const blogCategoryIds = idsByType("blog_category");
  const blogTagIds = idsByType("blog_tag");
  const agentIds = idsByType("ai_agent");
  const skillIds = idsByType("ai_skill");
  const mcpServerIds = idsByType("ai_mcp_server");
  const aiToolIds = idsByType("ai_tool");
  const aiConnectionIds = idsByType("ai_connection");

  const [
    toolRows,
    templateRows,
    roleRows,
    featureRows,
    blogPostRows,
    blogCategoryRows,
    blogTagRows,
    agentRows,
    skillRows,
    mcpServerRows,
    aiToolRows,
    aiConnectionRows,
  ] = await Promise.all([
    toolIds.length
      ? db
          .select({ toolId: managedToolsTable.toolId, name: managedToolsTable.name, slug: managedToolsTable.slug })
          .from(managedToolsTable)
          .where(inArray(managedToolsTable.toolId, toolIds))
      : Promise.resolve([]),
    templateIds.length
      ? db
          .select({ id: invoiceTemplatesTable.id, name: invoiceTemplatesTable.name, slug: invoiceTemplatesTable.slug })
          .from(invoiceTemplatesTable)
          .where(inArray(invoiceTemplatesTable.id, templateIds))
      : Promise.resolve([]),
    roleIds.length
      ? db.select({ id: rolesTable.id, name: rolesTable.name }).from(rolesTable).where(inArray(rolesTable.id, roleIds))
      : Promise.resolve([]),
    hasFeatures
      ? db
          .select({ app: featureOverridesTable.app, key: featureOverridesTable.key, name: featureOverridesTable.name })
          .from(featureOverridesTable)
      : Promise.resolve([]),
    blogPostIds.length
      ? db
          .select({
            id: blogPostsTable.id,
            slug: blogPostsTable.slug,
            title: sql<string>`coalesce(${blogPostsTable.draftDocument}->>'title', '')`,
            trashedAt: blogPostsTable.trashedAt,
          })
          .from(blogPostsTable)
          .where(inArray(blogPostsTable.id, blogPostIds))
      : Promise.resolve([]),
    blogCategoryIds.length
      ? db
          .select({ id: blogCategoriesTable.id, name: blogCategoriesTable.name, slug: blogCategoriesTable.slug })
          .from(blogCategoriesTable)
          .where(inArray(blogCategoriesTable.id, blogCategoryIds))
      : Promise.resolve([]),
    blogTagIds.length
      ? db
          .select({ id: blogTagsTable.id, name: blogTagsTable.name, slug: blogTagsTable.slug })
          .from(blogTagsTable)
          .where(inArray(blogTagsTable.id, blogTagIds))
      : Promise.resolve([]),
    agentIds.length
      ? db
          .select({ id: aiAgentsTable.id, key: aiAgentsTable.key, name: aiAgentsTable.name })
          .from(aiAgentsTable)
          .where(inArray(aiAgentsTable.id, agentIds))
      : Promise.resolve([]),
    skillIds.length
      ? db
          .select({ id: aiSkillsTable.id, key: aiSkillsTable.key, name: aiSkillsTable.name })
          .from(aiSkillsTable)
          .where(inArray(aiSkillsTable.id, skillIds))
      : Promise.resolve([]),
    mcpServerIds.length
      ? db
          .select({ id: aiMcpServersTable.id, name: aiMcpServersTable.name, url: aiMcpServersTable.url })
          .from(aiMcpServersTable)
          .where(inArray(aiMcpServersTable.id, mcpServerIds))
      : Promise.resolve([]),
    aiToolIds.length
      ? db
          .select({ id: aiToolsTable.id, key: aiToolsTable.key, name: aiToolsTable.name })
          .from(aiToolsTable)
          .where(inArray(aiToolsTable.id, aiToolIds))
      : Promise.resolve([]),
    aiConnectionIds.length
      ? db
          .select({ id: aiToolConnectionsTable.id, key: aiToolConnectionsTable.key, name: aiToolConnectionsTable.name })
          .from(aiToolConnectionsTable)
          .where(inArray(aiToolConnectionsTable.id, aiConnectionIds))
      : Promise.resolve([]),
  ]);

  const lookups: AuditTargetLookups = {
    tools: new Map(toolRows.map((row) => [row.toolId, { name: row.name, slug: row.slug }])),
    templates: new Map(templateRows.map((row) => [row.id, { name: row.name, slug: row.slug }])),
    roles: new Map(roleRows.map((row) => [row.id, { name: row.name }])),
    features: new Map(featureRows.map((row) => [`${row.app}:${row.key}`, { name: row.name }])),
    blogPosts: new Map(
      blogPostRows.map((row) => [row.id, { title: row.title.trim(), slug: row.slug, trashedAt: row.trashedAt }]),
    ),
    blogCategories: new Map(blogCategoryRows.map((row) => [row.id, { name: row.name, slug: row.slug }])),
    blogTags: new Map(blogTagRows.map((row) => [row.id, { name: row.name, slug: row.slug }])),
    agents: new Map(agentRows.map((row) => [row.id, { name: row.name, key: row.key }])),
    skills: new Map(skillRows.map((row) => [row.id, { name: row.name, key: row.key }])),
    mcpServers: new Map(mcpServerRows.map((row) => [row.id, { name: row.name, url: row.url }])),
    aiTools: new Map(aiToolRows.map((row) => [row.id, { name: row.name, key: row.key }])),
    aiConnections: new Map(aiConnectionRows.map((row) => [row.id, { name: row.name, key: row.key }])),
  };

  return events.map((event) => ({
    ...event,
    target: resolveAuditTarget(event, lookups),
  }));
}

export async function listAuditEvents() {
  const events = await auditEventsQuery()
    .where(NON_AUTOSAVE_AUDIT_EVENT)
    .orderBy(desc(auditEventsTable.createdAt))
    .limit(200);
  return enrichAuditEvents(events);
}

export async function listAuditEventsPage({
  page: requestedPage,
  pageSize: requestedPageSize,
  query,
  action,
  cutoff,
}: {
  page: number;
  pageSize: number;
  query: string;
  action: string;
  cutoff: Date | null;
}) {
  const pageSize = Number.isFinite(requestedPageSize) ? Math.min(200, Math.max(1, Math.floor(requestedPageSize))) : 25;
  const search = query.trim().replace(/[\\%_]/g, "\\$&");
  const filter = and(
    NON_AUTOSAVE_AUDIT_EVENT,
    action ? eq(auditEventsTable.action, action) : undefined,
    cutoff ? sql`${auditEventsTable.createdAt} >= ${cutoff.toISOString()}` : undefined,
    search
      ? or(
          ilike(auditActor.name, `%${search}%`),
          ilike(auditActor.email, `%${search}%`),
          ilike(auditEventsTable.action, `%${search}%`),
          ilike(auditEventsTable.targetType, `%${search}%`),
          ilike(auditEventsTable.targetId, `%${search}%`),
          ilike(auditTargetUser.name, `%${search}%`),
          ilike(auditTargetUser.email, `%${search}%`),
          ilike(sql`${auditEventsTable.metadata}::text`, `%${search}%`),
        )
      : undefined,
  );
  const [[matched], actionRows] = await Promise.all([
    db
      .select({ total: count() })
      .from(auditEventsTable)
      .leftJoin(auditActor, eq(auditActor.id, auditEventsTable.actorUserId))
      .leftJoin(
        auditTargetUser,
        and(eq(auditEventsTable.targetType, "user"), eq(auditTargetUser.id, auditEventsTable.targetId)),
      )
      .where(filter),
    db
      .selectDistinct({ action: auditEventsTable.action })
      .from(auditEventsTable)
      .where(NON_AUTOSAVE_AUDIT_EVENT)
      .orderBy(auditEventsTable.action),
  ]);
  const total = matched.total;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Number.isFinite(requestedPage) ? Math.min(pageCount, Math.max(1, Math.floor(requestedPage))) : 1;
  const rawEvents = await auditEventsQuery()
    .where(filter)
    .orderBy(desc(auditEventsTable.createdAt), desc(auditEventsTable.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const events = await enrichAuditEvents(rawEvents);
  return { events, total, page, pageCount, actions: actionRows.map(({ action }) => action) };
}

import {
  aiAgentsTable,
  aiMcpServersTable,
  aiSkillsTable,
  aiToolConnectionsTable,
  aiToolsTable,
  authUser,
  blogCategoriesTable,
  blogPostsTable,
  blogTagsTable,
  db,
  eq,
  ilike,
  invoiceTemplatesTable,
  isDatabaseConfigured,
  managedToolsTable,
  or,
  rolesTable,
  sql,
  toolContentTable,
} from "../../db/index.ts";
import { hasPermission, type Access } from "../authorization/index.ts";
import { appHref, subdomainHref } from "../routing/subdomains.ts";
import { getFeatures } from "./queries.ts";
import { limitLabel, SETTINGS_SECTIONS } from "./settingsSections.ts";

export const ADMIN_SEARCH_SCOPES = [
  "all",
  "pages",
  "settings",
  "tools",
  "templates",
  "blog",
  "users",
  "roles",
  "agents",
  "features",
  "audit",
] as const;

export type AdminSearchScope = (typeof ADMIN_SEARCH_SCOPES)[number];
export type AdminSearchGroupId = Exclude<AdminSearchScope, "all">;

export type AdminSearchItemKind =
  | "page"
  | "action"
  | "setting"
  | "tool"
  | "template"
  | "blog-post"
  | "blog-category"
  | "blog-tag"
  | "user"
  | "role"
  | "agent"
  | "skill"
  | "mcp-server"
  | "ai-tool"
  | "ai-connection"
  | "feature"
  | "audit-shortcut";

export type AdminSearchBadgeTone = "neutral" | "muted" | "positive" | "warning" | "danger";

export type AdminSearchItem = {
  id: string;
  kind: AdminSearchItemKind;
  title: string;
  subtitle?: string;
  badge?: string;
  badgeTone?: AdminSearchBadgeTone;
  href: string;
};

export type AdminSearchGroup = {
  id: AdminSearchGroupId;
  label: string;
  items: AdminSearchItem[];
  hasMore?: boolean;
  viewAllHref?: string;
};

export type AdminSearchScopeOption = {
  id: AdminSearchScope;
  label: string;
};

export type AdminSearchScopeCount = {
  count: number;
  hasMore?: boolean;
};

export type AdminSearchResponse = {
  query: string;
  scope: AdminSearchScope;
  availableScopes: AdminSearchScopeOption[];
  scopeCounts?: Partial<Record<AdminSearchScope, AdminSearchScopeCount>>;
  groups: AdminSearchGroup[];
};

type StaticPageEntry = {
  id: string;
  kind: "page" | "action";
  title: string;
  subtitle: string;
  keywords: readonly string[];
  permission: readonly [string, string];
  href: () => string;
  suggested?: boolean;
};

type RankedCandidate = {
  item: AdminSearchItem;
  score: number;
  isActive: boolean;
};

type ScopeLimit = {
  returnLimit: number;
  fetchLimit: number;
};

export type AdminSearchProviders = {
  tools?: (query: string, limit: number) => Promise<RankedCandidate[]>;
  templates?: (query: string, limit: number) => Promise<RankedCandidate[]>;
  blog?: (query: string, limit: number, includeTaxonomy: boolean) => Promise<RankedCandidate[]>;
  users?: (query: string, limit: number) => Promise<RankedCandidate[]>;
  roles?: (query: string, limit: number) => Promise<RankedCandidate[]>;
  agents?: (query: string, perTableLimit: number) => Promise<RankedCandidate[]>;
  features?: (query: string) => Promise<RankedCandidate[]>;
};

const SCOPE_LABELS: Record<AdminSearchScope, string> = {
  all: "All",
  pages: "Pages & Actions",
  settings: "Settings",
  tools: "Tools",
  blog: "Blog",
  templates: "Templates",
  users: "Users",
  roles: "Roles",
  agents: "AI Agents",
  features: "Feature Flags",
  audit: "Audit History",
};

const SCOPE_ORDER: readonly AdminSearchScope[] = [
  "all",
  "pages",
  "settings",
  "tools",
  "blog",
  "templates",
  "users",
  "roles",
  "agents",
  "features",
  "audit",
];

const STATIC_PAGES_AND_ACTIONS: readonly StaticPageEntry[] = [
  {
    id: "page:overview",
    kind: "page",
    title: "Overview",
    subtitle: "Admin control plane home and summary",
    keywords: ["dashboard", "home", "admin", "control plane"],
    permission: ["admin", "enter"],
    href: () => subdomainHref("admin"),
    suggested: true,
  },
  {
    id: "page:tools",
    kind: "page",
    title: "Tools catalog",
    subtitle: "Manage tool visibility, order, specs, and translations",
    keywords: ["tools", "catalog", "paperwork", "devtools", "media"],
    permission: ["tools", "view"],
    href: () => appHref("/admin/tools"),
    suggested: true,
  },
  {
    id: "page:templates",
    kind: "page",
    title: "Templates",
    subtitle: "Manage reusable document and invoice templates",
    keywords: ["templates", "invoice", "receipt", "documents", "layouts"],
    permission: ["templates", "view"],
    href: () => appHref("/admin/templates"),
    suggested: true,
  },
  {
    id: "page:blog",
    kind: "page",
    title: "Blog posts",
    subtitle: "Draft, schedule, publish, and archive blog articles",
    keywords: ["blog", "articles", "posts", "content", "cms"],
    permission: ["blog", "view"],
    href: () => appHref("/admin/blog"),
    suggested: true,
  },
  {
    id: "page:blog-taxonomy",
    kind: "page",
    title: "Blog categories & tags",
    subtitle: "Manage shared blog categories and tags",
    keywords: ["taxonomy", "categories", "tags", "blog"],
    permission: ["blog", "edit"],
    href: () => appHref("/admin/blog/taxonomy?kind=category"),
  },
  {
    id: "page:users",
    kind: "page",
    title: "Users",
    subtitle: "Search accounts, manage status, and assign roles",
    keywords: ["users", "accounts", "members", "people", "suspend"],
    permission: ["users", "view"],
    href: () => appHref("/admin/users"),
    suggested: true,
  },
  {
    id: "page:roles",
    kind: "page",
    title: "Roles",
    subtitle: "Configure role definitions and permission grants",
    keywords: ["roles", "permissions", "rbac", "access"],
    permission: ["roles", "view"],
    href: () => appHref("/admin/roles"),
  },
  {
    id: "page:agents",
    kind: "page",
    title: "AI agents",
    subtitle: "Manage assistant agents, personas, and models",
    keywords: ["ai", "agents", "assistant", "prompts"],
    permission: ["agents", "view"],
    href: () => appHref("/admin/agents"),
    suggested: true,
  },
  {
    id: "page:agents-skills",
    kind: "page",
    title: "AI skills",
    subtitle: "Reusable instruction skills attached to agents",
    keywords: ["skills", "agents", "prompts", "instructions"],
    permission: ["agents", "view"],
    href: () => appHref("/admin/agents/skills"),
  },
  {
    id: "page:agents-mcp",
    kind: "page",
    title: "MCP servers",
    subtitle: "Model Context Protocol servers connected to agents",
    keywords: ["mcp", "servers", "agents", "protocol"],
    permission: ["agents", "view"],
    href: () => appHref("/admin/agents/mcp"),
  },
  {
    id: "page:agents-tools",
    kind: "page",
    title: "Custom AI tools",
    subtitle: "HTTP and code tools available to AI agents",
    keywords: ["custom tools", "ai tools", "http", "agents"],
    permission: ["agents", "view"],
    href: () => appHref("/admin/agents/tools"),
  },
  {
    id: "page:agents-connections",
    kind: "page",
    title: "Tool connections",
    subtitle: "Shared API base URLs and credentials for AI tools",
    keywords: ["connections", "openapi", "api", "agents"],
    permission: ["agents", "view"],
    href: () => appHref("/admin/agents/connections"),
  },
  {
    id: "page:features",
    kind: "page",
    title: "Feature flags",
    subtitle: "Toggle and inspect application feature overrides",
    keywords: ["features", "flags", "toggles", "rollout"],
    permission: ["features", "view"],
    href: () => appHref("/admin/features"),
  },
  {
    id: "page:audit",
    kind: "page",
    title: "Audit history",
    subtitle: "Inspect privileged admin actions and event logs",
    keywords: ["audit", "history", "logs", "activity", "events"],
    permission: ["audit", "view"],
    href: () => appHref("/admin/audit"),
  },
  {
    id: "page:design-system",
    kind: "page",
    title: "Design system",
    subtitle: "Inspect shared UI components and design tokens",
    keywords: ["design system", "ui", "components", "tokens", "theme"],
    permission: ["admin", "enter"],
    href: () => appHref("/admin/design-system"),
  },
  {
    id: "page:settings",
    kind: "page",
    title: "Settings",
    subtitle: "Configure limits, AI, email, uploads, integrations, and rate limits",
    keywords: ["settings", "config", "configuration", "platform"],
    permission: ["settings", "view"],
    href: () => appHref("/admin/settings/limits"),
  },
  {
    id: "action:new-blog-post",
    kind: "action",
    title: "New blog post",
    subtitle: "Create a new blog article draft",
    keywords: ["create blog", "write article", "new post", "add blog"],
    permission: ["blog", "create"],
    href: () => appHref("/admin/blog/new"),
    suggested: true,
  },
  {
    id: "action:new-simple-template",
    kind: "action",
    title: "New simple template",
    subtitle: "Create a standard invoice or document template",
    keywords: ["create template", "new template", "invoice template"],
    permission: ["templates", "create"],
    href: () => appHref("/admin/templates/new"),
    suggested: true,
  },
  {
    id: "action:new-advanced-template",
    kind: "action",
    title: "New advanced template",
    subtitle: "Create a custom-layout advanced document template",
    keywords: ["advanced template", "create template", "custom layout"],
    permission: ["templates", "create"],
    href: () => appHref("/admin/templates/new/advanced"),
  },
  {
    id: "action:import-template",
    kind: "action",
    title: "Import template JSON",
    subtitle: "Upload or paste a template JSON definition",
    keywords: ["import template", "upload json", "template"],
    permission: ["templates", "create"],
    href: () => appHref("/admin/templates/import"),
  },
  {
    id: "action:new-ai-agent",
    kind: "action",
    title: "New AI agent",
    subtitle: "Create a new assistant agent configuration",
    keywords: ["create agent", "new agent", "add ai agent"],
    permission: ["agents", "edit"],
    href: () => appHref("/admin/agents/new"),
    suggested: true,
  },
  {
    id: "action:import-connection",
    kind: "action",
    title: "Import OpenAPI connection",
    subtitle: "Create a tool connection and endpoints from OpenAPI 3.x",
    keywords: ["import openapi", "swagger", "connection", "new connection"],
    permission: ["agents", "edit"],
    href: () => appHref("/admin/agents/connections/import"),
  },
];

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function toLikePattern(value: string): string {
  return `%${escapeLikePattern(value)}%`;
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

export function scoreSearchCandidate({
  query,
  primary,
  secondary = [],
  isActive = true,
}: {
  query: string;
  primary: readonly (string | null | undefined)[];
  secondary?: readonly (string | null | undefined)[];
  isActive?: boolean;
}): number {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return 0;

  const primaryFields = primary.map((field) => normalize(field ?? "")).filter(Boolean);
  const secondaryFields = secondary.map((field) => normalize(field ?? "")).filter(Boolean);

  let best = 0;

  for (const field of primaryFields) {
    if (field === normalizedQuery) {
      best = Math.max(best, 100);
    } else if (field.startsWith(normalizedQuery)) {
      best = Math.max(best, 60);
    } else if (field.includes(normalizedQuery)) {
      best = Math.max(best, 35);
    }
  }

  if (best < 35) {
    for (const field of secondaryFields) {
      if (field === normalizedQuery || field.startsWith(normalizedQuery) || field.includes(normalizedQuery)) {
        best = Math.max(best, 15);
      }
    }
  }

  if (best === 0) {
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
    if (tokens.length > 1) {
      const combinedPrimary = primaryFields.join(" ");
      const combinedAll = `${combinedPrimary} ${secondaryFields.join(" ")}`.trim();
      if (tokens.every((token) => combinedPrimary.includes(token))) {
        best = 25;
      } else if (tokens.every((token) => combinedAll.includes(token))) {
        best = 15;
      }
    }
  }

  if (best === 0) return 0;
  return isActive ? best : best - 1;
}

function sortRankedCandidates(candidates: RankedCandidate[]): RankedCandidate[] {
  return [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return a.item.title.localeCompare(b.item.title, "en", { sensitivity: "base" });
  });
}

function finalizeGroup({
  id,
  candidates,
  returnLimit,
  viewAllHref,
}: {
  id: AdminSearchGroupId;
  candidates: RankedCandidate[];
  returnLimit: number;
  viewAllHref?: string;
}): AdminSearchGroup | null {
  const sorted = sortRankedCandidates(candidates);
  if (!sorted.length) return null;
  const hasMore = sorted.length > returnLimit;
  return {
    id,
    label: SCOPE_LABELS[id],
    items: sorted.slice(0, returnLimit).map((candidate) => candidate.item),
    ...(hasMore ? { hasMore: true } : {}),
    ...(viewAllHref ? { viewAllHref } : {}),
  };
}

export function getAvailableAdminSearchScopes(access: Access): AdminSearchScopeOption[] {
  const allowed = new Set<AdminSearchScope>(["all", "pages"]);
  if (hasPermission(access, "settings", "view")) allowed.add("settings");
  if (hasPermission(access, "tools", "view")) allowed.add("tools");
  if (hasPermission(access, "blog", "view")) allowed.add("blog");
  if (hasPermission(access, "templates", "view")) allowed.add("templates");
  if (hasPermission(access, "users", "view")) allowed.add("users");
  if (hasPermission(access, "roles", "view")) allowed.add("roles");
  if (hasPermission(access, "agents", "view")) allowed.add("agents");
  if (hasPermission(access, "features", "view")) allowed.add("features");
  if (hasPermission(access, "audit", "view")) allowed.add("audit");

  return SCOPE_ORDER.filter((scope) => allowed.has(scope)).map((id) => ({
    id,
    label: SCOPE_LABELS[id],
  }));
}

function searchStaticPagesAndActions(query: string, access: Access): RankedCandidate[] {
  const results: RankedCandidate[] = [];
  for (const entry of STATIC_PAGES_AND_ACTIONS) {
    if (!hasPermission(access, entry.permission[0], entry.permission[1])) continue;
    const score = scoreSearchCandidate({
      query,
      primary: [entry.title],
      secondary: [entry.subtitle, ...entry.keywords],
    });
    if (score <= 0) continue;
    results.push({
      score,
      isActive: true,
      item: {
        id: entry.id,
        kind: entry.kind,
        title: entry.title,
        subtitle: entry.subtitle,
        ...(entry.kind === "action" ? { badge: "Action", badgeTone: "neutral" as const } : {}),
        href: entry.href(),
      },
    });
  }
  return results;
}

function searchStaticSettings(query: string, access: Access): RankedCandidate[] {
  if (!hasPermission(access, "settings", "view")) return [];
  const results: RankedCandidate[] = [];

  for (const section of SETTINGS_SECTIONS) {
    const href = appHref(`/admin/settings/${section.slug}`);
    const sectionKeyWords = section.groups.flatMap((group) => [
      group.title,
      "description" in group ? group.description : "",
      ...group.keys,
      ...group.keys.map((key) => (section.slug === "limits" ? limitLabel(key) : key.replace(/\./g, " "))),
    ]);

    const sectionScore = scoreSearchCandidate({
      query,
      primary: [section.label, section.slug],
      secondary: [section.description, ...sectionKeyWords],
    });
    if (sectionScore > 0) {
      results.push({
        score: sectionScore,
        isActive: true,
        item: {
          id: `setting-section:${section.slug}`,
          kind: "setting",
          title: `${section.label} settings`,
          subtitle: section.description,
          href,
        },
      });
    }

    for (const group of section.groups) {
      const groupDescription = "description" in group ? group.description : undefined;
      const readableKeys = group.keys.map((key) =>
        section.slug === "limits" ? limitLabel(key) : key.replace(/\./g, " "),
      );
      const groupScore = scoreSearchCandidate({
        query,
        primary: [group.title, ...readableKeys],
        secondary: [groupDescription, section.label, ...group.keys],
      });
      if (groupScore > 0) {
        results.push({
          score: groupScore,
          isActive: true,
          item: {
            id: `setting-group:${section.slug}:${group.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
            kind: "setting",
            title: group.title,
            subtitle: groupDescription ?? `${section.label} settings`,
            badge: section.label,
            badgeTone: "neutral",
            href,
          },
        });
      }
    }
  }

  return results;
}

async function queryTools(query: string, fetchLimit: number): Promise<RankedCandidate[]> {
  if (!isDatabaseConfigured()) return [];
  const pattern = toLikePattern(query);
  const rows = await db
    .select({
      toolId: managedToolsTable.toolId,
      app: managedToolsTable.app,
      slug: managedToolsTable.slug,
      name: managedToolsTable.name,
      description: managedToolsTable.description,
      enabled: managedToolsTable.enabled,
      archived: managedToolsTable.archived,
      category: toolContentTable.category,
      keywords: toolContentTable.keywords,
    })
    .from(managedToolsTable)
    .leftJoin(toolContentTable, eq(toolContentTable.toolId, managedToolsTable.toolId))
    .where(
      or(
        ilike(managedToolsTable.name, pattern),
        ilike(managedToolsTable.toolId, pattern),
        ilike(managedToolsTable.slug, pattern),
        ilike(managedToolsTable.description, pattern),
        ilike(managedToolsTable.app, pattern),
        ilike(toolContentTable.category, pattern),
        sql`coalesce(array_to_string(${toolContentTable.keywords}, ' '), '') ILIKE ${pattern}`,
      ),
    )
    .limit(fetchLimit);

  return rows.map((row) => {
    const isActive = row.enabled && !row.archived;
    const badge = row.archived ? "Archived" : row.enabled ? undefined : "Disabled";
    const badgeTone: AdminSearchBadgeTone | undefined = row.archived ? "muted" : row.enabled ? undefined : "warning";
    const subtitleParts = [row.app, row.category, row.slug].filter(Boolean);
    const score =
      scoreSearchCandidate({
        query,
        primary: [row.name, row.slug, row.toolId],
        secondary: [row.description, row.app, row.category, ...(row.keywords ?? [])],
        isActive,
      }) || 10;

    return {
      score,
      isActive,
      item: {
        id: `tool:${row.toolId}`,
        kind: "tool",
        title: row.name,
        subtitle: subtitleParts.join(" · ") || row.toolId,
        ...(badge ? { badge, badgeTone } : {}),
        href: appHref(`/admin/tools/${encodeURIComponent(row.toolId)}`),
      },
    };
  });
}

async function queryTemplates(query: string, fetchLimit: number): Promise<RankedCandidate[]> {
  if (!isDatabaseConfigured()) return [];
  const pattern = toLikePattern(query);
  const rows = await db
    .select({
      id: invoiceTemplatesTable.id,
      name: invoiceTemplatesTable.name,
      slug: invoiceTemplatesTable.slug,
      description: invoiceTemplatesTable.description,
      category: invoiceTemplatesTable.category,
      documentType: invoiceTemplatesTable.documentType,
      status: invoiceTemplatesTable.status,
    })
    .from(invoiceTemplatesTable)
    .where(
      or(
        ilike(invoiceTemplatesTable.name, pattern),
        ilike(invoiceTemplatesTable.slug, pattern),
        ilike(invoiceTemplatesTable.description, pattern),
        ilike(invoiceTemplatesTable.documentType, pattern),
        ilike(invoiceTemplatesTable.category, pattern),
      ),
    )
    .limit(fetchLimit);

  return rows.map((row) => {
    const isActive = row.status === "published";
    const badgeTone: AdminSearchBadgeTone | undefined =
      row.status === "published" ? undefined : row.status === "draft" ? "warning" : "muted";
    const badge = row.status === "published" ? undefined : row.status.charAt(0).toUpperCase() + row.status.slice(1);
    const score =
      scoreSearchCandidate({
        query,
        primary: [row.name, row.slug],
        secondary: [row.description, row.documentType, row.category],
        isActive,
      }) || 10;

    return {
      score,
      isActive,
      item: {
        id: `template:${row.id}`,
        kind: "template",
        title: row.name,
        subtitle: [row.documentType, row.slug].filter(Boolean).join(" · "),
        ...(badge ? { badge, badgeTone } : {}),
        href: appHref(`/admin/templates/${encodeURIComponent(row.id)}`),
      },
    };
  });
}

async function queryBlog(query: string, fetchLimit: number, includeTaxonomy: boolean): Promise<RankedCandidate[]> {
  if (!isDatabaseConfigured()) return [];
  const pattern = toLikePattern(query);
  const titleExpr = sql<string>`coalesce(${blogPostsTable.draftDocument}->>'title', '')`;

  const [posts, categories, tags] = await Promise.all([
    db
      .select({
        id: blogPostsTable.id,
        slug: blogPostsTable.slug,
        title: titleExpr,
        publishedRevisionId: blogPostsTable.publishedRevisionId,
        trashedAt: blogPostsTable.trashedAt,
      })
      .from(blogPostsTable)
      .where(or(sql`${titleExpr} ILIKE ${pattern}`, ilike(blogPostsTable.slug, pattern)))
      .limit(fetchLimit),
    includeTaxonomy
      ? db
          .select({
            id: blogCategoriesTable.id,
            name: blogCategoriesTable.name,
            slug: blogCategoriesTable.slug,
          })
          .from(blogCategoriesTable)
          .where(or(ilike(blogCategoriesTable.name, pattern), ilike(blogCategoriesTable.slug, pattern)))
          .limit(fetchLimit)
      : Promise.resolve([]),
    includeTaxonomy
      ? db
          .select({
            id: blogTagsTable.id,
            name: blogTagsTable.name,
            slug: blogTagsTable.slug,
          })
          .from(blogTagsTable)
          .where(or(ilike(blogTagsTable.name, pattern), ilike(blogTagsTable.slug, pattern)))
          .limit(fetchLimit)
      : Promise.resolve([]),
  ]);

  const postCandidates: RankedCandidate[] = posts.map((post) => {
    const title = post.title.trim() || post.slug;
    const isTrashed = post.trashedAt !== null;
    const isPublished = post.publishedRevisionId !== null && !isTrashed;
    const badge = isTrashed ? "Trashed" : isPublished ? undefined : "Draft";
    const badgeTone: AdminSearchBadgeTone | undefined = isTrashed ? "danger" : isPublished ? undefined : "warning";
    const score =
      scoreSearchCandidate({
        query,
        primary: [title, post.slug],
        isActive: !isTrashed,
      }) || 10;

    return {
      score,
      isActive: !isTrashed,
      item: {
        id: `blog-post:${post.id}`,
        kind: "blog-post",
        title,
        subtitle: `/${post.slug}`,
        ...(badge ? { badge, badgeTone } : {}),
        href: appHref(`/admin/blog/${encodeURIComponent(post.id)}`),
      },
    };
  });

  const categoryCandidates: RankedCandidate[] = categories.map((category) => ({
    score:
      scoreSearchCandidate({
        query,
        primary: [category.name, category.slug],
        isActive: true,
      }) || 10,
    isActive: true,
    item: {
      id: `blog-category:${category.id}`,
      kind: "blog-category",
      title: category.name,
      subtitle: `Category · ${category.slug}`,
      badge: "Category",
      badgeTone: "neutral",
      href: appHref("/admin/blog/taxonomy?kind=category"),
    },
  }));

  const tagCandidates: RankedCandidate[] = tags.map((tag) => ({
    score:
      scoreSearchCandidate({
        query,
        primary: [tag.name, tag.slug],
        isActive: true,
      }) || 10,
    isActive: true,
    item: {
      id: `blog-tag:${tag.id}`,
      kind: "blog-tag",
      title: tag.name,
      subtitle: `Tag · ${tag.slug}`,
      badge: "Tag",
      badgeTone: "neutral",
      href: appHref("/admin/blog/taxonomy?kind=tag"),
    },
  }));

  return [...postCandidates, ...categoryCandidates, ...tagCandidates];
}

async function queryUsers(query: string, fetchLimit: number): Promise<RankedCandidate[]> {
  if (!isDatabaseConfigured()) return [];
  const pattern = toLikePattern(query);
  const rows = await db
    .select({
      id: authUser.id,
      name: authUser.name,
      email: authUser.email,
      status: authUser.status,
    })
    .from(authUser)
    .where(or(ilike(authUser.name, pattern), ilike(authUser.email, pattern)))
    .limit(fetchLimit);

  return rows.map((row) => {
    const isActive = row.status === "active";
    const score =
      scoreSearchCandidate({
        query,
        primary: [row.name, row.email],
        isActive,
      }) || 10;

    return {
      score,
      isActive,
      item: {
        id: `user:${row.id}`,
        kind: "user",
        title: row.name || row.email,
        subtitle: row.email,
        ...(!isActive ? { badge: "Suspended", badgeTone: "danger" as const } : {}),
        href: appHref(`/admin/users?q=${encodeURIComponent(row.email)}`),
      },
    };
  });
}

async function queryRoles(query: string, fetchLimit: number): Promise<RankedCandidate[]> {
  if (!isDatabaseConfigured()) return [];
  const pattern = toLikePattern(query);
  const rows = await db
    .select({
      id: rolesTable.id,
      name: rolesTable.name,
      description: rolesTable.description,
      isSystem: rolesTable.isSystem,
    })
    .from(rolesTable)
    .where(or(ilike(rolesTable.name, pattern), ilike(rolesTable.description, pattern), ilike(rolesTable.id, pattern)))
    .limit(fetchLimit);

  return rows.map((row) => ({
    score:
      scoreSearchCandidate({
        query,
        primary: [row.name, row.id],
        secondary: [row.description],
        isActive: true,
      }) || 10,
    isActive: true,
    item: {
      id: `role:${row.id}`,
      kind: "role",
      title: row.name,
      subtitle: row.description,
      badge: row.isSystem ? "System" : "Custom",
      badgeTone: "neutral",
      href: appHref(`/admin/roles/${encodeURIComponent(row.id)}`),
    },
  }));
}

async function queryAgents(query: string, perTableLimit: number): Promise<RankedCandidate[]> {
  if (!isDatabaseConfigured()) return [];
  const pattern = toLikePattern(query);

  // Explicit non-secret projections only — never query headers or secretValues.
  const [agents, skills, mcpServers, customTools, connections] = await Promise.all([
    db
      .select({
        id: aiAgentsTable.id,
        key: aiAgentsTable.key,
        name: aiAgentsTable.name,
        description: aiAgentsTable.description,
        command: aiAgentsTable.command,
        aliases: aiAgentsTable.aliases,
        enabled: aiAgentsTable.enabled,
      })
      .from(aiAgentsTable)
      .where(
        or(
          ilike(aiAgentsTable.name, pattern),
          ilike(aiAgentsTable.key, pattern),
          ilike(aiAgentsTable.description, pattern),
          ilike(aiAgentsTable.command, pattern),
          sql`${aiAgentsTable.aliases}::text ILIKE ${pattern}`,
        ),
      )
      .limit(perTableLimit),
    db
      .select({
        id: aiSkillsTable.id,
        key: aiSkillsTable.key,
        name: aiSkillsTable.name,
        description: aiSkillsTable.description,
      })
      .from(aiSkillsTable)
      .where(
        or(
          ilike(aiSkillsTable.name, pattern),
          ilike(aiSkillsTable.key, pattern),
          ilike(aiSkillsTable.description, pattern),
        ),
      )
      .limit(perTableLimit),
    db
      .select({
        id: aiMcpServersTable.id,
        name: aiMcpServersTable.name,
        url: aiMcpServersTable.url,
        enabled: aiMcpServersTable.enabled,
      })
      .from(aiMcpServersTable)
      .where(or(ilike(aiMcpServersTable.name, pattern), ilike(aiMcpServersTable.url, pattern)))
      .limit(perTableLimit),
    db
      .select({
        id: aiToolsTable.id,
        key: aiToolsTable.key,
        name: aiToolsTable.name,
        description: aiToolsTable.description,
        kind: aiToolsTable.kind,
        enabled: aiToolsTable.enabled,
      })
      .from(aiToolsTable)
      .where(
        or(
          ilike(aiToolsTable.name, pattern),
          ilike(aiToolsTable.key, pattern),
          ilike(aiToolsTable.description, pattern),
        ),
      )
      .limit(perTableLimit),
    db
      .select({
        id: aiToolConnectionsTable.id,
        key: aiToolConnectionsTable.key,
        name: aiToolConnectionsTable.name,
        description: aiToolConnectionsTable.description,
        baseUrl: aiToolConnectionsTable.baseUrl,
        enabled: aiToolConnectionsTable.enabled,
      })
      .from(aiToolConnectionsTable)
      .where(
        or(
          ilike(aiToolConnectionsTable.name, pattern),
          ilike(aiToolConnectionsTable.key, pattern),
          ilike(aiToolConnectionsTable.description, pattern),
          ilike(aiToolConnectionsTable.baseUrl, pattern),
        ),
      )
      .limit(perTableLimit),
  ]);

  const agentCandidates: RankedCandidate[] = agents.map((row) => ({
    score:
      scoreSearchCandidate({
        query,
        primary: [row.name, row.key, row.command],
        secondary: [row.description, ...(row.aliases ?? [])],
        isActive: row.enabled,
      }) || 10,
    isActive: row.enabled,
    item: {
      id: `agent:${row.id}`,
      kind: "agent",
      title: row.name,
      subtitle: row.command ? `/${row.command} · ${row.description}` : row.description || row.key,
      badge: row.enabled ? "Agent" : "Agent · Disabled",
      badgeTone: row.enabled ? "neutral" : "warning",
      href: appHref(`/admin/agents/${encodeURIComponent(row.id)}`),
    },
  }));

  const skillCandidates: RankedCandidate[] = skills.map((row) => ({
    score:
      scoreSearchCandidate({
        query,
        primary: [row.name, row.key],
        secondary: [row.description],
        isActive: true,
      }) || 10,
    isActive: true,
    item: {
      id: `skill:${row.id}`,
      kind: "skill",
      title: row.name,
      subtitle: row.description || row.key,
      badge: "Skill",
      badgeTone: "neutral",
      href: appHref(`/admin/agents/skills/${encodeURIComponent(row.id)}`),
    },
  }));

  const mcpCandidates: RankedCandidate[] = mcpServers.map((row) => ({
    score:
      scoreSearchCandidate({
        query,
        primary: [row.name],
        secondary: [row.url],
        isActive: row.enabled,
      }) || 10,
    isActive: row.enabled,
    item: {
      id: `mcp:${row.id}`,
      kind: "mcp-server",
      title: row.name,
      subtitle: row.url,
      badge: row.enabled ? "MCP" : "MCP · Disabled",
      badgeTone: row.enabled ? "neutral" : "warning",
      href: appHref(`/admin/agents/mcp/${encodeURIComponent(row.id)}`),
    },
  }));

  const toolCandidates: RankedCandidate[] = customTools.map((row) => ({
    score:
      scoreSearchCandidate({
        query,
        primary: [row.name, row.key],
        secondary: [row.description, row.kind],
        isActive: row.enabled,
      }) || 10,
    isActive: row.enabled,
    item: {
      id: `ai-tool:${row.id}`,
      kind: "ai-tool",
      title: row.name,
      subtitle: row.description || row.key,
      badge: row.enabled ? "Tool" : "Tool · Disabled",
      badgeTone: row.enabled ? "neutral" : "warning",
      href: appHref(`/admin/agents/tools/${encodeURIComponent(row.id)}`),
    },
  }));

  const connectionCandidates: RankedCandidate[] = connections.map((row) => ({
    score:
      scoreSearchCandidate({
        query,
        primary: [row.name, row.key],
        secondary: [row.description, row.baseUrl],
        isActive: row.enabled,
      }) || 10,
    isActive: row.enabled,
    item: {
      id: `ai-connection:${row.id}`,
      kind: "ai-connection",
      title: row.name,
      subtitle: row.description || row.baseUrl,
      badge: row.enabled ? "Connection" : "Connection · Disabled",
      badgeTone: row.enabled ? "neutral" : "warning",
      href: appHref(`/admin/agents/connections/${encodeURIComponent(row.id)}`),
    },
  }));

  return [...agentCandidates, ...skillCandidates, ...mcpCandidates, ...toolCandidates, ...connectionCandidates];
}

async function queryFeatures(query: string): Promise<RankedCandidate[]> {
  const features = await getFeatures();
  const candidates: RankedCandidate[] = [];
  for (const feature of features) {
    const score = scoreSearchCandidate({
      query,
      primary: [feature.name, feature.key],
      secondary: [feature.description, feature.app],
      isActive: feature.enabled,
    });
    if (score <= 0) continue;
    candidates.push({
      score,
      isActive: feature.enabled,
      item: {
        id: `feature:${feature.app}:${feature.key}`,
        kind: "feature",
        title: feature.name,
        subtitle: `${feature.app} · ${feature.key}`,
        ...(!feature.enabled ? { badge: "Disabled", badgeTone: "muted" as const } : {}),
        href: appHref("/admin/features"),
      },
    });
  }
  return candidates;
}

export function getAdminSearchSuggestions(access: Access, scope: AdminSearchScope = "all"): AdminSearchResponse {
  const availableScopes = getAvailableAdminSearchScopes(access);
  const pages: AdminSearchItem[] = [];
  const actions: AdminSearchItem[] = [];

  for (const entry of STATIC_PAGES_AND_ACTIONS) {
    if (!entry.suggested) continue;
    if (!hasPermission(access, entry.permission[0], entry.permission[1])) continue;
    const item: AdminSearchItem = {
      id: entry.id,
      kind: entry.kind,
      title: entry.title,
      subtitle: entry.subtitle,
      ...(entry.kind === "action" ? { badge: "Action", badgeTone: "neutral" as const } : {}),
      href: entry.href(),
    };
    if (entry.kind === "action") actions.push(item);
    else pages.push(item);
  }

  const groups: AdminSearchGroup[] = [];
  const combined = [...pages, ...actions];
  if (combined.length && (scope === "all" || scope === "pages")) {
    groups.push({
      id: "pages",
      label: "Quick jump",
      items: combined,
    });
  }

  if (hasPermission(access, "settings", "view") && (scope === "all" || scope === "settings")) {
    groups.push({
      id: "settings",
      label: "Settings",
      items: SETTINGS_SECTIONS.slice(0, scope === "settings" ? SETTINGS_SECTIONS.length : 4).map((section) => ({
        id: `setting-section:${section.slug}`,
        kind: "setting",
        title: section.label,
        subtitle: section.description,
        href: appHref(`/admin/settings/${section.slug}`),
      })),
    });
  }

  return {
    query: "",
    scope,
    availableScopes,
    groups,
  };
}

function limitsForScope(scope: AdminSearchScope): ScopeLimit {
  return scope === "all" ? { returnLimit: 5, fetchLimit: 6 } : { returnLimit: 15, fetchLimit: 16 };
}

export async function searchAdmin(
  {
    query: rawQuery,
    scope = "all",
    access,
  }: {
    query: string;
    scope?: AdminSearchScope;
    access: Access;
  },
  providers: AdminSearchProviders = {},
): Promise<AdminSearchResponse> {
  const query = rawQuery.trim();
  const availableScopes = getAvailableAdminSearchScopes(access);

  if (!query) {
    return { query: "", scope, availableScopes, groups: [] };
  }

  const { returnLimit, fetchLimit } = limitsForScope(scope);
  const includes = (target: AdminSearchGroupId) => scope === "all" || scope === target;

  const canTools = includes("tools") && hasPermission(access, "tools", "view");
  const canTemplates = includes("templates") && hasPermission(access, "templates", "view");
  const canBlog = includes("blog") && hasPermission(access, "blog", "view");
  const canBlogTaxonomy = canBlog && hasPermission(access, "blog", "edit");
  const canUsers = includes("users") && hasPermission(access, "users", "view");
  const canRoles = includes("roles") && hasPermission(access, "roles", "view");
  const canAgents = includes("agents") && hasPermission(access, "agents", "view");
  const canFeatures = includes("features") && hasPermission(access, "features", "view");
  const canAudit = includes("audit") && hasPermission(access, "audit", "view");

  const runTools = providers.tools ?? queryTools;
  const runTemplates = providers.templates ?? queryTemplates;
  const runBlog = providers.blog ?? queryBlog;
  const runUsers = providers.users ?? queryUsers;
  const runRoles = providers.roles ?? queryRoles;
  const runAgents = providers.agents ?? queryAgents;
  const runFeatures = providers.features ?? queryFeatures;

  const pageCandidates = includes("pages") ? searchStaticPagesAndActions(query, access) : [];
  const settingCandidates = includes("settings") ? searchStaticSettings(query, access) : [];

  const [toolsRes, blogRes, templatesRes, usersRes, rolesRes, agentsRes, featuresRes] = await Promise.all([
    canTools ? runTools(query, fetchLimit) : Promise.resolve([]),
    canBlog ? runBlog(query, fetchLimit, canBlogTaxonomy) : Promise.resolve([]),
    canTemplates ? runTemplates(query, fetchLimit) : Promise.resolve([]),
    canUsers ? runUsers(query, fetchLimit) : Promise.resolve([]),
    canRoles ? runRoles(query, fetchLimit) : Promise.resolve([]),
    canAgents ? runAgents(query, scope === "all" ? 4 : 10) : Promise.resolve([]),
    canFeatures ? runFeatures(query) : Promise.resolve([]),
  ]);

  const encodedQuery = encodeURIComponent(query);
  const groups: AdminSearchGroup[] = [];

  const pushGroup = (group: AdminSearchGroup | null) => {
    if (group) groups.push(group);
  };

  pushGroup(finalizeGroup({ id: "pages", candidates: pageCandidates, returnLimit }));
  pushGroup(finalizeGroup({ id: "settings", candidates: settingCandidates, returnLimit }));
  pushGroup(
    finalizeGroup({
      id: "tools",
      candidates: toolsRes,
      returnLimit,
      viewAllHref: appHref(`/admin/tools?q=${encodedQuery}`),
    }),
  );
  pushGroup(
    finalizeGroup({
      id: "blog",
      candidates: blogRes,
      returnLimit,
      viewAllHref: appHref(`/admin/blog?search=${encodedQuery}`),
    }),
  );
  pushGroup(
    finalizeGroup({
      id: "templates",
      candidates: templatesRes,
      returnLimit,
      viewAllHref: appHref(`/admin/templates?query=${encodedQuery}`),
    }),
  );
  pushGroup(
    finalizeGroup({
      id: "users",
      candidates: usersRes,
      returnLimit,
      viewAllHref: appHref(`/admin/users?q=${encodedQuery}`),
    }),
  );
  pushGroup(
    finalizeGroup({
      id: "roles",
      candidates: rolesRes,
      returnLimit,
      viewAllHref: appHref("/admin/roles"),
    }),
  );
  pushGroup(
    finalizeGroup({
      id: "agents",
      candidates: agentsRes,
      returnLimit: scope === "all" ? 6 : 15,
      viewAllHref: appHref("/admin/agents"),
    }),
  );
  pushGroup(
    finalizeGroup({
      id: "features",
      candidates: featuresRes,
      returnLimit,
      viewAllHref: appHref("/admin/features"),
    }),
  );

  if (canAudit) {
    groups.push({
      id: "audit",
      label: SCOPE_LABELS.audit,
      items: [
        {
          id: "audit:shortcut",
          kind: "audit-shortcut",
          title: `Search audit history for "${query}"`,
          subtitle: "Filter privileged action logs by actor, target, action, or metadata",
          href: appHref(`/admin/audit?q=${encodedQuery}`),
        },
      ],
    });
  }

  const groupById = new Map(groups.map((group) => [group.id, group]));
  const scopeCounts: Partial<Record<AdminSearchScope, AdminSearchScopeCount>> = {};

  if (scope === "all") {
    let totalCount = 0;
    let totalHasMore = false;
    for (const option of availableScopes) {
      if (option.id === "all") continue;
      const matched = groupById.get(option.id);
      const count = matched?.items.length ?? 0;
      const hasMore = Boolean(matched?.hasMore);
      scopeCounts[option.id] = hasMore ? { count, hasMore: true } : { count };
      totalCount += count;
      if (hasMore) totalHasMore = true;
    }
    scopeCounts.all = totalHasMore ? { count: totalCount, hasMore: true } : { count: totalCount };
  } else {
    const matched = groupById.get(scope);
    const count = matched?.items.length ?? 0;
    scopeCounts[scope] = matched?.hasMore ? { count, hasMore: true } : { count };
  }

  return {
    query,
    scope,
    availableScopes,
    scopeCounts,
    groups,
  };
}

import { expect, test } from "vitest";
import { readFile } from "node:fs/promises";
import { Activity, Import, KeyRound, UserRoundCog, UserX } from "lucide-react";
import { auditEventPresentation, isDeletedAuditAction } from "../app/admin/(protected)/audit/eventPresentation.ts";
import { resolveAuditTarget } from "../lib/admin/data.ts";
import { appHref } from "../lib/routing/subdomains.ts";

const root = new URL("../", import.meta.url);

test("admin audit history shows readable users without losing deleted-user events", async () => {
  const [data, page] = await Promise.all([
    readFile(new URL("lib/admin/data.ts", root), "utf8"),
    readFile(new URL("app/admin/(protected)/audit/page.tsx", root), "utf8"),
  ]);

  expect(data).toMatch(/\.leftJoin\(\s*auditActor,\s*eq\(auditActor\.id,\s*auditEventsTable\.actorUserId\),?\s*\)/s);
  expect(data).toMatch(
    /\.leftJoin\(\s*auditTargetUser,[\s\S]*eq\(auditEventsTable\.targetType,\s*["']user["']\)[\s\S]*eq\(auditTargetUser\.id,\s*auditEventsTable\.targetId\)/,
  );
  expect(data).toMatch(/actorName:\s*auditActor\.name/);
  expect(data).toMatch(/actorEmail:\s*auditActor\.email/);
  expect(data).toMatch(/targetUserName:\s*auditTargetUser\.name/);
  expect(data).toMatch(/targetUserEmail:\s*auditTargetUser\.email/);

  expect(page).toMatch(/event\.actorName\s*\?\?\s*["']Deleted user["']/);
  expect(page).toMatch(/event\.actorEmail\s*\?\?\s*event\.actorUserId/);
  expect(page).toMatch(/event\.targetType\s*===\s*["']user["']/);
  expect(page).toMatch(/event\.targetUserName\s*\?\?\s*["']Deleted user["']/);
  expect(page).toMatch(/event\.targetUserEmail\s*\?\?\s*event\.targetId/);
});

test("admin audit events have readable labels", () => {
  const expectedLabels = {
    "feature.edit": "Updated feature",
    "feature.toggle": "Toggled feature",
    "role.create": "Created role",
    "role.delete": "Deleted role",
    "role.edit": "Updated role",
    "template.archive": "Archived template",
    "template.create": "Created template",
    "template.duplicate": "Duplicated template",
    "template.edit": "Updated template",
    "template.import": "Imported template",
    "template.publish": "Published template",
    "template.set-default": "Set default template",
    "tool.archive": "Archived tool",
    "tool.edit": "Updated tool",
    "tool.reorder": "Reordered tools",
    "tool.toggle": "Toggled tool",
    "user.assign-roles": "Assigned roles",
    "user.promote_admin": "Promoted user to admin",
    "user.reactivate": "Reactivated user",
    "user.suspend": "Suspended user",
  };

  expect(
    Object.fromEntries(Object.keys(expectedLabels).map((action) => [action, auditEventPresentation(action).label])),
  ).toEqual(expectedLabels);
});

test("admin audit event icons communicate the event type", () => {
  expect(auditEventPresentation("user.assign-roles").icon).toBe(UserRoundCog);
  expect(auditEventPresentation("user.suspend").icon).toBe(UserX);
  expect(auditEventPresentation("role.edit").icon).toBe(KeyRound);
  expect(auditEventPresentation("template.import").icon).toBe(Import);
});

test("admin audit table renders the readable event treatment", async () => {
  const page = await readFile(new URL("app/admin/(protected)/audit/page.tsx", root), "utf8");

  expect(page).toMatch(/auditEventPresentation\(event\.action\)/);
  expect(page).toMatch(/<EventIcon\s+aria-hidden=["']true["']/);
  expect(page).toMatch(/\{label\}/);
  expect(page).not.toMatch(/<StatusBadge/);
});

test("admin overview reuses the readable event treatment", async () => {
  const page = await readFile(new URL("app/admin/(protected)/page.tsx", root), "utf8");

  expect(page).toMatch(/auditEventPresentation\(event\.action\)/);
  expect(page).toMatch(/const \{ icon: Icon, label \}/);
  expect(page).not.toMatch(/function eventIcon/);
});

test("unknown audit actions still get a readable fallback", () => {
  expect(auditEventPresentation("billing.permission_revoked")).toEqual({
    icon: Activity,
    label: "Billing permission revoked",
  });
});

test("resolveAuditTarget maps existing targets to human-readable names and admin backlinks", () => {
  const lookups = {
    tools: new Map([["devtools.json-formatter", { name: "JSON Formatter", slug: "json-formatter" }]]),
    templates: new Map([["tpl_1", { name: "Classic Invoice", slug: "classic-invoice" }]]),
    roles: new Map([["role_editor", { name: "Blog Editor" }]]),
    blogPosts: new Map([["post_1", { title: "Release Notes", slug: "release-notes" }]]),
    blogCategories: new Map([["cat_1", { name: "Guides", slug: "guides" }]]),
    blogTags: new Map([["tag_1", { name: "Next.js", slug: "nextjs" }]]),
    agents: new Map([["ag_1", { name: "Editorial Writer", key: "editorial_writer" }]]),
    skills: new Map([["sk_1", { name: "SEO Check", key: "seo_check" }]]),
    mcpServers: new Map([["mcp_1", { name: "Docs Server", url: "https://mcp.example.com" }]]),
    aiTools: new Map([["ait_1", { name: "Fetch URL", key: "fetch_url" }]]),
    aiConnections: new Map([["conn_1", { name: "Stripe API", key: "stripe_api" }]]),
  };

  expect(resolveAuditTarget({ targetType: "tool", targetId: "devtools.json-formatter" }, lookups)).toEqual({
    typeLabel: "Tool",
    name: "JSON Formatter",
    secondary: "json-formatter",
    href: appHref("/admin/tools/devtools.json-formatter"),
  });

  expect(resolveAuditTarget({ targetType: "blog_post", targetId: "post_1" }, lookups)).toEqual({
    typeLabel: "Blog post",
    name: "Release Notes",
    secondary: "/release-notes",
    href: appHref("/admin/blog/post_1"),
  });

  expect(resolveAuditTarget({ targetType: "template", targetId: "tpl_1" }, lookups)).toEqual({
    typeLabel: "Template",
    name: "Classic Invoice",
    secondary: "classic-invoice",
    href: appHref("/admin/templates/tpl_1"),
  });

  expect(resolveAuditTarget({ targetType: "role", targetId: "role_editor" }, lookups)).toEqual({
    typeLabel: "Role",
    name: "Blog Editor",
    secondary: "role_editor",
    href: appHref("/admin/roles/role_editor"),
  });

  expect(resolveAuditTarget({ targetType: "ai_agent", targetId: "ag_1" }, lookups)).toEqual({
    typeLabel: "AI agent",
    name: "Editorial Writer",
    secondary: "editorial_writer",
    href: appHref("/admin/agents/ag_1"),
  });

  expect(resolveAuditTarget({ targetType: "ai_connection", targetId: "conn_1" }, lookups)).toEqual({
    typeLabel: "Tool connection",
    name: "Stripe API",
    secondary: "stripe_api",
    href: appHref("/admin/agents/connections/conn_1"),
  });

  expect(resolveAuditTarget({ targetType: "platform-setting", targetId: "email.smtp.host" }, lookups)).toEqual({
    typeLabel: "Email setting",
    name: "SMTP",
    secondary: "email.smtp.host",
    href: appHref("/admin/settings/email"),
  });

  expect(resolveAuditTarget({ targetType: "system-limit", targetId: "platform_max_bytes" }, lookups)).toEqual({
    typeLabel: "Tool limit",
    name: "Largest file",
    secondary: "platform_max_bytes",
    href: appHref("/admin/settings/limits"),
  });

  expect(
    resolveAuditTarget(
      { targetType: "user", targetId: "u1", targetUserName: "Alice", targetUserEmail: "alice@example.com" },
      lookups,
    ),
  ).toEqual({
    typeLabel: "User",
    name: "Alice",
    secondary: "alice@example.com",
    href: appHref("/admin/users?q=alice%40example.com"),
    deleted: false,
  });
});

test("resolveAuditTarget falls back gracefully without dead links for deleted targets", () => {
  expect(
    resolveAuditTarget({ targetType: "role", targetId: "role_gone", metadata: { name: "Legacy Editor" } }, {}),
  ).toEqual({
    typeLabel: "Role",
    name: "Legacy Editor",
    secondary: "role_gone",
    deleted: true,
  });

  expect(resolveAuditTarget({ targetType: "blog_post", targetId: "post_gone" }, {})).toEqual({
    typeLabel: "Blog post",
    name: "Deleted blog post",
    secondary: "post_gone",
    deleted: true,
  });

  expect(
    resolveAuditTarget(
      { action: "blog.trash", targetType: "blog_post", targetId: "post_trashed" },
      { blogPosts: new Map([["post_trashed", { title: "Old Post", slug: "old-post", trashedAt: new Date() }]]) },
    ),
  ).toEqual({
    typeLabel: "Blog post",
    name: "Old Post",
    secondary: "/old-post",
    deleted: true,
  });

  expect(
    resolveAuditTarget(
      { action: "agent.delete", targetType: "ai_agent", targetId: "ag_1" },
      { agents: new Map([["ag_1", { name: "Editorial Writer", key: "editorial_writer" }]]) },
    ),
  ).toEqual({
    typeLabel: "AI agent",
    name: "Editorial Writer",
    secondary: "editorial_writer",
    deleted: true,
  });
});

test("deleted audit actions are flagged for destructive presentation and omit target routing", () => {
  expect(isDeletedAuditAction("agent.delete")).toBe(true);
  expect(isDeletedAuditAction("role.delete")).toBe(true);
  expect(isDeletedAuditAction("blog.trash")).toBe(true);
  expect(isDeletedAuditAction("tool_save.delete")).toBe(true);
  expect(isDeletedAuditAction("tool.edit")).toBe(false);
  expect(isDeletedAuditAction("tool.icon-remove")).toBe(false);
});

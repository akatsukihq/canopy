import { beforeEach, describe, expect, test, vi } from "vitest";
import { ADMIN_ACCESS } from "../lib/authorization/index.ts";
import { appHref } from "../lib/routing/subdomains.ts";
import {
  escapeLikePattern,
  getAdminSearchSuggestions,
  getAvailableAdminSearchScopes,
  scoreSearchCandidate,
  searchAdmin,
  toLikePattern,
} from "../lib/admin/search.ts";

const mockState = vi.hoisted(() => ({
  session: null,
  authError: null,
  access: null,
  authzError: null,
  interceptSearch: false,
  searchCalls: [],
  suggestionCalls: [],
  searchResult: { query: "", scope: "all", availableScopes: [], groups: [] },
  suggestionsResult: { query: "", scope: "all", availableScopes: [], groups: [] },
}));

class MockAuthServiceError extends Error {}
class MockAuthorizationError extends Error {
  status = 403;
}

vi.mock("@sentry/core", () => ({ captureException: () => {} }));
vi.mock("@/lib/observability/logger.ts", () => ({ logError: () => {} }));
vi.mock("@/lib/auth/session.ts", () => ({
  AuthServiceError: MockAuthServiceError,
  getSession: async () => {
    if (mockState.authError) throw mockState.authError;
    return mockState.session;
  },
}));
vi.mock("@/lib/admin/index.ts", () => ({
  AuthorizationError: MockAuthorizationError,
  getUserAuthorization: async () => {
    if (mockState.authzError) throw mockState.authzError;
    return { roles: [], access: mockState.access ?? {} };
  },
}));
vi.mock("@/lib/admin/search.ts", async () => {
  const actual = await vi.importActual("../lib/admin/search.ts");
  return {
    ...actual,
    getAdminSearchSuggestions: (access, scope) => {
      mockState.suggestionCalls.push({ access, scope });
      return actual.getAdminSearchSuggestions(access, scope);
    },
    searchAdmin: async (args, providers) => {
      if (mockState.interceptSearch) {
        mockState.searchCalls.push(args);
        return mockState.searchResult;
      }
      return actual.searchAdmin(args, providers);
    },
  };
});

const { GET } = await import("@/app/api/admin/search/route.ts");

describe("escapeLikePattern / toLikePattern", () => {
  test("escapes SQL LIKE wildcard and backslash characters", () => {
    expect(escapeLikePattern("100%_test\\a")).toBe("100\\%\\_test\\\\a");
    expect(toLikePattern("%_")).toBe("%\\%\\_%");
  });
});

describe("scoreSearchCandidate", () => {
  test("ranks exact > prefix > substring > secondary and prefers active items", () => {
    const exact = scoreSearchCandidate({ query: "json", primary: ["JSON"], isActive: true });
    const exactInactive = scoreSearchCandidate({ query: "json", primary: ["JSON"], isActive: false });
    const prefix = scoreSearchCandidate({ query: "json", primary: ["JSON Formatter"], isActive: true });
    const substring = scoreSearchCandidate({ query: "json", primary: ["Minify JSON"], isActive: true });
    const secondary = scoreSearchCandidate({
      query: "json",
      primary: ["Formatter"],
      secondary: ["Pretty-print JSON payloads"],
      isActive: true,
    });

    expect(exact).toBeGreaterThan(exactInactive);
    expect(exactInactive).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(secondary);
    expect(secondary).toBeGreaterThan(0);
  });

  test("matches multi-word queries across primary and secondary fields", () => {
    const score = scoreSearchCandidate({
      query: "pdf preview",
      primary: ["PDF preview"],
      secondary: ["Rendering size and memory"],
    });
    expect(score).toBe(100);

    const tokenScore = scoreSearchCandidate({
      query: "pdf memory",
      primary: ["PDF preview"],
      secondary: ["Rendering size and memory"],
    });
    expect(tokenScore).toBeGreaterThan(0);
  });
});

describe("searchAdmin RBAC, coverage, and ranking", () => {
  beforeEach(() => {
    mockState.interceptSearch = false;
  });

  test("enforces RBAC isolation and never invokes unauthorized providers", async () => {
    const toolsOnlyAccess = {
      admin: { enter: true },
      tools: { view: true },
    };

    const called = [];
    const response = await searchAdmin(
      { query: "json", scope: "all", access: toolsOnlyAccess },
      {
        tools: async (q, limit) => {
          called.push(["tools", q, limit]);
          return [
            {
              score: 100,
              isActive: true,
              item: {
                id: "tool:devtools.json-formatter",
                kind: "tool",
                title: "JSON Formatter",
                subtitle: "devtools · json-formatter",
                badge: "Enabled",
                badgeTone: "positive",
                href: "/admin/tools/devtools.json-formatter",
              },
            },
          ];
        },
        users: async () => {
          called.push(["users"]);
          return [];
        },
        roles: async () => {
          called.push(["roles"]);
          return [];
        },
        blog: async () => {
          called.push(["blog"]);
          return [];
        },
        templates: async () => {
          called.push(["templates"]);
          return [];
        },
        agents: async () => {
          called.push(["agents"]);
          return [];
        },
        features: async () => {
          called.push(["features"]);
          return [];
        },
      },
    );

    expect(called).toEqual([["tools", "json", 6]]);
    expect(response.availableScopes.map((scope) => scope.id)).toEqual(["all", "pages", "tools"]);
    expect(response.groups.map((group) => group.id)).toEqual(["tools"]);
    expect(response.groups[0].items[0].title).toBe("JSON Formatter");
    expect(response.groups[0].viewAllHref).toBe(appHref("/admin/tools?q=json"));
    expect(response.scopeCounts).toEqual({
      all: { count: 1 },
      pages: { count: 0 },
      tools: { count: 1 },
    });
  });

  test("gates blog taxonomy behind blog.edit while allowing posts with blog.view", async () => {
    const viewOnlyBlog = { admin: { enter: true }, blog: { view: true } };
    const editBlog = { admin: { enter: true }, blog: { view: true, edit: true } };

    let taxonomyFlagView = null;
    const viewResponse = await searchAdmin(
      { query: "taxonomy", scope: "all", access: viewOnlyBlog },
      {
        blog: async (_q, _limit, includeTaxonomy) => {
          taxonomyFlagView = includeTaxonomy;
          return [];
        },
      },
    );
    expect(taxonomyFlagView).toBe(false);
    expect(viewResponse.groups.flatMap((g) => g.items).some((item) => item.id === "page:blog-taxonomy")).toBe(false);

    let taxonomyFlagEdit = null;
    const editResponse = await searchAdmin(
      { query: "taxonomy", scope: "all", access: editBlog },
      {
        blog: async (_q, _limit, includeTaxonomy) => {
          taxonomyFlagEdit = includeTaxonomy;
          return [];
        },
      },
    );
    expect(taxonomyFlagEdit).toBe(true);
    expect(editResponse.groups.flatMap((g) => g.items).some((item) => item.id === "page:blog-taxonomy")).toBe(true);
  });

  test("matches settings sections and groups without exposing secrets", async () => {
    const settingsAccess = { admin: { enter: true }, settings: { view: true } };

    const smtpRes = await searchAdmin({ query: "smtp", scope: "settings", access: settingsAccess });
    expect(smtpRes.groups).toHaveLength(1);
    expect(smtpRes.groups[0].id).toBe("settings");
    expect(smtpRes.groups[0].items[0].title).toBe("SMTP");
    expect(smtpRes.groups[0].items[0].href).toBe(appHref("/admin/settings/email"));

    const pdfRes = await searchAdmin({ query: "pdf preview", scope: "settings", access: settingsAccess });
    expect(pdfRes.groups[0].items.some((item) => item.href === appHref("/admin/settings/limits"))).toBe(true);

    const noSettings = await searchAdmin({
      query: "smtp",
      scope: "all",
      access: { admin: { enter: true } },
    });
    expect(noSettings.groups.some((group) => group.id === "settings")).toBe(false);
  });

  test("returns audit deep-link shortcut without scanning database when audit.view is granted", async () => {
    const auditAccess = { admin: { enter: true }, audit: { view: true } };
    const response = await searchAdmin({ query: "suspended user", scope: "all", access: auditAccess });
    const auditGroup = response.groups.find((group) => group.id === "audit");
    expect(auditGroup).toBeDefined();
    expect(auditGroup.items).toHaveLength(1);
    expect(auditGroup.items[0].kind).toBe("audit-shortcut");
    expect(auditGroup.items[0].href).toBe(appHref("/admin/audit?q=suspended%20user"));
  });

  test("caps results at 5 in all scope with hasMore + viewAllHref and expands to 15 in single scope", async () => {
    const usersAccess = { admin: { enter: true }, users: { view: true } };
    const makeUsers = (count) =>
      Array.from({ length: count }, (_, idx) => ({
        score: 60 - idx,
        isActive: true,
        item: {
          id: `user:${idx}`,
          kind: "user",
          title: `Alice ${idx}`,
          subtitle: `alice${idx}@example.com`,
          badge: "Active",
          badgeTone: "positive",
          href: `/admin/users?q=alice${idx}%40example.com`,
        },
      }));

    const allScope = await searchAdmin(
      { query: "alice", scope: "all", access: usersAccess },
      { users: async (_q, limit) => makeUsers(limit) },
    );
    const usersGroupAll = allScope.groups.find((group) => group.id === "users");
    expect(usersGroupAll.items).toHaveLength(5);
    expect(usersGroupAll.hasMore).toBe(true);
    expect(usersGroupAll.viewAllHref).toBe(appHref("/admin/users?q=alice"));
    expect(allScope.scopeCounts).toEqual({
      all: { count: 5, hasMore: true },
      pages: { count: 0 },
      users: { count: 5, hasMore: true },
    });

    const singleScope = await searchAdmin(
      { query: "alice", scope: "users", access: usersAccess },
      { users: async (_q, limit) => makeUsers(limit) },
    );
    expect(singleScope.groups[0].items).toHaveLength(15);
    expect(singleScope.groups[0].hasMore).toBe(true);
    expect(singleScope.scopeCounts).toEqual({
      users: { count: 15, hasMore: true },
    });
  });

  test("suggestions include only permitted pages, quick actions, and scopes", () => {
    const minimal = getAdminSearchSuggestions({ admin: { enter: true } });
    expect(minimal.availableScopes.map((s) => s.id)).toEqual(["all", "pages"]);
    expect(minimal.groups.flatMap((g) => g.items).map((i) => i.id)).toEqual(["page:overview"]);

    const full = getAdminSearchSuggestions(ADMIN_ACCESS);
    expect(getAvailableAdminSearchScopes(ADMIN_ACCESS).length).toBe(11);
    const fullIds = full.groups.flatMap((g) => g.items).map((i) => i.id);
    expect(fullIds).toContain("action:new-blog-post");
    expect(fullIds).toContain("action:new-simple-template");
    expect(fullIds).toContain("action:new-ai-agent");
  });
});

describe("GET /api/admin/search route contract", () => {
  beforeEach(() => {
    mockState.session = { user: { id: "u1" } };
    mockState.authError = null;
    mockState.access = ADMIN_ACCESS;
    mockState.authzError = null;
    mockState.interceptSearch = true;
    mockState.searchCalls = [];
    mockState.suggestionCalls = [];
    mockState.searchResult = { query: "json", scope: "all", availableScopes: [], groups: [] };
  });

  test("returns 401 when unauthenticated with Cache-Control: no-store", async () => {
    mockState.session = null;
    const response = await GET(new Request("https://admin.test/api/admin/search?q=json"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mockState.searchCalls).toHaveLength(0);
  });

  test("returns 503 when auth service is unavailable", async () => {
    mockState.authError = new MockAuthServiceError("Auth down");
    const response = await GET(new Request("https://admin.test/api/admin/search?q=json"));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("returns 403 when user lacks admin.enter", async () => {
    mockState.access = { tools: { view: true } };
    const response = await GET(new Request("https://admin.test/api/admin/search?q=json"));
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mockState.searchCalls).toHaveLength(0);
  });

  test("returns 400 on invalid scope, overlong query, or NUL byte", async () => {
    for (const url of [
      "https://admin.test/api/admin/search?scope=secrets",
      `https://admin.test/api/admin/search?q=${"a".repeat(121)}`,
      "https://admin.test/api/admin/search?q=foo%00bar",
    ]) {
      const response = await GET(new Request(url));
      expect(response.status, url).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(mockState.searchCalls).toHaveLength(0);
  });

  test("returns suggestions without calling searchAdmin when q is empty and suggestions=1", async () => {
    const response = await GET(new Request("https://admin.test/api/admin/search?suggestions=1"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.query).toBe("");
    expect(body.groups.length).toBeGreaterThan(0);
    expect(mockState.suggestionCalls).toHaveLength(1);
    expect(mockState.searchCalls).toHaveLength(0);
  });

  test("passes validated query, scope, and server-resolved access to searchAdmin", async () => {
    const response = await GET(new Request("https://admin.test/api/admin/search?q=%20json%20&scope=tools"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mockState.searchCalls).toEqual([{ query: "json", scope: "tools", access: ADMIN_ACCESS }]);
  });
});

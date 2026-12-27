import { expect, test, vi } from "vitest";
import { TOOL_CATEGORIES } from "../lib/tool-framework/categories.ts";
import { getCommonMessages } from "../lib/i18n/messages.ts";

const state = vi.hoisted(() => ({ tools: [], failure: false }));
globalThis.__ecosystemCacheTest = state;

vi.mock("@sentry/core", () => ({ captureException: () => {} }));
vi.mock("@/lib/tool-framework/catalog", () => ({
  getPublicToolListings: async () => {
    if (state.failure) throw new Error("Database unavailable");
    return state.tools;
  },
}));

const { GET } = await import("@/app/api/tools/ecosystem/route.ts");

test("ecosystem groups use the public catalog, preserve previews and counts, and recover from failures", async () => {
  const apps = ["pdf", "devtools", "media", "design", "paperwork"];
  const tools = apps.flatMap((app) =>
    Array.from({ length: 5 }, (_, index) => ({
      app,
      categoryKey:
        app === "paperwork"
          ? null
          : app === "devtools"
            ? "text-tools"
            : app === "pdf"
              ? "pdf-organization"
              : app === "design"
                ? "color-design-tools"
                : "image-editing",
      href: `/${app}/tool-${index}`,
      icon: { kind: "url", url: `https://example.test/${app}-${index}.png` },
      name: `${app} tool ${index}`,
      toolId: `${app}.tool-${index}`,
    })),
  );
  state.tools = tools;
  state.failure = false;
  const { groups } = await (await GET()).json();
  expect(groups.map(({ id }) => id)).toEqual(["pdf", "developer", "media", "design", "documents", "downloaders"]);
  for (const [index, app] of apps.entries()) {
    const matching = tools.filter((tool) => tool.app === app);
    expect(groups[index].count).toBe(5);
    expect(groups[index].href).toBe(`/${app}`);
    expect(groups[index].tools).toEqual(
      matching.slice(0, app === "paperwork" ? 5 : 4).map(({ href, icon, name, toolId }) => ({
        href,
        icon,
        name,
        toolId,
      })),
    );
    expect(groups[index].categories).toEqual(
      Object.entries(TOOL_CATEGORIES)
        .filter(([, category]) => category.app === app)
        .map(([key, category]) => ({
          count: matching.filter((tool) => tool.categoryKey === key).length,
          href: `/${app}?category=${encodeURIComponent(key)}`,
          key,
          label: category.label,
        }))
        .filter((item) => item.count > 0),
    );
  }

  state.tools = [];
  const emptyGroups = (await (await GET()).json()).groups;
  expect(
    emptyGroups
      .filter((group) => group.id !== "downloaders")
      .every((group) => group.count === 0 && group.tools.length === 0),
  ).toBeTruthy();
  const downloadersGroup = emptyGroups.find((group) => group.id === "downloaders");
  expect(downloadersGroup.count).toBe(1);
  expect(downloadersGroup.tools[0].href).toBe("/downloaders/terabox");
  state.failure = true;
  const failed = await GET();
  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual({ error: "Database unavailable" });
  state.failure = false;
  state.tools = tools;
  expect(await (await GET()).json()).toEqual({ groups });
});

test("ecosystem labels follow the requested locale and reject unknown locales", async () => {
  state.failure = false;
  state.tools = [
    {
      app: "devtools",
      categoryKey: "text-tools",
      href: "/devtools/example",
      name: "English-only tool",
      toolId: "devtools.example",
    },
  ];
  const response = await GET(new Request("https://app.test/api/tools/ecosystem?locale=hi"));
  const { groups } = await response.json();
  expect(groups[1].label).toBe(getCommonMessages("hi").Common.developer);
  expect(groups[1].categories.find((category) => category.href.endsWith("category=text-tools")).label).toBe(
    getCommonMessages("hi").Categories["text-tools"],
  );
  expect(groups[1].href).toBe("/hi/devtools");
  expect(groups[1].tools[0].href).toBe("/devtools/example");
  expect((await GET(new Request("https://app.test/api/tools/ecosystem?locale=xx"))).status).toBe(400);
});

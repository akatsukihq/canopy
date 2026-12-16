import { afterAll, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ tools: [], posts: [], toolsError: false, postsError: false, limits: [] }));
globalThis.__blogSitemapTest = state;

vi.mock("@/lib/tool-framework/catalog", () => ({
  getSitemapTools: async () => {
    if (state.toolsError) throw new Error("Tool catalog unavailable");
    return state.tools;
  },
}));
vi.mock("@/lib/blog/queries", () => ({
  getBlogSitemapEntries: async (limit) => {
    state.limits.push(limit);
    if (state.postsError) throw new Error("Blog catalog unavailable");
    return state.posts.slice(0, limit);
  },
}));

const { GET: getSitemapIndex } = await import("@/app/sitemap.xml/route.ts");
const { GET: getLocaleSitemap } = await import("@/app/sitemap/[id]/route.ts");
const { LOCALIZED_PAGES, buildLocaleSitemapEntries, renderUrlsetXml } = await import("@/lib/seo/sitemap.ts");
const { locales } = await import("@/lib/i18n/config.ts");

// English has all localized static pages plus the canonical /blog index.
const EN_PAGE_COUNT = LOCALIZED_PAGES.length + 1;
const NON_EN_PAGE_COUNT = LOCALIZED_PAGES.length;
const originalUrl = process.env.APP_URL;

beforeEach(() => {
  Object.assign(state, { tools: [], posts: [], toolsError: false, postsError: false, limits: [] });
  process.env.APP_URL = "https://smarttools.example";
});

afterAll(() => {
  if (originalUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = originalUrl;
  delete globalThis.__blogSitemapTest;
});

test("sitemap index route lists /sitemap/en.xml first followed by all 10 locale sitemaps", async () => {
  const response = getSitemapIndex();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/xml; charset=utf-8");
  expect(response.headers.get("cache-control")).toBe("public, s-maxage=3600, stale-while-revalidate=86400");

  const xml = await response.text();
  expect(xml).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
  expect(xml).toContain("</sitemapindex>");

  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  expect(locs).toHaveLength(10);
  expect(locs[0]).toBe("https://smarttools.example/sitemap/en.xml");
  expect(locs).toEqual(locales.map((locale) => `https://smarttools.example/sitemap/${locale}.xml`));
});

test("locale sitemap route serves English urlset with pages, tools, /blog, and blog posts", async () => {
  const publishedUpdatedAt = new Date("2026-09-16T10:00:00Z");
  const toolUpdatedAt = new Date("2026-10-20T08:30:00Z");
  state.tools = [
    { href: "/devtools/json-formatter", availableLocales: ["en", "ja"], updatedAt: toolUpdatedAt },
    { href: "/media/ja-only-tool", availableLocales: ["ja"], updatedAt: toolUpdatedAt },
  ];
  state.posts = [{ slug: "using-json", publishedUpdatedAt }];

  const response = await getLocaleSitemap(new Request("https://smarttools.example/sitemap/en.xml"), {
    params: Promise.resolve({ id: "en.xml" }),
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/xml; charset=utf-8");
  expect(response.headers.get("cache-control")).toBe("public, s-maxage=3600, stale-while-revalidate=86400");

  const xml = await response.text();
  expect(xml).toContain(
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  );
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  expect(locs).toContain("https://smarttools.example/");
  expect(locs).toContain("https://smarttools.example/devtools");
  expect(locs).toContain("https://smarttools.example/blog");
  expect(locs).toContain("https://smarttools.example/devtools/json-formatter");
  expect(locs).toContain("https://smarttools.example/blog/using-json");
  expect(locs).not.toContain("https://smarttools.example/ja");
  expect(locs).not.toContain("https://smarttools.example/media/ja-only-tool");
  expect(xml).toContain("<lastmod>2026-10-20T08:30:00.000Z</lastmod>");
  expect(xml).toContain("<lastmod>2026-09-16T10:00:00.000Z</lastmod>");
  expect(xml).toContain(
    '<xhtml:link rel="alternate" hreflang="x-default" href="https://smarttools.example/devtools/json-formatter" />',
  );
  expect(xml).toContain(
    '<xhtml:link rel="alternate" hreflang="ja" href="https://smarttools.example/ja/devtools/json-formatter" />',
  );
  expect(xml).not.toContain("<changefreq>");
  expect(xml).not.toContain("<priority>");
});

test("locale sitemap route serves non-English urlset with localized pages and tools only, excluding English blog", async () => {
  const toolUpdatedAt = new Date("2026-10-20T08:30:00Z");
  state.tools = [
    { href: "/devtools/json-formatter", availableLocales: ["en", "ja"], updatedAt: toolUpdatedAt },
    { href: "/paperwork/invoice-generator", availableLocales: ["en"], updatedAt: toolUpdatedAt },
  ];
  state.posts = [{ slug: "using-json", publishedUpdatedAt: new Date("2026-09-16T10:00:00Z") }];

  const response = await getLocaleSitemap(new Request("https://smarttools.example/sitemap/ja.xml"), {
    params: Promise.resolve({ id: "ja.xml" }),
  });
  expect(response.status).toBe(200);
  const xml = await response.text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  expect(locs).toHaveLength(NON_EN_PAGE_COUNT + 1);
  expect(locs).toContain("https://smarttools.example/ja");
  expect(locs).toContain("https://smarttools.example/ja/devtools");
  expect(locs).toContain("https://smarttools.example/ja/devtools/json-formatter");
  expect(locs).not.toContain("https://smarttools.example/ja/paperwork/invoice-generator");
  expect(locs).not.toContain("https://smarttools.example/blog");
  expect(locs).not.toContain("https://smarttools.example/blog/using-json");
  expect(state.limits).toEqual([]);

  // Compound BCP-47 locale tags resolve cleanly.
  const ptResponse = await getLocaleSitemap(new Request("https://smarttools.example/sitemap/pt-BR.xml"), {
    params: Promise.resolve({ id: "pt-BR.xml" }),
  });
  expect(ptResponse.status).toBe(200);
  expect(await ptResponse.text()).toContain("<loc>https://smarttools.example/pt-BR</loc>");
});

test("locale sitemap route returns 404 for unknown or malformed sitemap IDs", async () => {
  for (const id of ["xx.xml", "en", "pt-br.xml", ".xml", "en.xml.bak"]) {
    const response = await getLocaleSitemap(new Request(`https://smarttools.example/sitemap/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(response.status, id).toBe(404);
  }
});

test("buildLocaleSitemapEntries adds x-default, real modification dates and hreflang alternates without invented dates", async () => {
  const publishedUpdatedAt = new Date("2026-09-16T10:00:00Z");
  const toolUpdatedAt = new Date("2026-10-20T08:30:00Z");
  state.tools = [
    { href: "/devtools/json-formatter", availableLocales: ["en", "ja"], updatedAt: toolUpdatedAt },
    { href: "/paperwork/invoice-generator", availableLocales: ["en"], updatedAt: toolUpdatedAt },
  ];
  state.posts = [{ slug: "using-json", publishedUpdatedAt }];

  const enEntries = await buildLocaleSitemapEntries("en");
  expect(enEntries.slice(0, EN_PAGE_COUNT).map((entry) => entry.url)).toContain("https://smarttools.example/blog");
  const enHome = enEntries.find((entry) => entry.url === "https://smarttools.example/");
  expect(enHome.alternates.languages).toMatchObject({
    "x-default": "https://smarttools.example/",
    en: "https://smarttools.example/",
    es: "https://smarttools.example/es",
    "zh-Hans": "https://smarttools.example/zh-Hans",
  });
  expect(enHome).not.toHaveProperty("lastModified");
  for (const entry of enEntries) {
    expect(entry).not.toHaveProperty("changeFrequency");
    expect(entry).not.toHaveProperty("priority");
  }

  expect(enEntries.slice(EN_PAGE_COUNT)).toEqual([
    {
      url: "https://smarttools.example/devtools/json-formatter",
      lastModified: toolUpdatedAt,
      alternates: {
        languages: {
          "x-default": "https://smarttools.example/devtools/json-formatter",
          en: "https://smarttools.example/devtools/json-formatter",
          ja: "https://smarttools.example/ja/devtools/json-formatter",
        },
      },
    },
    {
      url: "https://smarttools.example/paperwork/invoice-generator",
      lastModified: toolUpdatedAt,
      alternates: {
        languages: {
          "x-default": "https://smarttools.example/paperwork/invoice-generator",
          en: "https://smarttools.example/paperwork/invoice-generator",
        },
      },
    },
    { url: "https://smarttools.example/blog/using-json", lastModified: publishedUpdatedAt },
  ]);

  const jaEntries = await buildLocaleSitemapEntries("ja");
  const jaHome = jaEntries.find((entry) => entry.url === "https://smarttools.example/ja");
  expect(jaHome.alternates.languages["x-default"]).toBe("https://smarttools.example/");
  expect(jaHome).not.toHaveProperty("lastModified");
  expect(jaEntries.slice(NON_EN_PAGE_COUNT)).toEqual([
    {
      url: "https://smarttools.example/ja/devtools/json-formatter",
      lastModified: toolUpdatedAt,
      alternates: {
        languages: {
          "x-default": "https://smarttools.example/devtools/json-formatter",
          en: "https://smarttools.example/devtools/json-formatter",
          ja: "https://smarttools.example/ja/devtools/json-formatter",
        },
      },
    },
  ]);
});

test("renderUrlsetXml escapes XML entities in URLs and hreflang attributes", () => {
  const xml = renderUrlsetXml([
    {
      url: "https://smarttools.example/search?a=1&b=<2>",
      alternates: { languages: { "x-default": "https://smarttools.example/search?a=1&b='3'\"4\"" } },
    },
  ]);
  expect(xml).toContain("<loc>https://smarttools.example/search?a=1&amp;b=&lt;2&gt;</loc>");
  expect(xml).toContain('href="https://smarttools.example/search?a=1&amp;b=&apos;3&apos;&quot;4&quot;"');
});

test("either catalog can fail independently without losing the other catalog's URLs", async () => {
  state.tools = [{ href: "/media/image-converter", availableLocales: ["en"] }];
  state.posts = [{ slug: "images", publishedUpdatedAt: new Date("2026-09-16T10:00:00Z") }];
  state.postsError = true;
  const urls = async () => (await buildLocaleSitemapEntries("en")).slice(EN_PAGE_COUNT).map((entry) => entry.url);
  expect(await urls()).toEqual(["https://smarttools.example/media/image-converter"]);
  state.postsError = false;
  state.toolsError = true;
  expect(await urls()).toEqual(["https://smarttools.example/blog/images"]);
  state.postsError = true;
  expect(await buildLocaleSitemapEntries("en")).toHaveLength(EN_PAGE_COUNT);
});

test("buildLocaleSitemapEntries bounds the catalog to 50,000 URLs and keeps tool URLs ahead of blog entries", async () => {
  state.tools = Array.from({ length: 50000 - EN_PAGE_COUNT - 1 }, (_, index) => ({
    href: `/devtools/tool-${index}`,
    availableLocales: ["en"],
  }));
  state.posts = [
    { slug: "first", publishedUpdatedAt: new Date() },
    { slug: "second", publishedUpdatedAt: new Date() },
  ];
  const entries = await buildLocaleSitemapEntries("en");
  expect(entries.length).toBe(50000);
  expect(entries.at(-1).url).toBe("https://smarttools.example/blog/first");
  state.tools.push({ href: "/devtools/extra-a", availableLocales: ["en"] });
  state.tools.push({ href: "/devtools/extra-b", availableLocales: ["en"] });
  const capped = await buildLocaleSitemapEntries("en");
  expect(capped.length).toBe(50000);
  expect(capped.at(-1).url).toBe("https://smarttools.example/devtools/extra-a");
});

test("sitemap retains the local APP_URL fallback", async () => {
  delete process.env.APP_URL;
  expect((await buildLocaleSitemapEntries("en"))[0].url).toBe("http://localhost:3000/");
  const indexXml = await getSitemapIndex().text();
  expect(indexXml).toContain("<loc>http://localhost:3000/sitemap/en.xml</loc>");
});

test("sitemap query rejects unbounded limits and returns zero capacity without database work", async () => {
  const { getBlogSitemapEntries } = await vi.importActual("@/lib/blog/queries");
  expect(await getBlogSitemapEntries(0)).toEqual([]);
  for (const value of [-1, 50001, 1.5, Infinity, NaN, "10", null]) {
    await expect(getBlogSitemapEntries(value)).rejects.toThrow();
  }
}, 45000); // importActual loads the real query/db layer, which is slow to initialize under parallel load

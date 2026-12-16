import { expect, test } from "vitest";
import {
  breadcrumbStructuredData,
  infoPageStructuredData,
  organizationReference,
  serializeJsonLd,
  siteStructuredData,
  suiteStructuredData,
  toolStructuredData,
  websiteReference,
} from "../lib/seo/structuredData.ts";
import { localizedAlternates, localizedAlternatesFor } from "../lib/i18n/config.ts";

const appUrl = "https://smarttools.example";

function collectGraphIds(graph) {
  const declared = new Set();
  const referenced = new Set();
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const keys = Object.keys(node);
    if (typeof node["@id"] === "string") {
      if (keys.length === 1) referenced.add(node["@id"]);
      else declared.add(node["@id"]);
    }
    for (const value of Object.values(node)) walk(value);
  }
  walk(graph);
  return { declared, referenced };
}

function expectNoDanglingIds(graph) {
  const { declared, referenced } = collectGraphIds(graph);
  expect(referenced.size).toBeGreaterThan(0);
  for (const id of referenced) {
    expect(declared.has(id), `dangling @id reference: ${id}`).toBe(true);
  }
}

test("tool pages describe a free web application linked to the site organization", () => {
  const data = toolStructuredData({
    suite: "devtools",
    suiteName: "Developer tools",
    name: "JSON Formatter",
    description: "Format JSON locally.",
    href: "/ja/devtools/json-formatter",
    locale: "ja",
    updatedAt: new Date("2026-09-16T01:00:00Z"),
    appUrl,
  });
  const [app, breadcrumbs, organization, website] = data["@graph"];
  expect(app).toMatchObject({
    "@type": "WebApplication",
    "@id": "https://smarttools.example/ja/devtools/json-formatter#app",
    url: "https://smarttools.example/ja/devtools/json-formatter",
    applicationCategory: "DeveloperApplication",
    isAccessibleForFree: true,
    offers: { price: "0" },
    inLanguage: "ja",
    isPartOf: { "@id": "https://smarttools.example/#website" },
    publisher: { "@id": "https://smarttools.example/#organization" },
    dateModified: "2026-09-16T01:00:00.000Z",
  });
  expect(breadcrumbs.itemListElement).toEqual([
    { "@type": "ListItem", position: 1, name: "SmartTools", item: "https://smarttools.example/ja" },
    { "@type": "ListItem", position: 2, name: "Developer tools", item: "https://smarttools.example/ja/devtools" },
    { "@type": "ListItem", position: 3, name: "JSON Formatter" },
  ]);
  expect(organization["@type"]).toBe("Organization");
  expect(website["@type"]).toBe("WebSite");
  expectNoDanglingIds(data);

  const isoStringApp = toolStructuredData({
    suite: "devtools",
    suiteName: "Developer tools",
    name: "JSON Formatter",
    description: "Format JSON locally.",
    href: "/devtools/json-formatter",
    locale: "en",
    updatedAt: "2026-10-01T12:30:00Z",
    appUrl,
  })["@graph"][0];
  expect(isoStringApp.dateModified).toBe("2026-10-01T12:30:00Z");

  const withoutDate = toolStructuredData({
    suite: "devtools",
    suiteName: "Developer tools",
    name: "JSON Formatter",
    description: "Format JSON locally.",
    href: "/devtools/json-formatter",
    locale: "en",
    updatedAt: new Date("invalid"),
    featureList: ["  Pretty print JSON ", "", "Validate syntax"],
    appUrl,
  })["@graph"][0];
  expect(withoutDate.dateModified).toBeUndefined();
  expect(withoutDate.featureList).toEqual(["Pretty print JSON", "Validate syntax"]);

  const withoutFeatures = toolStructuredData({
    suite: "devtools",
    suiteName: "Developer tools",
    name: "JSON Formatter",
    description: "Format JSON locally.",
    href: "/devtools/json-formatter",
    locale: "en",
    featureList: ["   "],
    appUrl,
  })["@graph"][0];
  expect(withoutFeatures.featureList).toBeUndefined();
});

test("suite hubs list their tools in order with a complete linked graph", () => {
  const data = suiteStructuredData({
    suite: "media",
    name: "Media",
    description: "Image and PDF tools.",
    locale: "en",
    tools: [
      { name: "Compress PDF", href: "/media/compress-pdf" },
      { name: "Resize image", href: "/media/resize-image" },
    ],
    appUrl,
  });
  const page = data["@graph"][0];
  expect(page.url).toBe("https://smarttools.example/media");
  expect(page.mainEntity.numberOfItems).toBe(2);
  expect(page.mainEntity.itemListElement[1]).toEqual({
    "@type": "ListItem",
    position: 2,
    name: "Resize image",
    url: "https://smarttools.example/media/resize-image",
  });
  expectNoDanglingIds(data);
});

test("the homepage graph declares one organization and a localized website", () => {
  const data = siteStructuredData({ description: "Free tools.", locale: "fr", appUrl });
  const [organization, website] = data["@graph"];
  expect(organization["@id"]).toBe("https://smarttools.example/#organization");
  expect(organization.logo).toEqual({
    "@type": "ImageObject",
    "@id": "https://smarttools.example/#logo",
    url: "https://smarttools.example/logo.svg",
    width: 160,
    height: 160,
  });
  expect(website).toMatchObject({
    url: "https://smarttools.example/fr",
    inLanguage: "fr",
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: "https://smarttools.example/devtools?q={search_term_string}",
      },
      "query-input": "required name=search_term_string",
    },
  });
  expect(website.publisher["@id"]).toBe(organization["@id"]);
  expectNoDanglingIds(data);
});

test("organizationReference attaches contactPoint only when a support email is provided", () => {
  expect(organizationReference(appUrl).contactPoint).toBeUndefined();
  expect(organizationReference(appUrl, { supportEmail: "   " }).contactPoint).toBeUndefined();
  expect(organizationReference(appUrl, { supportEmail: " support@smarttools.example " }).contactPoint).toEqual([
    {
      "@type": "ContactPoint",
      contactType: "customer support",
      email: "support@smarttools.example",
      url: "https://smarttools.example/contact",
    },
  ]);
  expect(websiteReference(appUrl)).toMatchObject({
    "@type": "WebSite",
    "@id": "https://smarttools.example/#website",
    url: "https://smarttools.example/",
    publisher: { "@id": "https://smarttools.example/#organization" },
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: "https://smarttools.example/devtools?q={search_term_string}",
      },
      "query-input": "required name=search_term_string",
    },
  });
});

test("breadcrumbStructuredData outputs a standalone BreadcrumbList", () => {
  expect(
    breadcrumbStructuredData(
      [{ name: "SmartTools", href: "/" }, { name: "Blog", href: "/blog" }, { name: "Guide" }],
      appUrl,
    ),
  ).toEqual({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "SmartTools", item: "https://smarttools.example/" },
      { "@type": "ListItem", position: 2, name: "Blog", item: "https://smarttools.example/blog" },
      { "@type": "ListItem", position: 3, name: "Guide" },
    ],
  });
});

test("infoPageStructuredData builds complete graphs for contact, info, and blog pages", () => {
  const contact = infoPageStructuredData({
    type: "ContactPage",
    name: "Contact SmartTools",
    description: "Get in touch with SmartTools.",
    href: "/contact",
    locale: "en",
    breadcrumbs: [{ name: "SmartTools", href: "/" }, { name: "Contact" }],
    supportEmail: "help@smarttools.example",
    appUrl,
  });
  expect(contact["@graph"][0]).toMatchObject({
    "@type": "ContactPage",
    "@id": "https://smarttools.example/contact#webpage",
    url: "https://smarttools.example/contact",
    mainEntity: { "@id": "https://smarttools.example/#organization" },
  });
  expect(contact["@graph"][2].contactPoint[0].email).toBe("help@smarttools.example");
  expectNoDanglingIds(contact);

  const blog = infoPageStructuredData({
    type: "Blog",
    name: "SmartTools Blog",
    description: "Guides and updates.",
    href: "/blog",
    locale: "en",
    breadcrumbs: [{ name: "SmartTools", href: "/" }, { name: "Blog" }],
    items: [
      { name: "First Post", href: "/blog/first-post" },
      { name: "Second Post", href: "/blog/second-post" },
    ],
    appUrl,
  });
  expect(blog["@graph"][0]).toMatchObject({
    "@type": "Blog",
    "@id": "https://smarttools.example/blog#webpage",
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: 2,
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "First Post", url: "https://smarttools.example/blog/first-post" },
        { "@type": "ListItem", position: 2, name: "Second Post", url: "https://smarttools.example/blog/second-post" },
      ],
    },
  });
  expectNoDanglingIds(blog);
});

test("JSON-LD stays inert inside a script element", () => {
  const json = serializeJsonLd({ name: "</script><script>alert(1)</script>\u2028" });
  expect(json).not.toMatch(/<\/?script/i);
  expect(json).not.toContain("\u2028");
  expect(JSON.parse(json).name).toBe("</script><script>alert(1)</script>\u2028");
});

test("localized alternates cover every locale and point x-default at English", () => {
  const alternates = localizedAlternates("/devtools", "de");
  expect(alternates.canonical).toBe("/de/devtools");
  expect(alternates.languages).toMatchObject({
    en: "/devtools",
    de: "/de/devtools",
    "pt-BR": "/pt-BR/devtools",
    "x-default": "/devtools",
  });
});

test("localizedAlternatesFor emits only available locales plus x-default", () => {
  const alternates = localizedAlternatesFor("/ja/devtools/json-formatter", "ja", ["en", "ja"]);
  expect(alternates).toEqual({
    canonical: "/ja/devtools/json-formatter",
    languages: {
      en: "/devtools/json-formatter",
      ja: "/ja/devtools/json-formatter",
      "x-default": "/devtools/json-formatter",
    },
  });
});

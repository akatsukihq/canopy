import config from "@/lib/config/config.ts";
import { getBlogSitemapEntries } from "@/lib/blog/queries";
import { defaultLocale, locales, localizeHref, type Locale } from "@/lib/i18n/config";
import { getSitemapTools } from "@/lib/tool-framework/catalog";

export const LOCALIZED_PAGES = [
  "/",
  "/pdf",
  "/devtools",
  "/media",
  "/design",
  "/downloaders",
  "/paperwork",
  "/paperwork/about",
  "/paperwork/terms",
  "/privacy",
  "/contact",
] as const;

export const SITEMAP_CACHE_CONTROL = "public, s-maxage=3600, stale-while-revalidate=86400";

const MAX_SITEMAP_URLS = 50000;

const ORDERED_LOCALES: readonly Locale[] = [defaultLocale, ...locales.filter((locale) => locale !== defaultLocale)];

export interface SitemapEntry {
  url: string;
  lastModified?: Date;
  alternates?: {
    languages: Record<string, string>;
  };
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

// Google ignores <changefreq> and <priority>, and only trusts <lastmod> when it is accurate, so entries carry a
// <lastmod> only where a real modification date exists. `x-default` points at the English URL, which every page has.
function localizedEntry(
  path: string,
  locale: Locale,
  availableLocales: readonly Locale[],
  base: string,
  lastModified?: Date,
): SitemapEntry {
  const urlFor = (language: Locale) => new URL(localizeHref(path, language), base).toString();
  return {
    url: urlFor(locale),
    ...(lastModified ? { lastModified } : {}),
    alternates: {
      languages: {
        "x-default": urlFor(defaultLocale),
        ...Object.fromEntries(availableLocales.map((language) => [language, urlFor(language)])),
      },
    },
  };
}

export function buildSitemapIndexXml(base: string = config.appUrl): string {
  const items = ORDERED_LOCALES.map((locale) => {
    const loc = new URL(`/sitemap/${locale}.xml`, base).toString();
    return `  <sitemap>\n    <loc>${escapeXml(loc)}</loc>\n  </sitemap>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...items,
    "</sitemapindex>",
  ].join("\n");
}

export async function buildLocaleSitemapEntries(locale: Locale, base: string = config.appUrl): Promise<SitemapEntry[]> {
  const isDefault = locale === defaultLocale;

  // A sitemap is not worth a 500. If either catalog cannot be read, serve the
  // known-good static entries and the other catalog rather than failing the route.
  const [tools, allPosts] = await Promise.all([
    getSitemapTools().catch(() => []),
    isDefault ? getBlogSitemapEntries(MAX_SITEMAP_URLS).catch(() => []) : Promise.resolve([]),
  ]);

  const entries: SitemapEntry[] = LOCALIZED_PAGES.map((path) => localizedEntry(path, locale, locales, base));
  if (isDefault) {
    entries.push({ url: new URL("/blog", base).toString() });
  }

  for (const tool of tools) {
    if (!tool.availableLocales.includes(locale)) continue;
    entries.push(localizedEntry(tool.href, locale, tool.availableLocales, base, tool.updatedAt));
  }

  // One sitemap holds at most 50,000 URLs; keep established tool URLs ahead of blog entries.
  entries.splice(MAX_SITEMAP_URLS);

  if (isDefault && entries.length < MAX_SITEMAP_URLS) {
    for (const post of allPosts.slice(0, MAX_SITEMAP_URLS - entries.length)) {
      entries.push({
        url: new URL(`/blog/${post.slug}`, base).toString(),
        lastModified: post.publishedUpdatedAt ?? undefined,
      });
    }
  }

  return entries;
}

export function renderUrlsetXml(entries: readonly SitemapEntry[]): string {
  const items = entries.map((entry) => {
    const lines = ["  <url>", `    <loc>${escapeXml(entry.url)}</loc>`];
    if (entry.lastModified instanceof Date && !Number.isNaN(entry.lastModified.getTime())) {
      lines.push(`    <lastmod>${escapeXml(entry.lastModified.toISOString())}</lastmod>`);
    }
    if (entry.alternates?.languages) {
      for (const [hreflang, href] of Object.entries(entry.alternates.languages)) {
        lines.push(`    <xhtml:link rel="alternate" hreflang="${escapeXml(hreflang)}" href="${escapeXml(href)}" />`);
      }
    }
    lines.push("  </url>");
    return lines.join("\n");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...items,
    "</urlset>",
  ].join("\n");
}

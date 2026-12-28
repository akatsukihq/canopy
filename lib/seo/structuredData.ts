/**
 * Schema.org JSON-LD for public pages. Every page links to one Organization by
 * `@id`, so search and AI engines resolve "SmartTools" to this site rather than
 * the many unrelated products with the same name.
 */

import config from "../config/config.ts";
import { locales, localizeHref, type Locale } from "../i18n/config.ts";

const SITE_NAME = "SmartTools";

type Suite = "devtools" | "media" | "pdf" | "design" | "paperwork" | "downloaders";

const APPLICATION_CATEGORY: Record<Suite, string> = {
  devtools: "DeveloperApplication",
  media: "MultimediaApplication",
  pdf: "UtilitiesApplication",
  design: "DesignApplication",
  paperwork: "BusinessApplication",
  downloaders: "MultimediaApplication",
};

/** Script-safe JSON, including when stored text contains literal closing script tags. */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function absolute(path: string, appUrl: string): string {
  return new URL(path, appUrl).href;
}

function resolveIsoDate(value?: Date | string): string | undefined {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  return undefined;
}

export function organizationId(appUrl = config.appUrl): string {
  return absolute("/#organization", appUrl);
}

/** The publisher reference every other node points at. */
export function organizationReference(appUrl = config.appUrl, options?: { supportEmail?: string }) {
  const supportEmail = options?.supportEmail?.trim();
  return {
    "@type": "Organization",
    "@id": organizationId(appUrl),
    name: SITE_NAME,
    url: absolute("/", appUrl),
    logo: {
      "@type": "ImageObject",
      "@id": absolute("/#logo", appUrl),
      url: absolute("/logo.svg", appUrl),
      width: 160,
      height: 160,
    },
    ...(supportEmail
      ? {
          contactPoint: [
            {
              "@type": "ContactPoint",
              contactType: "customer support",
              email: supportEmail,
              url: absolute("/contact", appUrl),
            },
          ],
        }
      : {}),
  };
}

function websiteSearchAction(appUrl: string) {
  return {
    "@type": "SearchAction",
    target: {
      "@type": "EntryPoint",
      urlTemplate: `${absolute("/devtools", appUrl)}?q={search_term_string}`,
    },
    "query-input": "required name=search_term_string",
  };
}

/** Shared WebSite node so `@id` references from interior pages never dangle. */
export function websiteReference(appUrl = config.appUrl) {
  return {
    "@type": "WebSite",
    "@id": absolute("/#website", appUrl),
    name: SITE_NAME,
    url: absolute("/", appUrl),
    inLanguage: [...locales],
    publisher: { "@id": organizationId(appUrl) },
    potentialAction: websiteSearchAction(appUrl),
  };
}

/** Homepage graph: the Organization and WebSite entities. */
export function siteStructuredData({
  description,
  locale,
  appUrl = config.appUrl,
}: {
  description: string;
  locale: Locale;
  appUrl?: string;
}) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      { ...organizationReference(appUrl), description },
      {
        "@type": "WebSite",
        "@id": absolute("/#website", appUrl),
        name: SITE_NAME,
        url: absolute(localizeHref("/", locale), appUrl),
        description,
        inLanguage: locale,
        publisher: { "@id": organizationId(appUrl) },
        potentialAction: websiteSearchAction(appUrl),
      },
    ],
  };
}

type Crumb = { name: string; href?: string };

function breadcrumbs(items: readonly Crumb[], appUrl: string) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      ...(item.href ? { item: absolute(item.href, appUrl) } : {}),
    })),
  };
}

/** Standalone BreadcrumbList schema for pages that emit breadcrumbs independently. */
export function breadcrumbStructuredData(items: readonly Crumb[], appUrl = config.appUrl) {
  return {
    "@context": "https://schema.org",
    ...breadcrumbs(items, appUrl),
  };
}

/** A single free, browser-based tool page. `href` is already localized. */
export function toolStructuredData({
  suite,
  suiteName,
  name,
  description,
  href,
  locale,
  updatedAt,
  featureList,
  appUrl = config.appUrl,
}: {
  suite: Suite;
  suiteName: string;
  name: string;
  description: string;
  href: string;
  locale: Locale;
  updatedAt?: Date | string;
  featureList?: readonly string[];
  appUrl?: string;
}) {
  const url = absolute(href, appUrl);
  const dateModified = resolveIsoDate(updatedAt);
  const features = featureList?.map((feature) => feature.trim()).filter(Boolean);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebApplication",
        "@id": `${url}#app`,
        name,
        description,
        url,
        applicationCategory: APPLICATION_CATEGORY[suite],
        operatingSystem: "Any",
        browserRequirements: "Requires JavaScript",
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        inLanguage: locale,
        isPartOf: { "@id": absolute("/#website", appUrl) },
        publisher: { "@id": organizationId(appUrl) },
        ...(dateModified ? { dateModified } : {}),
        ...(features?.length ? { featureList: features } : {}),
      },
      breadcrumbs(
        [
          { name: SITE_NAME, href: localizeHref("/", locale) },
          { name: suiteName, href: localizeHref(`/${suite}`, locale) },
          { name },
        ],
        appUrl,
      ),
      organizationReference(appUrl),
      websiteReference(appUrl),
    ],
  };
}

/** A suite hub listing its tools. Tool `href`s are already localized. */
export function suiteStructuredData({
  suite,
  name,
  description,
  locale,
  tools,
  appUrl = config.appUrl,
}: {
  suite: Suite;
  name: string;
  description: string;
  locale: Locale;
  tools: readonly { name: string; href: string }[];
  appUrl?: string;
}) {
  const url = absolute(localizeHref(`/${suite}`, locale), appUrl);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name,
        description,
        url,
        inLanguage: locale,
        isPartOf: { "@id": absolute("/#website", appUrl) },
        publisher: { "@id": organizationId(appUrl) },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: tools.length,
          itemListElement: tools.map((tool, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: tool.name,
            url: absolute(tool.href, appUrl),
          })),
        },
      },
      breadcrumbs([{ name: SITE_NAME, href: localizeHref("/", locale) }, { name }], appUrl),
      organizationReference(appUrl),
      websiteReference(appUrl),
    ],
  };
}

/** Informational, legal, contact, and blog index pages with a complete linked graph. */
export function infoPageStructuredData({
  type,
  name,
  description,
  href,
  locale,
  breadcrumbs: crumbItems,
  supportEmail,
  items,
  appUrl = config.appUrl,
}: {
  type: "AboutPage" | "ContactPage" | "WebPage" | "Blog";
  name: string;
  description: string;
  href: string;
  locale: Locale;
  breadcrumbs: readonly Crumb[];
  supportEmail?: string;
  items?: readonly { name: string; href: string }[];
  appUrl?: string;
}) {
  const url = absolute(href, appUrl);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": type,
        "@id": `${url}#webpage`,
        name,
        description,
        url,
        inLanguage: locale,
        isPartOf: { "@id": absolute("/#website", appUrl) },
        publisher: { "@id": organizationId(appUrl) },
        ...(type === "ContactPage" ? { mainEntity: { "@id": organizationId(appUrl) } } : {}),
        ...(items?.length
          ? {
              mainEntity: {
                "@type": "ItemList",
                numberOfItems: items.length,
                itemListElement: items.map((item, i) => ({
                  "@type": "ListItem",
                  position: i + 1,
                  name: item.name,
                  url: absolute(item.href, appUrl),
                })),
              },
            }
          : {}),
      },
      breadcrumbs(crumbItems, appUrl),
      organizationReference(appUrl, { supportEmail }),
      websiteReference(appUrl),
    ],
  };
}

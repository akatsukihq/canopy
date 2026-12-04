/**
 * Per-tool SEO metadata, generalised from the one hand-written
 * `generateMetadata` the repo had.
 *
 * `metadataBase` stays where it is (the app layouts), so the relative URLs
 * below resolve to absolute ones, and the layout `title.template` still
 * decorates `title` — which is why `title` here is the bare tool title and the
 * Open Graph title, which templates do not touch, carries the suffix itself.
 */

import type { Metadata, ResolvingMetadata } from "next";

import { resolveToolPage, type CatalogTool } from "./catalog";
import type { ToolApp } from "./categories";
import { toolFaviconHref } from "./icons";
import { defaultLocale, isLocale, localizedAlternatesFor } from "../i18n/config";

function toolMetadataFor(tool: CatalogTool, parent: Awaited<ResolvingMetadata>): Metadata {
  const fullTitle = `${tool.seoTitle} | SmartTools`;
  const parentImages = parent.openGraph?.images?.length ? parent.openGraph.images : parent.twitter?.images;
  return {
    title: tool.seoTitle,
    description: tool.seoDescription,
    keywords: [...tool.keywords],
    alternates: localizedAlternatesFor(tool.href, tool.locale, tool.availableLocales),
    icons: { icon: toolFaviconHref(tool.icon) },
    openGraph: {
      title: fullTitle,
      description: tool.seoDescription,
      type: "website",
      siteName: "SmartTools",
      url: tool.href,
      images: parent.openGraph?.images,
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description: tool.seoDescription,
      images: parentImages?.length ? parentImages : undefined,
    },
  };
}

export type ToolMetadataArgs = { params: Promise<{ slug: string; locale?: string }> };

/** Builds the `generateMetadata` export for an app's `[slug]` route. */
export function toolMetadata(app: ToolApp): (args: ToolMetadataArgs, parent: ResolvingMetadata) => Promise<Metadata> {
  return async function generateMetadata({ params }: ToolMetadataArgs, parent: ResolvingMetadata): Promise<Metadata> {
    const { slug, locale = defaultLocale } = await params;
    if (!isLocale(locale)) return { robots: { index: false } };
    const tool = await resolveToolPage(app, slug, locale);
    if (!tool) return { title: "Tool not found", robots: { index: false } };
    return toolMetadataFor(tool, await parent);
  };
}

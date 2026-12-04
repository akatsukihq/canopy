import { createHash } from "node:crypto";
import config from "../config/config.ts";
import type { Metadata } from "next";
import { z } from "zod";
import { blogImageUrl, validateBlogDocument, type BlogDocument, type BlogImage } from "./document.ts";
import { organizationId, organizationReference, serializeJsonLd } from "../seo/structuredData.ts";

type PublishedArticle = {
  slug: string;
  document: BlogDocument;
  firstPublishedAt: Date | null;
  publishedUpdatedAt: Date | null;
};
type FeedArticle = {
  slug: string;
  title: string;
  excerpt: string;
  firstPublishedAt: Date | null;
  publishedUpdatedAt: Date | null;
};
const slugSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export function blogCanonicalUrl(slug: string, appUrl = config.appUrl): string {
  slugSchema.parse(slug);
  const base = new URL(appUrl);
  if (!["https:", "http:"].includes(base.protocol) || base.username || base.password)
    throw new Error("Invalid APP_URL.");
  return new URL(`/blog/${slug}`, base).href;
}

export function blogLlmsTxtUrl(slug: string, appUrl = config.appUrl): string {
  return `${blogCanonicalUrl(slug, appUrl)}/llms.txt`;
}

function publishedDate(value: Date | null): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()))
    throw new Error("Published article timestamp is missing.");
  return value;
}

export function blogArticleMetadata(
  post: PublishedArticle,
  appUrl?: string,
  fallbackImages?: NonNullable<Metadata["openGraph"]>["images"],
): Metadata {
  const document = validateBlogDocument(post.document);
  const url = blogCanonicalUrl(post.slug, appUrl);
  const title = document.seoTitle || document.title;
  const description = document.seoDescription || document.excerpt;
  const image = document.coverImage
    ? {
        url: blogImageUrl(document.coverImage),
        width: document.coverImage.media.width,
        height: document.coverImage.media.height,
        alt: document.coverImage.alt,
      }
    : undefined;
  const fallbackList = fallbackImages ? (Array.isArray(fallbackImages) ? fallbackImages : [fallbackImages]) : [];
  const openGraphImages = image
    ? [image]
    : fallbackList.length > 0
      ? fallbackList
      : [
          {
            url: new URL("/opengraph-image.png", url).href,
            width: 1200,
            height: 630,
            alt: "SmartTools",
          },
        ];
  const twitterImages = openGraphImages.map((entry) =>
    typeof entry === "string" || entry instanceof URL ? entry : entry.url,
  );
  return {
    title,
    description,
    alternates: {
      canonical: url,
      types: {
        "application/rss+xml": "/blog/feed.xml",
        "text/markdown": `/blog/${post.slug}/llms.txt`,
      },
    },
    openGraph: {
      type: "article",
      title,
      description,
      url,
      siteName: "SmartTools",
      publishedTime: publishedDate(post.firstPublishedAt).toISOString(),
      modifiedTime: publishedDate(post.publishedUpdatedAt).toISOString(),
      authors: [document.authorName],
      images: openGraphImages,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: twitterImages,
    },
  };
}

/** Return script-safe JSON, including when trusted admins wrote literal closing script tags. */
export function blogStructuredData(
  post: PublishedArticle & { tags?: readonly { label: string }[] },
  appUrl?: string,
): string {
  const document = validateBlogDocument(post.document);
  const url = blogCanonicalUrl(post.slug, appUrl);
  const tags = post.tags ?? document.tags;
  return serializeJsonLd({
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: document.title,
    description: document.seoDescription || document.excerpt,
    url,
    mainEntityOfPage: url,
    inLanguage: "en",
    datePublished: publishedDate(post.firstPublishedAt).toISOString(),
    dateModified: publishedDate(post.publishedUpdatedAt).toISOString(),
    // A house byline ("SmartTools Team") is the organization, not a person.
    author: /^smarttools\b/i.test(document.authorName.trim())
      ? { "@id": organizationId(appUrl) }
      : { "@type": "Person", name: document.authorName },
    publisher: organizationReference(appUrl),
    image: document.coverImage ? blogImageUrl(document.coverImage) : new URL("/opengraph-image.png", url).href,
    ...(document.category?.label ? { articleSection: document.category.label } : {}),
    ...(tags.length ? { keywords: tags.map((tag) => tag.label).join(", ") } : {}),
  });
}

function xml(value: string): string {
  return value
    .toWellFormed()
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu, "")
    .replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);
}

/** The caller supplies only published summaries from listPublishedBlogPosts. */
export function buildBlogFeed(posts: FeedArticle[], appUrl?: string): string {
  const blogUrl = new URL("/blog", blogCanonicalUrl("feed", appUrl)).href;
  const feedUrl = new URL("/blog/feed.xml", blogUrl).href;
  const items = posts
    .map((post) => {
      const url = xml(blogCanonicalUrl(post.slug, appUrl));
      return `<item><title>${xml(post.title)}</title><link>${url}</link><guid isPermaLink="true">${url}</guid><description>${xml(post.excerpt)}</description><pubDate>${publishedDate(post.firstPublishedAt).toUTCString()}</pubDate></item>`;
    })
    .join("");
  const lastBuildDate = posts.length
    ? `<lastBuildDate>${new Date(
        Math.max(...posts.map((post) => publishedDate(post.publishedUpdatedAt ?? post.firstPublishedAt).getTime())),
      ).toUTCString()}</lastBuildDate>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>SmartTools Blog</title><link>${xml(blogUrl)}</link><description>Guides and updates from SmartTools.</description><language>en</language>${lastBuildDate}<atom:link href="${xml(feedUrl)}" rel="self" type="application/rss+xml"/>${items}</channel></rss>`;
}

export type BlogLlmsTxtArticle = {
  slug: string;
  title: string;
  excerpt: string;
  authorName: string;
  coverImage: BlogImage | null;
  category: { label: string };
  tags: readonly { label: string }[];
  relatedToolLinks: readonly { name: string; href: string }[];
  firstPublishedAt: Date | null;
  publishedUpdatedAt: Date | null;
  markdown: string;
};

function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function escapeLinkLabel(value: string): string {
  return singleLine(value).replace(/[[\]\\]/g, "\\$&");
}

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Assemble the full agent-ready llms.txt Markdown document from precomputed body Markdown and live metadata. */
export function buildBlogLlmsTxt(post: BlogLlmsTxtArticle, appUrl = config.appUrl): { body: string; etag: string } {
  const canonical = blogCanonicalUrl(post.slug, appUrl);
  const origin = new URL(canonical).origin;
  const published = publishedDate(post.firstPublishedAt);
  const updated =
    post.publishedUpdatedAt && post.publishedUpdatedAt.getTime() !== published.getTime()
      ? publishedDate(post.publishedUpdatedAt)
      : null;

  const lines: string[] = [
    `# ${singleLine(post.title)}`,
    "",
    `> ${singleLine(post.excerpt)}`,
    "",
    `- Source: ${canonical}`,
    `- Author: ${singleLine(post.authorName)}`,
    `- Category: ${singleLine(post.category.label)}`,
    `- Published: ${isoDate(published)}`,
  ];
  if (updated) lines.push(`- Updated: ${isoDate(updated)}`);
  if (post.tags.length) {
    lines.push(`- Tags: ${post.tags.map((tag) => singleLine(tag.label)).join(", ")}`);
  }

  if (post.coverImage) {
    lines.push("", `![${escapeLinkLabel(post.coverImage.alt)}](${blogImageUrl(post.coverImage)})`);
    const caption = singleLine(post.coverImage.caption);
    if (caption) lines.push(`*${caption}*`);
  }

  const trimmedBody = post.markdown.trim();
  if (trimmedBody) {
    lines.push("", trimmedBody);
  }

  if (post.relatedToolLinks.length) {
    lines.push("", "## Related Tools", "");
    for (const tool of post.relatedToolLinks) {
      lines.push(`- [${escapeLinkLabel(tool.name)}](${new URL(tool.href, origin).href})`);
    }
  }

  const body = `${lines.join("\n")}\n`;
  const etag = `W/"${createHash("sha256").update(body).digest("hex").slice(0, 24)}"`;
  return { body, etag };
}

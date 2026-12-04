import { test, expect } from "vitest";
import {
  blogCanonicalUrl,
  blogLlmsTxtUrl,
  blogArticleMetadata,
  blogStructuredData,
  buildBlogFeed,
  buildBlogLlmsTxt,
} from "../lib/blog/publication.ts";
import { createBlogDocument } from "../lib/blog/document.ts";

const post = {
  slug: "first-post",
  document: {
    ...createBlogDocument("Title <&>"),
    excerpt: "Useful summary",
    seoTitle: "SEO title",
  },
  firstPublishedAt: new Date("2026-09-16T00:00:00Z"),
  publishedUpdatedAt: new Date("2026-09-16T01:00:00Z"),
};
test("article metadata uses canonical immutable slug, explicit overrides and publication dates", () => {
  expect(blogCanonicalUrl("first-post", "https://example.test/base")).toBe("https://example.test/blog/first-post");
  expect(() => blogCanonicalUrl("../private", "https://example.test")).toThrow();
  expect(() => blogCanonicalUrl("post", "javascript:alert(1)")).toThrow();
  const metadata = blogArticleMetadata(post, "https://example.test");
  expect(metadata.title).toBe("SEO title");
  expect(metadata.description).toBe("Useful summary");
  expect(metadata.alternates.canonical).toBe("https://example.test/blog/first-post");
  expect(metadata.alternates.types).toEqual({
    "application/rss+xml": "/blog/feed.xml",
    "text/markdown": "/blog/first-post/llms.txt",
  });
  expect(metadata.openGraph.publishedTime).toBe("2026-09-16T00:00:00.000Z");
  expect(metadata.openGraph.modifiedTime).toBe("2026-09-16T01:00:00.000Z");
  expect(metadata.openGraph.images).toEqual([
    { url: "https://example.test/opengraph-image.png", width: 1200, height: 630, alt: "SmartTools" },
  ]);
  expect(metadata.twitter).toMatchObject({
    card: "summary_large_image",
    images: ["https://example.test/opengraph-image.png"],
  });
  const withCustomFallback = blogArticleMetadata(post, "https://example.test", [
    { url: "https://example.test/inherited-og.png", width: 1200, height: 630, alt: "Inherited" },
  ]);
  expect(withCustomFallback.openGraph.images).toEqual([
    { url: "https://example.test/inherited-og.png", width: 1200, height: 630, alt: "Inherited" },
  ]);
  expect(withCustomFallback.twitter.images).toEqual(["https://example.test/inherited-og.png"]);
  const withEmptyFallback = blogArticleMetadata(post, "https://example.test", []);
  expect(withEmptyFallback.openGraph.images).toEqual([
    { url: "https://example.test/opengraph-image.png", width: 1200, height: 630, alt: "SmartTools" },
  ]);
  expect(() => blogArticleMetadata({ ...post, firstPublishedAt: null }, "https://example.test")).toThrow(/timestamp/);
  expect(() => blogCanonicalUrl("post", "https://user:pass@example.test")).toThrow();
  const imagePost = {
    ...post,
    document: {
      ...post.document,
      coverImage: {
        media: {
          v: 1,
          provider: "cloudinary",
          format: "png",
          width: 1200,
          height: 630,
          uploadedAt: "2026-01-01T00:00:00.000Z",
          entry: {
            cloudName: "test-cloud",
            publicId: "smarttools/blog/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
            version: 123,
          },
        },
        alt: "Cover",
        caption: "",
      },
    },
  };
  const withImage = blogArticleMetadata(imagePost, "https://example.test");
  expect(withImage.twitter.card).toBe("summary_large_image");
  expect(withImage.openGraph.images[0]).toMatchObject({ width: 1200, height: 630 });
  expect(withImage.openGraph.images[0].url).toBe(
    "https://res.cloudinary.com/test-cloud/image/upload/v123/smarttools/blog/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png",
  );
  expect(JSON.parse(blogStructuredData(imagePost, "https://example.test")).image).toBe(
    withImage.openGraph.images[0].url,
  );
});
test("structured data is safe to embed in an application/ld+json script", () => {
  const json = blogStructuredData(
    {
      ...post,
      document: {
        ...post.document,
        title: "</script><script>alert(1)</script>",
        category: { id: "cat-1", label: "Guides" },
      },
      tags: [{ label: "PDF" }, { label: "Workflow" }],
    },
    "https://example.test",
  );
  expect(json).not.toMatch(/<script|<\/script/i);
  const data = JSON.parse(json);
  expect(data["@type"]).toBe("BlogPosting");
  expect(data.mainEntityOfPage).toBe("https://example.test/blog/first-post");
  expect(data.inLanguage).toBe("en");
  expect(data.image).toBe("https://example.test/opengraph-image.png");
  expect(data.articleSection).toBe("Guides");
  expect(data.keywords).toBe("PDF, Workflow");
  expect(data.publisher.logo).toMatchObject({
    "@type": "ImageObject",
    url: "https://example.test/logo.svg",
    width: 160,
    height: 160,
  });

  const plain = JSON.parse(blogStructuredData(post, "https://example.test"));
  expect(plain.articleSection).toBeUndefined();
  expect(plain.keywords).toBeUndefined();
});
test("house bylines credit the site organization while named writers stay people", () => {
  const author = (authorName) =>
    JSON.parse(blogStructuredData({ ...post, document: { ...post.document, authorName } }, "https://example.test"))
      .author;
  for (const house of ["SmartTools Team", "SmartTools", " smarttools editorial "])
    expect(author(house)).toEqual({ "@id": "https://example.test/#organization" });
  expect(author("Asha Rao")).toEqual({ "@type": "Person", name: "Asha Rao" });
});
test("RSS escapes stored text and uses publication dates rather than draft updates", () => {
  const xml = buildBlogFeed(
    [
      {
        slug: post.slug,
        title: '<Title & "quote">',
        excerpt: "Description </item>",
        authorName: "Writer",
        firstPublishedAt: post.firstPublishedAt,
        publishedUpdatedAt: post.publishedUpdatedAt,
      },
      {
        slug: "second-post",
        title: "Second post",
        excerpt: "Later publication",
        authorName: "Writer",
        firstPublishedAt: new Date("2026-09-20T00:00:00Z"),
        publishedUpdatedAt: null,
      },
    ],
    "https://example.test",
  );
  expect(xml).toMatch(/&lt;Title &amp; &quot;quote&quot;&gt;/);
  expect(xml).toMatch(/Description &lt;\/item&gt;/);
  expect(xml).toMatch(/<pubDate>Wed, 16 Sep 2026 00:00:00 GMT<\/pubDate>/);
  expect(xml).toMatch(/<lastBuildDate>Sun, 20 Sep 2026 00:00:00 GMT<\/lastBuildDate>/);
  expect(xml).toMatch(/https:\/\/example.test\/blog\/first-post/);
  expect(xml).not.toMatch(/draft|actor|createdBy/);
  const emptyFeed = buildBlogFeed([], "https://example.test");
  expect(emptyFeed).toMatch(/<channel>/);
  expect(emptyFeed).not.toMatch(/<lastBuildDate>/);
});

test("buildBlogLlmsTxt assembles metadata, cover image, persisted body, related tools, and deterministic ETag", () => {
  expect(blogLlmsTxtUrl("first-post", "https://example.test")).toBe("https://example.test/blog/first-post/llms.txt");
  const basePost = {
    slug: "first-post",
    title: "Fast\nPDF   Workflows",
    excerpt: "Shrink\nand merge files.",
    authorName: "Asha Rao",
    coverImage: {
      media: {
        v: 1,
        provider: "cloudinary",
        format: "png",
        width: 1200,
        height: 630,
        uploadedAt: "2026-01-01T00:00:00.000Z",
        entry: {
          cloudName: "test-cloud",
          publicId: "smarttools/blog/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          version: 123,
        },
      },
      alt: "Workflow [diagram]",
      caption: "Overview caption",
    },
    category: { label: "Guides" },
    tags: [{ label: "PDF" }, { label: "Compression" }],
    relatedToolLinks: [{ name: "Merge [PDF]", href: "/media/merge-pdf" }],
    firstPublishedAt: new Date("2026-09-16T00:00:00Z"),
    publishedUpdatedAt: new Date("2026-09-20T12:00:00Z"),
    markdown: "## Step 1\n\nOpen the tool.",
  };

  const first = buildBlogLlmsTxt(basePost, "https://example.test");
  const repeat = buildBlogLlmsTxt(basePost, "https://example.test");
  expect(first.etag).toBe(repeat.etag);
  expect(first.etag).toMatch(/^W\/"[0-9a-f]{24}"$/);
  expect(first.body).toBe(
    [
      "# Fast PDF Workflows",
      "",
      "> Shrink and merge files.",
      "",
      "- Source: https://example.test/blog/first-post",
      "- Author: Asha Rao",
      "- Category: Guides",
      "- Published: 2026-09-16",
      "- Updated: 2026-09-20",
      "- Tags: PDF, Compression",
      "",
      "![Workflow \\[diagram\\]](https://res.cloudinary.com/test-cloud/image/upload/v123/smarttools/blog/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png)",
      "*Overview caption*",
      "",
      "## Step 1",
      "",
      "Open the tool.",
      "",
      "## Related Tools",
      "",
      "- [Merge \\[PDF\\]](https://example.test/media/merge-pdf)",
      "",
    ].join("\n"),
  );

  const renamedTag = buildBlogLlmsTxt(
    { ...basePost, tags: [{ label: "PDF Tools" }], publishedUpdatedAt: basePost.firstPublishedAt },
    "https://example.test",
  );
  expect(renamedTag.etag).not.toBe(first.etag);
  expect(renamedTag.body).not.toContain("- Updated:");
  expect(renamedTag.body).toContain("- Tags: PDF Tools");
});

import config from "@/lib/config/config.ts";
import { listPublishedBlogPosts } from "@/lib/blog/queries";
import { buildLlmsTxt } from "@/lib/seo/llmsTxt";
import { getPublicToolListings } from "@/lib/tool-framework/catalog";

// Same reason as the sitemap: tool enablement lives in the database.
export const dynamic = "force-dynamic";

export async function GET() {
  // An unavailable catalog or blog query still serves the suite map rather than failing the file.
  const [tools, { items: posts }] = await Promise.all([
    getPublicToolListings("en").catch(() => []),
    listPublishedBlogPosts().catch(() => ({ items: [] })),
  ]);
  return new Response(buildLlmsTxt(tools, config.appUrl, posts.slice(0, 10)), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}

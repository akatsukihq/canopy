import type { NextRequest } from "next/server";
import config from "@/lib/config/config.ts";
import { buildBlogLlmsTxt } from "@/lib/blog/publication";
import { getPublishedBlogLlmsTxt } from "@/lib/blog/queries";

export const dynamic = "force-dynamic";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=3600";

function etagMatches(header: string | null, current: string): boolean {
  if (!header) return false;
  const normalize = (value: string) => value.trim().replace(/^W\//, "");
  const target = normalize(current);
  return header
    .split(",")
    .some((candidate) => candidate.trim() === "*" || normalize(candidate) === target);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!slug || slug.length > 160 || !SLUG_PATTERN.test(slug)) {
    return new Response(null, { status: 404 });
  }
  const post = await getPublishedBlogLlmsTxt(slug);
  if (!post) {
    return new Response(null, { status: 404 });
  }
  const { body, etag } = buildBlogLlmsTxt(post, config.appUrl);
  if (etagMatches(request.headers.get("if-none-match"), etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": CACHE_CONTROL,
      },
    });
  }
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": CACHE_CONTROL,
      ETag: etag,
    },
  });
}

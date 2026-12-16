import config from "@/lib/config/config.ts";
import { buildSitemapIndexXml, SITEMAP_CACHE_CONTROL } from "@/lib/seo/sitemap";

export const dynamic = "force-dynamic";

export function GET() {
  return new Response(buildSitemapIndexXml(config.appUrl), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": SITEMAP_CACHE_CONTROL,
    },
  });
}

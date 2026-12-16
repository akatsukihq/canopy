import config from "@/lib/config/config.ts";
import { isLocale } from "@/lib/i18n/config";
import { buildLocaleSitemapEntries, renderUrlsetXml, SITEMAP_CACHE_CONTROL } from "@/lib/seo/sitemap";

// Deliberately no `generateStaticParams` companion anywhere: slugs and
// enablement live in `managed_tools`, so use the runtime public catalog cache
// instead of freezing the tool list until the next deployment.
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id.endsWith(".xml")) {
    return new Response("Not found", { status: 404 });
  }
  const locale = id.slice(0, -".xml".length);
  if (!isLocale(locale)) {
    return new Response("Not found", { status: 404 });
  }
  const entries = await buildLocaleSitemapEntries(locale, config.appUrl);
  return new Response(renderUrlsetXml(entries), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": SITEMAP_CACHE_CONTROL,
    },
  });
}

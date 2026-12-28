import { FamilyToolSearch } from "@/components/ui/components/GlobalToolSearch";
import { getLocale, getTranslations } from "next-intl/server";
import { useTranslations } from "next-intl";
import { isLocale, defaultLocale, localizeHref, localizedAlternates } from "@/lib/i18n/config";
import { JsonLd } from "@/components/seo/JsonLd";
import { suiteStructuredData } from "@/lib/seo/structuredData";
import type { Metadata, ResolvingMetadata } from "next";
import { CatalogHero } from "@/components/canopy/CatalogHero";
import { CatalogListing } from "@/components/canopy/CatalogListing";
import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import { ToolIcon } from "@/components/ToolIcon";
import { getToolListings, type CatalogToolListing } from "@/lib/tool-framework/catalog";
import { searchTools } from "@/lib/tool-catalog/index";
import {
  categoriesForApp,
  categoriesForGroup,
  groupsForApp,
  resolveCategoryGroupKey,
  resolveCategoryKey,
} from "@/lib/tool-framework/categories";
import {
  Caption,
  Strong,
  TextLink,
  AccountNavigation,
  AppContainer,
  Button,
  CatalogCard,
  EmptyState,
  IconTile,
  Input,
  ProductHeader,
  SectionHeading,
  buttonVariants,
} from "@/components/ui/index.tsx";
import { ArrowUpRight, LayoutGrid, Search } from "lucide-react";

// Hub supports server-filtered query params (?q, ?category, ?view).
export const dynamic = "force-dynamic";

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function ToolCard({ tool }: { tool: CatalogToolListing }) {
  const t = useTranslations("CatalogPage");
  return (
    <CatalogCard
      action={
        <>
          {t("openTool")}
          <ArrowUpRight aria-hidden="true" className="size-4" />
        </>
      }
      className="min-h-48 rounded-[1.25rem] p-5 shadow-none transition-colors duration-200 hover:border-primary/40 [&>span:last-child]:inline-flex [&>span:last-child]:items-center [&>span:last-child]:gap-1.5"
      description={tool.description}
      href={tool.href}
      icon={<ToolIcon icon={tool.icon} />}
      title={tool.name}
    />
  );
}

export async function generateMetadata(
  {
    searchParams,
  }: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
  },
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const [requestedLocale, catalog, params, inherited] = await Promise.all([
    getLocale(),
    getTranslations("Catalog"),
    searchParams,
    parent,
  ]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  const title = `${catalog("downloadersMetadataTitle")} | SmartTools`;
  const description = catalog("downloadersMetadataDescription");
  const url = localizeHref("/downloaders", locale);
  const parentImages = inherited.openGraph?.images?.length ? inherited.openGraph.images : inherited.twitter?.images;
  const openGraph: Metadata["openGraph"] = {
    title,
    description,
    type: "website",
    url,
    siteName: "SmartTools",
    images: inherited.openGraph?.images,
  };
  const twitter: Metadata["twitter"] = {
    card: "summary_large_image",
    title,
    description,
    images: parentImages?.length ? parentImages : undefined,
  };

  const q = first(params.q).trim();
  const hasParamFilter = Boolean(first(params.category).trim() || first(params.group).trim());

  if (q) {
    return {
      title: { absolute: title },
      description,
      robots: { index: false, follow: true },
      openGraph,
      twitter,
    };
  }

  if (hasParamFilter) {
    return {
      title: { absolute: title },
      description,
      robots: { index: false, follow: true },
      alternates: { canonical: url },
      openGraph,
      twitter,
    };
  }

  return {
    title: { absolute: title },
    description,
    alternates: localizedAlternates("/downloaders", locale),
    openGraph,
    twitter,
  };
}

export default async function DownloadersCatalogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [requestedLocale, t, common, categories] = await Promise.all([
    getLocale(),
    getTranslations("CatalogPage"),
    getTranslations("Common"),
    getTranslations("Categories"),
  ]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  const catalog = await getTranslations("Catalog");
  const params = await searchParams;
  const query = first(params.q).trim().slice(0, 80);
  const requestedCategory = first(params.category).slice(0, 80);
  const requestedGroup = first(params.group).slice(0, 80);
  const category = resolveCategoryKey(requestedCategory, "downloaders");
  const group = category ? "" : resolveCategoryGroupKey(requestedGroup, "downloaders");
  const groupCategories = group ? new Set(categoriesForGroup(group)) : null;
  const tools = await getToolListings("downloaders", locale);
  const categoryLabel = category ? categories(category) : group ? categories(group) : "";
  const filteredTools = searchTools(
    tools.filter((tool) => {
      if (category) return tool.category === category;
      if (groupCategories) return groupCategories.has(tool.category);
      return true;
    }),
    query,
  );
  const hasFilter = Boolean(query || category || group);
  const structuredTools = hasFilter ? filteredTools : tools;
  const appGroups = groupsForApp("downloaders");

  return (
    <div className="min-h-screen bg-background text-foreground">
      <ProductHeader
        account={{ returnTo: "/downloaders" }}
        actions={<AccountNavigation returnTo="/downloaders" />}
        href={localizeHref("/downloaders", locale)}
        name={catalog("downloadersOverline")}
      />

      <main>
        {(!hasFilter || structuredTools.length > 0) && (
          <JsonLd
            data={suiteStructuredData({
              suite: "downloaders",
              name: catalog("downloadersOverline"),
              description: catalog("downloadersMetadataDescription"),
              locale,
              tools: structuredTools.map((tool) => ({ name: tool.name, href: tool.href })),
            })}
          />
        )}
        <CatalogHero suite="downloaders" />
        <section aria-label={t("findDownloaders")} className="bg-muted/50">
          <AppContainer className="py-6">
            <FamilyToolSearch family="downloaders" initialQuery={query}>
              <form
                className="mx-auto flex w-full max-w-2xl gap-2 rounded-2xl bg-card p-2 shadow-lg"
                method="get"
                role="search"
              >
                <div className="relative min-w-0 flex-1">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 start-3 size-5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    aria-label={t("searchDownloaders")}
                    className="border-0 ps-10 shadow-none focus-visible:ring-0"
                    defaultValue={query}
                    name="q"
                    placeholder={t("downloadersPlaceholder")}
                    type="search"
                  />
                </div>
                <Button type="submit" variant="default">
                  {t("search")}
                </Button>
              </form>
            </FamilyToolSearch>

            <div className="mx-auto mt-4 flex max-w-4xl flex-wrap items-center justify-center gap-2">
              <a
                className={buttonVariants({ size: "sm", variant: !category && !group ? "default" : "outline" })}
                href={localizeHref("/downloaders", locale)}
              >
                {t("allCategories")} ({tools.length})
              </a>
              {appGroups.map((groupKey) => {
                const cats = categoriesForGroup(groupKey);
                const count = tools.filter((tool) => cats.includes(tool.category)).length;
                if (count === 0) return null;
                return (
                  <a
                    className={buttonVariants({ size: "sm", variant: group === groupKey ? "default" : "outline" })}
                    href={localizeHref(`/downloaders?group=${encodeURIComponent(groupKey)}`, locale)}
                    key={groupKey}
                  >
                    {categories(groupKey)} ({count})
                  </a>
                );
              })}
            </div>
          </AppContainer>
        </section>

        <CatalogListing category={category || group} className="pt-8 pb-14 sm:pb-16" query={query}>
          <AppContainer>
            <SectionHeading
              action={
                hasFilter ? (
                  <a
                    className={buttonVariants({ size: "sm", variant: "outline" })}
                    href={localizeHref("/downloaders", locale)}
                  >
                    {t("clearFilters")}
                  </a>
                ) : undefined
              }
              description={
                query
                  ? t(categoryLabel ? "matchingCategory" : "matching", { query, category: categoryLabel })
                  : categoryLabel
                    ? t("categoryTools", { category: categoryLabel })
                    : t("downloadersDescription")
              }
              title={t(hasFilter ? "searchResults" : "allDownloaders")}
            />
            {filteredTools.length ? (
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {filteredTools.map((tool) => (
                  <ToolCard key={tool.toolId} tool={tool} />
                ))}
              </div>
            ) : (
              <EmptyState
                action={
                  <a className={buttonVariants()} href={localizeHref("/downloaders", locale)}>
                    {t("browseAll")}
                  </a>
                }
                description={t("trySearch")}
                title={t("noTools")}
              />
            )}
          </AppContainer>
        </CatalogListing>

        <section className="border-t border-border bg-muted/50 py-14 sm:py-16">
          <AppContainer>
            <SectionHeading description={t("downloadersCategoryDescription")} title={t("categoryTitle")} />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {categoriesForApp("downloaders").map((key) => {
                const count = tools.filter((tool) => tool.category === key).length;
                if (count === 0) return null;
                return (
                  <TextLink
                    className="no-underline text-foreground group flex items-start gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm outline-none transition-colors hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    href={localizeHref(`/downloaders?category=${encodeURIComponent(key)}`, locale)}
                    key={key}
                  >
                    <IconTile className="rounded-xl" size="sm">
                      <LayoutGrid aria-hidden="true" className="size-5" />
                    </IconTile>
                    <span className="min-w-0">
                      <Strong className="block group-hover:text-primary">{categories(key)}</Strong>
                      <Caption className="mt-1 block text-muted-foreground">{categories(`${key}-description`)}</Caption>
                      <Caption className="mt-2 block text-primary">{common("toolCount", { count })}</Caption>
                    </span>
                  </TextLink>
                );
              })}
            </div>
          </AppContainer>
        </section>
      </main>

      <CanopyFooter />
    </div>
  );
}

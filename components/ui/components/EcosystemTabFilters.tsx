"use client";
import { useLocale, useTranslations } from "next-intl";
import { localizeHref, type Locale } from "@/lib/i18n/config";
import { Caption, Strong } from "./typography.tsx";

import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FileText,
  Layers,
  LoaderCircle,
  Palette,
} from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../lib/utils.ts";

type ToolIcon = { kind: "svg"; svg: string } | { kind: "url"; url: string };
type ToolPreview = { href: string; icon: ToolIcon; name: string; toolId: string };
type CategoryPreview = { count: number; href: string; key?: string; label: string };
type CategoryGroupPreview = {
  count: number;
  href: string;
  key: string;
  label: string;
  subcategories: readonly CategoryPreview[];
};
type Ecosystem = {
  app?: string;
  categories: readonly CategoryPreview[];
  categoryGroups?: readonly CategoryGroupPreview[];
  count: number;
  href: string;
  id: string;
  label: string;
  navTier?: "primary" | "more";
  tools: readonly ToolPreview[];
};

const FALLBACK_GROUPS: readonly Ecosystem[] = [
  {
    categories: [],
    categoryGroups: [],
    count: 0,
    href: "/pdf",
    id: "pdf",
    label: "PDF",
    navTier: "primary",
    tools: [],
  },
  {
    categories: [],
    categoryGroups: [],
    count: 0,
    href: "/devtools",
    id: "developer",
    label: "Developer",
    navTier: "primary",
    tools: [],
  },
  {
    categories: [],
    categoryGroups: [],
    count: 0,
    href: "/media",
    id: "media",
    label: "Media",
    navTier: "primary",
    tools: [],
  },
  {
    categories: [],
    categoryGroups: [],
    count: 0,
    href: "/design",
    id: "design",
    label: "Design",
    navTier: "more",
    tools: [],
  },
  {
    categories: [],
    categoryGroups: [],
    count: 0,
    href: "/paperwork",
    id: "documents",
    label: "Documents",
    navTier: "more",
    tools: [],
  },
  {
    categories: [],
    categoryGroups: [],
    count: 0,
    href: "/downloaders",
    id: "downloaders",
    label: "Downloaders",
    navTier: "more",
    tools: [],
  },
];

const KNOWN_FAMILY_IDS = new Set(["pdf", "developer", "media", "design", "documents", "downloaders"]);

// Public navigation data only. Share concurrent menu loads without retaining
// failures or keeping catalog changes hidden for more than a minute.
const cachedGroups = new Map<string, { value: readonly Ecosystem[]; expiresAt: number }>();
const pendingGroups = new Map<string, Promise<readonly Ecosystem[]>>();

function loadEcosystemGroups(locale: string): Promise<readonly Ecosystem[]> {
  const cached = cachedGroups.get(locale);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.value);
  let pending = pendingGroups.get(locale);
  if (!pending) {
    pending = fetch(`/api/tools/ecosystem?locale=${encodeURIComponent(locale)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to load categories");
        return response.json() as Promise<{ groups: Ecosystem[] }>;
      })
      .then(({ groups }) => {
        cachedGroups.set(locale, { value: groups, expiresAt: Date.now() + 60_000 });
        return groups;
      })
      .finally(() => {
        pendingGroups.delete(locale);
      });
    pendingGroups.set(locale, pending);
  }
  return pending;
}

export function useEcosystemGroups(enabled = true) {
  const locale = useLocale();
  const t = useTranslations("Common");
  const [loaded, setLoaded] = useState<{ locale: string; groups: readonly Ecosystem[] }>({
    locale,
    groups: FALLBACK_GROUPS,
  });

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadEcosystemGroups(locale)
      .then((nextGroups) => {
        if (active) setLoaded({ locale, groups: nextGroups });
      })
      .catch(() => {
        if (active) setLoaded({ locale, groups: FALLBACK_GROUPS });
      });
    return () => {
      active = false;
    };
  }, [enabled, locale]);

  const groups = loaded.locale === locale ? loaded.groups : FALLBACK_GROUPS;
  return groups.map((group) => ({
    ...group,
    label: KNOWN_FAMILY_IDS.has(group.id) ? t(group.id) : group.label,
  }));
}

export function EcosystemTabFilters({
  currentHref,
  className,
  publicSiteUrl,
}: {
  currentHref?: string;
  className?: string;
  publicSiteUrl?: string;
}) {
  const t = useTranslations("Common");
  const locale = useLocale() as Locale;
  const siteHref = (path: string) =>
    publicSiteUrl ? new URL(localizeHref(path, locale), publicSiteUrl).href : localizeHref(path, locale);
  const [activeId, setActiveId] = useState<string | null>(null);
  const groups = useEcosystemGroups(activeId !== null).map((group) => ({
    ...group,
    href: siteHref(group.href),
    categories: group.categories.map((category) => ({ ...category, href: siteHref(category.href) })),
    categoryGroups: (group.categoryGroups ?? []).map((cg) => ({
      ...cg,
      href: siteHref(cg.href),
      subcategories: cg.subcategories.map((sub) => ({ ...sub, href: siteHref(sub.href) })),
    })),
    tools: group.tools.map((tool) => ({
      ...tool,
      href: publicSiteUrl ? new URL(tool.href, publicSiteUrl).href : tool.href,
    })),
  }));

  const primaryGroups = groups.filter((group, index) => (group.navTier ? group.navTier === "primary" : index < 3));
  const moreGroups = groups.filter((group, index) => (group.navTier ? group.navTier === "more" : index >= 3));

  return (
    <nav
      aria-label={t("toolSuites")}
      className={cn(
        "relative hidden h-[46px] shrink-0 items-center gap-0.5 rounded-full border border-border bg-card p-[5px] font-caption text-xs font-semibold navigation:flex",
        className,
      )}
    >
      <a
        className="rounded-full px-[13px] py-2.5 text-muted-foreground no-underline hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
        href={siteHref("/")}
      >
        {t("allTools")}
      </a>
      {primaryGroups.map((group) => (
        <span
          className="static xl:relative"
          key={group.id}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setActiveId(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setActiveId(null);
          }}
          onMouseEnter={() => setActiveId(group.id)}
          onMouseLeave={() => setActiveId(null)}
        >
          <a
            aria-expanded={activeId === group.id}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-[13px] py-2.5 text-muted-foreground no-underline transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
              activeId === group.id && "bg-accent text-accent-foreground",
            )}
            href={group.href}
            onFocus={() => setActiveId(group.id)}
          >
            {group.label}{" "}
            <ChevronDown
              aria-hidden="true"
              className={cn("size-3 transition-transform duration-150", activeId === group.id && "rotate-180")}
            />
          </a>
          {activeId === group.id ? <EcosystemMenu group={group} /> : null}
        </span>
      ))}
      {moreGroups.length > 0 ? (
        <span
          className="static xl:relative"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setActiveId(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setActiveId(null);
          }}
          onMouseEnter={() => setActiveId("__more__")}
          onMouseLeave={() => setActiveId(null)}
        >
          <button
            aria-expanded={activeId === "__more__"}
            aria-haspopup="menu"
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-[13px] py-2.5 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
              activeId === "__more__" && "bg-accent text-accent-foreground",
            )}
            onClick={() => setActiveId((prev) => (prev === "__more__" ? null : "__more__"))}
            onFocus={() => setActiveId("__more__")}
            type="button"
          >
            {t("more")}{" "}
            <ChevronDown
              aria-hidden="true"
              className={cn("size-3 transition-transform duration-150", activeId === "__more__" && "rotate-180")}
            />
          </button>
          {activeId === "__more__" ? <MoreFamiliesMenu groups={moreGroups} /> : null}
        </span>
      ) : null}
      <a
        aria-current={currentHref === "/blog" ? "page" : undefined}
        className="rounded-full px-[13px] py-2.5 text-muted-foreground no-underline hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:text-primary"
        href={siteHref("/blog")}
      >
        {t("blog")}
      </a>
    </nav>
  );
}

function SuiteBadgeIcon({ id }: { id: string }) {
  if (id === "design") return <Palette aria-hidden="true" className="size-4" />;
  if (id === "documents") return <FileText aria-hidden="true" className="size-4" />;
  return <Layers aria-hidden="true" className="size-4" />;
}

function MoreFamiliesMenu({ groups }: { groups: readonly Ecosystem[] }) {
  const t = useTranslations("Common");
  return (
    <div className="absolute top-full left-1/2 z-50 w-[560px] max-w-[calc(100vw-2rem)] -translate-x-1/2 pt-2 xl:right-0 xl:left-auto xl:translate-x-0 xl:pt-3.5">
      {/* Transparent top padding bridges pointer travel from trigger pill to menu panel. */}
      <div
        aria-label={t("moreSuites")}
        className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_20px_48px_rgb(17_18_20_/_12%),0_2px_8px_rgb(17_18_20_/_4%)]"
        role="region"
      >
        <div className="grid divide-y divide-border/70 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          {groups.map((group) => {
            const hasCategories = group.categories.length > 0;
            return (
              <div className="flex flex-col" key={group.id}>
                <div className="flex flex-1 flex-col p-4 pb-3">
                  <a
                    className="group/header flex items-center gap-2.5 pb-3 no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    href={group.href}
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-primary transition-colors group-hover/header:bg-primary group-hover/header:text-primary-foreground">
                      <SuiteBadgeIcon id={group.id} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground transition-colors group-hover/header:text-primary">
                          {group.label}
                        </span>
                        <span className="ml-auto shrink-0 rounded-full bg-muted px-2 py-0.5 font-caption text-overline font-medium text-muted-foreground tabular-nums">
                          {t("toolCount", { count: group.count })}
                        </span>
                      </div>
                      <Caption className="mt-0.5 block truncate text-muted-foreground">
                        {t(hasCategories ? "chooseCategory" : "createPaperwork")}
                      </Caption>
                    </div>
                  </a>

                  {hasCategories ? (
                    <div className="flex flex-1 flex-col">
                      <div className="space-y-0.5">
                        {group.categories.map((category) => (
                          <a
                            className="group/category flex min-h-8 items-center gap-2 rounded-lg px-2 py-1 font-normal no-underline outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
                            href={category.href}
                            key={category.label}
                          >
                            <Caption className="truncate font-medium text-foreground/85 group-hover/category:text-accent-foreground">
                              {category.label}
                            </Caption>
                            <span className="ml-auto rounded-md bg-muted/80 px-1.5 py-0.5 font-caption text-overline font-medium text-muted-foreground tabular-nums transition-colors group-hover/category:bg-background/80 group-hover/category:text-accent-foreground">
                              {category.count}
                            </span>
                            <ChevronRight
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover/category:translate-x-0.5 group-hover/category:text-accent-foreground"
                            />
                          </a>
                        ))}
                      </div>
                      {group.tools.length > 0 ? (
                        <div className="mt-2.5 space-y-0.5 border-t border-border/60 pt-2.5">
                          {group.tools.slice(0, 2).map((tool) => (
                            <a
                              className="group/preview flex min-h-9 min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 font-normal no-underline outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
                              href={tool.href}
                              key={tool.toolId}
                            >
                              <PreviewIcon icon={tool.icon} />
                              <Caption className="min-w-0 flex-1 truncate font-medium text-foreground/85 group-hover/preview:text-accent-foreground">
                                {tool.name}
                              </Caption>
                              <ChevronRight
                                aria-hidden="true"
                                className="size-3.5 shrink-0 text-muted-foreground/60 opacity-0 transition-all group-hover/preview:translate-x-0.5 group-hover/preview:text-accent-foreground group-hover/preview:opacity-100"
                              />
                            </a>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : group.tools.length > 0 ? (
                    <div className="space-y-0.5">
                      {group.tools.slice(0, 5).map((tool) => (
                        <a
                          className="group/preview flex min-h-9 min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 font-normal no-underline outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
                          href={tool.href}
                          key={tool.toolId}
                        >
                          <PreviewIcon icon={tool.icon} />
                          <Caption className="min-w-0 flex-1 truncate font-medium text-foreground/85 group-hover/preview:text-accent-foreground">
                            {tool.name}
                          </Caption>
                          <ChevronRight
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground/60 opacity-0 transition-all group-hover/preview:translate-x-0.5 group-hover/preview:text-accent-foreground group-hover/preview:opacity-100"
                          />
                        </a>
                      ))}
                    </div>
                  ) : (
                    <div className="flex min-h-24 items-center justify-center gap-2 text-xs text-muted-foreground">
                      <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> {t("loadingTools")}
                    </div>
                  )}
                </div>

                <div className="border-t border-border/60 bg-muted/25 px-4 py-2.5">
                  <a
                    className="group/all inline-flex items-center gap-1.5 font-caption text-caption font-semibold text-primary no-underline transition-colors hover:text-primary/80"
                    href={group.href}
                  >
                    {t("viewAllTools", { count: group.count })}
                    <ArrowRight
                      aria-hidden="true"
                      className="size-3.5 transition-transform group-hover/all:translate-x-0.5"
                    />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function EcosystemMenu({ group }: { group: Ecosystem }) {
  const t = useTranslations("Common");
  const categoryGroups = group.categoryGroups ?? [];
  const showsGrouped = group.id !== "documents" && categoryGroups.length > 1;
  const showsCategories = group.id !== "documents" && group.categories.length > 0;

  return (
    <div
      className={cn(
        "absolute top-full left-1/2 z-50 max-w-[calc(100vw-2rem)] -translate-x-1/2 pt-2 xl:left-0 xl:translate-x-0 xl:pt-3.5",
        showsGrouped ? "w-[460px]" : "w-[390px]",
      )}
    >
      {/* The transparent top padding connects the trigger and panel for pointer movement. */}
      <div
        aria-label={t("groupTools", { group: group.label })}
        className="overflow-hidden rounded-xl border border-border bg-card p-3 shadow-[0_16px_40px_rgb(17_18_20_/_14%)]"
        role="region"
      >
        <div className="flex items-start justify-between pb-2">
          <div>
            <Strong className="block text-foreground">{t("groupTools", { group: group.label })}</Strong>
            <Caption className="mt-0.5 block text-muted-foreground">
              {t(showsCategories ? "chooseCategory" : "createPaperwork")}
            </Caption>
          </div>
          <span className="rounded-full bg-muted px-2 py-1 font-caption text-overline font-normal text-muted-foreground">
            {t("toolCount", { count: group.count })}
          </span>
        </div>
        {showsGrouped ? (
          <GroupedCategoryList groups={categoryGroups} />
        ) : showsCategories ? (
          <CategoryList categories={group.categories} />
        ) : group.tools.length ? (
          <ToolPreviewList tools={group.tools} />
        ) : (
          <div className="flex min-h-20 items-center justify-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> {t("loadingTools")}
          </div>
        )}
        <a
          className="mt-2 flex items-center gap-1.5 font-caption text-caption font-semibold text-primary no-underline hover:underline"
          href={group.href}
        >
          {t("viewAllTools", { count: group.count })} <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </a>
      </div>
    </div>
  );
}

function GroupedCategoryList({ groups }: { groups: readonly CategoryGroupPreview[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
      {groups.map((cg) => (
        <div className="space-y-0.5" key={cg.key}>
          <a
            className="block px-1 py-0.5 font-caption text-[10px] font-semibold tracking-wider uppercase text-primary/90 no-underline hover:underline"
            href={cg.href}
          >
            {cg.label}
          </a>
          {cg.subcategories.map((category) => (
            <a
              className="group/category flex min-h-7 items-center gap-1.5 rounded-md px-1 py-0.5 font-normal no-underline outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
              href={category.href}
              key={category.label}
            >
              <Caption className="truncate text-muted-foreground group-hover/category:text-accent-foreground group-focus-visible/category:text-accent-foreground">
                {category.label}
              </Caption>
              <span className="ml-auto text-overline text-muted-foreground group-hover/category:text-accent-foreground group-focus-visible/category:text-accent-foreground">
                {category.count}
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground group-hover/category:text-accent-foreground group-focus-visible/category:text-accent-foreground"
              />
            </a>
          ))}
        </div>
      ))}
    </div>
  );
}

function ToolPreviewList({ tools }: { tools: readonly ToolPreview[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1">
      {tools.map((tool) => (
        <a
          className="group/preview flex min-h-9 min-w-0 items-center gap-2 rounded-md px-1.5 py-1 no-underline outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
          href={tool.href}
          key={tool.toolId}
        >
          <PreviewIcon icon={tool.icon} />
          <Caption className="min-w-0 break-words text-foreground group-hover/preview:text-accent-foreground group-focus-visible/preview:text-accent-foreground">
            {tool.name}
          </Caption>
        </a>
      ))}
    </div>
  );
}

function CategoryList({ categories }: { categories: readonly CategoryPreview[] }) {
  const midpoint = Math.ceil(categories.length / 2);
  return (
    <div className="grid grid-cols-2 gap-x-3">
      {[categories.slice(0, midpoint), categories.slice(midpoint)].map((column, index) => (
        <div className="space-y-0.5" key={index}>
          {column.map((category) => (
            <a
              className="group/category flex min-h-7 items-center gap-1.5 rounded-md px-1 py-0.5 font-normal no-underline outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
              href={category.href}
              key={category.label}
            >
              <Caption className="truncate text-muted-foreground group-hover/category:text-accent-foreground group-focus-visible/category:text-accent-foreground">
                {category.label}
              </Caption>
              <span className="ml-auto text-overline text-muted-foreground group-hover/category:text-accent-foreground group-focus-visible/category:text-accent-foreground">
                {category.count}
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground group-hover/category:text-accent-foreground group-focus-visible/category:text-accent-foreground"
              />
            </a>
          ))}
        </div>
      ))}
    </div>
  );
}

export function PreviewIcon({ icon }: { icon: ToolIcon }) {
  return (
    <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-sm bg-accent">
      {icon.kind === "url" ? (
        <img
          alt=""
          aria-hidden="true"
          className="size-full object-cover"
          crossOrigin="anonymous"
          decoding="async"
          height={24}
          loading="lazy"
          src={icon.url}
          width={24}
        />
      ) : (
        <span className="size-full" dangerouslySetInnerHTML={{ __html: icon.svg }} />
      )}
    </span>
  );
}

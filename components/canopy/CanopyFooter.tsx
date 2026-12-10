import { ProductFooter, SmartToolsLogoMark } from "@/components/ui/index.tsx";
import { useLocale, useTranslations } from "next-intl";
import { localizeHref, type Locale } from "@/lib/i18n/config";

/**
 * Suite and company navigation only — no tool is named here.
 *
 * The footer renders inside client trees (`components/UniversalWorkbench.tsx`,
 * `app/paperwork/components/App.tsx`), so it cannot await the DB-backed
 * `getTools`. A "Popular tools" column therefore has to arrive as data, and
 * `FEATURED_TOOL_IDS` (`lib/tool-framework/categories.ts`) is where that data
 * lands. It is deliberately empty today, so the column simply does not render
 * — the same treatment the devtools catalogue page gives its featured section.
 */
export function CanopyFooter({ publicOrigin }: { publicOrigin?: string } = {}) {
  const t = useTranslations("Common");
  const footer = useTranslations("Footer");
  const catalog = useTranslations("Catalog");
  const about = useTranslations("About");
  const terms = useTranslations("Terms");
  const locale = useLocale() as Locale;
  const footerColumns: {
    title: string;
    links: { href: string; label: string; rel?: string }[];
  }[] = [
    {
      title: t("toolSuites"),
      links: [
        { href: "/", label: t("allTools") },
        { href: "/paperwork", label: t("documents") },
        { href: "/devtools", label: t("developer") },
        { href: "/media", label: t("media") },
      ],
    },
    {
      title: t("company"),
      links: [
        { href: "/blog", label: t("blog") },
        { href: "/paperwork/about", label: about("eyebrow") },
        { href: "/contact", label: t("contact") },
      ],
    },
    {
      title: footer("legal"),
      links: [
        { href: "/privacy", label: t("privacy") },
        { href: "/paperwork/terms", label: terms("eyebrow") },
        { href: "/auth", label: t("signIn"), rel: "nofollow" },
      ],
    },
  ];
  const columns = footerColumns.map((column) => ({
    ...column,
    links: column.links.map((link) => ({
      ...link,
      href:
        publicOrigin && link.href !== "/auth"
          ? new URL(localizeHref(link.href, locale), publicOrigin).href
          : localizeHref(link.href, locale),
    })),
  }));
  return (
    <ProductFooter
      badge={
        <span className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-on-ink-muted ring-1 ring-white/10">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-[#12A150]" />
          {catalog("mediaPrivacy")}
        </span>
      }
      brand="SmartTools"
      brandMark={<SmartToolsLogoMark aria-hidden="true" mode="dark" />}
      columns={columns}
      copyright={footer("copyright", { year: new Date().getFullYear() })}
      description={footer("description")}
      meta={t("tagline")}
    />
  );
}

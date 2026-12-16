import { Display, H2, Muted, Overline } from "@/components/ui/index.tsx";
import type { Metadata, ResolvingMetadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { defaultLocale, isLocale, localizeHref, localizedAlternates } from "@/lib/i18n/config";
import { AnalyticsPreferences } from "@/components/analytics/Analytics";
import PublicInfoChrome from "@/components/canopy/PublicInfoChrome";
import { JsonLd } from "@/components/seo/JsonLd";
import { infoPageStructuredData } from "@/lib/seo/structuredData";

export const revalidate = 3600;

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const [t, requestedLocale, inherited] = await Promise.all([getTranslations("Privacy"), getLocale(), parent]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  const title = t("metadataTitle");
  const description = t("metadataDescription");
  return {
    title,
    description,
    alternates: localizedAlternates("/privacy", locale),
    openGraph: {
      title,
      description,
      type: "website",
      url: localizeHref("/privacy", locale),
      siteName: "SmartTools",
      images: inherited.openGraph?.images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

const sections = ["information", "limits", "cookies", "rights"] as const;

export default async function PrivacyPage() {
  const [t, requestedLocale] = await Promise.all([getTranslations("Privacy"), getLocale()]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;

  return (
    <PublicInfoChrome>
      <JsonLd
        data={infoPageStructuredData({
          type: "WebPage",
          name: t("metadataTitle"),
          description: t("metadataDescription"),
          href: localizeHref("/privacy", locale),
          locale,
          breadcrumbs: [{ name: "SmartTools", href: localizeHref("/", locale) }, { name: t("heading") }],
        })}
      />
      <article className="mx-auto w-full max-w-[760px] px-6 py-16 lg:py-[72px]">
        <header>
          <Overline className="block text-primary">
            <time dateTime="2026-09">{t("updated")}</time>
          </Overline>
          <Display className="mt-2">{t("heading")}</Display>
          <Muted className="mt-3 text-muted-foreground">{t("description")}</Muted>
        </header>
        <div className="mt-8 flex flex-col gap-8">
          <AnalyticsPreferences />
          {sections.map((section) => (
            <section className="flex flex-col gap-2" key={section}>
              <H2>{t(`${section}Title`)}</H2>
              <Muted className="text-muted-foreground">{t(`${section}Body`)}</Muted>
            </section>
          ))}
        </div>
      </article>
    </PublicInfoChrome>
  );
}

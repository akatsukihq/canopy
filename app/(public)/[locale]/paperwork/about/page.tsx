import { H2, Muted } from "@/components/ui/index.tsx";
import type { Metadata, ResolvingMetadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { defaultLocale, isLocale, localizeHref, localizedAlternates } from "@/lib/i18n/config";
import InformationPage from "@/app/paperwork/components/InformationPage";
import { JsonLd } from "@/components/seo/JsonLd";
import { infoPageStructuredData } from "@/lib/seo/structuredData";

export const revalidate = 3600;

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const [t, requestedLocale, inherited] = await Promise.all([getTranslations("About"), getLocale(), parent]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  const rawTitle = t("metadataTitle");
  const title = rawTitle.includes("SmartTools") ? rawTitle : `${rawTitle} | SmartTools`;
  const description = t("metadataDescription");
  return {
    title: { absolute: title },
    description,
    alternates: localizedAlternates("/paperwork/about", locale),
    openGraph: {
      title,
      description,
      type: "website",
      url: localizeHref("/paperwork/about", locale),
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

const sections = ["focus", "priorities"] as const;

export default async function AboutPage() {
  const [t, common, requestedLocale] = await Promise.all([
    getTranslations("About"),
    getTranslations("Common"),
    getLocale(),
  ]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  return (
    <>
      <JsonLd
        data={infoPageStructuredData({
          type: "AboutPage",
          name: t("metadataTitle"),
          description: t("metadataDescription"),
          href: localizeHref("/paperwork/about", locale),
          locale,
          breadcrumbs: [
            { name: "SmartTools", href: localizeHref("/", locale) },
            { name: common("documents"), href: localizeHref("/paperwork", locale) },
            { name: t("eyebrow") },
          ],
        })}
      />
      <InformationPage description={t("description")} eyebrow={t("eyebrow")} title={t("heading")}>
        {sections.map((section) => (
          <section className="space-y-2" key={section}>
            <H2>{t(`${section}Title`)}</H2>
            <Muted className="text-muted-foreground">{t(`${section}Body`)}</Muted>
          </section>
        ))}
      </InformationPage>
    </>
  );
}

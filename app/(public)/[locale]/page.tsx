import { getLocale, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import type { Metadata, ResolvingMetadata } from "next";
import { localizeHref, localizedAlternates, type Locale } from "@/lib/i18n/config";
import { JsonLd } from "@/components/seo/JsonLd";
import { siteStructuredData } from "@/lib/seo/structuredData";
import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import { getOptionalSession } from "@/lib/auth/session.ts";
import { getMatchableTools } from "@/lib/tool-framework/catalog";
import { AccountNavigation, ProductHeader, Toaster } from "@/components/ui/index.tsx";
import { InteractiveHomepage } from "./components/InteractiveHomepage";

// A page-level `openGraph` replaces the inherited one, so carry the segment's image forward.
export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const [t, locale, inherited] = await Promise.all([getTranslations("Home"), getLocale(), parent]);
  const title = t("metadataTitle");
  const description = t("metadataDescription");
  const url = localizeHref("/", locale as Locale);
  return {
    title,
    description,
    alternates: localizedAlternates("/", locale as Locale),
    openGraph: {
      title,
      description,
      type: "website",
      url,
      siteName: "SmartTools",
      images: inherited.openGraph?.images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: inherited.twitter?.images,
    },
  };
}

export default async function HomePage() {
  const [t, rawLocale] = await Promise.all([getTranslations("Home"), getLocale()]);
  const locale = rawLocale as Locale;
  const [session, catalog] = await Promise.all([
    getOptionalSession(await headers()),
    getMatchableTools(locale).then(
      (tools) => ({ tools, unavailable: false }),
      () => ({ tools: [], unavailable: true }),
    ),
  ]);

  const suiteCopy = {
    eyebrow: t("chooseSuite"),
    heading: t("capabilitiesTitle"),
    documentsCategory: t("documentsCategory"),
    documentsDescription: t("documentsDescription"),
    developerCategory: t("developerCategory"),
    developerDescription: t("developerDescription"),
    mediaCategory: t("mediaCategory"),
    mediaDescription: t("mediaDescription"),
    hrefs: {
      paperwork: localizeHref("/paperwork", locale),
      devtools: localizeHref("/devtools", locale),
      media: localizeHref("/media", locale),
      pdf: localizeHref("/pdf", locale),
      design: localizeHref("/design", locale),
    },
  };

  return (
    <div className="platform-shell min-h-screen bg-background text-foreground">
      <ProductHeader
        account={{ returnTo: "/", user: session?.user ?? null }}
        actions={<AccountNavigation returnTo="/" user={session?.user ?? null} />}
        className="platform-header sticky top-0 z-50"
        href={localizeHref("/", locale)}
        name="SmartTools"
      />

      <main>
        <JsonLd data={siteStructuredData({ description: t("metadataDescription"), locale })} />
        <InteractiveHomepage
          locale={locale}
          suiteCopy={suiteCopy}
          tools={catalog.tools}
          unavailable={catalog.unavailable}
        />
      </main>

      <CanopyFooter />
      <Toaster />
    </div>
  );
}

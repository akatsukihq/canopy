import { getLocale, getTranslations } from "next-intl/server";
import { isLocale, defaultLocale, localizeHref, localizedAlternates } from "@/lib/i18n/config";
import { JsonLd } from "@/components/seo/JsonLd";
import { suiteStructuredData } from "@/lib/seo/structuredData";
import type { Metadata, ResolvingMetadata } from "next";
import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import { getOptionalSession } from "@/lib/auth/session.ts";
import { definitionKeyOf, getPublicToolListings } from "@/lib/tool-framework/catalog";
import {
  AccountNavigation,
  Card,
  CatalogCard,
  H2,
  Muted,
  Overline,
  PageHero,
  ProductHeader,
  StatusBadge,
  TextLink,
} from "@/components/ui/index.tsx";
import {
  ClipboardCheck,
  ClipboardList,
  Compass,
  DollarSign,
  FileText,
  ReceiptText,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { headers } from "next/headers";

const TOOL_ICONS: Record<string, LucideIcon> = {
  "invoice-generator": FileText,
  "receipt-generator": ReceiptText,
  "expense-report": ClipboardCheck,
  "mileage-log": Compass,
  "quarterly-tax-estimator": DollarSign,
  "w9-request": ClipboardList,
  "1099-nec-tracker": Sparkles,
};

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const [requestedLocale, t, inherited] = await Promise.all([
    getLocale(),
    getTranslations("CatalogPage"),
    parent,
  ]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  const title = `${t("paperworkMetadataTitle")} | SmartTools`;
  const description = t("paperworkMetadataDescription");
  const url = localizeHref("/paperwork", locale);
  return {
    title: { absolute: title },
    description,
    alternates: localizedAlternates("/paperwork", locale),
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
    },
  };
}

export default async function HomePage() {
  const [requestedLocale, t, common, about, terms] = await Promise.all([
    getLocale(),
    getTranslations("CatalogPage"),
    getTranslations("Common"),
    getTranslations("About"),
    getTranslations("Terms"),
  ]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;
  const requestHeaders = await headers();
  const [tools, session] = await Promise.all([
    getPublicToolListings(locale, "paperwork"),
    getOptionalSession(requestHeaders),
  ]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <ProductHeader
        account={{ returnTo: "/paperwork", user: session?.user ?? null }}
        actions={<AccountNavigation returnTo="/paperwork" user={session?.user ?? null} />}
        href={localizeHref("/paperwork", locale)}
        name="Paperwork"
      />
      <main>
        <JsonLd
          data={suiteStructuredData({
            suite: "paperwork",
            name: common("documents"),
            description: t("paperworkDescription"),
            locale,
            tools: tools.map((tool) => ({ name: tool.name, href: tool.href })),
          })}
        />
        <PageHero
          compact
          description={t("paperworkDescription")}
          eyebrow={t("paperworkEyebrow")}
          title={t("paperworkTitle")}
        />

        <section aria-labelledby="paperwork-tools-title" className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
          <H2 className="mb-4" id="paperwork-tools-title">
            {common("allTools")}
          </H2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((tool) => {
              const Icon = TOOL_ICONS[definitionKeyOf(tool.toolId) ?? ""] ?? FileText;

              return (
                <CatalogCard
                  action={<>{t("openTool")} →</>}
                  description={tool.description}
                  href={tool.href}
                  icon={<Icon aria-hidden="true" className="size-5" />}
                  key={tool.toolId}
                  status={<StatusBadge variant="success">{t("available")}</StatusBadge>}
                  title={tool.name}
                />
              );
            })}
          </div>
        </section>

        <section
          aria-labelledby="paperwork-overview-title"
          className="mx-auto max-w-7xl border-t border-border px-4 py-12 sm:px-6 lg:px-8"
        >
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="gap-3 p-6 shadow-none">
              <Overline className="block text-primary">{about("eyebrow")}</Overline>
              <H2 id="paperwork-overview-title">{about("focusTitle")}</H2>
              <Muted className="text-muted-foreground">{about("focusBody")}</Muted>
              <div className="pt-1">
                <TextLink href={localizeHref("/paperwork/about", locale)}>{about("heading")} →</TextLink>
              </div>
            </Card>
            <Card className="gap-3 p-6 shadow-none">
              <Overline className="block text-primary">{terms("eyebrow")}</Overline>
              <H2>{terms("adviceTitle")}</H2>
              <Muted className="text-muted-foreground">{terms("adviceBody")}</Muted>
              <div className="pt-1">
                <TextLink href={localizeHref("/paperwork/terms", locale)}>{terms("heading")} →</TextLink>
              </div>
            </Card>
          </div>
        </section>
      </main>
      <CanopyFooter />
    </div>
  );
}

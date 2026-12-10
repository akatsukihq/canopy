import type { Metadata, ResolvingMetadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import ToolPage from "@/components/ToolPage";
import { JsonLd } from "@/components/seo/JsonLd";
import { getOptionalSession } from "@/lib/auth/session.ts";
import { defaultLocale, isLocale } from "@/lib/i18n/config";
import { getCommonMessages } from "@/lib/i18n/messages";
import { toolStructuredData } from "@/lib/seo/structuredData";
import { relatedTools, resolveToolPage } from "@/lib/tool-framework/catalog";
import { toolFaviconHref } from "@/lib/tool-framework/icons";
import { loadRuntimeLimits } from "@/lib/tool-framework/systemLimits";
import { toolMessageTree } from "@/lib/tool-framework/translations";
import { SAVE_SLUG_PATTERN } from "@/lib/tool-saves/constants";
import { getToolSaveBySlug } from "@/lib/tool-saves/repository";
import { resolveSaveActor } from "@/lib/tool-saves/session";

export const dynamic = "force-dynamic";

type PageParams = Promise<{ slug: string; saveSlug: string; locale: string }>;

export async function generateMetadata(
  { params }: { params: PageParams },
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { slug, saveSlug, locale = defaultLocale } = await params;
  if (!isLocale(locale) || !SAVE_SLUG_PATTERN.test(saveSlug)) {
    return { title: "Saved item not found", robots: { index: false, follow: false } };
  }
  const tool = await resolveToolPage("devtools", slug, locale);
  if (!tool) {
    return { title: "Tool not found", robots: { index: false, follow: false } };
  }
  let actor;
  try {
    actor = await resolveSaveActor(await headers());
  } catch {
    return { title: "Saved item not found", robots: { index: false, follow: false } };
  }
  const save = await getToolSaveBySlug(saveSlug, actor, { toolId: tool.toolId, touch: false });
  if (!save) {
    return { title: "Saved item not found", robots: { index: false, follow: false } };
  }

  const indexable = save.visibility === "public" && !save.isAnonymous;
  const pageTitle = save.visibility === "private" ? tool.seoTitle : `${save.title} — ${tool.name}`;
  const pageDescription = save.visibility === "private" ? tool.seoDescription : save.description || tool.seoDescription;
  const parentMeta = await parent;

  return {
    title: pageTitle,
    description: pageDescription,
    icons: { icon: toolFaviconHref(tool.icon) },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph:
      save.visibility === "private"
        ? undefined
        : {
            title: `${pageTitle} | SmartTools`,
            description: pageDescription,
            type: "website",
            siteName: "SmartTools",
            images: parentMeta.openGraph?.images,
          },
  };
}

export default async function DevtoolsSavedToolPage({ params }: { params: PageParams }) {
  const { slug, saveSlug, locale } = await params;
  if (!isLocale(locale) || !SAVE_SLUG_PATTERN.test(saveSlug)) notFound();

  const tool = await resolveToolPage("devtools", slug, locale);
  if (!tool) notFound();

  const requestHeaders = await headers();
  let actor;
  try {
    actor = await resolveSaveActor(requestHeaders);
  } catch {
    notFound();
  }

  const save = await getToolSaveBySlug(saveSlug, actor, { toolId: tool.toolId, touch: true });
  if (!save) notFound();

  const [catalog, related, session, limits] = await Promise.all([
    getTranslations({ locale, namespace: "Catalog" }),
    relatedTools(tool.toolId, locale),
    getOptionalSession(requestHeaders),
    loadRuntimeLimits(),
  ]);

  return (
    <>
      <JsonLd
        data={toolStructuredData({
          suite: "devtools",
          suiteName: catalog("developerOverline"),
          name: tool.name,
          description: tool.seoDescription,
          href: tool.href,
          locale,
        })}
      />
      <NextIntlClientProvider
        locale={locale}
        messages={{ ...getCommonMessages(locale), Tool: toolMessageTree(tool.messages) }}
      >
        <ToolPage
          availableLocales={tool.availableLocales}
          account={{
            returnTo: `${tool.href}/${save.slug}`,
            user: session?.user ?? null,
          }}
          category={getCommonMessages(locale).Categories[tool.category]}
          definitionKey={tool.definitionKey}
          description={tool.description}
          icon={tool.icon}
          initialSave={save}
          limits={limits}
          relatedTools={related.map((candidate) => ({
            href: candidate.href,
            label: candidate.name,
          }))}
          spec={tool.spec}
          title={tool.name}
          toolSlug={slug}
        />
      </NextIntlClientProvider>
    </>
  );
}

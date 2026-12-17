import { getPublishedTemplates } from "@/lib/admin/index.ts";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import { isLocale, localizedAlternatesFor, type Locale } from "@/lib/i18n/config";
import { getCommonMessages } from "@/lib/i18n/messages";
import { formatToolMessage, toolMessageTree } from "@/lib/tool-framework/translations";
import type { DocumentType } from "@/lib/invoice-templates/index.ts";
import type { Metadata, ResolvingMetadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import App from "@/app/paperwork/components/App";
import { getPaperworkTools } from "@/lib/tool-framework/catalog";
import { JsonLd } from "@/components/seo/JsonLd";
import { toolStructuredData } from "@/lib/seo/structuredData";

export function generateStaticParams() {
  return [];
}
export const revalidate = 3600;

const DOCUMENT_TYPE_BY_COMPONENT_KEY: Record<string, DocumentType | null> = {
  "invoice-generator": "invoice",
  "receipt-generator": "receipt",
  "expense-report": "expense-report",
  "mileage-log": "mileage-log",
  "quarterly-tax-estimator": "quarterly-tax-estimator",
  "w9-request": "w9-request",
  "1099-nec-tracker": "1099-nec-tracker",
  "resume-builder": null,
};

const getPaperworkTool = cache(async (slug: string, locale: Locale) =>
  (await getPaperworkTools(locale)).find((tool) => tool.slug === slug && tool.locale === locale),
);

type PaperworkTool = NonNullable<Awaited<ReturnType<typeof getPaperworkTool>>>;

const DEFAULT_ENGLISH_SEARCH_COPY: Record<string, { title: string; description: string }> = {
  "invoice-generator": {
    title: "Free Invoice Generator — Printable PDF Tool",
    description:
      "Create professional printable invoices with reusable business details, line-item tax and discount totals, clean themes, and instant PDF export locally.",
  },
  "receipt-generator": {
    title: "Free Receipt Generator — Printable Payment",
    description:
      "Generate clean, itemized payment receipts for clients and completed invoices with custom business details, tax totals, and instant printable PDF export.",
  },
  "expense-report": {
    title: "Expense Report Generator — Free Printable",
    description:
      "Organize itemized business expenses by category, calculate reimbursement totals automatically, and print clean expense reports directly in your browser.",
  },
  "mileage-log": {
    title: "Mileage Log Tracker — Free Tax Deductions",
    description:
      "Record business trips, calculate deductible mileage totals with current standard rates, and export clean audit-ready mileage logs locally in your browser.",
  },
  "quarterly-tax-estimator": {
    title: "Quarterly Tax Estimator — US Self-Employed",
    description:
      "Estimate federal US quarterly self-employment and income tax payments for freelancers and contractors with clear deduction breakdowns and zero signup.",
  },
  "w9-request": {
    title: "W-9 Request Template — Free Contractor Tool",
    description:
      "Prepare clear contractor W-9 request letters and track tax-form collection checklists for US vendors and freelancers with zero account or upload needed.",
  },
  "1099-nec-tracker": {
    title: "1099-NEC Contractor Payment Tracker — Free",
    description:
      "Track independent contractor payouts all year, monitor US 1099-NEC reporting thresholds automatically, and export clean year-end summaries privately.",
  },
  "resume-builder": {
    title: "Free ATS Resume Builder — PDF & JD Matcher",
    description:
      "Build ATS-friendly single-column resumes with live structure checks, offline job-description keyword matching, PDF import, and selectable-text PDF export.",
  },
};

/** Search copy written for the tool, falling back to descriptive English SEO copy or short UI copy. */
function searchCopy(tool: PaperworkTool, locale: Locale) {
  const { seoTitle, seoDescription } = tool.messages;
  const fallback = locale === "en" ? DEFAULT_ENGLISH_SEARCH_COPY[tool.componentKey] : undefined;
  return {
    title: seoTitle ? formatToolMessage(locale, seoTitle) : (fallback?.title ?? tool.name),
    description: seoDescription
      ? formatToolMessage(locale, seoDescription)
      : (fallback?.description ?? tool.description),
  };
}

export async function generateMetadata(
  {
    params,
  }: {
    params: Promise<{ slug: string; locale: string }>;
  },
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { slug, locale } = await params;
  if (!isLocale(locale)) notFound();
  const tool = await getPaperworkTool(slug, locale);

  if (!tool || !(tool.componentKey in DOCUMENT_TYPE_BY_COMPONENT_KEY)) notFound();
  const { title, description } = searchCopy(tool, locale);
  const resolvedParent = await parent;
  const parentImages = resolvedParent.openGraph?.images?.length
    ? resolvedParent.openGraph.images
    : resolvedParent.twitter?.images;

  return {
    title,
    description,
    keywords: tool.keywords ? [...tool.keywords] : undefined,
    // A page-level `openGraph` replaces the inherited one, so carry the segment's image forward.
    openGraph: {
      title: `${title} | SmartTools`,
      description,
      type: "website",
      url: tool.href,
      siteName: "SmartTools",
      images: resolvedParent.openGraph?.images,
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | SmartTools`,
      description,
      images: parentImages?.length ? parentImages : undefined,
    },
    alternates: localizedAlternatesFor(tool.href, locale, tool.availableLocales),
  };
}

export default async function ToolPage({ params }: { params: Promise<{ slug: string; locale: string }> }) {
  const { slug, locale } = await params;
  if (!isLocale(locale)) notFound();
  const [tool, tools, common] = await Promise.all([
    getPaperworkTool(slug, locale),
    getPaperworkTools(locale),
    getTranslations("Common"),
  ]);

  if (!tool || !(tool.componentKey in DOCUMENT_TYPE_BY_COMPONENT_KEY)) notFound();
  const documentType = DOCUMENT_TYPE_BY_COMPONENT_KEY[tool.componentKey];
  const templates = documentType ? await getPublishedTemplates(documentType) : [];
  const navTools = tools.map((candidate) => ({
    id: candidate.id,
    componentKey: candidate.componentKey,
    slug: candidate.slug,
    name: candidate.name,
    description: candidate.description,
    href: candidate.href,
  }));

  return (
    <>
      <JsonLd
        data={toolStructuredData({
          suite: "paperwork",
          suiteName: common("documents"),
          name: tool.name,
          description: searchCopy(tool, locale).description,
          href: tool.href,
          locale,
          updatedAt: tool.updatedAt,
        })}
      />
      <NextIntlClientProvider
        locale={locale}
        messages={{ ...getCommonMessages(locale), Tool: toolMessageTree(tool.messages) }}
      >
        <App
          availableLocales={tool.availableLocales}
          account={{
            returnTo: tool.href,
          }}
          componentKey={tool.componentKey}
          templates={templates}
          tools={navTools}
        />
      </NextIntlClientProvider>
    </>
  );
}

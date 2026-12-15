import { getOptionalSession } from "@/lib/auth/session.ts";
import { getPublishedTemplates } from "@/lib/admin/index.ts";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import { isLocale, localizedAlternatesFor, type Locale } from "@/lib/i18n/config";
import { getCommonMessages } from "@/lib/i18n/messages";
import { formatToolMessage, toolMessageTree } from "@/lib/tool-framework/translations";
import type { DocumentType } from "@/lib/invoice-templates/index.ts";
import type { Metadata, ResolvingMetadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import App from "@/app/paperwork/components/App";
import { getPaperworkTools } from "@/lib/tool-framework/catalog";
import { JsonLd } from "@/components/seo/JsonLd";
import { toolStructuredData } from "@/lib/seo/structuredData";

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
    title: "Free Online Invoice Generator (PDF Export)",
    description:
      "Create itemized client invoices with tax, discounts, payment terms, and instant PDF download in your browser. No account or accounting setup required.",
  },
  "receipt-generator": {
    title: "Free Online Payment Receipt Generator",
    description:
      "Generate clean payment receipts with line items, payment methods, reference numbers, and ready-to-share PDF exports directly in your browser.",
  },
  "expense-report": {
    title: "Free Expense Report Generator (PDF & CSV)",
    description:
      "Organize reimbursable business expenses by category, date, and totals, then export clean PDF or CSV reports in your browser without sign-up.",
  },
  "mileage-log": {
    title: "Free Business Mileage Log & Deduction Tracker",
    description:
      "Record business trips, odometer readings, and standard mileage rates to calculate reimbursement totals and export IRS-ready PDF or CSV logs.",
  },
  "quarterly-tax-estimator": {
    title: "Free Quarterly Estimated Tax Calculator (US)",
    description:
      "Estimate federal quarterly self-employment and income tax payments for freelancers and sole proprietors with clear schedules. For planning only.",
  },
  "w9-request": {
    title: "Free W-9 Form Request & Preparation Tool",
    description:
      "Prepare contractor W-9 taxpayer details, business classification, and printable PDF records in your browser with clear verification checklists.",
  },
  "1099-nec-tracker": {
    title: "Free 1099-NEC Contractor Payment Tracker",
    description:
      "Track nonemployee compensation by vendor, monitor the annual reporting threshold, and export clean year-end 1099-NEC summaries in your browser.",
  },
  "resume-builder": {
    title: "Free ATS Resume & CV Builder (Selectable PDF Export)",
    description:
      "Create ATS-friendly single-column resumes with live structural checks, offline job-description keyword matching, local PDF import, and free watermark-free PDF export.",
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
      images: (await parent).openGraph?.images,
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | SmartTools`,
      description,
    },
    alternates: localizedAlternatesFor(tool.href, locale, tool.availableLocales),
  };
}

export default async function ToolPage({ params }: { params: Promise<{ slug: string; locale: string }> }) {
  const { slug, locale } = await params;
  if (!isLocale(locale)) notFound();
  const requestHeaders = await headers();
  const [tool, tools, session, common] = await Promise.all([
    getPaperworkTool(slug, locale),
    getPaperworkTools(locale),
    getOptionalSession(requestHeaders),
    getTranslations("Common"),
  ]);

  if (!tool || !(tool.componentKey in DOCUMENT_TYPE_BY_COMPONENT_KEY)) notFound();
  const documentType = DOCUMENT_TYPE_BY_COMPONENT_KEY[tool.componentKey];
  const templates = documentType ? await getPublishedTemplates(documentType) : [];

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
            user: session?.user ?? null,
          }}
          componentKey={tool.componentKey}
          templates={templates}
          tools={tools}
        />
      </NextIntlClientProvider>
    </>
  );
}

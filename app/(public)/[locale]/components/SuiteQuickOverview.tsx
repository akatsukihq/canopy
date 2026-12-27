"use client";

import Link from "next/link";
import { ArrowDown, ArrowUpRight, Braces, FileCheck2, FileImage, FileText, Palette } from "lucide-react";
import { H2, H3, Overline } from "@/components/ui/index.tsx";
import { localizeHref, type Locale } from "@/lib/i18n/config";
import type { MatchableTool } from "@/lib/tool-framework/inputMatcher";

export interface SuiteOverviewCopy {
  eyebrow: string;
  heading: string;
  documentsCategory: string;
  documentsDescription: string;
  developerCategory: string;
  developerDescription: string;
  mediaCategory: string;
  mediaDescription: string;
  hrefs?: Readonly<Record<MatchableTool["app"], string>>;
}

interface SuiteEntry {
  app: MatchableTool["app"];
  categoryKey: "documentsCategory" | "developerCategory" | "mediaCategory";
  descriptionKey: "documentsDescription" | "developerDescription" | "mediaDescription";
  defaultCategory: string;
  defaultDescription: string;
  name: string;
  tags: readonly string[];
  href: string;
  icon: typeof Braces;
  iconWrapClass: string;
  cardWashClass: string;
}

const SUITES: readonly SuiteEntry[] = [
  {
    app: "paperwork",
    categoryKey: "documentsCategory",
    descriptionKey: "documentsDescription",
    defaultCategory: "Business documents",
    defaultDescription:
      "Create client-ready invoices, receipts, quotes, and tax summaries with live totals and clean PDF export.",
    name: "Paperwork",
    tags: ["Invoices", "Receipts", "Tax PDFs"],
    href: "/paperwork",
    icon: FileCheck2,
    iconWrapClass: "bg-success-soft text-success ring-1 ring-success/15",
    cardWashClass:
      "bg-[radial-gradient(75%_65%_at_100%_0%,rgba(18,161,80,0.08),transparent_70%),linear-gradient(180deg,#ffffff_0%,#fbfdff_100%)]",
  },
  {
    app: "devtools",
    categoryKey: "developerCategory",
    descriptionKey: "developerDescription",
    defaultCategory: "Browser utilities",
    defaultDescription:
      "Format, inspect, convert, and test JSON, JWTs, regex, cURL, colors, and schemas locally in milliseconds.",
    name: "Devtools",
    tags: ["JSON", "JWT", "Regex", "cURL"],
    href: "/devtools",
    icon: Braces,
    iconWrapClass: "bg-accent text-primary ring-1 ring-primary/15",
    cardWashClass:
      "bg-[radial-gradient(75%_65%_at_100%_0%,rgba(0,102,255,0.09),transparent_70%),linear-gradient(180deg,#ffffff_0%,#f8fbff_100%)]",
  },
  {
    app: "media",
    categoryKey: "mediaCategory",
    descriptionKey: "mediaDescription",
    defaultCategory: "Private media processing",
    defaultDescription:
      "Merge, split, compress, resize, crop, convert WebP, and strip EXIF metadata without uploading a single byte.",
    name: "Media & PDF",
    tags: ["PDFs", "WebP", "Resize", "EXIF"],
    href: "/media",
    icon: FileImage,
    iconWrapClass: "bg-[#E0F2FE] text-[#0284C7] ring-1 ring-[#0284C7]/15",
    cardWashClass:
      "bg-[radial-gradient(75%_65%_at_100%_0%,rgba(2,132,199,0.08),transparent_70%),linear-gradient(180deg,#ffffff_0%,#f9fcff_100%)]",
  },
] as const;

export function SuiteQuickOverview({
  locale,
  suiteCopy,
  tools,
}: {
  locale: Locale;
  suiteCopy?: SuiteOverviewCopy;
  tools: readonly MatchableTool[];
}) {
  const counts: Record<MatchableTool["app"], number> = {
    paperwork: 0,
    devtools: 0,
    media: 0,
    pdf: 0,
    design: 0,
    downloaders: 0,
  };
  for (const tool of tools) {
    counts[tool.app] += 1;
  }

  return (
    <section
      aria-labelledby="suite-quick-overview-heading"
      className="bg-card pt-10 pb-16 lg:pt-14 lg:pb-20"
      id="choose-suite"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Overline className="text-primary">{suiteCopy?.eyebrow ?? "THREE FOCUSED SUITES"}</Overline>
            <H2
              className="mt-2 text-2xl font-extrabold tracking-[-0.03em] text-foreground sm:text-3xl"
              id="suite-quick-overview-heading"
            >
              {suiteCopy?.heading ?? "Pick a suite and start immediately."}
            </H2>
          </div>
          <a
            className="inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-primary"
            href="#all-tools"
          >
            <span>Browse all {tools.length > 0 ? tools.length : "160+"} tools</span>
            <ArrowDown aria-hidden="true" className="size-3.5" />
          </a>
        </div>

        <nav aria-label="Tool suites" className="mt-7">
          <ul className="grid list-none grid-cols-1 gap-5 p-0 md:grid-cols-3">
            {SUITES.map((suite) => {
              const Icon = suite.icon;
              const count = counts[suite.app];
              return (
                <li key={suite.app} className="min-w-0">
                  <Link
                    className={`${suite.cardWashClass} group flex h-full flex-col rounded-3xl p-6 shadow-[0_18px_42px_-26px_rgba(0,82,204,0.16)] ring-1 ring-primary/[0.08] transition-all duration-200 outline-none hover:-translate-y-1 hover:shadow-[0_24px_48px_-22px_rgba(0,102,255,0.22)] hover:ring-primary/25 focus-visible:ring-2 focus-visible:ring-primary lg:p-7`}
                    href={suiteCopy?.hrefs?.[suite.app] ?? localizeHref(suite.href, locale)}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span
                        className={`flex size-11 shrink-0 items-center justify-center rounded-2xl transition-transform duration-200 group-hover:scale-105 ${suite.iconWrapClass}`}
                      >
                        <Icon aria-hidden="true" className="size-5" />
                      </span>
                      {count > 0 ? (
                        <span className="rounded-full bg-white/90 px-2.5 py-1 font-mono text-[11px] font-semibold text-muted-foreground ring-1 ring-black/[0.06]">
                          {count} tools
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-5">
                      <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                        {suiteCopy ? suiteCopy[suite.categoryKey] : suite.defaultCategory}
                      </span>
                      <H3 className="mt-1 text-xl font-bold tracking-[-0.025em] text-foreground transition-colors group-hover:text-primary">
                        {suite.name}
                      </H3>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                        {suiteCopy ? suiteCopy[suite.descriptionKey] : suite.defaultDescription}
                      </p>
                    </div>

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-6">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {suite.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full bg-background/90 px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground ring-1 ring-black/[0.05]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                        <span>Open</span>
                        <ArrowUpRight
                          aria-hidden="true"
                          className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                        />
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </section>
  );
}

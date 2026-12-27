"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUp, ArrowUpRight, Braces, FileImage, FileText, KeyRound, Search, ShieldCheck } from "lucide-react";
import { Button, H2, H3, Input, Muted, Overline } from "@/components/ui/index.tsx";
import { localizeHref, type Locale } from "@/lib/i18n/config";
import type { ResolvedIcon } from "@/lib/tool-framework/icons";
import type { MatchableTool } from "@/lib/tool-framework/inputMatcher";
import { SmoothHeight } from "./SmoothHeight";
import styles from "./homeInteractive.module.css";

type SuiteFilter = "all" | MatchableTool["app"];

const SUITE_TABS: readonly { id: SuiteFilter; label: string }[] = [
  { id: "all", label: "All suites" },
  { id: "pdf", label: "PDF" },
  { id: "devtools", label: "Developer" },
  { id: "media", label: "Media" },
  { id: "design", label: "Design" },
  { id: "paperwork", label: "Documents" },
  { id: "downloaders", label: "Downloaders" },
];

const SUITE_LABEL: Readonly<Record<MatchableTool["app"], string>> = {
  pdf: "PDF",
  devtools: "Developer",
  media: "Media",
  design: "Design",
  paperwork: "Documents",
  downloaders: "Downloaders",
};

const SUITE_DOT_CLASS: Readonly<Record<MatchableTool["app"], string>> = {
  pdf: "bg-[#DC2626]",
  devtools: "bg-primary",
  media: "bg-[#0284C7]",
  design: "bg-[#7C3AED]",
  paperwork: "bg-success",
  downloaders: "bg-[#0284C7]",
};

const FLAGSHIP_PRIORITY_ORDER: readonly string[] = [
  "json-formatter",
  "merge-pdf",
  "compress-image",
  "jwt-decoder",
  "png-to-webp",
  "invoice-generator",
  "split-pdf",
  "color-converter",
  "json-to-typescript",
  "resize-image",
  "cron-parser",
  "receipt-generator",
  "curl-to-fetch",
  "csv-to-json",
  "qr-code-generator",
  "crop-image",
  "watermark-pdf",
  "json-diff",
  "base64-decoder",
  "regex-tester",
  "markdown-previewer",
  "pdf-to-png",
  "password-generator",
  "sql-compiler",
];

const FLAGSHIP_RANK = new Map<string, number>(FLAGSHIP_PRIORITY_ORDER.map((key, index) => [key, index]));

function compareByFlagshipRank(a: MatchableTool, b: MatchableTool): number {
  const rankA = FLAGSHIP_RANK.get(a.definitionKey);
  const rankB = FLAGSHIP_RANK.get(b.definitionKey);
  if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
  if (rankA !== undefined) return -1;
  if (rankB !== undefined) return 1;
  return 0;
}

function getSearchMatchTier(tool: MatchableTool, normalized: string): number {
  const name = tool.name.toLowerCase();
  if (name === normalized) return 0;
  if (name.startsWith(normalized)) return 1;
  if (name.split(/[\s/-]+/).some((segment) => segment.startsWith(normalized))) return 2;
  if (name.includes(normalized)) return 3;
  if (tool.keywords.some((kw) => kw.toLowerCase().startsWith(normalized))) return 4;
  if (
    tool.category.toLowerCase().includes(normalized) ||
    tool.keywords.some((kw) => kw.toLowerCase().includes(normalized))
  ) {
    return 5;
  }
  return 6;
}

function EagerIcon({ icon, size = 20 }: { icon: ResolvedIcon; size?: number }) {
  if (icon.kind === "url") {
    return (
      <img
        alt=""
        aria-hidden="true"
        crossOrigin="anonymous"
        decoding="async"
        height={size}
        loading="eager"
        src={icon.url}
        width={size}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icon.svg }}
      style={{ display: "inline-block", height: size, lineHeight: 0, width: size }}
    />
  );
}

export function ToolExplorerSection({
  locale,
  tools,
  unavailable,
  onJumpToDock,
  onTrySample,
}: {
  locale: Locale;
  tools: readonly MatchableTool[];
  unavailable: boolean;
  onJumpToDock: () => void;
  onTrySample: (sampleId: string) => void;
}) {
  const reduced = useReducedMotion();
  const [suite, setSuite] = useState<SuiteFilter>("all");
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);

  const suiteCounts = useMemo(() => {
    const counts: Record<SuiteFilter, number> = {
      all: tools.length,
      pdf: 0,
      devtools: 0,
      media: 0,
      design: 0,
      paperwork: 0,
      downloaders: 0,
    };
    for (const tool of tools) {
      counts[tool.app] += 1;
    }
    return counts;
  }, [tools]);

  const categories = useMemo(() => {
    const scoped = suite === "all" ? tools : tools.filter((tool) => tool.app === suite);
    const seen = new Map<string, number>();
    for (const tool of scoped) {
      seen.set(tool.category, (seen.get(tool.category) ?? 0) + 1);
    }
    return Array.from(seen.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 9);
  }, [suite, tools]);

  const filteredTools = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const matched = tools.filter((tool) => {
      if (suite !== "all" && tool.app !== suite) return false;
      if (category !== "all" && tool.category !== category) return false;
      if (!normalized) return true;
      return (
        tool.name.toLowerCase().includes(normalized) ||
        tool.description.toLowerCase().includes(normalized) ||
        tool.category.toLowerCase().includes(normalized) ||
        tool.keywords.some((kw) => kw.toLowerCase().includes(normalized))
      );
    });

    if (normalized) {
      return matched.sort((a, b) => {
        const tierDiff = getSearchMatchTier(a, normalized) - getSearchMatchTier(b, normalized);
        if (tierDiff !== 0) return tierDiff;
        return compareByFlagshipRank(a, b);
      });
    }

    if (category === "all") {
      return matched.sort(compareByFlagshipRank);
    }

    return matched;
  }, [category, query, suite, tools]);

  const isCuratedDefaultView = query.trim() === "" && category === "all" && !showAll;
  const visibleTools = showAll || query.trim().length > 0 ? filteredTools : filteredTools.slice(0, 15);

  return (
    <>
      {/* Airy Borderless Tool Directory */}
      <section aria-labelledby="catalog-explorer-heading" className="bg-background/70" id="all-tools">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <Overline className="text-primary">COMPLETE LIBRARY</Overline>
              <H2 className="mt-2 text-3xl font-extrabold tracking-[-0.03em]" id="catalog-explorer-heading">
                Every tool, one click away.
              </H2>
            </div>

            <div className="relative w-full max-w-sm">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                aria-label="Filter all tools"
                className="rounded-full bg-card pl-10"
                onChange={(event) => {
                  setQuery(event.target.value);
                  setShowAll(false);
                }}
                placeholder={`Search ${tools.length > 0 ? tools.length : "160+"} tools…`}
                type="search"
                value={query}
              />
            </div>
          </div>

          {/* Clean Animated Sliding-Underline Suite Tabs */}
          <div
            aria-label="Filter by suite"
            className="mt-8 flex flex-wrap items-center gap-6 border-b border-border"
            role="tablist"
          >
            {SUITE_TABS.map((tab) => {
              const active = suite === tab.id;
              return (
                <button
                  key={tab.id}
                  aria-selected={active}
                  className={`relative -mb-px inline-flex cursor-pointer items-center gap-2 pb-3 text-sm font-semibold transition-colors outline-none focus-visible:text-primary ${
                    active ? "text-primary" : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => {
                    setSuite(tab.id);
                    setCategory("all");
                    setShowAll(false);
                  }}
                  role="tab"
                  type="button"
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-xs font-normal opacity-75">{suiteCounts[tab.id]}</span>
                  {active ? (
                    <motion.span
                      className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary"
                      layoutId="directory-suite-underline"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          {categories.length > 1 ? (
            <div className="mt-4 flex flex-wrap items-center gap-1">
              <Button
                className={
                  category === "all" ? "rounded-full shadow-[0_6px_16px_-8px_rgba(0,102,255,0.45)]" : "rounded-full"
                }
                onClick={() => setCategory("all")}
                size="xs"
                type="button"
                variant={category === "all" ? "default" : "ghost"}
              >
                All
              </Button>
              {categories.map(([label, count]) => (
                <Button
                  key={label}
                  className={
                    category === label ? "rounded-full shadow-[0_6px_16px_-8px_rgba(0,102,255,0.45)]" : "rounded-full"
                  }
                  onClick={() => setCategory(label)}
                  size="xs"
                  type="button"
                  variant={category === label ? "default" : "ghost"}
                >
                  {label}
                  <span className="opacity-70">{count}</span>
                </Button>
              ))}
            </div>
          ) : null}

          <SmoothHeight duration={0.3} watchKey={`${suite}-${category}-${showAll}-${visibleTools.length}`}>
            <AnimatePresence initial={false} mode="popLayout">
              {unavailable ? (
                <motion.div
                  key="catalog-unavailable"
                  animate={{ opacity: 1 }}
                  className="py-12 text-center"
                  exit={{ opacity: 0 }}
                  initial={reduced ? false : { opacity: 0 }}
                  transition={{ duration: 0.18 }}
                >
                  <H3>Tool catalog temporarily unavailable</H3>
                  <Muted className="mt-2">Browse suites directly from the navigation bar above.</Muted>
                </motion.div>
              ) : visibleTools.length === 0 ? (
                <motion.div
                  key="catalog-empty"
                  animate={{ opacity: 1 }}
                  className="py-12 text-center"
                  exit={{ opacity: 0 }}
                  initial={reduced ? false : { opacity: 0 }}
                  transition={{ duration: 0.18 }}
                >
                  <H3>No matching tools found</H3>
                  <Muted className="mt-2">Try clearing your search or switching back to all suites.</Muted>
                  <Button
                    className="mt-4 rounded-full"
                    onClick={() => {
                      setQuery("");
                      setSuite("all");
                      setCategory("all");
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Reset filters
                  </Button>
                </motion.div>
              ) : (
                <motion.div
                  key={`${suite}-${category}-${showAll ? "all" : "paged"}`}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  initial={reduced ? false : { opacity: 0, y: 6 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div className="mt-6 grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                    {visibleTools.map((tool) => (
                      <Link
                        key={tool.toolId}
                        className="group flex items-center gap-3.5 rounded-2xl px-3.5 py-3.5 transition-all duration-150 hover:bg-white hover:shadow-[0_12px_28px_-16px_rgba(0,82,204,0.18)] hover:ring-1 hover:ring-primary/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        href={tool.href}
                      >
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-card text-primary shadow-2xs transition-all duration-150 group-hover:scale-105 group-hover:bg-accent">
                          <EagerIcon icon={tool.icon} size={20} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-heading text-sm font-semibold text-foreground group-hover:text-primary">
                              {tool.name}
                            </span>
                            <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
                              <span
                                aria-hidden="true"
                                className={`size-1.5 rounded-full ${SUITE_DOT_CLASS[tool.app]}`}
                              />
                              {SUITE_LABEL[tool.app]}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{tool.description}</p>
                        </div>
                        <ArrowUpRight
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-primary opacity-0 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100"
                        />
                      </Link>
                    ))}
                  </div>

                  {!showAll && filteredTools.length > visibleTools.length ? (
                    <div className="mt-8 flex flex-col items-center justify-center gap-2">
                      <Button
                        className="rounded-full px-6"
                        onClick={() => setShowAll(true)}
                        size="default"
                        type="button"
                        variant="outline"
                      >
                        Show all {filteredTools.length} tools
                      </Button>
                      <span className="text-[11px] text-muted-foreground">
                        {isCuratedDefaultView
                          ? `Showing ${visibleTools.length} featured of ${filteredTools.length}`
                          : `Showing ${visibleTools.length} of ${filteredTools.length}`}
                      </span>
                    </div>
                  ) : null}
                </motion.div>
              )}
            </AnimatePresence>
          </SmoothHeight>
        </div>
      </section>

      {/* Refined Canopy Cobalt Orbital Horizon CTA */}
      <section
        aria-labelledby="closing-cta-heading"
        className={`${styles.closingHorizon} relative overflow-hidden border-t border-border px-4 py-16 sm:px-6 lg:px-8 lg:py-22`}
      >
        {/* Precision Orbital Cobalt Arcs + Sweeping Topographic Wave (Dribbble horizon craft) */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto h-[340px] w-full max-w-[1560px] opacity-60"
          fill="none"
          preserveAspectRatio="xMidYMax slice"
          viewBox="0 0 1440 340"
        >
          <defs>
            <linearGradient id="closingArcStroke" x1="0%" x2="100%" y1="0%" y2="0%">
              <stop offset="0%" stopColor="#0066FF" stopOpacity="0" />
              <stop offset="50%" stopColor="#0066FF" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#0066FF" stopOpacity="0" />
            </linearGradient>
          </defs>
          <circle cx="720" cy="510" r="280" stroke="url(#closingArcStroke)" strokeWidth="1" />
          <circle cx="720" cy="510" r="390" stroke="url(#closingArcStroke)" strokeWidth="1" />
          <circle cx="720" cy="510" r="500" stroke="url(#closingArcStroke)" strokeWidth="1" />
          <path
            d="M -40 295 C 320 220, 560 330, 920 265 S 1260 225, 1480 280"
            stroke="url(#closingArcStroke)"
            strokeWidth="1"
          />
          <path
            d="M -40 315 C 340 245, 580 345, 940 285 S 1280 245, 1480 300"
            stroke="url(#closingArcStroke)"
            strokeOpacity="0.65"
            strokeWidth="0.9"
          />
        </svg>

        <div className="relative z-10 mx-auto max-w-3xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/90 px-3.5 py-1 text-xs font-semibold text-foreground shadow-2xs ring-1 ring-primary/15">
            <ShieldCheck aria-hidden="true" className="size-3.5 text-success" />
            <span>Private in your browser</span>
            <span aria-hidden="true" className="text-border">
              ·
            </span>
            <span className="text-muted-foreground">No signup</span>
          </div>

          <H2
            className="mt-5 text-3xl font-extrabold tracking-[-0.04em] text-foreground sm:text-5xl"
            id="closing-cta-heading"
          >
            Ready when your <span className={styles.cobaltTextGradient}>next file</span> is.
          </H2>
          <p className="mx-auto mt-3.5 max-w-lg text-sm leading-relaxed text-balance text-muted-foreground sm:text-base">
            Drop anything into the portal above, or jump straight into any of the{" "}
            {tools.length > 0 ? tools.length : "160+"} tools.
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Button
              className={`${styles.gradientButton} rounded-full border-0 px-7`}
              onClick={onJumpToDock}
              size="lg"
              type="button"
            >
              <ArrowUp aria-hidden="true" />
              Drop a file now
            </Button>
            <Button asChild className="rounded-full bg-white/95 px-6 shadow-2xs" size="lg" variant="outline">
              <Link href={localizeHref("/devtools", locale)}>
                Browse Devtools <ArrowUpRight aria-hidden="true" />
              </Link>
            </Button>
          </div>

          {/* Interactive quick-format launch row */}
          <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
            {[
              { id: "json", label: "Try JSON", icon: Braces },
              { id: "image", label: "Try PNG", icon: FileImage },
              { id: "pdf", label: "Try PDF", icon: FileText },
              { id: "jwt", label: "Decode JWT", icon: KeyRound },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/85 px-3.5 py-1.5 text-xs font-semibold text-foreground/85 ring-1 ring-primary/12 transition-all hover:-translate-y-0.5 hover:bg-white hover:text-primary hover:shadow-xs"
                  onClick={() => onTrySample(item.id)}
                  type="button"
                >
                  <Icon aria-hidden="true" className="size-3.5 text-primary" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}

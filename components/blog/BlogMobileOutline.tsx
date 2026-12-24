"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "radix-ui";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown, ChevronUp, ListTree, X } from "lucide-react";
import { Button, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/index.tsx";

export type BlogOutlineHeading = {
  id: string;
  level: number;
  text: string;
};

type Props = {
  headings: BlogOutlineHeading[];
  label: string;
  navLabel: string;
  untitledLabel: string;
  floating?: boolean;
  className?: string;
};

type OutlineSection = {
  lead: { heading: BlogOutlineHeading; index: number } | null;
  children: { heading: BlogOutlineHeading; index: number }[];
};

const RING_RADIUS = 7.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const SPRING_ISLAND = { type: "spring" as const, stiffness: 420, damping: 36, mass: 0.75 };
const SPRING_SHEET = { type: "spring" as const, stiffness: 400, damping: 38, mass: 0.85 };
const TICKER_EASE = [0.22, 1, 0.36, 1] as const;

function ProgressRing({ progress, className = "size-5" }: { progress: number; className?: string }) {
  const strokeOffset = RING_CIRCUMFERENCE * (1 - progress);
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className={`${className} shrink-0 -rotate-90`}>
      <circle
        cx="10"
        cy="10"
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="text-border"
      />
      <circle
        cx="10"
        cy="10"
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={RING_CIRCUMFERENCE}
        strokeDashoffset={strokeOffset}
        className="text-primary transition-[stroke-dashoffset] duration-150 ease-out"
      />
    </svg>
  );
}

function groupHeadings(headings: BlogOutlineHeading[]): OutlineSection[] {
  const sections: OutlineSection[] = [];
  for (let index = 0; index < headings.length; index++) {
    const heading = headings[index];
    if (heading.level <= 2 || sections.length === 0) {
      sections.push(
        heading.level <= 2
          ? { lead: { heading, index }, children: [] }
          : { lead: null, children: [{ heading, index }] },
      );
    } else {
      sections[sections.length - 1].children.push({ heading, index });
    }
  }
  return sections;
}

export function BlogMobileOutline({
  headings,
  label,
  navLabel,
  untitledLabel,
  floating = true,
  className = "",
}: Props) {
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [activeState, setActiveState] = useState({ index: 0, direction: 1 });
  const [progress, setProgress] = useState(0);
  const [showIsland, setShowIsland] = useState(false);
  const [pillWidth, setPillWidth] = useState<number | undefined>(undefined);
  const stripRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const sheetNavRef = useRef<HTMLElement>(null);
  const activeItemRef = useRef<HTMLAnchorElement>(null);
  const jumpingRef = useRef(false);

  const activeIndex = activeState.index;
  const direction = activeState.direction;

  const topLevelHeadings = headings.filter((h) => h.level <= 2);
  const chipHeadings = topLevelHeadings.length > 0 ? topLevelHeadings : headings;
  const sections = groupHeadings(headings);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (headings.length === 0) return;

    let raf = 0;

    function update() {
      raf = 0;
      const offset = 128;
      let current = 0;
      for (let i = 0; i < headings.length; i++) {
        const el = document.getElementById(headings[i].id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= offset) {
          current = i;
        } else {
          break;
        }
      }
      setActiveState((prev) =>
        prev.index === current ? prev : { index: current, direction: current > prev.index ? 1 : -1 },
      );

      const strip = stripRef.current;
      const article = strip?.closest("article");
      if (article) {
        const rect = article.getBoundingClientRect();
        const scrollable = Math.max(1, rect.height - window.innerHeight);
        const passed = Math.min(Math.max(-rect.top, 0), scrollable);
        setProgress(passed / scrollable);
        if (floating && strip) {
          const stripRect = strip.getBoundingClientRect();
          const pastStrip = stripRect.bottom < 0;
          const beforeEnd = rect.bottom > window.innerHeight * 0.45;
          setShowIsland(pastStrip && beforeEnd);
        } else {
          setShowIsland(false);
        }
      }
    }

    function schedule() {
      if (!raf) raf = window.requestAnimationFrame(update);
    }

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [headings, floating]);

  useEffect(() => {
    if (!open) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const container = sheetNavRef.current;
        const item = activeItemRef.current;
        if (!container || !item) return;
        const containerRect = container.getBoundingClientRect();
        const itemRect = item.getBoundingClientRect();
        const targetTop =
          container.scrollTop + (itemRect.top - containerRect.top) - container.clientHeight / 2 + itemRect.height / 2;
        container.scrollTop = Math.max(0, targetTop);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [open]);

  function jumpTo(id: string) {
    jumpingRef.current = true;
    setOpen(false);
    window.requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (!target) return;
      target.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      if (typeof window.history?.replaceState === "function") {
        window.history.replaceState(null, "", `#${id}`);
      }
    });
  }

  const activeHeading = headings[activeIndex] ?? headings[0];
  const activeHeadingText = activeHeading ? activeHeading.text || untitledLabel : "";

  useEffect(() => {
    if (!showIsland || open) {
      setPillWidth(undefined);
      return;
    }
    const pill = pillRef.current;
    const title = titleRef.current;
    if (!pill || !title) return;
    const range = document.createRange();
    range.selectNodeContents(title);
    const scale = pill.offsetWidth > 0 ? pill.getBoundingClientRect().width / pill.offsetWidth : 1;
    const textWidth = range.getBoundingClientRect().width / (scale || 1);
    const chromeWidth = pill.offsetWidth - title.offsetWidth;
    const maxWidth = Math.min(340, window.innerWidth - 32);
    setPillWidth(Math.min(maxWidth, Math.ceil(chromeWidth + textWidth + 2)));
  }, [showIsland, open, activeHeadingText, activeIndex]);

  let activeChipId = chipHeadings[0]?.id;
  for (let i = activeIndex; i >= 0; i--) {
    if (chipHeadings.some((chip) => chip.id === headings[i].id)) {
      activeChipId = headings[i].id;
      break;
    }
  }

  const progressPct = Math.round(progress * 100);

  return (
    <div ref={stripRef} className={className}>
      <div className="flex items-center gap-2">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={label}
                aria-haspopup="dialog"
                aria-expanded={open}
                className="h-8 shrink-0 gap-1.5 rounded-full bg-muted/60 px-2.5 text-xs font-medium text-foreground"
                onClick={() => setOpen(true)}
              >
                <ListTree className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="tabular-nums">{headings.length}</span>
                <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <div className="relative min-w-0 flex-1">
          <nav
            aria-label={navLabel}
            className="flex items-center gap-1.5 overflow-x-auto py-0.5 pe-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {chipHeadings.map((heading) => {
              const isActive = heading.id === activeChipId;
              return (
                <a
                  key={heading.id}
                  href={`#${heading.id}`}
                  aria-current={isActive ? "location" : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    jumpTo(heading.id);
                  }}
                  className={`inline-flex h-8 max-w-[210px] shrink-0 items-center rounded-full border px-3 text-xs font-medium no-underline transition-colors ${
                    isActive
                      ? "border-primary/35 bg-accent text-primary"
                      : "border-border/80 bg-card text-muted-foreground hover:border-primary/35 hover:text-foreground"
                  }`}
                >
                  <span className="truncate">{heading.text || untitledLabel}</span>
                </a>
              );
            })}
          </nav>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 end-0 w-7 bg-gradient-to-l from-card to-transparent"
          />
        </div>
      </div>

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <AnimatePresence>
          {open && (
            <Dialog.Portal forceMount>
              <Dialog.Overlay asChild forceMount>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="fixed inset-0 z-50 bg-foreground/25 backdrop-blur-[2px]"
                />
              </Dialog.Overlay>
              <Dialog.Content
                asChild
                forceMount
                aria-describedby={undefined}
                onCloseAutoFocus={(event) => {
                  if (jumpingRef.current) {
                    event.preventDefault();
                    jumpingRef.current = false;
                  }
                }}
              >
                <motion.div
                  initial={reducedMotion ? { opacity: 0 } : { y: "100%" }}
                  animate={reducedMotion ? { opacity: 1 } : { y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { y: "100%" }}
                  transition={reducedMotion ? { duration: 0.15 } : SPRING_SHEET}
                  className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[68dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border-x border-t border-border bg-card shadow-2xl outline-none"
                >
                  <div aria-hidden="true" className="mx-auto mt-2.5 mb-1 h-1 w-8 shrink-0 rounded-full bg-border/80" />
                  <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-5 pt-1.5 pb-3">
                    <Dialog.Title className="truncate text-[15px] font-semibold tracking-tight text-foreground">
                      {label}
                    </Dialog.Title>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium tabular-nums text-muted-foreground">
                        <ProgressRing progress={progress} className="size-4" />
                        <span>
                          {activeIndex + 1}/{headings.length}
                        </span>
                        {progressPct > 0 && <span>· {progressPct}%</span>}
                      </span>
                      <Dialog.Close asChild>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          className="-me-1.5 text-muted-foreground"
                          aria-label="Close"
                        >
                          <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
                        </Button>
                      </Dialog.Close>
                    </div>
                  </div>

                  <div className="relative flex min-h-0 flex-1 flex-col">
                    <nav
                      ref={sheetNavRef}
                      aria-label={navLabel}
                      className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-[max(1.75rem,calc(1rem+env(safe-area-inset-bottom,0px)))]"
                    >
                      <div className="space-y-3">
                        {sections.map((section, sectionIdx) => {
                          const lead = section.lead;
                          const leadActive = lead ? lead.index === activeIndex : false;
                          const leadPast = lead ? lead.index < activeIndex : false;
                          const sectionHasActive =
                            leadActive || section.children.some((child) => child.index === activeIndex);

                          return (
                            <div key={lead?.heading.id ?? `group-${sectionIdx}`}>
                              {lead && (
                                <a
                                  ref={leadActive ? activeItemRef : undefined}
                                  href={`#${lead.heading.id}`}
                                  aria-current={leadActive ? "location" : undefined}
                                  onClick={(event) => {
                                    event.preventDefault();
                                    jumpTo(lead.heading.id);
                                  }}
                                  className={`relative block py-1 text-[14px] leading-snug no-underline transition-colors ${
                                    leadActive
                                      ? "ps-3 font-semibold text-primary"
                                      : sectionHasActive
                                        ? "font-semibold text-foreground hover:text-primary"
                                        : leadPast
                                          ? "font-medium text-muted-foreground hover:text-foreground"
                                          : "font-medium text-foreground hover:text-primary"
                                  }`}
                                >
                                  {leadActive && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute inset-y-1 start-0 w-0.5 rounded-full bg-primary"
                                    />
                                  )}
                                  {lead.heading.text || untitledLabel}
                                </a>
                              )}
                              {section.children.length > 0 && (
                                <ul className="ms-1 mt-1 space-y-1 border-s border-border/75 ps-3.5">
                                  {section.children.map(({ heading, index }) => {
                                    const isActive = index === activeIndex;
                                    const isPast = index < activeIndex;
                                    return (
                                      <li key={heading.id} className="relative">
                                        {isActive && (
                                          <span
                                            aria-hidden="true"
                                            className="absolute -start-[15px] inset-y-1 w-0.5 rounded-full bg-primary"
                                          />
                                        )}
                                        <a
                                          ref={isActive ? activeItemRef : undefined}
                                          href={`#${heading.id}`}
                                          aria-current={isActive ? "location" : undefined}
                                          onClick={(event) => {
                                            event.preventDefault();
                                            jumpTo(heading.id);
                                          }}
                                          className={`block py-1 text-[13px] leading-snug no-underline transition-colors ${
                                            isActive
                                              ? "font-medium text-primary"
                                              : isPast
                                                ? "text-muted-foreground hover:text-foreground"
                                                : "text-foreground/80 hover:text-foreground"
                                          }`}
                                        >
                                          {heading.text || untitledLabel}
                                        </a>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </nav>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-card to-transparent"
                    />
                  </div>
                </motion.div>
              </Dialog.Content>
            </Dialog.Portal>
          )}
        </AnimatePresence>
      </Dialog.Root>

      {mounted &&
        floating &&
        createPortal(
          <AnimatePresence>
            {showIsland && !open && activeHeading && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center bg-gradient-to-t from-background/90 via-background/55 to-transparent px-4 pt-6 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] md:hidden"
              >
                <motion.button
                  ref={pillRef}
                  type="button"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.96 }}
                  animate={
                    reducedMotion ? { opacity: 1, width: pillWidth } : { opacity: 1, y: 0, scale: 1, width: pillWidth }
                  }
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }}
                  whileTap={reducedMotion ? undefined : { scale: 0.98 }}
                  transition={
                    reducedMotion
                      ? { duration: 0.14 }
                      : {
                          ...SPRING_ISLAND,
                          width: { duration: 0.24, ease: TICKER_EASE },
                        }
                  }
                  onClick={() => setOpen(true)}
                  aria-label={`${label}: ${activeHeadingText}`}
                  className="pointer-events-auto flex max-w-[min(340px,calc(100vw-32px))] items-center gap-2.5 overflow-hidden rounded-full border border-border/90 bg-card/85 py-2 ps-2.5 pe-3 text-start shadow-[0_8px_24px_color-mix(in_srgb,var(--foreground)_12%,transparent)] backdrop-blur-lg transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ProgressRing progress={progress} className="size-5" />
                  <motion.span
                    ref={titleRef}
                    key={activeHeading.id}
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: direction * 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: TICKER_EASE }}
                    className="block min-w-0 flex-1 truncate text-xs font-medium text-foreground"
                  >
                    {activeHeadingText}
                  </motion.span>
                  <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium tabular-nums text-muted-foreground">
                    <span>
                      {activeIndex + 1}/{headings.length}
                    </span>
                    <ChevronUp className="size-3.5" aria-hidden="true" />
                  </span>
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}

"use client";
import { useTranslations, useFormatter } from "next-intl";
import { Caption, H3, Muted, P } from "./typography.tsx";

import { ChevronDown, Maximize2, Minus, Plus, Search, X as CloseIcon } from "lucide-react";
import { Menu, X } from "lucide";
import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import { MorphIcon } from "morphicons/react";

import { Button } from "./button.tsx";
import { ContentState } from "./ContentState.tsx";
import { ChapterScrubber } from "./ChapterScrubber.tsx";
import { usePreviewPinchZoom } from "./MediaPreview.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip.tsx";
import { cn } from "../lib/utils.ts";

export interface PdfOutlineItem {
  id: string;
  title: string;
  page: number;
  depth?: number;
  expanded?: boolean;
}

export interface PdfViewerProps {
  children?: React.ReactNode;
  className?: string;
  pageClassName?: string;
  currentPage: number;
  fileName: string;
  fileNameContent?: React.ReactNode;
  fileSize?: string;
  fit?: "width" | "page";
  onClose?: () => void;
  onExpand?: () => void;
  onFitPage?: () => void;
  onPageChange: (page: number) => void;
  onZoomChange?: (zoom: number) => void;
  outline: PdfOutlineItem[];
  pageCount: number;
  pages?: readonly {
    pageNumber: number;
    width: number;
    height: number;
    content: React.ReactNode;
  }[];
  pagePreviewDelayMs?: number;
  pagePreviewDetail?: React.ReactNode;
  renderPagePreview?: (page: number) => React.ReactNode;
  rightChildren?: React.ReactNode;
  zoom?: number;
}

const MIN_ZOOM = 50;
const MAX_ZOOM = 200;
const ZOOM_STEP = 10;
/** Mount full page content only within this window around the current page on long PDFs. */
const PAGE_MOUNT_WINDOW_RADIUS = 6;
const PAGE_MOUNT_FULL_THRESHOLD = 20;
const SCRUBBER_ROW_HEIGHT = 5;
const MIN_SCRUBBER_TICKS = 12;
const MAX_SCRUBBER_TICKS = 40;
const SCRUBBER_HEIGHT_RATIO = 0.72;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), maximum);
}

function normalizePage(page: number, pageCount: number) {
  return clamp(Number.isFinite(page) ? Math.round(page) : 1, 1, pageCount);
}

/** Finds the last outline section at or before `page` in a page-sorted outline array. */
function findSectionAtPage(sortedOutline: readonly PdfOutlineItem[], page: number): PdfOutlineItem | undefined {
  let low = 0;
  let high = sortedOutline.length - 1;
  let match: PdfOutlineItem | undefined;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (sortedOutline[mid].page <= page) {
      match = sortedOutline[mid];
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return match;
}

export function PdfViewer({
  children,
  className,
  pageClassName,
  currentPage,
  fileName,
  fileNameContent,
  fileSize,
  fit = "width",
  onClose,
  onExpand,
  onFitPage,
  onPageChange,
  onZoomChange,
  outline,
  pageCount,
  pages,
  pagePreviewDelayMs = 120,
  pagePreviewDetail,
  renderPagePreview,
  rightChildren,
  zoom,
}: PdfViewerProps) {
  const t = useTranslations("Workbench");
  const format = useFormatter();
  const resolvedPageCount = Math.max(1, Number.isFinite(pageCount) ? Math.round(pageCount) : 1);
  const resolvedCurrentPage = normalizePage(currentPage, resolvedPageCount);
  const [internalZoom, setInternalZoom] = React.useState(100);
  const [query, setQuery] = React.useState("");
  const [outlineOpen, setOutlineOpen] = React.useState(false);
  const reduceMotion = useReducedMotion();
  const outlineId = React.useId();
  const outlineSearch = React.useRef<HTMLInputElement>(null);
  const outlineToggle = React.useRef<HTMLButtonElement>(null);
  const outlineAnimating = React.useRef(false);
  const [pageDraft, setPageDraft] = React.useState(String(resolvedCurrentPage));
  const outlineButtons = React.useRef<Array<HTMLButtonElement | null>>([]);
  const pageViewport = React.useRef<HTMLDivElement | null>(null);
  const [pageViewportNode, setPageViewportNode] = React.useState<HTMLDivElement | null>(null);
  const attachPageViewport = React.useCallback((node: HTMLDivElement | null) => {
    pageViewport.current = node;
    setPageViewportNode(node);
  }, []);
  const pageElements = React.useRef(new Map<number, HTMLDivElement>());
  const scrollSelection = React.useRef<number | null>(null);
  const pinchZoomRef = React.useRef(false);
  const scrollSyncFrame = React.useRef<number | null>(null);
  const scrubberColumnRef = React.useRef<HTMLDivElement>(null);
  const [maxScrubberTicks, setMaxScrubberTicks] = React.useState(MAX_SCRUBBER_TICKS);
  const resolvedZoom = clamp(Number.isFinite(zoom) ? Math.round(zoom ?? 100) : internalZoom, MIN_ZOOM, MAX_ZOOM);

  usePreviewPinchZoom(
    pageViewportNode,
    resolvedZoom,
    (next) => {
      pinchZoomRef.current = true;
      updateZoom(Math.round(next));
    },
    { min: MIN_ZOOM, max: MAX_ZOOM },
  );

  React.useEffect(() => {
    const column = scrubberColumnRef.current;
    if (!column) return;
    const measure = () => {
      const height = column.clientHeight;
      if (height <= 0) return;
      const fitTicks = Math.floor((height * SCRUBBER_HEIGHT_RATIO) / SCRUBBER_ROW_HEIGHT);
      setMaxScrubberTicks(clamp(fitTicks, MIN_SCRUBBER_TICKS, MAX_SCRUBBER_TICKS));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(column);
    return () => observer.disconnect();
  }, []);

  const scrubberPages = React.useMemo(() => {
    if (resolvedPageCount <= maxScrubberTicks) {
      return Array.from({ length: resolvedPageCount }, (_, index) => index + 1);
    }
    const tickCount = Math.max(2, maxScrubberTicks);
    return Array.from(
      { length: tickCount },
      (_, index) => 1 + Math.round((index * (resolvedPageCount - 1)) / (tickCount - 1)),
    );
  }, [resolvedPageCount, maxScrubberTicks]);

  const pageChapters = React.useMemo(
    () =>
      scrubberPages.map((page) => ({
        id: `page-${page}`,
        title: t("mediaPageNumber", { page }),
      })),
    [scrubberPages, t],
  );

  const currentScrubberIndex =
    scrubberPages.length === resolvedPageCount
      ? resolvedCurrentPage - 1
      : resolvedPageCount <= 1 || scrubberPages.length <= 1
        ? 0
        : Math.round(((resolvedCurrentPage - 1) * (scrubberPages.length - 1)) / (resolvedPageCount - 1));
  const sortedOutline = React.useMemo(() => [...outline].sort((left, right) => left.page - right.page), [outline]);

  React.useEffect(
    () => () => {
      if (scrollSyncFrame.current !== null) cancelAnimationFrame(scrollSyncFrame.current);
    },
    [],
  );

  React.useLayoutEffect(() => {
    if (pinchZoomRef.current) {
      pinchZoomRef.current = false;
      return;
    }
    if (scrollSelection.current === resolvedCurrentPage) {
      scrollSelection.current = null;
      return;
    }
    scrollToPage(resolvedCurrentPage);
  }, [resolvedCurrentPage, resolvedZoom, pages?.length, outlineOpen]);

  function scrollToPage(page: number) {
    const viewport = pageViewport.current;
    const target = pageElements.current.get(page);
    if (!viewport || !target) return;
    viewport.scrollTop += target.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  }

  function syncVisiblePageNow() {
    if (outlineAnimating.current) return;
    const viewport = pageViewport.current;
    if (!viewport || !pages?.length) return;
    const bounds = viewport.getBoundingClientRect();
    // Binary search for the first page whose bottom enters the viewport.
    let low = 0;
    let high = pages.length - 1;
    let startIndex = pages.length;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const element = pageElements.current.get(pages[mid].pageNumber);
      if (!element) {
        low = mid + 1;
        continue;
      }
      if (element.getBoundingClientRect().bottom > bounds.top) {
        startIndex = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }
    let visible = pages[0];
    let largestVisibleHeight = 0;
    for (let index = startIndex; index < pages.length; index += 1) {
      const page = pages[index];
      const element = pageElements.current.get(page.pageNumber);
      if (!element) continue;
      const rect = element.getBoundingClientRect();
      if (rect.top >= bounds.bottom) break;
      const visibleHeight = Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top);
      if (visibleHeight > largestVisibleHeight) {
        largestVisibleHeight = visibleHeight;
        visible = page;
      }
    }
    if (largestVisibleHeight > 0 && visible.pageNumber !== resolvedCurrentPage) {
      scrollSelection.current = visible.pageNumber;
      onPageChange(visible.pageNumber);
    }
  }

  function syncVisiblePage() {
    if (scrollSyncFrame.current !== null) return;
    scrollSyncFrame.current = requestAnimationFrame(() => {
      scrollSyncFrame.current = null;
      syncVisiblePageNow();
    });
  }

  React.useEffect(() => {
    setPageDraft(String(resolvedCurrentPage));
  }, [resolvedCurrentPage]);

  React.useEffect(() => {
    if (outlineOpen) outlineSearch.current?.focus({ preventScroll: true });
  }, [outlineOpen]);

  const visibleOutline = React.useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return outline;
    return outline.filter((item) => item.title.toLocaleLowerCase().includes(normalizedQuery));
  }, [outline, query]);

  function sectionAtPage(page: number) {
    return findSectionAtPage(sortedOutline, page);
  }

  const currentSection = sectionAtPage(resolvedCurrentPage);
  const activePageIndex = pages
    ? Math.max(
        0,
        pages.findIndex((page) => page.pageNumber === resolvedCurrentPage),
      )
    : 0;

  function selectPage(page: number) {
    const nextPage = normalizePage(page, resolvedPageCount);
    setPageDraft(String(nextPage));
    scrollToPage(nextPage);
    onPageChange(nextPage);
  }

  function commitPageDraft() {
    const parsedPage = Number(pageDraft);
    if (!Number.isFinite(parsedPage)) {
      setPageDraft(String(resolvedCurrentPage));
      return;
    }
    selectPage(parsedPage);
  }

  function updateZoom(nextZoom: number) {
    const normalizedZoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    if (zoom === undefined) setInternalZoom(normalizedZoom);
    onZoomChange?.(normalizedZoom);
  }

  function handleOutlineKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const focusedIndex = outlineButtons.current.findIndex((button) => button === event.target);
    if (focusedIndex < 0) return;

    let nextIndex = focusedIndex;
    if (event.key === "ArrowDown") nextIndex += 1;
    else if (event.key === "ArrowUp") nextIndex -= 1;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = visibleOutline.length - 1;
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const page = visibleOutline[focusedIndex]?.page;
      if (page) selectPage(page);
      return;
    } else {
      return;
    }

    event.preventDefault();
    outlineButtons.current[clamp(nextIndex, 0, visibleOutline.length - 1)]?.focus();
  }

  return (
    <div
      className={cn(
        "relative flex min-h-[32.5rem] overflow-hidden bg-card [container-type:inline-size]",
        pages && "min-h-0",
        className,
      )}
      data-slot="pdf-viewer"
    >
      <motion.aside
        initial={false}
        animate={{ width: outlineOpen ? "auto" : 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.28, ease: [0.25, 1, 0.5, 1] }}
        onAnimationStart={() => {
          outlineAnimating.current = true;
        }}
        onUpdate={() => scrollToPage(resolvedCurrentPage)}
        onAnimationComplete={() => {
          scrollToPage(resolvedCurrentPage);
          outlineAnimating.current = false;
        }}
        aria-hidden={!outlineOpen}
        inert={!outlineOpen}
        data-preview-escape-boundary=""
        id={outlineId}
        className="min-h-0 max-w-[35%] shrink-0 overflow-clip bg-muted max-sm:absolute max-sm:inset-y-0 max-sm:left-0 max-sm:z-20 max-sm:max-w-[82%] max-sm:shadow-xl"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          setOutlineOpen(false);
          outlineToggle.current?.focus();
        }}
      >
        <div className="flex h-full w-max max-w-[35cqw] flex-col gap-3.5 border-r border-border p-3 max-sm:w-[260px] max-sm:max-w-full sm:p-4.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <H3 className="text-foreground">{t("mediaOutline")}</H3>
            <Caption className="shrink-0 rounded-full border border-border bg-card px-2.5 py-1 text-muted-foreground">
              {t("mediaPageCount", { count: resolvedPageCount })}
            </Caption>
          </div>

          <label className="flex h-8 items-center gap-2 rounded-lg border border-border bg-card px-2.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
            <Search aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <span className="sr-only">{t("mediaSearchOutline")}</span>
            <input
              aria-label={t("mediaSearchOutline")}
              className="min-w-0 flex-1 bg-transparent text-[11px] text-foreground outline-none placeholder:text-muted-foreground"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("mediaFindSection")}
              ref={outlineSearch}
              type="search"
              value={query}
            />
          </label>

          <div
            aria-label={t("mediaDocumentOutline")}
            className={cn("min-h-0 flex-1 overflow-y-auto", !visibleOutline.length && "flex flex-col")}
            onKeyDown={handleOutlineKeyDown}
            role="listbox"
          >
            {visibleOutline.length > 0 ? (
              visibleOutline.map((item, index) => {
                const selected = item.id === currentSection?.id;
                const depth = clamp(item.depth ?? 0, 0, 4);

                return (
                  <button
                    aria-selected={selected}
                    className={cn(
                      "flex h-8 w-full items-center justify-between gap-2 rounded-lg pr-2.5 text-left text-[11px] outline-none transition-colors hover:bg-card focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "bg-accent font-semibold text-foreground" : "text-muted-foreground",
                    )}
                    key={item.id}
                    onClick={() => selectPage(item.page)}
                    ref={(element) => {
                      outlineButtons.current[index] = element;
                    }}
                    role="option"
                    style={{ paddingLeft: `${9 + depth * 13}px` }}
                    type="button"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {item.expanded !== undefined ? (
                        <ChevronDown
                          aria-hidden="true"
                          className={cn("size-3 shrink-0", !item.expanded && "-rotate-90")}
                        />
                      ) : null}
                      <span className="truncate">{item.title}</span>
                    </span>
                    <Caption className={cn("", selected ? "text-primary" : "text-muted-foreground")}>
                      {format.number(item.page)}
                    </Caption>
                  </button>
                );
              })
            ) : (
              <ContentState
                density="compact"
                state="no-results"
                headingLevel="h3"
                title={t("mediaNoMatchingSections")}
              />
            )}
          </div>
        </div>
      </motion.aside>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-4 md:px-4.5">
        <div className="flex flex-wrap items-center gap-2.5 max-sm:[&_button:not([role=checkbox])]:!min-h-11 max-sm:[&_button:not([role=checkbox])]:min-w-11 [@media(pointer:coarse)]:[&_button:not([role=checkbox])]:!min-h-11 [@media(pointer:coarse)]:[&_button:not([role=checkbox])]:min-w-11">
          <Button
            aria-controls={outlineId}
            aria-expanded={outlineOpen}
            aria-label={outlineOpen ? t("mediaHideOutline") : t("mediaShowOutline")}
            onClick={() => setOutlineOpen((open) => !open)}
            ref={outlineToggle}
            size="icon-sm"
            type="button"
            variant="outline"
          >
            <MorphIcon icon={outlineOpen ? X : Menu} reducedMotion="user" />
          </Button>
          <div className="min-w-0 basis-40 flex-1">
            {fileNameContent ?? <P className="truncate text-foreground">{fileName}</P>}
            <Muted className="truncate text-muted-foreground">
              {currentSection && currentSection.title !== t("mediaPageNumber", { page: resolvedCurrentPage })
                ? `${currentSection.title} · `
                : ""}
              {t("mediaPagePosition", { page: resolvedCurrentPage, count: resolvedPageCount })}
              {fileSize ? ` · ${fileSize}` : null}
            </Muted>
          </div>

          <div className="flex items-center gap-1" aria-label={t("mediaPageJump")}>
            <input
              aria-label={t("mediaCurrentPage")}
              className="h-6 w-7 appearance-none rounded border border-border bg-transparent text-center font-caption text-[10px] font-semibold text-foreground outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 max-sm:size-11 [@media(pointer:coarse)]:size-11 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              inputMode="numeric"
              max={resolvedPageCount}
              min={1}
              onBlur={commitPageDraft}
              onChange={(event) => setPageDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitPageDraft();
                  event.currentTarget.blur();
                }
              }}
              type="number"
              value={pageDraft}
            />
            <span className="font-caption text-[9px] text-muted-foreground">/ {format.number(resolvedPageCount)}</span>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button
              aria-label={t("zoomOut")}
              className="size-[30px]"
              disabled={resolvedZoom <= MIN_ZOOM}
              onClick={() => updateZoom(resolvedZoom - ZOOM_STEP)}
              size="icon-xs"
              variant="outline"
            >
              <Minus />
            </Button>
            <output
              aria-label={t("mediaZoomLevel")}
              className="grid h-[30px] w-12 place-items-center rounded-lg border border-border bg-muted font-caption text-[10px] font-semibold text-foreground"
            >
              {format.number(resolvedZoom)}%
            </output>
            <Button
              aria-label={t("zoomIn")}
              className="size-[30px]"
              disabled={resolvedZoom >= MAX_ZOOM}
              onClick={() => updateZoom(resolvedZoom + ZOOM_STEP)}
              size="icon-xs"
              variant="outline"
            >
              <Plus />
            </Button>
            <Button
              aria-label={onExpand ? t("mediaExpandPreview") : t("mediaFitPage")}
              className="size-[30px]"
              onClick={() => (onExpand ? onExpand() : onFitPage ? onFitPage() : updateZoom(100))}
              size="icon-xs"
              variant="outline"
            >
              <Maximize2 />
            </Button>
            {rightChildren}
            {onClose ? (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={t("mediaExitPreview")}
                      className="size-[30px]"
                      onClick={onClose}
                      size="icon-xs"
                      type="button"
                      variant="outline"
                    >
                      <CloseIcon aria-hidden="true" className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("mediaExitPreview")} (Esc)</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ) : null}
          </div>
        </div>

        <div
          className={cn(
            "flex min-h-[24rem] flex-1 gap-4 overflow-hidden rounded-lg border border-border bg-muted p-4",
            pages && "min-h-0",
          )}
        >
          <div
            className="flex w-8 shrink-0 items-center justify-start overflow-visible max-sm:hidden [@media(pointer:coarse)]:hidden"
            ref={scrubberColumnRef}
          >
            <ChapterScrubber
              chapters={pageChapters}
              currentIndex={currentScrubberIndex}
              density="compact"
              hoverLengthMultiplier={2.5}
              label={t("mediaPageScrubber")}
              onSelect={(_, index) => selectPage(scrubberPages[index] ?? 1)}
              previewCardClassName="rounded-lg border-transparent bg-surface-ink p-2.5 text-on-ink shadow-[0_5px_14px_#00000022]"
              previewCardGap={12}
              previewCardWidth={178}
              previewDelayMs={pagePreviewDelayMs}
              radius={4.5}
              renderPreview={(_, index) => {
                const page = scrubberPages[index] ?? 1;
                return (
                  <div className="flex flex-col gap-2">
                    <div className="flex h-[116px] w-full flex-col gap-1.5 overflow-hidden rounded bg-card p-3">
                      {renderPagePreview ? (
                        renderPagePreview(page)
                      ) : (
                        <>
                          <span className="block h-[7px] w-[84px] shrink-0 rounded-full bg-foreground" />
                          <span className="block h-[3px] w-[35px] shrink-0 rounded-full bg-primary" />
                          <span className="block h-[3px] w-full shrink-0 rounded-full bg-input" />
                          <span className="block h-[3px] w-full shrink-0 rounded-full bg-input" />
                          <span className="block h-[3px] w-full shrink-0 rounded-full bg-input" />
                          <span className="block h-[3px] w-[90px] shrink-0 rounded-full bg-input" />
                        </>
                      )}
                    </div>
                    <P className="truncate text-on-ink">
                      {t("mediaPageSection", { page, section: sectionAtPage(page)?.title ?? t("mediaDocument") })}
                    </P>
                    <P className="truncate text-on-ink-muted">{pagePreviewDetail ?? t("mediaFitPreview")}</P>
                  </div>
                );
              }}
              restLength={8}
              rowHeight={SCRUBBER_ROW_HEIGHT}
            />
          </div>

          {pages ? (
            <div
              aria-label={t("mediaPdfPages")}
              className="min-h-0 min-w-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain outline-none"
              data-slot="pdf-viewer-viewport"
              onScroll={syncVisiblePage}
              ref={attachPageViewport}
              role="region"
              style={fit === "page" ? { containerType: "size" } : undefined}
              tabIndex={0}
            >
              <div
                className="mx-auto flex flex-col gap-4"
                style={{ width: fit === "page" ? "100%" : `${resolvedZoom}%` }}
              >
                {pages.map((page, index) => {
                  const mountContent =
                    pages.length <= PAGE_MOUNT_FULL_THRESHOLD ||
                    Math.abs(index - activePageIndex) <= PAGE_MOUNT_WINDOW_RADIUS;
                  return (
                    <div
                      className={cn(
                        "relative w-full shrink-0 overflow-hidden border border-input bg-card shadow-sm",
                        pageClassName,
                      )}
                      key={page.pageNumber}
                      ref={(element) => {
                        if (element) pageElements.current.set(page.pageNumber, element);
                        else pageElements.current.delete(page.pageNumber);
                      }}
                      style={{
                        aspectRatio: `${page.width} / ${page.height}`,
                        ...(fit === "page"
                          ? {
                              marginInline: "auto",
                              width: `min(${resolvedZoom}cqw, ${(resolvedZoom * page.width) / page.height}cqh)`,
                            }
                          : {}),
                      }}
                    >
                      {mountContent ? page.content : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div
              className="flex min-h-0 min-w-0 flex-1 touch-pan-x touch-pan-y items-center justify-center overflow-auto outline-none"
              ref={attachPageViewport}
            >
              <div
                className="flex min-h-full w-full origin-center items-stretch justify-center transition-transform"
                style={{ transform: `scale(${resolvedZoom / 100})` }}
              >
                <div className="flex min-h-full w-full flex-col overflow-hidden border border-input bg-card shadow-sm">
                  {children}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
